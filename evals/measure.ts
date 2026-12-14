// Measurement of the assessment on a real project. See "Measurement on a real project" in
// evals/README.md. Usage:
//   pnpm measure <project id> [--rows current|legacy|<run id>]
//   pnpm measure <project id> --repeat N [--sample K --seed S] [--max-calls M]
//   pnpm measure <project id> --ocr-gate   (step 15 gate: local rendering and OCR, no model call)
//   pnpm measure <project id> --contract-counts   (R34: baseline pieces and citations, no model call)
//   pnpm measure <project id> --baseline-review   (R85: baseline review runs and triage, no model call)
//   pnpm measure <project id> --tender-file   (R93: tender file readings, triage and calls, no model call)
//   pnpm measure <project id> --intake-agreement   (R131: kinds proposed at intake against confirmed)
// Only counts, ratios and durations are printed: never a file name, a comment, a passage, an e-mail.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  assessComment,
  assessmentRuns,
  commentCandidates,
} from "../src/lib/assessment/assess.server.ts";
import { type AssessmentModel, NoProviderError, type ReformulationModel } from "../src/lib/llm.ts";
import { resolveModel } from "../src/lib/model-settings/settings.server.ts";
import type { IndexDeps } from "../src/lib/search/index.server.ts";
import { type Db, serviceClient } from "../tests/db/helpers.ts";
import type { AxisAgreement } from "./lib/agreement.ts";
import { armsCompare as armsCompareRun, formatArms, writeVariants } from "./lib/arms-compare.ts";
import { baselineCounts, formatBaseline } from "./lib/baseline-counts.ts";
import { contractCounts, formatContract } from "./lib/contract-counts.ts";
import { formatAgreement, intakeAgreement } from "./lib/intake-agreement.ts";
import {
  collect,
  type Figures,
  type FrameItem,
  figures,
  loadFrame,
  type Prices,
  type Ratio,
  type RunRatio,
  sampleFrame,
} from "./lib/measure.ts";
import { formatGate, ocrGate } from "./lib/ocr-gate.ts";
import { assertLocalStack, MeasureInputError, ownerSession } from "./lib/owner-session.ts";
import type { Rate } from "./lib/score.ts";
import { type Cells, type CompareFigures, searchCompare } from "./lib/search-compare.ts";
import { formatTender, tenderCounts } from "./lib/tender-counts.ts";
import { wilson } from "./lib/wilson.ts";

const IN_FLIGHT = 4;
const MAX_REPEAT = 5;

/** Thrown before the call that would exceed --max-calls. */
class CallCapError extends MeasureInputError {}

export interface Io {
  out(line: string): void;
  err(line: string): void;
}
export interface Deps {
  io?: Io;
  /** The database client of the project's owner; by default a session minted on the local stack. */
  session?: (projectId: string) => Promise<Db>;
  /** The model of a run; by default the configured one. */
  model?: () => AssessmentModel;
  env?: NodeJS.ProcessEnv;
  /** Qdrant and the embedding model of --search-compare; by default the local ones. */
  index?: IndexDeps;
  /** The reformulation model of --arms-variants; by default the configured one. */
  reformulation?: () => Promise<ReformulationModel>;
}

// ---------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------

const pct = (x: number) => (100 * x).toFixed(1);
const DASH = String.fromCodePoint(0x2013);

function ratio(r: Ratio, ci = true): string {
  if (r.n === 0) return "0/0";
  const [lo, hi] = wilson(r.k, r.n);
  return `${r.k}/${r.n} ${pct(r.k / r.n)} %${ci ? ` [${pct(lo)}${DASH}${pct(hi)}]` : ""}`;
}
const perRun = (r: RunRatio) => `${ratio(r)} | per run: ${r.perRun.join(" ")}`;
const seconds = (ms: number) => (ms / 1000).toFixed(3);
const counts = (o: Record<string, number[]>) =>
  Object.entries(o)
    .map(([key, runs]) => `${key} ${runs[0] ?? 0}`)
    .join(", ");
const perRunCounts = (o: Record<string, number[]>) =>
  Object.entries(o)
    .map(([key, runs]) => `${key} ${runs.join(" ")}`)
    .join("; ");

