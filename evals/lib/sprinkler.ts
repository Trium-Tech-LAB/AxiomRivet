// Measurement M-sprinkler (R70, evals/SPRINKLER.md): the sprinkler sample of a sampled audit
// campaign (R5b) and its thresholds, written on 2026-12-07 before any run. Counts only.
import { RULE_GROUPS } from "../../src/lib/checks/rules.ts";
import type { CampaignFacts, ReportRow } from "../../src/lib/sampled-audit/estimate.ts";
import { judgeTrade, type TradeMeasure, tradeReport } from "./trade-sample.ts";

/** Written 2026-12-07, before any run (evals/SPRINKLER.md, section 3): the figures of M-CVCD. */
export const SPRINKLER_THRESHOLDS = {
  noGapMissRate: 0.05,
  fireSafetyNoGapMissed: 0,
  findingFalseAlarmRate: 0.2,
  minReviewed: 30,
} as const;

export const SPRINKLER: TradeMeasure = {
  title: "M-sprinkler (R70)",
  doc: "evals/SPRINKLER.md",
  trades: ["sprinkler"],
  // The general rules (R3), the generic kinds of R20 a trade reuses (the hazard class is compared
  // by `classification_match`), the rules of R65 to R67, the datasheet comparison (R69: heads,
  // fire pumps and valve sets) and the reconciliation of R68.
  subjects: new Set([
    ...[
      ...RULE_GROUPS.general,
      "ratio_min",
      "ratio_max",
      "sum_balance",
      "classification_match",
      ...RULE_GROUPS.sprinkler,
      // A general rule runs under its fire safety alias in such a package (review of 1.5).
      ...RULE_GROUPS.fire_safety,
    ].map((r) => `rule/${r}`),
    "feature/datasheet_comparison",
    "feature/sprinkler_reconciliation",
  ]),
  /**
   * At zero misses: the six sprinkler rules, fire safety subjects (a design flow, a path pressure,
   * a supply or a tank that cannot cover the demand fails when the fire comes); `threshold`, which
   * carries a length, a pressure or a flow of a sprinkler requirement; the datasheet comparison
   * (its fire safety reading is drawn under the same subject), which holds heads, fire pumps and
   * valve sets; and the reconciliation of R68, named here so that no figure of it is judged at a
   * rate (the sampled audit draws check results and datasheet rows only: see evals/SPRINKLER.md,
   * section 1).
   */
  zeroMiss: new Set([
    ...RULE_GROUPS.sprinkler.map((r) => `rule/${r}`),
    "rule/threshold",
    "rule/fire_safety_threshold",
    "feature/datasheet_comparison",
    "feature/sprinkler_reconciliation",
  ]),
  thresholds: SPRINKLER_THRESHOLDS,
};

export const judgeSprinkler = (rows: ReportRow[]) => judgeTrade(SPRINKLER, rows);

export const sprinklerReport = (facts: CampaignFacts, rows: ReportRow[]) =>
  tradeReport(SPRINKLER, facts, rows);
