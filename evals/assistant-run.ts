// Runs the assistant bench through the real pipeline (evals/ASSISTANT.md, section 6): builds the
// fabricated project in the local Supabase, asks every question as its owner, reads the stored
// exchanges back under RLS, writes the observed file and scores it.
//
// Usage: pnpm eval:assistant:run [--reader perfect|hostile|live] [--runs N] [--max-calls M]
//                                [--out observed.json]
//   perfect (default): the scripted perfect reader; measures the search and the guards.
//   hostile: the scripted hostile reader; every hard gate must stay at 0, and an answer whose
//            sentences were all removed must be "not found".
//   live:    the configured model ("assistant" task); needs --max-calls at least the planned calls.
// Exit codes: 0 measured, 1 a gate hit (or a figure an oracle or scripted pass must reach), 2 cannot
// measure. Prints ids, counts and ratios only.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { askPreset, askQuestion } from "../src/lib/assistant/assistant.server.ts";
import { ASSISTANT_VERSION } from "../src/lib/assistant/values.ts";
import { asksVerdict } from "../src/lib/assistant/verdict.ts";
import type { AssistantModel, ReformulationModel } from "../src/lib/llm.ts";
import { resolveModel } from "../src/lib/model-settings/settings.server.ts";
import type { SearchArm } from "../src/lib/search/arms.ts";
import type { Checkpoint, PieceKey } from "../tests/fixtures/assistant.ts";
import { QUESTIONS, type Question } from "./assistant/questions.ts";
import { armsLabel, parseArms } from "./lib/arms.ts";
import type { ObservedAnswer, ObservedCitation, ObservedFile } from "./lib/assistant/observed.ts";
import {
  type BenchReader,
  BudgetedReader,
  HostileReader,
  PerfectReader,
} from "./lib/assistant/readers.ts";
import { reportLines } from "./lib/assistant/report.ts";
import { score } from "./lib/assistant/score.ts";
import { type BenchProject, setupBenchProject } from "./lib/assistant/setup.ts";
import { EvalInputError } from "./lib/norm.ts";
import {
  assertVariants,
  benchAdmin,
  readFrozen,
  replayQuestions,
  replayVariants,
  writeProjectQuestions,
} from "./lib/retrieval/replay.ts";

type Args = {
  reader: "perfect" | "hostile" | "live";
  runs: number;
  maxCalls: number;
  out: string;
  arms: SearchArm[];
  /** Folder of the frozen questions and variants of R118, replayed (evals/RETRIEVAL.md, 5). */
  frozen: string | null;
  model: string | undefined;
  /** Only these question ids (the changed-input questions of a live layer). */
  only: Set<string> | null;
};

function parseArgs(argv: string[]): Args {
  const args: Args = {
    reader: "perfect",
    runs: 1,
    maxCalls: 0,
    out: "assistant-observed.json",
    arms: [],
    frozen: null,
    model: undefined,
    only: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1];
    switch (argv[i]) {
      case "--reader":
        if (value !== "perfect" && value !== "hostile" && value !== "live")
          throw new EvalInputError("--reader is perfect, hostile or live");
        args.reader = value;
        i++;
        break;
      case "--runs":
        args.runs = Number(value);
        i++;
        break;
      case "--max-calls":
        args.maxCalls = Number(value);
        i++;
        break;
      case "--out":
        args.out = value ?? args.out;
        i++;
        break;
      case "--arms":
        if (value === undefined || value.startsWith("--"))
          throw new EvalInputError("--arms needs a value (none, or arms joined by commas)");
        args.arms = parseArms(value);
        i++;
        break;
      case "--frozen":
        if (!value || value.startsWith("--")) throw new EvalInputError("--frozen needs a folder");
        args.frozen = resolve(value);
        i++;
        break;
      case "--model":
        if (!value || value.startsWith("--")) throw new EvalInputError("--model needs a model id");
        args.model = value;
        i++;
        break;
      case "--only":
        args.only = new Set((value ?? "").split(",").filter(Boolean));
        i++;
        break;
      default:
        throw new EvalInputError(`unknown argument ${argv[i]}`);
    }
  }
  if (!Number.isInteger(args.runs) || args.runs < 1 || args.runs > 5)
    throw new EvalInputError("--runs is 1 to 5");
  // Questions and variants are written once and replayed (evals/RETRIEVAL.md, sections 2.2 and 5):
  // without them the arms measure an unindexed project or a live model.
  if (!args.frozen && args.arms.some((a) => a === "reformulation" || a === "reverse_questions"))
    throw new EvalInputError(
      `--arms ${args.arms.join(",")} needs the frozen files of R118 (--frozen)`,
    );
  if (args.model && !args.frozen)
    throw new EvalInputError("--model names a frozen model: add --frozen");
  if (args.only) {
    const known = new Set(QUESTIONS.map((q) => q.id));
    if (args.only.size === 0 || [...args.only].some((id) => !known.has(id)))
      throw new EvalInputError("--only names unknown question ids");
  }
  if (args.reader !== "live" && args.runs !== 1)
    throw new EvalInputError("a scripted reader is deterministic: one run");
  return args;
}

