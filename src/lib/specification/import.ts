import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import {
  importSpecificationFile,
  pieceSchema,
  readUpload,
  type SpecificationImportResult,
} from "./import.server";

export type { SpecificationImportResult, UploadErrorCode } from "./import.server";

export const importSpecification = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected form data");
    return data;
  })
  .handler(async ({ data }): Promise<SpecificationImportResult> => {
    const { supabase } = await requireUser();
    const piece = pieceSchema.parse(JSON.parse(String(data.get("piece") ?? "{}")));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false, error: upload.error };
    return importSpecificationFile(
      supabase,
      upload.projectId,
      { name: upload.file.name, type: upload.file.type, bytes: upload.bytes },
      piece,
    );
  });

export const listSpecifications = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const result = await supabase
      .from("document")
      .select(
        "id, file_name, imported_at, piece_kind, piece_kind_label, language, source_entry_count, skipped_entries, fragment:live_fragment(id, ordinal, part, section_path, article, page, sheet, row_number, text)",
      )
      .eq("project_id", data.projectId)
      .eq("type", "specification")
      // Regulations and standards have their own screen (R17).
      .neq("phase", "reference")
      .order("imported_at")
      // A fragment cut into parts (pnpm resplit) is listed by its parts.
      .order("ordinal", { referencedTable: "live_fragment" })
      .order("part", { referencedTable: "live_fragment" });
    if (result.error) throw new Error(result.error.message);
    return result.data;
  });
