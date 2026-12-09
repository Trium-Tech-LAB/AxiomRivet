// R100, part 1: the electrical loads reconciled between trades. Each equipment line of a package
// that is not an electrical power one, stating an electrical power (in a validated item of a
// current note of its package, or in a value of its datasheet a person validated), is looked for
// by its tag in the validated items of the current notes of the electrical power packages (the
// power balance, R50). Pure: the caller gathers only what the account reads (R11).
//
// The server compares the two written powers as written values and units, exactly, never through
// the rule engine: nothing here is a check result. Only possible gaps are listed, each with its
// sources; an item found is counted, never listed, and nothing here says the loads have no gap.
// Every count is the length of its list (invariant 5).

import { rational } from "../datasheet/compare";
import { tagKey } from "../equipment/lines";
import { canonical } from "../smoke/reconcile";
import { findTags, type TagPattern } from "../tags/pattern";

/** The two electrical power dimensions; an apparent power is never compared with an active one. */
export type PowerKind = "power" | "apparent_power";

/** A written power and where it is written. */
export type PowerSource = {
  /** A note item, or a check input validated from a datasheet. */
  origin: "note" | "datasheet";
  /** The note item's id, or the check input's. */
  id: string;
  documentId: string;
  /** The document as shown (register code and index). */
  document: string;
  fragmentId: string;
  passage: string;
  value: string;
  unit: string;
  kind: PowerKind;
};

export type EquipmentIn = {
  id: string;
  tag: string;
  designation: string;
  workPackageId: string;
  /** Of a smoke control, low-current (fire detection) or sprinkler package. */
  fireSafety: boolean;
  /** The powers stated for it on its own side. */
  stated: PowerSource[];
};

/** A validated item of a power balance note, with the text the tags are read in. */
export type BalanceIn = PowerSource & { text: string; workPackageId: string };

export const LOAD_LISTS = [
  "stated_not_in_balance",
  "balance_not_on_list",
  "powers_differ",
  "not_sought",
] as const;
export type LoadList = (typeof LOAD_LISTS)[number];

export type BalanceTag = { item: BalanceIn; tag: string };
export type PowerPair = { equipment: EquipmentIn; stated: PowerSource; balance: BalanceIn };

export type LoadReconciliation = {
  /** An equipment stating a power whose tag no balance item names. */
  stated_not_in_balance: EquipmentIn[];
  /** A tag a balance item names that is on no line of the equipment list. */
  balance_not_on_list: BalanceTag[];
  /** A stated power and a balance power of the same dimension whose written values differ. */
  powers_differ: PowerPair[];
  /** An equipment stating a power whose tag the project's pattern cannot read. */
  not_sought: EquipmentIn[];
  counts: {
    /** Equipment of the other trades stating a power. */
    stating: number;
    /** Of them, named by a balance item. */
    found: number;
    /** Of them, every stated power equal to a balance power of its dimension. */
    sameValue: number;
    /** Found, but no stated power has a balance power of its dimension to compare with. */
    notCompared: number;
    /** Balance items of the electrical power packages, and those naming a tag. */
    balanceItems: number;
    balanceTagged: number;
  };
};

/** Two written values of the same dimension, compared exactly; null when one cannot be read. */
export function sameValue(a: PowerSource, b: PowerSource): boolean | null {
  if (a.kind !== b.kind) return null;
  const x = rational(a.value, a.unit);
  const y = rational(b.value, b.unit);
  if (!x || !y) return null;
  return x[0] * y[1] === y[0] * x[1];
}

/**
 * Whether a text names the tag of key `key` (separators removed), as the database's
 * public.text_names_tag reads it: no pattern needed, the line's own tag is known.
 */
export function textNamesTag(text: string, key: string): boolean {
  if (!/^[A-Z0-9]+$/.test(key)) return false;
  const folded = text.toUpperCase().replace(/([A-Z0-9])[-_./ ]([0-9])/g, "$1$2");
  return new RegExp(`(^|[^A-Z0-9])${key}($|[^A-Z0-9])`).test(folded);
}

/** The tags a text names, as keys (separators removed), read with the project's pattern. */
export const tagsIn = (text: string, pattern: TagPattern) => [
  ...new Set(findTags(text, pattern).map((m) => tagKey(m.tag))),
];

/**
 * `equipment` are the lines of the other trades, `allTags` the tags of every line of the list
 * (every trade), `balance` the power balance items. Without a pattern no tag is read: every
 * equipment stating a power is listed as not looked for, and no balance tag is read.
 */
export function reconcileLoads(
  equipment: EquipmentIn[],
  allTags: string[],
  balance: BalanceIn[],
  pattern: TagPattern | null,
): LoadReconciliation {
  const stating = equipment.filter((e) => e.stated.length > 0);
  const out: LoadReconciliation = {
    stated_not_in_balance: [],
    balance_not_on_list: [],
    powers_differ: [],
    not_sought: [],
    counts: {
      stating: stating.length,
      found: 0,
      sameValue: 0,
      notCompared: 0,
      balanceItems: balance.length,
      balanceTagged: 0,
    },
  };
  const byKey = new Map<string, BalanceIn[]>();
  if (pattern)
    for (const b of balance) {
      const keys = tagsIn(b.text, pattern);
      if (keys.length > 0) out.counts.balanceTagged += 1;
      for (const k of keys) byKey.set(k, [...(byKey.get(k) ?? []), b]);
    }
  for (const e of stating) {
    const read = canonical(e.tag, pattern);
    if (read === null) {
      out.not_sought.push(e);
      continue;
    }
    const items = byKey.get(tagKey(read)) ?? [];
    if (items.length === 0) {
      out.stated_not_in_balance.push(e);
      continue;
    }
    out.counts.found += 1;
    let compared = false;
    let differs = false;
    for (const s of e.stated) {
      const same = items.filter((b) => b.kind === s.kind);
      if (same.length === 0) continue;
      const results = same.map((b) => sameValue(s, b));
      if (results.some((r) => r !== null)) compared = true;
      // A stated power equal to one balance power of its dimension is found; otherwise each
      // balance power it differs from is listed beside it.
      if (results.some((r) => r === true)) continue;
      same.forEach((b, i) => {
        if (results[i] === false) {
          differs = true;
          out.powers_differ.push({ equipment: e, stated: s, balance: b });
        }
      });
    }
    if (!compared) out.counts.notCompared += 1;
    else if (!differs) out.counts.sameValue += 1;
  }
  // Balance tags on no line of the list, of any trade.
  const listed = new Set(
    allTags.map((t) => canonical(t, pattern)).flatMap((t) => (t ? [tagKey(t)] : [])),
  );
  for (const [key, items] of byKey)
    if (!listed.has(key))
      for (const item of items) {
        const tag = findTags(item.text, pattern as TagPattern).find(
          (m) => tagKey(m.tag) === key,
        )?.tag;
        out.balance_not_on_list.push({ item, tag: tag ?? key });
      }
  return out;
}
