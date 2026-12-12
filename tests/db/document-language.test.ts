import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { searchCandidates } from "@/lib/assessment/assess.server";
import { searchProject } from "@/lib/search/screen.server";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { DATASHEET_PDF, TECHNICAL_NOTE_DOCX } from "../fixtures/english";
import { CCTP_NUMBERED } from "../fixtures/expected";
import { type Db, newUser } from "./helpers";

// R16 (step 62): each piece is searched in its own full-text configuration, detected at import
// and corrected by a person (audited, administrator or change manager only).

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/files/${name}`, import.meta.url)));

let owner: Awaited<ReturnType<typeof newUser>>;
let producer: Db;
let projectId: string;
const doc = { datasheet: "", note: "", cctp: "" };

const language = async (id: string) => {
  const row = await owner.db.from("document").select("language").eq("id", id).single();
  if (row.error) throw row.error;
  return row.data.language;
};
const files = async (q: string) =>
  (await searchProject(owner.db, projectId, { q }, { arms: [] })).map((hit) => hit.file_name);

beforeAll(async () => {
  owner = await newUser();
  const project = await owner.db.from("project").insert({ name: "Pieces in English" }).select();
  if (project.error) throw project.error;
  projectId = project.data[0]?.id ?? "";
  const piece = async (name: string, kind: "cctp" | "technical_note" | "other") => {
    const result = await importSpecificationFile(
      owner.db,
      projectId,
      { name, type: "", bytes: fixture(name) },
      kind === "other" ? { kind, kindLabel: "Datasheet" } : { kind },
    );
    if (!result.ok) throw new Error(`import of ${name}: ${result.error}`);
    return result.documentId;
  };
  doc.datasheet = await piece(DATASHEET_PDF.file, "other");
  doc.note = await piece(TECHNICAL_NOTE_DOCX.file, "technical_note");
  doc.cctp = await piece(CCTP_NUMBERED.file, "cctp");
  const other = await newUser();
  producer = other.db;
  const granted = await owner.db.rpc("grant_role", {
    p_project_id: projectId,
    p_email: other.email,
    p_role: "producer",
  });
  if (granted.error) throw granted.error;
});

describe("R16: pieces in English", () => {
  it("detects the English fixtures as English and the CCTP as French at import", async () => {
    expect(await language(doc.datasheet)).toBe("english");
    expect(await language(doc.note)).toBe("english");
    expect(await language(doc.cctp)).toBe("french");
  });

  it("finds the English pieces with English terms on the search screen", async () => {
    const hits = await searchProject(owner.db, projectId, { q: DATASHEET_PDF.query }, { arms: [] });
    expect(hits.some((h) => h.text.includes(DATASHEET_PDF.passage))).toBe(true);
    // "rated" and "fans" are found through English stemming ("fan", "rate").
    expect(await files("fan rate")).toContain(TECHNICAL_NOTE_DOCX.file);
    expect(await files(TECHNICAL_NOTE_DOCX.query)).toEqual([TECHNICAL_NOTE_DOCX.file]);
  });

  it("still finds the French passage of a French remark", async () => {
    const passage = "Les gaines rectangulaires sont en t\u00f4le d'acier galvanis\u00e9";
    const hits = await searchProject(
      owner.db,
      projectId,
      { q: "gaines rectangulaires acier" },
      { arms: [] },
    );
    expect(hits.map((h) => h.file_name)).toEqual([CCTP_NUMBERED.file]);
    expect(hits[0]?.text).toContain(passage);
    const { candidates } = await searchCandidates(
      owner.db,
      projectId,
      "Les gaines rectangulaires en acier galvanis\u00e9 ne sont pas d\u00e9crites.",
      null,
      { mode: "full_text" },
    );
    expect(candidates[0]?.text).toContain(passage);
  });

  it("gives the assessment English candidates for an English comment", async () => {
    const { candidates } = await searchCandidates(
      owner.db,
      projectId,
      "Please confirm the nominal airflow and the external static pressure of the unit.",
      null,
      { mode: "full_text" },
    );
    expect(candidates.some((c) => c.text.includes(DATASHEET_PDF.passage))).toBe(true);
  });

  it("lets an administrator correct the language, audited, and searches in the new one", async () => {
    const before = await owner.db
      .from("audit_event")
      .select("seq")
      .eq("table_name", "document")
      .eq("row_id", doc.note);
    expect(before.data).toEqual([]);
    expect(
      (
        await owner.db.rpc("set_document_language", {
          p_document_id: doc.note,
          p_language: "french",
        })
      ).error,
    ).toBeNull();
    expect(await language(doc.note)).toBe("french");
    // Read in French, "fans rated" no longer stems to the note's words.
    expect(await files("fan rate")).not.toContain(TECHNICAL_NOTE_DOCX.file);
    const after = await owner.db
      .from("audit_event")
      .select("action, actor_id")
      .eq("table_name", "document")
      .eq("row_id", doc.note);
    expect(after.data).toEqual([{ action: "update", actor_id: owner.userId }]);
    // Setting the same language again records nothing.
    await owner.db.rpc("set_document_language", { p_document_id: doc.note, p_language: "french" });
    await owner.db.rpc("set_document_language", { p_document_id: doc.note, p_language: "english" });
    const events = await owner.db
      .from("audit_event")
      .select("seq")
      .eq("table_name", "document")
      .eq("row_id", doc.note);
    expect(events.data).toHaveLength(2);
    expect(await files("fan rate")).toContain(TECHNICAL_NOTE_DOCX.file);
  });

  it("refuses the correction to a member without the role, and the direct update", async () => {
    const refused = await producer.rpc("set_document_language", {
      p_document_id: doc.datasheet,
      p_language: "french",
    });
    expect(refused.error?.code).toBe("42501");
    const direct = await owner.db
      .from("document")
      .update({ language: "french" })
      .eq("id", doc.datasheet)
      .select();
    expect(direct.error?.code).toBe("42501");
    expect(await language(doc.datasheet)).toBe("english");
  });
});
