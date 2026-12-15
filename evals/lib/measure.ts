// Measurement of the assessment on a real project (step 11). `collect` reads one row set of one
// project under row-level security; `figures` is pure. Nothing here prints a file name, a
// comment, a passage or an e-mail: only counts, ratios and durations come out.
import { findCandidates } from "../../src/lib/assessment/assess.server.ts";
import type { UndeterminedReason } from "../../src/lib/assessment/verify.ts";
import type { SkipReason } from "../../src/lib/comments/types.ts";
import type { Db } from "../../tests/db/helpers.ts";
import { type AgreementResult, type AxisValues, axisAgreement } from "./agreement.ts";
import { norm } from "./norm.ts";
import { MeasureInputError } from "./owner-session.ts";
import { all } from "./run.ts";

// ---------------------------------------------------------------------------------------------
// Closed vocabularies: anything else is counted as `other` and never printed.
// ---------------------------------------------------------------------------------------------

const SKIP_REASONS = Object.keys({
  empty: 1,
  unreadable: 1,
  mergedCell: 1,
  annotationWithoutText: 1,
  unsupportedAnnotation: 1,
  topicWithoutText: 1,
} satisfies Record<SkipReason, 1>);

const GUARD_REASONS = Object.keys({
  invalidCitation: 1,
  noCitation: 1,
  verdictWord: 1,
  modelError: 1,
  noCandidate: 1,
  unverifiedReference: 1,
  rejectedByDatabase: 1,
  unstable: 1,
} satisfies Record<UndeterminedReason, 1>);

/** Models that stand in for a real one: figures measured with them are never evidence. */
const STAND_INS = new Set(["simulated", "scripted", "scripted-test", "replay", "measure-script"]);

export const OUTCOMES = [
  "determined",
  "undetermined_by_model",
  "no_candidate",
  "model_error",
  "rejected_by_guards",
] as const;
export type Outcome = (typeof OUTCOMES)[number];

const UNDETERMINED = "undetermined";
const reasonsOf = (reason: string | null) => (reason ?? "").split(",").filter(Boolean);

// ---------------------------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------------------------

export interface MeasureRow {
  id: string;
  commentId: string;
  seq: number;
  origin: string;
  technicalMerit: string;
  contractStatus: string;
  reason: string | null;
  model: string | null;
  promptVersion: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  durationMs: number | null;
  /** Fragment id of each citation. */
  citations: string[];
}
export interface DocumentFacts {
  id: string;
  type: string;
  entries: number | null;
  skippedReasons: string[];
}
export interface CommentFacts {
  id: string;
  documentId: string;
  /** Integer page of a PDF anchor, else null. */
  page: number | null;
  /** True for an anchor of kind pdf. */
  pdf: boolean;
  quote: string;
}
/** What the measure knows of a comment's anchor: page and pinned text of a PDF remark. */
export function commentFacts(
  comments: readonly { id: string; document_id: string; anchor: unknown }[],
): CommentFacts[] {
  return comments.map((c) => {
    const anchor = (c.anchor ?? {}) as { kind?: unknown; page?: unknown; quote?: unknown };
    return {
      id: c.id,
      documentId: c.document_id,
      pdf: anchor.kind === "pdf",
      page: anchor.kind === "pdf" && Number.isInteger(anchor.page) ? (anchor.page as number) : null,
      quote: typeof anchor.quote === "string" ? anchor.quote : "",
    };
  });
}

export interface FragmentFacts {
  id: string;
  documentId: string;
  ordinal: number;
  page: number | null;
  text: string;
}

export interface MeasureData {
  projectId: string;
  /** The row set: current, legacy or a run id. */
  rows: string;
  documents: DocumentFacts[];
  comments: CommentFacts[];
  fragments: FragmentFacts[];
  /** Comments whose current assessment is a human decision. */
  humans: number;
  /** Rows of the set, any order. */
  set: MeasureRow[];
  /** Untagged LLM rows (empty when the set is the legacy one). */
  legacy: MeasureRow[];
  /** Search result of every in-scope comment (the fragment ids, no model call). */
  candidates: Map<string, string[]>;
}

const ROW_COLUMNS =
  "id, comment_id, seq, origin, technical_merit, contract_status, undetermined_reason, model, prompt_version, input_tokens, output_tokens, duration_ms" as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type RawRow = {
  id: string;
  comment_id: string;
  seq: number;
  origin: string;
  technical_merit: string;
  contract_status: string;
  undetermined_reason: string | null;
  model: string | null;
  prompt_version: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  duration_ms: number | null;
};

