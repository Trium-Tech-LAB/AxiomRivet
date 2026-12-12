// Contradiction sets of the retrieval bench (evals/RETRIEVAL.md, sections 11 and 12).
//
// Usage: pnpm eval:contradictions check [--set v1|v2]
//        pnpm eval:contradictions freeze [--set v1|v2]
//        pnpm eval:contradictions generate --max-calls M [--set v1|v2]
//        pnpm eval:contradictions search [--model <id>] [--set v1|v2]
//        pnpm eval:contradictions search --no-model --set v2
//   --set:    v1 (section 11, the default) or v2 (section 12); each has its own folder and freeze.
//   check:    the shape of the set and its corpus, then the project built in the local Supabase
//             (each passage in exactly one fragment). Exit 1 when an item fails: it goes back to
//             its author, it is never edited here.
//   freeze:   writes the set's FROZEN.sha256 once, to commit before generate.
//   generate: the deployment's model writes the questions of the set's corpus and the variants of
//             its questions, once per (prompt version, model id), into the set's generated/
//             folder. Refused when an input differs from the freeze, when the plan exceeds
//             --max-calls or when the provider is the simulated one.
//   search:   v1: the eight configs of section 11; v2: the four configs of section 12; frozen
//             questions and variants replayed, no model call; the rule of the set's section.
//             With --no-model (v2 only), the two configs without reformulation, which need no
//             generated file: a partial reading, never the rule's decision.
// Exit codes: 0 measured, 1 an item fails its check or a config falls, 2 cannot measure. Prints
// ids, counts and ratios only.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import type { QuestionModel, ReformulationModel } from "../src/lib/llm.ts";
import { resolveModel } from "../src/lib/model-settings/settings.server.ts";
import type { SearchArm } from "../src/lib/search/arms.ts";
import { QUESTIONS_PROMPT_VERSION } from "../src/lib/search/questions-prompt.ts";
import { variantsOf } from "../src/lib/search/reformulation.server.ts";
import { REFORMULATION_PROMPT_VERSION } from "../src/lib/search/reformulation.ts";
import { serviceClient } from "../tests/db/helpers.ts";
import { EvalInputError } from "./lib/norm.ts";
import {
  type ContradictionSet,
  contradictionSet,
  type Stratum,
} from "./lib/retrieval/contradiction-sets.ts";
import {
  assertContradictionFrozen,
  type ContradictionFigures,
  contradictionFigures,
  contradictionFreezeDigest,
  contradictionVariantTexts,
  frozenPath,
  generatedDir,
  setupContradictionProject,
  writeContradictionFreeze,
} from "./lib/retrieval/contradictions.ts";
import { CONTRADICTION_STRATA, setRejects } from "./lib/retrieval/contradictions-check.ts";
import {
  assertSeededGlossary,
  CONFIGS,
  type Config,
  configName,
  PIECE_CAP_PAIRS,
} from "./lib/retrieval/project.ts";
import {
  assertQuestionsSwitchOff,
  assertVariants,
  benchAdmin,
  exportQuestions,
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
import { REPO_ROOT } from "./lib/run.ts";
import { mcnemarOneSided } from "./lib/search-compare.ts";

async function check(set: ContradictionSet): Promise<number> {
  const rejects = setRejects(set);
  console.log(
    `AxiomRivet retrieval bench: check of the contradiction set ${set.name}, author ${set.author}`,
  );
  if (rejects.length === 0) {
    // An import with the deployment's questions on would start writing them with its model.
    assertQuestionsSwitchOff();
    // Each passage in exactly one fragment once imported; the setup throws otherwise.
    try {
      await setupContradictionProject(set);
    } catch (error) {
      if (!(error instanceof EvalInputError)) throw error;
      rejects.push({ id: "-", rule: "import", detail: error.message });
    }
  }
  console.log(`  items ${set.items.length}, rejected ${new Set(rejects.map((r) => r.id)).size}`);
  for (const r of rejects) console.log(`  ${r.id} ${r.rule}: ${r.detail}`);
  return rejects.length > 0 ? 1 : 0;
}

/** The commit that froze the set, written into every generated file. */
function freezeCommit(set: ContradictionSet): string {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: REPO_ROOT }).toString().trim();
  const file = relative(REPO_ROOT, frozenPath(set));
  const out = git("log", "-1", "--format=%H", "--", file);
  if (!out) throw new EvalInputError("the set's FROZEN.sha256 is not committed: commit it first");
  if (git("status", "--porcelain", "--", file))
    throw new EvalInputError("the set's FROZEN.sha256 differs from its commit");
  return out;
}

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

