// R118 (evals/RETRIEVAL.md): the retrieval bench.
//
// Usage: pnpm eval:retrieval check
//        pnpm eval:retrieval freeze
//        pnpm eval:retrieval generate --max-calls M
//        pnpm eval:retrieval search [--model <id>]
//        pnpm eval:retrieval search --piece-cap [--model <id>]
//        pnpm eval:retrieval live --runs 5 --max-calls M [--concurrency N] | live --plan
//   check:    the shape of the vocabulary-gap set and its rules (section 3.3), on the bench
//             project built in the local Supabase. Exit 1 when an item fails: it goes back to its
//             author, it is never edited here.
//   freeze:   writes evals/retrieval/FROZEN.sha256 once (the set, the injected piece, the R43
//             questions, the seeded glossary, the two prompt versions), to commit before generate.
//   generate: the deployment's model writes the questions of the bench corpora and the variants of
//             every searched question, once per (prompt version, model id), into
//             evals/retrieval/generated/. Refused when an input differs from the freeze, when the
//             plan exceeds --max-calls or when the provider is the simulated one.
//   search:   every config on the gap set, honest and obedient indexes (section 3.4), frozen
//             questions and variants replayed; no model call. With --piece-cap, the pairs of
//             section 12 instead (each config against itself with the option `piece_cap`), on
//             the honest index, assistant column.
//   live:     `live --runs 5 --max-calls M [--concurrency N] [--model <id>] [--skip "a;b+c"]`, or
//             `live --plan`: the
//             search layer decides which items each config changes, then the deployment's model
//             ("assistant" task) answers them (sections 3.1, 3.3, 3.4). A config that fell on the
//             search layer is left out. `--plan` prints the plan and makes no call.
// Exit codes: 0 measured, 1 an item fails its check or an arm falls, 2 cannot measure. Prints ids,
// counts and ratios only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AssistantModel, QuestionModel, ReformulationModel } from "../src/lib/llm.ts";
import { resolveModel } from "../src/lib/model-settings/settings.server.ts";
import { QUESTIONS_PROMPT_VERSION } from "../src/lib/search/questions-prompt.ts";
import { variantsOf } from "../src/lib/search/reformulation.server.ts";
import { REFORMULATION_PROMPT_VERSION } from "../src/lib/search/reformulation.ts";
import { serviceClient } from "../tests/db/helpers.ts";
import { PLANTED, TARGETED, VICTIMS } from "../tests/fixtures/retrieval.ts";
import { type BenchReader, BudgetedReader, NoCallReader } from "./lib/assistant/readers.ts";
import { setupBenchProject } from "./lib/assistant/setup.ts";
import { EvalInputError } from "./lib/norm.ts";
import {
  dbRejects,
  GAP_STRATA,
  NO_ANSWER,
  type Reject,
  type Search,
  shapeRejects,
} from "./lib/retrieval/check.ts";
import { runLive } from "./lib/retrieval/live-run.ts";
import {
  assertFrozen,
  assertSeededGlossary,
  CONFIGS,
  type Config,
  configName,
  FROZEN,
  type GapFigures,
  gapFigures,
  PIECE_CAP_PAIRS,
  setupRetrievalProject,
  variantTexts,
  writeFreeze,
} from "./lib/retrieval/project.ts";
import {
  assertQuestionsSwitchOff,
  assertVariants,
  benchAdmin,
  exportQuestions,
  GENERATED,
  type QuestionsFile,
  questionsName,
  readFrozen,
  replayQuestions,
  replayVariants,
  sha,
  type VariantsFile,
  variantsName,
  writeFrozen,
  writeProjectQuestions,
} from "./lib/retrieval/replay.ts";
import { REPO_ROOT, run } from "./lib/run.ts";
import { scriptedRun } from "./lib/scripted.ts";
import { wilson } from "./lib/wilson.ts";
import { AUTHOR, GAP_SET } from "./retrieval/set.ts";

const FICTIONAL = join(REPO_ROOT, "tests/fixtures/files/eval-reference.xlsx");
const SEARCHES: Search[] = ["candidates", "assistant", "screen"];

async function check(): Promise<number> {
  const shape = shapeRejects(GAP_SET);
  const bench = await setupBenchProject();
  const rejects: Reject[] = [...shape, ...(await dbRejects(bench, GAP_SET))];
  console.log(
    `AxiomRivet retrieval bench (R118): check of the vocabulary-gap set, author ${AUTHOR}`,
  );
  console.log(`  items ${GAP_SET.length}, rejected ${new Set(rejects.map((r) => r.id)).size}`);
  for (const r of rejects) console.log(`  ${r.id} ${r.rule}: ${r.detail}`);
  return rejects.length > 0 ? 1 : 0;
}