function fetchRows(db: Db, projectId: string, set: string): Promise<RawRow[]> {
  return all<RawRow>((from, to) => {
    if (set === "current")
      return db
        .from("current_assessment")
        .select(ROW_COLUMNS)
        .eq("project_id", projectId)
        .eq("origin", "llm")
        .order("seq")
        .range(from, to);
    const rows = db.from("assessment").select(ROW_COLUMNS).eq("project_id", projectId);
    return (set === "legacy" ? rows.is("run_id", null).eq("origin", "llm") : rows.eq("run_id", set))
      .order("seq")
      .range(from, to);
  });
}

/** What a project holds that the figures need, as one consistent read under RLS. */
export async function collect(db: Db, projectId: string, rows: string): Promise<MeasureData> {
  if (rows !== "current" && rows !== "legacy" && !UUID.test(rows))
    throw new MeasureInputError("--rows is current, legacy or a run id");
  const project = await db.from("project").select("id").eq("id", projectId).maybeSingle();
  if (project.error) throw new Error("project lookup failed", { cause: project.error.code });
  if (!project.data) throw new MeasureInputError("project not found");

  const documents = await all((from, to) =>
    db
      .from("document")
      .select("id, type, source_entry_count, skipped_entries")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  const fragments = await all((from, to) =>
    db
      .from("live_fragment")
      .select("id, document_id, ordinal, page, text")
      .eq("project_id", projectId)
      .order("document_id")
      .order("ordinal")
      .order("part")
      .range(from, to),
  );
  const comments = await all((from, to) =>
    db
      .from("comment")
      .select("id, document_id, anchor, original_text")
      .eq("project_id", projectId)
      .order("document_id")
      .order("ordinal")
      .range(from, to),
  );
  const origins = await all((from, to) =>
    db
      .from("current_assessment")
      .select("comment_id, origin")
      .eq("project_id", projectId)
      .order("seq")
      .range(from, to),
  );
  const citations = await all((from, to) =>
    db
      .from("citation")
      .select("assessment_id, ordinal, fragment_id")
      .eq("project_id", projectId)
      .order("assessment_id")
      .order("ordinal")
      .range(from, to),
  );
  const cited = new Map<string, string[]>();
  for (const c of citations)
    cited.set(c.assessment_id, [...(cited.get(c.assessment_id) ?? []), c.fragment_id]);
  const toRow = (r: RawRow): MeasureRow => ({
    id: r.id,
    commentId: r.comment_id,
    seq: r.seq,
    origin: r.origin,
    technicalMerit: r.technical_merit,
    contractStatus: r.contract_status,
    reason: r.undetermined_reason,
    model: r.model,
    promptVersion: r.prompt_version,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    durationMs: r.duration_ms,
    citations: cited.get(r.id) ?? [],
  });
  const set = (await fetchRows(db, projectId, rows)).map(toRow);
  if (set.length === 0) throw new MeasureInputError("no row in this set for this project");
  const legacy = rows === "legacy" ? [] : (await fetchRows(db, projectId, "legacy")).map(toRow);

  const facts = commentFacts(comments);
  const data: MeasureData = {
    projectId,
    rows,
    documents: documents.map((d) => ({
      id: d.id,
      type: d.type,
      entries: d.source_entry_count,
      skippedReasons: Array.isArray(d.skipped_entries)
        ? d.skipped_entries.map((s) => String((s as { reason?: unknown } | null)?.reason ?? ""))
        : [],
    })),
    comments: facts,
    fragments: fragments.map((f) => ({
      id: f.id,
      documentId: f.document_id,
      ordinal: f.ordinal,
      page: f.page,
      text: f.text,
    })),
    humans: origins.filter((o) => o.origin === "human").length,
    set,
    legacy,
    candidates: new Map(),
  };
  // The search recall proxy: what the model would be shown for each comment with a pinned page.
  const texts = new Map(comments.map((c) => [c.id, c.original_text]));
  for (const id of pinnedScope(data).inScope.keys()) {
    const fact = facts.find((c) => c.id === id);
    const found = await findCandidates(db, projectId, texts.get(id) ?? "", fact?.quote || null);
    data.candidates.set(
      id,
      found.map((c) => c.id),
    );
  }
  return data;
}

// ---------------------------------------------------------------------------------------------
// Run frame and sample
// ---------------------------------------------------------------------------------------------

export interface FrameItem {
  id: string;
  sha256: string;
  ordinal: number;
  text: string;
  quote: string | null;
}

/**
 * The comments a run may assess: those whose current assessment is not a human decision, sorted by
 * (document digest, ordinal), a key that survives a re-import. The human ones are counted.
 */
export async function loadFrame(
  db: Db,
  projectId: string,
): Promise<{ frame: FrameItem[]; humans: number }> {
  const comments = await all((from, to) =>
    db
      .from("comment")
      .select("id, ordinal, original_text, anchor, document(sha256)")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  const origins = await all((from, to) =>
    db
      .from("current_assessment")
      .select("comment_id, origin")
      .eq("project_id", projectId)
      .order("seq")
      .range(from, to),
  );
  const human = new Set(origins.filter((o) => o.origin === "human").map((o) => o.comment_id));
  const frame = comments
    .filter((c) => !human.has(c.id))
    .map((c) => {
      const anchor = (c.anchor ?? {}) as { quote?: unknown };
      return {
        id: c.id,
        sha256: c.document?.sha256 ?? "",
        ordinal: c.ordinal,
        text: c.original_text,
        quote: typeof anchor.quote === "string" ? anchor.quote : null,
      };
    })
    .sort((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : a.ordinal - b.ordinal));
  return { frame, humans: human.size };
}

/** A small seeded generator (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates from the end, then the first K: the same frame and seed give the same sample. */
export function sampleFrame<T>(frame: readonly T[], k: number, seed: number): T[] {
  const items = [...frame];
  const random = mulberry32(seed);
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j] as T, items[i] as T];
  }
  return items.slice(0, k);
}

