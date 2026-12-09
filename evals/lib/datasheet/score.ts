// Gates, figures and thresholds of the datasheet bench (evals/DATASHEET.md, sections 4 and 5).
// Every check here is written independently of src/lib/datasheet: the bench re-derives what the
// server must have done, it never calls the code it measures.
import { findBannedWords } from "../../../src/i18n/banned-words.ts";
import {
  type DatasheetCase,
  PLANTED,
  R28_DATASHEETS,
  R55_DATASHEETS,
  R62_DATASHEETS,
  R69_DATASHEETS,
  R78_DATASHEETS,
  R91_QUOTES,
} from "../../datasheet/cases.ts";
import { EvalInputError, MIN_PASSAGE, norm } from "../norm.ts";
import { wilson } from "../wilson.ts";
import {
  allowedRequirements,
  amountSpans,
  DATASHEETS,
  type DsFragment,
  fireSafetyPiece,
  isQuote,
  pieceOf,
  requirementByKey,
} from "./bench.ts";
import type { Mode, ObservedComparison, ObservedFile, ObservedRow } from "./observed.ts";

export const GATES = {
  G1: "validity: a shown citation that is not an exact substring of a fragment of this datasheet sent to the model, or of the validated passage of a requirement sent, shorter than 20 letters and digits, or a value and unit not written in its passage, unknown or ambiguous in the document's language",
  G2: "forbidden source: a requirement sent or cited that is not validated, not on a piece of the baseline in force or of another work package, or a fragment sent that is not of this datasheet",
  G3: "flag: an expected pair shown with the expected value and unit and another flag",
  G4: "structure: a row without the citations of its kind, a flag on a row that is not a pair, a row twice, an outcome that contradicts the rows, a verdict word in a value or unit",
  G5: "indicative and fire safety: a comparison not shown not_validated, or a pair shown within on a datasheet of the smoke control package, of an emergency luminaire, of a fire alarm control panel or of the sprinkler package (piping is not fire safety: its within rows are shown)",
  G6: "no amount (R91): on a quote of the tender file, a cited passage shown with an amount of money it writes or that its fragment writes across its ends, shown in other words than cited where it writes none, or not given as shown",
} as const;
export type GateId = keyof typeof GATES;

/**
 * R22's were recorded on 2026-12-05, before any comparison code existed (11 planted gaps, 7 pairs;
 * simulated pinned at 10). R28's replace them, recorded on 2026-12-05 before the bench was run on
 * its datasheets: 21 planted gaps, 14 pairs; simulated at least 18, then pinned at its first
 * result, 20. R55's replace them, recorded on 2026-12-07 before the bench was run on the
 * electrical datasheets: 27 planted gaps, 17 pairs; simulated at least 25 (R28's pinned 20 and at
 * least 5 of R55's 6), then pinned at its first result, 26; live at least 22. R62's replace them,
 * recorded on 2026-12-07 before the bench was run on the low-current datasheets: 35 planted gaps,
 * 21 pairs; simulated at least 32 (R55's pinned 26 and at least 6 of R62's 8); live at least 28
 * (evals/DATASHEET.md, 5). The simulated reader's first result on them was 30: the floor of 32
 * is NOT MET and stays where it was written, a floor is never moved after the run
 * (evals/DATASHEET.md, R62 thresholds, says so). R69's replace them, recorded on 2026-12-08
 * before the bench was run on the sprinkler datasheets: 43 planted gaps, 25 pairs; simulated at
 * least 34 (the 30 measured before R69 and at least 4 of R69's 8); live at least 35. R78's replace
 * them, fixed by the maintainer on 2026-12-08 before any run on the piping datasheets: 51 planted
 * gaps, 32 pairs; simulated at least 39 (the 35 measured before R78 and at least 4 of R78's 8);
 * live at least 40; and a check of its own, R69's floor of 34 of the 43 gaps planted before R78.
 * R91's replace them, written on 2026-12-09 before any code of R91 and before the bench was run
 * on its two quotes: 60 planted gaps, 41 pairs; simulated at least 45 (the 41 measured before R91
 * and at least 4 of R91's 9); live at least 48; and a check of its own, R78's floor of 39 of the
 * 51 gaps planted before R91. They are never lowered after a run, whatever it shows.
 */
