import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { sha256 } from "../specification/import.server";
import { cleanText } from "../text";
import { type CsvRowError, type CsvText, parseReferenceCsv } from "./csv";

type Db = SupabaseClient<Database>;

/** Why one line was not taken: its own check, or what the project already holds. */
export type CsvLineError = CsvRowError | "clauseUnknown" | "regulationFile";

export type CsvImportResult =
  | {
      ok: false;
      error: "empty" | "tooLarge" | "tooManyRows" | "header" | "forbidden";
      missing?: string[];
    }
  | {
      ok: true;
      /** Lines of data in the file. */
      rows: number;
      textsCreated: number;
      textsFound: number;
      clauses: number;
      requirementsProposed: number;
      requirementsAlready: number;
      refused: { line: number; error: CsvLineError }[];
    };

/**
 * The text a set of lines names, if the project holds it: same kind, reference and edition. A
 * reference text imported from its file keeps its clauses; the CSV only adds requirements to it.
 */
async function existingText(db: Db, projectId: string, text: CsvText) {
  let query = db
    .from("document")
    .select("id, reference_clause(id, clause)")
    .eq("project_id", projectId)
    .eq("phase", "reference")
    .eq("piece_kind", text.kind)
    .eq("reference_code", text.reference)
    .order("imported_at")
    .limit(1);
  query = text.editionOn ? query.eq("edition_on", text.editionOn) : query.is("edition_on", null);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data[0] ?? null;
}

/**
 * Imports the CSV of references, clauses and typed values (R17) as the given user. Every line is
 * counted: taken, already there, or refused with its line number and reason (invariant 5). Each
 * typed requirement is a proposal, validated on the requirements screen like any other. Running
 * the same file again adds nothing. Testable without HTTP.
 */
export async function importReferenceCsv(
  db: Db,
  projectId: string,
  file: { name: string; bytes: Uint8Array },
): Promise<CsvImportResult> {
  const parsed = parseReferenceCsv(file.bytes);
  if (!parsed.ok) return parsed;
  const refused: { line: number; error: CsvLineError }[] = [...parsed.refused];
  let textsCreated = 0;
  let textsFound = 0;
  let clauses = 0;
  let requirementsProposed = 0;
  let requirementsAlready = 0;

  for (const text of parsed.texts) {
    let found = await existingText(db, projectId, text);
    if (found) textsFound++;
    else if (text.kind === "regulation") {
      // Only a standard may be held without its file (reference_only): a regulation is imported
      // from its file first, then the CSV can type its clauses.
      for (const { line } of text.lines) refused.push({ line, error: "regulationFile" });
      continue;
    } else {
      // No file: the reference, its dates and its clause numbers only, under a digest of what
      // names it, so that the same text from the same file is found again.
      const digest = sha256(
        new TextEncoder().encode(
          `reference-csv\n${text.kind}\n${text.reference}\n${text.editionOn ?? ""}`,
        ),
      );
      const created = await db.rpc("import_reference_text", {
        p_project_id: projectId,
        p_file_name: cleanText(`${text.reference} (${file.name})`).slice(0, 255),
        p_sha256: digest,
        p_storage_path: null as unknown as string,
        p_fragments: [],
        p_clauses: text.clauses,
        p_piece_kind: text.kind,
        p_reference_code: text.reference,
        p_reference_title: text.title ?? undefined,
        p_edition_on: text.editionOn ?? undefined,
        p_in_force_on: text.inForceOn ?? undefined,
        p_withdrawn_on: text.withdrawnOn ?? undefined,
      });
      if (created.error?.code === "42501") return { ok: false, error: "forbidden" };
      if (created.error) throw new Error(created.error.message);
      textsCreated++;
      clauses += text.clauses.length;
      found = await existingText(db, projectId, text);
      if (!found) throw new Error("the reference text just imported is not readable");
    }

    const clauseId = new Map(found.reference_clause.map((c) => [c.clause, c.id]));
    // A text imported earlier keeps its own clauses: a line naming another one is refused.
    for (const { line, clause } of text.lines)
      if (!clauseId.has(clause)) refused.push({ line, error: "clauseUnknown" });
    const typed = clauseId.size
      ? await db
          .from("requirement_version")
          .select("clause_id, text")
          .in("clause_id", [...clauseId.values()])
      : { data: [], error: null };
    if (typed.error) throw new Error(typed.error.message);
    const already = new Set(typed.data.map((v) => `${v.clause_id}\u0000${v.text}`));

    for (const { clause, requirement } of text.requirements) {
      const id = clauseId.get(clause);
      if (!id) continue;
      if (already.has(`${id}\u0000${requirement.text}`)) {
        requirementsAlready++;
        continue;
      }
      const q = requirement.quantity;
      const proposed = await db.rpc("propose_clause_requirement", {
        p_clause_id: id,
        p_text: requirement.text,
        ...(q && {
          p_quantity_kind: q.kind,
          p_comparator: q.comparator,
          p_threshold: q.threshold,
          p_unit: q.unit,
        }),
      });
      if (proposed.error?.code === "42501") return { ok: false, error: "forbidden" };
      if (proposed.error) throw new Error(proposed.error.message);
      already.add(`${id}\u0000${requirement.text}`);
      requirementsProposed++;
    }
  }
  refused.sort((a, b) => a.line - b.line);
  return {
    ok: true,
    rows: parsed.rows,
    textsCreated,
    textsFound,
    clauses,
    requirementsProposed,
    requirementsAlready,
    refused,
  };
}