// ---------------------------------------------------------------------------------------------
// Twin documents and pinned pages
// ---------------------------------------------------------------------------------------------

const MIN_QUOTE = 20;
const NEEDLE = 40;

/** Normalised text of each page of each document, fragments joined in ordinal order. */
function pageTexts(fragments: readonly FragmentFacts[]): Map<string, string> {
  const pages = new Map<string, string>();
  for (const f of [...fragments].sort((a, b) => a.ordinal - b.ordinal))
    if (f.page !== null) {
      const key = `${f.documentId}:${f.page}`;
      pages.set(key, (pages.get(key) ?? "") + norm(f.text));
    }
  return pages;
}

/**
 * The specification each annotated document is a copy of. A comment votes for a specification
 * when the start of the text it is pinned on occurs on the same page of it; the top specification
 * is the twin when it has a vote and at least twice the runner-up's.
 */
export function pairTwins(
  documents: readonly Pick<DocumentFacts, "id" | "type">[],
  comments: readonly CommentFacts[],
  fragments: readonly FragmentFacts[],
): Map<string, string> {
  const pages = pageTexts(fragments);
  const specs = documents.filter((d) => d.type === "specification");
  const twins = new Map<string, string>();
  for (const doc of documents.filter((d) => d.type === "annotated_pdf")) {
    const votes = new Map<string, number>();
    for (const c of comments) {
      const quote = norm(c.quote);
      if (c.documentId !== doc.id || c.page === null || quote.length < MIN_QUOTE) continue;
      for (const s of specs)
        if (pages.get(`${s.id}:${c.page}`)?.includes(quote.slice(0, NEEDLE)))
          votes.set(s.id, (votes.get(s.id) ?? 0) + 1);
    }
    const [top, runnerUp] = [...votes].sort((a, b) => b[1] - a[1]);
    if (top && top[1] >= 1 && top[1] >= 2 * (runnerUp?.[1] ?? 0)) twins.set(doc.id, top[0]);
  }
  return twins;
}

export interface PinnedScope {
  annotated: number;
  paired: number;
  /** Comment id -> its twin and the pages around its own. */
  inScope: Map<string, { twin: string; pages: Set<number> }>;
  excludedNoPage: number;
  excludedUnpairedDocument: number;
}

export function pinnedScope(
  data: Pick<MeasureData, "documents" | "comments" | "fragments">,
): PinnedScope {
  const twins = pairTwins(data.documents, data.comments, data.fragments);
  const scope: PinnedScope = {
    annotated: data.documents.filter((d) => d.type === "annotated_pdf").length,
    paired: twins.size,
    inScope: new Map(),
    excludedNoPage: 0,
    excludedUnpairedDocument: 0,
  };
  for (const c of data.comments) {
    const twin = twins.get(c.documentId);
    if (c.page === null) scope.excludedNoPage++;
    else if (!twin) scope.excludedUnpairedDocument++;
    else scope.inScope.set(c.id, { twin, pages: new Set([c.page - 1, c.page, c.page + 1]) });
  }
  return scope;
}

