import type { SupabaseClient } from "@supabase/supabase-js";
import { readChains } from "../chains/import.server";
import { type ReplySignal, readChainView, type ThreadSignal } from "../chains/view.server";
import type { Database } from "../database.types";
import { parisToday } from "../register/rank";
import { all } from "../tags/tags.server";
import { validatedFeatures } from "../validation/features";
import type { DueOrigin, DueSource, FollowStatus, RecordedSource } from "./follow-up";

/**
 * The remarks of a project with their follow-up: work package (and what the sheet said), assignee,
 * due date and its source, latest status and its source, and the signals of the revision chains
 * (raised again, replied...) beside them. Internal accounts only; each reads the remarks it reads.
 * Shared by the follow-up screen and the steering view (R41).
 */
export async function readFollowUp(supabase: SupabaseClient<Database>, projectId: string) {
  const [rows, comments, workPackages, members, rule, minutes, roles, access, owner, validated] =
    await Promise.all([
      // Paged: PostgREST returns at most max_rows per request.
      all((from, to) =>
        supabase
          .rpc("remark_follow_up", { p_project_id: projectId })
          .order("comment_id")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("comment")
          .select("id, ordinal, original_text, item_mark, document_id, document(file_name)")
          .eq("project_id", projectId)
          .order("document_id")
          .order("ordinal")
          .order("id")
          .range(from, to),
      ),
      supabase
        .from("work_package")
        .select("id, code, name")
        .eq("project_id", projectId)
        .order("code"),
      supabase.rpc("project_members", { p_project_id: projectId }),
      supabase
        .from("remark_due_rule")
        .select("basis, delay_days, decided_at")
        .eq("project_id", projectId)
        .order("seq", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("document")
        .select("id, file_name, meeting_number, meeting_on")
        .eq("project_id", projectId)
        .eq("type", "site_minutes")
        .order("imported_at"),
      supabase.rpc("my_roles", { p_project_id: projectId }),
      supabase.rpc("access_level", { p_project_id: projectId }),
      supabase.rpc("owns_project", { p_project_id: projectId }),
      validatedFeatures(supabase),
    ]);
  for (const r of [workPackages, members, rule, minutes, roles, access, owner])
    if (r.error) throw new Error(r.error.message);

  // The signals of v1, read from each revision chain the remark belongs to.
  const signals = new Map<string, { thread: ThreadSignal | null; reply: ReplySignal | null }>();
  for (const chain of await readChains(supabase, projectId)) {
    const view = await readChainView(supabase, projectId, chain.documentCode);
    for (const ret of view?.returns ?? [])
      for (const remark of ret.remarks)
        signals.set(remark.id, { thread: remark.threadSignal, reply: remark.replySignal });
  }

  const emailOf = new Map((members.data ?? []).map((m) => [m.user_id, m.email]));
  const byId = new Map(rows.map((r) => [r.comment_id, r]));
  const myRoles = new Set((roles.data ?? []) as string[]);
  const internal = access.data === "full" || access.data === "limited";
  return {
    // Today in Paris, as the register and the steering view compare dates (R41).
    today: parisToday(),
    internal,
    // R40: a due date counted from the calibrated reply time is indicative until validated.
    calibrationIndicative: !validated.has("duration_calibration/1"),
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
    remarks: comments.flatMap((c) => {
      const r = byId.get(c.id);
      if (!r) return [];
      const status = (r.status ?? "open") as FollowStatus;
      const signal = signals.get(c.id) ?? { thread: null, reply: null };
      return [
        {
          id: c.id,
          text: c.original_text,
          itemMark: c.item_mark,
          /** The file that brought the remark (R99: its reviewer filters it). */
          documentId: c.document_id,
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
          dueDays: r.due_days,
          dueOrigin: r.due_origin as DueOrigin | "entered" | null,
          // R40: a frozen date the rule would now move, proposed beside it.
          proposedOn: r.proposed_on,
          proposedDays: r.proposed_days,
          proposedFrom: r.proposed_from,
          status,
          recorded: r.status_at !== null,
          statusSource: r.status_source as RecordedSource | null,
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
}

/**
 * The remarks of a project, or of one of its documents, whose reply a person validated and whose
 * follow-up is still open: what an export of the replies proposes to record as answered.
 */
export async function repliesToRecord(
  supabase: SupabaseClient<Database>,
  projectId: string,
  documentId?: string,
): Promise<string[]> {
  // Paged: PostgREST returns at most max_rows per request.
  const rows = await all((from, to) =>
    supabase
      .rpc("replies_to_record", {
        p_project_id: projectId,
        ...(documentId && { p_document_id: documentId }),
      })
      .order("comment_id")
      .range(from, to),
  );
  return rows.map((r) => r.comment_id);
}
