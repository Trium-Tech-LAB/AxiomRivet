import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Database } from "../database.types";
import { requireUser } from "../supabase.server";
import { openDropOf } from "../upload/batch.server";
import type { BatchReport } from "../upload/limits";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { type ConfirmInput, confirmIntake } from "./confirm.server";
import type { NamingPattern } from "./patterns";
import { latestAgain } from "./reproposal";
import { INTAKE_TTL_HOURS, patternsOf, type SheetRows } from "./stage.server";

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
      .select("batch_id, created_at")
      .eq("project_id", data.projectId)
      .gte("created_at", since)
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latest.error) throw new Error(latest.error.message);
    // R127: the caller's own latest batch sent through the API, which may have no staged row yet
    // (still arriving, or every file refused): its counts and gaps still show.
    const own = await supabase
      .from("upload_batch")
      .select("id, created_at")
      .eq("project_id", data.projectId)
      .eq("created_by", user.id)
      .eq("kind", "batch")
      // R137, R138: a tender or deposit batch waits on its own screen, never on this one.
      .eq("target", "intake")
      .gte("created_at", since)
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (own.error) throw new Error(own.error.message);
    const newer =
      own.data !== null &&
      own.data.id !== latest.data?.batch_id &&
      (!latest.data || own.data.created_at > latest.data.created_at);
    const batchId = newer ? (own.data?.id ?? null) : (latest.data?.batch_id ?? null);
    if (!batchId || batchId === openDrop?.report.batchId)
      return { batch: null, openDrop, upload: null };
    // R126-R127: a batch sent in parts, by the screen or by a program through the API, shows its
    // counts and every gap beside its rows (invariant 5), to whoever confirms it; files still
    // arriving show as such, and the rows already staged may be confirmed meanwhile.
    const summary = await supabase
      .rpc("upload_batch_summary", { p_batch_id: batchId })
      .maybeSingle();
    if (summary.error) throw new Error(summary.error.message);
    const upload = summary.data
      ? {
          kind: summary.data.kind,
          declaredFiles: summary.data.declared_files,
          staged: summary.data.staged,
          complete: summary.data.complete,
          purged: summary.data.purged,
          tokenName: summary.data.token_name,
          gaps: summary.data.gaps as BatchReport["gaps"],
        }
      : null;
    // A batch with no staged row yet: its counts and gaps alone.
    if (newer || !latest.data) return { batch: null, openDrop, upload };
    // PostgREST answers at most 1000 rows per request: a batch of 3,000 files is read in pages.
    const list: IntakeRow[] = [];
    for (let from = 0; ; from += 1000) {
      const rows = await supabase
        .from("intake_file")
        .select(
          "id, path, file_name, sha256, read_error, kind, kind_label, work_package_ids, piece_index, dated_on, origin, prompt_version, sheets, created_at, pattern_id",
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
    // R133: the naming pattern a proposal came from, named on its row.
    const patterns = list.some((r) => r.pattern_id)
      ? new Map((await patternsOf(supabase)).map((p) => [p.id, p]))
      : new Map<string, NamingPattern>();
    // R134: the latest proposal made again for a file nothing classified, beside its own.
    const again = await latestAgain(
      supabase,
      "intake_file_id",
      list.filter((r) => r.kind === null).map((r) => r.id),
    );
    return {
      openDrop,
      upload,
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
            pattern: (() => {
              const p = r.pattern_id ? patterns.get(r.pattern_id) : undefined;
              return p ? { token: p.token, position: p.position } : null;
            })(),
            indicative:
              r.origin === "model" &&
              featureIndicative(validated, "piece_classification", r.prompt_version),
            sheets: r.sheets as SheetRows[] | null,
            again: again.get(r.id) ?? null,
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
  | "pattern_id"
>;

export const confirmIntakeFn = createServerFn({ method: "POST" })
  .validator((data: ConfirmInput) => data)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return confirmIntake(supabase, data);
  });
