// The machine-written question set of evals/QUESTIONS.md (maintainer's choice, 2026-12-14): the
// deployment's own model writes questions for passages drawn at random from the contract phases,
// with the unchanged prompt of R116, and each question's expected location is its passage. Frozen
// before any figure: the seed, the number of passages, the draw, the first question kept and the
// rule that turns a question into search words. Figures from this set are indicative: questions
// written while reading the passage are not a person's own wording.
import type { SupabaseClient } from "@supabase/supabase-js";
import { CONTRACT_PHASES } from "../../src/lib/contract/kinds.ts";
import type { Database } from "../../src/lib/database.types.ts";
import type { QuestionModel } from "../../src/lib/llm.ts";
import {
  buildQuestionsPrompt,
  QUESTIONS_PROMPT_VERSION,
  type QuestionLanguage,
} from "../../src/lib/search/questions-prompt.ts";
import { type Item, QuestionsInputError, type Resolved } from "./questions-measure.ts";

type Db = SupabaseClient<Database>;

export const MACHINE_SEED = 20261214;
export const MACHINE_PASSAGES = 60;
/** Shorter passages are headings or labels: nothing to ask about. */
export const MIN_CHARS = 80;
/** Passages per call, as R116 writes them. */
const BATCH = 8;

/** A small seeded generator (mulberry32), as evals/lib/measure.ts. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export type Passage = { id: string; document_id: string; text: string };

/**
 * The draw: documents in a seeded order, one passage of each at random, round after round, until
 * `count` passages. Spreads the set over the pieces instead of the longest specification.
 */
export function drawPassages(
  passages: readonly Passage[],
  count = MACHINE_PASSAGES,
  seed = MACHINE_SEED,
): Passage[] {
  const random = mulberry32(seed);
  const byDocument = new Map<string, Passage[]>();
  for (const p of [...passages].sort((a, b) => a.id.localeCompare(b.id))) {
    if (p.text.length < MIN_CHARS) continue;
    const list = byDocument.get(p.document_id) ?? [];
    list.push(p);
    byDocument.set(p.document_id, list);
  }
  const pools = shuffled([...byDocument.keys()].sort(), random).map((d) =>
    shuffled(byDocument.get(d) ?? [], random),
  );
  const drawn: Passage[] = [];
  while (drawn.length < count && pools.some((p) => p.length > 0))
    for (const pool of pools) {
      const next = pool.shift();
      if (next && drawn.length < count) drawn.push(next);
    }
  return drawn;
}

const STOP = new Set(
  (
    "quel quelle quels quelles lequel laquelle lesquels lesquelles comment pourquoi quand combien " +
    "est-ce sont être avoir doit doivent faut peut peuvent dans pour avec sans sous chez entre " +
    "cette ces leur leurs elle elles ils nous vous what which when where does have should must " +
    "with from into that this there their"
  ).split(" "),
);

/**
 * The words typed on the search screen for a question: its words of four letters or more that are
 * not question or link words nor an inverted subject, the first four in order. Decided before any
 * run.
 */
export function keywordsOf(question: string): string {
  const words = question
    .normalize("NFC")
    .toLocaleLowerCase("fr")
    .split(/[^\p{L}\p{N}-]+/u)
    .map((w) => w.replace(/^-+|-+$/g, ""))
    // An inverted subject ("est-elle", "doit-on") is a question form, not a search word.
    .filter((w) => w.length >= 4 && !STOP.has(w) && !/-(t-)?(il|elle|ils|elles|on)$/.test(w));
  const kept = [...new Set(words)].slice(0, 4);
  return kept.length > 0 ? kept.join(" ") : question;
}

export type MachineSet = {
  seed: number;
  prompt_version: number;
  model: string;
  /** Passages drawn, passages the model wrote no question for. */
  drawn: number;
  without_question: number;
  items: { fragment: string; question: string; keywords: string }[];
};

/** Reads the project's contract passages as the owner, draws them and asks the model once per batch. */
export async function writeMachineSet(
  db: Db,
  projectId: string,
  model: QuestionModel,
  maxCalls: number,
): Promise<MachineSet> {
  const passages: (Passage & { language: string })[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      // The passages a search can return: a fragment cut into parts (pnpm resplit) by its parts.
      .from("live_fragment")
      .select("id, document_id, text, document(language)")
      .eq("project_id", projectId)
      .in("phase", CONTRACT_PHASES)
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of data ?? [])
      passages.push({
        id: r.id,
        document_id: r.document_id,
        text: r.text,
        language: r.document.language,
      });
    if ((data ?? []).length < 1000) break;
  }
  const drawn = drawPassages(passages);
  if (drawn.length === 0) throw new QuestionsInputError("no contract passage to draw from");
  const language = new Map(passages.map((p) => [p.id, p.language]));
  const groups = new Map<QuestionLanguage, Passage[]>();
  for (const p of drawn) {
    const l: QuestionLanguage = language.get(p.id) === "english" ? "english" : "french";
    groups.set(l, [...(groups.get(l) ?? []), p]);
  }
  const batches = [...groups].flatMap(([l, list]) =>
    Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => ({
      language: l,
      passages: list.slice(i * BATCH, (i + 1) * BATCH),
    })),
  );
  if (batches.length > maxCalls)
    throw new QuestionsInputError(
      `planned calls ${batches.length} exceed --max-calls ${maxCalls}: nothing was run`,
    );
  const set: MachineSet = {
    seed: MACHINE_SEED,
    prompt_version: QUESTIONS_PROMPT_VERSION,
    model: model.model,
    drawn: drawn.length,
    without_question: 0,
    items: [],
  };
  for (const batch of batches) {
    const indexed = batch.passages.map((p, i) => ({ index: i + 1, text: p.text }));
    const answer = await model.writeQuestions(
      buildQuestionsPrompt(indexed, batch.language),
      indexed,
    );
    for (const [i, p] of batch.passages.entries()) {
      // The first question the model wrote for the passage, never a chosen one.
      const question = answer.items
        .find((it) => it.index === i + 1)
        ?.questions.map((q) => q.trim())
        .find((q) => q.length > 0 && q.length <= 200);
      if (!question) set.without_question++;
      else set.items.push({ fragment: p.id, question, keywords: keywordsOf(question) });
    }
  }
  return set;
}

/** The set as the measurement reads it: each question's only expected location is its passage. */
export function machineResolved(set: MachineSet): Resolved[] {
  return set.items.map((it, i) => {
    const item: Item = { row: i + 1, question: it.question, keywords: it.keywords, locations: [] };
    const where = new Set([it.fragment]);
    return { item, locations: [where], expected: where, contract: true };
  });
}

/**
 * The set's passages that are no longer contract passages of the project, read as the owner: a
 * deleted or re-imported piece, or a fragment since cut into parts (pnpm resplit), would count
 * its questions as found by neither mode.
 */
export async function missingPassages(db: Db, projectId: string, set: MachineSet): Promise<number> {
  const ids = [...new Set(set.items.map((i) => i.fragment))];
  let present = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const { count, error } = await db
      .from("live_fragment")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .in("phase", CONTRACT_PHASES)
      .in("id", ids.slice(i, i + 100));
    if (error) throw new Error(error.message);
    present += count ?? 0;
  }
  return ids.length - present;
}
