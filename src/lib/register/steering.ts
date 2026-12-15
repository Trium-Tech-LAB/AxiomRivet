import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { all } from "../tags/tags.server";
import { CALIBRATED, KINDS, RESOLVED } from "./calibration";
import { DURATIONS, NEEDS } from "./rank";

// R39: what the ranking's criteria 2 and 3 read, recorded by people: the date a document is
// needed by, what waits on it, and the project's review delay and resubmission margin.

export const PREREQUISITE_REFUSALS = [
  "self",
  "duplicate",
  "cycle",
  "item_not_validated",
  "already_withdrawn",
] as const;
const ERROR_OF = {
  self: "prerequisiteSelf",
  duplicate: "prerequisiteDuplicate",
  cycle: "prerequisiteCycle",
  item_not_validated: "prerequisiteItemNotValidated",
  already_withdrawn: "prerequisiteWithdrawn",
} as const;
export type SteeringError =
  | "forbidden"
  | "invalid"
  | "citationNotFound"
  | "citationAmbiguous"
  | (typeof ERROR_OF)[(typeof PREREQUISITE_REFUSALS)[number]];

function steeringOutcome(error: { code?: string; message?: string } | null) {
  if (!error) return { ok: true as const };
  if (error.code === "42501") return { ok: false as const, error: "forbidden" as SteeringError };
  if (error.code === "AR110") {
    const reason = PREREQUISITE_REFUSALS.find((r) => error.message?.endsWith(`: ${r}`));
    if (reason) return { ok: false as const, error: ERROR_OF[reason] as SteeringError };
  }
  return { ok: false as const, error: "invalid" as SteeringError };
}

export const setNeededBy = createServerFn({ method: "POST" })
  .validator(
    z
      .object({
        entryId: z.uuid(),
        neededOn: z.iso.date().nullable(),
        need: z.enum(NEEDS).nullable(),
        note: z
          .string()
          .transform((v) => v.replace(/\s+/g, " ").trim())
          .pipe(z.string().max(500)),
      })
      .refine((d) => !d.neededOn || d.need, { path: ["need"] }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_needed_by", {
      p_entry_id: data.entryId,
      p_needed_on: data.neededOn as string,
      p_need: data.need as (typeof NEEDS)[number],
      p_note: data.note,
    });
    return steeringOutcome(error);
  });

export const addPrerequisite = createServerFn({ method: "POST" })
  .validator(
    z
      .object({
        prerequisiteEntryId: z.uuid(),
        waitingEntryId: z.uuid().nullable(),
        waitingItemId: z.uuid().nullable(),
      })
      .refine((d) => (d.waitingEntryId === null) !== (d.waitingItemId === null)),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("add_prerequisite", {
      p_prerequisite_entry_id: data.prerequisiteEntryId,
      p_waiting_entry_id: data.waitingEntryId as string,
      p_waiting_item_id: data.waitingItemId as string,
    });
    return steeringOutcome(error);
  });

