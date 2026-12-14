// R96: the carry-over panel of a note at its next index, read with the caller's rights. Both
// stored files are read again by the note reader; the lists are computed here, never stored. The
// database proves the citation, the decided state of A's item and the caller's rights when a line
// is carried; whether a line is unchanged is this server's finding, as R19's guard is.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { all } from "../tags/tags.server";
import { type CarryLists, type EarlierItem, type LaterItem, matchCarry } from "./carry";
import { readCalculationNote } from "./read";

type Client = SupabaseClient<Database>;

/** Why a check of A cannot be set up again on B (note_carry_check_reason), or null. */
export const CARRY_CHECK_REASONS = [
  "set_up",
  "not_computed",
  "stale",
  "other_package",
  "input_by_hand",
  "input_not_carried",
  "input_changed",
  "not_reproducible",
  "not_of_note",
] as const;
export type CarryCheckReason = (typeof CARRY_CHECK_REASONS)[number];

export type CarryCheck = {
  earlierCheckId: string;
  rule: string;
  objectLabel: string;
  reason: CarryCheckReason | null;
  checkId: string | null;
};

export type NoteCarry = {
  earlierIndex: string;
  lists: CarryLists;
  checks: CarryCheck[];
};

async function readNote(supabase: Client, documentId: string) {
  const document = await supabase
    .from("document")
    .select("storage_path, language")
    .eq("id", documentId)
    .single();
  if (document.error) throw new Error(document.error.message);
  if (!document.data.storage_path) throw new Error("the note has no stored file");
  const [file, stored] = await Promise.all([
    supabase.storage.from("documents").download(document.data.storage_path),
    all((from, to) =>
      supabase
        .from("fragment")
        .select("text")
        .eq("document_id", documentId)
        .order("ordinal")
        .range(from, to),
    ),
  ]);
  if (file.error) throw new Error(file.error.message);
  // Values are matched to stored fragments by ordinal: read as the note was split at import.
  return readCalculationNote(new Uint8Array(await file.data.arrayBuffer()), {
    language: document.data.language === "english" ? "en" : "fr",
    stored: stored.map((f) => f.text),
  });
}

/** The carry-over of a note from its previous index, or null when it has no single one. */
export async function readNoteCarry(
  supabase: Client,
  documentId: string,
): Promise<NoteCarry | null> {
  // Every read is paged: the API returns 1,000 rows at most, and a long note has more.
  const rows = await all((from, to) =>
    supabase
      .rpc("note_carry_sources", { p_document_id: documentId })
      .order("item_id")
      .order("input_name")
      .order("check_id")
      .range(from, to),
  );
  const earlierDocument = rows[0]?.earlier_document_id;
  if (!earlierDocument) return null;
  const [readingA, readingB, fragments, items, carried, checks] = await Promise.all([
    readNote(supabase, earlierDocument),
    readNote(supabase, documentId),
    all((from, to) =>
      supabase
        .from("fragment")
        .select("id, ordinal, text")
        .eq("document_id", documentId)
        .order("ordinal")
        .range(from, to),
    ),
    all((from, to) =>
      supabase.rpc("note_items", { p_document_id: documentId }).order("item_id").range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("note_item_carry")
        .select("item_id")
        .eq("document_id", documentId)
        .order("item_id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .rpc("note_carry_checks", { p_document_id: documentId })
        .order("earlier_check_id")
        .range(from, to),
    ),
  ]);
  const carriedItems = new Set(carried.map((c) => c.item_id));
  const earlier: EarlierItem[] = rows.map((r) => ({
    itemId: r.item_id,
    rowId: r.row_id,
    quantity: r.quantity,
    value: r.value,
    unit: r.unit,
    passage: r.passage,
    fragmentOrdinal: r.fragment_ordinal,
    carriedItemId: r.carried_item_id,
    word: r.word,
  }));
  // `withdrawn` is a decision on a requirement by a change order (audit lot 5), never on a line
  // of a note's inventory: such a status is not a line of B.
  const later: LaterItem[] = items.flatMap((i) =>
    i.status === "withdrawn"
      ? []
      : [
          {
            itemId: i.item_id,
            rowId: i.row_id,
            status: i.status,
            origin: i.origin,
            quantity: i.quantity,
            value: i.value,
            unit: i.unit,
            passage: i.passage,
            fragmentId: i.fragment_id,
            carried: carriedItems.has(i.item_id),
          },
        ],
  );
  return {
    earlierIndex: rows[0]?.earlier_index ?? "",
    lists: matchCarry(earlier, readingA.values, readingB.values, fragments, later),
    checks: checks.map((c) => ({
      earlierCheckId: c.earlier_check_id,
      rule: c.rule,
      objectLabel: c.object_label,
      reason: (c.reason ?? null) as CarryCheckReason | null,
      checkId: c.check_id,
    })),
  };
}

/**
 * Carries the lines a person selected, among those this server finds unchanged now: a line the
 * screen showed and that is no longer unchanged is refused, never carried.
 */
export async function carryLines(supabase: Client, documentId: string, earlierItemIds: string[]) {
  const carry = await readNoteCarry(supabase, documentId);
  if (!carry) return { ok: false as const, error: "noEarlier" as const };
  const unchanged = new Map(carry.lists.unchanged.map((u) => [u.earlier.itemId, u]));
  const lines = earlierItemIds.map((id) => unchanged.get(id));
  if (lines.some((l) => !l)) return { ok: false as const, error: "notUnchanged" as const };
  const { error } = await supabase.rpc("carry_note_items", {
    p_document_id: documentId,
    p_items: lines.map((l) => ({
      earlier_item_id: l?.earlier.itemId,
      earlier_row_id: l?.earlier.rowId,
      fragment_id: l?.fragmentId,
      anchor: l?.anchor ?? null,
    })),
  });
  return error ? { ok: false as const, error: carryRefusal(error.code) } : { ok: true as const };
}

/** Maps a database refusal to a code the screen translates. */
export function carryRefusal(code: string | undefined) {
  if (code === "AR003") return "stale" as const;
  if (code === "AR210") return "noEarlier" as const;
  if (code === "AR212") return "alreadyCarried" as const;
  if (code === "AR213") return "ambiguous" as const;
  if (code === "AR214") return "notCurrent" as const;
  if (code === "AR215") return "notEligible" as const;
  if (code === "AR217") return "decided" as const;
  if (code === "AR071") return "citation" as const;
  if (code === "42501") return "forbidden" as const;
  return "invalid" as const;
}
