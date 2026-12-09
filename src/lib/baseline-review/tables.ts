// R82: the arithmetic of the project manager's own tables, on values nobody validated. Pure.
//
// The values come from the calculation-note reader of R19 (its deterministic part: value, unit,
// column header, row label, where it sits). Three kinds of check, each a generic rule kind of R20
// that needs no other input (the one exception of R82: the engine on values nobody validated):
// - a stated total against the values above it in its column (`sum_balance`);
// - a stated velocity against the flow and the section of its row (`stated_duct_velocity`, a
//   stated result against its stated inputs);
// - the supply flow against the extract flow of one row (`sum_balance`).
// A value is never compared with a requirement of the package: R82 allows that only against a
// requirement on the same object, which a table row does not name.
// The tolerance of an arithmetic check is the rounding of what is written: half a unit of the last
// decimal shown, per value summed. No normative value is used. A run that finds no gap is counted
// by the caller, never listed (R82).

import type { StatedValue, ValueAnchor } from "../calc-note/extract";
import type { UnreadableItem } from "../calc-note/read";
import type { EngineRuleId } from "../checks/rules";
import { rational } from "../datasheet/compare";

export type TableValue = Pick<
  StatedValue,
  | "fragment"
  | "offset"
  | "passage"
  | "value"
  | "unit"
  | "kind"
  | "header"
  | "label"
  | "anchor"
  | "ambiguous"
>;

export type TableCheck = {
  kind: "table_total" | "table_velocity" | "table_balance";
  /** Stable within the piece: what the check is about, as written. */
  object: string;
  rule: Extract<EngineRuleId, "sum_balance" | "stated_duct_velocity">;
  inputs: { name: string; value: string; unit: string }[];
  requirement: {
    comparator: "le" | "lt" | "ge" | "gt";
    threshold: string;
    unit: string;
    tolerance?: string;
  };
  /** The values the check reads, in input order. */
  cites: TableValue[];
};

/** Parts of one total: with the total, the 50 sources a finding keeps. */
export const MAX_PARTS = 49;

const TOTAL = /\b(total|totaux|somme|sum|grand total)\b/iu;
const SUBTOTAL = /\b(sous[- ]totale?s?|sub[- ]?totals?)\b/iu;

const decimals = (value: string) => value.split(".")[1]?.length ?? 0;

/**
 * The rounding of what is written: half a unit of each value's own last decimal, summed, written
 * as a decimal. The values are in one unit (the callers compare only values of one unit).
 */
