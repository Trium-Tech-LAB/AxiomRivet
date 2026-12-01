// Evaluation bench of the stop criterion. See evals/README.md.
// Usage: pnpm eval [reference.xlsx]   (no argument: the fictional set)
import { existsSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { EvalInputError } from "./lib/norm.ts";
import { writeCitations } from "./lib/reference.ts";
import { type Report, report } from "./lib/report.ts";
import { REPO_ROOT, run } from "./lib/run.ts";

const FICTIONAL = join(REPO_ROOT, "tests/fixtures/files/eval-reference.xlsx");

async function main(argv: string[]): Promise<number> {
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