export function formatReport(
  f: Figures,
  callsLine: string,
  seed: string = "not recorded",
): string[] {
  const h = f.header;
  const lines = [
    `project: ${h.projectId}`,
    `rows: ${h.rows}`,
    `model: ${h.models.join(", ") || "none"}`,
    `prompt_version: ${h.promptVersions.join(", ") || "none"}`,
    `adapter: ${h.simulated ? "simulated: NOT EVIDENCE" : "provider"}`,
    `sample: ${h.sample.k} of ${h.sample.of}`,
    `seed: ${seed}`,
    `humans_excluded: ${h.humansExcluded}`,
    callsLine,
    `reconciliation: entries ${f.reconciliation.entries}, comments ${f.reconciliation.comments}, skipped ${f.reconciliation.skipped}, gap ${f.reconciliation.gap}`,
    `skipped_by_reason: ${Object.entries(f.skippedByReason)
      .map(([key, n]) => `${key} ${n}`)
      .join(", ")}`,
    `pinned_page: annotated documents paired ${f.pinned.paired.k}/${f.pinned.paired.n}, in scope ${f.pinned.inScope}, excluded_no_page ${f.pinned.excludedNoPage}, excluded_unpaired_document ${f.pinned.excludedUnpairedDocument}`,
  ];
  const undefinedProxy = `undefined (${f.pinned.paired.k} of ${f.pinned.paired.n} annotated documents paired, ${f.pinned.excludedNoPage + f.pinned.excludedUnpairedDocument} comments excluded)`;
  lines.push(
    `candidates_containing_pinned_page: ${
      f.candidates
        ? `census ${ratio(f.candidates.census, false)}${f.candidates.sample ? ` | sample ${ratio(f.candidates.sample)}` : ""}`
        : undefinedProxy
    }`,
    `determined_at_least_one_axis: ${perRun(f.determinedAtLeastOneAxis)}`,
    `determined_both_axes: ${perRun(f.determinedBothAxes)}`,
  );
  const c = f.citationOnPinnedPage;
  lines.push(
    `citation_on_pinned_page: ${
      c
        ? `comments with one ${perRun(c.commentsWithCitation)}; among citing ${perRun(c.amongCiting)}; citations ${ratio(c.citations, false)}; citing only another document ${c.citingOnlyOtherDocument}`
        : undefinedProxy
    }`,
    `outcome: ${counts(f.outcome)} | per run: ${perRunCounts(f.outcome)}`,
    `guard_reasons: ${counts(f.guardReasons)} | per run: ${perRunCounts(f.guardReasons)}`,
  );
  lines.push(
    `time_per_call_s: ${
      f.time
        ? `median ${seconds(f.time.medianMs)}, p90 ${seconds(f.time.p90Ms)}, n ${f.time.n}, not recorded ${f.time.notRecorded}`
        : "not recorded"
    }`,
    `tokens_per_call: input ${f.tokens.meanInput?.toFixed(1) ?? "n/a"}, output ${f.tokens.meanOutput?.toFixed(1) ?? "n/a"}, n ${f.tokens.n}, calls without usage ${f.tokens.callsWithoutUsage}`,
    `cost_per_comment: ${
      f.cost === "noPrice"
        ? "not reported: no price configured"
        : f.cost === "noUsage"
          ? "not reported: no token usage"
          : `${f.cost.perComment.toFixed(6)} (per call ${f.cost.perCall.toFixed(6)})`
    }`,
  );
  const a = f.agreement;
  const rate = (r: Rate) => ratio({ k: r.numerator, n: r.denominator });
  const axes = (r: AxisAgreement) =>
    `technical_merit ${rate(r.technicalMerit)}, contract_status ${rate(r.contractStatus)}, both ${rate(r.both)}`;
  lines.push(
    a
      ? `agreement: runs ${a.runs}, incomplete ${a.incomplete} | all: ${axes(a.full.all)} | determined: ${axes(a.full.determined)} | runs 1-2 only, all: ${axes(a.firstTwo.all)} | runs 1-2 only, determined: ${axes(a.firstTwo.determined)}`
      : "agreement: not applicable (fewer than 2 rows per comment)",
    a
      ? `stable_and_determined: technical_merit ${ratio({ k: a.stable.technicalMerit, n: a.stable.n })}, contract_status ${ratio({ k: a.stable.contractStatus, n: a.stable.n })}, at least one axis ${ratio({ k: a.stable.either, n: a.stable.n })}, both axes ${ratio({ k: a.stable.both, n: a.stable.n })}`
      : "stable_and_determined: not applicable (fewer than 2 rows per comment)",
  );
  const l = f.legacyOnSample;
  lines.push(
    l
      ? `legacy_on_sample: determined_at_least_one_axis ${l.determinedAtLeastOneAxis}/${l.k}, determined_both_axes ${l.determinedBothAxes}/${l.k}, citing ${l.citing}/${l.k}, citation_on_pinned_page ${l.citationOnPinnedPage.k}/${l.citationOnPinnedPage.n}, same axes as run 1: ${l.sameAxesAsRun1}/${l.k}`
      : "legacy_on_sample: none",
  );
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Arguments and errors
// ---------------------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function integer(
  name: string,
  value: string | undefined,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
) {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!/^-?\d+$/.test(value) || n < min || n > max)
    throw new MeasureInputError(`--${name} is not an integer in the accepted range`);
  return n;
}

