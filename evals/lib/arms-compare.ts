// R118 (evals/RETRIEVAL.md, sections 2, 3.5, 4 and 6): the arms of R115 to R117 against none on
// one real project, 0 model call. Per in-scope remark, does each config's list hold a fragment of
// the remark's pinned page; each arm is paired with none and tested by an exact one-sided McNemar
// test, the three confirmatory tests corrected by Holm. The reformulation is replayed from the
// variants written once by --arms-variants. Only counts, ratios and generic glossary pairs leave
// this module: never a file name, a remark, a variant or a digest of real content.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { searchCandidates, searchQuery } from "../../src/lib/assessment/assess.server.ts";
import { gatherQuestion, questionPassages } from "../../src/lib/assistant/assistant.server.ts";
import { asksVerdict } from "../../src/lib/assistant/verdict.ts";
import type { ReformulationModel } from "../../src/lib/llm.ts";
import { OCR_ENGINE } from "../../src/lib/ocr/context.server.ts";
import type { SearchArm } from "../../src/lib/search/arms.ts";
import { QUESTIONS_PROMPT_VERSION } from "../../src/lib/search/questions-prompt.ts";
import { variantsOf } from "../../src/lib/search/reformulation.server.ts";
import { REFORMULATION_PROMPT_VERSION } from "../../src/lib/search/reformulation.ts";
import type { Db } from "../../tests/db/helpers.ts";
import { commentFacts, pinnedScope } from "./measure.ts";
import { MeasureInputError } from "./owner-session.ts";
import { all, REPO_ROOT } from "./run.ts";
import { type Cells, cells, mcnemarOneSided, withoutTopDocument } from "./search-compare.ts";
import { wilson } from "./wilson.ts";

/** Family-wise level of the three confirmatory tests (ROADMAP R118: p <= 0.025). */
export const FAMILY_ALPHA = 0.025;
/** The arms with a confirmatory test, in the order of the tie-break of section 6. */
export const ARMS = ["glossary", "reverse_questions", "reformulation"] as const;
export type Arm = (typeof ARMS)[number];
export type Search = "candidates" | "assistant";

/** The seven non-empty combinations of the three arms, then none. */
export const CONFIGS: readonly (readonly Arm[])[] = [
  [],
  ["glossary"],
  ["reverse_questions"],
  ["reformulation"],
  ["glossary", "reverse_questions"],
  ["glossary", "reformulation"],
  ["reverse_questions", "reformulation"],
  ["glossary", "reverse_questions", "reformulation"],
];
export const configName = (arms: readonly Arm[]) => (arms.length === 0 ? "none" : arms.join("+"));

/** Where the variants of a real project are kept: under corpus/, ignored by git. */
export const variantsPath = (projectId: string, root = join(REPO_ROOT, "corpus/.retrieval")) =>
  join(root, `variants.p${REFORMULATION_PROMPT_VERSION}.${projectId}.json`);

const SIMULATED = "simulated";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * Holm's step-down at a family-wise `alpha`: the smallest p is tested at alpha / m, the next at
 * alpha / (m - 1), and so on, stopping at the first that fails. An undefined test counts in the
 * family (p = 1) and never passes. Returns, per name, whether it passed and its threshold.
 */
export function holm(
  tests: readonly { name: string; p: number | null }[],
  alpha = FAMILY_ALPHA,
): Map<string, { passes: boolean; threshold: number }> {
  const m = tests.length;
  const order = [...tests].sort((x, y) => (x.p ?? 1) - (y.p ?? 1) || (x.name < y.name ? -1 : 1));
  const out = new Map<string, { passes: boolean; threshold: number }>();
  let stopped = false;
  for (const [i, t] of order.entries()) {
    const threshold = alpha / (m - i);
    const passes = !stopped && t.p !== null && t.p <= threshold;
    if (!passes) stopped = true;
    out.set(t.name, { passes, threshold });
  }
  return out;
}

