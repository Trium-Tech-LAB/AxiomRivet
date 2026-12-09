import { beforeAll, describe, expect, it } from "vitest";
import { importSpecificationFile, sha256 } from "@/lib/specification/import.server";
import { normalText } from "@/lib/tender/compare";
import {
  readTenderComparison,
  recordTenderPair,
  runTenderComparison,
} from "@/lib/tender/compare.server";
import { importTenderDrop, type TenderDecision } from "@/lib/tender/import.server";
import {
  AS_PRICED,
  buildReplacingCctp,
  buildSignedPieces,
  buildTenderFile,
  SAME_AS_BASELINE,
} from "../fixtures/tender";
import { type AccessProject, accessProject, ok } from "./access-setup";
import { type Db, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R87: the tender documents as priced, set against the signed baseline. A person pairs the
// pieces; the database works out the state of each pair; the server compares the paired pieces
// article by article and row by row. An unconfirmed pair gives no finding.

let t: AccessProject;
let fixture: Awaited<ReturnType<typeof buildTenderFile>>;
let piece: { cctp: string; dpgf: string; drawing: string; ccap: string };
let signed: { cctp: string; dpgf: string; ccap: string };
/** The contract pieces the project held before this file's own: nothing is set against them. */
let others: string[];

const TODAY = new Date().toISOString().slice(0, 10);
const TABLES = [
  "tender_pair",
  "tender_reading",
  "tender_reading_pair",
  "tender_finding",
  "tender_finding_source",
] as const;
const count = (query: string) => Number(ownerSql(`select count(*) from ${query}`));
const rows = (table: string) => count(`public.${table} where project_id = '${t.projectId}'`);

const pairsNow = async (db: Db = t.owner.db) =>
  must(db.rpc("tender_pairs_at", { p_project_id: t.projectId, p_effective_on: TODAY }));
const stateOf = async (pieceId: string) =>
  (await pairsNow()).find((p) => p.piece_id === pieceId)?.state;

async function run() {
  const result = await runTenderComparison(t.owner.db, t.projectId, TODAY);
  if (!result.ok) throw new Error(result.error);
  const view = await readTenderComparison(t.owner.db, t.projectId, TODAY);
  if (view.reading?.id !== result.readingId) throw new Error("the latest reading is not this one");
  return view.reading;
}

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

beforeAll(async () => {
  t = await accessProject();
  fixture = await buildTenderFile();
  others = (
    await must(
      t.owner.db.rpc("tender_baseline_pieces", {
        p_project_id: t.projectId,
        p_effective_on: TODAY,
        p_recorded_at: new Date().toISOString(),
      }),
    )
  ).map((d) => d.document_id);

  // The four pieces of the tender documents as priced.
  const paths = [AS_PRICED.cctp, AS_PRICED.dpgf, AS_PRICED.drawing, SAME_AS_BASELINE.path];
  const kinds = ["cctp", "dpgf", "drawing", "ccap"] as const;
  const decisions: TenderDecision[] = paths.map((path, i) => ({
    sha256: sha256(fixture.files[path] as Uint8Array),
    kind: "tender_document",
    standing: "internal",
    pieceKind: kinds[i],
    index: path === AS_PRICED.cctp ? "A" : null,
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
    imported.outcomes.find((o) => o.path === path && o.ok) as { pieceId: string };
  piece = {
    cctp: id(AS_PRICED.cctp).pieceId,
    dpgf: id(AS_PRICED.dpgf).pieceId,
    drawing: id(AS_PRICED.drawing).pieceId,
    ccap: id(SAME_AS_BASELINE.path).pieceId,
  };

  // The signed baseline: the same CCAP, the CCTP at index B, the signed DPGF.
  const pieces = await buildSignedPieces();
  signed = {
    ccap: await contractPiece(
      "CCAP signé.docx",
      fixture.files[SAME_AS_BASELINE.path] as Uint8Array,
      {
        kind: "ccap",
      },
    ),
    cctp: await contractPiece("CCTP CVC indice B.docx", pieces.cctp, { kind: "cctp" }),
    dpgf: await contractPiece("DPGF CVC signé.xlsx", pieces.dpgf, {
      kind: "dpgf",
      dpgf: { sheet: AS_PRICED.sheet, mapping: AS_PRICED.baselineMapping },
    }),
  };
}, 240_000);

describe("the pairs", () => {
  it("pairs the same bytes by themselves, proposes the rest, and holds nothing as decided", async () => {
    const view = await readTenderComparison(t.owner.db, t.projectId, TODAY);
    const of = (id: string) => view.pairs.find((p) => p.piece?.id === id);
    expect(of(piece.ccap)).toMatchObject({ state: "identical", document: { id: signed.ccap } });
    // The rules propose the signed piece of the same kind and the closest title; nothing is
    // decided, and a drawing, which the baseline does not hold, gets no proposal.
    expect(of(piece.dpgf)).toMatchObject({ state: "undecided", proposedDocumentId: signed.dpgf });
    expect(of(piece.cctp)?.state).toBe("undecided");
    expect(of(piece.cctp)).toMatchObject({ proposedDocumentId: signed.cctp });
    expect(of(piece.drawing)).toMatchObject({ state: "undecided", proposedDocumentId: null });
    expect(rows("tender_pair")).toBe(0);
  });

  it("gives no finding while no pair is confirmed, and does not call a signed piece missing", async () => {
    const reading = await run();
    expect(reading.findings).toEqual([]);
    expect(reading.counts).toMatchObject({
      identical: 1,
      different: 0,
      only_in_tender: 0,
      only_in_baseline: 0,
      // Three tender pieces, and every signed piece nothing is set against yet.
      undecided: 3 + 2 + others.length,
    });
  });

  it("refuses a finding on a pair nobody confirmed, whatever it cites", async () => {
    const fragment = await must(
      t.owner.db
        .from("tender_fragment")
        .select("id, text")
        .eq("piece_id", piece.cctp)
        .limit(1)
        .single(),
    );
    const forged = (finding: object) =>
      t.owner.db.rpc("record_tender_reading", {
        p_project_id: t.projectId,
        p_pass: "documents_as_priced",
        p_effective_on: TODAY,
        p_findings: [finding] as never,
      });
    // One side only, on a pair that is not confirmed.
    const oneSided = await forged({
      kind: "article_only_in_tender",
      piece_id: piece.cctp,
      document_id: signed.cctp,
      ref: "2.1",
      sources: [{ side: "tender", fragment_id: fragment.id, passage: fragment.text }],
      basis: [{ side: "tender", fragment_id: fragment.id }],
    });
    expect(oneSided.error?.code).toBe("23514");
    // The refusal names a position, never a text.
    expect(oneSided.error?.message).toMatch(/^finding 1:/);
    expect(JSON.stringify(oneSided.error)).not.toContain(fragment.text.slice(0, 20));
    // Nor a finding on whole pieces, which only the database writes.
    const whole = await forged({
      kind: "piece_differs",
      piece_id: piece.cctp,
      document_id: signed.cctp,
    });
    expect(whole.error?.code).toBe("23514");
  });

  it("takes a decision only from an account that writes the tender file, on a contract piece", async () => {
    for (const who of [t.checker, t.limited, t.do1]) {
      const refused = await who.db.rpc("record_tender_pair", {
        p_piece_id: piece.cctp,
        p_decision: "paired",
        p_document_id: signed.cctp,
      });
      expect(refused.error?.code).toBe("42501");
    }
    // A piece of another project, and a piece that is not of the tender documents.
    const elsewhere = await accessProject();
    expect(await recordTenderPair(t.owner.db, piece.cctp, "paired", elsewhere.docs.cctpA)).toEqual({
      ok: false,
      error: "notInBaseline",
    });
    expect(await recordTenderPair(t.owner.db, piece.cctp, "paired", null)).toEqual({
      ok: false,
      error: "notInBaseline",
    });
    expect(rows("tender_pair")).toBe(0);
  }, 120_000);
});

describe("the differences", () => {
  let reading: Awaited<ReturnType<typeof run>>;

  beforeAll(async () => {
    for (const [pieceId, documentId] of [
      [piece.cctp, signed.cctp],
      [piece.dpgf, signed.dpgf],
    ] as const)
      expect(await recordTenderPair(t.owner.db, pieceId, "paired", documentId)).toEqual({
        ok: true,
      });
    expect(await recordTenderPair(t.owner.db, piece.drawing, "no_counterpart", null)).toEqual({
      ok: true,
    });
    reading = await run();
  });

  it("gives each pair one state, and counts the identical piece without a finding", () => {
    expect(reading.counts).toMatchObject({
      identical: 1,
      different: 2,
      only_in_tender: 1,
      only_in_baseline: others.length,
      undecided: 0,
    });
    expect(reading.findings.filter((f) => f.pieceId === piece.ccap)).toEqual([]);
    expect(reading.findings.filter((f) => f.documentId === signed.ccap)).toEqual([]);
  });

  it("finds each planted difference, with both sides cited", () => {
    const of = (kind: string, pieceId: string | null) =>
      reading.findings.filter((f) => f.kind === kind && f.pieceId === pieceId);
    const sides = (f: (typeof reading.findings)[number]) => f.sources.map((s) => s.side).sort();

    // Whole pieces: two pairs that differ, one piece only in the tender file, and every signed
    // piece nothing was set against.
    expect(of("piece_differs", piece.cctp)[0]?.detail).toMatchObject({ tender_index: "A" });
    expect(of("piece_differs", piece.dpgf)).toHaveLength(1);
    expect(of("piece_only_in_tender", piece.drawing)).toHaveLength(1);
    expect(
      reading.findings
        .filter((f) => f.kind === "piece_only_in_baseline")
        .map((f) => f.documentId)
        .sort(),
    ).toEqual([...others].sort());

    // The CCTP: article 2.1 changed, article 2.3 added in the signed piece.
    const changed = of("article_changed", piece.cctp);
    expect(changed.map((f) => f.detail.article)).toEqual([AS_PRICED.changedArticle]);
    expect(sides(changed[0] as never)).toEqual(["baseline", "tender"]);
    expect(changed[0]?.sources.find((s) => s.side === "tender")?.passage).toContain("4 m/s");
    expect(changed[0]?.sources.find((s) => s.side === "baseline")?.passage).toContain("5 m/s");
    const added = of("article_only_in_baseline", piece.cctp);
    expect(added.map((f) => f.detail.article)).toEqual([AS_PRICED.addedArticle]);
    // The side that does not carry the article is cited as the whole piece.
    expect(added[0]?.sources).toEqual([
      expect.objectContaining({
        side: "baseline",
        passage: expect.stringContaining("2.3 Bouches"),
      }),
      { side: "tender", name: "CCTP CVC indice A.docx", passage: null },
    ]);
    expect(of("article_only_in_tender", piece.cctp)).toEqual([]);

    // The DPGF: one quantity changed, one row added; the tender rows carry a number, the signed
    // ones none, so they are matched by their designation.
    const quantity = of("row_quantity_changed", piece.dpgf);
    expect(quantity.map((f) => f.detail)).toEqual([
      {
        tender_quantity: AS_PRICED.changedRow.tender,
        tender_unit: "ml",
        baseline_quantity: AS_PRICED.changedRow.baseline,
        baseline_unit: "ml",
        changed: ["quantity"],
      },
    ]);
    expect(sides(quantity[0] as never)).toEqual(["baseline", "tender"]);
    expect(of("row_only_in_baseline", piece.dpgf)[0]?.sources[0]?.passage).toContain(
      AS_PRICED.addedRow,
    );
    expect(of("row_only_in_tender", piece.dpgf)).toEqual([]);
    expect(reading.findings.filter((f) => f.informative)).toEqual([]);
  });

  it("counts the paragraphs without a number that moved, and reports none of them as changed", () => {
    expect(reading.counts).toMatchObject({
      articles_compared: 4,
      articles_identical: 3,
      unnumbered_unmatched_tender: 1,
      unnumbered_unmatched_baseline: 1,
      rows_compared: 6,
      rows_identical: 5,
      quantities_not_compared: 0,
      pairs_not_compared: 0,
    });
    const cited = reading.findings.flatMap((f) => f.sources.map((s) => s.passage ?? ""));
    for (const paragraph of AS_PRICED.preamble)
      expect(cited.some((passage) => passage.includes(paragraph))).toBe(false);
  });

  it("cites only exact passages of fragments of the pair, in tables of the tender file", () => {
    // Every passage is a substring of its fragment, and the fragment is of the piece named.
    expect(
      count(`public.tender_finding_source s where s.project_id = '${t.projectId}'
        and s.passage is not null and not exists (
          select 1 from public.tender_fragment f where f.id = s.tender_fragment_id
            and f.piece_id = s.piece_id and position(s.passage in f.text) > 0
          union all
          select 1 from public.fragment f where f.id = s.fragment_id
            and f.document_id = s.document_id and position(s.passage in f.text) > 0)`),
    ).toBe(0);
    expect(
      count(`public.tender_finding_source where project_id = '${t.projectId}'`),
    ).toBeGreaterThan(6);
    // The key of a finding is the database's, and no two findings of a reading share one.
    expect(
      count(`(select 1 from public.tender_finding where reading_id = '${reading.id}'
        group by finding_key having count(*) > 1) x`),
    ).toBe(0);
  });

  it("reads the same text as the database when spaces differ", () => {
    const text = "  La vitesse\u00a0de l'air\n\tne dépasse\u202fpas 4 m/s.\u2003";
    expect(
      ownerSql(
        `select public.tender_normal_text(E'${text.replaceAll("'", "''").replaceAll("\n", "\\n").replaceAll("\t", "\\t")}')`,
      ),
    ).toBe(normalText(text));
  });

  it("keeps the key of a finding from one reading to the next when nothing changed", async () => {
    const keys = (id: string) =>
      ownerSql(`select string_agg(k, ',' order by k)
        from (select kind || ':' || object_key || ':' || finding_key as k
          from public.tender_finding where reading_id = '${id}') f`);
    const before = keys(reading.id);
    const again = await run();
    expect(again.id).not.toBe(reading.id);
    expect(keys(again.id)).toBe(before);
    // No object key names the signed piece of a pair.
    expect(
      count(`public.tender_finding where reading_id = '${again.id}' and piece_id is not null
        and object_key like '%' || document_id::text || '%'`),
    ).toBe(0);
  });
});

describe("what a reading takes from its caller", () => {
  type Cited = { id: string; text: string; quantity?: string | null };
  let article: { tender: Cited; baseline: Cited };
  let rowOf: { tender: Cited; baseline: Cited };
  const record = (findings: object[], more: object = {}) =>
    t.owner.db.rpc("record_tender_reading", {
      p_project_id: t.projectId,
      p_pass: "documents_as_priced",
      p_effective_on: TODAY,
      p_findings: findings as never,
      p_compared: [
        { piece_id: piece.cctp, document_id: signed.cctp },
        { piece_id: piece.dpgf, document_id: signed.dpgf },
      ],
      ...more,
    });
  const cited = (pair: { tender: Cited; baseline: Cited }) => ({
    sources: [
      { side: "tender", fragment_id: pair.tender.id, passage: pair.tender.text },
      { side: "baseline", fragment_id: pair.baseline.id, passage: pair.baseline.text },
    ],
    basis: [
      { side: "tender", fragment_id: pair.tender.id },
      { side: "baseline", fragment_id: pair.baseline.id },
    ],
  });

  beforeAll(async () => {
    const first = async (table: "tender_fragment" | "fragment", column: string, id: string) =>
      must(
        t.owner.db
          .from(table as "fragment")
          .select(table === "fragment" ? "id, text" : "id, text, quantity")
          .eq(column as "document_id", id)
          .order("ordinal")
          .limit(1)
          .single(),
      ) as unknown as Cited;
    article = {
      tender: await first("tender_fragment", "piece_id", piece.cctp),
      baseline: await first("fragment", "document_id", signed.cctp),
    };
    rowOf = {
      // A row that carries a quantity: the first rows of the workbook are chapter titles.
      tender: await must(
        t.owner.db
          .from("tender_fragment")
          .select("id, text, quantity")
          .eq("piece_id", piece.dpgf)
          .not("quantity", "is", null)
          .order("ordinal")
          .limit(1)
          .single(),
      ),
      baseline: await first("fragment", "document_id", signed.dpgf),
    };
  });

  it("records as many findings as one reading holds within a call, and refuses one more", async () => {
    const pair = cited(article);
    const findings = Array.from({ length: 1501 }, (_, i) => ({
      kind: "article_changed",
      piece_id: piece.cctp,
      document_id: signed.cctp,
      ref: `9.${i + 1}`,
      detail: { article: `9.${i + 1}` },
      ...pair,
    }));
    // A call of an account is cut after eight seconds (statement_timeout).
    const started = Date.now();
    const recorded = await record(findings.slice(0, 1500));
    expect(recorded.error).toBeNull();
    expect(Date.now() - started).toBeLessThan(6000);
    // Beside the findings on whole pieces, which the database works out itself.
    expect(
      count(`public.tender_finding where reading_id = '${recorded.data}'
        and kind = 'article_changed'`),
    ).toBe(1500);
    expect((await record(findings)).error?.code).toBe("22023");
  }, 60_000);

  it("names the pair's own pieces in every source, whatever the caller says of them", async () => {
    const pair = cited(article);
    const recorded = await record([
      {
        kind: "article_changed",
        piece_id: piece.cctp,
        document_id: signed.cctp,
        ref: "9.9",
        detail: { article: "9.9" },
        // Another piece and another document, slipped into the sources.
        sources: [
          { ...pair.sources[0], piece_id: piece.dpgf },
          { ...pair.sources[1], document_id: signed.ccap },
        ],
        basis: pair.basis,
      },
    ]);
    expect(recorded.error).toBeNull();
    expect(
      ownerSql(`select string_agg(distinct coalesce(s.piece_id, s.document_id)::text, ',' order by
          coalesce(s.piece_id, s.document_id)::text)
        from public.tender_finding_source s join public.tender_finding f on f.id = s.finding_id
        where f.reading_id = '${recorded.data}' and f.kind = 'article_changed'`),
    ).toBe([piece.cctp, signed.cctp].sort().join(","));
  });

  it("writes no name and no value of the caller's making in a detail or in the counts", async () => {
    const finding = (detail: object) => ({
      kind: "article_changed",
      piece_id: piece.cctp,
      document_id: signed.cctp,
      ref: "9.9",
      detail,
      ...cited(article),
    });
    const row = (detail: object) => ({
      kind: "row_quantity_changed",
      piece_id: piece.dpgf,
      document_id: signed.dpgf,
      ref: "n:9.9",
      detail,
      ...cited(rowOf),
    });
    const before = rows("tender_reading");
    for (const refused of [
      finding({ article: "9.9", note: "libre" }),
      finding({ article: "8.8" }),
      finding({ article: "9.9", tender_fragments: "12 500" }),
      finding({ tender_quantity: "1" }),
      // A written quantity that is not the one of the row cited, on either side.
      row({ tender_quantity: "12 500,00", changed: ["quantity"] }),
      row({ baseline_quantity: "98 765,43", changed: ["quantity"] }),
      row({ changed: ["price"] }),
      row({ unit_price: "12" }),
    ]) {
      const answer = await record([refused]);
      expect(answer.error?.code).toBe("23514");
      expect(answer.error?.message).toMatch(/^finding 1:/);
    }
    // The quantity of the row cited is taken.
    expect(rowOf.tender.quantity).toBeTruthy();
    const taken = await record([
      row({ tender_quantity: rowOf.tender.quantity, changed: ["quantity"] }),
    ]);
    expect(taken.error).toBeNull();
    // Counts: the names of this pass only.
    for (const counts of [{ montant_total_ht: 125000 }, { identical: 99, score: 1 }]) {
      const answer = await record([], { p_counts: counts });
      expect(answer.error?.code).toBe("22023");
    }
    expect(rows("tender_reading")).toBe(before + 1);
  });

  it("records nothing when the pairs compared are not the pairs that differ", async () => {
    const before = rows("tender_reading");
    for (const compared of [
      [],
      [{ piece_id: piece.cctp, document_id: signed.cctp }],
      [
        { piece_id: piece.cctp, document_id: signed.cctp },
        { piece_id: piece.dpgf, document_id: signed.ccap },
      ],
    ]) {
      const answer = await record([], { p_compared: compared });
      expect(answer.error?.code).toBe("AR121");
    }
    expect(rows("tender_reading")).toBe(before);
  });
});

describe("a signed piece replaced", () => {
  it("does not hold a pairing with a piece no longer in force, and holds it again for the earlier instant", async () => {
    const keysOf = (id: string) =>
      Object.fromEntries(
        ownerSql(`select kind || ' ' || coalesce(detail ->> 'article', '') || '=' || finding_key
          from public.tender_finding where reading_id = '${id}' and piece_id = '${piece.cctp}'`)
          .split("\n")
          .map((line) => line.split("=") as [string, string]),
      );
    // A decision the person replaced does not come back when the pairing that replaced it
    // stops holding: "no counterpart", then paired again.
    expect(await recordTenderPair(t.owner.db, piece.cctp, "no_counterpart", null)).toEqual({
      ok: true,
    });
    expect(await stateOf(piece.cctp)).toBe("only_in_tender");
    expect(await recordTenderPair(t.owner.db, piece.cctp, "paired", signed.cctp)).toEqual({
      ok: true,
    });
    const earlierKeys = keysOf((await run()).id);
    const before = new Date().toISOString();

    // The signed CCTP leaves the baseline; index C replaces it.
    await ok(
      t.owner.db.rpc("record_baseline_entry", {
        p_document_id: signed.cctp,
        p_in_baseline: false,
        p_effective_on: TODAY,
        p_reason: "Remplacé par l'indice C",
      }),
    );
    const replacing = await contractPiece("CCTP CVC indice C.docx", await buildReplacingCctp(), {
      kind: "cctp",
    });
    expect(await stateOf(piece.cctp)).toBe("undecided");
    const undecided = await run();
    // While the tender CCTP is undecided, no signed piece is said to be only in the baseline,
    // and nothing is found on the pair that no longer holds.
    expect(undecided.counts).toMatchObject({ different: 1, only_in_baseline: 0 });
    expect(undecided.findings.filter((f) => f.pieceId === piece.cctp)).toEqual([]);
    expect(undecided.findings.filter((f) => f.kind === "piece_only_in_baseline")).toEqual([]);
    // As recorded before the replacement, the pairing holds.
    const earlier = await must(
      t.owner.db.rpc("tender_pairs_at", {
        p_project_id: t.projectId,
        p_effective_on: TODAY,
        p_recorded_at: before,
      }),
    );
    expect(earlier.find((p) => p.piece_id === piece.cctp)).toMatchObject({
      state: "different",
      document_id: signed.cctp,
    });

    // Paired with the replacing piece: what did not change keeps its key (R89 keeps its triage
    // by it), what index C changed is a new finding, and the pair itself is another.
    expect(await recordTenderPair(t.owner.db, piece.cctp, "paired", replacing)).toEqual({
      ok: true,
    });
    const keys = keysOf((await run()).id);
    expect(keys["article_changed 2.1"]).toBe(earlierKeys["article_changed 2.1"]);
    expect(keys["article_only_in_baseline 2.3"]).toBe(earlierKeys["article_only_in_baseline 2.3"]);
    expect(keys["article_changed 2.2"]).toMatch(/^[0-9a-f]{64}$/);
    expect(earlierKeys["article_changed 2.2"]).toBeUndefined();
    expect(keys["piece_differs "]).not.toBe(earlierKeys["piece_differs "]);
  });
});

describe("who reads a reading", () => {
  it("gives no pair, reading, finding or source to an account that does not read the tender file", async () => {
    expect(rows("tender_finding")).toBeGreaterThan(0);
    for (const who of [t.checker, t.limited, t.do1, t.revoked]) {
      for (const table of TABLES) {
        const { data, error } = await who.db
          .from(table)
          .select("project_id")
          .eq("project_id", t.projectId);
        if (error && error.code !== "42501") throw new Error(`${table}: ${error.code}`);
        expect(data ?? []).toEqual([]);
      }
      expect((await pairsNow(who.db)) ?? []).toEqual([]);
      expect(await runTenderComparison(who.db, t.projectId, TODAY)).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
  });

  it("is closed to the server's own key, and takes no row written by hand", async () => {
    for (const table of TABLES) {
      const { error } = await serviceClient().from(table).select("project_id").limit(1);
      expect({ table, code: error?.code }).toEqual({ table, code: "42501" });
    }
    const inserted = await t.owner.db.from("tender_pair").insert({
      project_id: t.projectId,
      piece_id: piece.drawing,
      decision: "undecided",
      decided_by: t.owner.userId,
    });
    expect(inserted.error?.code).toBe("42501");
  });

  it("writes a decision and a reading to the audit trail, hidden from who does not read the tender file", async () => {
    const audit = async (db: Db) =>
      (await must(db.from("audit_event").select("table_name").eq("project_id", t.projectId)))
        .map((r) => r.table_name)
        .filter((name) => name === "tender_pair" || name === "tender_reading");
    expect(new Set(await audit(t.owner.db))).toEqual(new Set(["tender_pair", "tender_reading"]));
    expect(await audit(t.checker.db)).toEqual([]);
  });
});