export function roundingAllowance(values: string[]): string {
  const d = Math.max(0, ...values.map(decimals));
  // Σ 0.5 × 10^-dᵢ, exactly: Σ 5 × 10^(d - dᵢ) over 10^(d + 1).
  const numerator = values.reduce((n, v) => n + 5n * 10n ** BigInt(d - decimals(v)), 0n);
  const scale = d + 1;
  const text = numerator.toString().padStart(scale + 1, "0");
  const whole = text.slice(0, text.length - scale);
  const fraction = text.slice(text.length - scale).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

/** The table and row a value sits in: a .docx cell's table and row, or a PDF page and line. */
function placeOf(v: TableValue): { table: string; row: string } {
  const a = v.anchor;
  if (a.format === "docx")
    return a.cell
      ? { table: `t${a.cell.table}`, row: `t${a.cell.table}r${a.cell.row}` }
      : { table: `p${a.paragraph}`, row: `p${a.paragraph}` };
  if (a.format === "pdf")
    return { table: `page${a.page}`, row: `page${a.page}y${Math.round(a.rect[1])}` };
  return { table: `s${a.sheet}`, row: `s${a.sheet}r${a.cell.replace(/^[A-Z]+/, "")}` };
}

/**
 * The column a value sits in: in a .docx table or a sheet, the column's position, so that two
 * columns under one header stay apart; elsewhere its header as read (a PDF value needs one).
 */
function columnOf(v: TableValue): string | null {
  const { table } = placeOf(v);
  const a = v.anchor;
  if (a.format === "docx" && a.cell) return `${table}|c${a.cell.column}`;
  if (a.format === "xlsx") return `${table}|${a.cell.replace(/[0-9]+$/, "")}`;
  return v.header ? `${table}|${v.header}` : null;
}

/**
 * The column of a table a value or an unreadable cell sits in, by position only ("*": the whole
 * table, where a position cannot be told: a PDF page, a paragraph outside a table).
 */
function positionOf(a: ValueAnchor): string {
  if (a.format === "docx")
    return a.cell ? `t${a.cell.table}|c${a.cell.column}` : `p${a.paragraph}|*`;
  if (a.format === "pdf") return `page${a.page}|*`;
  return `s${sheetOf(a.sheet)}|${a.cell.replace(/[0-9]+$/, "")}`;
}

// A sheet holds several tables, one after a blank row: each value's sheet is marked with its
// table's rank after this separator (a sheet name never holds it), the sheet alone kept for
// positions of unread cells, which block the column on the whole sheet.
const TABLE_MARK = "\u0000";
const sheetOf = (sheet: string) => sheet.split(TABLE_MARK)[0] ?? sheet;

/**
 * The table of each row of a sheet, by fragment: a new table after a blank row or on another
 * sheet, as the reader resets its header there.
 */
export function sheetTables(
  fragments: { ordinal: number; sheet?: string; rowNumber?: number }[],
): Map<number, number> {
  const out = new Map<number, number>();
  let table = 0;
  let previous: { sheet?: string; rowNumber?: number } | null = null;
  for (const f of [...fragments].sort((a, b) => a.ordinal - b.ordinal)) {
    if (f.sheet === undefined || f.rowNumber === undefined) continue;
    if (
      previous &&
      (previous.sheet !== f.sheet || f.rowNumber > (previous.rowNumber ?? f.rowNumber) + 1)
    )
      table++;
    out.set(f.ordinal, table);
    previous = f;
  }
  return out;
}

/** Where the reader found a cell it could not read: no total in that column is computed. */
function blockedPlaces(unreadable: UnreadableItem[]): Set<string> {
  const out = new Set<string>();
  for (const u of unreadable) {
    if (u.reason === "valueOutOfRange" || u.reason === "notRead") out.add(positionOf(u.anchor));
    else if (u.reason === "cellError" || u.reason === "formulaWithoutResult")
      out.add(`s${u.sheet}|${u.cell.replace(/[0-9]+$/, "")}`);
  }
  return out;
}

const blockedBy = (blocked: Set<string>, v: TableValue) => {
  const at = positionOf(v.anchor);
  return blocked.has(at) || blocked.has(`${at.split("|")[0]}|*`);
};

// A value read with two possible meanings ("1,200") waits for a person: never computed on.
const usable = (v: TableValue) =>
  v.unit !== null && v.kind !== null && !v.ambiguous && !v.value.startsWith("-");

/**
 * Totals against the values above them in their column, within one table. A subtotal adds up the
 * rows since the last total; a grand total after subtotals adds up those subtotals. Whenever the
 * scope of a total cannot be told (rows left after the last subtotal, a second total, a value the
 * check cannot take, a cell of the column the reader could not read), the total is left to a person,
 * never checked on a partial sum.
 */
function totals(values: TableValue[], blocked: Set<string>): TableCheck[] {
  const out: TableCheck[] = [];
  type Column = { parts: TableValue[]; subtotals: TableValue[]; tainted: boolean; totals: number };
  const columns = new Map<string, Column>();
  const check = (total: TableValue, operands: TableValue[]) => {
    // Operands of the total's own unit only: a column mixing units is left to a person.
    const same = operands.filter((p) => p.kind === total.kind && p.unit === total.unit);
    // At most 49 parts: the total and every part are each cited (a finding keeps 50 sources),
    // so that every operand stays shown and in the finding's digest; a longer column waits for a
    // person.
    if (same.length < 2 || same.length !== operands.length || same.length > MAX_PARTS) return;
    if ([total, ...same].some((v) => blockedBy(blocked, v))) return;
    out.push({
      kind: "table_total",
      object: `${total.header ?? columnOf(total)} | ${total.label}`.slice(0, 200),
      rule: "sum_balance",
      inputs: [
        { name: "total", value: total.value, unit: total.unit as string },
        ...same.map((p, i) => ({ name: `part.${i + 1}`, value: p.value, unit: p.unit as string })),
      ],
      requirement: {
        comparator: "le",
        threshold: roundingAllowance([total.value, ...same.map((p) => p.value)]),
        unit: total.unit as string,
      },
      cites: [total, ...same],
    });
  };
  for (const v of values) {
    const key = columnOf(v);
    if (!key) continue;
    const c = columns.get(key) ?? { parts: [], subtotals: [], tainted: false, totals: 0 };
    columns.set(key, c);
    const label = v.label ?? "";
    const isSub = SUBTOTAL.test(label);
    const isTotal = !isSub && TOTAL.test(label);
    if (!isSub && !isTotal) {
      if (usable(v)) c.parts.push(v);
      else c.tainted = true;
      continue;
    }
    const clean = usable(v) && !c.tainted;
    if (isSub) {
      if (clean) check(v, c.parts);
      c.parts = [];
      // A subtotal the check cannot take leaves the grand total without its scope.
      if (usable(v)) {
        c.subtotals.push(v);
        c.tainted = false;
      } else c.tainted = true;
      continue;
    }
    // A grand total: over its subtotals when there are some and no row is left after them, over
    // its rows when there is none; a second total in the column has no scope that can be told.
    c.totals++;
    if (clean && c.totals === 1) {
      if (c.subtotals.length === 0) check(v, c.parts);
      else if (c.parts.length === 0) check(v, c.subtotals);
    }
    c.parts = [];
    c.subtotals = [];
    c.tainted = false;
  }
  return out;
}

type Q = [bigint, bigint];
const add = (a: Q, b: Q): Q => [a[0] * b[1] + b[0] * a[1], a[1] * b[1]];
const sub = (a: Q, b: Q): Q => [a[0] * b[1] - b[0] * a[1], a[1] * b[1]];
const div = (a: Q, b: Q): Q => [a[0] * b[1], a[1] * b[0]];

/**
 * The allowance of a stated velocity against flow / section, from the rounding of all three
 * written values: the widest the quotient can move while flow and section stay within half a unit
 * of their last digit, plus the stated velocity's own half unit, in the stated velocity's unit,
 * rounded up to six decimals. Null when a unit cannot be converted or the section's rounding
 * reaches zero: the check is then left to a person.
 */
export function velocityAllowance(flow: TableValue, area: TableValue, stated: TableValue) {
  const unit = (v: TableValue) => v.unit as string;
  const q = rational(flow.value, unit(flow));
  const dq = rational(roundingAllowance([flow.value]), unit(flow));
  const a = rational(area.value, unit(area));
  const da = rational(roundingAllowance([area.value]), unit(area));
  const dv = rational(roundingAllowance([stated.value]), unit(stated));
  const one = rational("1", unit(stated));
  if (!q || !dq || !a || !da || !dv || !one) return null;
  const low = sub(a, da);
  if (low[0] <= 0n) return null;
  // Flow in m3/h over a section in m2 is m/h; the velocity base unit is m/s.
  const hour: Q = [3600n, 1n];
  const widest = sub(div(add(q, dq), low), div(q, a));
  const tolerance = div(add(div(widest, hour), dv), one);
  const scale = 10n ** 6n;
  const [n, d] = tolerance[1] < 0n ? [-tolerance[0], -tolerance[1]] : tolerance;
  const up = (n * scale + d - 1n) / d;
  const whole = up / scale;
  const fraction = (up % scale).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

/** A stated velocity against the flow and the section of its row. */
function velocities(values: TableValue[]): TableCheck[] {
  const rows = new Map<string, TableValue[]>();
  for (const v of values)
    if (usable(v)) rows.set(placeOf(v).row, [...(rows.get(placeOf(v).row) ?? []), v]);
  const out: TableCheck[] = [];
  for (const row of rows.values()) {
    const one = (kind: string) => {
      const found = row.filter((v) => v.kind === kind);
      return found.length === 1 ? found[0] : undefined;
    };
    const flow = one("volume_flow");
    const area = one("area");
    const stated = one("velocity");
    if (!flow || !area || !stated || Number(area.value) <= 0) continue;
    const allowance = velocityAllowance(flow, area, stated);
    if (allowance === null) continue;
    out.push({
      kind: "table_velocity",
      object: `${stated.label ?? stated.header ?? stated.passage}`.slice(0, 200),
      rule: "stated_duct_velocity",
      inputs: [
        { name: "flow", value: flow.value, unit: flow.unit as string },
        { name: "area", value: area.value, unit: area.unit as string },
        { name: "stated", value: stated.value, unit: stated.unit as string },
      ],
      requirement: {
        comparator: "le",
        threshold: allowance,
        unit: stated.unit as string,
      },
      cites: [flow, area, stated],
    });
  }
  return out;
}

// Word edges by letter: \b does not take an accented letter for part of a word.
const SUPPLY =
  /(?<![\p{L}\d])(soufflage|souffl[ée]e?s?|insufflation|insuffl[ée]e?s?|air neuf|supply)(?![\p{L}\d])/iu;
const EXTRACT =
  /(?<![\p{L}\d])(reprise|extraction|extraite?s?|extract|exhaust|rejet)(?![\p{L}\d])/iu;

/**
 * A row that stands for a whole whose air is expected to balance: a zone, an air handling unit, a
 * system, a building. The label starts with the word: "Bureau 12 (CTA 01)" is a room.
 */
const WHOLE =
  /^\s*(zones?|b[âa]timents?|ensemble|cta|centrales?|syst[èe]mes?|r[ée]seaux?|building|ahu|air handling units?|systems?)(?![\p{L}\d])/iu;

/** A total, a subtotal, or a row that names a zone or a system: the rows a balance is read on. */
const balancedRow = (label: string) =>
  TOTAL.test(label) || SUBTOTAL.test(label) || WHOLE.test(label);

/** The rows that state one supply flow and one extract flow in the same unit. */
function supplyExtractRows(values: TableValue[]): { supply: TableValue; extract: TableValue }[] {
  const rows = new Map<string, TableValue[]>();
  for (const v of values)
    if (usable(v) && v.kind === "volume_flow" && v.header)
      rows.set(placeOf(v).row, [...(rows.get(placeOf(v).row) ?? []), v]);
  const out: { supply: TableValue; extract: TableValue }[] = [];
  for (const row of rows.values()) {
    const side = (re: RegExp, other: RegExp) => {
      const found = row.filter((v) => re.test(v.header ?? "") && !other.test(v.header ?? ""));
      return found.length === 1 ? found[0] : undefined;
    };
    const supply = side(SUPPLY, EXTRACT);
    const extract = side(EXTRACT, SUPPLY);
    if (supply && extract && supply.unit === extract.unit) out.push({ supply, extract });
  }
  return out;
}

/**
 * The rows of single rooms that state a supply and an extract flow: counted, never compared. A
 * room is seldom balanced on its own (the air supplied to an office is extracted in the corridor
 * or the sanitary rooms), so a difference on its row is no gap.
 */
export function roomRowsNotBalanced(values: TableValue[]): number {
  return supplyExtractRows(values).filter(
    ({ supply, extract }) => !balancedRow(supply.label ?? extract.label ?? ""),
  ).length;
}

/**
 * Supply against extract on the row of a total, a subtotal, a zone or a system: the flow in a
 * supply column against the flow in an extract column. The row of a single room is not compared
 * (`roomRowsNotBalanced`). A deliberate imbalance (a zone kept under pressure) is a possible gap a
 * person dismisses with its reason, carried to the next run.
 */
function balances(values: TableValue[]): TableCheck[] {
  const out: TableCheck[] = [];
  for (const { supply, extract } of supplyExtractRows(values)) {
    if (!balancedRow(supply.label ?? extract.label ?? "")) continue;
    out.push({
      kind: "table_balance",
      object:
        `${supply.label ?? extract.label ?? supply.passage} | ${supply.header} / ${extract.header}`.slice(
          0,
          200,
        ),
      rule: "sum_balance",
      inputs: [
        { name: "total", value: supply.value, unit: supply.unit as string },
        { name: "part.1", value: extract.value, unit: extract.unit as string },
      ],
      requirement: {
        comparator: "le",
        threshold: roundingAllowance([supply.value, extract.value]),
        unit: supply.unit as string,
      },
      cites: [supply, extract],
    });
  }
  return out;
}

/** Every check the tables of one piece give, in reading order. */
export function tableChecks(
  values: TableValue[],
  /** What the reader could not read: a total whose column holds one is not computed. */
  unreadable: UnreadableItem[] = [],
  /** The table of each sheet row (`sheetTables`); without it a sheet is one table. */
  tables: Map<number, number> = new Map(),
): TableCheck[] {
  const ordered = [...values]
    .sort((a, b) => a.fragment - b.fragment || a.offset - b.offset)
    .map((v) =>
      v.anchor.format === "xlsx"
        ? {
            ...v,
            anchor: {
              ...v.anchor,
              sheet: `${v.anchor.sheet}${TABLE_MARK}${tables.get(v.fragment) ?? 0}`,
            },
          }
        : v,
    );
  return [
    ...totals(ordered, blockedPlaces(unreadable)),
    ...velocities(ordered),
    ...balances(ordered),
  ];
}
