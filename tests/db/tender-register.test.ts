import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { translate, translatePlural } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { importSpecificationFile, sha256 } from "@/lib/specification/import.server";
import { recordTenderPair, runTenderComparison } from "@/lib/tender/compare.server";
import { importTenderDrop, type TenderDecision } from "@/lib/tender/import.server";
import { PAIR_STATES } from "@/lib/tender/register";
import {
  exportTenderHandover,
  exportTenderQuestions,
  figuresOf,
  readTenderHandover,
  readTenderRegister,
  triageTenderFinding,
} from "@/lib/tender/register.server";
import {
  AMENDED_ARTICLE,
  AS_PRICED,
  buildAmendedCctp,
  buildSignedPieces,
  buildTenderFile,
} from "../fixtures/tender";
import { type AccessProject, accessProject, leaveApproverOnly, ok } from "./access-setup";
import { type Db, ownerSql, serviceClient, storedAt } from "./helpers";
import { must } from "./register-setup";

// R89: the tender register and the handover sheet. A status is recorded by a person and by
// nothing else; a question cites the contract side; the questions export holds nothing of an
// internal piece; the handover sheet counts what it lists; none of it is read outside the readers
// of the tender file; after a change order replaces a signed piece, what did not change keeps its
// status and what changed comes back to triage.

let t: AccessProject;
let piece: { cctp: string; dpgf: string; drawing: string };
let signed: { cctp: string; dpgf: string };

const TODAY = new Date().toISOString().slice(0, 10);
const count = (query: string) => Number(ownerSql(`select count(*) from ${query}`));
const triageRows = () => count(`public.tender_finding_triage where project_id = '${t.projectId}'`);

async function contractPiece(name: string, bytes: Uint8Array, options: object) {
  const imported = await importSpecificationFile(
    t.owner.db,
    t.projectId,
    { name, type: "application/octet-stream", bytes },
    options as never,
  );
  if (!imported.ok) throw new Error(imported.error);
  return imported.documentId;
}

async function run() {
  const result = await runTenderComparison(t.owner.db, t.projectId, TODAY);
  if (!result.ok) throw new Error(result.error);
  return result.readingId;
}

/** Every finding of the register as the owner reads it. */
async function register(db: Db = t.owner.db) {
  const view = await readTenderRegister(db, t.projectId, { change: undefined });
  const lifted = await readTenderRegister(db, t.projectId, { change: "lifted" });
  if (view.pages > 1 || lifted.pages > 1) throw new Error("the fixture outgrew one page");
  return { view, findings: [...view.findings, ...lifted.findings] };
}
type Found = Awaited<ReturnType<typeof register>>["findings"][number];
const pick = (findings: Found[], kind: string, article?: string) => {
  const found = findings.filter(
    (f) => f.kind === kind && (article === undefined || f.detail.article === article),
  );
  if (found.length !== 1) throw new Error(`${kind} ${article ?? ""}: ${found.length} findings`);
  return found[0] as Found;
};
const sort = (
  findingId: string,
  status: "to_triage" | "dismissed" | "watch_point" | "question",
  reason: "legitimate_difference" | "other" | null = null,
  note: string | null = null,
  db: Db = t.owner.db,
) => triageTenderFinding(db, { findingId, status, reason, note });

async function cells(file: { base64: string }) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(file.base64, "base64") as never);
  const sheets = book.worksheets.map((sheet) => {
    const rows: string[][] = [];
    sheet.eachRow((row) => {
      rows.push((row.values as unknown[]).slice(1).map((v) => (v == null ? "" : String(v))));
    });
    return { name: sheet.name, rows };
  });
  return { book, sheets, text: sheets.flatMap((s) => s.rows.flat()).join("\n") };
}

