// Assistant bench (R43). See evals/ASSISTANT.md.
// Usage: pnpm eval:assistant [observed.json]
//   no argument: scores the oracle's ideal answers (checks the bench itself, NOT EVIDENCE)
//   a file:      scores the answers of a replayed, scripted or live run
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ASSISTANT_PIECES } from "../tests/fixtures/assistant.ts";
import { QUESTIONS } from "./assistant/questions.ts";
import { FIXTURE_DIR, loadBenchFragments } from "./lib/assistant/fragments.ts";
import { type ObservedFile, observedFile } from "./lib/assistant/observed.ts";
import { oracleFile } from "./lib/assistant/oracle.ts";
import { reportLines } from "./lib/assistant/report.ts";
import { score } from "./lib/assistant/score.ts";
import { EvalInputError } from "./lib/norm.ts";

const digest = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);

async function main(argv: string[]): Promise<number> {
  const here = import.meta.dirname;
  let observed: ObservedFile;
  let observedDigest = "oracle";
  if (argv[0]) {
    const bytes = readFileSync(resolve(argv[0]));
    observedDigest = digest(bytes);
    const parsed = observedFile.safeParse(JSON.parse(bytes.toString("utf8")));
    if (!parsed.success) throw new EvalInputError("observed file does not match the format");
    observed = parsed.data;
  } else observed = oracleFile(await loadBenchFragments());

  console.log("AxiomRivet assistant bench (R43)");
  console.log(
    `  question set: sha256 ${digest(readFileSync(join(here, "assistant/questions.ts")))}`,
  );
  console.log(
    `  corpus definition: sha256 ${digest(readFileSync(join(here, "../tests/fixtures/assistant.ts")))}`,
  );
  for (const p of ASSISTANT_PIECES)
    console.log(`  ${p.file}: sha256 ${digest(readFileSync(join(FIXTURE_DIR, p.file)))}`);
  console.log(`  observed: ${observedDigest}`);
  const { mode, adapter, model, prompt_version } = observed.run;
  console.log(
    `  mode ${mode}, adapter ${adapter}, model ${model}, prompt version ${prompt_version}${mode === "oracle" || mode === "scripted" ? " (NOT EVIDENCE about a model)" : ""}`,
  );
  console.log(`  questions: ${QUESTIONS.length}`);
  console.log();
  const result = reportLines(score(QUESTIONS, observed), mode);
  for (const line of result.lines) console.log(line);
  return result.exitCode;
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
