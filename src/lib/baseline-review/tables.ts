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

import type { StatedValue } from "../calc-note/extract";
import type { EngineRuleId } from "../checks/rules";

export type TableValue = Pick<
  StatedValue,
  "fragment" | "offset" | "passage" | "value" | "unit" | "kind" | "header" | "label" | "anchor"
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

const TOTAL = /\b(total|totaux|sous[- ]total|somme|sum|subtotal|grand total)\b/iu;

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
 * The column a value sits in: its header as read, else, in a .docx or a sheet, the column's
 * position (a header that states no unit is not kept by the reader). A PDF value needs a header.
 */
function columnOf(v: TableValue): string | null {
  const { table } = placeOf(v);
  if (v.header) return `${table}|${v.header}`;
  const a = v.anchor;
  if (a.format === "docx") return a.cell ? `${table}|c${a.cell.column}` : null;
  if (a.format === "pdf") return null;
  return `${table}|${a.cell.replace(/[0-9]+$/, "")}`;
}

const usable = (v: TableValue) => v.unit !== null && v.kind !== null && !v.value.startsWith("-");

/** Totals against the values above them in their column, within one table. */
function totals(values: TableValue[]): TableCheck[] {
  const out: TableCheck[] = [];
  const parts = new Map<string, TableValue[]>();
  // A column holding a value the check cannot take (a negative adjustment, a value without unit)
  // above a total: that total is left to a person, never checked on a partial sum.
  const tainted = new Set<string>();
  for (const v of values) {
    const column = columnOf(v);
    if (!column) continue;
    const isTotal = Boolean(v.label && TOTAL.test(v.label));
    if (!usable(v)) {
      if (isTotal) {
        parts.set(column, []);
        tainted.delete(column);
      } else tainted.add(column);
      continue;
    }
    const above = parts.get(column) ?? [];
    if (isTotal && tainted.has(column)) {
      tainted.delete(column);
      parts.set(column, []);
      continue;
    }
    if (isTotal) {
      // Parts of the total's own unit only: a column mixing units is left to a person.
      const same = above.filter((p) => p.kind === v.kind && p.unit === v.unit);
      if (same.length >= 2 && same.length === above.length && same.length <= 200)
        out.push({
          kind: "table_total",
          object: `${v.header ?? column} | ${v.label}`.slice(0, 200),
          rule: "sum_balance",
          inputs: [
            { name: "total", value: v.value, unit: v.unit as string },
            ...same.map((p, i) => ({
              name: `part.${i + 1}`,
              value: p.value,
              unit: p.unit as string,
            })),
          ],
          requirement: {
            comparator: "le",
            threshold: roundingAllowance([v.value, ...same.map((p) => p.value)]),
            unit: v.unit as string,
          },
          cites: [v, ...same],
        });
      parts.set(column, []);
    } else {
      parts.set(column, [...above, v]);
    }
  }
  return out;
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
        threshold: roundingAllowance([stated.value]),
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
 * Supply against extract on one row (a room or a zone, or the table's total): the flow in a supply
 * column against the flow in an extract column. A deliberate imbalance (a room kept under
 * pressure) is a possible gap a person dismisses with its reason, carried to the next run.
 */
function balances(values: TableValue[]): TableCheck[] {
  const rows = new Map<string, TableValue[]>();
  for (const v of values)
    if (usable(v) && v.kind === "volume_flow" && v.header)
      rows.set(placeOf(v).row, [...(rows.get(placeOf(v).row) ?? []), v]);
  const out: TableCheck[] = [];
  for (const row of rows.values()) {
    const side = (re: RegExp, other: RegExp) => {
      const found = row.filter((v) => re.test(v.header ?? "") && !other.test(v.header ?? ""));
      return found.length === 1 ? found[0] : undefined;
    };
    const supply = side(SUPPLY, EXTRACT);
    const extract = side(EXTRACT, SUPPLY);
    if (!supply || !extract || supply.unit !== extract.unit) continue;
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
export function tableChecks(values: TableValue[]): TableCheck[] {
  const ordered = [...values].sort((a, b) => a.fragment - b.fragment || a.offset - b.offset);
  return [...totals(ordered), ...velocities(ordered), ...balances(ordered)];
}
