// R96: a note's inventory carried over to its next index. Pure matching, no model: the decided
// items of the note at the previous index (A) are looked for among the values the reader finds in
// the new note (B), each by what it is of (its label, its folded unit and the passage the value is
// written in). One value of B answers one item of A at most; whatever is found more than once, on
// either side, is left to a person. Nothing here decides: a person confirms each carried line.

import type { StatedValue, ValueAnchor } from "./extract";

/** A decided item of A, as note_carry_sources returns it. */
export type EarlierItem = {
  itemId: string;
  rowId: string;
  quantity: string;
  value: string;
  unit: string | null;
  passage: string;
  fragmentOrdinal: number;
  /** Already carried to B, or given a person's word: not matched again. */
  carriedItemId: string | null;
  word: "withdrawn" | "found" | null;
};

/** The latest row of an item of B. */
export type LaterItem = {
  itemId: string;
  rowId: string;
  status: "proposed" | "validated" | "rejected";
  origin: string;
  quantity: string;
  value: string;
  unit: string | null;
  passage: string;
  fragmentId: string;
  /** Carried over from A, whatever was decided on it since. */
  carried: boolean;
};

export type LaterFragment = { id: string; ordinal: number; text: string };

export type Unchanged = {
  earlier: EarlierItem;
  fragmentId: string;
  /** Where the value sits in B, as the reader found it; never "reads two ways". */
  anchor: (ValueAnchor & { rounded?: boolean }) | null;
  /** A proposal of B on the same passage and value: the carry decides it, no line twice. */
  proposal: LaterItem | null;
  /** A proposal of B that cites an overlapping passage: a person rejects it if it is the same. */
  overlaps: LaterItem[];
};

export type Changed = {
  earlier: EarlierItem;
  /** The value B states for the same quantity. */
  value: string;
  unit: string | null;
  passage: string;
  fragmentId: string | null;
  ambiguous: boolean;
  /** The line of B on that value, if one was proposed or decided. */
  later: LaterItem | null;
};

export type CarryLists = {
  unchanged: Unchanged[];
  changed: Changed[];
  /** Found more than once in A or in B: a person finds it by hand. */
  repeated: EarlierItem[];
  /** Not found in B. */
  gone: EarlierItem[];
  /** Not traced to a value the reader found in A (entered or corrected by hand). */
  byHand: EarlierItem[];
  /** Lines of B that answer no item of A. */
  added: LaterItem[];
  /** Items of A already carried or given a word. */
  disposed: EarlierItem[];
};

/** What a value is of: its label (or its column's header), trimmed, lower-cased, spaces collapsed. */
export const labelKey = (v: Pick<StatedValue, "label" | "header">) =>
  (v.label ?? v.header ?? "").trim().toLowerCase().replace(/\s+/g, " ");

const keyOf = (v: StatedValue) => `${labelKey(v)}\u0000${v.unit ?? ""}\u0000${v.passage}`;

const overlap = (a: string, b: string) => a.includes(b) || b.includes(a);

/** The value of A's own reading an item was decided from, or null when none or several. */
function ownValue(item: EarlierItem, readingA: StatedValue[]) {
  const found = readingA.filter(
    (v) =>
      v.fragment === item.fragmentOrdinal &&
      v.value === item.value &&
      (v.unit ?? null) === (item.unit ?? null) &&
      overlap(item.passage, v.passage),
  );
  return found.length === 1 ? found[0] : null;
}

export function matchCarry(
  earlier: EarlierItem[],
  readingA: StatedValue[],
  readingB: StatedValue[],
  fragmentsB: LaterFragment[],
  later: LaterItem[],
): CarryLists {
  const lists: CarryLists = {
    unchanged: [],
    changed: [],
    repeated: [],
    gone: [],
    byHand: [],
    added: [],
    disposed: [],
  };
  const fragmentOf = new Map(fragmentsB.map((f) => [f.ordinal, f]));
  const keysA = new Map<string, number>();
  for (const v of readingA) keysA.set(keyOf(v), (keysA.get(keyOf(v)) ?? 0) + 1);
  const live = later.filter((l) => l.status !== "rejected");
  // First pass: the value of B each item of A points at, by key, else by label and kind.
  const target = new Map<EarlierItem, StatedValue>();
  const claims = new Map<StatedValue, number>();
  for (const item of earlier) {
    if (item.carriedItemId || item.word) {
      lists.disposed.push(item);
      continue;
    }
    const own = ownValue(item, readingA);
    if (!own) {
      lists.byHand.push(item);
      continue;
    }
    if ((keysA.get(keyOf(own)) ?? 0) > 1) {
      lists.repeated.push(item);
      continue;
    }
    let found = readingB.filter((v) => keyOf(v) === keyOf(own));
    if (found.length === 0)
      found = readingB.filter(
        (v) =>
          labelKey(v) !== "" &&
          labelKey(v) === labelKey(own) &&
          (own.kind ? v.kind === own.kind : (v.unit ?? null) === (own.unit ?? null)),
      );
    const [only, ...more] = found;
    if (!only) lists.gone.push(item);
    else if (more.length > 0) lists.repeated.push(item);
    else {
      target.set(item, only);
      claims.set(only, (claims.get(only) ?? 0) + 1);
    }
  }
  // Second pass: one value of B answers one item of A at most.
  const answered = new Set<StatedValue>();
  for (const [item, b] of target) {
    if ((claims.get(b) ?? 0) > 1) {
      lists.repeated.push(item);
      continue;
    }
    answered.add(b);
    const fragment = fragmentOf.get(b.fragment) ?? null;
    const onValue = live.filter(
      (l) => l.fragmentId === fragment?.id && l.value === b.value && overlap(l.passage, b.passage),
    );
    const same = onValue.filter((l) => l.passage === item.passage);
    const proposal = same.length === 1 && same[0]?.status === "proposed" ? same[0] : null;
    if (
      fragment?.text.includes(item.passage) &&
      b.value === item.value &&
      (b.unit ?? null) === (item.unit ?? null) &&
      !b.ambiguous &&
      same.length <= 1 &&
      (same.length === 0 || proposal)
    ) {
      lists.unchanged.push({
        earlier: item,
        fragmentId: fragment.id,
        anchor: b.anchor ? { ...b.anchor, ...(b.rounded && { rounded: true }) } : null,
        proposal,
        overlaps: onValue.filter((l) => l !== proposal && l.status === "proposed"),
      });
    } else {
      lists.changed.push({
        earlier: item,
        value: b.value,
        unit: b.unit,
        passage: b.passage,
        fragmentId: fragment?.id ?? null,
        ambiguous: b.ambiguous,
        later: onValue[0] ?? null,
      });
    }
  }
  // Lines of B no item of A answers: not carried, and on no value an item of A was matched to.
  const usedFragments = [...answered].map((b) => ({ id: fragmentOf.get(b.fragment)?.id, b }));
  lists.added = live.filter(
    (l) =>
      !l.carried &&
      !usedFragments.some(
        ({ id, b }) => id === l.fragmentId && l.value === b.value && overlap(l.passage, b.passage),
      ),
  );
  return lists;
}
