import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { allIn } from "../tags/tags.server";

/** A validated reply to a similar remark, with its citations and whether each is of this project. */
export type LibraryReply = {
  commentId: string;
  projectId: string;
  projectName: string;
  remark: string;
  reply: string;
  decidedAt: string;
  matched: number;
  /** The confirmed theme of the source remark (R37b), when it has one. */
  theme: string | null;
  assessmentId: string;
  /** Its citations of the reviewed remark's project, which a copy carries over. */
  citations: { fragmentId: string; passage: string }[];
  /** How many of its citations are of another project: never sent, never carried over. */
  otherProject: number;
};

/**
 * R47 (step 66): the validated replies to remarks similar to this one, from this project and from
 * the other projects the caller reads, by full-text similarity without a model, read as the
 * caller.
 */
export const getSimilarReplies = createServerFn({ method: "GET" })
  .validator(z.object({ commentId: z.uuid() }))
  .handler(async ({ data }): Promise<LibraryReply[]> => {
    const { supabase } = await requireUser();
    // The project of the reviewed remark, read as the caller, never taken from the browser.
    const remark = await supabase
      .from("comment")
      .select("project_id")
      .eq("id", data.commentId)
      .maybeSingle();
    if (remark.error) throw new Error(remark.error.message);
    if (!remark.data) return [];
    const projectId = remark.data.project_id;
    const found = await supabase.rpc("similar_validated_replies", {
      p_comment_id: data.commentId,
      p_limit: 5,
    });
    if (found.error) throw new Error(found.error.message);
    const rows = found.data ?? [];
    const citations = await allIn(
      rows.map((r) => r.assessment_id),
      (chunk, from, to) =>
        supabase
          .from("citation")
          .select("assessment_id, ordinal, fragment_id, passage, project_id")
          .in("assessment_id", chunk)
          .order("assessment_id")
          .order("ordinal")
          .range(from, to),
    );
    // The replies attach to the confirmed themes of R37b: the latest act per remark is its theme.
    const acts = await allIn(
      rows.map((r) => r.comment_id),
      (chunk, from, to) =>
        supabase
          .from("remark_theme_assignment")
          .select("comment_id, theme_id, seq")
          .in("comment_id", chunk)
          .order("seq")
          .range(from, to),
    );
    const themeOf = new Map<string, string | null>();
    for (const a of acts) themeOf.set(a.comment_id, a.theme_id);
    const themeIds = [...new Set([...themeOf.values()].filter((id): id is string => !!id))];
    const names = await allIn(themeIds, (chunk, from, to) =>
      supabase
        .from("remark_theme_latest_name")
        .select("theme_id, name")
        .in("theme_id", chunk)
        .order("theme_id")
        .range(from, to),
    );
    const nameOf = new Map(names.map((n) => [n.theme_id, n.name]));
    return rows.map((r) => ({
      commentId: r.comment_id,
      projectId: r.project_id,
      projectName: r.project_name,
      remark: r.remark,
      reply: r.reply,
      decidedAt: r.decided_at,
      matched: r.matched,
      theme: nameOf.get(themeOf.get(r.comment_id) ?? "") ?? null,
      assessmentId: r.assessment_id,
      citations: citations
        .filter((c) => c.assessment_id === r.assessment_id && c.project_id === projectId)
        .map((c) => ({ fragmentId: c.fragment_id, passage: c.passage })),
      otherProject: citations.filter(
        (c) => c.assessment_id === r.assessment_id && c.project_id !== projectId,
      ).length,
    }));
  });
