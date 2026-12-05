import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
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

export const setProjectDuration = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      duration: z.enum(DURATIONS),
      days: z.number().int().min(0).max(365).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_project_duration", {
      p_project_id: data.projectId,
      p_duration: data.duration,
      p_days: data.days as number,
    });
    return steeringOutcome(error);
  });
