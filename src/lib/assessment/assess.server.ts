import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../database.types";
import {
  type AssessmentModel,
  type CandidateFragment,
  type LlmAssessment,
  LlmError,
  type TokenUsage,
} from "../llm";
import { drawingContext } from "../ocr/context.server";
import { databaseArms, type SearchArm } from "../search/arms";
import { searchArmsInForce } from "../search/arms.server";
import { type SearchMode, searchMode } from "../search/config";
import {
  type FallbackReason,
  fuse,
  type VectorRow,
  VectorSearchUnavailable,
  vectorCandidates,
} from "../search/hybrid.server";
import type { IndexDeps } from "../search/index.server";
import { fuseById } from "../search/reformulation.server";
import { buildPrompt, type CommentContext, contextText, PROMPT_VERSION } from "./prompt";
import {
  type AssessmentDecision,
  decide,
  locatePassage,
  MIN_PASSAGE_CHARS,
  norm,
  type UndeterminedReason,
  verifyCitations,
} from "./verify";

type Client = SupabaseClient<Database>;

/** Drawing words added to the search query, as many as the prompt shows. */
const MAX_DRAWING_SEARCH_CHARS = 400;

/** Candidate fragments sent to the model for one comment. */
export const MAX_CANDIDATES = 8;
/** Runs of the model per assessment (ASSESSMENT_RUNS, 1 to 5, default 1): with more than one, an
 * axis is kept only when every run gives it the same value. Default 1 since the step 16 measure:
 * the vote cost three times as much and left fewer comments determined. */
export function assessmentRuns(env: NodeJS.ProcessEnv = process.env): number {
  const runs = Number(env.ASSESSMENT_RUNS ?? 1);
  return Number.isInteger(runs) && runs >= 1 && runs <= 5 ? runs : 1;
}

type RunResult = { decision: AssessmentDecision; reason: string | null };

/**
 * The assessment kept from several runs on the same prompt. An axis is kept when every run gives
 * it the same value; the citations kept are those every run made; the reply is that of the first
 * run whose citations are all kept. Disagreement, or agreement without a common citation, gives
 * undetermined with reason `unstable` (invariant 2: no determined axis without a citation).
 */
export function consolidate(runs: RunResult[]): RunResult {
  const [first] = runs;
  if (!first) throw new Error("no run to consolidate");
  if (runs.length === 1) return first;
  const same = <K extends "technicalMerit" | "contractStatus">(key: K) =>
    runs.every((r) => r.decision[key] === first.decision[key])
      ? first.decision[key]
      : "undetermined";
  const technicalMerit = same("technicalMerit");
  const contractStatus = same("contractStatus");
  const undetermined = (reason: string | null): RunResult => ({
    decision: {
      technicalMerit: "undetermined",
      contractStatus: "undetermined",
      citations: [],
      proposedReply: "",
      missingInformation: runs.map((r) => r.decision.missingInformation).find((m) => m) ?? null,
      undeterminedReason: reason,
    },
    reason,
  });
  const nothingDetermined = (r: RunResult) =>
    r.decision.technicalMerit === "undetermined" && r.decision.contractStatus === "undetermined";
  if (technicalMerit === "undetermined" && contractStatus === "undetermined") {
    if (!runs.every(nothingDetermined)) return undetermined("unstable");
    // Every run undetermined: keep their reasons, as one run would have.
    const reasons = [...new Set(runs.flatMap((r) => (r.reason ? r.reason.split(",") : [])))];
    return undetermined(reasons.length > 0 ? reasons.join(",") : null);
  }
  const key = (c: { fragment_id: string; passage: string }) => `${c.fragment_id}\u0000${c.passage}`;
  const common = first.decision.citations.filter((c) =>
    runs.every((r) => r.decision.citations.some((d) => key(d) === key(c))),
  );
  if (common.length === 0) return undetermined("unstable");
  const kept = new Set(common.map(key));
  const replying = runs.find((r) => r.decision.citations.every((c) => kept.has(key(c))));
  return {
    decision: {
      technicalMerit,
      contractStatus,
      citations: common,
      proposedReply: replying?.decision.proposedReply ?? "",
      missingInformation: replying?.decision.missingInformation ?? null,
      undeterminedReason: null,
    },
    reason: null,
  };
}

/** Comments assessed per request, so that one click never runs an unbounded number of calls. */
export const MAX_COMMENTS_PER_RUN = 20;

