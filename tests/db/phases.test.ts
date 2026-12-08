import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { importExecutionFile, importMinutesFile } from "@/lib/execution/import.server";
import { searchProject } from "@/lib/search/screen.server";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { DATASHEET_PDF } from "../fixtures/english";
import { CCTP_NUMBERED, SCAN_PDF } from "../fixtures/expected";
import {
  EXECUTION_DRAWING,
  METHOD_STATEMENT_DOCX,
  MINUTES_DOCX,
  MINUTES_PDF,
  PHASE_TERM,
} from "../fixtures/phases";
import { addExternal, ok } from "./access-setup";
import { type Db, digest, newUser } from "./helpers";
import { deposit, event, importReturn, must, registerTeam, TODAY } from "./register-setup";

// R15 (step 44): execution documents, review returns and site minutes indexed by phase; the guard
// that only the contract and its change orders are cited as what was signed; R11 on the new sources.

const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );
const file = (name: string) => ({ name, type: "", bytes: fixture(name) });

let t: Awaited<ReturnType<typeof registerTeam>>;
let db: Db;
const wp = { A: "", B: "" };
const entry: Record<"note" | "sheet" | "method" | "drawing", string> = {
  note: "",
  sheet: "",
  method: "",
  drawing: "",
};
const doc = {} as Record<
  | "cctp"
  | "note"
  | "sheet"
  | "method"
  | "drawing"
  | "minutes12"
  | "minutes13"
  | "return"
  | "replies",
  string
>;

async function newEntry(
  code: string,
  kind: "calculation_note" | "datasheet" | "method_statement" | "drawing",
  wpId: string,
) {
  const { id } = await must(
    db
      .from("register_entry")
      .insert({
        project_id: t.projectId,
        code,
        title: `Titre ${code}`,
        kind,
        work_package_id: wpId,
      })
      .select("id")
      .single(),
  );
  return id;
}

async function imported(result: Promise<{ ok: boolean; documentId?: string; error?: string }>) {
  const r = await result;
  if (!r.ok || !r.documentId) throw new Error(`import refused: ${r.error}`);
  return r.documentId;
}

const search = (query: string, extra: Parameters<typeof searchProject>[2] = {}) =>
  searchProject(db, t.projectId, { q: query, ...extra });

beforeAll(async () => {
  t = await registerTeam();
  db = t.owner.db;
  for (const code of ["A", "B"] as const)
    wp[code] = await must(
      db.rpc("create_work_package", {
        p_project_id: t.projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: "hvac",
      }),
    );
  const cctp = await importSpecificationFile(db, t.projectId, file(CCTP_NUMBERED.file));
  if (!cctp.ok) throw new Error(cctp.error);
  doc.cctp = cctp.documentId;

  entry.note = await newEntry("EXE-NDC-001", "calculation_note", wp.A);
  entry.sheet = await newEntry("EXE-FT-001", "datasheet", wp.A);
  entry.method = await newEntry("EXE-MO-001", "method_statement", wp.A);
  entry.drawing = await newEntry("EXE-PL-001", "drawing", wp.A);
  for (const id of [entry.note, entry.sheet, entry.method])
    await ok(event(db, id, "drafted", { index: "A" }));
  // The drawing's index B is deposited today.
  await deposit(t, entry.drawing, "B");

  const execution = (id: string, name: string, index = "A") =>
    imported(importExecutionFile(db, t.projectId, file(name), { entryId: id, index }));
  doc.note = await execution(entry.note, NOTE_PDF.file);
  doc.sheet = await execution(entry.sheet, DATASHEET_PDF.file);
  doc.method = await execution(entry.method, METHOD_STATEMENT_DOCX.file);
  doc.drawing = await execution(entry.drawing, EXECUTION_DRAWING.file, "B");

  doc.minutes12 = await imported(
    importMinutesFile(db, t.projectId, file(MINUTES_PDF.file), {
      meetingNumber: MINUTES_PDF.number,
      meetingOn: MINUTES_PDF.meetingOn,
    }),
  );
  // No meeting date confirmed: these minutes count for no date.
  doc.minutes13 = await imported(
    importMinutesFile(db, t.projectId, file(MINUTES_DOCX.file), {
      meetingNumber: MINUTES_DOCX.number,
      workPackageIds: [wp.B],
    }),
  );

  // The client's return of the drawing's deposited index B, and our reply sheet to it.
  doc.return = await importReturn(db, t.projectId, "EXE-PL-001", "B", "VAO", [
    `Justifier le ${PHASE_TERM} des réseaux.`,
    "Compléter les hypothèses.",
  ]);
  const ret = await must(
    db.from("review_return").select("id").eq("document_id", doc.return).single(),
  );
  doc.replies = await must(
    db.rpc("import_reply_sheet", {
      p_review_return_id: ret.id,
      p_file_name: "reponses.xlsx",
      p_sha256: digest(),
      p_storage_path: `${t.projectId}/${digest()}`,
      p_source_entry_count: 1,
      p_skipped_entries: [],
      p_replies: [
        {
          ordinal: 1,
          anchor: { kind: "cell", sheet: "Réponses", cell: "C2" },
          reference: "1",
          reply_text: `Le ${PHASE_TERM} est justifié en annexe.`,
        },
      ],
    }),
  );
}, 300_000);