function parse(argv: string[]) {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        rows: { type: "string" },
        repeat: { type: "string" },
        sample: { type: "string" },
        seed: { type: "string" },
        "max-calls": { type: "string" },
        "ocr-gate": { type: "boolean" },
        "search-compare": { type: "boolean" },
        "arms-compare": { type: "boolean" },
        "arms-variants": { type: "boolean" },
        "contract-counts": { type: "boolean" },
        "baseline-review": { type: "boolean" },
        "tender-file": { type: "boolean" },
        "intake-agreement": { type: "boolean" },
      },
    });
  } catch (error) {
    throw new MeasureInputError(`usage: ${(error as { code?: string }).code ?? "bad arguments"}`);
  }
  const { values, positionals } = parsed as {
    values: Record<string, string | boolean | undefined>;
    positionals: string[];
  };
  const projectId = positionals[0] ?? "";
  if (positionals.length !== 1 || !UUID.test(projectId))
    throw new MeasureInputError("usage: pnpm measure <project id> [options]");
  const text = (key: string) =>
    typeof values[key] === "string" ? (values[key] as string) : undefined;
  const repeat = integer("repeat", text("repeat"), 1, MAX_REPEAT);
  const sample = integer("sample", text("sample"), 1);
  const seed = integer("seed", text("seed"), Number.MIN_SAFE_INTEGER);
  const maxCalls = integer("max-calls", text("max-calls"), 0);
  const ocrGate = values["ocr-gate"] === true;
  const searchCompare = values["search-compare"] === true;
  const contract = values["contract-counts"] === true;
  const baseline = values["baseline-review"] === true;
  const tender = values["tender-file"] === true;
  const agreement = values["intake-agreement"] === true;
  const armsCompare = values["arms-compare"] === true;
  const armsVariants = values["arms-variants"] === true;
  if (
    [
      ocrGate,
      searchCompare,
      contract,
      baseline,
      tender,
      agreement,
      armsCompare,
      armsVariants,
    ].filter(Boolean).length > 1
  )
    throw new MeasureInputError(
      "--ocr-gate, --search-compare, --contract-counts, --baseline-review, --tender-file, --intake-agreement, --arms-compare and --arms-variants are separate reports",
    );
  for (const [flag, on] of [
    ["--ocr-gate", ocrGate],
    ["--search-compare", searchCompare],
    ["--contract-counts", contract],
    ["--baseline-review", baseline],
    ["--tender-file", tender],
    ["--intake-agreement", agreement],
    ["--arms-compare", armsCompare],
    ["--arms-variants", armsVariants],
  ] as const)
    if (on && (repeat !== undefined || values.rows !== undefined))
      throw new MeasureInputError(`${flag} is a report of its own: no --rows, no --repeat`);
  // R118: the variants are the one report of its own that calls a model, so its cap is mandatory.
  if (armsVariants) {
    if (maxCalls === undefined) throw new MeasureInputError("--arms-variants needs --max-calls");
    if (sample !== undefined || seed !== undefined)
      throw new MeasureInputError("--arms-variants takes no --sample or --seed");
  } else if (repeat === undefined) {
    if (sample !== undefined || seed !== undefined || maxCalls !== undefined)
      throw new MeasureInputError("--sample, --seed and --max-calls need --repeat");
  } else if (values.rows !== undefined)
    throw new MeasureInputError("--rows cannot be used with --repeat");
  if (sample !== undefined && seed === undefined)
    throw new MeasureInputError("--sample needs --seed");
  return {
    projectId,
    rows: text("rows") ?? "current",
    repeat,
    sample,
    seed,
    maxCalls,
    ocrGate,
    searchCompare,
    contract,
    baseline,
    tender,
    agreement,
    armsCompare,
    armsVariants,
  };
}

const cellsLine = (c: Cells) =>
  `both ${c.a}, full_text_only ${c.b}, hybrid_only ${c.c}, neither ${c.d}`;

