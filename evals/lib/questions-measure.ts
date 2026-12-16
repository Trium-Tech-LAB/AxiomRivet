// Full text against hybrid on a deployment's own documents, with questions a person wrote
// (evals/QUESTIONS.md). Every search runs as the project's owner, through the code the screens
// run; nothing here writes to the database. Only counts and row numbers of the person's sheet
// come out: never a question, a file name, a passage or a variant.
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { gatherQuestion, questionPassages } from "../../src/lib/assistant/assistant.server.ts";
import { CONTRACT_PHASES } from "../../src/lib/contract/kinds.ts";
import type { Database } from "../../src/lib/database.types.ts";
import type { ReformulationModel } from "../../src/lib/llm.ts";
import { searchArmsInForce } from "../../src/lib/search/arms.server.ts";
import type { SearchArm } from "../../src/lib/search/arms.ts";
import { vectorCandidates } from "../../src/lib/search/hybrid.server.ts";
import {
  collectionFor,
  INDEXED_PHASES,
  type IndexDeps,
  resolveDeps,
} from "../../src/lib/search/index.server.ts";
import { variantsOf } from "../../src/lib/search/reformulation.server.ts";
import { REFORMULATION_PROMPT_VERSION } from "../../src/lib/search/reformulation.ts";
import { searchProjectWith } from "../../src/lib/search/screen.server.ts";
import { mcnemarOneSided } from "./mcnemar.ts";
import { wilson } from "./wilson.ts";

type Db = SupabaseClient<Database>;

/** One-sided level, as step 28 (docs/MEASUREMENT-v2.md). */
export const ALPHA = 0.025;
/** The first hits a person reads on the search screen. */
export const SCREEN_CUTOFF = 10;
/** Locations per question in the sheet. */
const LOCATIONS = 3;
/** The phases the vector index holds (hybrid.server.ts). */
const VECTOR_PHASES: ReadonlySet<string> = new Set(CONTRACT_PHASES);

/** The read functions the measurement calls as the owner (scripts/measure-questions.ts). */
export const MEASURE_READS = new Set([
  "access_level",
  "assistant_search",
  "assistant_sources",
  "change_order_in_force",
  "search_arms",
  "search_project_fragments",
  "search_project_fragments_by_ids",
]);

/** A refusal the person can act on: its message holds no content of the deployment. */
export class QuestionsInputError extends Error {}

// ---------------------------------------------------------------------------------------------
// The sheet
// ---------------------------------------------------------------------------------------------

export type Location = {
  file: string;
  page: number | null;
  article: string | null;
  sheet: string | null;
  row: number | null;
};

export type Item = { row: number; question: string; keywords: string; locations: Location[] };

export type SheetReject = {
  row: number;
  reason: "no_question" | "no_keywords" | "no_location" | "location_incomplete";
};

const text = (value: ExcelJS.CellValue): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if ("richText" in value)
      return value.richText
        .map((r) => r.text)
        .join("")
        .trim();
    if ("text" in value && typeof value.text === "string") return value.text.trim();
    if ("result" in value && value.result !== undefined) return text(value.result as never);
  }
  return "";
};

const whole = (raw: string): number | null => {
  if (raw === "") return null;
  const n = Number(raw.replace(",", "."));
  return Number.isInteger(n) && n > 0 ? n : Number.NaN;
};

/**
 * Reads the sheet "Questions": column A a number (a row whose A is "ex" is the example), B the
 * question, C the words typed on the search screen, then three locations of five columns each
 * (file, page, article, sheet, row). A row with nothing from B on is skipped.
 */
