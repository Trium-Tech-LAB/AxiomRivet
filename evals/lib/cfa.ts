// Measurement M-CFA (R63, evals/CFA.md): the low-current sample of a sampled audit campaign (R5b)
// and its thresholds, written on 2026-12-07 before any run. Counts only.
import { RULE_GROUPS } from "../../src/lib/checks/rules.ts";
import type { CampaignFacts, ReportRow } from "../../src/lib/sampled-audit/estimate.ts";
import { judgeTrade, type TradeMeasure, tradeReport } from "./trade-sample.ts";

/** Written 2026-12-07, before any run (evals/CFA.md, section 3): the figures of M-CVCD. */
export const CFA_THRESHOLDS = {
  noGapMissRate: 0.05,
  fireSafetyNoGapMissed: 0,
  findingFalseAlarmRate: 0.2,
  minReviewed: 30,
} as const;

export const CFA: TradeMeasure = {
  title: "M-CFA (R63)",
  doc: "evals/CFA.md",
  trades: ["low_current"],
  // The general rules (R3), the generic kinds of R20 a trade reuses, the rules of R58 to R60, and
  // the datasheet comparison (R62: fire alarm panels and PoE switches).
  subjects: new Set([
    ...[
      ...RULE_GROUPS.general,
      "ratio_min",
      "ratio_max",
      "sum_balance",
      "classification_match",
      ...RULE_GROUPS.low_current,
      // A general rule runs under its fire safety alias in such a package (review of 1.5).
      ...RULE_GROUPS.fire_safety,
    ].map((r) => `rule/${r}`),
    "feature/datasheet_comparison",
  ]),
  /**
   * At zero misses: the three low-current rules, fire safety subjects (a panel or a loop that
   * cannot hold its devices or its autonomy fails when the fire comes); `threshold`, which
   * carries the length of a detection loop or of a link; the datasheet comparison (its fire
   * safety reading is drawn under the same subject), which hold fire alarm panels.
   */
  zeroMiss: new Set([
    ...RULE_GROUPS.low_current.map((r) => `rule/${r}`),
    "rule/threshold",
    "rule/fire_safety_threshold",
    "feature/datasheet_comparison",
  ]),
  thresholds: CFA_THRESHOLDS,
};

export const judgeCfa = (rows: ReportRow[]) => judgeTrade(CFA, rows);

export const cfaReport = (facts: CampaignFacts, rows: ReportRow[]) => tradeReport(CFA, facts, rows);