// Without "l" alone: "voir 3.2 l'article" quotes an article.
const UNIT = String.raw`%|\u00b0|(?:mm|cm|km|m|kwh|kw|w|kg|g|kpa|pa|bar|hz|dba?|m[23\u00b2\u00b3])(?:/[sh])?(?![\p{L}\p{N}])|l/[sh]`;
const NUMBERED_ARTICLE = new RegExp(
  String.raw`(?<![\d.])(\d{1,2}(?:\.\d{1,2}){1,5})(?!\.?\d)(?!\s?(?:${UNIT}))`,
  "giu",
);

/** Article numbers quoted in a comment, e.g. "art. 3.2.1" or "article 4". */
export function quotedArticles(text: string): string[] {
  const found = new Set<string>();
  // Not a date or a longer number ("12.03.2024"), nor a measure ("12.5 m", "0.8 m/s", "2.5 %").
  for (const match of text.matchAll(NUMBERED_ARTICLE)) found.add(match[1] ?? "");
  for (const match of text.matchAll(/\bart(?:icle|\.)?\s*(\d{1,2}(?:\.\d{1,2}){0,5})\b/gi))
    found.add(match[1] ?? "");
  found.delete("");
  return [...found];
}

/**
 * The text a comment is searched with: the comment, then the text it is pinned on and the first
 * drawing words around it. The text a remark is pinned on names its subject better than a few
 * words of remark; drawing words weigh no more in the search than in the prompt, so a dense zone
 * cannot choose the citable fragments over the remark itself. Shared by the assessment and the
 * measure, so that both search with the same query.
 */
export function searchQuery(
  comment: string,
  pinnedText?: string | null,
  drawingText?: string | null,
): { query: string; extra: string | null } {
  const extra =
    [pinnedText, drawingText?.slice(0, MAX_DRAWING_SEARCH_CHARS)].filter(Boolean).join("\n") ||
    null;
  return { query: extra ? `${comment}\n${extra}` : comment, extra };
}

/** How the candidates of one comment were searched, and why a hybrid search fell back. */
export type SearchInfo = { mode: SearchMode; fallback: FallbackReason | null };

/**
 * The candidates of a comment: at most half of the cap goes to the fragments of the quoted
 * articles (the quoted article itself first, then its sub-articles in order), then the search hits
 * by rank, then the rest of the quoted ones. A short article number such as "4" quotes a dozen
 * sub-articles and must not evict every search hit. In hybrid mode the search hits are the
 * full-text and vector hits merged by reciprocal rank fusion, under the same cap; when the vector
 * search cannot answer, they are the full-text hits alone and `fallback` says why.
 */