/** One remark's outcome under a config against none, as search-compare's Pair reads it. */
export interface ArmPair {
  documentId: string;
  longQuote: boolean;
  fullText: boolean;
  hybrid: boolean;
  fullTextRank: number | null;
  hybridRank: number | null;
}

export interface LineFigures {
  config: string;
  search: Search;
  found: { k: number; n: number };
  cells: Cells;
  withoutTop: Cells;
  p: number | null;
  firstRank: { better: number; equal: number; worse: number };
}

export interface Preconditions {
  coverage: { eligible: number; written: number; empty: number; toWrite: number; leftOut: number };
  /** The model ids that wrote this project's questions (ids, never content). */
  questionModels: string[];
  questionPromptVersions: number;
  glossary: { pairs: number; seeded: boolean; digest: string };
}

export interface ArmsFigures {
  inScope: number;
  excludedNoPage: number;
  excludedUnpairedDocument: number;
  assistant: { inScope: number; excludedTwinNotASource: number; excludedVerdict: number };
  pre: Preconditions;
  variants: {
    remarks: number;
    written: number;
    none: number;
    failed: number;
    model: string | null;
  };
  noneIdentical: { candidates: number; assistant: number; of: number };
  lines: LineFigures[];
  confirmatory: {
    arm: Arm;
    search: Search;
    p: number | null;
    threshold: number;
    passes: boolean;
    withoutTopHolds: boolean;
  }[];
  guards: { arm: Arm; b: number; c: number; blocks: boolean }[];
  reformulationCandidates: { p: number | null; passes: boolean };
  chosen: { arms: Arm[]; holds: boolean | null };
}

type Stored = {
  prompt_version: number;
  model: string;
  /** Keyed by the SHA-256 of the remark's text: cleaned variants, or null when the call failed. */
  variants: Record<string, string[] | null>;
};

function readStored(path: string): Stored | null {
  if (!existsSync(path)) return null;
  let stored: Stored;
  try {
    stored = JSON.parse(readFileSync(path, "utf8")) as Stored;
  } catch {
    // The parser's message may quote the file, which holds variants of real remarks.
    throw new MeasureInputError("cannot compare: the variants file is not readable JSON");
  }
  if (stored.prompt_version !== REFORMULATION_PROMPT_VERSION)
    throw new MeasureInputError(
      "cannot compare: the variants were written by another prompt version",
    );
  if (stored.model === SIMULATED)
    throw new MeasureInputError(
      "cannot compare: the variants were written by the simulated provider",
    );
  return stored;
}

