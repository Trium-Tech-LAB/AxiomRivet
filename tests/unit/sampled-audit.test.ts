import { describe, expect, it } from "vitest";
import {
  type CampaignFacts,
  estimateBySubject,
  type ReportRow,
  reportMarkdown,
} from "@/lib/sampled-audit/estimate";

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
  revised: 0,
  ...over,
});

const facts: CampaignFacts = {
  periodStart: "2026-10-01T00:00:00Z",
  periodEnd: "2026-12-31T00:00:00Z",
  seed: 42,
  seedGiven: false,
  overlapping: 0,
  overlappingEarlier: 0,
};

describe("sampled audit estimate", () => {
  const rows = [
    row({ stratum: "no_gap", population: 40, drawn: 20, reviewed: 20, agreed: 17, missed: 3 }),
    row({ stratum: "finding", population: 12, drawn: 10, reviewed: 8, agreed: 6, wrong: 2 }),
    row({ stratum: "other", population: 5, drawn: 5, reviewed: 5, agreed: 4, wrong: 1 }),
    row({
      subject_kind: "feature",
      subject_key: "assessment",
      subject_version: 5,
      stratum: "finding",
      population: 4,
      drawn: 4,
      reviewed: 4,
      agreed: 2,
      wrong: 1,
      missed: 1,
      revised: 2,
    }),
  ];

  it("rates misses on the strata without a finding, by hand: missed / reviewed, 95 % Wilson", () => {
    const [rule] = estimateBySubject(rows);
    // no_gap: 3 / 20 = 0.15; Wilson with z = 1.959964: centre 0.206394, half-width 0.154025.
    const noGap = rule?.strata.find((s) => s.stratum === "no_gap");
    expect(noGap).toMatchObject({ measure: "miss", complete: true, rate: 0.15 });
    expect(noGap?.interval?.[0]).toBeCloseTo(0.052369, 5);
    expect(noGap?.interval?.[1]).toBeCloseTo(0.360419, 5);
    // `other` is rated on misses too: a wrong value there is not a miss.
    expect(rule?.strata.find((s) => s.stratum === "other")).toMatchObject({
      measure: "miss",
      rate: 0,
    });
  });

  it("rates false alarms on findings, and counts a missed verdict there in no rate", () => {
    const feature = estimateBySubject(rows)[1];
    expect(feature?.strata[0]).toMatchObject({
      stratum: "finding",
      measure: "false_alarm",
      complete: true,
      rate: 0.25,
      missed: 1,
    });
  });

  it("gives no rate before every drawn item is reviewed, and none for the subject as a whole", () => {
    const [rule] = estimateBySubject(rows);
    expect(rule?.strata.find((s) => s.stratum === "finding")).toMatchObject({
      complete: false,
      rate: null,
      interval: null,
    });
    // Counts only: strata are sampled at different rates.
    expect(rule?.total).toEqual({
      population: 57,
      drawn: 35,
      reviewed: 33,
      agreed: 27,
      wrong: 3,
      missed: 3,
      revised: 0,
    });
    expect(rule).not.toHaveProperty("rate");
  });

  it("prints counts, the period, the seed, overlaps and revisions; rates per stratum only", () => {
    const text = reportMarkdown(facts, rows);
    expect(text).toContain("seed 42");
    expect(text).not.toContain("Seed given");
    expect(text).toContain("Overlapping campaigns: 0 (0 earlier)");
    expect(text).toContain("Verdicts revised: 2.");
    expect(text).toContain(
      "| rule duct_air_velocity_max v2 | no_gap | 40 | 20 | 20 | 17 | 0 | 3 | miss 15.0 % [5.2 %, 36.0 %] |",
    );
    expect(text).toContain(
      "| rule duct_air_velocity_max v2 | finding | 12 | 10 | 8 | 6 | 2 | 0 | incomplete 8/10 |",
    );
    expect(text).toContain(
      "| feature assessment v5 | finding | 4 | 4 | 4 | 2 | 1 | 1 | false alarm 25.0 %",
    );
    expect(text).toContain("| rule duct_air_velocity_max v2 | all | 57 | 35 | 33 | 27 | 3 | 3 | |");
    expect(text).toContain("| feature assessment v5 | all | 4 | 4 | 4 | 2 | 1 | 1 | |");
  });

  it("says when the seed was given, and how many campaigns overlap", () => {
    const text = reportMarkdown(
      { ...facts, seedGiven: true, overlapping: 2, overlappingEarlier: 1 },
      rows,
    );
    expect(text).toContain("Seed given: not valid for MEASUREMENT.");
    expect(text).toContain(
      "Overlapping campaigns: 2 (1 earlier). Where periods overlap, only the first campaign counts.",
    );
  });
});