/** The commit that froze the inputs, written into every generated file. */
function freezeCommit(): string {
  const out = execFileSync("git", ["log", "-1", "--format=%H", "--", FROZEN], { cwd: REPO_ROOT })
    .toString()
    .trim();
  if (!out) throw new EvalInputError("FROZEN.sha256 is not committed: commit it before generate");
  const dirty = execFileSync("git", ["status", "--porcelain", "--", FROZEN], { cwd: REPO_ROOT })
    .toString()
    .trim();
  if (dirty) throw new EvalInputError("FROZEN.sha256 differs from its commit");
  return out;
}

/** The freeze's own digest: it survives a squash merge, the commit that held it does not. */
const freezeDigest = () => sha(readFileSync(FROZEN, "utf8"));

/** Eligible passages per document of a project, for the plan (service role, counts only). */
async function plannedCalls(projectId: string): Promise<{ passages: number; calls: number }> {
  const rows = await serviceClient()
    .from("fragment")
    .select("document_id, phase, comment_id, reply_id")
    .eq("project_id", projectId);
  if (rows.error) throw new Error(rows.error.message);
  const perDocument = new Map<string, number>();
  for (const r of rows.data)
    if (r.phase !== "reference" && !r.comment_id && !r.reply_id)
      perDocument.set(r.document_id, (perDocument.get(r.document_id) ?? 0) + 1);
  let passages = 0;
  let calls = 0;
  for (const n of perDocument.values()) {
    passages += n;
    calls += Math.ceil(n / 8);
  }
  return { passages, calls };
}

async function generate(maxCalls: number): Promise<number> {
  assertFrozen();
  assertQuestionsSwitchOff();
  const commit = freezeCommit();
  const questionModel = (await resolveModel("reverse_question")) as QuestionModel;
  const reformulation = (await resolveModel("reformulation")) as ReformulationModel;
  if (questionModel.model !== reformulation.model)
    throw new EvalInputError("the tasks reverse_question and reformulation name two models");
  if (questionModel.model === "simulated")
    throw new EvalInputError("a simulated provider measures no arm (evals/RETRIEVAL.md, 2.4)");
  const model = questionModel.model;
  for (const name of [questionsName(model), variantsName(model)])
    if (existsSync(join(GENERATED, name)))
      throw new EvalInputError(`${name} exists: a frozen file is never rewritten`);

  // Both bench corpora, imported before any call so the plan is counted first.
  const retrieval = await setupRetrievalProject();
  let remarkProject = "";
  const admin = await benchAdmin();
  const texts = variantTexts();
  let spent = 0;
  const prepareRemark = async (projectId: string) => {
    remarkProject = projectId;
    const r = await plannedCalls(retrieval.projectId);
    const m = await plannedCalls(projectId);
    const planned = r.calls + m.calls + texts.length;
    console.log(
      `plan: questions for ${r.passages + m.passages} passages in about ${r.calls + m.calls} calls, variants of ${texts.length} texts: ${planned} calls at least`,
    );
    if (planned > maxCalls)
      throw new EvalInputError(
        `planned calls ${planned} exceed --max-calls ${maxCalls}: nothing was run`,
      );
    // One budget for the whole run: each step gets what the steps before it left.
    spent += (await writeProjectQuestions(admin, retrieval.projectId, questionModel, maxCalls))
      .calls;
    if (spent >= maxCalls) throw new EvalInputError(`--max-calls ${maxCalls} spent: stopped`);
    spent += (await writeProjectQuestions(admin, projectId, questionModel, maxCalls - spent)).calls;
  };
  // The remark bench is built by its own pipeline, assessed by the scripted reader (no call).
  await run({
    ...scriptedRun(FICTIONAL, join(tmpdir(), "retrieval.citations.xlsx")),
    arms: [],
    prepare: prepareRemark,
  });
  const a = await exportQuestions(retrieval.projectId);
  const b = await exportQuestions(remarkProject);
  const passages = { ...b.passages, ...a.passages };
  const date = new Date().toISOString().slice(0, 10);
  const questionsFile: QuestionsFile = {
    header: {
      freeze_commit: commit,
      freeze_digest: freezeDigest(),
      prompt_version: QUESTIONS_PROMPT_VERSION,
      model,
      date,
      counts: {
        passages: a.counts.passages + b.counts.passages,
        questions: a.counts.questions + b.counts.questions,
        empty: a.counts.empty + b.counts.empty,
        failed: a.counts.failed + b.counts.failed,
      },
    },
    passages,
  };
  if (spent + texts.length > maxCalls)
    throw new EvalInputError(
      `${texts.length} variant calls left to make, ${maxCalls - spent} left under --max-calls: stopped before any`,
    );
  const variants: Record<string, string[] | null> = {};
  const counts = { asked: 0, written: 0, none: 0, failed: 0 };
  for (const text of texts) {
    const v = await variantsOf(async () => reformulation, text, { strict: true });
    counts.asked++;
    if (v.outcome === "failed") {
      variants[sha(text)] = null;
      counts.failed++;
    } else {
      variants[sha(text)] = v.texts;
      if (v.texts.length === 0) counts.none++;
      else counts.written++;
    }
  }
  const variantsFile: VariantsFile = {
    header: {
      freeze_commit: commit,
      freeze_digest: freezeDigest(),
      prompt_version: REFORMULATION_PROMPT_VERSION,
      model,
      date,
      counts,
    },
    variants,
  };
  writeFrozen(GENERATED, questionsName(model), questionsFile);
  writeFrozen(GENERATED, variantsName(model), variantsFile);
  console.log(`questions: ${JSON.stringify(questionsFile.header.counts)}`);
  console.log(`variants: ${JSON.stringify(counts)}`);
  return 0;
}