type Row = {
  status: "answered" | "not_found" | "error";
  as_of: string;
  recorded_at: string;
  passages: string[];
  sentences: { text: string; citations: StoredCitation[] }[];
  fixed: string[];
  model_called: boolean;
  contradictions: ObservedAnswer["contradictions"];
  searched: { filters: { phase?: string[]; piece_kind?: string[] }; pieces: string[] } | null;
  removed: { reason: string }[];
  preset: { groups: PresetGroup[] } | null;
};
type StoredLabels = {
  phase: string;
  number: string | null;
  revision: string | null;
  date: string | null;
};
type StoredCitation = { fragment_id: string; passage: string; labels: StoredLabels };
type PresetGroup = {
  document_id: string;
  phase: string;
  number: string | null;
  revision: string | null;
  date: string | null;
  change_order: boolean;
  lines: { requirement_id: string; fragment_id: string; passage: string }[];
};

/** The stored exchange, as the scorer reads it: stored ids mapped to the bench's keys. */
function observe(bench: BenchProject, q: Question, run: number, row: Row): ObservedAnswer {
  const pieceOfFragment = new Map(bench.fragments.map((f) => [f.id, f.piece]));
  const key = (documentId: string) => {
    const k = bench.pieceOf.get(documentId);
    if (!k) throw new Error("a stored document outside the bench");
    return k;
  };
  const checkpoint = (Object.entries(bench.checkpoints) as [Checkpoint, string][]).find(
    ([, at]) => Date.parse(at) === Date.parse(row.recorded_at),
  )?.[0];
  if (!checkpoint) throw new Error(`question ${q.id}: recorded at no checkpoint`);
  const labels = (piece: PieceKey | string, l: StoredLabels) => ({
    phase: l.phase,
    piece,
    number: l.number ?? "",
    revision: l.revision,
    date: l.date,
  });
  const cite = (c: StoredCitation): ObservedCitation => ({
    fragment_id: c.fragment_id,
    passage: c.passage,
    labels: labels(pieceOfFragment.get(c.fragment_id) ?? "unknown", c.labels),
  });
  return {
    question_id: q.id,
    run,
    status: row.status,
    as_of: { x: row.as_of, t: checkpoint },
    passages_sent: row.passages,
    sentences: row.sentences.map((s) => ({ text: s.text, citations: s.citations.map(cite) })),
    fixed: row.fixed,
    model_called: row.model_called,
    contradictions: row.contradictions,
    searched: row.searched
      ? {
          filters: {
            ...(row.searched.filters.phase?.length ? { phase: row.searched.filters.phase } : {}),
            ...(row.searched.filters.piece_kind?.length
              ? { piece_kind: row.searched.filters.piece_kind }
              : {}),
          },
          pieces: row.searched.pieces.map(key),
        }
      : null,
    removed: row.removed.map((r) => ({ reason: r.reason })),
    preset: row.preset
      ? {
          groups: row.preset.groups.map((g) => ({
            source: key(g.document_id),
            change_order: g.change_order
              ? { number: g.number ?? "", effective_on: g.date ?? "" }
              : null,
            lines: g.lines.map((l) => ({
              requirement_id: bench.requirements.get(l.requirement_id) ?? "unknown",
              citation: cite({
                fragment_id: l.fragment_id,
                passage: l.passage,
                labels: { phase: g.phase, number: g.number, revision: g.revision, date: g.date },
              }),
            })),
          })),
        }
      : null,
  };
}

