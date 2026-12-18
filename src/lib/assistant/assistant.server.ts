// R43 (step 46 of docs/PLAN-v3.md, extended by docs/ROADMAP.md): one question, one search, at
// most one bounded call, every citation checked, the exchange stored once. Read and written under
// the asker's own session: the database checks the stored citations again (assistant_exchange).

import type { SupabaseClient } from "@supabase/supabase-js";
import { MIN_PASSAGE_CHARS, norm } from "../assessment/verify";
import type { Database } from "../database.types";
import { type AssistantModel, CallCapError, LlmError, type ReformulationModel } from "../llm";
import { databaseArms, type SearchArm } from "../search/arms";
import { searchArmsInForce } from "../search/arms.server";
import type { Variants } from "../search/reformulation";
import { fuseById, variantsOf } from "../search/reformulation.server";
import { checkSentence, type KeptAnswer, keepAnswer, type SentPassage } from "./answer";
import { EXCERPT_CHARS, excerpt } from "./excerpt";
import { completedSentences } from "./partial";
import { asCandidates, assistantPrompt } from "./prompt";
import { stampExchange } from "../exchange-stamp.server";
import {
  ASSISTANT_VERSION,
  type AssistantPhase,
  type CitationLabels,
  type ExchangeStatus,
  MAX_PASSAGES,
  PIECE_CAP,
  type StoredSentence,
} from "./values";
import { asksVerdict, withoutVerdict } from "./verdict";

type Db = SupabaseClient<Database>;
type PieceKind = Database["public"]["Enums"]["piece_kind"];

export type AssistantFilters = {
  phase?: AssistantPhase[];
  pieceKind?: PieceKind[];
  workPackageId?: string;
};

export type Question = {
  projectId: string;
  question: string;
  /** The date the question is asked at (X). */
  asOf: string;
  /** As recorded at (T): now, unless an earlier time is given (the bench's checkpoints). */
  recordedAt?: string;
  filters: AssistantFilters;
  /** The search's arms (R115-R117); the deployment's switches when not given. */
  arms?: readonly SearchArm[];
  /** The model of the reformulation (R117), resolved only when that arm is on. */
  reformulate?: () => Promise<ReformulationModel>;
};

const must = <T>(r: { data: T; error: { message: string; code?: string } | null }) => {
  if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
  return r.data as NonNullable<T>;
};

const nonEmpty = <T>(list: T[] | undefined) => (list && list.length > 0 ? list : undefined);

/** The order of precedence recorded for the project by T, most binding kind first. */
export async function precedenceAt(db: Db, projectId: string, recordedAt: string) {
  const order = must(
    await db
      .from("precedence_order")
      .select("precedence_rank(rank, piece_kind)")
      .eq("project_id", projectId)
      .lte("recorded_at", recordedAt)
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle(),
  );
  return order
    ? [...order.precedence_rank].sort((a, b) => a.rank - b.rank).map((r) => r.piece_kind as string)
    : null;
}

type SearchRow = Database["public"]["Functions"]["assistant_search"]["Returns"][number];

export const labelsOf = (row: SearchRow): CitationLabels => ({
  phase: row.phase,
  piece: row.piece_kind,
  number: row.label_number,
  revision: row.label_revision,
  date: row.label_date,
});

export const sentOf = (row: SearchRow): SentPassage => ({
  id: row.fragment_id,
  documentId: row.document_id,
  pieceKind: row.piece_kind,
  text: row.text,
  labels: labelsOf(row),
});

/**
 * The folded search lexemes of a question and its variants (`public.search_words`), with which a
 * long passage is cut to the excerpt the model reads.
 */
export async function questionTerms(db: Db, texts: readonly string[]): Promise<string[]> {
  const words = must(await db.rpc("search_words", { p_text: texts.join("\n").slice(0, 8000) }));
  return Array.isArray(words) ? words.filter((w): w is string => typeof w === "string") : [];
}

/** A sent passage with the excerpt the model reads when its text is longer than that. */
export const withExcerpt = (passage: SentPassage, terms: readonly string[]): SentPassage =>
  passage.text.length > EXCERPT_CHARS
    ? { ...passage, shown: excerpt(passage.text, terms) }
    : passage;

/** A question's search and what was searched, read under the asker's own session. */
export type Gathered = {
  recordedAt: string;
  verdict: boolean;
  /** The arms in force for this question, the reformulation included. */
  arms: readonly SearchArm[];
  search: (text: string, minMatched: number, byCoverage: boolean) => Promise<SearchRow[]>;
  searched: {
    filters: { phase: string[]; piece_kind: string[]; work_package_id: string | null };
    pieces: string[];
    undated_minutes: number;
  };
  filters: { phase?: string[]; piece_kind?: string[]; work_package_id?: string };
};

