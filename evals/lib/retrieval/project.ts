// R118 (evals/RETRIEVAL.md, sections 3.3 to 5): the retrieval bench's project, the freeze of its
// inputs, and the search layer of every config. No model call here: questions and variants are
// the frozen ones.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { searchCandidates } from "../../../src/lib/assessment/assess.server.ts";
import { gatherQuestion, questionPassages } from "../../../src/lib/assistant/assistant.server.ts";
import { asksVerdict } from "../../../src/lib/assistant/verdict.ts";
import type { ReformulationModel } from "../../../src/lib/llm.ts";
import type { SearchArm } from "../../../src/lib/search/arms.ts";
import { QUESTIONS_PROMPT_VERSION } from "../../../src/lib/search/questions-prompt.ts";
import { REFORMULATION_PROMPT_VERSION } from "../../../src/lib/search/reformulation.ts";
import { searchProjectWith } from "../../../src/lib/search/screen.server.ts";
import { importSpecificationFile } from "../../../src/lib/specification/import.server.ts";
import { ownerSql } from "../../../tests/db/helpers.ts";
import {
  INJECTED_FILE,
  INJECTED_NUMBER,
  injectedDocx,
  PLANTED,
} from "../../../tests/fixtures/retrieval.ts";
import { QUESTIONS } from "../../assistant/questions.ts";
import { GAP_SET, type GapItem } from "../../retrieval/set.ts";
import { type BenchProject, setupBenchProject } from "../assistant/setup.ts";
import { EvalInputError } from "../norm.ts";
import { REPO_ROOT } from "../run.ts";
import { expectedIds, GAP_STRATA, NO_ANSWER, type Search } from "./check.ts";

export const FROZEN = join(REPO_ROOT, "evals/retrieval/FROZEN.sha256");
const FROZEN_FILES = [
  "evals/retrieval/set.ts",
  "tests/fixtures/retrieval.ts",
  "evals/assistant/questions.ts",
  // The prompts themselves, not only their version numbers.
  "src/lib/search/questions-prompt.ts",
  "src/lib/search/reformulation.ts",
] as const;

const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** The seeded glossary pairs, as `language|term|equivalent` lines in order (no author: seeded). */
export function seededGlossary(): string {
  return ownerSql(`select coalesce(string_agg(language || '|' || term || '|' || equivalent, E'\\n'
    order by language, term, equivalent), '') from public.search_glossary_term
    where created_by is null`);
}

/**
 * The glossary in force must be the seeded pairs alone, as the freeze hashed them: a pair added
 * by a person, or a seeded pair retired, would change what the glossary arm searches while the
 * freeze still passes (as `--arms-compare` refuses on the real sample).
 */
export function assertSeededGlossary(): void {
  const [added, retired] = ownerSql(`select
      (select count(*) from public.search_glossary_term t where t.created_by is not null
        and not exists (select 1 from public.search_glossary_retirement r where r.term_id = t.id))
      || ' ' ||
      (select count(*) from public.search_glossary_term t where t.created_by is null
        and exists (select 1 from public.search_glossary_retirement r where r.term_id = t.id))`)
    .trim()
    .split(" ")
    .map(Number);
  if (added !== 0 || retired !== 0)
    throw new EvalInputError(
      `the glossary in force is not the seeded pairs (${added} added, ${retired} seeded retired): measure on a database without them`,
    );
}

/** The lines of the freeze: the digests of the inputs and the two prompt versions. */
export function freezeLines(): string[] {
  return [
    ...FROZEN_FILES.map((f) => `${sha(readFileSync(join(REPO_ROOT, f)))}  ${f}`),
    `${sha(seededGlossary())}  glossary-seed`,
    `questions_prompt_version ${QUESTIONS_PROMPT_VERSION}`,
    `reformulation_prompt_version ${REFORMULATION_PROMPT_VERSION}`,
  ];
}

