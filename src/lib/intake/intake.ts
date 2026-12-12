import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Database } from "../database.types";
import { requireUser } from "../supabase.server";
import { batchReport, openDropOf } from "../upload/batch.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { type ConfirmInput, confirmIntake } from "./confirm.server";
import { INTAKE_TTL_HOURS, type SheetRows } from "./stage.server";

/** The latest drop of the project still open to confirmation, with each file's proposal. */
export const getIntake = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    // R125: the caller's drop still being sent or classified is offered to resume; its rows are
    // shown once every file is staged.
    const openDrop = await openDropOf(supabase, user.id, data.projectId);
    const since = new Date(Date.now() - INTAKE_TTL_HOURS * 3600_000).toISOString();
    const latest = await supabase
      .from("intake_file")
      .select("batch_id")
      .eq("project_id", data.projectId)
      .gte("created_at", since)
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latest.error) throw new Error(latest.error.message);
    if (!latest.data || latest.data.batch_id === openDrop?.report.batchId)
      return { batch: null, openDrop, sending: null };
    // R127: the caller's batch sent by a program through the API is confirmed once every file is
    // staged: until then its counts show instead of its rows.
    const upload = await supabase
      .from("upload_batch")
      .select("kind")
      .eq("id", latest.data.batch_id)
      .maybeSingle();
    if (upload.error) throw new Error(upload.error.message);
    if (upload.data?.kind === "batch") {
      const report = await batchReport(supabase, latest.data.batch_id);
      if (!report.complete && !report.purged)
        return {
          batch: null,
          openDrop,
          sending: { staged: report.staged, files: report.declaredFiles },
        };
    }
    // PostgREST answers at most 1000 rows per request: a batch of 3,000 files is read in pages.
    const list: IntakeRow[] = [];
    for (let from = 0; ; from += 1000) {
      const rows = await supabase
        .from("intake_file")
        .select(
          "id, path, file_name, sha256, read_error, kind, kind_label, work_package_ids, piece_index, dated_on, origin, prompt_version, sheets, created_at",
        )
        .eq("batch_id", latest.data.batch_id)
        .order("ordinal")
        .range(from, from + 999);
      if (rows.error) throw new Error(rows.error.message);
      list.push(...(rows.data ?? []));
      if ((rows.data ?? []).length < 1000) break;
    }
    const shas = [...new Set(list.map((r) => r.sha256))];
    const importedAt = new Map<string, string>();
    for (let i = 0; i < shas.length; i += 200) {
      const documents = await supabase
        .from("document")
        .select("sha256, imported_at")
        .eq("project_id", data.projectId)
        .in("sha256", shas.slice(i, i + 200));
      if (documents.error) throw new Error(documents.error.message);
      for (const d of documents.data ?? []) importedAt.set(d.sha256, d.imported_at);
    }
    const validated = await validatedFeatures(supabase);
    return {
      openDrop,
      sending: null,
      batch: {
        batchId: latest.data.batch_id,
        rows: list.map((r) => {
          const at = importedAt.get(r.sha256);
          return {
            id: r.id,
            path: r.path,
            fileName: r.file_name,
            sha256: r.sha256,
            readError: r.read_error,
            kind: r.kind,
            kindLabel: r.kind_label,
            workPackageIds: r.work_package_ids,
            index: r.piece_index,
            datedOn: r.dated_on,
            origin: r.origin,
            indicative:
              r.origin === "model" &&
              featureIndicative(validated, "piece_classification", r.prompt_version),
            sheets: r.sheets as SheetRows[] | null,
            // In the project before this drop, or confirmed from it.
            imported: at
              ? at < r.created_at
                ? ("before" as const)
                : ("confirmed" as const)
              : null,
          };
        }),
      },
    };
  });

type IntakeRow = Pick<
  Database["public"]["Tables"]["intake_file"]["Row"],
  | "id"
  | "path"
  | "file_name"
  | "sha256"
  | "read_error"
  | "kind"
  | "kind_label"
  | "work_package_ids"
  | "piece_index"
  | "dated_on"
  | "origin"
  | "prompt_version"
  | "sheets"
  | "created_at"
>;

export const confirmIntakeFn = createServerFn({ method: "POST" })
  .validator((data: ConfirmInput) => data)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return confirmIntake(supabase, data);
  });