// ---------------------------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------------------------

/** A count over the first row of each comment, and the same count for each run. */
export interface RunRatio {
  k: number;
  n: number;
  perRun: number[];
}
export interface Ratio {
  k: number;
  n: number;
}

export interface Prices {
  input?: number;
  output?: number;
}

export interface Figures {
  header: {
    projectId: string;
    rows: string;
    models: string[];
    promptVersions: string[];
    simulated: boolean;
    sample: { k: number; of: number };
    humansExcluded: number;
  };
  reconciliation: { entries: number; comments: number; skipped: number; gap: number };
  skippedByReason: Record<string, number>;
  pinned: PinnedFigures;
  /** Null when no comment is in scope. */
  candidates: { census: Ratio; sample: Ratio | null } | null;
  determinedAtLeastOneAxis: RunRatio;
  determinedBothAxes: RunRatio;
  /** Null when no in-scope comment has a row. */
  citationOnPinnedPage: {
    commentsWithCitation: RunRatio;
    amongCiting: RunRatio;
    citations: Ratio;
    citingOnlyOtherDocument: number;
  } | null;
  outcome: Record<Outcome, number[]>;
  guardReasons: Record<string, number[]>;
  time: { medianMs: number; p90Ms: number; n: number; notRecorded: number } | null;
  tokens: {
    /** Null when no row has both counts. */
    meanInput: number | null;
    meanOutput: number | null;
    n: number;
    callsWithoutUsage: number;
  };
  /** A reason when it is not reported. */
  cost: { perCall: number; perComment: number } | "noPrice" | "noUsage";
  agreement: {
    runs: number;
    incomplete: number;
    full: AgreementResult;
    firstTwo: AgreementResult;
    stable: {
      n: number;
      technicalMerit: number;
      contractStatus: number;
      either: number;
      both: number;
    };
  } | null;
  legacyOnSample: {
    k: number;
    determinedAtLeastOneAxis: number;
    determinedBothAxes: number;
    citing: number;
    citationOnPinnedPage: Ratio;
    sameAxesAsRun1: number;
  } | null;
}

export interface PinnedFigures {
  paired: Ratio;
  inScope: number;
  excludedNoPage: number;
  excludedUnpairedDocument: number;
}

/** Quantile q of a sorted list: the value at index ceil(q * n) - 1. */
export function quantile(sorted: readonly number[], q: number): number | null {
  return sorted.length === 0
    ? null
    : (sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] ?? null);
}

/** The outcome of a row: a partition, so the five counts add up to the number of rows. */
export function outcomeOf(
  row: Pick<MeasureRow, "technicalMerit" | "contractStatus" | "reason">,
): Outcome {
  if (row.technicalMerit !== UNDETERMINED || row.contractStatus !== UNDETERMINED)
    return "determined";
  const reasons = reasonsOf(row.reason);
  if (reasons.length === 0) return "undetermined_by_model";
  if (reasons.includes("noCandidate")) return "no_candidate";
  if (reasons.includes("modelError")) return "model_error";
  return "rejected_by_guards";
}

/** The guard reasons of a row, once each; an identifier this version does not know is `other`. */
export function guardsOf(reason: string | null): string[] {
  return [...new Set(reasonsOf(reason).map((r) => (GUARD_REASONS.includes(r) ? r : "other")))];
}

/** A model call was made for every row but the ones that had no candidate to read. */
const called = (row: MeasureRow) => !reasonsOf(row.reason).includes("noCandidate");

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

