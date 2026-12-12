// Contradiction set of the retrieval bench (evals/RETRIEVAL.md, section 11).
//
// Usage: pnpm eval:contradictions check
//        pnpm eval:contradictions freeze
//        pnpm eval:contradictions generate --max-calls M
//        pnpm eval:contradictions search [--model <id>]
//   check:    the shape of the set and its corpus, then the project built in the local Supabase
//             (each passage in exactly one fragment). Exit 1 when an item fails: it goes back to
//             its author, it is never edited here.
//   freeze:   writes evals/retrieval/contradictions/FROZEN.sha256 once, to commit before generate.
//   generate: the deployment's model writes the questions of the set's corpus and the variants of
//             its questions, once per (prompt version, model id), into
//             evals/retrieval/contradictions/generated/. Refused when an input differs from the
//             freeze, when the plan exceeds --max-calls or when the provider is the simulated one.
//   search:   the eight configs, frozen questions and variants replayed, no model call; the rule
//             of section 11.
// Exit codes: 0 measured, 1 an item fails its check or a config falls, 2 cannot measure. Prints
// ids, counts and ratios only.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { QuestionModel, ReformulationModel } from "../src/lib/llm.ts";
import { resolveModel } from "../src/lib/model-settings/settings.server.ts";
import { QUESTIONS_PROMPT_VERSION } from "../src/lib/search/questions-prompt.ts";
import { variantsOf } from "../src/lib/search/reformulation.server.ts";
import { REFORMULATION_PROMPT_VERSION } from "../src/lib/search/reformulation.ts";
import { serviceClient } from "../tests/db/helpers.ts";
import { EvalInputError } from "./lib/norm.ts";
import {
  assertContradictionFrozen,
  CONTRADICTIONS_FROZEN,
  CONTRADICTIONS_GENERATED,
  type ContradictionFigures,
  contradictionFigures,
  contradictionFreezeDigest,
  contradictionVariantTexts,
  setupContradictionProject,
  writeContradictionFreeze,
} from "./lib/retrieval/contradictions.ts";
import {
  CONTRADICTION_STRATA,
  contradictionRejects,
} from "./lib/retrieval/contradictions-check.ts";
import { assertSeededGlossary, CONFIGS, configName } from "./lib/retrieval/project.ts";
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
import { AUTHOR, ITEMS, STRATA, type Stratum } from "./retrieval/contradictions/set.ts";

async function check(): Promise<number> {
  const rejects = contradictionRejects();
  console.log(`AxiomRivet retrieval bench: check of the contradiction set, author ${AUTHOR}`);
  if (rejects.length === 0) {
    // An import with the deployment's questions on would start writing them with its model.
    assertQuestionsSwitchOff();
    // Each passage in exactly one fragment once imported; the setup throws otherwise.
    try {
      await setupContradictionProject();
    } catch (error) {
      if (!(error instanceof EvalInputError)) throw error;
      rejects.push({ id: "-", rule: "import", detail: error.message });
    }
  }
  console.log(`  items ${ITEMS.length}, rejected ${new Set(rejects.map((r) => r.id)).size}`);
  for (const r of rejects) console.log(`  ${r.id} ${r.rule}: ${r.detail}`);
  return rejects.length > 0 ? 1 : 0;
}

/** The commit that froze the set, written into every generated file. */
function freezeCommit(): string {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: REPO_ROOT }).toString().trim();
  const out = git("log", "-1", "--format=%H", "--", CONTRADICTIONS_FROZEN);
  if (!out) throw new EvalInputError("the set's FROZEN.sha256 is not committed: commit it first");
  if (git("status", "--porcelain", "--", CONTRADICTIONS_FROZEN))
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