export const withdrawPrerequisite = createServerFn({ method: "POST" })
  .validator(
    z.object({
      prerequisiteId: z.uuid(),
      reason: z
        .string()
        .transform((v) => v.replace(/\s+/g, " ").trim())
        .pipe(z.string().min(1).max(500)),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("withdraw_prerequisite", {
      p_prerequisite_id: data.prerequisiteId,
      p_reason: data.reason,
    });
    return steeringOutcome(error);
  });

/** The contract fragments that hold a passage word for word, among those the reader reads. */
async function fragmentsHolding(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  projectId: string,
  passage: string,
) {
  // PostgREST reads `*` as a wildcard too: the exact substring is checked here after.
  const pattern = `%${passage.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await all((from, to) =>
    supabase
      .from("live_fragment")
      .select("id, text")
      .eq("project_id", projectId)
      .in("phase", ["contract", "change_order"])
      .like("text", pattern)
      .order("id")
      .range(from, to),
  );
  return rows.filter((f) => f.text.includes(passage)).map((f) => f.id);
}

/**
 * R39's entered values, R40's citation of the contract: a passage quoted word for word from one
 * contract fragment the reader reads (decision D5). A passage found in no fragment, or in several,
 * is refused: the person quotes more of it.
 */
export const setProjectDuration = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      duration: z.enum(DURATIONS),
      days: z.number().int().min(0).max(365).nullable(),
      passage: z
        .string()
        .transform((v) => v.trim())
        // A few words at least: a short passage proves nothing about where it comes from.
        .pipe(z.union([z.literal(""), z.string().min(8).max(2000)]))
        .optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    let fragmentId: string | undefined;
    if (data.passage && data.days !== null) {
      const found = await fragmentsHolding(supabase, data.projectId, data.passage);
      if (found.length === 0)
        return { ok: false as const, error: "citationNotFound" as SteeringError };
      if (found.length > 1)
        return { ok: false as const, error: "citationAmbiguous" as SteeringError };
      fragmentId = found[0];
    }
    const { error } = await supabase.rpc("set_project_duration", {
      p_project_id: data.projectId,
      p_duration: data.duration,
      p_days: data.days as number,
      ...(fragmentId && { p_fragment_id: fragmentId, p_passage: data.passage }),
    });
    return steeringOutcome(error);
  });

/** R40: the window K and the minimum M of the project's calibration. */
export const setCalibrationSetting = createServerFn({ method: "POST" })
  .validator(
    z
      .object({
        projectId: z.uuid(),
        windowK: z.number().int().min(3).max(50),
        minimumM: z.number().int().min(1).max(50),
      })
      .refine((d) => d.minimumM <= d.windowK, { path: ["minimumM"] }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_calibration_setting", {
      p_project_id: data.projectId,
      p_window_k: data.windowK,
      p_minimum_m: data.minimumM,
    });
    return steeringOutcome(error);
  });

const reasonSchema = z
  .string()
  .transform((v) => v.replace(/\s+/g, " ").trim())
  .pipe(z.string().min(1).max(500));

/**
 * R40: a person's value for a scope (a work package and/or a kind, or the whole project) or for
 * one entry, with a reason. It always wins; null withdraws it.
 */
export const setDurationOverride = createServerFn({ method: "POST" })
  .validator(
    z
      .object({
        projectId: z.uuid(),
        duration: z.enum(RESOLVED),
        value: z.number().int().min(0).max(365).nullable(),
        reason: reasonSchema,
        workPackageId: z.uuid().nullable(),
        kind: z.enum(KINDS).nullable(),
        entryId: z.uuid().nullable(),
      })
      .refine((d) => !d.entryId || (!d.workPackageId && !d.kind), { path: ["entryId"] }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_duration_override", {
      p_project_id: data.projectId,
      p_duration: data.duration,
      p_value: data.value as number,
      p_reason: data.reason,
      ...(data.workPackageId && { p_work_package_id: data.workPackageId }),
      ...(data.kind && { p_kind: data.kind }),
      ...(data.entryId && { p_entry_id: data.entryId }),
    });
    return steeringOutcome(error);
  });

/**
 * R40: the observations behind one calibrated value, each with the entry it comes from: a work
 * package's (null: the entries common to the contract), or every package's for the kind fallback.
 */
export const getObservations = createServerFn({ method: "GET" })
  .validator(
    z.object({
      projectId: z.uuid(),
      duration: z.enum(CALIBRATED),
      kind: z.enum(KINDS),
      workPackageId: z.uuid().nullable(),
      allPackages: z.boolean(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const rows = await all((from, to) =>
      supabase
        .rpc("duration_observations", {
          p_project_id: data.projectId,
          p_duration: data.duration,
          p_kind: data.kind,
          ...(data.workPackageId && { p_work_package_id: data.workPackageId }),
          p_all_packages: data.allPackages,
        })
        .range(from, to),
    );
    return rows.map((o) => ({
      startOn: o.start_on,
      endOn: o.end_on,
      value: o.value,
      completed: o.completed,
      excluded: o.excluded,
      entryId: o.entry_id,
      code: o.code,
    }));
  });