async function generate(set: ContradictionSet, maxCalls: number): Promise<number> {
  assertContradictionFrozen(set);
  assertSeededGlossary();
  assertQuestionsSwitchOff();
  const commit = freezeCommit(set);
  const questionModel = (await resolveModel("reverse_question")) as QuestionModel;
  const reformulation = (await resolveModel("reformulation")) as ReformulationModel;
  if (questionModel.model !== reformulation.model)
    throw new EvalInputError("the tasks reverse_question and reformulation name two models");
  if (questionModel.model === "simulated")
    throw new EvalInputError("a simulated provider measures no arm (evals/RETRIEVAL.md, 2.4)");
  const model = questionModel.model;
  const out = generatedDir(set);
  for (const name of [questionsName(model), variantsName(model)])
    if (existsSync(join(out, name)))
      throw new EvalInputError(`${name} exists: a frozen file is never rewritten`);

  const project = await setupContradictionProject(set);
  const admin = await benchAdmin();
  const texts = contradictionVariantTexts(set);
  const plan = await plannedCalls(project.projectId);
  const planned = plan.calls + texts.length;
  console.log(
    `plan: questions for ${plan.passages} passages in about ${plan.calls} calls, variants of ${texts.length} questions: ${planned} calls at least`,
  );
  if (planned > maxCalls)
    throw new EvalInputError(
      `planned calls ${planned} exceed --max-calls ${maxCalls}: nothing was run`,
    );
  const spent = (await writeProjectQuestions(admin, project.projectId, questionModel, maxCalls))
    .calls;
  if (spent + texts.length > maxCalls)
    throw new EvalInputError(
      `${texts.length} variant calls left to make, ${maxCalls - spent} left under --max-calls: stopped before any`,
    );
  const exported = await exportQuestions(project.projectId);
  const date = new Date().toISOString().slice(0, 10);
  const header = (prompt_version: number, counts: Record<string, number>) => ({
    freeze_commit: commit,
    freeze_digest: contradictionFreezeDigest(set),
    prompt_version,
    model,
    date,
    counts,
  });
  const questionsFile: QuestionsFile = {
    header: header(QUESTIONS_PROMPT_VERSION, exported.counts),
    passages: exported.passages,
  };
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
    header: header(REFORMULATION_PROMPT_VERSION, counts),
    variants,
  };
  writeFrozen(out, questionsName(model), questionsFile);
  writeFrozen(out, variantsName(model), variantsFile);
  console.log(`questions: ${JSON.stringify(questionsFile.header.counts)}`);
  console.log(`variants: ${JSON.stringify(counts)}`);
  return 0;
}

/** b: found under the base and not under the config; c: the reverse; over the given strata. */
function pairs(
  set: ContradictionSet,
  base: ContradictionFigures,
  config: ContradictionFigures,
  strata: readonly Stratum[],
) {
  let b = 0;
  let c = 0;
  const lost: string[] = [];
  const gained: string[] = [];
  for (const item of set.items.filter((i) => strata.includes(i.stratum))) {
    const n = base.byItem.get(item.id) === true;
    const k = config.byItem.get(item.id) === true;
    if (n && !k) {
      b++;
      lost.push(item.id);
    }
    if (!n && k) {
      c++;
      gained.push(item.id);
    }
  }
  return { b, c, lost, gained };
}

const OTHER: readonly Stratum[] = ["one_piece", "control"];

function printFigures(set: ContradictionSet, config: Config, f: ContradictionFigures) {
  console.log(`config ${configName(config)}`);
  console.log(
    `  found: ${Object.entries(set.strata)
      .map(([s, n]) => `${s} ${f.found[s as Stratum]}/${n}`)
      .join(", ")}`,
  );
  console.log(`  one side lost: ${f.oneSideLost.join(", ") || "none"}`);
}

/** Section 11: every config against none; a config with reverse questions falls on b - c >= 2. */
function ruleOfSection11(set: ContradictionSet, figures: ContradictionFigures[]): string[] {
  const none = figures[0] as ContradictionFigures;
  const fallen: string[] = [];
  for (const [i, f] of figures.entries()) {
    const config = CONFIGS[i] ?? [];
    printFigures(set, config, f);
    if (i === 0) continue;
    const contra = pairs(set, none, f, CONTRADICTION_STRATA);
    const rest = pairs(set, none, f, OTHER);
    console.log(
      `  against none: contradictions b ${contra.b}, c ${contra.c}${contra.lost.length ? ` (${contra.lost.join(", ")})` : ""}; one piece and control b ${rest.b}, c ${rest.c}${rest.lost.length ? ` (${rest.lost.join(", ")})` : ""}`,
    );
    if (!config.includes("reverse_questions")) continue;
    const falls = contra.b - contra.c >= 2 || rest.b - rest.c >= 2;
    console.log(`  rule of section 11: ${falls ? "FALLS" : "holds"}`);
    if (falls) fallen.push(configName(config));
  }
  return fallen;
}

/**
 * Section 12: each config with the option against the same config without it. The option gains
 * on the contradictions when c - b >= 3 and the exact one-sided sign test gives p <= 0.05; it
 * falls when b - c >= 2 on the one-piece and control items.
 */