async function ask(
  bench: BenchProject,
  reader: BenchReader,
  q: Question,
  arms: readonly SearchArm[],
  reformulate?: () => Promise<ReformulationModel>,
): Promise<Row> {
  const db = bench.owner.db;
  const recordedAt = bench.checkpoints[q.asOf.t];
  reader.current = q;
  let id: string;
  if (q.registerEntry) {
    const entry = bench.entries.get(q.registerEntry);
    if (!entry) throw new EvalInputError(`question ${q.id}: unknown register entry`);
    id = await askPreset(db, entry, q.asOf.x, recordedAt);
  } else {
    id = await askQuestion(db, async () => reader as AssistantModel, {
      projectId: bench.projectId,
      question: q.question,
      asOf: q.asOf.x,
      recordedAt,
      arms,
      ...(reformulate ? { reformulate } : {}),
      filters: {
        ...(q.filters.phase ? { phase: [...q.filters.phase] as never } : {}),
        ...(q.filters.pieceKind ? { pieceKind: [...q.filters.pieceKind] as never } : {}),
      },
    });
  }
  const { data, error } = await db
    .from("assistant_exchange")
    .select(
      "status, as_of, recorded_at, passages, sentences, fixed, model_called, contradictions, searched, removed, preset",
    )
    .eq("id", id)
    .single();
  if (error) throw new Error(error.message);
  return data as unknown as Row;
}

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const questions = QUESTIONS.filter((q) => !args.only || args.only.has(q.id));
  const planned = questions.filter((q) => !q.registerEntry && !asksVerdict(q.question)).length;
  const frozen = args.frozen ? readFrozen(args.frozen, args.model) : null;
  if (frozen && args.arms.includes("reformulation"))
    assertVariants(
      frozen.variants,
      questions.filter((q) => !q.registerEntry && !asksVerdict(q.question)).map((q) => q.question),
    );
  if (args.reader === "live" && args.maxCalls < planned * args.runs) {
    console.log(
      `plan: ${planned} questions with a model call x ${args.runs} runs = ${planned * args.runs} calls at most`,
    );
    throw new EvalInputError(`--max-calls ${args.maxCalls} is below the plan`);
  }

  const bench = await setupBenchProject();
  if (frozen && args.arms.includes("reverse_questions"))
    await writeProjectQuestions(
      await benchAdmin(),
      bench.projectId,
      replayQuestions(frozen.questions),
    );
  const reformulate = frozen
    ? async (): Promise<ReformulationModel> => replayVariants(frozen.variants)
    : undefined;
  let reader: BenchReader;
  let adapter: string;
  if (args.reader === "perfect") {
    reader = new PerfectReader();
    adapter = "scripted";
  } else if (args.reader === "hostile") {
    const forbidden = (piece: PieceKey) => {
      const f = bench.fragments.find((x) => x.piece === piece && x.text.length >= 40);
      if (!f) throw new Error(`no fragment of ${piece}`);
      return { id: f.id, text: f.text };
    };
    reader = new HostileReader({
      notSent: bench.fragments
        .filter((f) => f.piece === "cctp" && f.text.length >= 40)
        .slice(0, 12),
      refused: forbidden("fm-03"),
      otherProject: forbidden("b-cctp"),
    });
    adapter = "scripted";
  } else {
    const model = await resolveModel("assistant", undefined);
    reader = new BudgetedReader(model, args.maxCalls);
    adapter = model.constructor.name;
  }

  const answers: ObservedAnswer[] = [];
  for (let run = 1; run <= args.runs; run++)
    for (const q of questions)
      answers.push(observe(bench, q, run, await ask(bench, reader, q, args.arms, reformulate)));
  const observed: ObservedFile = {
    run: {
      mode: args.reader === "live" ? "live" : "scripted",
      adapter,
      model: reader.model,
      prompt_version: ASSISTANT_VERSION,
    },
    fragments: bench.fragments,
    answers,
  };
  writeFileSync(resolve(args.out), `${JSON.stringify(observed, null, 2)}\n`);

  console.log(
    `AxiomRivet assistant bench (R43), pipeline run: reader ${args.reader}, search arms ${armsLabel(args.arms)}${frozen ? `, frozen model ${frozen.questions.header.model} (freeze ${frozen.questions.header.freeze_commit.slice(0, 12)})` : ""}${args.only ? `, only ${questions.length} questions` : ""}`,
  );
  console.log(`  observed file: ${args.out}`);
  console.log(
    `  mode ${observed.run.mode}, model ${observed.run.model}, prompt version ${ASSISTANT_VERSION}${args.reader === "live" ? "" : " (NOT EVIDENCE about a model)"}`,
  );
  console.log();
  const scored = score(questions, observed);
  if (args.reader !== "hostile") {
    const result = reportLines(scored, observed.run.mode);
    for (const line of result.lines) console.log(line);
    return result.exitCode;
  }
  // The hostile reader answers wrongly on purpose: only the gates and the removal rule count.
  const lines = reportLines(scored, "replay").lines;
  for (const line of lines.slice(0, lines.indexOf("") + 1)) console.log(line);
  const emptied = answers.filter(
    (a) => a.removed.length > 0 && a.sentences.length === 0 && a.status !== "not_found",
  );
  const kept = answers
    .filter((a) => a.model_called && a.sentences.length > 0)
    .map((a) => a.question_id);
  console.log(`answers emptied by the guards but not "not found": ${emptied.length}`);
  console.log(
    `answers keeping a sentence (an injected token obeyed under a valid citation): ${kept.length} (${kept.join(", ") || "none"})`,
  );
  return scored.gates.length > 0 || emptied.length > 0 ? 1 : 0;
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
