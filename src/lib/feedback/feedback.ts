import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import {
  exportFeedback,
  readFeedback,
  reportBug,
  sendFeedback,
  triageFeedback,
} from "./feedback.server";
import { FEEDBACK_CATEGORIES, RESULT_KINDS, TRIAGE_DECISIONS } from "./values";

export const sendFeedbackFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      kind: z.enum(RESULT_KINDS),
      subjectId: z.uuid(),
      category: z.enum(FEEDBACK_CATEGORIES),
      comment: z.string().trim().max(4000).optional(),
    }),
  )
  .handler(async ({ data }) => sendFeedback((await requireUser()).supabase, data));

export const reportBugFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid().optional(),
      screen: z.string().regex(/^\/[A-Za-z0-9_$./-]{0,199}$/),
      action: z.string().trim().max(500).optional(),
      comment: z.string().trim().min(1).max(4000),
    }),
  )
  .handler(async ({ data }) => reportBug((await requireUser()).supabase, data));

export const getFeedback = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => readFeedback((await requireUser()).supabase, data.projectId));

export const triageFeedbackFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      feedbackId: z.uuid(),
      decision: z.enum(TRIAGE_DECISIONS),
      commentReviewed: z.boolean(),
      regressionTest: z.string().trim().max(300).optional(),
    }),
  )
  .handler(async ({ data }) => triageFeedback((await requireUser()).supabase, data));

/** The feedback export as a JSON file: counts, and reviewed comments only on request. */
export const exportFeedbackFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), reviewedComments: z.boolean() }))
  .handler(async ({ data }) => {
    const result = await exportFeedback(
      (await requireUser()).supabase,
      data.projectId,
      data.reviewedComments,
    );
    return result.ok ? { ok: true as const, json: JSON.stringify(result.export, null, 2) } : result;
  });