export async function readQuestionSheet(
  data: Buffer | ArrayBuffer,
): Promise<{ items: Item[]; rejects: SheetReject[] }> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(data as ArrayBuffer);
  const sheet = book.getWorksheet("Questions");
  if (!sheet) throw new QuestionsInputError("the workbook has no sheet named Questions");
  const items: Item[] = [];
  const rejects: SheetReject[] = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const cell = (column: number) => text(row.getCell(column).value);
    if (cell(1).toLowerCase() === "ex") return;
    const cells = Array.from({ length: 2 + 5 * LOCATIONS }, (_, i) => cell(i + 2));
    if (cells.every((c) => c === "")) return;
    const [question = "", keywords = ""] = cells;
    if (question === "") return void rejects.push({ row: number, reason: "no_question" });
    if (keywords === "") return void rejects.push({ row: number, reason: "no_keywords" });
    const locations: Location[] = [];
    for (let i = 0; i < LOCATIONS; i++) {
      const [file = "", page = "", article = "", tab = "", line = ""] = cells.slice(
        2 + 5 * i,
        7 + 5 * i,
      );
      if ([file, page, article, tab, line].every((c) => c === "")) continue;
      const location: Location = {
        file,
        page: whole(page),
        article: article === "" ? null : article,
        sheet: tab === "" ? null : tab,
        row: whole(line),
      };
      const placed =
        location.page !== null || location.article !== null || (location.sheet && location.row);
      if (
        file === "" ||
        Number.isNaN(location.page) ||
        Number.isNaN(location.row) ||
        !placed ||
        (location.sheet === null) !== (location.row === null)
      )
        return void rejects.push({ row: number, reason: "location_incomplete" });
      locations.push(location);
    }
    if (locations.length === 0) return void rejects.push({ row: number, reason: "no_location" });
    items.push({ row: number, question, keywords, locations });
  });
  return { items, rejects };
}

// ---------------------------------------------------------------------------------------------
// Where each answer is
// ---------------------------------------------------------------------------------------------

const fold = (s: string) => s.normalize("NFC").trim().toLocaleLowerCase("fr");
const withoutExtension = (s: string) => s.replace(/\.[a-z0-9]{1,5}$/, "");

/** A file named as the tool shows it, with or without its extension, case and Unicode form aside. */
export function sameFile(stored: string, written: string): boolean {
  const a = fold(stored);
  const b = fold(written);
  return a === b || withoutExtension(a) === b;
}

/** An article number without "art.", "article", "§", spaces and a final dot (as R116's lookup). */
export function normArticle(s: string): string {
  return fold(s)
    .replace(/^(article|art\.?|§)\s*/u, "")
    .replace(/\s+/g, "")
    .replace(/\.$/, "");
}

/** The written article, or one of its sub-articles. */
export function sameArticle(stored: string | null, written: string): boolean {
  if (stored === null) return false;
  const a = normArticle(stored);
  const b = normArticle(written);
  return b !== "" && (a === b || a.startsWith(`${b}.`));
}

export type Fragment = {
  id: string;
  document_id: string;
  page: number | null;
  article: string | null;
  sheet: string | null;
  row_number: number | null;
  phase: string;
};

export function matches(f: Fragment, l: Location): boolean {
  if (l.page !== null && f.page === l.page) return true;
  if (l.article !== null && sameArticle(f.article, l.article)) return true;
  return (
    l.sheet !== null &&
    l.row !== null &&
    f.sheet !== null &&
    fold(f.sheet) === fold(l.sheet) &&
    f.row_number === l.row
  );
}

export type Resolved = {
  item: Item;
  /** Per location, the fragments that hold it. */
  locations: Set<string>[];
  expected: Set<string>;
  /** At least one expected fragment is in the phases the vector index holds. */
  contract: boolean;
};

export type Unresolved = { row: number; location: number; reason: "file" | "place" };

const PAGE = 1000;
async function pages<T>(
  read: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}

