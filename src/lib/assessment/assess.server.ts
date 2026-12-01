import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../database.types";
import { type AssessmentModel, type CandidateFragment, type LlmAssessment, LlmError } from "../llm";
import { buildPrompt, type CommentContext, contextText, PROMPT_VERSION } from "./prompt";
import {
  decide,
  locatePassage,
  MIN_PASSAGE_CHARS,
  norm,
  type UndeterminedReason,
  verifyCitations,
} from "./verify";

type Client = SupabaseClient<Database>;

/** Candidate fragments sent to the model for one comment. */
export const MAX_CANDIDATES = 8;
/** Comments assessed per request, so that one click never runs an unbounded number of calls. */
export const MAX_COMMENTS_PER_RUN = 20;

/** Article numbers quoted in a comment, e.g. "art. 3.2.1" or "article 4". */
export function quotedArticles(text: string): string[] {
  const found = new Set<string>();
  // Not a date or a longer number: "12.03.2024" quotes no article.
  for (const match of text.matchAll(/(?<![\d.])(\d{1,2}(?:\.\d{1,2}){1,5})(?!\.?\d)/g))
    found.add(match[1] ?? "");
  for (const match of text.matchAll(/\bart(?:icle|\.)?\s*(\d{1,2}(?:\.\d{1,2}){0,5})\b/gi))
    found.add(match[1] ?? "");
  found.delete("");
  return [...found];
}

export async function findCandidates(
  supabase: Client,
  projectId: string,
  comment: string,
  pinnedText?: string | null,
): Promise<CandidateFragment[]> {
  const { data, error } = await supabase.rpc("search_fragments", {
    p_project_id: projectId,
    // The text a remark is pinned on names its subject better than a few words of remark.
    p_query: pinnedText ? `${comment}\n${pinnedText}` : comment,
    p_articles: quotedArticles(comment),
    p_limit: MAX_CANDIDATES,
  });
  if (error) throw new Error(error.message);
  return data
    .sort((a, b) => Number(b.quoted) - Number(a.quoted) || b.rank - a.rank)
    .slice(0, MAX_CANDIDATES)
    .map((row) => ({
      id: row.id,
      sectionPath: row.section_path,
      article: row.article,
      page: row.page,
      text: row.text,
    }));
}

export type AssessOutcome = "assessed" | "undetermined" | "skippedHuman";

