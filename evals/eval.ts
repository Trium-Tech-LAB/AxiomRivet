// Evaluation bench of the stop criterion. See evals/README.md.
// Usage: pnpm eval [reference.xlsx]   (no argument: the fictional set)
import { existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { armsLabel, parseArms } from "./lib/arms.ts";
import { EvalInputError } from "./lib/norm.ts";
import { writeCitations } from "./lib/reference.ts";
import { measure2Lines, type Report, report } from "./lib/report.ts";
import {
  assertQuestionsSwitchOff,
  benchAdmin,
  readFrozen,
  replayQuestions,
  writeProjectQuestions,
} from "./lib/retrieval/replay.ts";
import { REPO_ROOT, run } from "./lib/run.ts";
import { SCRIPTED_PIPELINE_EXPECTED, scriptedRun } from "./lib/scripted.ts";

const FICTIONAL = join(REPO_ROOT, "tests/fixtures/files/eval-reference.xlsx");

async function main(argv: string[]): Promise<number> {
  // --arms (evals/RETRIEVAL.md, section 2.1): the search arms of the pipeline pass, none by
  // default, never the deployment's switches.
  const at = argv.indexOf("--arms");
  const armsValue = at >= 0 ? argv[at + 1] : undefined;
  if (at >= 0 && (armsValue === undefined || armsValue.startsWith("--")))
    throw new EvalInputError("--arms needs a value (none, or arms joined by commas)");
  const arms = at >= 0 ? parseArms(armsValue) : [];
  if (at >= 0) argv = [...argv.slice(0, at), ...argv.slice(at + 2)];
  if (arms.includes("reformulation"))
    throw new EvalInputError("the remark assessment does not use the reformulation (R117)");
  // The questions of R116 are written once and replayed (evals/RETRIEVAL.md, sections 2.2 and 5).
  const take = (flag: string) => {
    const i = argv.indexOf(flag);
    if (i < 0) return undefined;
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) throw new EvalInputError(`${flag} needs a value`);
    argv = [...argv.slice(0, i), ...argv.slice(i + 2)];
    return value;
  };
  const frozenDir = take("--frozen");
  const frozenModel = take("--model");
  if (arms.includes("reverse_questions") && !frozenDir)
    throw new EvalInputError("--arms reverse_questions needs the frozen files of R118 (--frozen)");
  if (frozenModel && !frozenDir)
    throw new EvalInputError("--model names a frozen model: add --frozen");
  const frozen = frozenDir ? readFrozen(resolve(frozenDir), frozenModel) : null;
  // A replay refuses to start while imports would write fresh questions (evals/RETRIEVAL.md, 5).
  if (frozen) assertQuestionsSwitchOff();
  const prepare =
    frozen && arms.includes("reverse_questions")
      ? async (projectId: string) => {
          await writeProjectQuestions(
            await benchAdmin(),
            projectId,
            replayQuestions(frozen.questions),
          );
        }
      : undefined;
  const referencePath = argv[0] ? resolve(argv[0]) : FICTIONAL;
  const stem = referencePath.replace(/\.xlsx$/, "");
  const proposalsPath = existsSync(`${stem}.proposals.json`) ? `${stem}.proposals.json` : null;
  const judgementsPath = `${stem}.citations.xlsx`;

  const result = await run({ referencePath, proposalsPath, judgementsPath });
  const rep: Report = report(result.reference, result.score);

  if (rep.pendingJudgements > 0)
    writeFileSync(judgementsPath, await writeCitations(result.citationRows));

  const { adapter } = result;
  console.log("AxiomRivet evaluation bench");
  for (const d of result.digests) console.log(`  ${d.label}: sha256 ${d.sha256.slice(0, 16)}`);
  console.log(
    `  adapter ${adapter.name}, model ${adapter.model}, prompt version ${adapter.promptVersion}${adapter.simulated ? " (simulated adapter: NOT EVIDENCE)" : ""}`,
  );
  console.log();
  for (const line of rep.lines) console.log(line);
  if (rep.pendingJudgements > 0)
    console.log(
      `\n${rep.pendingJudgements} citations to judge: fill the judgement column of ${basename(judgementsPath)} (in ${basename(dirname(judgementsPath))}/), then run again.`,
    );
  if (referencePath !== FICTIONAL) return rep.exitCode;

  // The replay above bypasses search, prompt, model and guards. This pass runs the real
  // assessProject with a scripted reader of the reference set, so a change to what the model is
  // given or to the checks that follow it shows up here.
  console.log(
    `\npipeline (scripted model: measures the search and the guards, not a model), search arms ${armsLabel(arms)}`,
  );
  const scripted = await run({
    ...scriptedRun(referencePath, join(tmpdir(), "scripted.citations.xlsx")),
    arms,
    ...(prepare ? { prepare } : {}),
  });
  for (const line of measure2Lines(scripted.score.m2)) console.log(line);
  const { right, total } = scripted.score.m2;
  const expected = SCRIPTED_PIPELINE_EXPECTED;
  console.log(`   pinned expectation: at least ${expected.right}/${expected.total}`);
  if (right < expected.right || total !== expected.total) {
    console.log(
      `   REGRESSION: ${right}/${total} below the pinned ${expected.right}/${expected.total}`,
    );
    return 1;
  }
  return rep.exitCode;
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