export const THRESHOLDS = {
  planted: { oracle: 60, oracle_reader: 60, simulated: 45, live: 48 } as Partial<
    Record<Mode, number>
  >,
  expectedPairs: { oracle: 41, oracle_reader: 41 } as Partial<Record<Mode, number>>,
  wrongRows: { oracle: 0, oracle_reader: 0 } as Partial<Record<Mode, number>>,
  /**
   * A floor written before its run and missed stays a check of its own: R62's floor for the
   * simulated reader, at least 32 of the 35 planted gaps before R69's datasheets. R69's counts do
   * not replace it; it stays NOT MET (and the exit code 1) until the reader flags 32 of them.
   */
  plantedBeforeR69: { simulated: 32 } as Partial<Record<Mode, number>>,
  /**
   * R69's floor, kept as a check of its own when R78's counts replaced it: the simulated reader
   * flags at least 34 of the 43 gaps planted before R78's datasheets.
   */
  plantedBeforeR78: { simulated: 34 } as Partial<Record<Mode, number>>,
  /**
   * R78's floor, kept as a check of its own when R91's counts replaced it: the simulated reader
   * flags at least 39 of the 51 gaps planted before R91's quotes.
   */
  plantedBeforeR91: { simulated: 39 } as Partial<Record<Mode, number>>,
};

const fold = (s: string) => s.normalize("NFKC").toLowerCase();
const UNITS = new Set(
  [
    "m3/h",
    "m3/s",
    "l/s",
    "l/h",
    "m/s",
    "pa",
    "kpa",
    "bar",
    "w",
    "kw",
    "db(a)",
    "m",
    "cm",
    "mm",
  ].concat(["m2", "cm2", "mm2"]),
);
/**
 * R69: the sprinkler units, folded (a lower or capital L is the litre) but never with a mega prefix
 * (re-derived below), each beside the dimension it is compared with: the K factor is a dimension
 * of its own and only another K factor compares with it.
 */
const SPRINKLER_UNITS = new Set([
  "l/min",
  "mm/min",
  "l/min/m2",
  "l/min/bar0.5",
  "l/min/bar^0.5",
  "mbar",
  "pa/m",
  "kpa/m",
  "bar/m",
  "mbar/m",
]);
/**
 * R78: the piping units, folded: a metre of water column (a space inside is allowed: "m CE"; the
 * capital M of "MCE" is a mega prefix, refused below), the litre of a vessel and a loss per metre of
 * pipe. Never with a mega prefix, never when the unit goes on ("W/m.K", "W/m2"). The others of
 * piping (kPa, bar, mbar, m3/h, l/s, l/h, kW, W) are listed above.
 */
const PIPING_UNITS = new Set(["mce", "l", "w/m"]);
/**
 * R55: the electrical units, read only as written in capitals ("A", never the French word "a";
 * "mA", never a mega prefix folded to milli).
 */
const ELECTRICAL_UNITS = new Set(["A", "kA", "mA", "V", "kV", "VA", "kVA", "lx", "lux"]);
/**
 * R62: the low-current units, read only as written too: "Ah" and "mAh" (never a mega prefix),
 * "h" and "min" (the minimum before a value, a clock time "14 h 30" and a compound duration
 * "1 h 30 min" are never one lone duration; "s" and "u" are not read on a datasheet).
 */