/**
 * Checks that the asker is an internal member of the project and prepares the question's search:
 * the sources at (X, T) within the filters, and the undated minutes left out. Shared with any
 * other store of exchanges, which asks the same question of the same sources.
 */
export async function gatherQuestion(db: Db, q: Question): Promise<Gathered> {
  const level = must(await db.rpc("access_level", { p_project_id: q.projectId }));
  if (level !== "full" && level !== "limited")
    throw Object.assign(new Error("not found"), { code: "42501" });
  const now = new Date().toISOString();
  const recordedAt = q.recordedAt && q.recordedAt < now ? q.recordedAt : now;
  const phases = nonEmpty(q.filters.phase);
  const kinds = nonEmpty(q.filters.pieceKind);
  const inForce = q.arms ?? (await searchArmsInForce(db));
  const arms = databaseArms(inForce);
  const search = async (text: string, minMatched: number, byCoverage: boolean) =>
    must(
      await db.rpc("assistant_search", {
        p_project_id: q.projectId,
        p_question: text,
        p_phases: phases,
        p_piece_kinds: kinds,
        p_work_package_id: q.filters.workPackageId,
        p_as_of: q.asOf,
        p_recorded_at: recordedAt,
        p_min_matched: minMatched,
        p_by_coverage: byCoverage,
        p_limit: MAX_PASSAGES,
        p_arms: arms,
      }),
    );
  const sources = must(
    await db.rpc("assistant_sources", {
      p_project_id: q.projectId,
      p_as_of: q.asOf,
      p_recorded_at: recordedAt,
      p_phases: phases,
      p_piece_kinds: kinds,
      p_work_package_id: q.filters.workPackageId,
    }),
  );
  const minutesSearched = !phases || phases.includes("site_meeting");
  const undated = await db
    .from("document")
    .select("id", { count: "exact", head: true })
    .eq("project_id", q.projectId)
    .eq("phase", "site_meeting")
    .is("meeting_on", null);
  if (undated.error) throw new Error(undated.error.message);
  return {
    recordedAt,
    verdict: asksVerdict(q.question),
    arms: inForce,
    search,
    searched: {
      filters: {
        phase: phases ?? [],
        piece_kind: kinds ?? [],
        work_package_id: q.filters.workPackageId ?? null,
      },
      pieces: [...new Set(sources.map((s) => s.document_id))],
      undated_minutes: minutesSearched ? (undated.count ?? 0) : 0,
    },
    filters: {
      ...(phases ? { phase: phases } : {}),
      ...(kinds ? { piece_kind: kinds } : {}),
      ...(q.filters.workPackageId ? { work_package_id: q.filters.workPackageId } : {}),
    },
  };
}

/**
 * The answer to a question that asks for a verdict: its sources only, passages holding at least
 * two words of the question, the closest first, and the fixed "no opinion" sentence (R43 design
 * decision 3). A fragment too short to stand as a citation never sets the bar for the others (S4).
 */
export async function verdictAnswer(g: Gathered, question: string) {
  const found = (await g.search(withoutVerdict(question), 2, true)).filter(
    (r) => norm(r.text).length >= MIN_PASSAGE_CHARS,
  );
  const best = Math.max(0, ...found.map((r) => r.matched));
  const rows = found.filter((r) => r.matched === best);
  const sentences = rows.map(
    (r): StoredSentence => ({
      lead: "",
      text: `"${r.text}"`,
      citations: [{ fragment_id: r.fragment_id, passage: r.text, labels: labelsOf(r) }],
    }),
  );
  return { rows, sentences };
}

/**
 * The passages a question that asks no verdict sends to the answer model, before any answer call:
 * its search, and with the reformulation on (R117) each variant's, the lists merged. The answer
 * model still reads the question alone, and a variant is never cited. Shared with the R118
 * measurement (evals/RETRIEVAL.md, section 2.6), which replays frozen variants.
 */
export async function questionPassages(
  g: Gathered,
  question: string,
  reformulate?: () => Promise<ReformulationModel>,
): Promise<{ rows: SearchRow[]; variants: Variants | null }> {
  const rows = await g.search(question, 1, false);
  if (!g.arms.includes("reformulation")) return { rows, variants: null };
  if (!reformulate) throw new Error("the reformulation needs its model");
  const variants = await variantsOf(reformulate, question, { strict: true });
  if (variants.texts.length === 0) return { rows, variants };
  const lists = [rows];
  for (const text of variants.texts) lists.push(await g.search(text, 1, false));
  // With the reverse questions, the piece cap of the search holds for the merged list too.
  const perGroup = g.arms.includes("reverse_questions")
    ? { group: (r: SearchRow) => r.document_id, cap: PIECE_CAP }
    : undefined;
  return { rows: fuseById(lists, (r) => r.fragment_id, MAX_PASSAGES, perGroup), variants };
}

