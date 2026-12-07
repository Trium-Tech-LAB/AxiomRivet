// R63 (built part): the low-current sample of a campaign and its thresholds (evals/CFA.md),
// against a hand computation.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CFA, CFA_THRESHOLDS, cfaReport, judgeCfa } from "../../evals/lib/cfa.ts";
import { CFO } from "../../evals/lib/cfo.ts";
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

describe("M-CFA thresholds (R63)", () => {
  it("are the ones written in evals/CFA.md, cut by the low-current packages", () => {
    expect(CFA_THRESHOLDS).toEqual({
      noGapMissRate: 0.05,
      fireSafetyNoGapMissed: 0,
      findingFalseAlarmRate: 0.2,
      minReviewed: 30,
    });
    expect(CFA.trades).toEqual(["low_current"]);
    const doc = readFileSync(join(import.meta.dirname, "../../evals/CFA.md"), "utf8");
    for (const line of [
      "**written on 2026-12-07, before any run**",
      "| `no_gap`, generic ratios and balances | miss rate at most 5 %",
      "| `no_gap`, power budgets, battery autonomy, loop capacity, `threshold` and datasheet comparison | no missed item",
      "| `finding` | false-alarm rate at most 20 %",
      "at least 30 reviewed items",
    ])
      expect(doc).toContain(line);
  });

  it("measures the low-current and generic rules and the datasheet comparison, nothing else", () => {
    const has = (kind: ReportRow["subject_kind"], key: string) =>
      inMeasure(CFA, { subject_kind: kind, subject_key: key });
    for (const key of ["power_budget", "battery_autonomy", "loop_capacity", "threshold"])
      expect(has("rule", key), key).toBe(true);
    expect(has("feature", "datasheet_comparison")).toBe(true);
    for (const key of ["smoke_threshold", "power_balance", "coil_power_consistency"])
      expect(has("rule", key), key).toBe(false);
    expect(has("feature", "assessment")).toBe(false);
    // Neither M-CVCD nor M-CFO takes the low-current rules.
    expect(isCvcd({ subject_kind: "rule", subject_key: "power_budget" })).toBe(false);
    expect(inMeasure(CFO, { subject_kind: "rule", subject_key: "battery_autonomy" })).toBe(false);
  });

  it("judges each stratum as a hand computation does", () => {
    const rows = [
      // Fire safety rules: one miss is too many, at any count.
      row("rule", "power_budget", "no_gap", { missed: 1, agreed: 29 }),
      row("rule", "battery_autonomy", "no_gap", { drawn: 2, reviewed: 2, missed: 1, agreed: 1 }),
      row("rule", "loop_capacity", "no_gap", { missed: 0 }),
      row("rule", "threshold", "no_gap", { drawn: 3, reviewed: 3, missed: 1, agreed: 2 }),
      row("feature", "datasheet_comparison", "no_gap", { missed: 0 }),
      // 1 missed of 30 = 3.3 % <= 5 %: met. 2 of 30 = 6.7 %: not met.
      row("rule", "ratio_min", "no_gap", { missed: 1, agreed: 29 }),
      row("rule", "sum_balance", "no_gap", { missed: 2, agreed: 28 }),
      // 6 wrong of 30 = 20 %: met; 7 of 30: not met; 4 reviewed: too few.
      row("rule", "power_budget", "finding", { wrong: 6, agreed: 24 }),
      row("rule", "battery_autonomy", "finding", { wrong: 7, agreed: 23 }),
      row("rule", "loop_capacity", "finding", { drawn: 4, reviewed: 4, agreed: 4 }),
      // Not CFA: left out.
      row("rule", "power_balance", "no_gap", { missed: 3 }),
    ];
    expect(judgeCfa(rows).map((j) => `${j.subject} ${j.stratum}: ${j.verdict}`)).toEqual([
      "rule power_budget v1 no_gap: not met",
      "rule power_budget v1 finding: met",
      "rule battery_autonomy v1 no_gap: not met",
      "rule battery_autonomy v1 finding: not met",
      "rule loop_capacity v1 no_gap: met",
      "rule loop_capacity v1 finding: too few",
      "rule threshold v1 no_gap: not met",
      "feature datasheet_comparison v1 no_gap: met",
      "rule ratio_min v1 no_gap: met",
      "rule sum_balance v1 no_gap: not met",
    ]);
    const report = cfaReport(facts, rows);
    expect(report).toContain("M-CFA (R63): the results of the low_current work packages");
    expect(report).not.toContain("power_balance");
  });
});