/** The report of --search-compare: counts and ratios only. */
export function formatCompare(f: CompareFigures): string[] {
  const hits = (k: number) => ratio({ k, n: f.inScope });
  const undefinedReason = `undefined (${f.paired.k} of ${f.paired.n} annotated documents paired, ${f.excludedNoPage + f.excludedUnpairedDocument} comments excluded)`;
  const o = f.overlap;
  return [
    `search_compare: in scope ${f.inScope}, excluded_no_page ${f.excludedNoPage}, excluded_unpaired_document ${f.excludedUnpairedDocument}`,
    `config: ${f.config}`,
    `index: points ${f.points}, fragments ${f.fragments}`,
    f.inScope === 0
      ? `candidates_containing_pinned_page: ${undefinedReason}`
      : `candidates_containing_pinned_page: full_text ${hits(f.cells.a + f.cells.b)} | hybrid ${hits(f.cells.a + f.cells.c)}`,
    `paired: ${cellsLine(f.cells)} | exact one-sided p ${f.p === null ? "undefined" : f.p.toFixed(4)}`,
    `without_top_document: full_text_only ${f.withoutTop.b}, hybrid_only ${f.withoutTop.c}`,
    `quote_at_least_20_chars: ${cellsLine(f.long)}`,
    `quote_shorter: ${cellsLine(f.short)}`,
    `first_pinned_rank_among_both: hybrid better ${f.firstRank.better}, equal ${f.firstRank.equal}, worse ${f.firstRank.worse}`,
    `decision: ${f.decision === "undefined" ? `undefined (no in-scope comment)` : f.decision === "passes" ? "hybrid passes" : "hybrid does not pass"}`,
    `overlap (not evidence of quality): identical ${o.identical}/${o.comments}, mean shared ${o.meanShared.toFixed(2)} of 8, with candidate full_text ${o.withCandidateFullText}/${o.comments}, hybrid ${o.withCandidateHybrid}/${o.comments}`,
    `drawing_context_stored: ${f.drawingContext.stored}/${f.drawingContext.eligible}`,
    `vector_repeat_identical: ${f.repeatIdentical}/${o.comments}`,
    `truncated_by_model: ${f.truncated ? `queries ${f.truncated.queries}/${o.comments}, passages ${f.truncated.passages}/${f.fragments}` : "not counted"}`,
    "calls: none made (search only)",
  ];
}

/** A message that can only hold what the tool wrote itself: never a database or model message. */
function explain(error: unknown): string {
  if (error instanceof MeasureInputError) return error.message;
  const code = (error as { code?: unknown } | null)?.code;
  const name = error instanceof Error ? error.constructor.name : typeof error;
  return `unexpected error: ${name}${typeof code === "string" || typeof code === "number" ? ` (code ${code})` : ""}`;
}