/**
 * Asks one question and stores the exchange. A question that asks for a verdict is answered with
 * its sources and the fixed "no opinion" sentence, without any call (R43 design decision 3). The
 * model is resolved only when a call is needed.
 */
export async function askQuestion(
  db: Db,
  resolve: () => Promise<AssistantModel>,
  q: Question,
  /**
   * Called with each sentence of the model's answer as soon as it is whole and passes the checks
   * the final answer gets (invariant 2: its citations are exact passages of fragments sent). The
   * stored exchange is still built from the final answer alone, which may end in an error.
   */
  onSentence?: (sentence: StoredSentence) => void,
): Promise<string> {
  const g = await gatherQuestion(db, q);
  const recordedAt = g.recordedAt;

  let status: ExchangeStatus;
  let rows: SearchRow[];
  let kept: KeptAnswer = { sentences: [], removed: [], contradictions: [] };
  let model: string | null = null;
  let fixed: string[] = [];
  let variants: Variants | null = null;
  if (g.verdict) {
    const answer = await verdictAnswer(g, q.question);
    rows = answer.rows;
    kept.sentences = answer.sentences;
    fixed = ["no_opinion"];
    status = kept.sentences.length > 0 ? "answered" : "not_found";
  } else {
    ({ rows, variants } = await questionPassages(g, q.question, q.reformulate));
    if (rows.length === 0) status = "not_found";
    else {
      const terms = await questionTerms(db, [q.question, ...(variants?.texts ?? [])]);
      const sent = rows.map((row) => withExcerpt(sentOf(row), terms));
      const client = await resolve();
      model = client.model;
      const sentById = new Map(sent.map((p) => [p.id, p]));
      // The sentences shown while the answer was written: the final answer must keep each one.
      const shown: StoredSentence[] = [];
      let read = 0;
      let scanned = 0;
      let listening = true;
      const onText =
        onSentence &&
        ((text: string) => {
          // A sentence can only become whole where a brace closes: no rescan before one.
          if (!text.includes("}", scanned)) return;
          scanned = text.length;
          const whole = completedSentences(text);
          for (; read < whole.length; read++) {
            const sentence = whole[read];
            const checked = sentence && checkSentence(sentence, sentById);
            if (!checked) continue;
            shown.push(checked);
            // A listener that fails (its reader left) changes nothing of the answer.
            if (listening)
              try {
                onSentence(checked);
              } catch {
                listening = false;
              }
          }
        });
      try {
        const proposal = await client.answerQuestion(
          assistantPrompt(q.question, sent),
          asCandidates(sent),
          onText,
        );
        kept = keepAnswer(proposal, sentById, await precedenceAt(db, q.projectId, recordedAt));
        status = kept.sentences.length > 0 ? "answered" : "not_found";
        // A final text whose sentences differ from those it streamed (a key given twice, say)
        // is not stored as an answer: what was shown and what is kept never disagree.
        if (shown.some((s) => !kept.sentences.some((k) => k.text === s.text))) {
          kept = { sentences: [], removed: kept.removed, contradictions: [] };
          status = "error";
        }
      } catch (error) {
        if (error instanceof CallCapError) throw error;
        if (!(error instanceof LlmError)) throw error;
        status = "error";
      }
    }
  }

  const exchange = {
    project_id: q.projectId,
    kind: "question",
    question: q.question,
    as_of: q.asOf,
    recorded_at: recordedAt,
    filters: g.filters,
    status,
    fixed,
    model_called: model !== null,
    model,
    prompt_version: ASSISTANT_VERSION,
    passages: rows.map((r) => r.fragment_id),
    sentences: status === "answered" ? kept.sentences : [],
    removed: kept.removed,
    contradictions: status === "answered" ? kept.contradictions : [],
    searched: variants ? { ...g.searched, variants } : g.searched,
  };
  await stampExchange("assistant_exchange", exchange);
  const row = must(await db.from("assistant_exchange").insert(exchange).select("id").single());
  return row.id;
}

/** The preset question on a register entry (deterministic, computed by the database). */
export async function askPreset(db: Db, entryId: string, asOf: string, recordedAt?: string) {
  return must(
    await db.rpc("assistant_preset", {
      p_entry_id: entryId,
      p_as_of: asOf,
      ...(recordedAt ? { p_recorded_at: recordedAt } : {}),
    }),
  );
}
