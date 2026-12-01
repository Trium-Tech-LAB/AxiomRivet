import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../database.types";
import { type AssessmentModel, type CandidateFragment, type LlmAssessment, LlmError } from "../llm";
import { buildPrompt, PROMPT_VERSION } from "./prompt";
import { decide, verifyCitations } from "./verify";

type Client = SupabaseClient<Database>;

/** Candidate fragments sent to the model for one comment. */
export const MAX_CANDIDATES = 8;
/** Comments assessed per request, so that one click never runs an unbounded number of calls. */
export const MAX_COMMENTS_PER_RUN = 200;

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
): Promise<CandidateFragment[]> {
  const { data, error } = await supabase.rpc("search_fragments", {
    p_project_id: projectId,
    p_query: comment,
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
    .select("id, project_id, original_text")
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

  const { project_id: projectId, original_text: text } = comment.data;
  const candidates = await findCandidates(supabase, projectId, text);

  let output: LlmAssessment;
  let modelError = false;
  try {
    output = await model.assess(buildPrompt(text, candidates), candidates, text);
  } catch (error) {
    if (!(error instanceof LlmError)) throw error;
    modelError = true;
    output = {
      technical_merit: "undetermined",
      contract_status: "undetermined",
      citations: [],
      proposed_reply: "",
      missing_information: "",
    };
  }

  // The citation check reads the project's fragments from the database, not the candidates:
  // a fragment of another project, or one never sent, simply is not there.
  const citedIds = [...new Set(output.citations.map((c) => c.fragment_id))].filter(
    (id) => z.uuid().safeParse(id).success,
  );
  const fragments = new Map<string, string>();
  if (citedIds.length > 0) {
    const rows = await supabase
      .from("fragment")
      .select("id, text")
      .eq("project_id", projectId)
      .in("id", citedIds);
    if (rows.error) throw new Error(rows.error.message);
    for (const row of rows.data) fragments.set(row.id, row.text);
  }
  const decision = decide(output, verifyCitations(output.citations, fragments));
  const reason = modelError ? "modelError" : decision.undeterminedReason;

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
  if (recorded.error) throw new Error(recorded.error.message);
  return decision.technicalMerit === "undetermined" && decision.contractStatus === "undetermined"
    ? "undetermined"
    : "assessed";
}

export type ProjectAssessment = Record<AssessOutcome, number> & { remaining: number };

/** Assesses the project's comments that have no assessment yet, or only an LLM one when asked. */
export async function assessProject(
  supabase: Client,
  model: AssessmentModel,
  projectId: string,
  options: { reassess?: boolean } = {},
): Promise<ProjectAssessment> {
  const comments = await supabase
    .from("comment")
    .select("id, current_assessment(id)")
    .eq("project_id", projectId)
    .order("document_id")
    .order("ordinal");
  if (comments.error) throw new Error(comments.error.message);
  const todo = comments.data
    .filter((c) => options.reassess || c.current_assessment.length === 0)
    .map((c) => c.id);
  const result: ProjectAssessment = { assessed: 0, undetermined: 0, skippedHuman: 0, remaining: 0 };
  for (const id of todo.slice(0, MAX_COMMENTS_PER_RUN))
    result[await assessComment(supabase, model, id)]++;
  result.remaining = Math.max(0, todo.length - MAX_COMMENTS_PER_RUN);
  return result;
}
