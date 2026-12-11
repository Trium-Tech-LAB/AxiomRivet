import type { SupabaseClient } from "@supabase/supabase-js";
import pkg from "../../../package.json" with { type: "json" };
import type { Database } from "../database.types";
import { reportUrl } from "./send.server";

type Db = SupabaseClient<Database>;
/** What became of the latest attempt to send a bug report to the project. */
type SendState = "received" | "refused" | "unknown" | "pending";
type Enums = Database["public"]["Enums"];

/** The application's version, stamped by the server on each bug report. */
export const APP_VERSION: string = pkg.version;

const outcome = (error: { code?: string } | null) =>
  error
    ? {
        ok: false as const,
        error: error.code === "42501" ? ("forbidden" as const) : ("invalid" as const),
      }
    : { ok: true as const };

/**
 * Feedback on one result. The database derives the project and the rule or feature from the
 * result itself; the row stays in this deployment: nothing here calls anything but Supabase.
 */
export async function sendFeedback(
  db: Db,
  input: {
    kind: Enums["result_kind"];
    subjectId: string;
    category: Enums["feedback_category"];
    comment?: string;
  },
) {
  const { error } = await db.rpc("send_feedback", {
    p_subject_kind: input.kind,
    p_subject_id: input.subjectId,
    p_category: input.category,
    ...(input.comment?.trim() && { p_comment: input.comment }),
  });
  return outcome(error);
}

/** A report on a value computed when read: the database recomputes it and keeps what it was. */
export async function sendItemFeedback(
  db: Db,
  input: {
    kind:
      | "duration_value"
      | "smoke_reconciliation_item"
      | "lighting_reconciliation_item"
      | "fire_detection_reconciliation_item"
      | "sprinkler_reconciliation_item"
      | "load_reconciliation_item"
      | "points_reconciliation_item";
    anchorId: string;
    locator: Record<string, string | null>;
    category: Enums["feedback_category"];
    comment?: string;
  },
) {
  // R61 has its own lists and checks (public.send_fire_detection_feedback).
  if (input.kind === "fire_detection_reconciliation_item") {
    const { error } = await db.rpc("send_fire_detection_feedback", {
      p_anchor_id: input.anchorId,
      p_locator: input.locator,
      p_category: input.category,
      ...(input.comment?.trim() && { p_comment: input.comment }),
    });
    return outcome(error);
  }
  // R68 too (public.send_sprinkler_feedback).
  if (input.kind === "sprinkler_reconciliation_item") {
    const { error } = await db.rpc("send_sprinkler_feedback", {
      p_anchor_id: input.anchorId,
      p_locator: input.locator,
      p_category: input.category,
      ...(input.comment?.trim() && { p_comment: input.comment }),
    });
    return outcome(error);
  }
  // R100 too (public.send_loads_feedback).
  if (input.kind === "load_reconciliation_item") {
    const { error } = await db.rpc("send_loads_feedback", {
      p_anchor_id: input.anchorId,
      p_locator: input.locator,
      p_category: input.category,
      ...(input.comment?.trim() && { p_comment: input.comment }),
    });
    return outcome(error);
  }
  // R100, part 2 (public.send_points_feedback).
  if (input.kind === "points_reconciliation_item") {
    const { error } = await db.rpc("send_points_feedback", {
      p_anchor_id: input.anchorId,
      p_locator: input.locator,
      p_category: input.category,
      ...(input.comment?.trim() && { p_comment: input.comment }),
    });
    return outcome(error);
  }
  const { error } = await db.rpc("send_item_feedback", {
    p_subject_kind: input.kind,
    p_anchor_id: input.anchorId,
    p_locator: input.locator,
    p_category: input.category,
    ...(input.comment?.trim() && { p_comment: input.comment }),
  });
  return outcome(error);
}

/** A bug report on a screen, with the application's version. */
export async function reportBug(
  db: Db,
  input: { projectId?: string; screen: string; action?: string; comment: string },
) {
  const { error } = await db.rpc("report_bug", {
    // A bug report outside a project has none: an explicit null selects the function.
    p_project_id: (input.projectId ?? null) as string,
    p_screen: input.screen,
    p_action: input.action ?? "",
    p_comment: input.comment,
    p_app_version: APP_VERSION,
  });
  return outcome(error);
}

