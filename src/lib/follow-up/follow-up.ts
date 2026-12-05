import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readChains } from "../chains/import.server";
import { type ReplySignal, readChainView, type ThreadSignal } from "../chains/view.server";
import { requireUser } from "../supabase.server";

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
export const DUE_SOURCES = ["manual", "sheet", "delay"] as const;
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
 * the reviewer. Dates are compared as written, today in UTC.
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
    const [rows, comments, workPackages, members, rule, minutes, roles, access, owner] =
      await Promise.all([
        supabase.rpc("remark_follow_up", { p_project_id: data.projectId }),
        supabase
          .from("comment")
          .select("id, ordinal, original_text, item_mark, document_id, document(file_name)")
          .eq("project_id", data.projectId)
          .order("document_id")
          .order("ordinal"),
        supabase
          .from("work_package")
          .select("id, code, name")
          .eq("project_id", data.projectId)
          .order("code"),
        supabase.rpc("project_members", { p_project_id: data.projectId }),
        supabase
          .from("remark_due_rule")
          .select("basis, delay_days, decided_at")
          .eq("project_id", data.projectId)
          .order("seq", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("document")
          .select("id, file_name, meeting_number, meeting_on")
          .eq("project_id", data.projectId)
          .eq("type", "site_minutes")
          .order("imported_at"),
        supabase.rpc("my_roles", { p_project_id: data.projectId }),
        supabase.rpc("access_level", { p_project_id: data.projectId }),
        supabase.rpc("owns_project", { p_project_id: data.projectId }),
      ]);
    for (const r of [rows, comments, workPackages, members, rule, minutes, roles, access, owner])
      if (r.error) throw new Error(r.error.message);

    // The signals of v1, read from each revision chain the remark belongs to.
    const signals = new Map<string, { thread: ThreadSignal | null; reply: ReplySignal | null }>();
    for (const chain of await readChains(supabase, data.projectId)) {
      const view = await readChainView(supabase, data.projectId, chain.documentCode);
      for (const ret of view?.returns ?? [])
        for (const remark of ret.remarks)
          signals.set(remark.id, { thread: remark.threadSignal, reply: remark.replySignal });
    }

    const emailOf = new Map((members.data ?? []).map((m) => [m.user_id, m.email]));
    const byId = new Map((rows.data ?? []).map((r) => [r.comment_id, r]));
    const myRoles = new Set((roles.data ?? []) as string[]);
    const internal = access.data === "full" || access.data === "limited";
    return {
      today: new Date().toISOString().slice(0, 10),
      internal,
      canFollow:
        internal &&
        (owner.data === true ||
          ["administrator", "change_manager", "checker", "approver", "producer"].some((r) =>
            myRoles.has(r),
          )),
      canSetRule:
        access.data === "full" &&
        (owner.data === true || myRoles.has("administrator") || myRoles.has("change_manager")),
      canSetWorkPackage:
        owner.data === true || myRoles.has("administrator") || myRoles.has("change_manager"),
      rule: rule.data
        ? { basis: rule.data.basis, delayDays: rule.data.delay_days }
        : { basis: "sheet" as const, delayDays: null },
      workPackages: workPackages.data ?? [],
      // Every account listed once, for the assignee list; the database checks who may follow.
      members: [
        ...new Map((members.data ?? []).map((m) => [m.user_id, m.email ?? m.user_id])).entries(),
      ].map(([id, email]) => ({ id, email })),
      minutes: (minutes.data ?? []).map((d) => ({
        id: d.id,
        fileName: d.file_name,
        number: d.meeting_number,
        on: d.meeting_on,
      })),
      remarks: (comments.data ?? []).flatMap((c) => {
        const r = byId.get(c.id);
        if (!r) return [];
        const status = (r.status ?? "open") as FollowStatus;
        const signal = signals.get(c.id) ?? { thread: null, reply: null };
        return [
          {
            id: c.id,
            text: c.original_text,
            itemMark: c.item_mark,
            source: c.document?.file_name ?? "",
            ordinal: c.ordinal,
            workPackageId: r.work_package_id,
            mappedWorkPackage: r.mapped_work_package,
            mappedDueText: r.mapped_due_text,
            assigneeId: r.assignee_id,
            assignee: r.assignee_id ? (emailOf.get(r.assignee_id) ?? null) : null,
            dueOn: r.due_on,
            dueSource: r.due_source as DueSource | null,
            dueFrom: r.due_from,
            status,
            recorded: r.status_at !== null,
            statusSource: r.status_source as StatusSource | null,
            statusReviewCode: r.status_review_code,
            statusDocumentId: r.status_document_id,
            statusNote: r.status_note,
            statusBy: r.status_by ? (emailOf.get(r.status_by) ?? null) : null,
            statusAt: r.status_at,
            thread: signal.thread,
            reply: signal.reply,
          },
        ];
      }),
    };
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
      basis: z.enum(["sheet", "delay"]),
      delayDays: z.number().int().min(1).max(365).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_remark_due_rule", {
      p_project_id: data.projectId,
      p_basis: data.basis,
      ...(data.basis === "delay" && data.delayDays && { p_delay_days: data.delayDays }),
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
