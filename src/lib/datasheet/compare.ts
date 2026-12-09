// The datasheet comparison of R22 (step 63 of docs/PLAN-v3.md): which requirements a datasheet
// may be compared with, one bounded model call, and the checks the server applies to what comes
// back. Pure: the database access lives in compare.server.ts; the bench calls this directly.
import { locatePassage, MIN_PASSAGE_CHARS, norm } from "../assessment/verify";
import { type DatasheetModel, LlmError, type Prompt, type TokenUsage } from "../llm";
import {
  datasheetUnitKind,
  foldUnit,
  GROUP_SEPARATORS,
  megaPrefix,
  neverBeforeANumber,
  pipingUnit,
  sprinklerUnit,
  THRESHOLD_PATTERN,
  thresholdWritten,
  UNIT_KINDS,
  unitWrittenAsRead,
  unitWrittenExactly,
} from "../requirements/values";
import { buildDatasheetPrompt } from "./prompt";
import type {
  ComparisonOutcome,
  DatasheetFlag,
  DatasheetInput,
  DatasheetRowKind,
  DocumentLanguage,
  RequirementQuantity,
} from "./values";

/** Requirements sent in one call. */
export const MAX_REQUIREMENTS = 60;

/** One decision on a requirement, in `seq` order. */
export type RegisterVersion = {
  id: string;
  status: "proposed" | "validated" | "rejected" | "withdrawn";
  text: string;
  passage: string | null;
  /** The document of the fragment the version cites; null when it cites a clause of a standard. */
  documentId: string | null;
  quantity: RequirementQuantity | null;
};
export type RegisterRequirement = {
  id: string;
  workPackageId: string | null;
  /**
   * The version that applies, as `requirement_decision` reads it (R35: a change-order version
   * only while its change order is in force); when absent, the latest decided version.
   */
  decisionId?: string | null;
  versions: RegisterVersion[];
};
export type Candidate = {
  requirementId: string;
  versionId: string;
  text: string;
  passage: string;
  quantity: RequirementQuantity | null;
};

const wordsOf = (text: string) =>
  (
    text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).filter((w) => w.length >= 4);

/**
 * The requirements a datasheet may be compared with: the version in force (the latest decision
 * that is not `proposed`, if it validates, as `requirement_decision` reads it) cites a contract
 * document of the baseline in force, and the requirement is of the datasheet's work package or of
 * none. A datasheet with no work package is compared with the common requirements only.
 */
export function selectRequirements(
  register: RegisterRequirement[],
  scope: {
    inBaseline: ReadonlySet<string>;
    workPackageId: string | null;
    /** R91: a quote prices equipment of several work packages; theirs are compared too. */
    workPackageIds?: ReadonlySet<string>;
    datasheetText: string;
  },
): Candidate[] {
  const candidates = register.flatMap((r) => {
    const decided =
      r.decisionId !== undefined
        ? r.versions.find((v) => v.id === r.decisionId)
        : r.versions.filter((v) => v.status !== "proposed").at(-1);
    if (decided?.status !== "validated" || !decided.passage || !decided.documentId) return [];
    if (!scope.inBaseline.has(decided.documentId)) return [];
    if (
      r.workPackageId !== null &&
      r.workPackageId !== scope.workPackageId &&
      !scope.workPackageIds?.has(r.workPackageId)
    )
      return [];
    const { id: versionId, text, passage, quantity } = decided;
    return [{ requirementId: r.id, versionId, text, passage, quantity }];
  });
  if (candidates.length <= MAX_REQUIREMENTS) return candidates;
  // shortcut: past the cap, only the requirements sharing the most words with the datasheet are
  // compared; upgrade to several calls if real work packages exceed it.
  const sheet = new Set(wordsOf(scope.datasheetText));
  return candidates
    .map((c, i) => ({ c, i, score: wordsOf(c.passage).filter((w) => sheet.has(w)).length }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, MAX_REQUIREMENTS)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.c);
}

export type ComparisonRow = {
  kind: DatasheetRowKind;
  characteristic: {
    fragmentId: string;
    passage: string;
    value: string | null;
    unit: string | null;
  } | null;
  requirement: { requirementId: string; versionId: string; passage: string } | null;
  flag: DatasheetFlag | null;
};

export type Comparison = {
  outcome: ComparisonOutcome;
  rows: ComparisonRow[];
  /** Rows of the model the server dropped: a citation that fails, a row twice. */
  removed: number;
  sent: { fragments: string[]; requirements: string[] };
  usage?: TokenUsage;
};