/** Assesses one comment and inserts the result as a new `assessment` row of origin `llm`. */
export async function assessComment(
  supabase: Client,
  model: AssessmentModel,
  commentId: string,
): Promise<AssessOutcome> {
  const comment = await supabase
    .from("comment")
    .select(
      "id, project_id, original_text, anchor, reviewed_document, item_mark, document(file_name)",
    )
    .eq("id", commentId)
    .single();
  if (comment.error) throw new Error(comment.error.message);
  const current = await supabase
    .from("current_assessment")
    .select("origin")
    .eq("comment_id", commentId)
    .maybeSingle();
  if (current.error) throw new Error(current.error.message);
  // A human decision is never buried under a new proposal.
  if (current.data?.origin === "human") return "skippedHuman";

  const { project_id: projectId, original_text: text, anchor } = comment.data;
  const where = anchor && typeof anchor === "object" && !Array.isArray(anchor) ? anchor : {};
  const context: CommentContext = {
    sourceFile: comment.data.document?.file_name,
    page: typeof where.page === "number" ? where.page : null,
    reviewedDocument: comment.data.reviewed_document,
    itemMark: comment.data.item_mark,
    pinnedText: typeof where.quote === "string" ? where.quote : null,
  };
  // File name, page and marks locate the remark; only the text it is pinned on says its subject.
  const candidates = await findCandidates(supabase, projectId, text, context.pinnedText);

  const nothing: LlmAssessment = {
    technical_merit: "undetermined",
    contract_status: "undetermined",
    citations: [],
    proposed_reply: "",
    missing_information: "",
  };
  let output = nothing;
  // Set when the answer is forced without the model's help; it wins over the decision's reasons.
  let forcedReason: UndeterminedReason | null = null;
  if (candidates.length === 0) {
    // Nothing to read, nothing to pay for: no model call.
    forcedReason = "noCandidate";
  } else {
    try {
      output = await model.assess(buildPrompt(text, candidates, context), candidates, text);
    } catch (error) {
      if (!(error instanceof LlmError)) throw error;
      forcedReason = "modelError";
    }
  }

  // The citation check reads the fragments from the database, restricted to the project and to the
  // candidates sent: a fragment of another project, or one never sent, simply is not there.
  const sent = new Set(candidates.map((c) => c.id));
  const citedIds = [...new Set(output.citations.map((c) => c.fragment_id))].filter(
    (id) => z.uuid().safeParse(id).success && sent.has(id),
  );
  const fragments = new Map<string, string>();
  const articles = new Map<string, string | null>();
  if (citedIds.length > 0) {
    const rows = await supabase
      .from("fragment")
      .select("id, text, article")
      .eq("project_id", projectId)
      .in("id", citedIds);
    if (rows.error) throw new Error(rows.error.message);
    for (const row of rows.data) {
      fragments.set(row.id, row.text);
      articles.set(row.id, row.article);
    }
  }
  // A copy that differs from the fragment by whitespace only is replaced by the exact span; the
  // model's wording stays available to the reply checks, which compare against what it wrote.
  const copies: { fragment_id: string; copy: string }[] = [];
  const citations = output.citations.map((c) => {
    const fragment = fragments.get(c.fragment_id);
    const exact =
      fragment === undefined || norm(c.passage).length < MIN_PASSAGE_CHARS
        ? null
        : locatePassage(fragment, c.passage);
    if (!exact || exact === c.passage.normalize("NFC")) return c;
    copies.push({ fragment_id: c.fragment_id, copy: c.passage });
    return { ...c, passage: exact };
  });
  output = { ...output, citations };
  const decision = decide(output, verifyCitations(output.citations, fragments), {
    // The reply may quote the context as it may quote the comment: both are source text.
    comment: [text, contextText(context)].filter(Boolean).join("\n"),
    copies,
    articles,
  });
  const reason = forcedReason ?? decision.undeterminedReason;

  const recorded = await supabase.rpc("record_assessment", {
    p_comment_id: commentId,
    p_technical_merit: decision.technicalMerit,
    p_contract_status: decision.contractStatus,
    p_proposed_reply: decision.proposedReply,
    p_origin: "llm",
    p_status: "proposed",
    p_citations: decision.citations,
    p_missing_information: decision.missingInformation ?? undefined,
    p_undetermined_reason: reason ?? undefined,
    p_model: model.model,
    p_prompt_version: PROMPT_VERSION,
  });
  // A human decision recorded while the model was answering wins: the database refuses the row.
  if (recorded.error?.message.startsWith("human decision exists")) return "skippedHuman";
  if (recorded.error) throw new Error(recorded.error.message);
  return decision.technicalMerit === "undetermined" && decision.contractStatus === "undetermined"
    ? "undetermined"
    : "assessed";
}

export type ProjectAssessment = Record<AssessOutcome, number> & { remaining: number };

/**
 * Assesses the project's comments that have no assessment yet, then those whose last attempt
 * failed on the model (reason modelError). With `reassess`, every comment without a human
 * decision.
 */
export async function assessProject(
  supabase: Client,
  model: AssessmentModel,
  projectId: string,
  options: { reassess?: boolean } = {},
): Promise<ProjectAssessment> {
  const comments = await supabase
    .from("comment")
    .select("id, current_assessment(id, origin, undetermined_reason)")
    .eq("project_id", projectId)
    .order("document_id")
    .order("ordinal");
  if (comments.error) throw new Error(comments.error.message);
  const last = (c: (typeof comments.data)[number]) => c.current_assessment[0];
  const isRetry = (c: (typeof comments.data)[number]) =>
    last(c)?.origin === "llm" &&
    (last(c)?.undetermined_reason ?? "").split(",").includes("modelError");
  // Never-assessed comments first, so a persistent model error cannot starve them.
  const todo = [
    ...comments.data.filter((c) => !last(c)),
    ...comments.data.filter((c) => !!last(c) && (options.reassess || isRetry(c))),
  ].map((c) => c.id);
  const result: ProjectAssessment = { assessed: 0, undetermined: 0, skippedHuman: 0, remaining: 0 };
  for (const id of todo.slice(0, MAX_COMMENTS_PER_RUN))
    result[await assessComment(supabase, model, id)]++;
  result.remaining = Math.max(0, todo.length - MAX_COMMENTS_PER_RUN);
  return result;
}
