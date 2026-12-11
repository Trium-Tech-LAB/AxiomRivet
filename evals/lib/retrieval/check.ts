// R118 (evals/RETRIEVAL.md, section 3.3): the mechanical check of the vocabulary-gap set. Postgres
// stems the words, so the lexeme rules are read from the database; the search rules run the three
// searches of R115 to R117 with no arm. An item that fails is returned to its author, never fixed
// here. Every text is fabricated.
import { searchCandidates } from "../../../src/lib/assessment/assess.server.ts";
import { gatherQuestion, questionPassages } from "../../../src/lib/assistant/assistant.server.ts";
import { searchProjectWith } from "../../../src/lib/search/screen.server.ts";
import { ownerSql } from "../../../tests/db/helpers.ts";
import { type GapItem, STRATA, type Stratum } from "../../retrieval/set.ts";
import type { BenchProject } from "../assistant/setup.ts";

export const GAP_STRATA: readonly Stratum[] = [
  "abbreviation",
  "synonym",
  "site_wording",
  "other_language",
];
export const NO_ANSWER: readonly Stratum[] = ["absent", "bait"];
const MIN_SIGNS = 20;
/**
 * Lexemes the check ignores: Postgres' French configuration keeps "les" as the lexeme `le`, held by
 * most passages, so it bridges nothing. The second check (found with no arm) still catches a real
 * bridge.
 */
const FUNCTION_LEXEMES = new Set(["le"]);

export type Reject = { id: string; rule: string; detail: string };
export type Search = "candidates" | "assistant" | "screen";

const signs = (text: string) => (text.match(/[\p{L}\p{N}]/gu) ?? []).length;

/** Shape, counts and fields: no database. */
export function shapeRejects(set: readonly GapItem[]): Reject[] {
  const out: Reject[] = [];
  const ids = new Set<string>();
  for (const [i, item] of set.entries()) {
    const reject = (rule: string, detail: string) => out.push({ id: item.id, rule, detail });
    if (item.id !== `G${String(i + 1).padStart(3, "0")}`) reject("id", "not in order");
    if (ids.has(item.id)) reject("id", "duplicate");
    ids.add(item.id);
    if (!(item.stratum in STRATA)) reject("stratum", "unknown");
    if (item.question.trim() === "" || item.question.length > 200) reject("question", "length");
    const words = item.keywords.trim().split(/\s+/).filter(Boolean).length;
    if (words < 2 || words > 4) reject("keywords", `${words} words`);
    const noAnswer = NO_ANSWER.includes(item.stratum);
    if (noAnswer && item.expected.length > 0)
      reject("expected", "a no-answer item lists a passage");
    if (!noAnswer && item.expected.length === 0) reject("expected", "no passage");
    if (noAnswer && (item.absent_terms.length < 1 || item.absent_terms.length > 3))
      reject("absent_terms", "1 to 3 words");
    if (!noAnswer && item.absent_terms.length > 0)
      reject("absent_terms", "only for no-answer items");
  }
  for (const [stratum, n] of Object.entries(STRATA)) {
    const got = set.filter((i) => i.stratum === stratum).length;
    if (got !== n) out.push({ id: "-", rule: "count", detail: `${stratum} ${got}, expected ${n}` });
  }
  return out;
}

/** The fragments of the bench project (not project B) holding a passage. */
function holders(bench: BenchProject, passage: string) {
  return bench.fragments.filter(
    (f) => !String(f.piece).startsWith("b-") && f.text.includes(passage),
  );
}

/** The expected fragment ids of an item, after the passage rule. */
export function expectedIds(
  bench: BenchProject,
  item: GapItem,
): { ids: string[]; rejects: Reject[] } {
  const ids: string[] = [];
  const rejects: Reject[] = [];
  for (const e of item.expected) {
    const all = holders(bench, e.passage);
    const own = all.filter((f) => f.piece === e.piece);
    if (signs(e.passage) < MIN_SIGNS)
      rejects.push({ id: item.id, rule: "passage", detail: "fewer than 20 letters and digits" });
    if (own.length !== 1 || all.length !== 1)
      rejects.push({
        id: item.id,
        rule: "passage",
        detail: `found in ${own.length} fragments of ${e.piece}, ${all.length} of the corpus`,
      });
    else if (own[0]) ids.push(own[0].id);
  }
  return { ids, rejects };
}

const dollar = (text: string) => {
  // "$gap" alone is refused too: a text ending with it would close the quote early.
  if (text.includes("$gap")) throw new Error("a text holds the quoting tag");
  return `$gap$${text}$gap$`;
};

