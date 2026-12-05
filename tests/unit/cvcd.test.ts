// R30 (built part): the CVCD sample of a campaign and its thresholds (evals/CVCD.md), against a
// hand computation.
import { describe, expect, it } from "vitest";
import { CVCD_THRESHOLDS, cvcdReport, isCvcd, judgeCvcd } from "../../evals/lib/cvcd.ts";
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
  periodEnd: "2026-12-05T00:00:00Z",
  seed: 42,
  seedGiven: false,
  overlapping: 0,
  overlappingEarlier: 0,
};

describe("M-CVCD thresholds (R30)", () => {
  it("are the ones written in evals/CVCD.md", () => {
    expect(CVCD_THRESHOLDS).toEqual({
      noGapMissRate: 0.05,
      fireSafetyNoGapMissed: 0,
      findingFalseAlarmRate: 0.2,
    });
  });

  it("keeps the CVCD subjects only: rules and the datasheet comparison", () => {
    expect(isCvcd({ subject_kind: "rule", subject_key: "sum_balance" })).toBe(true);
    expect(isCvcd({ subject_kind: "rule", subject_key: "smoke_threshold" })).toBe(true);
    expect(isCvcd({ subject_kind: "feature", subject_key: "datasheet_comparison" })).toBe(true);
    for (const key of ["assessment", "requirement_proposal", "piece_classification"])
      expect(isCvcd({ subject_kind: "feature", subject_key: key })).toBe(false);
  });

  it("judges each stratum as a hand computation does", () => {
    const rows = [
      // 1 missed of 30 = 3.3 % <= 5 %: met. 2 of 30 = 6.7 %: not met.
      row("rule", "sum_balance", "no_gap", { missed: 1, agreed: 29 }),
      row("rule", "ratio_min", "no_gap", { missed: 2, agreed: 28 }),
      // Fire safety: one miss is one too many.
      row("rule", "smoke_threshold", "no_gap", { missed: 1, agreed: 29 }),
      row("rule", "smoke_ratio_min", "no_gap", { missed: 0 }),
      // 3 wrong of 15 = 20 %: met; 4 of 15 = 26.7 %: not met.
      row("feature", "datasheet_comparison", "finding", { drawn: 15, reviewed: 15, wrong: 3 }),
      row("rule", "threshold", "finding", { drawn: 15, reviewed: 15, wrong: 4 }),
      // Not every drawn item reviewed: no verdict.
      row("rule", "heat_recovery_efficiency", "no_gap", { reviewed: 29 }),
      row("rule", "classification_match", "no_gap", { drawn: 0, reviewed: 0, agreed: 0 }),
      row("rule", "sum_balance", "other", { drawn: 5, reviewed: 5 }),
      // Not CVCD: left out.
      row("feature", "assessment", "no_gap", { missed: 10 }),
    ];
    expect(judgeCvcd(rows).map((j) => `${j.subject} ${j.stratum}: ${j.verdict}`)).toEqual([
      "rule sum_balance v1 no_gap: met",
      "rule sum_balance v1 other: no threshold",
      "rule ratio_min v1 no_gap: not met",
      "rule smoke_threshold v1 no_gap: not met",
      "rule smoke_ratio_min v1 no_gap: met",
      "feature datasheet_comparison v1 finding: met",
      "rule threshold v1 finding: not met",
      "rule heat_recovery_efficiency v1 no_gap: incomplete",
      "rule classification_match v1 no_gap: not drawn",
    ]);
    const report = cvcdReport(facts, rows);
    expect(report).toContain("| rule ratio_min v1 | no_gap | 40 | 30 | 30 | 28 | 0 | 2 |");
    expect(report).not.toContain("assessment");
  });
});
