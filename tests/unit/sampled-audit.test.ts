import { describe, expect, it } from "vitest";
import { estimateBySubject, type ReportRow, reportMarkdown } from "@/lib/sampled-audit/estimate";

const row = (over: Partial<ReportRow>): ReportRow => ({
  subject_kind: "rule",
  subject_key: "duct_air_velocity_max",
  subject_version: 2,
  stratum: "no_gap",
  population: 0,
  drawn: 0,
  reviewed: 0,
  agreed: 0,
  wrong: 0,
  missed: 0,
  ...over,
});

describe("sampled audit estimate", () => {
  const rows = [
    row({ stratum: "no_gap", population: 40, drawn: 20, reviewed: 20, agreed: 17, missed: 3 }),
    row({ stratum: "finding", population: 12, drawn: 10, reviewed: 8, agreed: 6, wrong: 2 }),
    row({
      subject_kind: "feature",
      subject_key: "assessment",
      subject_version: 5,
      stratum: "no_gap",
      population: 4,
      drawn: 4,
    }),
  ];

  it("matches a hand computation: missed / reviewed and the 95 % Wilson interval", () => {
    const [rule, feature] = estimateBySubject(rows);
    // no_gap: 3 / 20 = 0.15; Wilson with z = 1.959964: centre 0.206394, half-width 0.154025.
    const noGap = rule?.strata.find((s) => s.stratum === "no_gap");
    expect(noGap?.missRate).toBe(0.15);
    expect(noGap?.interval?.[0]).toBeCloseTo(0.052369, 5);
    expect(noGap?.interval?.[1]).toBeCloseTo(0.360419, 5);
    // The subject: 3 missed of 28 reviewed (unweighted over the strata).
    expect(rule).toMatchObject({ population: 52, drawn: 30, reviewed: 28, agreed: 23, wrong: 2 });
    expect(rule?.missRate).toBeCloseTo(3 / 28, 10);
    // Nothing reviewed: no rate, no interval.
    expect(feature).toMatchObject({
      key: "assessment",
      reviewed: 0,
      missRate: null,
      interval: null,
    });
  });

  it("prints counts, the period and the seed", () => {
    const text = reportMarkdown(
      { periodStart: "2026-10-01T00:00:00Z", periodEnd: "2026-12-31T00:00:00Z", seed: 42 },
      rows,
    );
    expect(text).toContain("seed 42");
    expect(text).toContain(
      "| rule duct_air_velocity_max v2 | no_gap | 40 | 20 | 20 | 17 | 0 | 3 | 15.0 % [5.2 %, 36.0 %] |",
    );
    expect(text).toContain("| feature assessment v5 | all | 4 | 4 | 0 | 0 | 0 | 0 | n/a |");
  });
});
