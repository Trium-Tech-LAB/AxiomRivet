// Suggested links bench (R22a). See evals/SUGGESTIONS.md.
// Usage: pnpm eval:suggestions
//   scores the oracle's ideal suggestions (checks the bench itself) in every scenario, then the
//   suggestion code on the same corpus. Fabricated data: NOT EVIDENCE about real documents.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SG_ENTRIES } from "../tests/fixtures/suggestions.ts";
import { FIXTURE_DIR, loadCorpus, type ObservedRun, oracleRun } from "./lib/suggestions/bench.ts";
import { reportLines, score } from "./lib/suggestions/score.ts";
import { SCENARIOS } from "./suggestions/cases.ts";

const digest = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/** The runs of the code measured, once it exists (evals/lib/suggestions/pipeline.ts). */
async function codeRuns(): Promise<((s: (typeof SCENARIOS)[number]) => ObservedRun) | null> {
  return null;
}

async function main(): Promise<number> {
  const here = import.meta.dirname;
  const corpus = await loadCorpus();
  console.log("AxiomRivet suggested links bench (R22a), fabricated data only");
  console.log(`  oracle: sha256 ${digest(readFileSync(join(here, "suggestions/cases.ts")))}`);
  console.log(
    `  corpus definition: sha256 ${digest(readFileSync(join(here, "../tests/fixtures/suggestions.ts")))}`,
  );
  for (const e of SG_ENTRIES)
    console.log(`  ${e.file}: sha256 ${digest(readFileSync(join(FIXTURE_DIR, e.file)))}`);
  const code = await codeRuns();
  let exitCode = 0;
  for (const scenario of SCENARIOS)
    for (const run of [oracleRun(scenario, corpus), ...(code ? [code(scenario)] : [])]) {
      console.log();
      console.log(
        `== mode ${run.mode}, scenario ${scenario.name} (NOT EVIDENCE about real documents)`,
      );
      const result = reportLines(score(scenario, run, corpus));
      for (const line of result.lines) console.log(line);
      exitCode = Math.max(exitCode, result.exitCode);
    }
  return exitCode;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`cannot measure: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  },
);
