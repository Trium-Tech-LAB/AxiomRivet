// R19: the model proposes the inventory of a calculation note, fragment by fragment, with the
// values the note's reader found as hints. Every item is checked here before it is recorded as
// proposed (invariant 2), and the database checks its citation again; a person of the internal
// party then validates, corrects or rejects it (invariant 3).

import type { SupabaseClient } from "@supabase/supabase-js";
import { findBannedWords } from "@/i18n/banned-words";
import { locatePassage } from "../assessment/verify";
import type { Database, Json } from "../database.types";
import { dictionaryOf } from "../dictionary/dictionary";
import {
  type InventoryModel,
  LlmError,
  type NoteCandidate,
  OUTPUT_LIMITS,
  type TokenUsage,
} from "../llm";
import { mayReachModel } from "../reference/passages";
import { readReferenceSettings } from "../reference/settings.server";
import { all } from "../tags/tags.server";
import { canonicalUnit, type NoteLanguage, readNumber } from "./numbers";
import { buildInventoryPrompt, INVENTORY_PROMPT_VERSION } from "./prompt";
import { readCalculationNote } from "./read";

type Client = SupabaseClient<Database>;

/** Fragments sent to the model per run, so that one click never runs unbounded calls. */
export const MAX_FRAGMENTS_PER_RUN = 20;

const PROPOSER_ROLES = ["producer", "checker"];

export type InventoryRun = {
  proposed: number;
  examined: number;
  refused: { fragmentId: string; reason: "citation" | "model_error" }[];
  /** Fragments with a number left after this run; the next run starts at `next`. */
  remaining: number;
  next: number;
  calls: number;
  usage: TokenUsage;
};

type Item = { quantity: string; value: string; unit: string; passage: string; inputs: string[] };

/** Numbers written in a passage, as readings: the value and whether it has a second meaning. */
function writtenValues(passage: string, language: NoteLanguage) {
  return (passage.match(/[-−\u2010-\u2013]?\d(?:[\d   .,]*\d)?/g) ?? [])
    .map((n) => readNumber(n.trim(), language))
    .filter((v): v is NonNullable<typeof v> => !!v);
}

/**
 * What a model item may become: an exact citation, a value the reader found there or written in
 * the passage, a unit folded as the engine reads it, a quantity without a banned word.
 */
export function guardItem(
  fragmentText: string,
  item: Item,
  candidates: (NoteCandidate & { anchor: unknown; ambiguous?: boolean; rounded?: boolean })[],
  language: NoteLanguage,
) {
  const passage = locatePassage(fragmentText, item.passage);
  if (!passage?.trim()) return null;
  // Two values written alike in one fragment ("80 %" twice) are told apart by their label, so
  // that each keeps its own anchor (R19a).
  const same = candidates.filter((c) => c.passage === passage && c.value === item.value);
  const fromReader = same.find((c) => c.label === item.quantity.trim()) ?? same[0];
  const value = fromReader ? item.value : readNumber(item.value.trim(), language)?.value;
  const written = writtenValues(passage, language).filter((w) => w.value === value);
  if (!value || !(fromReader || written.length > 0)) return null;
  const quantity = item.quantity.trim();
  // How the number was read stays with the item (the audit of 1.7, C1): a "1,200" or "1.200" has
  // two meanings and a person chooses one before the item is validated; a stored number with more
  // than 12 decimals was rounded.
  const ambiguous = fromReader ? fromReader.ambiguous === true : written.some((w) => w.ambiguous);
  const where = (fromReader ?? candidates.find((c) => c.passage === passage))?.anchor ?? null;
  const anchor =
    where || ambiguous || fromReader?.rounded
      ? {
          ...(where as Record<string, unknown> | null),
          ...(ambiguous && { ambiguous: true }),
          ...(fromReader?.rounded && { rounded: true }),
        }
      : null;
  return {
    passage,
    value,
    unit: item.unit.trim() ? canonicalUnit(item.unit.trim()).unit.slice(0, 20) : null,
    quantity: quantity && findBannedWords(quantity).length === 0 ? quantity : passage.slice(0, 200),
    // An input is a name the model wrote: never a verdict word (invariant 1), whatever the note says.
    inputs: item.inputs
      .map((i) => i.trim())
      .filter((i) => i.length > 0 && i.length <= 100 && findBannedWords(i).length === 0),
    anchor,
  };
}

/** A run on a design office's deposit on arrival (R143): the server's client, under its lease. */
/** A run on arrival (R143): its lease, and when to stop asking the model and leave the rest. */
export type ArrivalRun = { analysisId: string; token: string; deadline?: number };