export async function triageFeedback(
  db: Db,
  input: {
    feedbackId: string;
    decision: Enums["triage_decision"];
    commentReviewed: boolean;
    regressionTest?: string;
  },
) {
  const { error } = await db.rpc("triage_feedback", {
    p_feedback_id: input.feedbackId,
    p_decision: input.decision,
    p_comment_reviewed: input.commentReviewed,
    ...(input.regressionTest?.trim() && { p_regression_test: input.regressionTest.trim() }),
  });
  return outcome(error);
}

/** Counts by default; the reviewed comments only on request. Administrators only. */
export async function exportFeedback(db: Db, projectId: string, reviewedComments: boolean) {
  const { data, error } = await db.rpc("feedback_export", {
    p_project_id: projectId,
    p_reviewed_comments: reviewedComments,
  });
  if (error)
    return {
      ok: false as const,
      error: error.code === "42501" ? ("forbidden" as const) : ("invalid" as const),
    };
  return { ok: true as const, export: data };
}

/** What the administrators' screen shows: counts, reports with their triage, bug reports. */
export async function readFeedback(db: Db, projectId: string) {
  const counts = await db.rpc("feedback_export", { p_project_id: projectId });
  if (counts.error?.code === "42501") return { allowed: false as const };
  if (counts.error) throw new Error(counts.error.message);
  const [reports, triage, bugs, sent, outcomes] = await Promise.all([
    db.from("feedback").select("*").eq("project_id", projectId).order("seq"),
    db.from("current_feedback_triage").select("*").eq("project_id", projectId),
    db.from("bug_report").select("*").eq("project_id", projectId).order("seq"),
    db
      .from("bug_report_sent")
      .select("id, bug_report_id, action, comment, sent_at")
      .eq("project_id", projectId)
      .order("id"),
    db.from("bug_report_send_outcome").select("sent_id, state").eq("project_id", projectId),
  ]);
  for (const r of [reports, triage, bugs, sent, outcomes])
    if (r.error) throw new Error(r.error.message);
  const stateOf = new Map((outcomes.data ?? []).map((o) => [o.sent_id, o.state]));
  // Per report, its latest attempt (ordered by id): what the project received, or else what became
  // of the last try. An attempt with no answer is in flight, or the server stopped during it.
  const sentOf = new Map(
    (sent.data ?? []).map((x) => [
      x.bug_report_id,
      { ...x, state: (stateOf.get(x.id) ?? "pending") as SendState },
    ]),
  );
  const triageOf = new Map((triage.data ?? []).map((t) => [t.feedback_id as string, t]));
  return {
    allowed: true as const,
    counts: (counts.data as { feedback: FeedbackCount[] }).feedback,
    reports: (reports.data ?? []).map((f) => {
      const t = triageOf.get(f.id);
      return {
        id: f.id,
        kind: f.subject_kind,
        subjectKey: f.subject_key,
        subjectVersion: f.subject_version,
        // The stored result reported, or the row a computed one was computed from, and what that
        // computed result was when reported.
        subjectId: f.subject_id,
        detail: f.detail as Record<string, string | number | boolean | null> | null,
        category: f.category,
        comment: f.comment,
        createdAt: f.created_at,
        triage: t
          ? {
              decision: t.decision as Enums["triage_decision"],
              commentReviewed: t.comment_reviewed === true,
              regressionTest: t.regression_test,
            }
          : null,
      };
    }),
    bugs: (bugs.data ?? []).map((b) => ({
      id: b.id,
      screen: b.screen,
      action: b.action,
      comment: b.comment,
      appVersion: b.app_version,
      createdAt: b.created_at,
      sent: (() => {
        const x = sentOf.get(b.id);
        return x
          ? { action: x.action, comment: x.comment, sentAt: x.sent_at, state: x.state }
          : null;
      })(),
    })),
    // Whether the operator set the project's address (AXR_BUG_REPORT_URL): the send button shows
    // only then.
    canSend: reportUrl() !== null,
  };
}

export type FeedbackCount = {
  subject_kind: Enums["result_kind"];
  subject_key: string;
  subject_version: number | null;
  category: Enums["feedback_category"];
  triage: Enums["triage_decision"] | "untriaged";
  count: number;
};