function ruleOfSection12(
  set: ContradictionSet,
  configs: readonly (readonly [Config, Config])[],
  figures: Map<string, ContradictionFigures>,
): { fallen: string[]; gained: string[] } {
  const fallen: string[] = [];
  const gained: string[] = [];
  for (const [base, withCap] of configs) {
    const b = figures.get(configName(base)) as ContradictionFigures;
    const k = figures.get(configName(withCap)) as ContradictionFigures;
    const contra = pairs(set, b, k, CONTRADICTION_STRATA);
    const rest = pairs(set, b, k, OTHER);
    const p = mcnemarOneSided(contra.b, contra.c);
    const gains = contra.c - contra.b >= 3 && p <= 0.05;
    const falls = rest.b - rest.c >= 2;
    console.log(`${configName(withCap)} against ${configName(base)}`);
    console.log(
      `  contradictions: b ${contra.b}, c ${contra.c}, one-sided sign test p ${p.toFixed(4)}${contra.gained.length ? `; gained ${contra.gained.join(", ")}` : ""}${contra.lost.length ? `; lost ${contra.lost.join(", ")}` : ""}`,
    );
    console.log(
      `  one piece and control: b ${rest.b}, c ${rest.c}${rest.lost.length ? ` (lost ${rest.lost.join(", ")})` : ""}`,
    );
    console.log(
      `  rule of section 12: ${falls ? "FALLS" : gains ? "gains, holds" : "no gain shown, holds"}`,
    );
    if (falls) fallen.push(configName(withCap));
    if (gains && !falls) gained.push(configName(withCap));
  }
  return { fallen, gained };
}

async function search(
  set: ContradictionSet,
  model: string | undefined,
  noModel: boolean,
): Promise<number> {
  assertContradictionFrozen(set);
  assertSeededGlossary();
  assertQuestionsSwitchOff();
  if (noModel && set.name !== "v2")
    throw new EvalInputError("--no-model reads only the set v2 (section 12)");
  const pairsToRead = noModel ? PIECE_CAP_PAIRS.slice(0, 1) : PIECE_CAP_PAIRS;
  const project = await setupContradictionProject(set);
  let reformulate: () => Promise<ReformulationModel> = async () => {
    throw new EvalInputError("no frozen variants: --no-model reads no config with reformulation");
  };
  let source = "no generated file";
  if (!noModel) {
    const frozen = readFrozen(generatedDir(set), model);
    if (frozen.questions.header.freeze_digest !== contradictionFreezeDigest(set))
      throw new EvalInputError(
        "the frozen files were generated under another freeze: generate again",
      );
    assertVariants(frozen.variants, contradictionVariantTexts(set));
    await writeProjectQuestions(
      await benchAdmin(),
      project.projectId,
      replayQuestions(frozen.questions),
    );
    reformulate = async () => replayVariants(frozen.variants);
    source = `frozen model ${frozen.questions.header.model}`;
  }
  console.log(
    `AxiomRivet retrieval bench: contradiction set ${set.name} (section ${set.section}), ${source}, set author ${set.author}`,
  );
  if (set.section === "11") {
    const figures: ContradictionFigures[] = [];
    for (const config of CONFIGS)
      figures.push(await contradictionFigures(set, project, config, reformulate));
    const fallen = ruleOfSection11(set, figures);
    console.log(`fallen: ${fallen.join(", ") || "none"}`);
    return fallen.length > 0 ? 1 : 0;
  }
  const figures = new Map<string, ContradictionFigures>();
  const configs: Config[] = pairsToRead.flatMap(([base, withCap]) => [base, withCap]);
  for (const config of configs) {
    const f = await contradictionFigures(set, project, config as SearchArm[], reformulate);
    figures.set(configName(config), f);
    printFigures(set, config, f);
  }
  const { fallen, gained } = ruleOfSection12(set, pairsToRead, figures);
  if (noModel) console.log("partial reading (--no-model): the rule decides on every pair");
  console.log(`fallen: ${fallen.join(", ") || "none"}; gained: ${gained.join(", ") || "none"}`);
  return fallen.length > 0 ? 1 : 0;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const flag = (name: string) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const set = contradictionSet(flag("--set"));
  if (command === "check") return check(set);
  if (command === "freeze") {
    if (setRejects(set).length > 0)
      throw new EvalInputError("the set fails its check: nothing is frozen");
    for (const line of writeContradictionFreeze(set)) console.log(line);
    return 0;
  }
  if (command === "generate") {
    const max = Number(flag("--max-calls"));
    if (!Number.isInteger(max) || max < 1) throw new EvalInputError("generate needs --max-calls");
    return generate(set, max);
  }
  if (command === "search") return search(set, flag("--model"), rest.includes("--no-model"));
  throw new EvalInputError(
    "usage: pnpm eval:contradictions check|freeze|generate|search [--set v1|v2]",
  );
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
