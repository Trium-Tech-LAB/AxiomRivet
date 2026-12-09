// R70 (built part): the sprinkler sample of a campaign and its thresholds (evals/SPRINKLER.md),
// against a hand computation. No figure on real notes exists: M-sprinkler is pending.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CFA } from "../../evals/lib/cfa.ts";
import { CFO } from "../../evals/lib/cfo.ts";
import { isCvcd } from "../../evals/lib/cvcd.ts";
import {
  judgeSprinkler,
  SPRINKLER,
  SPRINKLER_THRESHOLDS,
  sprinklerReport,
} from "../../evals/lib/sprinkler.ts";
import { inMeasure } from "../../evals/lib/trade-sample.ts";
import { RULE_GROUPS } from "../../src/lib/checks/rules.ts";
import type { ReportRow } from "../../src/lib/sampled-audit/estimate.ts";

const row = (
  subject_kind: ReportRow["subject_kind"],
  subject_key: string,
  stratum: ReportRow["stratum"],
  counts: Partial<ReportRow>,
): ReportRow => ({
  subject_kind,
  subject_key,
  subject_version: 1,
  stratum,
  population: 40,
  drawn: 30,
  reviewed: 30,
  agreed: 30,
  wrong: 0,
  missed: 0,
  revised: 0,
  ...counts,
});

const facts = {
  periodStart: "2026-12-01T00:00:00Z",
  periodEnd: "2026-12-07T00:00:00Z",
  seed: 42,
  seedGiven: false,
  overlapping: 0,
  overlappingEarlier: 0,
};