describe("each source under its phase", () => {
  it("finds the term under execution, review and site meeting, with code, index and date", async () => {
    const hits = await search(PHASE_TERM);
    const byDocument = new Map(hits.map((h) => [h.document_id, h]));
    expect(
      [doc.method, doc.drawing, doc.return, doc.replies, doc.minutes12, doc.minutes13].map((d) => {
        const h = byDocument.get(d);
        return h && [h.phase, h.source_code, h.source_index, h.review_code, h.source_date];
      }),
    ).toEqual([
      ["execution", "EXE-MO-001", "A", null, null],
      ["execution", "EXE-PL-001", "B", null, TODAY],
      ["review", "EXE-PL-001", "B", "VAO", "2025-11-20"],
      ["review", "EXE-PL-001", "B", "VAO", "2025-11-20"],
      ["site_meeting", "12", null, null, "2026-11-03"],
      ["site_meeting", "13", null, null, null],
    ]);
    // The calculation note, read by R19's reader, and the English datasheet.
    const note = await search("Vitesse maximale", { phase: "execution" });
    expect(note.map((h) => [h.document_id, h.source_code])).toEqual([[doc.note, "EXE-NDC-001"]]);
    const sheet = await search(DATASHEET_PDF.query, { phase: "execution" });
    expect(sheet.map((h) => h.document_id)).toContain(doc.sheet);
  });

  it("filters by phase, and counts minutes from their confirmed meeting date only", async () => {
    for (const phase of ["execution", "review", "site_meeting", "contract"] as const)
      expect((await search(PHASE_TERM, { phase })).every((h) => h.phase === phase)).toBe(true);
    const at = async (on: string) =>
      (await search(PHASE_TERM, { phase: "site_meeting", on })).map((h) => h.document_id);
    expect(await at("2026-12-01")).toEqual([doc.minutes12]);
    expect(await at("2026-11-02")).toEqual([]);
  });

  it("reads a drawing only around its annotations, and counts what it did not read", async () => {
    const drawing = await must(
      db
        .from("document")
        .select("source_entry_count, skipped_entries, fragment(text)")
        .eq("id", doc.drawing)
        .single(),
    );
    expect(drawing.source_entry_count).toBe(3);
    expect(drawing.skipped_entries).toHaveLength(1);
    expect(drawing.fragment).toHaveLength(2);
    const text = drawing.fragment.map((f) => f.text).join("\n");
    expect(text).toContain("Débit de soufflage 1200 m3/h.");
    expect(text).toContain("Gaine soufflage 500x300");
    expect(text).not.toContain(EXECUTION_DRAWING.unread);
  });

  it("gives every remark and reply of a return one review fragment", async () => {
    for (const [d, table] of [
      [doc.return, "comment"],
      [doc.replies, "reply"],
    ] as const) {
      const fragments = await must(db.from("fragment").select("phase").eq("document_id", d));
      const { count } = await db
        .from(table)
        .select("id", { count: "exact", head: true })
        .eq("document_id", d);
      expect(fragments.length).toBe(count);
      expect(fragments.every((f) => f.phase === "review")).toBe(true);
    }
  });

  it("refuses a scanned PDF and an index the register does not hold", async () => {
    expect(
      await importExecutionFile(db, t.projectId, file(SCAN_PDF.file), {
        entryId: entry.sheet,
        index: "A",
      }),
    ).toEqual({ ok: false, error: "pdfWithoutText" });
    expect(
      await importExecutionFile(db, t.projectId, file(SCAN_PDF.file), {
        entryId: entry.drawing,
        index: "B",
      }),
    ).toEqual({ ok: false, error: "pdfWithoutText" });
    expect(
      await importMinutesFile(db, t.projectId, file(SCAN_PDF.file), { meetingNumber: "14" }),
    ).toEqual({ ok: false, error: "pdfWithoutText" });
    expect(
      await importExecutionFile(db, t.projectId, file(METHOD_STATEMENT_DOCX.file), {
        entryId: entry.method,
        index: "Z",
      }),
    ).toEqual({ ok: false, error: "unknownEntry" });
    // Whatever the write path, the database holds the index to the register.
    const sha = digest();
    const direct = await db.rpc("import_execution_document", {
      p_project_id: t.projectId,
      p_file_name: "x.pdf",
      p_sha256: sha,
      p_storage_path: `${t.projectId}/${sha}`,
      p_fragments: [],
      p_entry_id: entry.method,
      p_index: "Z",
    });
    expect(direct.error?.code).toBe("23514");
  });
});