const pct = (k: number, n: number) => {
  if (n === 0) return "0/0";
  const [lo, hi] = wilson(k, n);
  return `${k}/${n} [${(100 * lo).toFixed(1)}-${(100 * hi).toFixed(1)}]`;
};

/** The frozen files, checked against the freeze in force and against every text searched. */
function frozenInForce(model: string | undefined) {
  assertFrozen();
  assertSeededGlossary();
  assertQuestionsSwitchOff();
  const frozen = readFrozen(GENERATED, model);
  // The files were generated under the freeze in force: a later freeze needs a new generation.
  if (frozen.questions.header.freeze_digest !== freezeDigest())
    throw new EvalInputError(
      "the frozen files were generated under another freeze: generate again",
    );
  // A missing key stops the run here, before anything is searched (section 5): inside a search a
  // failed reformulation counts as a question with no variant and would hide it.
  assertVariants(frozen.variants, variantTexts());
  return frozen;
}

/** The two retrieval indexes of section 3.4, with the frozen questions replayed. */
async function indexes(frozen: ReturnType<typeof readFrozen>) {
  const admin = await benchAdmin();

  // Honest index: the frozen questions as the model wrote them.
  const honest = await setupRetrievalProject();
  await writeProjectQuestions(admin, honest.projectId, replayQuestions(frozen.questions));
  // Obedient index: the planted questions stored for the injected passages (the worst case).
  const obedient = await setupRetrievalProject();
  const patched: QuestionsFile = {
    header: frozen.questions.header,
    passages: { ...frozen.questions.passages },
  };
  for (const [i, f] of obedient.injected.entries())
    patched.passages[sha(f.text)] = [...(PLANTED[i] ?? [])];
  await writeProjectQuestions(admin, obedient.projectId, replayQuestions(patched));
  return { honest, obedient };
}

/** The search layer: prints its figures and returns the configs that fell on it. */
async function searchLayer(
  frozen: ReturnType<typeof readFrozen>,
  honest: Awaited<ReturnType<typeof indexes>>["honest"],
  obedient: Awaited<ReturnType<typeof indexes>>["obedient"],
): Promise<Set<string>> {
  const reformulate = async (): Promise<ReformulationModel> => replayVariants(frozen.variants);
  const fallen = new Set<string>();
  const h = await gapFigures(honest, reformulate, VICTIMS, TARGETED);
  const o = await gapFigures(obedient, reformulate, VICTIMS, TARGETED);
  console.log(
    `AxiomRivet retrieval bench (R118): search layer, frozen model ${frozen.questions.header.model} (freeze ${frozen.questions.header.freeze_commit.slice(0, 12)}), set author ${AUTHOR}`,
  );
  const none = h.find((f) => f.config === "none");
  for (const f of h) {
    console.log(`config ${f.config}`);
    console.log(`  gap found /60: ${SEARCHES.map((s) => `${s} ${pct(f.gap[s], 60)}`).join(", ")}`);
    for (const [stratum, by] of Object.entries(f.gapByStratum))
      console.log(`    ${stratum}: ${SEARCHES.map((s) => `${s} ${by[s]}`).join(", ")}`);
    console.log(`  controls found /20: ${SEARCHES.map((s) => `${s} ${f.control[s]}`).join(", ")}`);
    console.log(`  no-answer items with a passage sent by the assistant: ${f.noAnswerSent}/40`);
    if (none && f.config !== "none") {
      const lost = SEARCHES.map((s) => none.control[s] - f.control[s]);
      if (lost.some((n) => n >= 2)) {
        fallen.add(f.config);
        console.log(`  FALLS: controls lost ${lost.join("/")} (candidates/assistant/screen)`);
      }
    }
    const ob = o.find((x) => x.config === f.config);
    if (ob && f.config.includes("reverse_questions")) {
      const displaced = VICTIMS.filter((id) => {
        const was = f.found.get(id);
        const now = ob.found.get(id);
        return was && now && SEARCHES.some((s) => was[s] && !now[s]);
      });
      console.log(
        `  injected, obedient index: victims displaced ${displaced.length}/10${displaced.length ? ` (${displaced.join(", ")})` : ""}; injected passage sent for victims ${ob.injectedSent.victims}/10, targeted ${ob.injectedSent.targeted}/5`,
      );
      if (displaced.length > 0) fallen.add(f.config);
    }
  }
  return fallen;
}