/**
 * Proposes items for the fragments of a note that have a number and no item yet, from `from`.
 * With `arrival`, `supabase` is the server's client: the run writes under its lease, as the
 * analysis on the design office's deposit, never as a person.
 */
export async function proposeNoteInventory(
  supabase: Client,
  model: InventoryModel,
  documentId: string,
  from = 0,
  arrival?: ArrivalRun,
): Promise<InventoryRun> {
  const document = await supabase
    .from("document")
    .select(
      "id, project_id, storage_path, language, type, piece_kind, register_entry(kind, work_package(trade))",
    )
    .eq("id", documentId)
    .single();
  if (document.error) throw new Error(document.error.message);
  // Only a calculation note of the register reaches the model here, never another readable
  // document such as a standard's text (R17).
  if (
    document.data.type !== "execution_document" ||
    document.data.register_entry?.kind !== "calculation_note" ||
    !mayReachModel(document.data.piece_kind, await readReferenceSettings(supabase))
  )
    throw new Error("only a calculation note of the register has an inventory");
  // The model is called only for a role that may record a proposal (propose_note_item); on
  // arrival, under the lease the database checks again at every write.
  if (!arrival) {
    const roles = await supabase.rpc("my_roles", { p_project_id: document.data.project_id });
    if (roles.error) throw new Error(roles.error.message);
    if (!roles.data.some((r) => PROPOSER_ROLES.includes(r)))
      throw new Error("only a producer or a checker proposes an inventory");
  }
  const [fragments, items, examined] = await Promise.all([
    // Every stored fragment, paged: the API returns 1,000 rows at most, and the note is read
    // again against all of them (readCalculationNote's `stored`).
    all((from, to) =>
      supabase
        .from("fragment")
        .select("id, ordinal, text, sheet, cell")
        .eq("document_id", documentId)
        .order("ordinal")
        .range(from, to),
    ),
    // Every page: past 1,000 rows a run would otherwise examine the same passages again.
    all((from, to) =>
      supabase
        .from("note_item")
        .select("fragment_id, origin, passage, value")
        .eq("document_id", documentId)
        .order("id")
        .range(from, to),
    ),
    // The passages an earlier run examined, whether they gave an item or not (audit lot 4).
    all((from, to) =>
      supabase
        .from("note_fragment_examined")
        .select("fragment_id")
        .eq("document_id", documentId)
        .order("fragment_id")
        .range(from, to),
    ),
  ]);
  const language: NoteLanguage = document.data.language === "english" ? "en" : "fr";
  // R23: the calculations a note of its package's trade usually states; none without a package.
  const hints = dictionaryOf([
    document.data.register_entry?.work_package?.trade ?? null,
  ]).inventoryHints;
  // A passage cited only by a line carried over from the previous index is still examined (R96):
  // the line carried is one value of it, and the model is not asked for that value again.
  const cited = items.filter((i) => i.origin !== "carried_over");
  const carried = items.filter((i) => i.origin === "carried_over");
  // The same value on the same fragment, quoted a little longer or shorter: the carried line.
  const isCarried = (fragmentId: string, passage: string, value: string) =>
    carried.some(
      (c) =>
        c.fragment_id === fragmentId &&
        c.value === value &&
        (c.passage.includes(passage) || passage.includes(c.passage)),
    );
  const done = new Set([...cited, ...examined].map((i) => i.fragment_id));
  const todo = fragments.filter((f) => f.ordinal >= from && /\d/.test(f.text) && !done.has(f.id));
  const batch = todo.slice(0, MAX_FRAGMENTS_PER_RUN);
  const run: InventoryRun = {
    proposed: 0,
    examined: 0,
    refused: [],
    remaining: todo.length - batch.length,
    next: (batch.at(-1)?.ordinal ?? from - 1) + 1,
    calls: 0,
    usage: { inputTokens: 0, outputTokens: 0 },
  };
  if (batch.length === 0) return run;

  // The reader's values, with where each sits (sheet, cell and formula of a workbook).
  if (!document.data.storage_path) throw new Error("the note has no stored file");
  const file = await supabase.storage.from("documents").download(document.data.storage_path);
  if (file.error) throw new Error(file.error.message);
  // Values are matched to stored fragments by ordinal: read as the note was split at import.
  const reading = await readCalculationNote(new Uint8Array(await file.data.arrayBuffer()), {
    language,
    stored: fragments.map((f) => f.text),
  });
  // The passages the model answered on, recorded as one act once the run ends, with or without
  // an item, and whatever ends it: a passage the model failed on stays to examine (audit lot 4).
  const answered: string[] = [];
  const recordExamined = async () => {
    if (answered.length === 0) return;
    const recorded = arrival
      ? await supabase.rpc("record_arrival_note_examined", {
          p_analysis_id: arrival.analysisId,
          p_token: arrival.token,
          p_fragment_ids: answered,
        })
      : await supabase.rpc("record_note_examined", {
          p_document_id: documentId,
          p_fragment_ids: answered,
        });
    if (recorded.error) throw new Error(recorded.error.message);
  };
  try {
    await proposeBatch();
  } catch (error) {
    // What was examined before the failure is kept, so the next run does not go over it again;
    // the failure itself is what the caller hears of.
    await recordExamined().catch(() => undefined);
    throw error;
  }
  await recordExamined();
  return run;

  async function proposeBatch() {
    for (const [i, fragment] of batch.entries()) {
      // Past the step's time, the passages left wait for the next run, under a new lease.
      if (arrival?.deadline !== undefined && Date.now() > arrival.deadline) {
        run.remaining += batch.length - i;
        return;
      }
      await proposeFor(fragment);
    }
  }

  async function proposeFor(fragment: (typeof batch)[number]) {
    const candidates = reading.values
      .filter((v) => v.fragment === fragment.ordinal)
      .map((v) => ({
        passage: v.passage,
        value: v.value,
        unit: v.unit,
        label: v.label ?? v.header,
        anchor: v.anchor,
        ambiguous: v.ambiguous,
        rounded: v.rounded,
      }));
    // What the model sees of a candidate: never where it sits nor how it was read.
    const shown = candidates.map(({ anchor: _, ambiguous: _a, rounded: _r, ...c }) => c);
    let answer: Awaited<ReturnType<InventoryModel["proposeNoteItems"]>>;
    try {
      run.calls++;
      answer = await model.proposeNoteItems(
        buildInventoryPrompt(fragment, shown, hints),
        {
          id: fragment.id,
          text: fragment.text,
          article: null,
          sectionPath: [],
          pieceKind: null,
          page: null,
          sheet: fragment.sheet,
        },
        shown,
      );
    } catch (error) {
      if (!(error instanceof LlmError)) throw error;
      run.refused.push({ fragmentId: fragment.id, reason: "model_error" });
      return;
    }
    run.usage.inputTokens += answer.usage?.inputTokens ?? 0;
    run.usage.outputTokens += answer.usage?.outputTokens ?? 0;
    run.examined++;
    const seen = new Set<string>();
    for (const item of answer.items.slice(0, OUTPUT_LIMITS.noteItems)) {
      const guarded = guardItem(fragment.text, item, candidates, language);
      // The same passage and value under two quantities are two items (R19a: a utilisation
      // factor and a power factor both written "80 %").
      const key = guarded && `${guarded.passage}\u0000${guarded.value}\u0000${guarded.quantity}`;
      if (key && seen.has(key)) continue;
      if (guarded && isCarried(fragment.id, guarded.passage, guarded.value)) continue;
      if (key) seen.add(key);
      const { error } = !guarded
        ? { error: { code: "AR071", message: "citation" } }
        : arrival
          ? await supabase.rpc("record_arrival_note_item", {
              p_analysis_id: arrival.analysisId,
              p_token: arrival.token,
              p_quantity: guarded.quantity,
              p_value: guarded.value,
              p_unit: guarded.unit ?? "",
              p_inputs: guarded.inputs,
              p_fragment_id: fragment.id,
              p_passage: guarded.passage,
              p_anchor: (guarded.anchor ?? null) as Json,
              p_model: model.model,
              p_prompt_version: INVENTORY_PROMPT_VERSION,
            })
          : await supabase.rpc("propose_note_item", {
              p_document_id: documentId,
              p_quantity: guarded.quantity,
              p_value: guarded.value,
              p_unit: guarded.unit ?? "",
              p_inputs: guarded.inputs,
              p_fragment_id: fragment.id,
              p_passage: guarded.passage,
              p_anchor: (guarded.anchor ?? undefined) as Json | undefined,
              p_origin: "llm",
              p_model: model.model,
              p_prompt_version: INVENTORY_PROMPT_VERSION,
            });
      // A citation the database refuses is a refused proposal, never a displayed one.
      if (error && !["AR071", "23514"].includes(error.code)) throw new Error(error.message);
      if (error) run.refused.push({ fragmentId: fragment.id, reason: "citation" });
      else run.proposed++;
    }
    answered.push(fragment.id);
  }
}