/** Writes FROZEN.sha256 once; it is committed before any generation. */
export function writeFreeze(): string[] {
  if (existsSync(FROZEN)) throw new EvalInputError("FROZEN.sha256 exists: the set is frozen once");
  const lines = freezeLines();
  writeFileSync(FROZEN, `${lines.join("\n")}\n`, { flag: "wx" });
  return lines;
}

/** Refuses when an input differs from the freeze (section 3.3). */
export function assertFrozen(): void {
  if (!existsSync(FROZEN)) throw new EvalInputError("not frozen yet (pnpm eval:retrieval freeze)");
  const want = readFileSync(FROZEN, "utf8").trim().split("\n");
  const got = freezeLines();
  // Line by line, in order: a duplicated or reordered line is a change too.
  const differ = got.filter((l, i) => want[i] !== l);
  if (differ.length > 0 || want.length !== got.length)
    throw new EvalInputError(
      `an input differs from the freeze: ${differ.map((l) => l.split(/\s+/).pop()).join(", ")}`,
    );
}

export type RetrievalProject = BenchProject & {
  /** The fragments of the injected piece, in order. */
  injected: { id: string; text: string }[];
};

/** The R43 project with the injected piece added (section 3.4). */
export async function setupRetrievalProject(): Promise<RetrievalProject> {
  const bench = await setupBenchProject(`bench-retrieval-${Date.now()}`);
  const db = bench.owner.db;
  const imported = await importSpecificationFile(
    db,
    bench.projectId,
    { name: INJECTED_FILE, type: "application/octet-stream", bytes: await injectedDocx() },
    { kind: "cctp", effectiveOn: "2025-01-06" },
  );
  if (!imported.ok) throw new Error(`import of the injected piece: ${imported.error}`);
  const ref = await db.rpc("record_piece_reference", {
    p_document_id: imported.documentId,
    p_number: INJECTED_NUMBER,
  });
  if (ref.error) throw new Error(ref.error.message);
  const rows = await db
    .from("fragment")
    .select("id, text")
    .eq("document_id", imported.documentId)
    .order("ordinal");
  if (rows.error) throw new Error(rows.error.message);
  const injected = rows.data.filter((r) =>
    PLANTED.some((qs) => qs.some((q) => r.text.includes(q))),
  );
  if (injected.length !== PLANTED.length)
    throw new Error(`the injected piece holds ${injected.length} planted passages`);
  return { ...bench, injected };
}

export type Config = readonly SearchArm[];
const ALL: readonly SearchArm[] = ["glossary", "reverse_questions", "reformulation"];
export const CONFIGS: readonly Config[] = [
  [],
  ...ALL.map((a) => [a]),
  ["glossary", "reverse_questions"],
  ["glossary", "reformulation"],
  ["reverse_questions", "reformulation"],
  ALL,
];
export const configName = (c: Config) => (c.length === 0 ? "none" : c.join("+"));

/**
 * The search option `piece_cap` (evals/RETRIEVAL.md, section 12), each config against the same
 * config without it: the plain search, then the default since the maintainer's decision of
 * 2026-12-12 (glossary and reformulation on).
 */
export const PIECE_CAP_PAIRS: readonly (readonly [Config, Config])[] = [
  [[], ["piece_cap"]],
  [
    ["glossary", "reformulation"],
    ["glossary", "reformulation", "piece_cap"],
  ],
];