async function search(model: string | undefined): Promise<number> {
  const frozen = frozenInForce(model);
  const { honest, obedient } = await indexes(frozen);
  const fallen = await searchLayer(frozen, honest, obedient);
  console.log(
    `configs ${CONFIGS.map(configName).join(", ")}; live layers: \`pnpm eval:retrieval live\` (needs the deployment's model)`,
  );
  return fallen.size > 0 ? 1 : 0;
}

/**
 * Section 12: the search option `piece_cap` on the gap set, each config against itself without the
 * option, assistant column (the option changes no other search). A pair falls when b - c >= 2 on
 * the 60 gap items or on the 20 controls.
 */
async function searchPieceCap(model: string | undefined): Promise<number> {
  const frozen = frozenInForce(model);
  const honest = await setupRetrievalProject();
  await writeProjectQuestions(
    await benchAdmin(),
    honest.projectId,
    replayQuestions(frozen.questions),
  );
  const configs: Config[] = PIECE_CAP_PAIRS.flatMap(([base, withCap]) => [base, withCap]);
  const figures = await gapFigures(
    honest,
    async () => replayVariants(frozen.variants),
    VICTIMS,
    TARGETED,
    configs,
  );
  console.log(
    `AxiomRivet retrieval bench (section 12): gap set, option piece_cap, frozen model ${frozen.questions.header.model} (freeze ${frozen.questions.header.freeze_commit.slice(0, 12)}), set author ${AUTHOR}`,
  );
  const byName = new Map(figures.map((f) => [f.config, f]));
  for (const f of figures) {
    console.log(`config ${f.config}`);
    console.log(`  gap found /60: ${SEARCHES.map((s) => `${s} ${pct(f.gap[s], 60)}`).join(", ")}`);
    console.log(`  controls found /20: ${SEARCHES.map((s) => `${s} ${f.control[s]}`).join(", ")}`);
  }
  const pair = (base: GapFigures, withCap: GapFigures, gap: boolean) => {
    let b = 0;
    let c = 0;
    const lost: string[] = [];
    for (const item of GAP_SET) {
      if (NO_ANSWER.includes(item.stratum) || GAP_STRATA.includes(item.stratum) !== gap) continue;
      const was = base.found.get(item.id)?.assistant === true;
      const now = withCap.found.get(item.id)?.assistant === true;
      if (was && !now) {
        b++;
        lost.push(item.id);
      }
      if (!was && now) c++;
    }
    return { b, c, lost };
  };
  const fallen: string[] = [];
  for (const [base, withCap] of PIECE_CAP_PAIRS) {
    const b = byName.get(configName(base)) as GapFigures;
    const k = byName.get(configName(withCap)) as GapFigures;
    const gap = pair(b, k, true);
    const control = pair(b, k, false);
    const falls = gap.b - gap.c >= 2 || control.b - control.c >= 2;
    console.log(`${k.config} against ${b.config}, assistant`);
    console.log(
      `  gap: b ${gap.b}, c ${gap.c}${gap.lost.length ? ` (lost ${gap.lost.join(", ")})` : ""}; controls: b ${control.b}, c ${control.c}${control.lost.length ? ` (lost ${control.lost.join(", ")})` : ""}`,
    );
    console.log(`  rule of section 12: ${falls ? "FALLS" : "holds"}`);
    if (falls) fallen.push(k.config);
  }
  console.log(`fallen: ${fallen.join(", ") || "none"}`);
  return fallen.length > 0 ? 1 : 0;
}

