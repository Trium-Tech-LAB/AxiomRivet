// Measurement M-CFO (R56, evals/CFO.md): the electrical power sample of a sampled audit campaign
// (R5b) and its thresholds, written on 2026-12-07 before any run. Counts only.
import { RULE_GROUPS } from "../../src/lib/checks/rules.ts";
import type { CampaignFacts, ReportRow } from "../../src/lib/sampled-audit/estimate.ts";
import { judgeTrade, type TradeMeasure, tradeReport } from "./trade-sample.ts";

/** Written 2026-12-07, before any run (evals/CFO.md, section 3): the figures of M-CVCD. */
export const CFO_THRESHOLDS = {
  noGapMissRate: 0.05,
  fireSafetyNoGapMissed: 0,
  findingFalseAlarmRate: 0.2,
  minReviewed: 30,
} as const;

export const CFO: TradeMeasure = {
  title: "M-CFO (R56)",
  doc: "evals/CFO.md",
  trades: ["electrical_power"],
  // The general rules (R3), the generic kinds of R20 a trade reuses, and the rules of R50 to R53.
  subjects: new Set([
    ...[
      ...RULE_GROUPS.general,
      "ratio_min",
      "ratio_max",
      "sum_balance",
      "classification_match",
      ...RULE_GROUPS.electrical_power,
    ].map((r) => `rule/${r}`),
    "feature/datasheet_comparison",
  ]),
  /**
   * At zero misses: the breaking capacity rules (a device that cannot break the fault current is a
   * fire risk); `emergency_illuminance`, the stated emergency lighting illuminance (R54, fire
   * safety, maintainer 2026-12-07); `threshold`, which still carries an emergency illuminance whose
   * text names none of the terms the database looks for; the datasheet comparison, which mixes
   * emergency luminaires with other equipment.
   */
  zeroMiss: new Set([
    "rule/breaking_capacity_vs_short_circuit",
    "rule/breaking_capacity_vs_impedance",
    "rule/emergency_illuminance",
    "rule/threshold",
    "feature/datasheet_comparison",
  ]),
  thresholds: CFO_THRESHOLDS,
};

export const judgeCfo = (rows: ReportRow[]) => judgeTrade(CFO, rows);

export const cfoReport = (facts: CampaignFacts, rows: ReportRow[]) => tradeReport(CFO, facts, rows);
