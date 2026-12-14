import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { COMPARATORS, QUANTITY_KINDS, THRESHOLD_PATTERN } from "../requirements/values";
import { readUpload } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import { type CsvImportResult, importReferenceCsv } from "./csv.server";
import { importReferenceFile, type ReferenceImportResult, referenceSchema } from "./import.server";
import { readReferenceSettings } from "./settings.server";

export type { CsvImportResult } from "./csv.server";
export type { ReferenceImportResult } from "./import.server";

export const importReference = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected form data");
    return data;
  })
  .handler(async ({ data }): Promise<ReferenceImportResult> => {
    const { supabase } = await requireUser();
    const reference = referenceSchema.parse(JSON.parse(String(data.get("reference") ?? "{}")));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false, error: upload.error };
    return importReferenceFile(
      supabase,
      upload.projectId,
      { name: upload.file.name, type: upload.file.type, bytes: upload.bytes },
      reference,
    );
  });

/** The CSV of references, clauses and typed values (R17, docs/DEPLOY.md). */
export const importReferenceCsvFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected form data");
    return data;
  })
  .handler(
    async ({
      data,
    }): Promise<CsvImportResult | { ok: false; error: "missingFile" | "fileTooLarge" }> => {
      const { supabase } = await requireUser();
      const upload = await readUpload(data);
      if (upload.error !== null) return { ok: false, error: upload.error };
      return importReferenceCsv(supabase, upload.projectId, {
        name: upload.file.name,
        bytes: upload.bytes,
      });
    },
  );

/** The reference texts of a project, each with its clause numbers, and the settings in force. */
export const listReferences = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [settings, documents] = await Promise.all([
      readReferenceSettings(supabase),
      supabase
        .from("document")
        .select(
          "id, file_name, imported_at, piece_kind, storage_path, reference_code, reference_title, edition_on, in_force_on, withdrawn_on, reference_clause(id, clause, ordinal), fragment:live_fragment(count)",
        )
        .eq("project_id", data.projectId)
        .eq("phase", "reference")
        .order("imported_at")
        .order("ordinal", { referencedTable: "reference_clause" }),
    ]);
    if (documents.error) throw new Error(documents.error.message);
    return {
      settings,
      texts: documents.data.map((d) => ({
        id: d.id,
        fileName: d.file_name,
        kind: d.piece_kind,
        reference: d.reference_code ?? "",
        title: d.reference_title,
        editionOn: d.edition_on,
        inForceOn: d.in_force_on,
        withdrawnOn: d.withdrawn_on,
        stored: d.storage_path !== null,
        // Rows the caller reads: none of a standard while the deployment holds references only.
        fragmentCount: d.fragment[0]?.count ?? 0,
        clauses: d.reference_clause.map((c) => ({ id: c.id, clause: c.clause })),
      })),
    };
  });

const quantitySchema = z.object({
  kind: z.enum(QUANTITY_KINDS),
  comparator: z.enum(COMPARATORS),
  threshold: z.string().regex(THRESHOLD_PATTERN),
  unit: z.string().trim().min(1).max(20),
});

/**
 * A person types a requirement from a clause, with the passage when the text is held (a regulation,
 * or a standard in licensed_text), else citing the clause. A proposal, validated on the requirements
 * screen like any other.
 */
export const typeReferenceRequirement = createServerFn({ method: "POST" })
  .validator(
    z.object({
      clauseId: z.uuid(),
      text: z.string().trim().min(1).max(2000),
      passage: z.string().min(1).max(4000).nullable(),
      quantity: quantitySchema.nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const quantity = data.quantity && {
      p_quantity_kind: data.quantity.kind,
      p_comparator: data.quantity.comparator,
      p_threshold: data.quantity.threshold,
      p_unit: data.quantity.unit,
    };
    let result: { error: { code: string; message: string } | null };
    if (data.passage === null) {
      result = await supabase.rpc("propose_clause_requirement", {
        p_clause_id: data.clauseId,
        p_text: data.text,
        ...quantity,
      });
    } else {
      // The fragments of that clause in the caller's reading; the passage must sit in one of them.
      const clause = await supabase
        .from("reference_clause")
        .select("clause, document_id")
        .eq("id", data.clauseId)
        .maybeSingle();
      if (clause.error) throw new Error(clause.error.message);
      const passage = data.passage.normalize("NFC");
      const fragments = clause.data
        ? await supabase
            .from("live_fragment")
            .select("id, text")
            .eq("document_id", clause.data.document_id)
            .eq("article", clause.data.clause)
        : { data: [], error: null };
      if (fragments.error) throw new Error(fragments.error.message);
      const fragment = fragments.data.find((f) => f.text.includes(passage));
      if (!fragment) return { ok: false as const, error: "passageNotInFragment" as const };
      result = await supabase.rpc("propose_requirement", {
        p_fragment_id: fragment.id,
        p_text: data.text,
        p_passage: passage,
        p_origin: "human",
        ...quantity,
      });
    }
    if (result.error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (result.error?.code === "23514")
      return { ok: false as const, error: "passageNotInFragment" as const };
    if (result.error) throw new Error(result.error.message);
    return { ok: true as const };
  });
