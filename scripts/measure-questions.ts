// Full text against hybrid on a deployment's own documents, with the questions a person wrote
// (evals/QUESTIONS.md). Run by the operator's command `axr measure-questions`, inside the
// application's container (Qdrant is on its loopback):
//   pnpm -s measure:questions generate|check|variants|search [--max-calls N]
// Standard input: a JSON object { project, sheet (the .xlsx, base64) or set (the machine-written
// set that `generate` printed), variants? }. `generate` has the deployment's model write the
// machine set (evals/lib/questions-machine.ts) and prints it as JSON. The searches
// read as the project's owner through a short-lived token signed with AXR_MEASURE_JWT_SECRET, a
// client that can only read (readOnlyFetch). `variants` prints the frozen variants as JSON on
// standard output; check and search print counts, ratios and row numbers of the sheet only.
// Exit codes: 0 measured or checked; 1 the sheet needs its author (rows listed); 2 cannot
// measure; 3 the vector index does not hold the project's fragments (sudo axr pnpm search:reindex --missing).
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  type MachineSet,
  machineResolved,
  missingPassages,
  writeMachineSet,
} from "../evals/lib/questions-machine.ts";
import {
  describeUnexpected,
  FallbackError,
  formatFigures,
  indexStatus,
  MEASURE_READS,
  measureQuestions,
  QuestionsInputError,
  readQuestionSheet,
  resolveItems,
  writeVariants,
} from "../evals/lib/questions-measure.ts";
import type { Database } from "../src/lib/database.types.ts";
import { mintDigestToken, readOnlyFetch } from "../src/lib/digest/token.server.ts";
import { resolveModel } from "../src/lib/model-settings/settings.server.ts";
import { searchArmsInForce } from "../src/lib/search/arms.server.ts";
import { serviceClient } from "../src/lib/service.server.ts";
import { supabasePublishableKey, supabaseUrl } from "../src/lib/supabase-config.ts";

const MachineSetSchema = z.object({
  seed: z.number(),
  prompt_version: z.number(),
  model: z.string(),
  drawn: z.number(),
  without_question: z.number(),
  items: z.array(
    z.object({ fragment: z.string().uuid(), question: z.string(), keywords: z.string() }),
  ),
});

const Input = z.object({
  project: z.string().uuid(),
  sheet: z.string().min(1).optional(),
  set: MachineSetSchema.nullable().optional(),
  variants: z
    .object({
      prompt_version: z.number(),
      model: z.string(),
      variants: z.record(z.string(), z.array(z.string()).nullable()),
    })
    .nullable()
    .optional(),
});

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { "max-calls": { type: "string" } },
});
const phase = positionals[0];
const secret = process.env.AXR_MEASURE_JWT_SECRET ?? "";
// Nothing this process starts needs it.
delete process.env.AXR_MEASURE_JWT_SECRET;

const fail = (code: number, message: string): never => {
  console.error(`measure-questions: ${message}`);
  process.exit(code);
};