describe("the guard: only the contract and its change orders are cited as signed", () => {
  const fragmentOf = async (documentId: string) =>
    must(db.from("fragment").select("id, text").eq("document_id", documentId).limit(1).single());

  it("refuses an assessment, a requirement and an order of precedence citing another phase", async () => {
    const remark = await must(
      db.from("comment").select("id").eq("document_id", doc.return).limit(1).single(),
    );
    for (const source of [doc.method, doc.return, doc.minutes12, doc.drawing]) {
      const f = await fragmentOf(source);
      const assessment = await db.rpc("record_assessment", {
        p_comment_id: remark.id,
        p_technical_merit: "justified",
        p_contract_status: "in_scope",
        p_proposed_reply: "Voir la pièce.",
        p_origin: "human",
        p_status: "proposed",
        p_citations: [{ fragment_id: f.id, passage: f.text }],
      });
      expect({ source, code: assessment.error?.code }).toEqual({ source, code: "AR040" });
      const requirement = await db.rpc("propose_requirement", {
        p_fragment_id: f.id,
        p_text: "Exigence.",
        p_passage: f.text,
        p_origin: "human",
      });
      expect({ source, code: requirement.error?.code }).toEqual({ source, code: "AR040" });
      const precedence = await db.rpc("record_precedence_order", {
        p_project_id: t.projectId,
        p_ranks: [{ piece_kind: "cctp" }],
        p_citation_fragment_id: f.id,
        p_citation_passage: f.text,
      });
      expect({ source, code: precedence.error?.code }).toEqual({ source, code: "AR040" });
    }
    const contract = await fragmentOf(doc.cctp);
    const cited = await db.rpc("record_assessment", {
      p_comment_id: remark.id,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Voir le CCTP.",
      p_origin: "human",
      p_status: "proposed",
      p_citations: [{ fragment_id: contract.id, passage: contract.text }],
    });
    expect(cited.error).toBeNull();
  });

  it("never offers a fragment of another phase to the assessment's search", async () => {
    const offered = await must(
      db.rpc("search_fragments", { p_project_id: t.projectId, p_query: `${PHASE_TERM} débit` }),
    );
    const contract = new Set(
      (await must(db.from("fragment").select("id").eq("document_id", doc.cctp))).map((f) => f.id),
    );
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.every((f) => contract.has(f.id))).toBe(true);
  });
});

describe("access (R11) to the new sources", () => {
  it("lets a limited account read within its work packages, remark by remark", async () => {
    const limited = await newUser();
    const internal = await must(
      db.from("party").select("id").eq("project_id", t.projectId).eq("kind", "internal").single(),
    );
    await must(
      db.rpc("add_party_member", {
        p_party_id: internal.id,
        p_email: limited.email,
        p_work_package_ids: [wp.B],
      }),
    );
    // The return is common; one of its remarks lies in package A.
    const remarks = await must(
      db.from("comment").select("id").eq("document_id", doc.return).order("ordinal"),
    );
    await ok(
      db.rpc("set_work_package", {
        p_table: "comment",
        p_row_id: remarks[0]?.id ?? "",
        p_work_package_id: wp.A,
      }),
    );
    const documents = (await must(limited.db.from("document").select("id"))).map((d) => d.id);
    expect(documents).not.toContain(doc.method);
    expect(documents).toContain(doc.minutes13);
    expect(documents).toContain(doc.return);
    const fragments = await must(
      limited.db.from("fragment").select("comment_id").eq("document_id", doc.return),
    );
    expect(fragments.map((f) => f.comment_id)).toEqual([remarks[1]?.id]);
    const hits = await searchProject(limited.db, t.projectId, { q: PHASE_TERM });
    expect(hits.map((h) => h.document_id).sort()).toEqual([doc.minutes13, doc.minutes12].sort());
  });

  it("gives an external party none of them, even in its work package", async () => {
    const office = await newUser();
    const party = await must(
      db.rpc("create_party", { p_project_id: t.projectId, p_name: "BE Exemple" }),
    );
    await addExternal(db, party, office.email, [wp.A]);
    expect(await must(office.db.from("document").select("id"))).toEqual([]);
    expect(await must(office.db.from("fragment").select("id"))).toEqual([]);
    const share = await db.rpc("share_document", {
      p_document_id: doc.method,
      p_party_id: party,
      p_action: "share",
    });
    expect(share.error?.code).toBe("AR031");
  });
});
