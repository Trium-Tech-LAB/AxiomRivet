// R56 (built part): the electrical power sample of a campaign and its thresholds (evals/CFO.md),
// against a hand computation.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CFO, CFO_THRESHOLDS, cfoReport, judgeCfo } from "../../evals/lib/cfo.ts";
import { isCvcd } from "../../evals/lib/cvcd.ts";
import { inMeasure } from "../../evals/lib/trade-sample.ts";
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

describe("M-CFO thresholds (R56)", () => {
  it("are the ones written in evals/CFO.md, cut by the electrical power packages", () => {
    expect(CFO_THRESHOLDS).toEqual({
      noGapMissRate: 0.05,
      fireSafetyNoGapMissed: 0,
      findingFalseAlarmRate: 0.2,
      minReviewed: 30,
    });
    expect(CFO.trades).toEqual(["electrical_power"]);
    const doc = readFileSync(join(import.meta.dirname, "../../evals/CFO.md"), "utf8");
    for (const line of [
      "**written on 2026-12-07, before any run**",
      "| `no_gap`, power balance, current ratings, voltage drop, generic ratios and balances | miss rate at most 5 %",
      "| `no_gap`, breaking capacity rules, `emergency_illuminance`, `threshold` and datasheet comparison | no missed item",
      "| `finding` | false-alarm rate at most 20 %",
      "at least 30 reviewed items",
    ])
      expect(doc).toContain(line);
  });

  it("measures the electrical and generic rules and the datasheet comparison, nothing else", () => {
    const has = (kind: ReportRow["subject_kind"], key: string) =>
      inMeasure(CFO, { subject_kind: kind, subject_key: key });
    for (const key of [
      "power_balance",
      "voltage_drop",
      "breaking_capacity_vs_impedance",
      "threshold",
      "emergency_illuminance",
    ])
      expect(has("rule", key), key).toBe(true);
    expect(has("feature", "datasheet_comparison")).toBe(true);
    for (const key of ["smoke_threshold", "coil_power_consistency"])
      expect(has("rule", key)).toBe(false);
    expect(has("feature", "assessment")).toBe(false);
    // M-CVCD no longer takes the electrical rules.
    expect(isCvcd({ subject_kind: "rule", subject_key: "power_balance" })).toBe(false);
    expect(isCvcd({ subject_kind: "rule", subject_key: "threshold" })).toBe(true);
  });

  it("judges each stratum as a hand computation does", () => {
    const rows = [
      // 1 missed of 30 = 3.3 % <= 5 %: met. 2 of 30 = 6.7 %: not met.
      row("rule", "power_balance", "no_gap", { missed: 1, agreed: 29 }),
      row("rule", "voltage_drop", "no_gap", { missed: 2, agreed: 28 }),
      // Breaking capacity, threshold (emergency illuminance), datasheets: one miss is too many.
      row("rule", "breaking_capacity_vs_short_circuit", "no_gap", { missed: 1, agreed: 29 }),
      row("rule", "threshold", "no_gap", { drawn: 3, reviewed: 3, missed: 1, agreed: 2 }),
      row("rule", "emergency_illuminance", "no_gap", { drawn: 2, reviewed: 2, missed: 1 }),
      row("feature", "datasheet_comparison", "no_gap", { missed: 0 }),
      // 6 wrong of 30 = 20 %: met; 7 of 30: not met.
      row("rule", "device_rating_vs_design_current", "finding", { wrong: 6, agreed: 24 }),
      row("rule", "permissible_current_vs_device", "finding", { wrong: 7, agreed: 23 }),
      // Below 30 reviewed and no zero-miss rule: too few.
      row("rule", "breaking_capacity_vs_impedance", "finding", {
        drawn: 4,
        reviewed: 4,
        agreed: 4,
      }),
      row("rule", "ratio_min", "no_gap", { drawn: 10, reviewed: 10, agreed: 10 }),
      // Not CFO: left out.
      row("rule", "smoke_threshold", "no_gap", { missed: 3 }),
    ];
    expect(judgeCfo(rows).map((j) => `${j.subject} ${j.stratum}: ${j.verdict}`)).toEqual([
      "rule power_balance v1 no_gap: met",
      "rule voltage_drop v1 no_gap: not met",
      "rule breaking_capacity_vs_short_circuit v1 no_gap: not met",
      "rule threshold v1 no_gap: not met",
      "rule emergency_illuminance v1 no_gap: not met",
      "feature datasheet_comparison v1 no_gap: met",
      "rule device_rating_vs_design_current v1 finding: met",
      "rule permissible_current_vs_device v1 finding: not met",
      "rule breaking_capacity_vs_impedance v1 finding: too few",
      "rule ratio_min v1 no_gap: too few",
    ]);
    const report = cfoReport(facts, rows);
    expect(report).toContain("M-CFO (R56): the results of the electrical_power work packages");
    expect(report).not.toContain("smoke_threshold");
  });
});