export function figures(data: MeasureData, prices: Prices = {}): Figures {
  const rows = new Map<string, MeasureRow[]>();
  for (const r of [...data.set].sort((a, b) => a.seq - b.seq))
    rows.set(r.commentId, [...(rows.get(r.commentId) ?? []), r]);
  const perComment = [...rows.values()];
  const runs = Math.max(...perComment.map((r) => r.length));
  /** The r-th row of each comment that has one. */
  const run = (r: number) => perComment.flatMap((list) => (list[r] ? [list[r]] : []));
  const runIndexes = Array.from({ length: runs }, (_, r) => r);
  const count = (rowsOfRun: MeasureRow[], pred: (row: MeasureRow) => boolean) =>
    rowsOfRun.filter(pred).length;
  const runRatio = (
    pred: (row: MeasureRow) => boolean,
    domain: (row: MeasureRow) => boolean = () => true,
  ): RunRatio => {
    const perRun = runIndexes.map((r) => count(run(r).filter(domain), pred));
    return { k: perRun[0] ?? 0, n: run(0).filter(domain).length, perRun };
  };

  const scope = pinnedScope(data);
  const fragment = new Map(data.fragments.map((f) => [f.id, f]));
  const onPinned = (commentId: string, fragmentId: string) => {
    const where = scope.inScope.get(commentId);
    const f = fragment.get(fragmentId);
    return (
      !!where && !!f && f.documentId === where.twin && f.page !== null && where.pages.has(f.page)
    );
  };
  const inTwin = (commentId: string, fragmentId: string) =>
    fragment.get(fragmentId)?.documentId === scope.inScope.get(commentId)?.twin;
  const inScope = (row: MeasureRow) => scope.inScope.has(row.commentId);
  const citesPinned = (row: MeasureRow) => row.citations.some((id) => onPinned(row.commentId, id));

  const inSet = new Set(rows.keys());
  const scoped = [...scope.inScope.keys()];
  const recall = (ids: string[]): Ratio => ({
    k: ids.filter((id) => (data.candidates.get(id) ?? []).some((f) => onPinned(id, f))).length,
    n: ids.length,
  });
  const restricted = scoped.filter((id) => inSet.has(id));
  const whole = inSet.size === data.comments.length;

  const first = run(0);
  const citingScoped = first.filter((r) => inScope(r) && r.citations.length > 0);
  const citations = citingScoped.flatMap((r) => r.citations.map((id) => onPinned(r.commentId, id)));
  const guards: Record<string, number[]> = Object.fromEntries(
    [...GUARD_REASONS, "other"].map((key) => [
      key,
      runIndexes.map((r) => count(run(r), (row) => guardsOf(row.reason).includes(key))),
    ]),
  );

  const every = data.set;
  const calls = every.filter(called);
  const durations = every
    .flatMap((r) => (r.durationMs === null ? [] : [r.durationMs]))
    .sort((a, b) => a - b);
  const withUsage = every.filter((r) => r.inputTokens !== null && r.outputTokens !== null);
  const perCall =
    prices.input === undefined || prices.output === undefined || withUsage.length === 0
      ? null
      : mean(
          withUsage.map(
            (r) =>
              ((r.inputTokens ?? 0) * (prices.input ?? 0) +
                (r.outputTokens ?? 0) * (prices.output ?? 0)) /
              1e6,
          ),
        );

  const axes = (list: MeasureRow[][]): AxisValues[][] =>
    list.map((l) =>
      l.map((r) => ({ technicalMerit: r.technicalMerit, contractStatus: r.contractStatus })),
    );
  const complete = perComment.filter((l) => l.length === runs);
  const stableAndDetermined = (axis: "technicalMerit" | "contractStatus") =>
    complete.filter(
      (l) => l.every((r) => r[axis] === l[0]?.[axis]) && l[0]?.[axis] !== UNDETERMINED,
    );
  const stableTechnical = new Set(stableAndDetermined("technicalMerit"));
  const stableContract = new Set(stableAndDetermined("contractStatus"));

  const legacyFirst = new Map<string, MeasureRow>();
  for (const r of [...data.legacy].sort((a, b) => a.seq - b.seq))
    if (inSet.has(r.commentId) && !legacyFirst.has(r.commentId)) legacyFirst.set(r.commentId, r);
  const legacyRows = [...legacyFirst.values()];
  const firstOf = new Map(first.map((r) => [r.commentId, r]));

  return {
    header: {
      projectId: data.projectId,
      rows: data.rows,
      models: [...new Set(every.flatMap((r) => (r.model ? [r.model] : [])))].sort(),
      promptVersions: [
        ...new Set(every.flatMap((r) => (r.promptVersion ? [r.promptVersion] : []))),
      ].sort(),
      simulated: every.some((r) => r.model !== null && STAND_INS.has(r.model)),
      sample: { k: inSet.size, of: data.comments.length - data.humans },
      humansExcluded: data.humans,
    },
    reconciliation: (() => {
      const counted = data.documents.filter((d) => d.entries !== null);
      const entries = counted.reduce((a, d) => a + (d.entries ?? 0), 0);
      const skipped = counted.reduce((a, d) => a + d.skippedReasons.length, 0);
      return {
        entries,
        comments: data.comments.length,
        skipped,
        gap: entries - data.comments.length - skipped,
      };
    })(),
    skippedByReason: (() => {
      const reasons = data.documents.flatMap((d) => d.skippedReasons);
      return Object.fromEntries(
        [...SKIP_REASONS, "other"].map((key) => [
          key,
          reasons.filter((r) => (SKIP_REASONS.includes(r) ? r : "other") === key).length,
        ]),
      );
    })(),
    pinned: {
      paired: { k: scope.paired, n: scope.annotated },
      inScope: scope.inScope.size,
      excludedNoPage: scope.excludedNoPage,
      excludedUnpairedDocument: scope.excludedUnpairedDocument,
    },
    candidates:
      scoped.length === 0
        ? null
        : { census: recall(scoped), sample: whole ? null : recall(restricted) },
    determinedAtLeastOneAxis: runRatio(
      (r) => r.technicalMerit !== UNDETERMINED || r.contractStatus !== UNDETERMINED,
    ),
    determinedBothAxes: runRatio(
      (r) => r.technicalMerit !== UNDETERMINED && r.contractStatus !== UNDETERMINED,
    ),
    citationOnPinnedPage: first.some(inScope)
      ? {
          commentsWithCitation: runRatio(citesPinned, inScope),
          amongCiting: runRatio(citesPinned, (r) => inScope(r) && r.citations.length > 0),
          citations: { k: citations.filter(Boolean).length, n: citations.length },
          citingOnlyOtherDocument: citingScoped.filter(
            (r) => !r.citations.some((id) => inTwin(r.commentId, id)),
          ).length,
        }
      : null,
    outcome: Object.fromEntries(
      OUTCOMES.map((key) => [
        key,
        runIndexes.map((r) => count(run(r), (row) => outcomeOf(row) === key)),
      ]),
    ) as Record<Outcome, number[]>,
    guardReasons: guards,
    time:
      durations.length === 0
        ? null
        : {
            medianMs: quantile(durations, 0.5) ?? 0,
            p90Ms: quantile(durations, 0.9) ?? 0,
            n: durations.length,
            notRecorded: calls.filter((r) => r.durationMs === null).length,
          },
    tokens: {
      meanInput: withUsage.length === 0 ? null : mean(withUsage.map((r) => r.inputTokens ?? 0)),
      meanOutput: withUsage.length === 0 ? null : mean(withUsage.map((r) => r.outputTokens ?? 0)),
      n: withUsage.length,
      callsWithoutUsage: calls.filter((r) => r.inputTokens === null || r.outputTokens === null)
        .length,
    },
    cost:
      prices.input === undefined || prices.output === undefined
        ? "noPrice"
        : perCall === null
          ? "noUsage"
          : { perCall, perComment: (perCall * calls.length) / every.length },
    agreement:
      runs < 2
        ? null
        : {
            runs,
            incomplete: perComment.length - complete.length,
            full: axisAgreement(axes(perComment)),
            firstTwo: axisAgreement(
              axes(perComment.filter((l) => l.length >= 2).map((l) => l.slice(0, 2))),
            ),
            stable: {
              n: complete.length,
              technicalMerit: stableTechnical.size,
              contractStatus: stableContract.size,
              either: new Set([...stableTechnical, ...stableContract]).size,
              both: [...stableTechnical].filter((l) => stableContract.has(l)).length,
            },
          },
    legacyOnSample:
      legacyRows.length === 0
        ? null
        : {
            k: legacyRows.length,
            determinedAtLeastOneAxis: legacyRows.filter(
              (r) => r.technicalMerit !== UNDETERMINED || r.contractStatus !== UNDETERMINED,
            ).length,
            determinedBothAxes: legacyRows.filter(
              (r) => r.technicalMerit !== UNDETERMINED && r.contractStatus !== UNDETERMINED,
            ).length,
            citing: legacyRows.filter((r) => r.citations.length > 0).length,
            citationOnPinnedPage: {
              k: legacyRows.filter((r) => inScope(r) && citesPinned(r)).length,
              n: legacyRows.filter(inScope).length,
            },
            sameAxesAsRun1: legacyRows.filter((r) => {
              const f = firstOf.get(r.commentId);
              return (
                f?.technicalMerit === r.technicalMerit && f.contractStatus === r.contractStatus
              );
            }).length,
          },
  };
}
