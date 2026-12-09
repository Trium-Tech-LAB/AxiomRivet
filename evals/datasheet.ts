// Datasheet comparison bench (R22, extended up to R91's quotes). See evals/DATASHEET.md.
// Usage: pnpm eval:datasheet [observed.json]
//   no argument: scores the oracle's ideal comparisons (checks the bench itself), then runs the
//                comparison code with the scripted and simulated readers (NOT EVIDENCE)
//   a file:      scores the comparisons of a recorded run
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DS_PIECES } from "../tests/fixtures/datasheets.ts";
import { CASES } from "./datasheet/cases.ts";
import { FIXTURE_DIR, loadDsFragments, oracleFile } from "./lib/datasheet/bench.ts";
import { type ObservedFile, observedFile } from "./lib/datasheet/observed.ts";
import { PIPELINE_MODES, pipelineFile } from "./lib/datasheet/pipeline.ts";
import { reportLines, score } from "./lib/datasheet/score.ts";
import { EvalInputError } from "./lib/norm.ts";

const digest = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);

async function main(argv: string[]): Promise<number> {
  const here = import.meta.dirname;
  const fragments = await loadDsFragments();
  const runs: ObservedFile[] = [];
  if (argv[0]) {
    const parsed = observedFile.safeParse(JSON.parse(readFileSync(resolve(argv[0]), "utf8")));
    if (!parsed.success) throw new EvalInputError("observed file does not match the format");
    runs.push(parsed.data);
  } else {
    runs.push(oracleFile(fragments));
    for (const mode of PIPELINE_MODES) runs.push(await pipelineFile(mode, fragments));
  }

  console.log(
    "AxiomRivet datasheet comparison bench (R22, R28, R55, R62, R69, R78, R91), fabricated data only",
  );
  console.log(`  oracle: sha256 ${digest(readFileSync(join(here, "datasheet/cases.ts")))}`);
  console.log(
    `  corpus definition: sha256 ${digest(readFileSync(join(here, "../tests/fixtures/datasheets.ts")))}`,
  );
  for (const p of DS_PIECES)
    console.log(`  ${p.file}: sha256 ${digest(readFileSync(join(FIXTURE_DIR, p.file)))}`);
  let exitCode = 0;
  for (const run of runs) {
    const { mode, model, prompt_version } = run.run;
    console.log();
    console.log(
      `== mode ${mode}, model ${model}, prompt version ${prompt_version}${mode === "live" ? "" : " (NOT EVIDENCE about a model)"}`,
    );
    const result = reportLines(score(CASES, run, fragments), mode);
    for (const line of result.lines) console.log(line);
    exitCode = Math.max(exitCode, result.exitCode);
  }
  return exitCode;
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