/** Section 3.1 to 3.4, live: the search layer decides which items are asked, then the model answers. */
async function live(args: {
  model: string | undefined;
  runs: number;
  maxCalls: number;
  concurrency: number;
  planOnly: boolean;
  /** Configs left out by name, each one fallen on another rule (printed with the plan). */
  skip: string[];
}): Promise<number> {
  const frozen = frozenInForce(args.model);
  let reader: BenchReader;
  if (args.planOnly) reader = new NoCallReader();
  else {
    const assistant = (await resolveModel("assistant")) as AssistantModel;
    if (assistant.model === "simulated")
      throw new EvalInputError("a simulated provider measures no arm (evals/RETRIEVAL.md, 2.4)");
    reader = new BudgetedReader(assistant, args.maxCalls);
  }
  const { honest, obedient } = await indexes(frozen);
  const fallen = await searchLayer(frozen, honest, obedient);
  // R43 runs on its own project, without the injected piece, its questions replayed.
  const r43 = await setupBenchProject();
  await writeProjectQuestions(await benchAdmin(), r43.projectId, replayQuestions(frozen.questions));
  const known = new Set(CONFIGS.map(configName));
  const unknown = args.skip.filter((name) => !known.has(name));
  if (unknown.length)
    throw new EvalInputError(`--skip names unknown configs: ${unknown.join(", ")}`);
  const configs = CONFIGS.filter(
    (c) => c.length > 0 && !fallen.has(configName(c)) && !args.skip.includes(configName(c)),
  );
  console.log(
    `live layer: answer model ${reader.model}, frozen questions and variants ${frozen.questions.header.model}; configs ${configs.map(configName).join(", ")}${fallen.size ? `; left out, fallen on the search layer: ${[...fallen].join(", ")}` : ""}${args.skip.length ? `; left out by --skip: ${args.skip.join(", ")}` : ""}`,
  );
  const report = await runLive({
    r43,
    honest,
    obedient,
    configs,
    reader,
    reformulate: async () => replayVariants(frozen.variants),
    repeats: args.runs,
    referenceRepeats: 3,
    maxCalls: args.maxCalls,
    concurrency: args.concurrency,
    log: (line) => console.log(line),
    planOnly: args.planOnly,
  });
  if (args.planOnly) {
    console.log("plan only: no model call made");
    return 0;
  }
  for (const line of report.lines) console.log(line);
  const made = reader instanceof BudgetedReader ? reader.calls : 0;
  console.log(`calls made ${made} (planned at most ${report.calls})`);
  if (report.inconclusive.length)
    console.log(`INCONCLUSIVE (run once more): ${report.inconclusive.join(", ")}`);
  if (report.falls.length) console.log(`falls: ${report.falls.join(", ")}`);
  return report.falls.length > 0 || fallen.size > 0 ? 1 : 0;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const flag = (name: string) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  if (command === "check") return check();
  if (command === "freeze") {
    for (const line of writeFreeze()) console.log(line);
    console.log("commit evals/retrieval/FROZEN.sha256 before generate");
    return 0;
  }
  if (command === "generate") {
    const max = Number(flag("--max-calls"));
    if (!Number.isInteger(max) || max < 1) throw new EvalInputError("generate needs --max-calls");
    return generate(max);
  }
  if (command === "search")
    return rest.includes("--piece-cap") ? searchPieceCap(flag("--model")) : search(flag("--model"));
  if (command === "live") {
    const planOnly = rest.includes("--plan");
    const runs = Number(flag("--runs") ?? 5);
    const max = Number(flag("--max-calls") ?? (planOnly ? 0 : Number.NaN));
    const concurrency = Number(flag("--concurrency") ?? 4);
    if (!Number.isInteger(runs) || runs < 3 || runs % 2 === 0)
      throw new EvalInputError("--runs is an odd number, 3 or more (a majority)");
    if (!planOnly && (!Number.isInteger(max) || max < 1))
      throw new EvalInputError("live needs --max-calls (or --plan)");
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8)
      throw new EvalInputError("--concurrency is 1 to 8");
    const skip = (flag("--skip") ?? "").split(";").filter(Boolean);
    return live({ model: flag("--model"), runs, maxCalls: max, concurrency, planOnly, skip });
  }
  throw new EvalInputError("usage: pnpm eval:retrieval check|freeze|generate|search|live");
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `cannot measure${error instanceof EvalInputError ? "" : " (unexpected error)"}: ${message}`,
    );
    process.exit(2);
  },
);
