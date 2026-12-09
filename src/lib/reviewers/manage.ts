// R99: the screen of the project's reviewers, and naming the reviewer of a returned file.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { REVIEWER_KINDS } from "./reviewers";
import { readReviewers } from "./reviewers.server";

const refusal = (code: string | undefined) => {
  switch (code) {
    case "AR223":
      return "labelTaken" as const;
    case "AR224":
      return "reviewerWithdrawn" as const;
    case "AR225":
      return "otherReviewer" as const;
    case "42501":
      return "forbidden" as const;
    default:
      return "invalid" as const;
  }
};
const outcome = (error: { code?: string } | null) =>
  error ? { ok: false as const, error: refusal(error.code) } : { ok: true as const };

export const getReviewers = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [reviewers, keeps, level] = await Promise.all([
      readReviewers(supabase, data.projectId),
      supabase.rpc("keeps_reviewers", { p_project_id: data.projectId }),
      supabase.rpc("access_level", { p_project_id: data.projectId }),
    ]);
    if (keeps.error) throw new Error(keeps.error.message);
    if (level.error) throw new Error(level.error.message);
    return {
      reviewers,
      keeps: keeps.data === true,
      internal: level.data === "full" || level.data === "limited",
    };
  });

export const keepReviewer = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      reviewerId: z.uuid().nullable(),
      label: z.string().trim().min(1).max(100),
      kind: z.enum(REVIEWER_KINDS),
      expected: z.boolean(),
      withdrawn: z.boolean(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("keep_reviewer", {
      p_project_id: data.projectId,
      // A new reviewer: the function takes a null id.
      p_reviewer_id: data.reviewerId as string,
      p_label: data.label.normalize("NFC"),
      p_kind: data.kind,
      p_expected: data.expected && !data.withdrawn,
      p_withdrawn: data.withdrawn,
    });
    return outcome(error);
  });

/** Starts a reviewer's table of codes from the project's own: returns how many were added. */
export const startReviewerCodes = createServerFn({ method: "POST" })
  .validator(z.object({ reviewerId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { data: added, error } = await supabase.rpc("start_reviewer_codes", {
      p_reviewer_id: data.reviewerId,
    });
    return error ? outcome(error) : { ok: true as const, added: added ?? 0 };
  });

/** Names the reviewer of a returned file, or puts it back to "not recorded" (null). */
export const nameFileReviewer = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), reviewerId: z.uuid().nullable() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("name_file_reviewer", {
      p_document_id: data.documentId,
      p_reviewer_id: data.reviewerId as string,
    });
    return outcome(error);
  });