async function generate(maxCalls: number): Promise<number> {
  assertContradictionFrozen();
  assertSeededGlossary();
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
    if (existsSync(join(CONTRADICTIONS_GENERATED, name)))
      throw new EvalInputError(`${name} exists: a frozen file is never rewritten`);

  const project = await setupContradictionProject();
  const admin = await benchAdmin();
  const texts = contradictionVariantTexts();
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
    freeze_digest: contradictionFreezeDigest(),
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
  writeFrozen(CONTRADICTIONS_GENERATED, questionsName(model), questionsFile);
  writeFrozen(CONTRADICTIONS_GENERATED, variantsName(model), variantsFile);
  console.log(`questions: ${JSON.stringify(questionsFile.header.counts)}`);
  console.log(`variants: ${JSON.stringify(counts)}`);
  return 0;
}

/** b: found under `none` and not under the config; c: the reverse; over the given items. */
function pairs(none: ContradictionFigures, config: ContradictionFigures, strata: Stratum[]) {
  let b = 0;
  let c = 0;
  const lost: string[] = [];
  for (const item of ITEMS.filter((i) => strata.includes(i.stratum))) {
    const n = none.byItem.get(item.id) === true;
    const k = config.byItem.get(item.id) === true;
    if (n && !k) {
      b++;
      lost.push(item.id);
    }
    if (!n && k) c++;
  }
  return { b, c, lost };
}

async function search(model: string | undefined): Promise<number> {
  assertContradictionFrozen();
  assertSeededGlossary();
  assertQuestionsSwitchOff();
  const frozen = readFrozen(CONTRADICTIONS_GENERATED, model);
  if (frozen.questions.header.freeze_digest !== contradictionFreezeDigest())
    throw new EvalInputError(
      "the frozen files were generated under another freeze: generate again",
    );
  assertVariants(frozen.variants, contradictionVariantTexts());
  const project = await setupContradictionProject();
  const admin = await benchAdmin();
  await writeProjectQuestions(admin, project.projectId, replayQuestions(frozen.questions));
  const reformulate = async () => replayVariants(frozen.variants);

  console.log(
    `AxiomRivet retrieval bench: contradiction set (section 11), frozen model ${frozen.questions.header.model}, set author ${AUTHOR}`,
  );
  const figures: ContradictionFigures[] = [];
  for (const config of CONFIGS)
    figures.push(await contradictionFigures(project, config, reformulate));
  const none = figures[0] as ContradictionFigures;
  const other: Stratum[] = ["one_piece", "control"];
  const fallen: string[] = [];
  for (const [i, f] of figures.entries()) {
    const config = CONFIGS[i] ?? [];
    console.log(`config ${configName(config)}`);
    console.log(
      `  found: ${Object.entries(STRATA)
        .map(([s, n]) => `${s} ${f.found[s as Stratum]}/${n}`)
        .join(", ")}`,
    );
    console.log(`  one side lost: ${f.oneSideLost.join(", ") || "none"}`);
    if (i === 0) continue;
    const contra = pairs(none, f, [...CONTRADICTION_STRATA]);
    const rest = pairs(none, f, other);
    console.log(
      `  against none: contradictions b ${contra.b}, c ${contra.c}${contra.lost.length ? ` (${contra.lost.join(", ")})` : ""}; one piece and control b ${rest.b}, c ${rest.c}${rest.lost.length ? ` (${rest.lost.join(", ")})` : ""}`,
    );
    if (!config.includes("reverse_questions")) continue;
    const falls = contra.b - contra.c >= 2 || rest.b - rest.c >= 2;
    console.log(`  rule of section 11: ${falls ? "FALLS" : "holds"}`);
    if (falls) fallen.push(configName(config));
  }
  console.log(`fallen: ${fallen.join(", ") || "none"}`);
  return fallen.length > 0 ? 1 : 0;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const flag = (name: string) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  if (command === "check") return check();
  if (command === "freeze") {
    if (contradictionRejects().length > 0)
      throw new EvalInputError("the set fails its check: nothing is frozen");
    for (const line of writeContradictionFreeze()) console.log(line);
    return 0;
  }
  if (command === "generate") {
    const max = Number(flag("--max-calls"));
    if (!Number.isInteger(max) || max < 1) throw new EvalInputError("generate needs --max-calls");
    return generate(max);
  }
  if (command === "search") return search(flag("--model"));
  throw new EvalInputError("usage: pnpm eval:contradictions check|freeze|generate|search");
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