export async function searchCandidates(
  supabase: Client,
  projectId: string,
  comment: string,
  pinnedText?: string | null,
  options: {
    mode?: SearchMode;
    deps?: IndexDeps;
    arms?: readonly SearchArm[];
    /**
     * R118 only (evals/RETRIEVAL.md, section 2.5): variants of the remark, each searched in its
     * place with the same pinned text, the lists merged as the assistant merges them. The
     * assessment never passes them.
     */
    variants?: readonly string[];
    /**
     * R142 only: the text the vector index is searched with, when the full-text query is a
     * shortened form of it (a deliverable's passage). The assessment never passes it.
     */
    vectorQuery?: string;
    /**
     * R142 only: the articles quoted by the whole passage, when `comment` is a shortened form of
     * it. The assessment never passes them.
     */
    articles?: readonly string[];
  } = {},
): Promise<{ candidates: CandidateFragment[]; search: SearchInfo }> {
  const mode = options.mode ?? searchMode();
  const articles = options.articles ? [...options.articles] : quotedArticles(comment);
  const query = pinnedText ? `${comment}\n${pinnedText}` : comment;
  // R115-R117: the arms switched on for the deployment, unless the caller names them. The
  // reformulation is not used for a remark's candidates until R118 shows a gain there.
  const arms = databaseArms(options.arms ?? (await searchArmsInForce(supabase)));
  const search = async (text: string) => {
    const { data, error } = await supabase.rpc("search_fragments", {
      p_project_id: projectId,
      p_query: text,
      p_articles: articles,
      p_limit: MAX_CANDIDATES,
      p_arms: arms,
    });
    if (error) throw new Error(error.message);
    return data;
  };
  const data = await search(query);
  const exact = (article: string | null) => Number(articles.includes(article ?? ""));
  const quoted = data
    .filter((row) => row.quoted)
    .sort(
      (a, b) =>
        exact(b.article) - exact(a.article) ||
        (a.article ?? "").localeCompare(b.article ?? "", "en", { numeric: true }),
    );
  const ranked = (rows: typeof data) =>
    rows.filter((row) => !row.quoted).sort((a, b) => b.rank - a.rank);
  let found: VectorRow[] = ranked(data);
  if (options.variants && options.variants.length > 0) {
    const lists: VectorRow[][] = [found];
    for (const variant of options.variants)
      lists.push(ranked(await search(pinnedText ? `${variant}\n${pinnedText}` : variant)));
    found = fuseById(lists, (r) => r.id, MAX_CANDIDATES);
  }
  let fallback: FallbackReason | null = null;
  if (mode === "hybrid") {
    try {
      const vector = await vectorCandidates(
        supabase,
        projectId,
        options.vectorQuery ?? query,
        options.deps,
      );
      const rows = new Map<string, VectorRow>([...vector, ...found].map((r) => [r.id, r]));
      found = fuse([found.map((r) => r.id), vector.map((r) => r.id)]).flatMap((id) => {
        const row = rows.get(id);
        return row ? [row] : [];
      });
    } catch (error) {
      if (!(error instanceof VectorSearchUnavailable)) throw error;
      fallback = error.reason;
      console.warn(`hybrid search fell back to full text (${error.reason}): ${error.message}`);
    }
  }
  const half = Math.floor(MAX_CANDIDATES / 2);
  const seen = new Set<string>();
  const candidates = [...quoted.slice(0, half), ...found, ...quoted.slice(half)]
    .filter((row) => !seen.has(row.id) && seen.add(row.id))
    .slice(0, MAX_CANDIDATES)
    .map((row) => ({
      id: row.id,
      sectionPath: row.section_path,
      article: row.article,
      page: row.page,
      text: row.text,
      pieceKind: row.piece_kind,
      sheet: row.sheet,
      rowNumber: row.row_number,
    }));
  return { candidates, search: { mode, fallback } };
}

/** The candidates of a comment, searched in the configured mode. See `searchCandidates`. */
export async function findCandidates(
  supabase: Client,
  projectId: string,
  comment: string,
  pinnedText?: string | null,
): Promise<CandidateFragment[]> {
  return (await searchCandidates(supabase, projectId, comment, pinnedText)).candidates;
}

/** SQLSTATE of a check the database refused a row for. */
const CHECK_VIOLATION = "23514";
/** A citation of a fragment that is not a contract source in force today (contract_source_only). */
const NOT_A_CONTRACT_SOURCE = "AR040";

async function loadComment(supabase: Client, commentId: string) {
  const comment = await supabase
    .from("comment")
    .select(
      "id, project_id, document_id, original_text, anchor, reviewed_document, item_mark, document(file_name)",
    )
    .eq("id", commentId)
    .single();
  if (comment.error) throw new Error(comment.error.message);
  return comment.data;
}

interface CommentSearchOptions {
  /** Overrides SEARCH_MODE, e.g. full text once the vector search failed in this run. */
  searchMode?: SearchMode;
  /** The search arms (R115-R117), read once per run; the deployment's switches when absent. */
  arms?: readonly SearchArm[];
  /** The drawing's words only as already read and stored (the API, R121): no file is read. */
  storedDrawingOnly?: boolean;
}

/** A comment's context and the candidates searched with it, as an assessment sends them. */
async function searchComment(
  supabase: Client,
  comment: Awaited<ReturnType<typeof loadComment>>,
  options: CommentSearchOptions,
) {
  const { project_id: projectId, original_text: text, anchor } = comment;
  const where = anchor && typeof anchor === "object" && !Array.isArray(anchor) ? anchor : {};
  const context: CommentContext = {
    sourceFile: comment.document?.file_name,
    page: typeof where.page === "number" ? where.page : null,
    reviewedDocument: comment.reviewed_document,
    itemMark: comment.item_mark,
    pinnedText: typeof where.quote === "string" ? where.quote : null,
    // The drawing around a callout names what a few words of remark designate (step 15).
    drawingText:
      (await drawingContext(supabase, comment, { storedOnly: options.storedDrawingOnly }))?.words ||
      null,
  };
  // File name, page and marks locate the remark; the text it is pinned on, or the drawing words
  // around it, say its subject.
  const { candidates, search } = await searchCandidates(
    supabase,
    projectId,
    text,
    searchQuery(text, context.pinnedText, context.drawingText).extra,
    { mode: options.searchMode, arms: options.arms },
  );
  return { projectId, text, context, candidates, search };
}

