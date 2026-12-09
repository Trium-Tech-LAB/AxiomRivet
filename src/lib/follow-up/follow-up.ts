import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { ThreadSignal } from "../chains/view.server";
import { requireUser } from "../supabase.server";
import { readFollowUp } from "./follow-up.server";

/** Follow-up statuses a person records (R37, decision D4). */
export const FOLLOW_STATUSES = ["open", "answered", "closed", "reopened"] as const;
export type FollowStatus = (typeof FOLLOW_STATUSES)[number];
export const STATUS_SOURCES = [
  "review_code",
  "written_acceptance",
  "meeting_minutes",
  "note",
] as const;
export type StatusSource = (typeof STATUS_SOURCES)[number];
/**
 * The sources a recorded status may show: those a person picks, and `reply_sent`, written when a
 * person confirms after an export that the validated replies were sent (audit lot 4).
 */
export type RecordedSource = StatusSource | "reply_sent";
export const DUE_SOURCES = ["manual", "sheet", "delay", "calibrated", "frozen"] as const;
/** How a frozen due date came to be (R40): communicated by an export, confirmed, or accepted. */
export const DUE_ORIGINS = ["exported", "confirmed", "accepted"] as const;
export type DueOrigin = (typeof DUE_ORIGINS)[number];
export type DueSource = (typeof DUE_SOURCES)[number];

/** The statuses a person may record next, as the database enforces them. */
export function nextFollowStatuses(current: FollowStatus, recorded: boolean): FollowStatus[] {
  if (!recorded) return ["open", "answered", "closed"];
  switch (current) {
    case "open":
    case "reopened":
      return ["answered", "closed"];
    case "answered":
      return ["closed", "reopened"];
    case "closed":
      return ["reopened"];
  }
}

/**
 * A disagreement between what a person recorded and what the returns show: a remark recorded as
 * closed that the next return raises again. Stated, never settled by the tool.
 */
export const disagrees = (status: FollowStatus, thread: ThreadSignal | null) =>
  status === "closed" && thread === "raised_again";

/**
 * A due date passed while the remark waits on us (open or reopened): an answered remark waits on
 * the reviewer. Dates are compared as written, today in Paris.
 */
export const isLate = (dueOn: string | null, status: FollowStatus, today: string) =>
  dueOn !== null && (status === "open" || status === "reopened") && dueOn < today;

const outcome = (error: { code?: string } | null) =>
  !error
    ? { ok: true as const }
    : {
        ok: false as const,
        error:
          error.code === "42501"
            ? ("forbidden" as const)
            : error.code === "23514"
              ? ("refused" as const)
              : error.code === "AR111"
                ? ("stale" as const)
                : ("invalid" as const),
      };

/**
 * The remarks of a project with their follow-up: work package (and what the sheet said), assignee,
 * due date and its source, latest status and its source, and the signals of the revision chains
 * (raised again, replied...) beside them. Internal accounts only; each reads the remarks it reads.
 */
export const getFollowUp = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readFollowUp(supabase, data.projectId);
  });

export const assignRemarkFn = createServerFn({ method: "POST" })
  .validator(z.object({ commentId: z.uuid(), assigneeId: z.uuid().nullable() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("assign_remark", {
      p_comment_id: data.commentId,
      ...(data.assigneeId && { p_assignee_id: data.assigneeId }),
    });
    return outcome(error);
  });

export const setRemarkDueFn = createServerFn({ method: "POST" })
  .validator(z.object({ commentId: z.uuid(), dueOn: z.iso.date().nullable() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_remark_due", {
      p_comment_id: data.commentId,
      ...(data.dueOn && { p_due_on: data.dueOn }),
    });
    return outcome(error);
  });

export const setDueRuleFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      basis: z.enum(["sheet", "delay", "calibrated"]),
      delayDays: z.number().int().min(1).max(365).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_remark_due_rule", {
      p_project_id: data.projectId,
      p_basis: data.basis,
      ...(data.basis !== "sheet" && data.delayDays && { p_delay_days: data.delayDays }),
    });
    return outcome(error);
  });

export const recordRemarkStatusFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      commentId: z.uuid(),
      status: z.enum(FOLLOW_STATUSES),
      source: z.enum(STATUS_SOURCES),
      reviewCode: z.string().trim().min(1).max(40).nullable(),
      documentId: z.uuid().nullable(),
      note: z.string().trim().min(1).max(2000).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_remark_status", {
      p_comment_id: data.commentId,
      p_status: data.status,
      p_source: data.source,
      ...(data.reviewCode && { p_review_code: data.reviewCode }),
      ...(data.documentId && { p_source_document_id: data.documentId }),
      ...(data.note && { p_note: data.note }),
    });
    return outcome(error);
  });

export const setRemarkWorkPackageFn = createServerFn({ method: "POST" })
  .validator(z.object({ commentId: z.uuid(), workPackageId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_work_package", {
      p_table: "comment",
      p_row_id: data.commentId,
      p_work_package_id: data.workPackageId,
    });
    return outcome(error);
  });

/** R40: a person confirms a date counted by the rule as communicated: it no longer moves. */
export const confirmRemarkDueFn = createServerFn({ method: "POST" })
  .validator(z.object({ commentId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("confirm_remark_due", { p_comment_id: data.commentId });
    return outcome(error);
  });

/** R40: a person accepts the date proposed beside a frozen one, as it was shown to them. */
export const acceptDueProposalFn = createServerFn({ method: "POST" })
  .validator(z.object({ commentId: z.uuid(), expectedOn: z.iso.date() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("accept_due_proposal", {
      p_comment_id: data.commentId,
      p_expected_on: data.expectedOn,
    });
    return outcome(error);
  });

/** What one call of record_replies_sent takes: its locks are held no longer than that. */
const REPLIES_SENT_BATCH = 500;

/**
 * Records as answered the remarks an export wrote a validated reply for, once a person says the
 * sheet was sent. Returns how many were recorded: a remark answered or closed meanwhile is left.
 */

export const recordRepliesSentFn = createServerFn({ method: "POST" })
  .validator(z.object({ commentIds: z.array(z.uuid()).min(1).max(20_000) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const ids = [...new Set(data.commentIds)].sort();
    let recorded = 0;
    for (let from = 0; from < ids.length; from += REPLIES_SENT_BATCH) {
      const batch = await supabase.rpc("record_replies_sent", {
        p_comment_ids: ids.slice(from, from + REPLIES_SENT_BATCH),
      });
      // What the earlier batches recorded stays recorded, and is said.
      if (batch.error) return { ...outcome(batch.error), recorded };
      recorded += batch.data;
    }
    return { ok: true as const, recorded };
  });