/**
 * R28: while the comparison is not validated, a value found within its bound in a fire safety
 * datasheet (fireSafetyReason, fire-safety.ts) is counted, never shown.
 */
export function displayedRows<T extends { flag: DatasheetFlag | null }>(
  rows: T[],
  scope: {
    indicative: boolean;
    fireSafety: boolean;
    /**
     * A row paired with an emergency lighting requirement (maintainer, 2026-12-07) is fire safety
     * in any datasheet: hidden when found within while the fire safety feature is not validated.
     */
    fireSafetyRow?: (row: T) => boolean;
    fireSafetyIndicative?: boolean;
  },
): { shown: T[]; hidden: number } {
  const shown = rows.filter(
    (r) =>
      r.flag !== "within" ||
      !(
        (scope.indicative && scope.fireSafety) ||
        ((scope.fireSafetyIndicative ?? true) && (scope.fireSafetyRow?.(r) ?? false))
      ),
  );
  return { shown, hidden: rows.length - shown.length };
}

/** A value that one reading of the document's language could take for another number. */
export function ambiguousValue(language: DocumentLanguage, value: string): boolean {
  // English groups thousands with a comma ("2,300"); French writes decimals with one, and a
  // point before three digits ("2.300") is a grouping a French reader could take either way.
  return language === "english" ? value.includes(",") : /\.\d{3}(?!\d)/.test(value);
}