/** Finds the fragments of every location, under the owner's session. */
export async function resolveItems(
  db: Db,
  projectId: string,
  items: readonly Item[],
): Promise<{
  resolved: Resolved[];
  unresolved: Unresolved[];
  documents: number;
  fragments: number;
}> {
  const documents = await pages((from, to) =>
    db
      .from("document")
      .select("id, file_name")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  if (documents.length === 0) throw new QuestionsInputError("no document in this project");
  const fragments = await pages<Fragment>((from, to) =>
    db
      .from("fragment")
      .select("id, document_id, page, article, sheet, row_number, phase")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  const byDocument = new Map<string, Fragment[]>();
  for (const f of fragments) {
    const list = byDocument.get(f.document_id) ?? [];
    list.push(f);
    byDocument.set(f.document_id, list);
  }
  const phase = new Map(fragments.map((f) => [f.id, f.phase]));
  const resolved: Resolved[] = [];
  const unresolved: Unresolved[] = [];
  for (const item of items) {
    const sets: Set<string>[] = [];
    for (const [i, l] of item.locations.entries()) {
      const docs = documents.filter((d) => sameFile(d.file_name, l.file));
      if (docs.length === 0) {
        unresolved.push({ row: item.row, location: i + 1, reason: "file" });
        continue;
      }
      const ids = new Set(
        docs.flatMap((d) =>
          (byDocument.get(d.id) ?? []).filter((f) => matches(f, l)).map((f) => f.id),
        ),
      );
      if (ids.size === 0) unresolved.push({ row: item.row, location: i + 1, reason: "place" });
      else sets.push(ids);
    }
    if (sets.length !== item.locations.length) continue;
    const expected = new Set(sets.flatMap((s) => [...s]));
    const contract = [...expected].some((id) => VECTOR_PHASES.has(phase.get(id) ?? ""));
    resolved.push({ item, locations: sets, expected, contract });
  }
  return { resolved, unresolved, documents: documents.length, fragments: fragments.length };
}

// ---------------------------------------------------------------------------------------------
// Frozen variants
// ---------------------------------------------------------------------------------------------

/** The variants written once per text (search words and questions), replayed by every run. */
export type StoredVariants = {
  prompt_version: number;
  model: string;
  /** By the SHA-256 of the text: its variants, or null when the call failed. */
  variants: Record<string, string[] | null>;
};

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const textsOf = (items: readonly Item[]) => [
  ...new Set(items.flatMap((i) => [i.keywords, i.question])),
];

/**
 * Writes the variants of the texts not yet in `stored` (or whose call failed), one call each,
 * refused above `maxCalls`. Variants already written are kept: a run never rewrites one.
 */
export async function writeVariants(
  resolve: () => Promise<ReformulationModel>,
  items: readonly Item[],
  stored: StoredVariants | null,
  maxCalls: number,
): Promise<{
  stored: StoredVariants;
  planned: number;
  written: number;
  none: number;
  failed: number;
}> {
  if (stored && stored.prompt_version !== REFORMULATION_PROMPT_VERSION)
    throw new QuestionsInputError("the stored variants come from another prompt version");
  const out: StoredVariants = stored
    ? { ...stored, variants: { ...stored.variants } }
    : { prompt_version: REFORMULATION_PROMPT_VERSION, model: "", variants: {} };
  // A call that failed is written again: a frozen failure would search that text without variants.
  const missing = textsOf(items).filter((t) => !Array.isArray(out.variants[sha(t)]));
  if (missing.length > maxCalls)
    throw new QuestionsInputError(
      `planned calls ${missing.length} exceed --max-calls ${maxCalls}: nothing was run`,
    );
  const counts = { planned: missing.length, written: 0, none: 0, failed: 0 };
  for (const t of missing) {
    const v = await variantsOf(resolve, t, { strict: true });
    if (v.model) {
      if (out.model === "") out.model = v.model;
      else if (v.model !== out.model)
        throw new QuestionsInputError(
          "the reformulation model changed since the variants were written",
        );
    }
    if (v.outcome === "failed") {
      out.variants[sha(t)] = null;
      counts.failed++;
    } else {
      out.variants[sha(t)] = v.texts;
      if (v.texts.length === 0) counts.none++;
      else counts.written++;
    }
  }
  return { stored: out, ...counts };
}

/** A reformulation model that answers from the frozen variants and never calls anything. */
export function replay(stored: StoredVariants): () => Promise<ReformulationModel> {
  return () =>
    Promise.resolve({
      model: stored.model,
      reformulate: async (_prompt: unknown, question: string) => {
        const key = sha(question);
        if (!(key in stored.variants))
          throw new QuestionsInputError("a text has no stored variants: run the variants phase");
        const v = stored.variants[key];
        if (v === null || v === undefined) throw new Error("the reformulation failed when written");
        return { variants: v };
      },
    });
}

// ---------------------------------------------------------------------------------------------
// The measurement
// ---------------------------------------------------------------------------------------------

export type Cells = { both: number; fullTextOnly: number; hybridOnly: number; neither: number };
export type Decision = "passes" | "blocked" | "inconclusive" | "no_room";

export type QuestionsFigures = {
  arms: readonly SearchArm[];
  items: number;
  contractItems: number;
  screen: {
    fullText: number;
    hybrid: number;
    cells: Cells;
    contractCells: Cells;
    p: number;
    decision: Decision;
    firstRank: { better: number; equal: number; worse: number };
    fullTextEmpty: number;
    hybridEmpty: number;
  };
  assistant: {
    verdict: number;
    configs: { name: string; any: number; all: number; asked: number }[];
    headroom: { missed: number; inVectorTop: number };
  };
  repeatIdentical: { fullText: number; hybrid: number };
};

/** The smallest hybrid-only count that passes with no full-text-only item. */
export function minimumToPass(alpha = ALPHA): number {
  let c = 1;
  while (mcnemarOneSided(0, c) > alpha) c++;
  return c;
}

export function decide(cells: Cells, fullTextFound: number, n: number, alpha = ALPHA): Decision {
  const b = cells.fullTextOnly;
  const c = cells.hybridOnly;
  if (b > c) return "blocked";
  if (c > b && mcnemarOneSided(b, c) <= alpha) return "passes";
  if (n - fullTextFound < minimumToPass(alpha)) return "no_room";
  return "inconclusive";
}

const tally = (pairs: readonly [boolean, boolean][]): Cells => ({
  both: pairs.filter(([f, h]) => f && h).length,
  fullTextOnly: pairs.filter(([f, h]) => f && !h).length,
  hybridOnly: pairs.filter(([f, h]) => !f && h).length,
  neither: pairs.filter(([f, h]) => !f && !h).length,
});

const firstAt = (ids: readonly string[], expected: Set<string>) => {
  const i = ids.findIndex((id) => expected.has(id));
  return i < 0 ? null : i + 1;
};

export class FallbackError extends QuestionsInputError {}

/**
 * Runs the screen in both modes (twice each) on the search words and the assistant's retrieval on
 * the questions, as the owner (`db`), with the arms in force and the frozen variants.
 */
export async function measureQuestions(
  db: Db,
  projectId: string,
  resolved: readonly Resolved[],
  stored: StoredVariants | null,
  options: { deps?: IndexDeps; today?: string } = {},
): Promise<QuestionsFigures> {
  if (resolved.length === 0) throw new QuestionsInputError("no question to measure");
  const arms = await searchArmsInForce(db);
  const reformulate = stored ? replay(stored) : undefined;
  if (arms.includes("reformulation")) {
    if (!stored)
      throw new QuestionsInputError("the reformulation is on: run the variants phase first");
    const texts = textsOf(resolved.map((r) => r.item));
    const without = texts.filter((t) => !Array.isArray(stored.variants[sha(t)])).length;
    if (without > 0)
      throw new QuestionsInputError(
        `the reformulation is on and ${without} texts have no variants written: run the variants phase again`,
      );
  }
  const today = options.today ?? new Date().toISOString().slice(0, 10);

  const screen = async (q: string, mode: "full_text" | "hybrid") => {
    const r = await searchProjectWith(
      db,
      projectId,
      { q },
      { mode, arms, reformulate, deps: options.deps },
    );
    if (r.search.fallback)
      throw new FallbackError(`the hybrid search fell back (${r.search.fallback})`);
    return r.hits.map((h) => h.id);
  };
  const pairs: [boolean, boolean][] = [];
  const contractPairs: [boolean, boolean][] = [];
  const firstRank = { better: 0, equal: 0, worse: 0 };
  const repeat = { fullText: 0, hybrid: 0 };
  let fullTextEmpty = 0;
  let hybridEmpty = 0;
  for (const r of resolved) {
    const full = await screen(r.item.keywords, "full_text");
    const fullAgain = await screen(r.item.keywords, "full_text");
    const hybrid = await screen(r.item.keywords, "hybrid");
    const hybridAgain = await screen(r.item.keywords, "hybrid");
    if (full.join() === fullAgain.join()) repeat.fullText++;
    if (hybrid.join() === hybridAgain.join()) repeat.hybrid++;
    if (full.length === 0) fullTextEmpty++;
    if (hybrid.length === 0) hybridEmpty++;
    const f = firstAt(full.slice(0, SCREEN_CUTOFF), r.expected);
    const h = firstAt(hybrid.slice(0, SCREEN_CUTOFF), r.expected);
    pairs.push([f !== null, h !== null]);
    if (r.contract) contractPairs.push([f !== null, h !== null]);
    if (f !== null && h !== null) {
      if (h < f) firstRank.better++;
      else if (h === f) firstRank.equal++;
      else firstRank.worse++;
    }
  }
  const cells = tally(pairs);
  const fullTextFound = cells.both + cells.fullTextOnly;

  // The assistant: the passages it would send, before any answer call.
  const configs: { name: string; arms: readonly SearchArm[] }[] = [
    { name: "none", arms: [] },
    { name: "glossary", arms: ["glossary"] },
    { name: `in_force(${arms.length === 0 ? "none" : arms.join("+")})`, arms },
  ];
  const assistant = configs.map((c) => ({ name: c.name, any: 0, all: 0, asked: 0 }));
  let verdict = 0;
  const missedInForce: Resolved[] = [];
  for (const r of resolved) {
    for (const [i, c] of configs.entries()) {
      const g = await gatherQuestion(db, {
        projectId,
        question: r.item.question,
        asOf: today,
        filters: {},
        arms: c.arms,
        reformulate,
      });
      if (g.verdict) {
        if (i === 0) verdict++;
        break;
      }
      const { rows } = await questionPassages(g, r.item.question, reformulate);
      const sent = new Set(rows.map((row) => row.fragment_id));
      const figure = assistant[i];
      if (!figure) continue;
      figure.asked++;
      const any = [...r.expected].some((id) => sent.has(id));
      if (any) figure.any++;
      else if (i === configs.length - 1) missedInForce.push(r);
      if (r.locations.every((l) => [...l].some((id) => sent.has(id)))) figure.all++;
    }
  }
  // An upper bound, not an arm: the questions the assistant misses whose answer the vector index
  // puts in its own first hits. Fusing them into the assistant would need a plan step.
  let inVectorTop = 0;
  for (const r of missedInForce) {
    const rows = await vectorCandidates(db, projectId, r.item.question, options.deps);
    if (rows.some((row) => r.expected.has(row.id))) inVectorTop++;
  }

  return {
    arms,
    items: resolved.length,
    contractItems: resolved.filter((r) => r.contract).length,
    screen: {
      fullText: fullTextFound,
      hybrid: cells.both + cells.hybridOnly,
      cells,
      contractCells: tally(contractPairs),
      p: mcnemarOneSided(cells.fullTextOnly, cells.hybridOnly),
      decision: decide(cells, fullTextFound, resolved.length),
      firstRank,
      fullTextEmpty,
      hybridEmpty,
    },
    assistant: {
      verdict,
      configs: assistant,
      headroom: { missed: missedInForce.length, inVectorTop },
    },
    repeatIdentical: repeat,
  };
}

const pct = (k: number, n: number) => {
  if (n === 0) return `${k}/0`;
  const [lo, hi] = wilson(k, n);
  const f = (x: number) => (100 * x).toFixed(1);
  return `${k}/${n} ${f(k / n)} % [${f(lo)}-${f(hi)}]`;
};
const cellLine = (c: Cells) =>
  `both ${c.both}, full_text_only ${c.fullTextOnly}, hybrid_only ${c.hybridOnly}, neither ${c.neither}`;

/** The report: counts, ratios and a decision; no question, file name or passage. */
export function formatFigures(f: QuestionsFigures): string[] {
  const n = f.items;
  const lines = [
    `arms_in_force: ${f.arms.length === 0 ? "none" : f.arms.join(", ")}`,
    `items: ${n} (answer in the contract phases: ${f.contractItems})`,
    `screen_found_in_first_${SCREEN_CUTOFF}: full_text ${pct(f.screen.fullText, n)} | hybrid ${pct(f.screen.hybrid, n)}`,
    `screen_paired: ${cellLine(f.screen.cells)}; exact one-sided McNemar p = ${f.screen.p.toFixed(4)}`,
    `screen_paired_contract_only: ${cellLine(f.screen.contractCells)}`,
    `screen_first_rank_among_both: hybrid better ${f.screen.firstRank.better}, equal ${f.screen.firstRank.equal}, worse ${f.screen.firstRank.worse}`,
    `screen_no_hit: full_text ${f.screen.fullTextEmpty}, hybrid ${f.screen.hybridEmpty}`,
    `screen_repeat_identical: full_text ${f.repeatIdentical.fullText}/${n}, hybrid ${f.repeatIdentical.hybrid}/${n}`,
    `decision: ${f.screen.decision} (passes at p <= ${ALPHA} with hybrid_only > full_text_only; blocked when full_text_only > hybrid_only; minimum hybrid_only to pass with none lost: ${minimumToPass()})`,
    `assistant_verdict_questions (left out): ${f.assistant.verdict}`,
  ];
  for (const c of f.assistant.configs)
    lines.push(
      `assistant_${c.name}: an expected location sent ${pct(c.any, c.asked)}, every location sent ${pct(c.all, c.asked)}`,
    );
  lines.push(
    `assistant_headroom (upper bound, not an arm): missed by the assistant as in force ${f.assistant.headroom.missed}, of which in the vector index's first hits ${f.assistant.headroom.inVectorTop}`,
  );
  if (f.repeatIdentical.fullText !== n || f.repeatIdentical.hybrid !== n)
    // A search that gives two lists measures noise: no figure, only the repeat counts.
    return [
      `screen_repeat_identical: full_text ${f.repeatIdentical.fullText}/${n}, hybrid ${f.repeatIdentical.hybrid}/${n}`,
      "refused: a search gave two different lists for the same words; no figure is reported",
    ];
  return lines;
}

/**
 * Whether the vector index holds exactly the project's fragments of the phases the search screen
 * reads in hybrid mode (the contract, its change orders and the reference texts), as the hybrid
 * search requires (hybrid.server.ts): counted with the service role, as there.
 */
export async function indexStatus(
  service: Db,
  projectId: string,
  deps: IndexDeps = {},
): Promise<{ fragments: number; points: number }> {
  const { qdrant, embedder } = resolveDeps(deps);
  const collection = collectionFor(await embedder());
  const fragments = await service
    .from("live_fragment")
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId)
    .in("phase", INDEXED_PHASES);
  if (fragments.error) throw new Error(fragments.error.message);
  const points = (await qdrant.exists(collection))
    ? await qdrant.count(collection, projectId, "with_reference")
    : 0;
  return { fragments: fragments.count ?? 0, points };
}

// ---------------------------------------------------------------------------------------------
// An unexpected failure, described without the deployment's content
// ---------------------------------------------------------------------------------------------

/** Our own refusal text (readOnlyFetch): a method and a path of the API, no content. */
const REFUSED = /^measure: refused [A-Z]+ \/rest\/v1\/[a-z_/]+$/;

/** Known kinds of failure, matched on the message, which is never printed itself. */
const KINDS: readonly [RegExp, string][] = [
  [/statement timeout|canceling statement/i, "statement_timeout"],
  [/second factor/i, "second_factor"],
  [/API token is not live/i, "api_session"],
  [/jwt|jws|token/i, "token"],
  [/tsquery/i, "tsquery_syntax"],
  [/permission denied|insufficient|not allowed|row-level security/i, "permission"],
  [/fetch failed|ECONN|ENOTFOUND|socket|network/i, "network"],
  [/qdrant/i, "qdrant"],
  [/out of memory|heap/i, "memory"],
  [/timed? ?out|abort/i, "timeout"],
];

/**
 * Lines that say where an unexpected error came from: its class, a kind matched on its message
 * (never the message, which might quote a passage or a question), a code that is an identifier,
 * and the frames of the stack, which hold file names, line numbers and function names of the
 * code only.
 */
export function describeUnexpected(error: unknown): string[] {
  if (!(error instanceof Error)) return [`unexpected ${typeof error}`];
  const lines = [`unexpected ${error.name}`];
  const message = error.message ?? "";
  if (REFUSED.test(message)) lines.push(`  refused: ${message.slice("measure: refused ".length)}`);
  else lines.push(`  kind: ${KINDS.find(([re]) => re.test(message))?.[1] ?? "unknown"}`);
  const code = (error as { code?: unknown }).code ?? (error.cause as { code?: unknown })?.code;
  if (typeof code === "string" && /^[A-Za-z0-9_]{1,32}$/.test(code)) lines.push(`  code: ${code}`);
  // The stack begins with "Name: message", and a message may span lines that look like frames:
  // the frames are read only after that header, and none at all when the stack does not begin
  // with it.
  const stack = error.stack ?? "";
  const header = message === "" ? error.name : `${error.name}: ${message}`;
  const frames = (stack.startsWith(header) ? stack.slice(header.length) : "")
    .split("\n")
    .map((l) => l.trim())
    .map((l) =>
      l.match(/^at (?:([\w$.<> ]{1,80}) )?\(?((?:file:\/\/)?\/[\w./@+-]+):(\d+):(\d+)\)?$/),
    )
    .filter((m): m is RegExpMatchArray => m !== null && !m[2]?.includes("node_modules"))
    .slice(0, 8)
    .map(
      (m) =>
        `  at ${m[1] ? `${m[1]} ` : ""}${(m[2] ?? "").replace(/^.*?\/(src|evals|scripts)\//, "$1/")}:${m[3]}`,
    );
  return [...lines, ...frames];
}
