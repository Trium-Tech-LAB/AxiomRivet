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
  /**
   * Whether it is compared: false when its text names several tags (a subtotal, "2 x 0,37 kW")
   * or when the line receives several powers of one kind from its datasheet. Still counted.
   */
  comparable: boolean;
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

/**
 * A validated item of a power balance note: `text` (quantity, passage and inputs) is where a tag
 * is found, `ownText` (quantity and passage) where it must be the only tag for its power to be
 * compared.
 */
export type BalanceIn = PowerSource & { text: string; ownText: string; workPackageId: string };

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
  /** The reader reads a current note of an electrical power package: else nothing is sought. */
  balanceRead: boolean;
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
    /** Stated powers set aside: W or kW the item or the requirement does not name electrical. */
    notElectrical: number;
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

const TAG = /^[A-Z][A-Z0-9]{0,9}[-_./ ]?[0-9]{1,6}[A-Z]{0,2}$/;

/**
 * Whether a text names a line's tag, as the database's public.text_names_tag reads it (R22b,
 * R21's rules): dash look-alikes read as "-", the separator optional between the prefix and the
 * number only, the tag standing apart. No pattern is needed: the line's own tag is known.
 */
export function textNamesTag(text: string, tag: string): boolean {
  const written = tag.toUpperCase();
  if (!TAG.test(written)) return false;
  const prefix = written.replace(/[-_./ ]?[0-9]+[A-Z]{0,2}$/, "");
  const number = /[0-9]+[A-Z]{0,2}$/.exec(written)?.[0] ?? "";
  const plain = text.toUpperCase().replace(/[\u2010-\u2015\u2212]/g, "-");
  return new RegExp(
    `(?<![\\p{L}\\p{N}]|[\\p{L}\\p{N}][-_.])${prefix}[-_./ ]?${number}(?![\\p{L}\\p{N}]|[-_.][\\p{L}\\p{N}])`,
    "u",
  ).test(plain);
}

/**
 * Whether a note item or a requirement names an electrical power. A watt or kilowatt is also the
 * unit of a heating or cooling capacity: only one named absorbed, electrical, input or of a motor
 * is read as electrical. A volt-ampere always is.
 */
export const ELECTRICAL_TERMS =
  /absorb|[ée]lectri|electric|moteur|motor|input power|puissance d['\u2019]entr[ée]e/i;
export const namesElectricalPower = (text: string, kind: PowerKind) =>
  kind === "apparent_power" || ELECTRICAL_TERMS.test(text);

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
  balanceRead: boolean,
  notElectrical = 0,
): LoadReconciliation {
  const stating = equipment.filter((e) => e.stated.length > 0);
  const out: LoadReconciliation = {
    balanceRead,
    stated_not_in_balance: [],
    balance_not_on_list: [],
    powers_differ: [],
    not_sought: [],
    counts: {
      stating: stating.length,
      found: 0,
      sameValue: 0,
      notCompared: 0,
      notElectrical,
      balanceItems: balance.length,
      balanceTagged: 0,
    },
  };
  const byKey = new Map<string, BalanceIn[]>();
  if (pattern)
    for (const b of balance) {
      const keys = tagsIn(b.text, pattern);
      if (keys.length > 0) out.counts.balanceTagged += 1;
      // Its power is compared for a tag only when it is that tag's alone: never a subtotal's, nor
      // for a tag its inputs only name.
      const own = tagsIn(b.ownText, pattern);
      for (const k of keys)
        byKey.set(k, [
          ...(byKey.get(k) ?? []),
          { ...b, comparable: b.comparable && own.length === 1 && own[0] === k },
        ]);
    }
  for (const e of stating) {
    const read = canonical(e.tag, pattern);
    if (read === null) {
      out.not_sought.push(e);
      continue;
    }
    // No power balance the reader reads: nothing is looked for in it, nothing is listed missing.
    if (!balanceRead) continue;
    const items = byKey.get(tagKey(read)) ?? [];
    if (items.length === 0) {
      out.stated_not_in_balance.push(e);
      continue;
    }
    out.counts.found += 1;
    let compared = false;
    let differs = false;
    for (const s of e.stated) {
      if (!s.comparable) continue;
      const same = items.filter((b) => b.kind === s.kind && b.comparable);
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
  // Balance tags on no line of the list the reader reads, of any trade.
  // By the line's own key, as the database keys it: a tag written in a form the pattern does not
  // read is still on the list.
  const listed = new Set(allTags.map(tagKey));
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