describe("M-sprinkler thresholds (R70)", () => {
  it("are the ones written in evals/SPRINKLER.md, cut by the sprinkler packages", () => {
    expect(SPRINKLER_THRESHOLDS).toEqual({
      noGapMissRate: 0.05,
      fireSafetyNoGapMissed: 0,
      findingFalseAlarmRate: 0.2,
      minReviewed: 30,
    });
    expect(SPRINKLER.trades).toEqual(["sprinkler"]);
    const doc = readFileSync(join(import.meta.dirname, "../../evals/SPRINKLER.md"), "utf8");
    for (const line of [
      "**dated 2026-12-07 and written before any run and before any real note**",
      "**M-sprinkler is pending: it needs\nreal sprinkler notes and a sprinkler practitioner, and neither has been given.**",
      "| `no_gap`, generic ratios and balances | miss rate at most 5 %",
      "| `no_gap`, the six sprinkler rules, `threshold`, datasheet comparison and the reconciliation | no missed item",
      "| `finding` | false-alarm rate at most 20 %",
      "at least 30 reviewed items",
    ])
      expect(doc).toContain(line);
  });

  it("measures the sprinkler and generic rules, the datasheet comparison and the reconciliation, nothing else", () => {
    const has = (kind: ReportRow["subject_kind"], key: string) =>
      inMeasure(SPRINKLER, { subject_kind: kind, subject_key: key });
    // Every sprinkler rule is measured and judged at zero misses, none is left out.
    expect([...RULE_GROUPS.sprinkler]).toEqual([
      "sprinkler_design_flow",
      "head_discharge",
      "sprinkler_pressure_vs_path",
      "hazen_williams_consistency",
      "water_supply_vs_demand",
      "tank_volume",
      "sprinkler_heads_flow",
    ]);
    for (const key of [...RULE_GROUPS.sprinkler, "threshold", "classification_match"])
      expect(has("rule", key), key).toBe(true);
    for (const key of RULE_GROUPS.sprinkler)
      expect(SPRINKLER.zeroMiss.has(`rule/${key}`), key).toBe(true);
    for (const key of ["datasheet_comparison", "sprinkler_reconciliation"]) {
      expect(has("feature", key), key).toBe(true);
      expect(SPRINKLER.zeroMiss.has(`feature/${key}`), key).toBe(true);
    }
    expect(SPRINKLER.zeroMiss.has("rule/threshold")).toBe(true);
    // The generic ratios are judged at a rate, not at zero.
    for (const key of ["ratio_min", "ratio_max", "sum_balance", "classification_match"]) {
      expect(has("rule", key), key).toBe(true);
      expect(SPRINKLER.zeroMiss.has(`rule/${key}`), key).toBe(false);
    }
    for (const key of [
      "smoke_threshold",
      "power_balance",
      "power_budget",
      "coil_power_consistency",
    ])
      expect(has("rule", key), key).toBe(false);
    expect(has("feature", "assessment")).toBe(false);
    expect(has("feature", "fire_detection_reconciliation")).toBe(false);
    // The other trades' measures take no sprinkler rule.
    expect(isCvcd({ subject_kind: "rule", subject_key: "head_discharge" })).toBe(false);
    for (const other of [CFO, CFA])
      expect(inMeasure(other, { subject_kind: "rule", subject_key: "tank_volume" })).toBe(false);
  });

  it("judges each stratum as a hand computation does", () => {
    const rows = [
      // Fire safety rules: one miss is too many, at any count.
      row("rule", "sprinkler_design_flow", "no_gap", { missed: 1, agreed: 29 }),
      row("rule", "head_discharge", "no_gap", { drawn: 2, reviewed: 2, missed: 1, agreed: 1 }),
      row("rule", "water_supply_vs_demand", "no_gap", { missed: 0 }),
      row("rule", "hazen_williams_consistency", "no_gap", { drawn: 3, reviewed: 3, agreed: 3 }),
      row("rule", "threshold", "no_gap", { drawn: 3, reviewed: 3, missed: 1, agreed: 2 }),
      row("feature", "datasheet_comparison", "no_gap", { missed: 0 }),
      // 1 missed of 30 = 3.3 % <= 5 %: met. 2 of 30 = 6.7 %: not met.
      row("rule", "ratio_min", "no_gap", { missed: 1, agreed: 29 }),
      row("rule", "classification_match", "no_gap", { missed: 2, agreed: 28 }),
      // 6 wrong of 30 = 20 %: met; 7 of 30: not met; 4 reviewed: too few.
      row("rule", "sprinkler_design_flow", "finding", { wrong: 6, agreed: 24 }),
      row("rule", "tank_volume", "finding", { wrong: 7, agreed: 23 }),
      row("rule", "sprinkler_pressure_vs_path", "finding", { drawn: 4, reviewed: 4, agreed: 4 }),
      // A stratum not fully reviewed is incomplete, an empty one not drawn.
      row("rule", "tank_volume", "no_gap", { drawn: 30, reviewed: 20, agreed: 20 }),
      row("rule", "sprinkler_pressure_vs_path", "no_gap", { drawn: 0, reviewed: 0, agreed: 0 }),
      // Not sprinkler: left out.
      row("rule", "power_budget", "no_gap", { missed: 3 }),
    ];
    expect(judgeSprinkler(rows).map((j) => `${j.subject} ${j.stratum}: ${j.verdict}`)).toEqual([
      "rule sprinkler_design_flow v1 no_gap: not met",
      "rule sprinkler_design_flow v1 finding: met",
      "rule head_discharge v1 no_gap: not met",
      "rule water_supply_vs_demand v1 no_gap: met",
      "rule hazen_williams_consistency v1 no_gap: too few",
      "rule threshold v1 no_gap: not met",
      "feature datasheet_comparison v1 no_gap: met",
      "rule ratio_min v1 no_gap: met",
      "rule classification_match v1 no_gap: not met",
      "rule tank_volume v1 finding: not met",
      "rule tank_volume v1 no_gap: incomplete",
      "rule sprinkler_pressure_vs_path v1 finding: too few",
      "rule sprinkler_pressure_vs_path v1 no_gap: not drawn",
    ]);
    const report = sprinklerReport(facts, rows);
    expect(report).toContain("M-sprinkler (R70): the results of the sprinkler work packages");
    expect(report).not.toContain("power_budget");
  });
});
