// R118 (evals/RETRIEVAL.md): the retrieval bench.
//
// Usage: pnpm eval:retrieval check
//   check: the shape of the vocabulary-gap set and its rules (section 3.3), on the bench project
//          built in the local Supabase; prints ids, rules and counts only. Exit 1 when an item
//          fails: it goes back to its author, it is never edited here.
import { setupBenchProject } from "./lib/assistant/setup.ts";
import { EvalInputError } from "./lib/norm.ts";
import { dbRejects, type Reject, shapeRejects } from "./lib/retrieval/check.ts";
import { AUTHOR, GAP_SET } from "./retrieval/set.ts";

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

async function main(argv: string[]): Promise<number> {
  const [command] = argv;
  if (command === "check") return check();
  throw new EvalInputError("usage: pnpm eval:retrieval check");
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
