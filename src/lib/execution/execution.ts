import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readUpload } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import {
  executionSchema,
  importExecutionFile,
  importMinutesFile,
  minutesSchema,
  type PhaseImportResult,
} from "./import.server";

export type { PhaseImportResult } from "./import.server";

const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

/** The register's entries with their recorded indices, and the execution documents and minutes. */
export const getPhaseSources = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [entries, documents] = await Promise.all([
      supabase
        .from("register_entry")
        .select("id, code, title, kind, register_index_event(index_label, seq)")
        .eq("project_id", data.projectId)
        .order("title"),
      supabase
        .from("document")
        .select(
          "id, type, file_name, imported_at, index_label, meeting_number, meeting_on, source_entry_count, skipped_entries, register_entry(code, title), fragment(count)",
        )
        .eq("project_id", data.projectId)
        .in("type", ["execution_document", "site_minutes"])
        .order("imported_at", { ascending: false }),
    ]);
    for (const r of [entries, documents]) if (r.error) throw new Error(r.error.message);
    return {
      entries: (entries.data ?? []).map((e) => ({
        id: e.id,
        code: e.code,
        title: e.title,
        kind: e.kind,
        indices: [
          ...new Set(
            e.register_index_event.sort((a, b) => a.seq - b.seq).map((v) => v.index_label),
          ),
        ],
      })),
      documents: (documents.data ?? []).map((d) => ({
        id: d.id,
        type: d.type,
        fileName: d.file_name,
        importedAt: d.imported_at,
        entry: d.register_entry,
        index: d.index_label,
        meetingNumber: d.meeting_number,
        meetingOn: d.meeting_on,
        fragments: d.fragment[0]?.count ?? 0,
        sourceEntries: d.source_entry_count,
        notRead: (d.skipped_entries as unknown[]).length,
      })),
    };
  });

export const importExecution = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }): Promise<PhaseImportResult> => {
    const { supabase } = await requireUser();
    const options = executionSchema.parse(JSON.parse(String(data.get("options") ?? "{}")));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false, error: upload.error };
    return importExecutionFile(supabase, upload.projectId, toFile(upload), options);
  });

export const importMinutes = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }): Promise<PhaseImportResult> => {
    const { supabase } = await requireUser();
    const options = minutesSchema.parse(JSON.parse(String(data.get("options") ?? "{}")));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false, error: upload.error };
    return importMinutesFile(supabase, upload.projectId, toFile(upload), options);
  });

const toFile = (upload: { file: File; bytes: Uint8Array }) => ({
  name: upload.file.name,
  type: upload.file.type,
  bytes: upload.bytes,
});
