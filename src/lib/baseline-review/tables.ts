// R82: the arithmetic of the project manager's own tables, on values nobody validated. Pure.
//
// The values come from the calculation-note reader of R19 (its deterministic part: value, unit,
// column header, row label, where it sits). Three kinds of check, each an engine request:
// - a stated total against the values above it in its column (`sum_balance`);
// - a stated velocity against the flow and the section of its row (`stated_duct_velocity`);
// - a value against the one requirement of its quantity kind in its work package (`threshold`),
//   only when exactly one such requirement exists, so that a general value is never applied to a
//   column it may not concern.
// The tolerance of an arithmetic check is the rounding of what is written: half a unit of the last
// decimal shown, per value summed. No normative value is used. A run that finds no gap is counted
// by the caller, never listed (R82).

import type { StatedValue } from "../calc-note/extract";
import type { EngineRuleId } from "../checks/rules";

export type TableValue = Pick<
  StatedValue,
  "fragment" | "offset" | "passage" | "value" | "unit" | "kind" | "header" | "label" | "anchor"
>;

export type TableRequirement = {
  versionId: string;
  fragmentId: string;
  documentId: string;
  passage: string;
  quantityKind: string;
  comparator: "le" | "lt" | "ge" | "gt";
  threshold: string;
  unit: string;
  tolerance: string | null;
};

export type TableCheck = {
  kind: "table_total" | "table_velocity" | "table_threshold";
  /** Stable within the piece: what the check is about, as written. */
  object: string;
  rule: Extract<EngineRuleId, "sum_balance" | "stated_duct_velocity" | "threshold">;
  inputs: { name: string; value: string; unit: string }[];
  requirement: {
    comparator: "le" | "lt" | "ge" | "gt";
    threshold: string;
    unit: string;
    tolerance?: string;
  };
  /** The values the check reads, in input order. */
  cites: TableValue[];
  /** The requirement a `table_threshold` check compares with. */
  against?: TableRequirement;
};

const TOTAL = /\b(total|totaux|sous[- ]total|somme|sum|subtotal|grand total)\b/iu;

const decimals = (value: string) => value.split(".")[1]?.length ?? 0;

/** Half a unit of the last decimal shown, times `count`, written as a decimal. */
export function roundingAllowance(values: string[], count: number): string {
  const d = Math.max(0, ...values.map(decimals));
  // 0.5 × 10^-d × count, exactly, as a decimal string.
  const numerator = BigInt(5 * count);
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
  for (const v of values) {
    const column = usable(v) ? columnOf(v) : null;
    if (!column) continue;
    const above = parts.get(column) ?? [];
    if (v.label && TOTAL.test(v.label)) {
      const same = above.filter((p) => p.kind === v.kind);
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
            threshold: roundingAllowance([v.value, ...same.map((p) => p.value)], same.length + 1),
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
        threshold: roundingAllowance([stated.value], 1),
        unit: stated.unit as string,
      },
      cites: [flow, area, stated],
    });
  }
  return out;
}

/** A value against the one requirement of its kind in the work package. */
function thresholds(values: TableValue[], requirements: TableRequirement[]): TableCheck[] {
  const out: TableCheck[] = [];
  for (const v of values) {
    if (!usable(v) || (v.label && TOTAL.test(v.label))) continue;
    const candidates = requirements.filter((r) => r.quantityKind === v.kind);
    const against = candidates.length === 1 ? candidates[0] : undefined;
    if (!against) continue;
    out.push({
      kind: "table_threshold",
      object: `${v.label ?? v.passage} | ${v.header ?? ""}`.slice(0, 200),
      rule: "threshold",
      inputs: [{ name: "value", value: v.value, unit: v.unit as string }],
      requirement: {
        comparator: against.comparator,
        threshold: against.threshold,
        unit: against.unit,
        ...(against.tolerance && { tolerance: against.tolerance }),
      },
      cites: [v],
      against,
    });
  }
  return out;
}

/** Every check the tables of one piece give, in reading order. */
export function tableChecks(values: TableValue[], requirements: TableRequirement[]): TableCheck[] {
  const ordered = [...values].sort((a, b) => a.fragment - b.fragment || a.offset - b.offset);
  return [...totals(ordered), ...velocities(ordered), ...thresholds(ordered, requirements)];
}