beforeAll(async () => {
  t = await accessProject();
  await leaveApproverOnly(t);
  const fixture = await buildTenderFile();
  const paths = [AS_PRICED.cctp, AS_PRICED.dpgf, AS_PRICED.drawing];
  const kinds = ["cctp", "dpgf", "drawing"] as const;
  const decisions: TenderDecision[] = paths.map((path, i) => ({
    sha256: sha256(fixture.files[path] as Uint8Array),
    kind: "tender_document",
    standing: "internal",
    pieceKind: kinds[i],
    index: path === AS_PRICED.cctp ? "A" : null,
    // The drawing belongs to no work package: it is common to all.
    workPackageIds: path === AS_PRICED.drawing ? [] : [t.wp.A],
    rows:
      path === AS_PRICED.dpgf ? { sheet: AS_PRICED.sheet, mapping: AS_PRICED.tenderMapping } : null,
  }));
  const imported = await importTenderDrop(
    t.owner.db,
    t.projectId,
    paths.map((path) => ({ path, bytes: fixture.files[path] as Uint8Array })),
    decisions,
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  const id = (path: string) =>
    (imported.outcomes.find((o) => o.path === path && o.ok) as { pieceId: string }).pieceId;
  piece = { cctp: id(AS_PRICED.cctp), dpgf: id(AS_PRICED.dpgf), drawing: id(AS_PRICED.drawing) };

  const pieces = await buildSignedPieces();
  signed = {
    cctp: await contractPiece("CCTP CVC indice B.docx", pieces.cctp, {
      kind: "cctp",
      workPackageIds: [t.wp.A],
    }),
    dpgf: await contractPiece("DPGF CVC signé.xlsx", pieces.dpgf, {
      kind: "dpgf",
      workPackageIds: [t.wp.A],
      dpgf: { sheet: AS_PRICED.sheet, mapping: AS_PRICED.baselineMapping },
    }),
  };
  for (const [pieceId, decision, documentId] of [
    [piece.cctp, "paired", signed.cctp],
    [piece.dpgf, "paired", signed.dpgf],
    [piece.drawing, "no_counterpart", null],
  ] as const)
    expect(await recordTenderPair(t.owner.db, pieceId, decision, documentId)).toEqual({
      ok: true,
    });
  await run();
}, 240_000);

describe("the status of a finding", () => {
  it("is to triage until a person sorts it, and no reading records one", async () => {
    const { view, findings } = await register();
    expect(findings.length).toBeGreaterThan(6);
    expect(findings.every((f) => f.status === "to_triage" && f.change === null)).toBe(true);
    expect(view.counts).toMatchObject({
      to_triage: findings.length,
      dismissed: 0,
      watch_point: 0,
      question: 0,
      lifted: 0,
    });
    expect(triageRows()).toBe(0);
    // A second reading of the same pieces records no status either, and says nothing changed.
    await run();
    expect(triageRows()).toBe(0);
    const again = await register();
    expect(again.findings.every((f) => f.change === "unchanged")).toBe(true);
  });

  it("takes the status a writer records, and keeps every earlier one readable", async () => {
    const { findings } = await register();
    const row = pick(findings, "row_only_in_baseline");
    expect(await sort(row.id, "dismissed", "legitimate_difference")).toEqual({ ok: true });
    expect(pick((await register()).findings, "row_only_in_baseline")).toMatchObject({
      status: "dismissed",
      reason: "legitimate_difference",
      note: null,
    });
    expect(await sort(row.id, "watch_point", null, "Piège à son à prévoir au planning")).toEqual({
      ok: true,
    });
    const now = pick((await register()).findings, "row_only_in_baseline");
    expect(now).toMatchObject({
      status: "watch_point",
      reason: null,
      note: "Piège à son à prévoir au planning",
    });
    // Both rows stay, in order, and neither can be changed or removed, even by the owner of the
    // database.
    const history = await must(
      t.owner.db
        .from("tender_finding_triage")
        .select("status, decided_by")
        .eq("finding_id", row.id)
        .order("seq"),
    );
    expect(history).toEqual([
      { status: "dismissed", decided_by: t.owner.userId },
      { status: "watch_point", decided_by: t.owner.userId },
    ]);
    for (const statement of [
      `update public.tender_finding_triage set status = 'dismissed' where finding_id = '${row.id}'`,
      `delete from public.tender_finding_triage where finding_id = '${row.id}'`,
    ])
      expect(() => ownerSql(statement)).toThrow();
    // Back to triage is a status like another: a third row.
    expect(await sort(row.id, "to_triage")).toEqual({ ok: true });
    expect(pick((await register()).findings, "row_only_in_baseline").status).toBe("to_triage");
    expect(await sort(row.id, "watch_point", null, "Piège à son à prévoir au planning")).toEqual({
      ok: true,
    });
  });

  it("refuses a status that lacks what it needs, a row written by hand, and a stale finding", async () => {
    const { findings } = await register();
    const row = pick(findings, "row_quantity_changed");
    const before = triageRows();
    const direct = (args: object) =>
      t.owner.db.rpc("triage_tender_finding", { p_finding_id: row.id, ...args } as never);
    // A dismissal without a reason, the reason "other" without a note, a watch point without a
    // note, a reason on another status.
    for (const args of [
      { p_status: "dismissed" },
      { p_status: "dismissed", p_reason: "other" },
      { p_status: "dismissed", p_reason: "other", p_note: "   " },
      { p_status: "watch_point" },
      { p_status: "question", p_reason: "other", p_note: "x" },
    ])
      expect((await direct(args)).error?.code).toBe("23514");
    expect(await sort(row.id, "watch_point")).toEqual({ ok: false, error: "invalid" });
    const byHand = await t.owner.db.from("tender_finding_triage").insert({
      project_id: t.projectId,
      finding_id: row.id,
      pass: "documents_as_priced",
      kind: "row_quantity_changed",
      object_key: "x",
      finding_key: "0".repeat(64),
      status: "dismissed",
      reason: "other",
      note: "by hand",
      decided_by: t.owner.userId,
    });
    expect(byHand.error?.code).toBe("42501");
    // An unknown finding is told like one the caller may not sort.
    expect(await sort(crypto.randomUUID(), "to_triage")).toEqual({ ok: false, error: "forbidden" });
    // A finding of the reading before: the screen shows the latest one.
    await run();
    expect(await sort(row.id, "dismissed", "legitimate_difference")).toEqual({
      ok: false,
      error: "staleReading",
    });
    expect(triageRows()).toBe(before);
  });
});

describe("a question to the project manager", () => {
  it("is refused on a finding whose every source is internal, and taken once its piece is recorded as submitted", async () => {
    const { findings } = await register();
    const alone = pick(findings, "piece_only_in_tender");
    expect(alone.contractSided).toBe(false);
    expect(alone.sources.map((s) => [s.side, s.submitted])).toEqual([["tender", false]]);
    expect(await sort(alone.id, "question", null, "Plan absent des pièces signées")).toEqual({
      ok: false,
      error: "internalOnly",
    });
    // A finding that cites a signed piece may be asked about, whatever the tender side is.
    const changed = pick(findings, "article_changed", AS_PRICED.changedArticle);
    expect(changed.contractSided).toBe(true);
    expect(await sort(changed.id, "question", null, "Quelle vitesse retenir ?")).toEqual({
      ok: true,
    });
    const quantity = pick(findings, "row_quantity_changed");
    expect(await sort(quantity.id, "question", null, "Quantité de gaine à confirmer")).toEqual({
      ok: true,
    });
    // A person records the drawing as handed to the client: its finding may now be a question.
    await ok(
      t.owner.db.rpc("record_tender_standing", {
        p_piece_id: piece.drawing,
        p_standing: "submitted",
      }),
    );
    expect(await sort(alone.id, "question", null, "Plan absent des pièces signées")).toEqual({
      ok: true,
    });
  });

  it("leaves in the export the contract side only, in both locales", async () => {
    const { findings } = await register();
    const changed = pick(findings, "article_changed", AS_PRICED.changedArticle);
    const tenderPassage = changed.sources.find((s) => s.side === "tender")?.passage as string;
    const signedPassage = changed.sources.find((s) => s.side === "baseline")?.passage as string;
    expect(tenderPassage.length).toBeGreaterThan(10);
    expect(signedPassage).not.toBe(tenderPassage);
    for (const locale of ["en", "fr"] as const) {
      const file = await cells(await exportTenderQuestions(t.owner.db, t.projectId, locale));
      const rows = file.sheets[0]?.rows ?? [];
      expect(rows[0]?.[2]).toBe(locale === "fr" ? "Constat" : "Finding");
      // The three questions, numbered.
      expect(rows.slice(1).map((r) => r[0])).toEqual(["1", "2", "3"]);
      // The signed side of each is there: its passage, its piece, the quantity as signed.
      expect(file.text).toContain(signedPassage);
      expect(file.text).toContain("CCTP CVC indice B.docx");
      expect(file.text).toContain(AS_PRICED.changedRow.baseline);
      expect(file.text).toContain("Quelle vitesse retenir ?");
      // Nothing of an internal piece: no passage, no file name, no quantity as priced.
      expect(file.text).not.toContain(tenderPassage);
      expect(file.text).not.toContain("indice A");
      expect(file.text).not.toContain("DPGF CVC.xlsx");
      // No value of the tender side either: the quantity as priced stays out.
      expect(file.text).not.toMatch(/Submitted|Remis/);
      // The drawing was recorded as submitted: its name leaves.
      expect(file.text).toContain(AS_PRICED.drawing.split("/").pop());
      expect(file.text).toContain(locale === "fr" ? "Non validé" : "Not validated");
      expect(findBannedWords(file.text)).toEqual([]);
    }
  });

  it("lets the tender side of a question leave once its piece is recorded as submitted, and withholds a question that became internal", async () => {
    await ok(
      t.owner.db.rpc("record_tender_standing", { p_piece_id: piece.dpgf, p_standing: "submitted" }),
    );
    const open = await cells(await exportTenderQuestions(t.owner.db, t.projectId, "en"));
    expect(open.text).toContain(`Submitted: ${AS_PRICED.changedRow.tender}`);
    // The drawing is corrected back to internal: its question stays recorded, is counted as
    // withheld, and leaves the export.
    await ok(
      t.owner.db.rpc("record_tender_standing", {
        p_piece_id: piece.drawing,
        p_standing: "internal",
      }),
    );
    const { view, findings } = await register();
    expect(pick(findings, "piece_only_in_tender")).toMatchObject({
      status: "question",
      contractSided: false,
    });
    expect(view.questionsWithheld).toBe(1);
    const file = await cells(await exportTenderQuestions(t.owner.db, t.projectId, "fr"));
    expect((file.sheets[0]?.rows ?? []).slice(1)).toHaveLength(2);
    expect(file.text).not.toContain(AS_PRICED.drawing.split("/").pop());
    await ok(
      t.owner.db.rpc("record_tender_standing", { p_piece_id: piece.dpgf, p_standing: "internal" }),
    );
  });
});

describe("the handover sheet", () => {
  it("lists per work package what the register holds, each figure the length of its list", async () => {
    const sheet = await readTenderHandover(t.owner.db, t.projectId);
    const { findings } = await register();
    const current = findings.filter((f) => f.change !== "lifted");
    const group = (id: string) => sheet.groups.find((g) => g.workPackageId === id);
    const a = group(t.wp.A);
    // The two pieces of work package A, and the drawing under what is common.
    expect(a?.pieces.map((p) => [p.fileName, p.kind, p.standing])).toEqual([
      [AS_PRICED.cctp.split("/").pop(), "tender_document", "internal"],
      [AS_PRICED.dpgf.split("/").pop(), "tender_document", "internal"],
    ]);
    expect(group("common")?.pieces.map((p) => p.id)).toEqual([piece.drawing]);
    expect(a?.pairs.different).toHaveLength(2);
    expect(group("common")?.pairs.only_in_tender).toHaveLength(1);
    // The watch point and the questions recorded above, under their work package.
    expect(a?.watchPoints.map((f) => [f.kind, f.note])).toEqual([
      ["row_only_in_baseline", "Piège à son à prévoir au planning"],
    ]);
    expect(a?.questions.map((f) => f.kind).sort()).toEqual([
      "article_changed",
      "row_quantity_changed",
    ]);
    // Every list of the sheet is one of the register's, whole: nothing is counted twice or lost.
    const all = (list: "watchPoints" | "questions") =>
      new Set(sheet.groups.flatMap((g) => g[list].map((f) => f.id)));
    expect(all("watchPoints")).toEqual(
      new Set(current.filter((f) => f.status === "watch_point").map((f) => f.id)),
    );
    expect(all("questions")).toEqual(
      new Set(current.filter((f) => f.status === "question").map((f) => f.id)),
    );
    expect(sheet.toTriage).toBe(
      current.filter((f) => f.status === "to_triage" && !f.informative).length,
    );
    // The signed pieces nothing of the tender file is set against, under their own work package.
    expect(group(t.wp.B)?.pairs.only_in_baseline).toHaveLength(1);
  });

  it("exports the same lists, headed as internal, each count equal to the rows it counts, without score, percentage or colour", async () => {
    const sheet = await readTenderHandover(t.owner.db, t.projectId);
    for (const locale of ["en", "fr"] as const) {
      const file = await cells(await exportTenderHandover(t.owner.db, t.projectId, locale));
      const [figures, pieces, pairs, watchPoints, questions, items, priced] = file.sheets;
      const internal = locale === "fr" ? "Document interne" : "Internal document";
      // The rows above the lists: the statement, then the column heads.
      const HEAD =
        (figures?.rows ?? []).findIndex(
          (r) => r[0] === translate(locale, "tender.handover.columns.workPackage"),
        ) + 1;
      expect(HEAD).toBeGreaterThan(4);
      for (const s of file.sheets) {
        expect(s.rows[1]?.[0]).toContain(internal);
        expect(s.rows[1]?.[0]).toContain(locale === "fr" ? "de l'offre" : "of the offer");
      }
      const label = (g: (typeof sheet.groups)[number]) =>
        g.code ?? (locale === "fr" ? "Commun à tous les lots" : "Common to all work packages");
      const listed = (s: typeof figures, group: string, state?: string) =>
        (s?.rows ?? [])
          .slice(HEAD)
          .filter((r) => r[0] === group && (state === undefined || r[1] === state)).length;
      const figureRows = (figures?.rows ?? []).slice(HEAD);
      let checked = 0;
      for (const g of sheet.groups) {
        const rowsOf = figureRows.filter((r) => r[0] === label(g));
        const counts = figuresOf(g);
        expect(rowsOf.map((r) => Number(r[2]))).toEqual(counts.map((c) => c.count));
        // Then the list each figure counts, row for row.
        expect(listed(pieces, label(g))).toBe(counts[0]?.count);
        PAIR_STATES.forEach((state, i) => {
          expect(
            listed(pairs, label(g), translate(locale, `tender.comparison.pairs.states.${state}`)),
          ).toBe(counts[i + 1]?.count);
        });
        expect(listed(watchPoints, label(g))).toBe(counts[6]?.count);
        expect(listed(questions, label(g))).toBe(counts[7]?.count);
        // R90: the validated items of the offer assumptions register; this project has none.
        expect(counts[8]).toEqual({ figure: "offer_items", count: 0 });
        expect(listed(items, label(g))).toBe(0);
        // R91: the equipment priced by a quote linked to a line; this project has none.
        expect(counts[9]).toEqual({ figure: "priced_equipment", count: 0 });
        expect(listed(priced, label(g))).toBe(0);
        checked += counts.length;
      }
      expect(checked).toBe(sheet.groups.length * 10);
      // What is still to triage is said above the lists of every sheet, never as a figure
      // without its list.
      expect(sheet.toTriage).toBeGreaterThan(0);
      const toTriage = translatePlural(locale, "tender.handover.toTriage", sheet.toTriage);
      for (const s of file.sheets)
        expect(s.rows.slice(0, HEAD - 1).map((r) => r[0])).toContain(toTriage);
      expect(figureRows).toHaveLength(sheet.groups.length * 10);
      // No score, no percentage, no colour: no cell is filled or coloured, no text holds a
      // percent sign or a banned word.
      expect(file.text).not.toMatch(/%|score|taux|rate\b/i);
      expect(findBannedWords(file.text)).toEqual([]);
      for (const s of file.book.worksheets)
        s.eachRow((row) =>
          row.eachCell((cell) => {
            const fill = cell.fill as { type?: string; pattern?: string } | undefined;
            expect(fill?.type === "pattern" ? fill.pattern : "none").toBe("none");
            expect(cell.font?.color?.argb).toBeUndefined();
          }),
        );
    }
  });
});

describe("who reads the register", () => {
  it("gives no finding, no status, no sheet and no export to an account that does not read the tender file", async () => {
    expect(triageRows()).toBeGreaterThan(3);
    const first = (await register()).findings[0] as Found;
    for (const who of [t.checker, t.limited, t.do1, t.revoked]) {
      expect((await who.db.rpc("reads_tender", { p_project_id: t.projectId })).data).not.toBe(true);
      expect(
        (await who.db.rpc("tender_register", { p_project_id: t.projectId })).data ?? [],
      ).toEqual([]);
      const rows = await who.db
        .from("tender_finding_triage")
        .select("id")
        .eq("project_id", t.projectId);
      expect(rows.data ?? []).toEqual([]);
      expect(await sort(first.id, "to_triage", null, null, who.db)).toEqual({
        ok: false,
        error: "forbidden",
      });
      // What the screens and the exports would read for such an account: nothing.
      const sheet = await readTenderHandover(who.db, t.projectId);
      expect(sheet.groups.flatMap((g) => [...g.pieces, ...g.watchPoints, ...g.questions])).toEqual(
        [],
      );
      const questions = await cells(await exportTenderQuestions(who.db, t.projectId, "en"));
      expect((questions.sheets[0]?.rows ?? []).slice(1)).toEqual([]);
      const feedback = await who.db.rpc("send_feedback", {
        p_subject_kind: "tender_finding",
        p_subject_id: first.id,
        p_category: "wrong",
      });
      expect(feedback.error?.code).toBe("42501");
      // A finding that exists is refused in the words of one that does not: neither call tells
      // such an account whether an identifier is a finding of the tender file.
      const unknown = crypto.randomUUID();
      const refusal = async (id: string) => {
        const sorted = await who.db.rpc("triage_tender_finding", {
          p_finding_id: id,
          p_status: "to_triage",
        });
        const sent = await who.db.rpc("send_feedback", {
          p_subject_kind: "tender_finding",
          p_subject_id: id,
          p_category: "wrong",
        });
        return [sorted.error, sent.error].map((e) => ({
          code: e?.code,
          message: e?.message,
          details: e?.details,
          hint: e?.hint,
        }));
      };
      const existing = await refusal(first.id);
      expect(existing.map((e) => e.code)).toEqual(["42501", "42501"]);
      expect(existing).toEqual(await refusal(unknown));
    }
  });

  it("is closed to the server's own key", async () => {
    const service = serviceClient();
    expect((await service.from("tender_finding_triage").select("id").limit(1)).error?.code).toBe(
      "42501",
    );
    expect((await service.rpc("tender_register", { p_project_id: t.projectId })).error?.code).toBe(
      "42501",
    );
    const first = (await register()).findings[0] as Found;
    expect(
      (
        await service.rpc("triage_tender_finding", {
          p_finding_id: first.id,
          p_status: "to_triage",
        })
      ).error?.code,
    ).toBe("42501");
  });

  it("lets a named reader who does not write read the register and sort nothing", async () => {
    await ok(
      t.owner.db.rpc("grant_tender_reader", {
        p_project_id: t.projectId,
        p_user_id: t.checker.userId,
      }),
    );
    const { view, findings } = await register(t.checker.db);
    expect(view.canWrite).toBe(false);
    expect(findings.length).toBeGreaterThan(6);
    expect(await sort((findings[0] as Found).id, "to_triage", null, null, t.checker.db)).toEqual({
      ok: false,
      error: "forbidden",
    });
    await ok(
      t.owner.db.rpc("withdraw_tender_reader", {
        p_project_id: t.projectId,
        p_user_id: t.checker.userId,
      }),
    );
  });

  it("writes each status to the audit trail, hidden from who does not read the tender file", async () => {
    const audit = async (db: Db) =>
      (await must(db.from("audit_event").select("table_name").eq("project_id", t.projectId)))
        .map((r) => r.table_name)
        .filter((name) => name === "tender_finding_triage");
    expect((await audit(t.owner.db)).length).toBe(triageRows());
    expect(await audit(t.checker.db)).toEqual([]);
  });

  it("takes feedback on a finding from a reader only, and shows it to the administrators alone", async () => {
    const first = (await register()).findings[0] as Found;
    await ok(
      t.owner.db.rpc("send_feedback", {
        p_subject_kind: "tender_finding",
        p_subject_id: first.id,
        p_category: "unclear",
        p_comment: "Le constat reprend une ligne de l'étude de prix.",
      }),
    );
    const mine = await must(
      t.owner.db
        .from("feedback")
        .select("subject_key, subject_version, validation_kind")
        .eq("subject_id", first.id),
    );
    expect(mine).toEqual([
      { subject_key: "tender_documents_as_priced", subject_version: 1, validation_kind: "feature" },
    ]);
    // Feedback is read by the administrators, who all read the tender file: no other account
    // reads the row, and what the row copies from the finding is nothing.
    for (const who of [t.checker, t.limited, t.do1]) {
      const theirs = await who.db
        .from("feedback")
        .select("subject_kind")
        .eq("project_id", t.projectId);
      expect(theirs.data ?? []).toEqual([]);
      expect((await who.db.rpc("feedback_export", { p_project_id: t.projectId })).error?.code).toBe(
        "42501",
      );
    }
    expect(
      ownerSql(
        `select count(*) from public.feedback where subject_id = '${first.id}' and detail is not null`,
      ),
    ).toBe("0");
    const own = await must(t.owner.db.rpc("feedback_export", { p_project_id: t.projectId }));
    expect(JSON.stringify(own)).toContain("tender_documents_as_priced");
  });
});

describe("a rerun after a change order", () => {
  it("keeps the status of what did not change, brings back what changed with its earlier status, and tells what is new or no longer found", async () => {
    const before = (await register()).findings;
    const unchanged = pick(before, "article_only_in_baseline", AS_PRICED.addedArticle);
    const changing = pick(before, "article_changed", AS_PRICED.changedArticle);
    expect(await sort(unchanged.id, "dismissed", "legitimate_difference")).toEqual({ ok: true });
    expect(await sort(changing.id, "dismissed", "other", "Vu avec le chiffrage")).toEqual({
      ok: true,
    });
    const statuses = triageRows();

    // A change order is accepted: it replaces the signed CCTP by its index D, where article 2.1
    // is written otherwise again. The change order's own sheet becomes a piece in force.
    const order = await must(
      t.owner.db.rpc("import_change_order", {
        p_project_id: t.projectId,
        p_file_name: "FM-01.pdf",
        ...storedAt(t.projectId),
        p_fragments: [
          { ordinal: 0, article: "1", page: 1, text: "FM 01 : le CCTP CVC passe à l'indice D." },
        ],
        p_number: "FM-01",
        p_work_package_ids: [t.wp.A],
      }),
    );
    for (const status of ["submitted", "accepted"] as const)
      await ok(
        t.owner.db.rpc("record_change_order_status", {
          p_document_id: order,
          p_status: status,
          p_reason: `Recorded ${status}`,
          ...(status === "accepted" && { p_effective_on: TODAY }),
        }),
      );
    await ok(
      t.owner.db.rpc("record_baseline_entry", {
        p_document_id: signed.cctp,
        p_in_baseline: false,
        p_effective_on: TODAY,
        p_reason: "Remplacé par l'indice D (FM-01)",
      }),
    );
    const replacing = await contractPiece("CCTP CVC indice D.docx", await buildAmendedCctp(), {
      kind: "cctp",
      workPackageIds: [t.wp.A],
    });
    expect(await recordTenderPair(t.owner.db, piece.cctp, "paired", replacing)).toEqual({
      ok: true,
    });
    // The drawing is set back to decide: its finding is no longer found.
    expect(await recordTenderPair(t.owner.db, piece.drawing, "undecided", null)).toEqual({
      ok: true,
    });
    await run();
    // The rerun itself recorded no status.
    expect(triageRows()).toBe(statuses);

    const { view, findings } = await register();
    // What did not change keeps its status.
    expect(pick(findings, "article_only_in_baseline", AS_PRICED.addedArticle)).toMatchObject({
      change: "unchanged",
      status: "dismissed",
      reason: "legitimate_difference",
      earlier: null,
    });
    expect(pick(findings, "row_only_in_baseline")).toMatchObject({
      change: "unchanged",
      status: "watch_point",
    });
    // What changed comes back to triage, with the status it had on the earlier text.
    const back = pick(findings, "article_changed", AS_PRICED.changedArticle);
    expect(back).toMatchObject({
      change: "changed",
      status: "to_triage",
      reason: null,
      note: null,
      earlier: { status: "dismissed", reason: "other", note: "Vu avec le chiffrage" },
    });
    expect(back.sources.find((s) => s.side === "baseline")?.passage).toContain(AMENDED_ARTICLE);
    // The drawing's finding is no longer found: listed apart, with the status it had, and not
    // sortable any more.
    const lifted = pick(findings, "piece_only_in_tender");
    expect(lifted).toMatchObject({ change: "lifted", status: "question" });
    expect(view.counts.lifted).toBeGreaterThanOrEqual(1);
    expect(await sort(lifted.id, "dismissed", "legitimate_difference")).toEqual({
      ok: false,
      error: "staleReading",
    });
    // Sorting the finding that came back holds on its new text.
    expect(await sort(back.id, "question", null, "Vitesse de l'indice D à confirmer")).toEqual({
      ok: true,
    });
    expect(pick((await register()).findings, "article_changed", "2.1")).toMatchObject({
      status: "question",
      earlier: null,
    });
  }, 180_000);
});