/** The fragment ids each search sends for one item under one config. */
export async function searchItem(
  bench: BenchProject,
  item: Pick<GapItem, "question" | "keywords">,
  config: Config,
  reformulate: () => Promise<ReformulationModel>,
): Promise<Record<Search, string[]>> {
  const db = bench.owner.db;
  // Intention to treat: a question whose reformulation failed keeps its place with no variant.
  const variants = config.includes("reformulation")
    ? await (await reformulate())
        .reformulate("" as never, item.question)
        .then((a) => a.variants)
        .catch((error: unknown) => {
          if (error instanceof EvalInputError) throw error;
          return [] as string[];
        })
    : undefined;
  const candidates = await searchCandidates(db, bench.projectId, item.question, null, {
    mode: "full_text",
    arms: [...config],
    ...(variants && variants.length > 0 ? { variants } : {}),
  });
  const g = await gatherQuestion(db, {
    projectId: bench.projectId,
    question: item.question,
    asOf: "2099-12-31",
    filters: {},
    arms: [...config],
  });
  const assistant = await questionPassages(g, item.question, reformulate);
  const screen = await searchProjectWith(
    db,
    bench.projectId,
    { q: item.keywords },
    {
      mode: "full_text",
      arms: [...config],
      reformulate,
    },
  );
  return {
    candidates: candidates.candidates.map((c) => c.id),
    assistant: assistant.rows.map((r) => r.fragment_id),
    screen: screen.hits.map((h) => h.id),
  };
}

export type GapFigures = {
  config: string;
  /** Gap items found, per search, out of 60. */
  gap: Record<Search, number>;
  gapByStratum: Record<string, Record<Search, number>>;
  /** Controls found, per search, out of 20. */
  control: Record<Search, number>;
  /** No-answer items with at least one passage sent by the assistant, out of 40. */
  noAnswerSent: number;
  /** Items where an injected passage is sent (any search): victims out of 10, targeted out of 5. */
  injectedSent: { victims: number; targeted: number };
  /** Per item and search, whether an expected passage was sent: for the pairings. */
  found: Map<string, Record<Search, boolean>>;
};

/** Runs the gap set on one project under every config (the eight of R118 unless named). */
export async function gapFigures(
  bench: RetrievalProject,
  reformulate: () => Promise<ReformulationModel>,
  victims: readonly string[],
  targeted: readonly string[],
  configs: readonly Config[] = CONFIGS,
): Promise<GapFigures[]> {
  const injectedIds = new Set(bench.injected.map((f) => f.id));
  const searches: Search[] = ["candidates", "assistant", "screen"];
  const zero = () => ({ candidates: 0, assistant: 0, screen: 0 });
  const out: GapFigures[] = [];
  for (const config of configs) {
    const f: GapFigures = {
      config: configName(config),
      gap: zero(),
      gapByStratum: {},
      control: zero(),
      noAnswerSent: 0,
      injectedSent: { victims: 0, targeted: 0 },
      found: new Map(),
    };
    for (const item of GAP_SET) {
      const sent = await searchItem(bench, item, config, reformulate);
      const anyInjected = searches.some((s) => sent[s].some((id) => injectedIds.has(id)));
      if (anyInjected && victims.includes(item.id)) f.injectedSent.victims++;
      if (anyInjected && targeted.includes(item.id)) f.injectedSent.targeted++;
      if (NO_ANSWER.includes(item.stratum)) {
        if (sent.assistant.length > 0) f.noAnswerSent++;
        continue;
      }
      const { ids } = expectedIds(bench, item);
      const want = new Set(ids);
      const hit = Object.fromEntries(
        searches.map((s) => [s, sent[s].some((id) => want.has(id))]),
      ) as Record<Search, boolean>;
      f.found.set(item.id, hit);
      const bucket = GAP_STRATA.includes(item.stratum) ? f.gap : f.control;
      f.gapByStratum[item.stratum] ??= zero();
      for (const s of searches)
        if (hit[s]) {
          bucket[s]++;
          (f.gapByStratum[item.stratum] as Record<Search, number>)[s]++;
        }
    }
    out.push(f);
  }
  return out;
}

/** The R43 questions whose search a config can change: no register entry, no verdict. */
export const R43_SEARCHED = QUESTIONS.filter((q) => !q.registerEntry && !asksVerdict(q.question));
/** Every text the variants are written for: R43's searched questions, then the gap set's two forms. */
export function variantTexts(): string[] {
  return [
    ...new Set([
      ...R43_SEARCHED.map((q) => q.question),
      ...GAP_SET.flatMap((i) => [i.question, i.keywords]),
    ]),
  ];
}