/** The project's facts, read once under the owner's session. */
async function readProject(db: Db, projectId: string) {
  const documents = await all((from, to) =>
    db.from("document").select("id, type").eq("project_id", projectId).order("id").range(from, to),
  );
  const fragments = await all((from, to) =>
    db
      .from("fragment")
      .select("id, document_id, ordinal, page, text")
      .eq("project_id", projectId)
      .order("document_id")
      .order("ordinal")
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
  const ocr = await all((from, to) =>
    db
      .from("comment_ocr")
      .select("comment_id, words")
      .eq("project_id", projectId)
      .eq("engine", OCR_ENGINE)
      .order("comment_id")
      .range(from, to),
  );
  if (comments.length === 0) throw new MeasureInputError("no comment in this project");
  const facts = commentFacts(comments);
  const fragmentFacts = fragments.map((f) => ({
    id: f.id,
    documentId: f.document_id,
    ordinal: f.ordinal,
    page: f.page,
    text: f.text,
  }));
  const scope = pinnedScope({
    documents: documents.map((d) => ({
      id: d.id,
      type: d.type,
      entries: null,
      skippedReasons: [],
    })),
    comments: facts,
    fragments: fragmentFacts,
  });
  return {
    comments,
    facts,
    fragmentFacts,
    scope,
    words: new Map(ocr.map((o) => [o.comment_id, o.words])),
  };
}

/**
 * The refusals of section 2: a partly indexed project, questions from several models or prompt
 * versions, a glossary other than the seeded pairs. Read with the service role, counts only.
 */
export async function preconditions(service: Db, projectId: string): Promise<Preconditions> {
  // Filtered by the server: the whole list is cut at 1000 rows on a database with many projects.
  const docs = await service
    .rpc("reverse_question_documents", { p_prompt_version: QUESTIONS_PROMPT_VERSION })
    .eq("project_id", projectId);
  if (docs.error) throw new Error(docs.error.message);
  if (docs.data.length >= 1000) throw new Error("1000 documents or more: page this read");
  const missing = docs.data.filter((d) => d.project_id === projectId);
  const toWrite = missing.reduce((s, d) => s + Number(d.to_write), 0);
  const leftOut = missing.reduce((s, d) => s + Number(d.failed), 0);
  const count = async (table: "reverse_question_none") => {
    const r = await service
      .from(table)
      .select("fragment_id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .eq("prompt_version", QUESTIONS_PROMPT_VERSION);
    if (r.error) throw new Error(r.error.message);
    return r.count ?? 0;
  };
  const empty = await count("reverse_question_none");
  const written = await all((from, to) =>
    service
      .from("reverse_question")
      .select("fragment_id")
      .eq("project_id", projectId)
      .eq("prompt_version", QUESTIONS_PROMPT_VERSION)
      .order("fragment_id")
      .range(from, to),
  );
  const writtenFragments = new Set(written.map((w) => w.fragment_id)).size;
  // Every model and prompt version that wrote a question or an empty list for this project.
  const calls = await all((from, to) =>
    service
      .from("reverse_question_call")
      .select("id, model, prompt_version")
      .eq("project_id", projectId)
      .order("seq")
      .range(from, to),
  );
  const ends = await all((from, to) =>
    service
      .from("reverse_question_call_end")
      .select("call_id, outcome")
      .eq("project_id", projectId)
      .eq("outcome", "written")
      .order("seq")
      .range(from, to),
  );
  const wrote = new Set(ends.map((e) => e.call_id));
  const used = calls.filter((c) => wrote.has(c.id));
  const terms = await all((from, to) =>
    service
      .from("search_glossary_term")
      .select("id, language, term, equivalent, created_by")
      .order("seq")
      .range(from, to),
  );
  const retired = new Set(
    (
      await all((from, to) =>
        service.from("search_glossary_retirement").select("term_id").order("seq").range(from, to),
      )
    ).map((r) => r.term_id),
  );
  const active = terms.filter((t) => !retired.has(t.id));
  const seeded =
    active.every((t) => t.created_by === null) &&
    terms.filter((t) => t.created_by === null).every((t) => !retired.has(t.id));
  const lines = active.map((t) => `${t.language}|${t.term}|${t.equivalent}`).sort();
  return {
    coverage: {
      eligible: writtenFragments + empty + toWrite + leftOut,
      written: writtenFragments,
      empty,
      toWrite,
      leftOut,
    },
    questionModels: [...new Set(used.map((c) => c.model))].sort(),
    questionPromptVersions: new Set(used.map((c) => c.prompt_version)).size,
    glossary: { pairs: active.length, seeded, digest: sha(lines.join("\n")) },
  };
}

/** Refuses what section 2 says cannot be measured fairly. */
export function refuse(pre: Preconditions): void {
  if (pre.coverage.toWrite > 0)
    throw new MeasureInputError(
      `cannot compare: ${pre.coverage.toWrite} passages still to write questions for (pnpm search:questions)`,
    );
  if (pre.questionModels.length > 1 || pre.questionPromptVersions > 1)
    throw new MeasureInputError(
      `cannot compare: the questions come from ${pre.questionModels.length} models and ${pre.questionPromptVersions} prompt versions`,
    );
  // A simulated provider adds no word to a passage: its figures would measure nothing (section 2.4).
  if (pre.questionModels.includes(SIMULATED))
    throw new MeasureInputError(
      "cannot compare: the questions were written by the simulated provider",
    );
  if (!pre.glossary.seeded)
    throw new MeasureInputError(
      "cannot compare: the glossary in force is not the seeded pairs (a pair was added or retired)",
    );
}

/** Writes the variants of every in-scope remark once (--arms-variants). Counts only are returned. */
export async function writeVariants(
  db: Db,
  projectId: string,
  resolve: () => Promise<ReformulationModel>,
  options: { maxCalls: number; path?: string },
): Promise<{
  planned: number;
  written: number;
  none: number;
  failed: number;
  model: string | null;
}> {
  const path = options.path ?? variantsPath(projectId);
  if (existsSync(path))
    throw new MeasureInputError("the variants of this project are already written");
  const { comments, scope } = await readProject(db, projectId);
  const texts = [
    ...new Set(comments.filter((c) => scope.inScope.has(c.id)).map((c) => c.original_text)),
  ];
  if (texts.length > options.maxCalls)
    throw new MeasureInputError(
      `planned calls ${texts.length} exceed --max-calls ${options.maxCalls}: nothing was run`,
    );
  const stored: Stored = { prompt_version: REFORMULATION_PROMPT_VERSION, model: "", variants: {} };
  const counts = {
    planned: texts.length,
    written: 0,
    none: 0,
    failed: 0,
    model: null as string | null,
  };
  for (const text of texts) {
    const variants = await variantsOf(resolve, text, { strict: true });
    counts.model ??= variants.model;
    if (variants.model && variants.model !== counts.model)
      throw new MeasureInputError("cannot write variants: the model changed during the run");
    if (variants.outcome === "failed") {
      stored.variants[sha(text)] = null;
      counts.failed++;
    } else {
      stored.variants[sha(text)] = variants.texts;
      if (variants.texts.length === 0) counts.none++;
      else counts.written++;
    }
  }
  stored.model = counts.model ?? "";
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(stored), { flag: "wx" });
  return counts;
}

/** Runs every config on both searches for every in-scope remark, as the project's owner. */
export async function armsCompare(
  db: Db,
  service: Db,
  projectId: string,
  options: {
    variantsFile?: string;
    today?: string;
    /** The refusals of section 2; a test replaces them only to run on a shared glossary. */
    check?: (pre: Preconditions) => void;
  } = {},
): Promise<ArmsFigures> {
  const pre = await preconditions(service, projectId);
  (options.check ?? refuse)(pre);
  const { comments, facts, fragmentFacts, scope, words } = await readProject(db, projectId);
  const stored = readStored(options.variantsFile ?? variantsPath(projectId));
  if (!stored)
    throw new MeasureInputError("cannot compare: no variants written (run --arms-variants first)");
  const inScope = comments.filter((c) => scope.inScope.has(c.id));
  const variantsOfText = (text: string): string[] | null => {
    const key = sha(text);
    if (!(key in stored.variants))
      throw new MeasureInputError(
        "cannot compare: a remark has no variants (run --arms-variants again)",
      );
    return stored.variants[key] ?? null;
  };
  // Every remark must be in the file before anything runs: a missing key is never a live call.
  for (const c of inScope) variantsOfText(c.original_text);
  const replay = (): Promise<ReformulationModel> =>
    Promise.resolve({
      model: stored.model,
      reformulate: async (_prompt: unknown, question: string) => {
        const v = variantsOfText(question);
        if (v === null) throw new Error("the reformulation failed when it was written");
        return { variants: v };
      },
    });

  const byId = new Map(fragmentFacts.map((f) => [f.id, f]));
  const firstOnPinned = (commentId: string, ids: readonly string[]): number | null => {
    const where = scope.inScope.get(commentId);
    if (!where) return null;
    const i = ids.findIndex((id) => {
      const f = byId.get(id);
      return f?.documentId === where.twin && f.page !== null && where.pages.has(f.page);
    });
    return i < 0 ? null : i + 1;
  };
  const today = options.today ?? new Date().toISOString().slice(0, 10);

  const candidates = async (index: number, arms: readonly Arm[]) => {
    const comment = comments[index];
    if (!comment) return [];
    const { extra } = searchQuery(
      comment.original_text,
      facts[index]?.quote || null,
      words.get(comment.id) ?? null,
    );
    const variants = arms.includes("reformulation")
      ? (variantsOfText(comment.original_text) ?? [])
      : undefined;
    const result = await searchCandidates(db, projectId, comment.original_text, extra, {
      mode: "full_text",
      arms: arms as SearchArm[],
      ...(variants && variants.length > 0 ? { variants } : {}),
    });
    return result.candidates.map((c) => c.id);
  };
  const assistant = async (text: string, arms: readonly Arm[]) => {
    const g = await gatherQuestion(db, {
      projectId,
      question: text,
      asOf: today,
      filters: {},
      arms: arms as SearchArm[],
    });
    const { rows } = await questionPassages(g, text, replay);
    return { ids: rows.map((r) => r.fragment_id), sources: g.searched.pieces };
  };

  // found[config][search] per remark id: the first rank on the pinned page, or null.
  const found = new Map<string, Map<Search, Map<string, number | null>>>();
  const noneIdentical = { candidates: 0, assistant: 0, of: inScope.length };
  const assistantScope = new Set<string>();
  let excludedTwinNotASource = 0;
  let excludedVerdict = 0;
  for (const arms of CONFIGS) {
    const name = configName(arms);
    const lines = new Map<Search, Map<string, number | null>>([
      ["candidates", new Map()],
      ["assistant", new Map()],
    ]);
    found.set(name, lines);
    for (const [index, comment] of comments.entries()) {
      if (!scope.inScope.has(comment.id)) continue;
      const ids = await candidates(index, arms);
      lines.get("candidates")?.set(comment.id, firstOnPinned(comment.id, ids));
      if (arms.length === 0 && (await candidates(index, arms)).join() === ids.join())
        noneIdentical.candidates++;
      // The assistant's search, the remark alone as the question (section 3.5).
      if (asksVerdict(comment.original_text)) {
        if (arms.length === 0) excludedVerdict++;
        continue;
      }
      const asked = await assistant(comment.original_text, arms);
      const twin = scope.inScope.get(comment.id)?.twin;
      if (arms.length === 0) {
        if (twin && asked.sources.includes(twin)) assistantScope.add(comment.id);
        else excludedTwinNotASource++;
        // Counted over the assistant's scope only, the denominator printed beside it.
        if (
          assistantScope.has(comment.id) &&
          (await assistant(comment.original_text, arms)).ids.join() === asked.ids.join()
        )
          noneIdentical.assistant++;
      }
      if (assistantScope.has(comment.id))
        lines.get("assistant")?.set(comment.id, firstOnPinned(comment.id, asked.ids));
    }
  }

  const documentOf = new Map(comments.map((c) => [c.id, c.document_id]));
  const pairsOf = (name: string, search: Search): ArmPair[] => {
    const base = found.get("none")?.get(search) ?? new Map();
    const other = found.get(name)?.get(search) ?? new Map();
    return [...base.keys()].map((id) => ({
      documentId: documentOf.get(id) ?? "",
      longQuote: false,
      fullTextRank: base.get(id) ?? null,
      hybridRank: other.get(id) ?? null,
      fullText: (base.get(id) ?? null) !== null,
      hybrid: (other.get(id) ?? null) !== null,
    }));
  };
  const line = (name: string, search: Search): LineFigures => {
    const pairs = pairsOf(name, search);
    const all4 = cells(pairs);
    const both = pairs.filter((p) => p.fullTextRank !== null && p.hybridRank !== null);
    return {
      config: name,
      search,
      found: { k: pairs.filter((p) => p.hybrid).length, n: pairs.length },
      cells: all4,
      withoutTop: withoutTopDocument(pairs),
      p: pairs.length === 0 || name === "none" ? null : mcnemarOneSided(all4.b, all4.c),
      firstRank: {
        better: both.filter((p) => (p.hybridRank ?? 0) < (p.fullTextRank ?? 0)).length,
        equal: both.filter((p) => p.hybridRank === p.fullTextRank).length,
        worse: both.filter((p) => (p.hybridRank ?? 0) > (p.fullTextRank ?? 0)).length,
      },
    };
  };
  const lines: LineFigures[] = [];
  for (const arms of CONFIGS)
    for (const search of ["candidates", "assistant"] as const)
      lines.push(line(configName(arms), search));
  const get = (name: string, search: Search) =>
    lines.find((l) => l.config === name && l.search === search) as LineFigures;

  // Section 4: glossary and reverse questions on the candidates, the reformulation on the assistant.
  const testOf: Record<Arm, Search> = {
    glossary: "candidates",
    reverse_questions: "candidates",
    reformulation: "assistant",
  };
  const tests = ARMS.map((arm) => {
    const l = get(arm, testOf[arm]);
    return { name: arm, p: l.found.n === 0 ? null : l.p };
  });
  const corrected = holm(tests);
  const confirmatory = ARMS.map((arm) => {
    const l = get(arm, testOf[arm]);
    const h = corrected.get(arm) ?? { passes: false, threshold: FAMILY_ALPHA / ARMS.length };
    const withoutTopHolds = l.withoutTop.c > l.withoutTop.b;
    return {
      arm,
      search: testOf[arm],
      p: tests.find((t) => t.name === arm)?.p ?? null,
      threshold: h.threshold,
      passes: h.passes && l.cells.b + l.cells.c > 0 && withoutTopHolds,
      withoutTopHolds,
    };
  });
  const guards = (["glossary", "reverse_questions"] as const).map((arm) => {
    const l = get(arm, "assistant");
    return { arm, b: l.cells.b, c: l.cells.c, blocks: l.cells.b > l.cells.c };
  });
  const rc = get("reformulation", "candidates");
  const reformulationCandidates = {
    p: rc.found.n === 0 ? null : rc.p,
    passes:
      rc.p !== null && rc.found.n > 0 && rc.p <= FAMILY_ALPHA && rc.withoutTop.c > rc.withoutTop.b,
  };
  // Section 6: with several arms passing, `chosen` is them together, judged on each arm's search.
  const passing = confirmatory
    .filter((c) => c.passes && !guards.find((g) => g.arm === c.arm)?.blocks)
    .map((c) => c.arm);
  let holds: boolean | null = null;
  if (passing.length > 1) {
    const name = configName(ARMS.filter((a) => passing.includes(a)));
    holds = passing.every((arm) => {
      const chosen = get(name, testOf[arm]);
      const best = Math.max(...passing.map((a) => get(a, testOf[arm]).found.k));
      return chosen.found.k >= best && chosen.cells.c > chosen.cells.b;
    });
  }

  const variantValues = inScope.map((c) => stored.variants[sha(c.original_text)]);
  return {
    inScope: inScope.length,
    excludedNoPage: scope.excludedNoPage,
    excludedUnpairedDocument: scope.excludedUnpairedDocument,
    assistant: { inScope: assistantScope.size, excludedTwinNotASource, excludedVerdict },
    pre,
    variants: {
      remarks: inScope.length,
      written: variantValues.filter((v) => Array.isArray(v) && v.length > 0).length,
      none: variantValues.filter((v) => Array.isArray(v) && v.length === 0).length,
      failed: variantValues.filter((v) => v === null).length,
      model: stored.model || null,
    },
    noneIdentical,
    lines,
    confirmatory,
    guards,
    reformulationCandidates,
    chosen: { arms: passing, holds },
  };
}

const pct = (x: number) => (100 * x).toFixed(1);
function ratio(k: number, n: number): string {
  if (n === 0) return "0/0";
  const [lo, hi] = wilson(k, n);
  return `${k}/${n} ${pct(k / n)} % [${pct(lo)}-${pct(hi)}]`;
}
const cellsOf = (c: Cells) => `both ${c.a}, none_only ${c.b}, config_only ${c.c}, neither ${c.d}`;
const pOf = (p: number | null) => (p === null ? "undefined" : p.toFixed(4));

/** The report of --arms-compare: counts and ratios only. */
export function formatArms(f: ArmsFigures): string[] {
  const c = f.pre.coverage;
  const out = [
    `arms_compare: in scope ${f.inScope}, excluded_no_page ${f.excludedNoPage}, excluded_unpaired_document ${f.excludedUnpairedDocument}`,
    `assistant_scope: ${f.assistant.inScope}, excluded_twin_not_a_source ${f.assistant.excludedTwinNotASource}, excluded_verdict ${f.assistant.excludedVerdict}`,
    `question_coverage: eligible ${c.eligible}, written ${c.written}, empty ${c.empty}, left_out ${c.leftOut}`,
    `question_calls_by_model: ${f.pre.questionModels.length === 0 ? "none" : f.pre.questionModels.join(", ")} (prompt ${QUESTIONS_PROMPT_VERSION})`,
    `variants: remarks ${f.variants.remarks}, written ${f.variants.written}, none ${f.variants.none}, failed ${f.variants.failed}, model ${f.variants.model ?? "none"} (prompt ${REFORMULATION_PROMPT_VERSION})`,
    `glossary_pairs_in_force: ${f.pre.glossary.pairs}, seeded only, digest ${f.pre.glossary.digest.slice(0, 16)}`,
    `none_run_twice_identical: candidates ${f.noneIdentical.candidates}/${f.noneIdentical.of}, assistant ${f.noneIdentical.assistant}/${f.assistant.inScope}`,
  ];
  for (const l of f.lines) {
    out.push(
      `${l.search} ${l.config}: found ${ratio(l.found.k, l.found.n)}${l.config === "none" ? "" : ` | ${cellsOf(l.cells)} | exact one-sided p ${pOf(l.p)} | without_top_document none_only ${l.withoutTop.b}, config_only ${l.withoutTop.c} | first pinned rank better ${l.firstRank.better}, equal ${l.firstRank.equal}, worse ${l.firstRank.worse}`}`,
    );
  }
  for (const t of f.confirmatory)
    out.push(
      `confirmatory ${t.arm} (${t.search}): p ${pOf(t.p)}, Holm threshold ${t.threshold.toFixed(4)}, without_top_document ${t.withoutTopHolds ? "holds" : "does not hold"}: ${t.passes ? "passes" : "does not pass"}`,
    );
  for (const g of f.guards)
    out.push(
      `guard ${g.arm} (assistant): none_only ${g.b}, config_only ${g.c}: ${g.blocks ? "blocks" : "does not block"}`,
    );
  out.push(
    `reformulation on candidates (wiring only, 0.025 alone): p ${pOf(f.reformulationCandidates.p)}: ${f.reformulationCandidates.passes ? "passes" : "does not pass"}`,
    f.chosen.arms.length > 1
      ? `chosen ${f.chosen.arms.join("+")}: ${f.chosen.holds ? "holds" : "does not hold; only the arm with the largest config_only minus none_only"}`
      : `chosen: ${f.chosen.arms.length === 1 ? (f.chosen.arms[0] ?? "") : "no arm"} (fewer than two arms pass)`,
    "defaults are decided by section 6 of evals/RETRIEVAL.md with the benches of sections 3.1 to 3.4",
    "calls: none made (search only, variants replayed)",
  );
  return out;
}