const SPACE = "[ \\u00a0\\u202f]";
// A sign, a multiplier, a bound, a range or a foreign grouping just before the value changes what
// it states ("-50 Pa", "2 x 500 W", "≤ 70 dB(A)", "200 à 500 m³/h", "1'500 m³/h").
export const MISREAD_BEFORE =
  /(?:[-\u2013\u2212'\u2019\u00d7/<>\u2264\u2265~\u2248\u00b1]|(?:^|[\s(\d])x|(?:^|[\s(])(?:à|a|to|et|and|entre|between|max|min)\.?)\s*$/iu;

/** What after "12 m" makes it a head in metres of water column and no length (lower-cased). */
const HEAD_AFTER_METRE =
  /^\s*(?:ce(?![\p{L}\p{N}])|wc(?![\p{L}\p{N}])|h2o(?![\p{L}\p{N}])|c\.e|d(?:e\s+(?:la\s+)?colonne|['\u2019]\s*eau))/u;
/** What after "0,035 W/m" makes it a thermal conductivity ("W/m K", "W/m°C", "W/m.°C", "W/m-K"). */
const CONDUCTIVITY_AFTER_WATT_PER_METRE =
  /^\s*[-\u2010\u2011\u2212^\u00b7.]?\s*(?:°|k(?![\p{L}\p{N}]))/u;

/**
 * The value and unit when both are read without doubt from the passage, else null. The value
 * returned is the slice of the passage, with its own spaces, so that the database finds it there.
 * A sprinkler unit (R69: l/min, mm/min, l/min/m2, mbar, bar/m, mbar/m, kPa/m, Pa/m, the K factor
 * l/min/bar0.5 or l/min/bar^0.5) is read in either case of the L and never with a mega prefix,
 * nor when it goes on ("5 l/min.m2"); so is a piping unit (R78: mCE or m CE, l, W/m), which never
 * goes on either ("0.035 W/m.K") and is never "MCE" (a mega prefix). An electrical unit (R55) or a low-current one (R62: Ah, mAh,
 * h, min) is read only as written, in its case ("15 kA", never "3 a 4 semaines"; "72h", never "72 hours"), and "A", "h" and "min"
 * never before a number ("3 A 4 SEMAINES", the clock time "14 h 30"), nor "min" after hours
 * ("1 h 30 min"); a unit written with a mega prefix ("500 MVA", "2 MW", "3 MAh") is never read.
 */
export function readValue(
  language: DocumentLanguage,
  passage: string,
  value: string,
  unit: string,
): { value: string; unit: string } | null {
  const v = value.trim();
  const u = unit.trim();
  const exact = unitWrittenExactly(u);
  if (!v || !u || megaPrefix(u)) return null;
  if (
    exact
      ? !unitWrittenAsRead(u)
      : !(foldUnit(u) in UNIT_KINDS || sprinklerUnit(u) || pipingUnit(u))
  )
    return null;
  if (!THRESHOLD_PATTERN.test(v) || ambiguousValue(language, v)) return null;
  if (!thresholdWritten(passage, v, u)) return null;
  const digits = v.replace(/\./g, "\\.").replace(GROUP_SEPARATORS, SPACE);
  const candidates = new RegExp(`(?<![\\d.,]|\\d${SPACE})${digits}(?![\\d.,]\\d)`, "gu");
  for (const m of passage.matchAll(candidates)) {
    const written = passage
      .slice(m.index + m[0].length)
      .normalize("NFKC")
      .replace(/^\s*/, "");
    const after = exact ? written : written.toLowerCase();
    // R78: a metre of water column is as written, with one space inside or none ("m CE", "mCE").
    const spaced = foldUnit(u) === "mce" ? /^m ?ce/.exec(after)?.[0] : undefined;
    if (foldUnit(u) === "mce" && !spaced) continue;
    const expected = spaced ?? (exact ? u : foldUnit(u));
    const rest = after.slice(expected.length);
    if (!after.startsWith(expected) || /^[\p{L}\p{N}/]/u.test(rest) || megaPrefix(written))
      continue;
    // "3 A 4 SEMAINES": a capital A between two numbers is the French range word, not amperes;
    // "14 h 30" is a clock time and "1 h 30 min" a compound duration, not a lone "h" or "min".
    if (exact && neverBeforeANumber(u) && /^\s*\d/u.test(rest)) continue;
    if (u === "min" && /\d\s*h\s*$/u.test(passage.slice(0, m.index))) continue;
    // Adversarial review of R62: a unit that goes on is another unit. An exponent or a joining
    // mark before a letter or digit ("1450 min-1", "min⁻¹", "6 h-1", "17 A.h", "17 A·h"), an
    // ampere followed by an hour ("17 A h", a charge), "24 h sur 24" (a schedule), "2 j 12 h"
    // (a duration in days and hours) are never read.
    if (exact) {
      if (/^\s*[-\u2010\u2011\u2212^\u00b7.][\p{L}\p{N}]/u.test(rest)) continue;
      if ((u === "A" || u === "mA") && /^[\s.\u00b7]*h(?!\p{L})/u.test(rest)) continue;
      if (u === "h" && /^\s*sur\b/u.test(rest)) continue;
      if (
        (u === "h" || u === "min") &&
        /\d\s*(?:j|jours?|d|days?)\s*$/iu.test(passage.slice(0, m.index))
      )
        continue;
    }
    // R78: "12 m CE" is a head in metres of water column, never twelve metres; nor "12 m WC",
    // "12 m C.E.", "12 m H2O", "12 m de colonne d'eau" or "12 m d'eau" (review of 1.6, S1).
    if (foldUnit(u) === "m" && HEAD_AFTER_METRE.test(rest)) continue;
    // A litre or a metre of water column followed by a slash is a flow or a loss per metre ("5 l /
    // min", "0.02 mCE / m"), and a loss per metre followed by a slash is another quantity; a
    // steel grade is no litre ("inox 316 L", "304L"); a conductivity written "W/m K", "W/m°C",
    // "W/m.°C" is not a loss per metre (reviews M2 and S1).
    if (["l", "mce", "w/m"].includes(foldUnit(u)) && /^\s*\//u.test(rest)) continue;
    if (foldUnit(u) === "l" && /^(?:304|316)$/.test(v)) continue;
    if (foldUnit(u) === "w/m" && CONDUCTIVITY_AFTER_WATT_PER_METRE.test(rest)) continue;
    // R69: a sprinkler unit that goes on is another unit: a joining mark before a letter or a
    // digit ("5 l/min·m2", "5 l/min.m2", "6 mbar-1"). The K factor spelled another way, or in the
    // American unit system, is not in the list at all and is never read.
    if (
      (sprinklerUnit(u) || pipingUnit(u)) &&
      /^\s*[-\u2010\u2011\u2212^\u00b7.][\p{L}\p{N}]/u.test(rest)
    )
      continue;
    // The value next to its unit is read only when nothing before it changes its meaning. For a
    // unit written exactly, a multiplier earlier in the same clause counts too ("2 x 12 V 17
    // Ah": two batteries in series or in parallel, never the capacity of the whole).
    const clause =
      passage
        .slice(0, m.index)
        .split(/[;:]|\.(?!\d)/u)
        .at(-1) ?? "";
    if (exact && /\d\s*[x\u00d7]\s*\d/iu.test(clause)) return null;
    return MISREAD_BEFORE.test(passage.slice(0, m.index)) ? null : { value: m[0], unit: u };
  }
  return null;
}

// Factors to the base unit of each dimension, as fractions, so that a bound is compared exactly.
export const FACTORS: Record<string, [bigint, bigint]> = {
  m: [1n, 1n],
  cm: [1n, 100n],
  mm: [1n, 1000n],
  m2: [1n, 1n],
  cm2: [1n, 10_000n],
  mm2: [1n, 1_000_000n],
  "m3/h": [1n, 1n],
  "m3/s": [3600n, 1n],
  "l/s": [18n, 5n],
  "l/h": [1n, 1000n],
  "m/s": [1n, 1n],
  pa: [1n, 1n],
  kpa: [1000n, 1n],
  bar: [100_000n, 1n],
  w: [1n, 1n],
  kw: [1000n, 1n],
  "db(a)": [1n, 1n],
  // R55: the electrical units of R49.
  a: [1n, 1n],
  ka: [1000n, 1n],
  ma: [1n, 1000n],
  v: [1n, 1n],
  kv: [1000n, 1n],
  va: [1n, 1n],
  kva: [1000n, 1n],
  lx: [1n, 1n],
  lux: [1n, 1n],
  // R62: the low-current units of R57, in ampere-hours and in hours.
  ah: [1n, 1n],
  mah: [1n, 1000n],
  h: [1n, 1n],
  min: [1n, 60n],
  // R69: the sprinkler units of R64. A flow in litres per minute is 0.06 m3/h; the densities are
  // in litres per minute per square metre (a millimetre per minute is one of them), the K factors
  // each in their own unit, the pressure in pascals (a millibar is 100 Pa) and the linear losses
  // in pascals per metre.
  "l/min": [3n, 50n],
  "mm/min": [1n, 1n],
  "l/min/m2": [1n, 1n],
  "l/min/bar0.5": [1n, 1n],
  "l/min/bar^0.5": [1n, 1n],
  mbar: [100n, 1n],
  "pa/m": [1n, 1n],
  "kpa/m": [1000n, 1n],
  "bar/m": [100_000n, 1n],
  "mbar/m": [100n, 1n],
  // R78: the piping units. A metre of water column is exactly 9.80665 kPa, 980665 / 100 pascals; the
  // litre is its own base (a volume compares with a volume only); a loss per metre of pipe is
  // in watts per metre, a dimension of its own.
  mce: [980_665n, 100n],
  l: [1n, 1n],
  "w/m": [1n, 1n],
};

/** A written value in the base unit, as numerator and denominator. */
export function rational(written: string, unit: string): [bigint, bigint] | null {
  const factor = megaPrefix(unit) ? undefined : FACTORS[foldUnit(unit)];
  if (!factor || !THRESHOLD_PATTERN.test(written)) return null;
  const [whole = "", decimals = ""] = written.replace(GROUP_SEPARATORS, "").split(/[.,]/);
  return [BigInt(whole + decimals) * factor[0], 10n ** BigInt(decimals.length) * factor[1]];
}

/**
 * The flag of a pair, computed here, never by the model: `gap` or `within` when the stated value
 * and the requirement's bound (threshold widened by its tolerance, floored at zero on a minimum,
 * as the engine reads it) are quantities of the same dimension, `to_compare` otherwise.
 */
export function flagOf(
  value: string | null,
  unit: string | null,
  quantity: RequirementQuantity | null,
): DatasheetFlag {
  if (value === null || unit === null || !quantity) return "to_compare";
  const dimension = datasheetUnitKind(unit);
  if (!dimension || dimension !== datasheetUnitKind(quantity.unit)) return "to_compare";
  const v = rational(value, unit);
  const t = rational(quantity.threshold, quantity.unit);
  const tol = rational(quantity.tolerance ?? "0", quantity.unit);
  if (!v || !t || !tol) return "to_compare";
  const maximum = quantity.comparator === "le" || quantity.comparator === "lt";
  // bound = t ± tol over a common denominator.
  let bound: [bigint, bigint] = [
    t[0] * tol[1] + (maximum ? 1n : -1n) * tol[0] * t[1],
    t[1] * tol[1],
  ];
  if (bound[0] < 0n) bound = [0n, 1n];
  const left = v[0] * bound[1];
  const right = bound[0] * v[1];
  const meets =
    quantity.comparator === "le"
      ? left <= right
      : quantity.comparator === "lt"
        ? left < right
        : quantity.comparator === "ge"
          ? left >= right
          : left > right;
  return meets ? "within" : "gap";
}

/**
 * One bounded call for one datasheet, then the server's checks: a characteristic cites an exact
 * passage of a fragment sent, of at least MIN_PASSAGE_CHARS letters and digits, with a value kept
 * only when it is written there with its unit and cannot be misread; a requirement is one sent,
 * cited by an exact passage of its validated passage. A row whose given side fails is dropped and
 * counted; a requirement or a characteristic appears once, pairs first. Nothing found is normal.
 */
export async function compareDatasheet(
  model: DatasheetModel,
  input: {
    language: DocumentLanguage;
    fragments: { id: string; text: string }[];
    requirements: Candidate[];
  },
  /** R91: a quote of the tender file is read under a prompt of its own; the checks are these. */
  prompt: (input: DatasheetInput) => Prompt = buildDatasheetPrompt,
): Promise<Comparison> {
  const sent = {
    fragments: input.fragments.map((f) => f.id),
    requirements: input.requirements.map((r) => r.requirementId),
  };
  if (input.fragments.length === 0) return { outcome: "nothing_found", rows: [], removed: 0, sent };
  const fragments = new Map(input.fragments.map((f, i) => [`f${i + 1}`, f]));
  const requirements = new Map(input.requirements.map((r, i) => [`r${i + 1}`, r]));
  const aliased = {
    language: input.language,
    fragments: [...fragments].map(([id, f]) => ({ id, text: f.text })),
    requirements: [...requirements].map(([id, r]) => ({ id, text: r.text, passage: r.passage })),
  };
  let answer: Awaited<ReturnType<DatasheetModel["compareDatasheet"]>>;
  try {
    answer = await model.compareDatasheet(prompt(aliased), aliased);
  } catch (error) {
    if (error instanceof LlmError) return { outcome: "model_error", rows: [], removed: 0, sent };
    throw error;
  }

  let removed = 0;
  const checked: ComparisonRow[] = [];
  for (const row of answer.rows) {
    let characteristic: ComparisonRow["characteristic"] = null;
    let requirement: (ComparisonRow["requirement"] & { candidate: Candidate }) | null = null;
    if (row.characteristic) {
      const fragment = fragments.get(row.characteristic.fragment_id);
      const passage = fragment && locatePassage(fragment.text, row.characteristic.passage);
      if (fragment && passage && norm(passage).length >= MIN_PASSAGE_CHARS) {
        const read = readValue(
          input.language,
          passage,
          row.characteristic.value,
          row.characteristic.unit,
        );
        characteristic = {
          fragmentId: fragment.id,
          passage,
          value: read?.value ?? null,
          unit: read?.unit ?? null,
        };
      }
    }
    if (row.requirement) {
      const candidate = requirements.get(row.requirement.requirement_id);
      const passage = candidate && locatePassage(candidate.passage, row.requirement.passage);
      if (candidate && passage && norm(passage).length >= MIN_PASSAGE_CHARS)
        requirement = {
          requirementId: candidate.requirementId,
          versionId: candidate.versionId,
          passage,
          candidate,
        };
    }
    const failed =
      (row.characteristic && !characteristic) ||
      (row.requirement && !requirement) ||
      (!characteristic && !requirement);
    if (failed) {
      removed++;
      continue;
    }
    if (characteristic && requirement) {
      const { candidate, ...cited } = requirement;
      checked.push({
        kind: "pair",
        characteristic,
        requirement: cited,
        flag: flagOf(characteristic.value, characteristic.unit, candidate.quantity),
      });
    } else if (characteristic) {
      // A characteristic without requirement is listed only when it states a value.
      if (characteristic.value === null) {
        removed++;
        continue;
      }
      checked.push({ kind: "no_requirement", characteristic, requirement: null, flag: null });
    } else if (requirement) {
      const { candidate: _, ...cited } = requirement;
      checked.push({
        kind: "no_characteristic",
        characteristic: null,
        requirement: cited,
        flag: null,
      });
    }
  }

  // Pairs first: a requirement or a characteristic shown in a pair is not listed again alone.
  const order: DatasheetRowKind[] = ["pair", "no_characteristic", "no_requirement"];
  const seenRequirement = new Set<string>();
  const seenCharacteristic = new Set<string>();
  const rows: ComparisonRow[] = [];
  for (const kind of order)
    for (const r of checked.filter((x) => x.kind === kind)) {
      const c = r.characteristic;
      const charKey = c && `${c.fragmentId}|${norm(c.passage)}|${c.value ?? ""}`;
      if (
        (r.requirement && seenRequirement.has(r.requirement.requirementId)) ||
        (charKey && seenCharacteristic.has(charKey))
      ) {
        removed++;
        continue;
      }
      if (r.requirement) seenRequirement.add(r.requirement.requirementId);
      if (charKey) seenCharacteristic.add(charKey);
      rows.push(r);
    }
  return {
    outcome: rows.length > 0 ? "compared" : "nothing_found",
    rows,
    removed,
    sent,
    ...(answer.usage ? { usage: answer.usage } : {}),
  };
}