async function main(): Promise<number> {
  if (!["generate", "check", "variants", "search"].includes(phase ?? ""))
    return fail(
      2,
      "usage: pnpm -s measure:questions generate|check|variants|search [--max-calls N]",
    );
  if (secret.length < 32) return fail(2, "AXR_MEASURE_JWT_SECRET is not set");
  const parsed = Input.safeParse(JSON.parse(readFileSync(0, "utf8")));
  if (!parsed.success) return fail(2, "the input is not { project, sheet or set, variants? }");
  const { project, sheet } = parsed.data;
  const set: MachineSet | null = parsed.data.set ?? null;
  const maxCalls = Number(values["max-calls"] ?? "0");
  const stored = parsed.data.variants ?? null;

  // The service role reads the owner's id, the model settings and the index count, nothing else.
  const service = serviceClient();
  const owner = await service.from("project").select("owner_id").eq("id", project).maybeSingle();
  if (owner.error || !owner.data) return fail(2, "project not found");
  const ownerId = owner.data.owner_id;
  const db = createClient<Database>(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => mintDigestToken(secret, ownerId),
    global: { fetch: readOnlyFetch(fetch, MEASURE_READS, "measure") },
  });

  if (phase === "generate") {
    const model = await resolveModel("reverse_question");
    if (model.model === "simulated") return fail(2, "the questions model is the simulated one");
    const written = await writeMachineSet(db, project, model, maxCalls);
    console.error(
      `generate: passages drawn ${written.drawn}, questions ${written.items.length}, without a question ${written.without_question}`,
    );
    console.log(JSON.stringify(written));
    return 0;
  }
  if ((sheet === undefined) === (set === null))
    return fail(2, "give either the sheet or the machine set");
  if (set) {
    // The machine set is written with R116's prompt and model: with the reverse questions on, the
    // index holds questions of the same kind, and full text would find them by construction.
    if ((await searchArmsInForce(db)).includes("reverse_questions"))
      return fail(2, "the reverse questions are on: the machine set would measure itself");
    const missing = await missingPassages(db, project, set);
    if (missing > 0)
      return fail(
        2,
        `${missing} passages of the machine set are no longer in the project's contract`,
      );
  }
  const machine = set ? machineResolved(set) : null;
  const { items, rejects } = machine
    ? { items: machine.map((r) => r.item), rejects: [] }
    : await readQuestionSheet(Buffer.from(sheet ?? "", "base64"));

  if (phase === "variants") {
    const arms = await searchArmsInForce(db);
    if (!arms.includes("reformulation")) {
      console.error("variants: the reformulation is off, none needed");
      console.log(JSON.stringify(stored));
      return 0;
    }
    const model = await resolveModel("reformulation");
    // The stand-in writes no variant: frozen, it would measure a reformulation that never runs.
    if (model.model === "simulated") return fail(2, "the reformulation model is the simulated one");
    const out = await writeVariants(async () => model, items, stored, maxCalls);
    console.error(
      `variants: planned ${out.planned}, written ${out.written}, none ${out.none}, failed ${out.failed}`,
    );
    console.log(JSON.stringify(out.stored));
    return 0;
  }

  const found = machine
    ? { resolved: machine, unresolved: [], documents: 0, fragments: 0 }
    : await resolveItems(db, project, items);
  if (phase === "check" && set) {
    const index = await indexStatus(service, project);
    console.log(
      `machine set (indicative): passages drawn ${set.drawn}, questions ${set.items.length}, without a question ${set.without_question}`,
    );
    console.log(
      `vector index: ${index.points} points for ${index.fragments} indexed fragments (contract, change orders, reference texts)`,
    );
    return index.points === index.fragments ? 0 : 3;
  }
  if (phase === "check") {
    const comments = await db
      .from("comment")
      .select("id", { count: "exact", head: true })
      .eq("project_id", project);
    const index = await indexStatus(service, project);
    console.log(`project: documents ${found.documents}, fragments ${found.fragments}`);
    console.log(
      `client remarks in the project: ${comments.count ?? 0} (hybrid also changes their reply proposals; not measured here)`,
    );
    console.log(
      `sheet: questions ${items.length + rejects.length}, ready ${found.resolved.length}, incomplete ${rejects.length}, location not found ${found.unresolved.length}`,
    );
    for (const r of rejects) console.log(`  row ${r.row}: ${r.reason}`);
    for (const u of found.unresolved)
      console.log(
        `  row ${u.row}, location ${u.location}: ${u.reason === "file" ? "no document of that name" : "no passage at that page, article or row"}`,
      );
    console.log(
      `vector index: ${index.points} points for ${index.fragments} indexed fragments (contract, change orders, reference texts)`,
    );
    if (rejects.length > 0 || found.unresolved.length > 0) return 1;
    return index.points === index.fragments ? 0 : 3;
  }

  if (rejects.length > 0 || found.unresolved.length > 0)
    return fail(1, "the sheet is not ready: run the check phase");
  const index = await indexStatus(service, project);
  if (index.points !== index.fragments) return fail(3, "the vector index is not complete");
  const figures = await measureQuestions(db, project, found.resolved, stored);
  console.log(
    set
      ? `question set: machine-written (seed ${set.seed}, ${set.model}), INDICATIVE, not a person's wording`
      : "question set: the person's sheet",
  );
  for (const line of formatFigures(figures)) console.log(line);
  return figures.repeatIdentical.fullText === figures.items &&
    figures.repeatIdentical.hybrid === figures.items
    ? 0
    : 2;
}

main()
  .then((code) => process.exit(code))
  .catch((error: Error) => {
    if (error instanceof FallbackError) fail(2, error.message);
    if (error instanceof QuestionsInputError) fail(2, error.message);
    // An unexpected error: never its message, which might quote the deployment's content.
    const [first, ...rest] = describeUnexpected(error);
    console.error(`measure-questions: ${first}`);
    for (const line of rest) console.error(line);
    process.exit(2);
  });
