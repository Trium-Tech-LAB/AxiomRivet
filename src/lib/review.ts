import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { verdictWordsOf } from "./assessment/verdict-words";
import { copiedCitations } from "./library/copy.server";
import { readReview } from "./review.server";
import { requireUser } from "./supabase.server";
import { browserUrl } from "./supabase-config";

const STATUS_FILTERS = ["all", "toReview", "validated", "rejected", "undetermined"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

/**
 * How many remarks of the project still wait for a person's decision (the review screen's
 * "to review", "undetermined" and not yet proposed ones): every remark whose current assessment is
 * neither validated nor rejected by a person. A model proposal alone leaves a remark to sort.
 */
/** The roles that follow and decide the remarks (require_remark_follower), beside the owner. */
const REMARK_ROLES = [
  "administrator",
  "change_manager",
  "checker",
  "approver",
  "producer",
] as const;

/**
 * What the caller may do with the project's remarks, by the database's own rules: decide one
 * (record_assessment: full or limited access, owner or a remark role) and have the model propose
 * (assessProject: full access as well). An external party, a reader and a revoked account do
 * neither. A reading of rights for the screen; the database refuses an act whatever it shows.
 */
async function remarkRights(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  projectId: string,
) {
  const [level, owner, role] = await Promise.all([
    supabase.rpc("access_level", { p_project_id: projectId }),
    supabase.rpc("owns_project", { p_project_id: projectId }),
    supabase.rpc("has_role", { p_project_id: projectId, p_roles: [...REMARK_ROLES] }),
  ]);
  for (const r of [level, owner, role]) if (r.error) throw new Error(r.error.message);
  const follows = owner.data === true || role.data === true;
  return {
    decide: follows && (level.data === "full" || level.data === "limited"),
    assess: follows && level.data === "full",
  };
}

export const getRemarkRights = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return remarkRights(supabase, data.projectId);
  });

export const countRemarksToDecide = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // An external party reads the remarks of the returns shared with it but no assessment, and a
    // reader decides none: neither has remarks to sort (sortReader).
    if (!(await remarkRights(supabase, data.projectId)).decide) return 0;
    const [remarks, decided] = await Promise.all([
      supabase
        .from("comment")
        .select("id", { count: "exact", head: true })
        .eq("project_id", data.projectId),
      supabase
        .from("current_assessment")
        .select("id", { count: "exact", head: true })
        .eq("project_id", data.projectId)
        .in("status", ["validated", "rejected"]),
    ]);
    if (remarks.error || decided.error) throw new Error("remarks to decide");
    return Math.max(0, (remarks.count ?? 0) - (decided.count ?? 0));
  });

/** Everything the review screen shows for one project, current assessment per comment. */
export const getReview = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // Short-lived signed URLs: the browser reads the files without a public bucket.
    return readReview(supabase, data.projectId, async (path) =>
      path
        ? browserUrl(
            (await supabase.storage.from("documents").createSignedUrl(path, 60 * 60)).data
              ?.signedUrl,
          )
        : null,
    );
  });

export type Review = Awaited<ReturnType<typeof readReview>>;
export type ReviewComment = Review["comments"][number];

export function reviewStatus(comment: ReviewComment): Exclude<StatusFilter, "all"> | "notAssessed" {
  const a = comment.assessment;
  if (!a) return "notAssessed";
  if (a.status === "validated") return "validated";
  if (a.status === "rejected") return "rejected";
  if (a.technical_merit === "undetermined" && a.contract_status === "undetermined")
    return "undetermined";
  return "toReview";
}

export const STATUS_FILTER_VALUES = STATUS_FILTERS;

const decisionSchema = z.object({
  commentId: z.uuid(),
  revisesId: z.uuid(),
  action: z.enum(["validate", "correct", "reject"]),
  technicalMerit: z.enum(["justified", "partially_justified", "unjustified", "undetermined"]),
  contractStatus: z.enum(["in_scope", "potentially_out_of_scope", "disputed", "undetermined"]),
  proposedReply: z.string().max(8000),
  /** R47: the validated reply copied from the library; its citations of this project are added. */
  copiedFrom: z.uuid().optional(),
});

/**
 * The human decision (invariant 3): a new assessment row of origin `human`, linked to the row it
 * revises, carrying over its verified citations. Nothing is updated. A reply that states a
 * verdict (invariant 1) is refused with the words found, for the person to reword it: it was
 * validated, then left out of the project manager's sheet without a word (maintainer,
 * 2026-12-08). A rejection keeps its text as it is: it is never written anywhere.
 */
export const decide = createServerFn({ method: "POST" })
  .validator(decisionSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const revised = await supabase
      .from("assessment")
      .select(
        "id, comment_id, project_id, missing_information, citation(ordinal, fragment_id, passage)",
      )
      .eq("id", data.revisesId)
      .single();
    if (revised.error) throw new Error(revised.error.message);
    if (revised.data.comment_id !== data.commentId)
      throw new Error("Assessment of another comment");
    const citations = [...revised.data.citation]
      .sort((a, b) => a.ordinal - b.ordinal)
      .map(({ fragment_id, passage }) => ({ fragment_id, passage }));
    citations.push(
      ...(await copiedCitations(
        supabase,
        revised.data.project_id,
        data.action === "reject" ? undefined : data.copiedFrom,
        citations,
      )),
    );
    if (data.action !== "reject") {
      const words = verdictWordsOf(
        data.proposedReply,
        citations.map((c) => c.passage),
      );
      if (words.length > 0) return { ok: false as const, error: "verdictWord" as const, words };
    }
    const recorded = await supabase.rpc("record_assessment", {
      p_comment_id: data.commentId,
      p_revises_id: data.revisesId,
      p_technical_merit: data.technicalMerit,
      p_contract_status: data.contractStatus,
      p_proposed_reply: data.proposedReply,
      p_origin: "human",
      p_status: data.action === "reject" ? "rejected" : "validated",
      p_citations: citations,
      p_missing_information: revised.data.missing_information ?? undefined,
    });
    if (recorded.error) throw new Error(recorded.error.message);
    return { ok: true as const, id: recorded.data };
  });