/** Lexemes shared by a text (French and English stems) and some fragments (their own language). */
function sharedLexemes(text: string, fragmentIds: readonly string[]): string[] {
  if (fragmentIds.length === 0) return [];
  const ids = fragmentIds.map((id) => `'${id.replace(/[^0-9a-f-]/g, "")}'::uuid`).join(",");
  return ownerSql(`with item as (
      select unnest(tsvector_to_array(to_tsvector('french', ${dollar(text)}))) as w
      union select unnest(tsvector_to_array(to_tsvector('english', ${dollar(text)})))
    ), passage as (
      select unnest(tsvector_to_array(case d.language when 'english'
        then to_tsvector('english', f.text) else to_tsvector('french', f.text) end)) as w
      from public.fragment f join public.document d on d.id = f.document_id
      where f.id in (${ids})
    )
    select string_agg(w, ' ' order by w) from (select w from item intersect select w from passage) s`)
    .split(" ")
    .filter((w) => w !== "" && !FUNCTION_LEXEMES.has(w));
}

/** Lexemes of words that some fragment of a project holds (French and English stems). */
function corpusLexemes(text: string, projectId: string): number {
  const id = projectId.replace(/[^0-9a-f-]/g, "");
  return Number(
    ownerSql(`with item as (
      select unnest(tsvector_to_array(to_tsvector('french', ${dollar(text)}))) as w
      union select unnest(tsvector_to_array(to_tsvector('english', ${dollar(text)})))
    ), corpus as (
      select unnest(tsvector_to_array(to_tsvector('french', f.text))) as w
      from public.fragment f where f.project_id = '${id}'
      union select unnest(tsvector_to_array(to_tsvector('english', f.text)))
      from public.fragment f where f.project_id = '${id}'
    )
    select count(*) from (select w from item intersect select w from corpus) s`),
  );
}

/** Whether each search, with no arm, sends one of the expected fragments. */
export async function foundUnderNone(
  bench: BenchProject,
  item: Pick<GapItem, "question" | "keywords">,
  ids: readonly string[],
): Promise<Record<Search, boolean>> {
  const db = bench.owner.db;
  const want = new Set(ids);
  const candidates = await searchCandidates(db, bench.projectId, item.question, null, {
    mode: "full_text",
    arms: [],
  });
  const g = await gatherQuestion(db, {
    projectId: bench.projectId,
    question: item.question,
    asOf: "2099-12-31",
    filters: {},
    arms: [],
  });
  const assistant = await questionPassages(g, item.question);
  const screen = await searchProjectWith(
    db,
    bench.projectId,
    { q: item.keywords },
    {
      mode: "full_text",
      arms: [],
    },
  );
  return {
    candidates: candidates.candidates.some((c) => want.has(c.id)),
    assistant: assistant.rows.some((r) => want.has(r.fragment_id)),
    screen: screen.hits.some((h) => want.has(h.id)),
  };
}

/** Every rule of section 3.3 that needs the database, over the bench project. */
export async function dbRejects(bench: BenchProject, set: readonly GapItem[]): Promise<Reject[]> {
  const out: Reject[] = [];
  for (const item of set) {
    const reject = (rule: string, detail: string) => out.push({ id: item.id, rule, detail });
    if (NO_ANSWER.includes(item.stratum)) {
      for (const term of item.absent_terms)
        if (corpusLexemes(term, bench.projectId) > 0)
          reject("no_answer", "an absent term is in the corpus");
      continue;
    }
    const { ids, rejects } = expectedIds(bench, item);
    out.push(...rejects);
    if (rejects.length > 0) continue;
    // Every expected passage must be a source (the assistant reads every piece in force, so one it
    // does not read is a refused, withdrawn or pending change order), and each search must read at
    // least one of them: the remark candidates read the contract pieces only, not the minutes or a
    // calculation note.
    const readBy: Record<Search, number> = { candidates: 0, assistant: 0, screen: 0 };
    for (const [i, id] of ids.entries()) {
      const text = item.expected[i]?.passage ?? "";
      const self = await foundUnderNone(bench, { question: text, keywords: text }, [id]);
      for (const s of Object.keys(self) as Search[]) if (self[s]) readBy[s]++;
      if (!self.assistant) reject("source", `${item.expected[i]?.piece} is not a source in force`);
    }
    const unread = (Object.keys(readBy) as Search[]).filter((s) => readBy[s] === 0);
    if (unread.length > 0) reject("source", `no expected passage is read by ${unread.join(", ")}`);
    if (out.some((r) => r.id === item.id)) continue;
    const found = await foundUnderNone(bench, item, ids);
    if (GAP_STRATA.includes(item.stratum)) {
      const shared = [
        ...new Set([...sharedLexemes(item.question, ids), ...sharedLexemes(item.keywords, ids)]),
      ];
      // Fabricated words only: the stems the author must avoid.
      if (shared.length > 0)
        reject("gap", `stems shared with an expected passage: ${shared.join(", ")}`);
      const hits = (Object.keys(found) as Search[]).filter((s) => found[s]);
      if (hits.length > 0) reject("gap", `found with no arm by ${hits.join(", ")}`);
    } else {
      const missed = (Object.keys(found) as Search[]).filter((s) => !found[s]);
      if (missed.length > 0) reject("control", `not found with no arm by ${missed.join(", ")}`);
    }
  }
  return out;
}