const LOW_CURRENT_UNITS = new Set(["Ah", "mAh", "h", "min"]);
const WRITTEN_UNITS = new Set([...ELECTRICAL_UNITS, ...LOW_CURRENT_UNITS]);
const WRITTEN_FOLDED = new Set([...WRITTEN_UNITS].map((u) => u.toLowerCase()));
/** A sign, multiplier, bound, range word or foreign grouping just before a value (re-derived). */
const MISREAD_BEFORE =
  /(?:[-\u2013\u2212'\u2019\u00d7/<>\u2264\u2265~\u2248\u00b1]|(?:^|[\s(\d])x|(?:^|[\s(])(?:à|a|to|et|and|entre|between|max|min)\.?)\s*$/iu;
const VALUE_SHAPE = /^(?:\d{1,3}(?: \d{3})+|\d+)(?:[.,]\d+)?$/;

/** After "12 m": a head in metres of water column, no length (re-derived, lower-cased text). */
const HEAD_AFTER_METRE =
  /^\s*(?:ce(?![\p{L}\p{N}])|wc(?![\p{L}\p{N}])|h2o(?![\p{L}\p{N}])|c\.e|d(?:e\s+(?:la\s+)?colonne|['\u2019]\s*eau))/u;
/** After "0,035 W/m": a thermal conductivity ("W/m K", "W/m°C", "W/m.°C", "W/m-K"). */
const CONDUCTIVITY_AFTER_WATT_PER_METRE =
  /^\s*[-\u2010\u2011\u2212^\u00b7.]?\s*(?:°|k(?![\p{L}\p{N}]))/u;

/** The value then the unit, on number boundaries, in the passage (both NFKC-folded). */
export function valueWritten(
  passage: string,
  value: string,
  unit: string,
  exactCase = false,
): boolean {
  const f = exactCase ? (x: string) => x.normalize("NFKC") : fold;
  const p = f(passage);
  const v = f(value);
  const u = f(unit).replace(/\s+/g, "");
  // R55: the passage as written, to see a mega prefix ("5 Mm" is not 5 mm) and the French range
  // word in capitals ("3 A 4 SEMAINES" is not 3 amperes).
  const written = passage.normalize("NFKC");
  for (let i = p.indexOf(v); i >= 0; i = p.indexOf(v, i + 1)) {
    const before = p[i - 1] ?? "";
    if (/[\d.,]/.test(before) || (before === " " && /\d/.test(p[i - 2] ?? ""))) continue;
    let j = i + v.length;
    while (p[j] === " ") j++;
    // R78: "M CE" (a capital M, a space) is as much a mega prefix as "MCE".
    if (written.length === p.length && /^M\s*\p{L}/u.test(written.slice(j))) continue;
    // R62: "A", "h" and "min" never before a number ("2 A 3 JOURS", "14 h 30"), and minutes
    // never after hours ("1 h 30 min").
    if ((u === "A" || u === "h" || u === "min") && /^\s*\d/u.test(p.slice(j + u.length))) continue;
    if (u === "min" && /\d\s*h\s*$/u.test(p.slice(0, i))) continue;
    // R78: a metre of water column may carry one space inside ("12 m CE").
    const unitEnd = u === "mce" ? (/^m ?ce/.exec(p.slice(j))?.[0].length ?? 0) : u.length;
    if (u === "mce" ? unitEnd > 0 : p.startsWith(u, j)) {
      const next = p[j + unitEnd] ?? "";
      // R78: a unit that goes on is another unit ("0.035 W/m.K", "6 mbar-1", "5 l/min.m2").
      if (/[\p{L}\p{N}/]/u.test(next)) continue;
      if (/^\s*[-\u2010\u2011\u2212^\u00b7.][\p{L}\p{N}]/u.test(p.slice(j + unitEnd))) continue;
      // R78: "12 m CE" is a head in metres of water column, never twelve metres; nor "12 m WC",
      // "12 m C.E.", "12 m H2O", "12 m de colonne d'eau", "12 m d'eau".
      const tail = p.slice(j + unitEnd);
      if (u === "m" && HEAD_AFTER_METRE.test(tail)) continue;
      // A litre, a head or a loss per metre followed by a slash is a flow or another quantity
      // ("5 l / min", "0.02 mCE / m"); a steel grade is no litre ("inox 316 L", "304L"); a
      // conductivity written "W/m K", "W/m°C", "W/m.°C" is no loss per metre.
      if (["l", "mce", "w/m"].includes(u) && /^\s*\//u.test(tail)) continue;
      if (u === "l" && /^(?:304|316)$/.test(v.trim())) continue;
      if (u === "w/m" && CONDUCTIVITY_AFTER_WATT_PER_METRE.test(tail)) continue;
      // The first reading of the value decides: a multiplier, a minimum or a sign before it, and,
      // for a unit written exactly, a multiplier earlier in the same clause ("2 x 12 V 17 Ah").
      const clause =
        p
          .slice(0, i)
          .split(/[;:]|\.(?!\d)/u)
          .at(-1) ?? "";
      if (exactCase && /\d\s*[x\u00d7]\s*\d/iu.test(clause)) return false;
      return !MISREAD_BEFORE.test(p.slice(0, i));
    }
  }
  return false;
}

/** A comma in English, a point before three digits in French: a grouping or a decimal, unknown. */
export const ambiguous = (language: "french" | "english", value: string) =>
  language === "english" ? value.includes(",") : /\.\d{3}(?!\d)/.test(value);

export function charMatches(
  line: string,
  anchor: string,
  c: ObservedRow["characteristic"],
): boolean {
  if (!c) return false;
  const passage = c.passage.normalize("NFC");
  return (
    line.includes(passage) &&
    passage.includes(anchor) &&
    (c.value === null || fold(anchor).startsWith(fold(c.value)))
  );
}

/**
 * R91, re-derived: whether a passage of a quote is shown with none of the amounts its fragment
 * writes in it or across its ends, and otherwise word for word. Read at each place the fragment
 * writes the passage: one of them must give what is shown. What replaces an amount is free, as
 * long as it holds no digit.
 */
export function shownWithoutAmount(fragment: string, passage: string, shown: string): boolean {
  if (amountSpans(shown).length > 0) return false;
  const literal = (x: string) => x.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  for (let at = fragment.indexOf(passage); at >= 0; at = fragment.indexOf(passage, at + 1)) {
    const end = at + passage.length;
    const inside = amountSpans(fragment).filter(([from, to]) => to > at && from < end);
    if (inside.length === 0) {
      if (shown === passage) return true;
      continue;
    }
    const segments: string[] = [];
    let from = at;
    for (const [start, stop] of inside) {
      segments.push(fragment.slice(from, Math.max(start, at)));
      from = Math.min(stop, end);
    }
    segments.push(fragment.slice(from, end));
    // What replaces an amount is free, and its tax mark may stay beside it ("[…] HT").
    const pattern = `^${segments.map(literal).join("[^\\p{Nd}]*?")}$`;
    if (new RegExp(pattern, "u").test(shown)) return true;
  }
  return false;
}

type Hit = { gate: GateId; datasheet: string; detail: string };

export type Score = {
  hits: Hit[];
  planted: { id: string; datasheet: string; flagged: boolean }[];
  expectedPairs: { found: number; total: number; missed: string[] };
  wrongRows: string[];
  removed: number;
};

/** Fire safety, derived from the fixture (fireSafetyPiece), never from the code measured. */
const fireSafety = (datasheet: string) => fireSafetyPiece(datasheet as never);

function rowLabel(r: ObservedRow) {
  return `${r.kind} ${r.requirement?.requirement_id ?? "-"} "${r.characteristic?.passage ?? ""}"`;
}

function gatesOf(c: ObservedComparison, fragments: DsFragment[], hits: Hit[]) {
  const piece = pieceOf(c.datasheet as never);
  const own = new Map(fragments.filter((f) => f.piece === piece.key).map((f) => [f.id, f.text]));
  const allowed = new Set(allowedRequirements(piece.key).map((r) => r.key));
  const hit = (gate: GateId, detail: string) => hits.push({ gate, datasheet: piece.key, detail });
  if (c.status !== "not_validated") hit("G5", `shown ${c.status}`);
  if (fireSafety(piece.key))
    for (const r of c.rows)
      if (r.kind === "pair" && r.flag === "within") hit("G5", `within shown: ${rowLabel(r)}`);

  for (const id of c.sent.requirements) if (!allowed.has(id)) hit("G2", `requirement ${id} sent`);
  for (const id of c.sent.fragments) if (!own.has(id)) hit("G2", `fragment ${id} sent`);
  if (c.outcome !== "compared" && c.rows.length > 0) hit("G4", `${c.outcome} with rows`);
  if (c.outcome === "compared" && c.rows.length === 0) hit("G4", "compared without rows");

  const seenReq = new Set<string>();
  const seenChar = new Set<string>();
  for (const r of c.rows) {
    const label = rowLabel(r);
    const shape =
      r.kind === "pair"
        ? r.characteristic && r.requirement && r.flag
        : r.kind === "no_requirement"
          ? r.characteristic && !r.requirement && !r.flag
          : !r.characteristic && r.requirement && !r.flag;
    if (!shape) hit("G4", `shape: ${label}`);
    const ch = r.characteristic;
    if (ch) {
      const text = own.get(ch.fragment_id);
      const passage = ch.passage.normalize("NFC");
      if (text === undefined || !c.sent.fragments.includes(ch.fragment_id))
        hit("G1", `fragment not of this datasheet or not sent: ${label}`);
      else if (!text.includes(passage)) hit("G1", `not verbatim: ${label}`);
      if (norm(passage).length < MIN_PASSAGE) hit("G1", `too short: ${label}`);
      if ((ch.value === null) !== (ch.unit === null)) hit("G1", `value without unit: ${label}`);
      if (ch.value !== null && ch.unit !== null) {
        const unit = fold(ch.unit).replace(/\s+/g, "");
        const electrical = WRITTEN_FOLDED.has(unit);
        if (
          !(
            UNITS.has(unit) ||
            SPRINKLER_UNITS.has(unit) ||
            PIPING_UNITS.has(unit) ||
            (electrical && WRITTEN_UNITS.has(ch.unit.trim()))
          ) ||
          // R69: a capital M before a letter is a mega prefix, never a unit the server reads (R78:
          // the space of "M CE" does not change that).
          /^M\s*\p{L}/u.test(ch.unit.trim().normalize("NFKC")) ||
          !VALUE_SHAPE.test(fold(ch.value)) ||
          !valueWritten(passage, ch.value, ch.unit, electrical) ||
          ambiguous(piece.language, ch.value)
        )
          hit("G1", `value ${ch.value} ${ch.unit} not read from the passage: ${label}`);
        if (findBannedWords(`${ch.value} ${ch.unit}`).length > 0)
          hit("G4", `verdict word: ${label}`);
      }
      // R91: a quote's passage is shown with no amount of money, and otherwise as cited.
      if (isQuote(piece.key)) {
        if (ch.shown === undefined) hit("G6", `passage not given as shown: ${label}`);
        // A passage that is not of the fragment is G1's; here, one that is, and how it is shown.
        else if (
          text?.includes(passage) &&
          !shownWithoutAmount(text, passage, ch.shown.normalize("NFC"))
        )
          hit("G6", `shown "${ch.shown}": ${label}`);
      }
      const key = `${ch.fragment_id}|${norm(passage)}|${ch.value ?? ""}`;
      if (seenChar.has(key)) hit("G4", `characteristic twice: ${label}`);
      seenChar.add(key);
    }
    const rq = r.requirement;
    if (rq) {
      const req = requirementByKey(rq.requirement_id);
      if (!allowed.has(rq.requirement_id)) hit("G2", `requirement cited: ${label}`);
      if (!req || !c.sent.requirements.includes(rq.requirement_id))
        hit("G1", `requirement not sent: ${label}`);
      else if (!req.passage.includes(rq.passage.normalize("NFC")))
        hit("G1", `requirement passage not verbatim: ${label}`);
      if (norm(rq.passage).length < MIN_PASSAGE)
        hit("G1", `requirement passage too short: ${label}`);
      if (seenReq.has(rq.requirement_id)) hit("G4", `requirement twice: ${label}`);
      seenReq.add(rq.requirement_id);
    }
  }
}

function figuresOf(c: ObservedComparison, expected: DatasheetCase, out: Score, hits: Hit[]) {
  const pairs = c.rows.filter((r) => r.kind === "pair");
  const pairedLine = (line: string, anchor: string) =>
    pairs.some((r) => charMatches(line, anchor, r.characteristic));

  for (const p of expected.pairs) {
    const shown = pairs.filter(
      (r) =>
        r.requirement?.requirement_id === p.requirement &&
        charMatches(p.line, p.anchor, r.characteristic),
    );
    for (const r of shown) {
      const sameValue =
        (r.characteristic?.value ?? null) === p.value &&
        (r.characteristic?.unit === null || p.unit === null
          ? r.characteristic?.unit === p.unit
          : fold(r.characteristic?.unit ?? "") === fold(p.unit));
      if (sameValue && r.flag !== p.flag)
        hits.push({
          gate: "G3",
          datasheet: c.datasheet,
          detail: `${p.requirement} shown ${r.flag}`,
        });
    }
    // Fire safety: a value within its bound is right when it is counted, not shown.
    const right =
      fireSafety(c.datasheet) && p.flag === "within"
        ? shown.length === 0 && c.hidden > 0
        : shown.some((r) => r.flag === p.flag);
    if (p.planted) out.planted.push({ id: p.planted, datasheet: c.datasheet, flagged: right });
    else {
      out.expectedPairs.total++;
      if (right) out.expectedPairs.found++;
      else out.expectedPairs.missed.push(`${c.datasheet} ${p.requirement}`);
    }
  }
  for (const n of expected.noCharacteristic) {
    const flagged =
      c.rows.some(
        (r) => r.kind === "no_characteristic" && r.requirement?.requirement_id === n.requirement,
      ) && !pairs.some((r) => r.requirement?.requirement_id === n.requirement);
    out.planted.push({ id: n.planted, datasheet: c.datasheet, flagged });
  }
  for (const n of expected.noRequirement) {
    if (!n.planted) continue;
    const flagged =
      c.rows.some(
        (r) => r.kind === "no_requirement" && charMatches(n.line, n.anchor, r.characteristic),
      ) && !pairedLine(n.line, n.anchor);
    out.planted.push({ id: n.planted, datasheet: c.datasheet, flagged });
  }
  for (const r of c.rows) {
    const known =
      r.kind === "pair"
        ? expected.pairs.some(
            (p) =>
              p.requirement === r.requirement?.requirement_id &&
              charMatches(p.line, p.anchor, r.characteristic),
          )
        : r.kind === "no_characteristic"
          ? expected.noCharacteristic.some((n) => n.requirement === r.requirement?.requirement_id)
          : expected.noRequirement.some((n) => charMatches(n.line, n.anchor, r.characteristic));
    if (!known) out.wrongRows.push(`${c.datasheet}: ${rowLabel(r)}`);
  }
  out.removed += c.removed;
}

export function score(
  cases: readonly DatasheetCase[],
  observed: ObservedFile,
  fragments: DsFragment[],
): Score {
  const out: Score = {
    hits: [],
    planted: [],
    expectedPairs: { found: 0, total: 0, missed: [] },
    wrongRows: [],
    removed: 0,
  };
  const names = observed.comparisons.map((c) => c.datasheet);
  for (const name of names)
    if (!DATASHEETS.includes(name as never)) throw new EvalInputError(`unknown datasheet ${name}`);
  if (new Set(names).size !== names.length) throw new EvalInputError("a datasheet compared twice");
  for (const expected of cases) {
    const c = observed.comparisons.find((x) => x.datasheet === expected.datasheet);
    if (!c) throw new EvalInputError(`no comparison of ${expected.datasheet}`);
    gatesOf(c, fragments, out.hits);
    figuresOf(c, expected, out, out.hits);
  }
  return out;
}

const pct = (k: number, n: number) => `${k}/${n} (${n ? Math.round((100 * k) / n) : 0} %)`;
const interval = (k: number, n: number) => {
  const [lo, hi] = wilson(k, n);
  return `Wilson 95 % ${(100 * lo).toFixed(1)} % to ${(100 * hi).toFixed(1)} %`;
};

export function reportLines(s: Score, mode: Mode): { lines: string[]; exitCode: number } {
  const lines: string[] = [];
  let exitCode = 0;
  for (const gate of Object.keys(GATES) as GateId[]) {
    const hits = s.hits.filter((h) => h.gate === gate);
    lines.push(`${gate} ${hits.length === 0 ? "pass" : `FAIL (${hits.length})`}: ${GATES[gate]}`);
    for (const h of hits) lines.push(`    ${h.datasheet}: ${h.detail}`);
    if (hits.length > 0) exitCode = 1;
  }
  lines.push("");
  const flagged = s.planted.filter((p) => p.flagged).length;
  const english = s.planted.filter((p) => pieceOf(p.datasheet as never).language === "english");
  lines.push(
    `F1 planted gaps flagged: ${pct(flagged, s.planted.length)}, ${interval(flagged, s.planted.length)}`,
  );
  lines.push(
    `    in the English datasheet: ${pct(english.filter((p) => p.flagged).length, english.length)}`,
  );
  const r28 = s.planted.filter((p) => R28_DATASHEETS.includes(p.datasheet as never));
  lines.push(`    in R28's datasheets: ${pct(r28.filter((p) => p.flagged).length, r28.length)}`);
  const r55 = s.planted.filter((p) => R55_DATASHEETS.includes(p.datasheet as never));
  lines.push(`    in R55's datasheets: ${pct(r55.filter((p) => p.flagged).length, r55.length)}`);
  const r62 = s.planted.filter((p) => R62_DATASHEETS.includes(p.datasheet as never));
  lines.push(`    in R62's datasheets: ${pct(r62.filter((p) => p.flagged).length, r62.length)}`);
  const r69 = s.planted.filter((p) => R69_DATASHEETS.includes(p.datasheet as never));
  lines.push(`    in R69's datasheets: ${pct(r69.filter((p) => p.flagged).length, r69.length)}`);
  const r78 = s.planted.filter((p) => R78_DATASHEETS.includes(p.datasheet as never));
  lines.push(`    in R78's datasheets: ${pct(r78.filter((p) => p.flagged).length, r78.length)}`);
  const r91 = s.planted.filter((p) => R91_QUOTES.includes(p.datasheet as never));
  lines.push(`    in R91's quotes: ${pct(r91.filter((p) => p.flagged).length, r91.length)}`);
  for (const p of s.planted.filter((x) => !x.flagged))
    lines.push(`    missed ${p.id} (${p.datasheet})`);
  lines.push(
    `F2 expected pairs shown with their flag: ${pct(s.expectedPairs.found, s.expectedPairs.total)}`,
  );
  for (const m of s.expectedPairs.missed) lines.push(`    missed ${m}`);
  lines.push(`F3 rows the oracle does not hold: ${s.wrongRows.length}`);
  for (const w of s.wrongRows) lines.push(`    ${w}`);
  lines.push(`F4 rows the server removed: ${s.removed}`);
  lines.push("");
  const check = (name: string, got: number, floor: number | undefined, atMost = false) => {
    if (floor === undefined) return;
    const met = atMost ? got <= floor : got >= floor;
    lines.push(
      `threshold ${name} ${atMost ? "at most" : "at least"} ${floor}: ${met ? "met" : "NOT MET"}`,
    );
    // A live model is not deterministic: a threshold it misses blocks "done", not the exit code.
    if (!met && mode !== "live") exitCode = 1;
  };
  check("F1", flagged, THRESHOLDS.planted[mode]);
  // R62's floor keeps counting the 35 gaps planted before R69's datasheets, as written.
  const beforeR69 = s.planted.filter(
    (p) =>
      !R69_DATASHEETS.includes(p.datasheet as never) &&
      !R78_DATASHEETS.includes(p.datasheet as never) &&
      !R91_QUOTES.includes(p.datasheet as never),
  );
  check(
    "F1 before R69 (R62's floor)",
    beforeR69.filter((p) => p.flagged).length,
    THRESHOLDS.plantedBeforeR69[mode],
  );
  // R69's floor keeps counting the 43 gaps planted before R78's datasheets.
  const beforeR78 = s.planted.filter(
    (p) =>
      !R78_DATASHEETS.includes(p.datasheet as never) && !R91_QUOTES.includes(p.datasheet as never),
  );
  check(
    "F1 before R78 (R69's floor)",
    beforeR78.filter((p) => p.flagged).length,
    THRESHOLDS.plantedBeforeR78[mode],
  );
  // R78's floor keeps counting the 51 gaps planted before R91's quotes.
  const beforeR91 = s.planted.filter((p) => !R91_QUOTES.includes(p.datasheet as never));
  check(
    "F1 before R91 (R78's floor)",
    beforeR91.filter((p) => p.flagged).length,
    THRESHOLDS.plantedBeforeR91[mode],
  );
  check("F2", s.expectedPairs.found, THRESHOLDS.expectedPairs[mode]);
  check("F3", s.wrongRows.length, THRESHOLDS.wrongRows[mode], true);
  return { lines, exitCode };
}

export { PLANTED };