function prices(env: NodeJS.ProcessEnv): Prices {
  const price = (value: string | undefined) => {
    const n = value === undefined || value.trim() === "" ? Number.NaN : Number(value);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  return {
    input: price(env.LLM_PRICE_INPUT_PER_MTOK),
    output: price(env.LLM_PRICE_OUTPUT_PER_MTOK),
  };
}

// ---------------------------------------------------------------------------------------------
// Run mode
// ---------------------------------------------------------------------------------------------

/** Counts the invocations of the model and refuses the one that would exceed the cap. */
function counting(model: AssessmentModel, cap: number) {
  const state = { made: 0 };
  const counted: AssessmentModel = {
    model: model.model,
    assess: (...args) => {
      if (state.made >= cap) throw new CallCapError("call cap reached");
      state.made++;
      return model.assess(...args);
    },
  };
  return { state, model: counted };
}

/** Runs `task` on every item, at most `size` at a time; stops dispatching at the first failure. */
async function pool<T>(items: T[], size: number, task: (item: T) => Promise<unknown>) {
  let next = 0;
  let failure: { error: unknown } | null = null;
  const worker = async () => {
    while (!failure) {
      const item = items[next++];
      if (item === undefined) return;
      try {
        await task(item);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  if (failure) throw (failure as { error: unknown }).error;
}

async function runMode(
  db: Db,
  args: ReturnType<typeof parse>,
  deps: Deps,
  io: Io,
  env: NodeJS.ProcessEnv,
): Promise<number> {
  const { projectId, repeat = 1, sample, seed, maxCalls } = args;
  const { frame, humans } = await loadFrame(db, projectId);
  const sampled: FrameItem[] = sample === undefined ? frame : sampleFrame(frame, sample, seed ?? 0);
  // The plan: one call per pass for each sampled comment with something to read.
  let withCandidate = 0;
  // The same search as the assessment's, drawing words around a callout included: a remark whose
  // own words find nothing may still be sent through the drawing it points at.
  for (const item of sampled)
    if ((await commentCandidates(db, item.id)).length > 0) withCandidate++;
  // Each assessment makes one call per run of the model (ASSESSMENT_RUNS, step 16).
  const planned = repeat * withCandidate * assessmentRuns();
  io.out(
    `plan: frame ${frame.length}, humans excluded ${humans}, sample ${sampled.length}, seed ${seed ?? "none"}, passes ${repeat}, comments with a candidate ${withCandidate}`,
  );
  const calls = (made: number) => `calls: planned ${planned}, made ${made}`;
  if (maxCalls === undefined) {
    io.out(calls(0));
    io.out("dry run, no call made");
    return 0;
  }
  if (planned > maxCalls) {
    io.out(calls(0));
    io.err(`planned calls ${planned} exceed --max-calls ${maxCalls}: nothing was run`);
    return 2;
  }

  let model: AssessmentModel;
  try {
    model = deps.model ? deps.model() : await resolveModel("default");
  } catch (error) {
    throw error instanceof NoProviderError ? new MeasureInputError(error.message) : error;
  }
  const counter = counting(model, maxCalls);
  const runId = randomUUID();
  let reported = false;
  try {
    for (let pass = 0; pass < repeat; pass++)
      await pool(sampled, IN_FLIGHT, (item) =>
        assessComment(db, counter.model, item.id, { runId }),
      );
    io.out(`run: ${runId}`);
    const data = await collect(db, projectId, runId);
    reported = true;
    for (const line of formatReport(
      figures(data, prices(env)),
      calls(counter.state.made),
      String(seed ?? "none"),
    ))
      io.out(line);
    return 0;
  } finally {
    if (!reported) io.out(calls(counter.state.made));
  }
}

// ---------------------------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------------------------

export async function main(argv: string[], deps: Deps = {}): Promise<number> {
  const io = deps.io ?? { out: (line) => console.log(line), err: (line) => console.error(line) };
  const env = deps.env ?? process.env;
  try {
    const args = parse(argv);
    assertLocalStack();
    const db = await (deps.session ?? ownerSession)(args.projectId);
    if (args.ocrGate) {
      // No model call: the drawings are rendered and read on this machine.
      for (const line of formatGate(await ocrGate(db, args.projectId))) io.out(line);
      return 0;
    }
    if (args.contract) {
      // No model call: counts of what the project already holds.
      for (const line of formatContract(await contractCounts(db, args.projectId))) io.out(line);
      return 0;
    }
    if (args.baseline) {
      // No model call: counts of the reviews already run and of their triage (R85).
      for (const line of formatBaseline(await baselineCounts(db, args.projectId))) io.out(line);
      return 0;
    }
    if (args.tender) {
      // No model call: counts of what the tender file holds and of what people made of it (R93).
      for (const line of formatTender(await tenderCounts(db, args.projectId))) io.out(line);
      return 0;
    }
    if (args.agreement) {
      // No model call: proposals at intake against the kinds people confirmed (R131).
      for (const line of formatAgreement(await intakeAgreement(db, args.projectId))) io.out(line);
      return 0;
    }
    if (args.armsCompare) {
      // No model call: every config's searches, the variants replayed from corpus/.retrieval/.
      const figures = await armsCompareRun(db, serviceClient(), args.projectId);
      for (const line of formatArms(figures)) io.out(line);
      return 0;
    }
    if (args.armsVariants) {
      // One call per in-scope remark, to the reformulation model the deployment configured.
      const maxCalls = args.maxCalls ?? 0;
      const counts = await writeVariants(
        db,
        args.projectId,
        deps.reformulation ?? (() => resolveModel("reformulation")),
        { maxCalls },
      );
      io.out(
        `arms_variants: planned ${counts.planned}, written ${counts.written}, none ${counts.none}, failed ${counts.failed}, model ${counts.model ?? "none"}`,
      );
      io.out(`calls: planned ${counts.planned}, made ${counts.planned}`);
      return 0;
    }
    if (args.searchCompare) {
      // No model call: both searches run on this machine, the vector one on the local index.
      for (const line of formatCompare(await searchCompare(db, args.projectId, deps.index)))
        io.out(line);
      return 0;
    }
    if (args.repeat !== undefined) return await runMode(db, args, deps, io, env);
    const data = await collect(db, args.projectId, args.rows);
    for (const line of formatReport(figures(data, prices(env)), "calls: none made (report only)"))
      io.out(line);
    return 0;
  } catch (error) {
    io.err(`cannot measure: ${explain(error)}`);
    return 2;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  // The prices may live in .env.local, like the provider key (src/lib/llm.ts).
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  process.exit(await main(process.argv.slice(2)));
}