/**
 * The candidates `assessComment` would send for this comment: the same query, with the text it is
 * pinned on and the drawing's words around it. `pnpm measure` plans its calls with it.
 */
export async function commentCandidates(
  supabase: Client,
  commentId: string,
  options: CommentSearchOptions = {},
): Promise<CandidateFragment[]> {
  return (await searchComment(supabase, await loadComment(supabase, commentId), options))
    .candidates;
}

export type AssessOutcome = "assessed" | "undetermined" | "skippedHuman";

/**
 * Assesses one comment and inserts the result as a new `assessment` row of origin `llm`. With a
 * `runId` the row is tagged as a measurement run: it never becomes the comment's current assessment.
 */
export async function assessComment(
  supabase: Client,
  model: AssessmentModel,
  commentId: string,
  options: CommentSearchOptions & {
    runId?: string;
    onSearch?: (search: SearchInfo) => void;
  } = {},
): Promise<AssessOutcome> {
  const comment = await loadComment(supabase, commentId);
  const current = await supabase
    .from("current_assessment")
    .select("origin")
    .eq("comment_id", commentId)
    .maybeSingle();
  if (current.error) throw new Error(current.error.message);
  // A human decision is never buried under a new proposal.
  if (current.data?.origin === "human") return "skippedHuman";

  const { projectId, text, context, candidates, search } = await searchComment(
    supabase,
    comment,
    options,
  );
  options.onSearch?.(search);

  const nothing: LlmAssessment = {
    technical_merit: "undetermined",
    contract_status: "undetermined",
    citations: [],
    proposed_reply: "",
    missing_information: "",
  };
  // One run: one model call (none without candidate), its output checked like any proposal.
  const runOnce = async () => {
    let output = nothing;
    let usage: TokenUsage | undefined;
    // Wall time of the model call, retries included, search and database excluded; null without call.
    let durationMs: number | undefined;
    // Set when the answer is forced without the model's help; it wins over the decision's reasons.
    let forcedReason: UndeterminedReason | null = null;
    if (candidates.length === 0) {
      // Nothing to read, nothing to pay for: no model call.
      forcedReason = "noCandidate";
    } else {
      const started = performance.now();
      try {
        const answer = await model.assess(buildPrompt(text, candidates, context), candidates, text);
        output = answer;
        usage = answer.usage;
      } catch (error) {
        if (!(error instanceof LlmError)) throw error;
        forcedReason = "modelError";
      }
      durationMs = Math.round(performance.now() - started);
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
    return { decision, reason, usage, durationMs };
  };

  // Several runs on the same prompt (step 16): an axis is kept only when they all agree. Every run
  // is recorded, as a row of its own vote run that never becomes the current assessment.
  const runCount = candidates.length === 0 ? 1 : assessmentRuns();
  const started = performance.now();
  const results = await Promise.all(Array.from({ length: runCount }, () => runOnce()));
  const wallMs = candidates.length === 0 ? undefined : Math.round(performance.now() - started);

  const record = (
    row: Pick<
      AssessmentDecision,
      "technicalMerit" | "contractStatus" | "proposedReply" | "citations" | "missingInformation"
    >,
    undeterminedReason: string | null,
    meta: { runId?: string; usage?: TokenUsage; durationMs?: number },
  ) =>
    supabase.rpc("record_assessment", {
      p_comment_id: commentId,
      p_technical_merit: row.technicalMerit,
      p_contract_status: row.contractStatus,
      p_proposed_reply: row.proposedReply,
      p_origin: "llm",
      p_status: "proposed",
      p_citations: row.citations,
      p_missing_information: row.missingInformation ?? undefined,
      p_undetermined_reason: undeterminedReason ?? undefined,
      p_model: model.model,
      p_prompt_version: PROMPT_VERSION,
      p_input_tokens: meta.usage?.inputTokens,
      p_output_tokens: meta.usage?.outputTokens,
      p_run_id: meta.runId,
      p_duration_ms: meta.durationMs,
    });
  // The database refused the row although the application accepted it: record that, without
  // citation, so that this one comment does not stop the run or come first again forever.
  const recordChecked = async (
    decision: AssessmentDecision,
    reason: string | null,
    meta: { runId?: string; usage?: TokenUsage; durationMs?: number },
  ) => {
    const recorded = await record(decision, reason, meta);
    const code = recorded.error?.code;
    if (code !== CHECK_VIOLATION && code !== NOT_A_CONTRACT_SOURCE)
      return { recorded, refused: false };
    const fallback = await record(
      {
        technicalMerit: "undetermined",
        contractStatus: "undetermined",
        proposedReply: "",
        citations: [],
        missingInformation: null,
      },
      "rejectedByDatabase",
      meta,
    );
    return { recorded: fallback, refused: true };
  };
  const settled = (error: { message: string } | null) => {
    // A human decision recorded while the model was answering wins: the database refuses the row.
    if (error?.message.startsWith("human decision exists")) return "skippedHuman" as const;
    if (error) throw new Error(error.message);
    return null;
  };

  if (results.length > 1) {
    const voteRun = randomUUID();
    for (const run of results) {
      const { recorded } = await recordChecked(run.decision, run.reason, {
        runId: voteRun,
        usage: run.usage,
        durationMs: run.durationMs,
      });
      const stop = settled(recorded.error);
      if (stop) return stop;
    }
  }
  const kept = consolidate(results);
  const tokens = results.every((r) => r.usage)
    ? {
        inputTokens: results.reduce((n, r) => n + (r.usage?.inputTokens ?? 0), 0),
        outputTokens: results.reduce((n, r) => n + (r.usage?.outputTokens ?? 0), 0),
      }
    : undefined;
  const { recorded, refused } = await recordChecked(kept.decision, kept.reason, {
    runId: options.runId,
    usage: tokens,
    durationMs: wallMs,
  });
  const stop = settled(recorded.error);
  if (stop) return stop;
  return refused ||
    (kept.decision.technicalMerit === "undetermined" &&
      kept.decision.contractStatus === "undetermined")
    ? "undetermined"
    : "assessed";
}

export type ProjectAssessment = Record<AssessOutcome, number> & {
  remaining: number;
  /** Comments whose hybrid search fell back to full text in this run. */
  searchFallback: number;
};

/**
 * Assesses the project's comments that have no assessment yet, then those whose last attempt
 * failed on the model (reason modelError). With `reassess`, every comment without a human
 * decision.
 */
export async function assessProject(
  supabase: Client,
  model: AssessmentModel,
  projectId: string,
  options: { reassess?: boolean; arms?: readonly SearchArm[] } = {},
): Promise<ProjectAssessment> {
  // The deployment's model is called only for whoever may record its proposals
  // (record_assessment: an account that reads every work package and follows the remarks); a
  // design office reads remarks but never spends a call on them.
  const [level, owner, role] = await Promise.all([
    supabase.rpc("access_level", { p_project_id: projectId }),
    supabase.rpc("owns_project", { p_project_id: projectId }),
    supabase.rpc("has_role", {
      p_project_id: projectId,
      p_roles: ["administrator", "change_manager", "checker", "approver", "producer"],
    }),
  ]);
  for (const r of [level, owner, role]) if (r.error) throw new Error(r.error.message);
  if (level.data !== "full" || !(owner.data || role.data))
    throw new Error("only an account that follows every remark of the project assesses them");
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
  const result: ProjectAssessment = {
    assessed: 0,
    undetermined: 0,
    skippedHuman: 0,
    remaining: 0,
    searchFallback: 0,
  };
  // The search arms are the deployment's at the start of the run, the same for every remark,
  // unless the caller names them (a bench, evals/RETRIEVAL.md).
  const arms = options.arms ?? (await searchArmsInForce(supabase));
  // After a first fallback, the rest of the run searches full text alone rather than wait on a
  // Qdrant that is down for each comment; every one of them still counts as a fallback.
  let degraded = false;
  for (const id of todo.slice(0, MAX_COMMENTS_PER_RUN)) {
    const skipVector = degraded;
    const onSearch = (search: SearchInfo) => {
      if (search.fallback) degraded = true;
      if (search.fallback || skipVector) result.searchFallback++;
    };
    result[
      await assessComment(supabase, model, id, {
        onSearch,
        searchMode: skipVector ? "full_text" : undefined,
        arms,
      })
    ]++;
  }
  result.remaining = Math.max(0, todo.length - MAX_COMMENTS_PER_RUN);
  return result;
}
