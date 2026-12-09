// R78 (built part): the piping sample of a campaign and its thresholds (evals/PIPING.md), against
// a hand computation. No figure on real notes exists: M-piping is pending.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CFA } from "../../evals/lib/cfa.ts";
import { CFO } from "../../evals/lib/cfo.ts";
import { isCvcd } from "../../evals/lib/cvcd.ts";
import { judgePiping, PIPING, PIPING_THRESHOLDS, pipingReport } from "../../evals/lib/piping.ts";
import { SPRINKLER } from "../../evals/lib/sprinkler.ts";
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
  periodEnd: "2026-12-08T00:00:00Z",
  seed: 42,
  seedGiven: false,
  overlapping: 0,
  overlappingEarlier: 0,
};

describe("M-piping thresholds (R78)", () => {
  it("are the ones written in evals/PIPING.md, cut by the piping packages", () => {
    expect(PIPING_THRESHOLDS).toEqual({
      noGapMissRate: 0.05,
      fireSafetyNoGapMissed: 0,
      findingFalseAlarmRate: 0.2,
      minReviewed: 30,
    });
    expect(PIPING.trades).toEqual(["piping"]);
    const doc = readFileSync(join(import.meta.dirname, "../../evals/PIPING.md"), "utf8");
    for (const line of [
      "**dated 2026-12-08 and written before any run and before any real note**",
      "**M-piping is\npending: it needs real piping notes and a piping practitioner, and neither has been given.**",
      "| `no_gap`, generic rules, ratios and balances, the friction factor | miss rate at most 5 %",
      "| `no_gap`, the six piping rules and the datasheet comparison | no missed item",
      "| `finding` | false-alarm rate at most 20 %",
      "at least 30 reviewed items",
    ])
      expect(doc).toContain(line);
  });

  it("measures the piping and generic rules and the datasheet comparison, nothing else", () => {
    const has = (kind: ReportRow["subject_kind"], key: string) =>
      inMeasure(PIPING, { subject_kind: kind, subject_key: key });
    expect([...RULE_GROUPS.piping]).toEqual([
      "transported_power_vs_emitters",
      "pump_pressure_vs_network",
      "expansion_vessel",
      "domestic_simultaneity",
      "gravity_flow",
      "insulation_heat_loss_consistency",
      "valve_pressure_drop_consistency",
    ]);
    // Every piping rule is measured and judged at zero misses, none is left out.
    for (const key of RULE_GROUPS.piping) {
      expect(has("rule", key), key).toBe(true);
      expect(PIPING.zeroMiss.has(`rule/${key}`), key).toBe(true);
    }
    expect(has("feature", "datasheet_comparison")).toBe(true);
    expect(PIPING.zeroMiss.has("feature/datasheet_comparison")).toBe(true);
    // The generic rules and kinds are measured and judged at a rate: piping is not fire safety.
    for (const key of [
      "threshold",
      "pipe_water_velocity_max",
      "ratio_min",
      "ratio_max",
      "sum_balance",
      "classification_match",
      "friction_loss_consistency",
    ]) {
      expect(has("rule", key), key).toBe(true);
      expect(PIPING.zeroMiss.has(`rule/${key}`), key).toBe(false);
    }
    // Nothing of another trade, no fire safety alias.
    for (const key of [
      "fire_safety_threshold",
      "smoke_threshold",
      "power_balance",
      "head_discharge",
      "tank_volume",
      "loop_capacity",
      "coil_power_consistency",
    ])
      expect(has("rule", key), key).toBe(false);
    expect(has("feature", "assessment")).toBe(false);
    expect(has("feature", "sprinkler_reconciliation")).toBe(false);
    // The other trades' measures take no piping rule.
    expect(isCvcd({ subject_kind: "rule", subject_key: "expansion_vessel" })).toBe(false);
    for (const other of [CFO, CFA, SPRINKLER])
      expect(inMeasure(other, { subject_kind: "rule", subject_key: "gravity_flow" })).toBe(false);
  });

  it("judges each stratum as a hand computation does", () => {
    const rows = [
      // Piping rules: one miss is too many, at any count.
      row("rule", "transported_power_vs_emitters", "no_gap", { missed: 1, agreed: 29 }),
      row("rule", "expansion_vessel", "no_gap", { drawn: 2, reviewed: 2, missed: 1, agreed: 1 }),
      row("rule", "pump_pressure_vs_network", "no_gap", { missed: 0 }),
      row("rule", "gravity_flow", "no_gap", { drawn: 3, reviewed: 3, agreed: 3 }),
      row("feature", "datasheet_comparison", "no_gap", { missed: 0 }),
      // `threshold` is judged at a rate here: 1 missed of 30 = 3.3 % <= 5 %: met; 2: 6.7 %, not met.
      row("rule", "threshold", "no_gap", { missed: 1, agreed: 29 }),
      row("rule", "friction_loss_consistency", "no_gap", { missed: 2, agreed: 28 }),
      // One miss of three, below 30 reviewed: too few for a rate.
      row("rule", "ratio_min", "no_gap", { drawn: 3, reviewed: 3, missed: 1, agreed: 2 }),
      // 6 wrong of 30 = 20 %: met; 7 of 30: not met; 4 reviewed: too few.
      row("rule", "domestic_simultaneity", "finding", { wrong: 6, agreed: 24 }),
      row("rule", "insulation_heat_loss_consistency", "finding", { wrong: 7, agreed: 23 }),
      row("rule", "pump_pressure_vs_network", "finding", { drawn: 4, reviewed: 4, agreed: 4 }),
      // A stratum not fully reviewed is incomplete, an empty one not drawn.
      row("rule", "gravity_flow", "finding", { drawn: 30, reviewed: 20, agreed: 20 }),
      row("rule", "expansion_vessel", "finding", { drawn: 0, reviewed: 0, agreed: 0 }),
      // Not piping: left out.
      row("rule", "tank_volume", "no_gap", { missed: 3 }),
      row("rule", "fire_safety_threshold", "no_gap", { missed: 3 }),
    ];
    expect(judgePiping(rows).map((j) => `${j.subject} ${j.stratum}: ${j.verdict}`)).toEqual([
      "rule transported_power_vs_emitters v1 no_gap: not met",
      "rule expansion_vessel v1 no_gap: not met",
      "rule expansion_vessel v1 finding: not drawn",
      "rule pump_pressure_vs_network v1 no_gap: met",
      "rule pump_pressure_vs_network v1 finding: too few",
      "rule gravity_flow v1 no_gap: too few",
      "rule gravity_flow v1 finding: incomplete",
      "feature datasheet_comparison v1 no_gap: met",
      "rule threshold v1 no_gap: met",
      "rule friction_loss_consistency v1 no_gap: not met",
      "rule ratio_min v1 no_gap: too few",
      "rule domestic_simultaneity v1 finding: met",
      "rule insulation_heat_loss_consistency v1 finding: not met",
    ]);
    const report = pipingReport(facts, rows);
    expect(report).toContain("M-piping (R78): the results of the piping work packages");
    expect(report).not.toContain("tank_volume");
    expect(report).not.toContain("fire_safety_threshold");
  });
});
