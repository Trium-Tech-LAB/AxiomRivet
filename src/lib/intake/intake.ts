import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { serviceClient } from "../service.server";
import { requireUser } from "../supabase.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { INTAKE_LIMITS } from "./archive";
import { type ConfirmInput, confirmIntake } from "./confirm.server";
import {
  INTAKE_TTL_HOURS,
  purgeExpiredIntake,
  type SheetRows,
  stageIntakeFiles,
} from "./stage.server";

/** One drop: files with their relative paths (a folder), archives unpacked on the server. */
export const stageIntake = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected form data");
    return data;
  })
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const projectId = z.uuid().parse(data.get("projectId"));
    const files = data.getAll("file").filter((f): f is File => f instanceof File);
    const paths = data.getAll("path").map(String);
    if (files.length === 0) return { ok: false as const, error: "missingFile" as const };
    // Refused before anything is read: the request itself is bounded by the drop's limits.
    if (
      files.length > INTAKE_LIMITS.maxFiles ||
      files.reduce((n, f) => n + f.size, 0) > INTAKE_LIMITS.maxTotalBytes
    )
      return { ok: false as const, error: "dropTooLarge" as const };
    await purgeExpiredIntake(serviceClient()).catch((error: Error) =>
      console.warn(`intake: expired files not purged: ${error.message}`),
    );
    let model: ModelClient | null = null;
    try {
      model = await resolveModel("piece_classification");
    } catch (error) {
      if (!(error instanceof NoProviderError)) throw error;
    }
    const dropped = await Promise.all(
      files.map(async (file, i) => ({
        path: paths[i] || file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
      })),
    );
    return stageIntakeFiles(supabase, model, projectId, dropped);
  });

/** The latest drop of the project still open to confirmation, with each file's proposal. */
export const getIntake = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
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
    if (!latest.data) return null;
    const rows = await supabase
      .from("intake_file")
      .select(
        "id, path, file_name, sha256, read_error, kind, kind_label, work_package_ids, piece_index, dated_on, origin, prompt_version, sheets, created_at",
      )
      .eq("batch_id", latest.data.batch_id)
      .order("ordinal");
    if (rows.error) throw new Error(rows.error.message);
    const list = rows.data ?? [];
    const [documents, validated] = await Promise.all([
      supabase
        .from("document")
        .select("sha256, imported_at")
        .eq("project_id", data.projectId)
        .in("sha256", [...new Set(list.map((r) => r.sha256))]),
      validatedFeatures(supabase),
    ]);
    if (documents.error) throw new Error(documents.error.message);
    const importedAt = new Map((documents.data ?? []).map((d) => [d.sha256, d.imported_at]));
    return {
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
          imported: at ? (at < r.created_at ? ("before" as const) : ("confirmed" as const)) : null,
        };
      }),
    };
  });

export const confirmIntakeFn = createServerFn({ method: "POST" })
  .validator((data: ConfirmInput) => data)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return confirmIntake(supabase, data);
  });
