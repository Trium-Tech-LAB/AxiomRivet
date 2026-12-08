// Measurement M-piping (R78, evals/PIPING.md): the piping sample of a sampled audit campaign
// (R5b) and its thresholds, written on 2026-12-08 before any run. Counts only.
import { RULE_GROUPS } from "../../src/lib/checks/rules.ts";
import type { CampaignFacts, ReportRow } from "../../src/lib/sampled-audit/estimate.ts";
import { judgeTrade, type TradeMeasure, tradeReport } from "./trade-sample.ts";

/** Written 2026-12-08, before any run (evals/PIPING.md, section 3): the figures of M-sprinkler. */
export const PIPING_THRESHOLDS = {
  noGapMissRate: 0.05,
  fireSafetyNoGapMissed: 0,
  findingFalseAlarmRate: 0.2,
  minReviewed: 30,
} as const;

export const PIPING: TradeMeasure = {
  title: "M-piping (R78)",
  doc: "evals/PIPING.md",
  trades: ["piping"],
  // The general rules (R3, with the water velocity of R72), the generic kinds of R20 a trade
  // reuses, the friction factor of R25a that R73 reuses, the six rules of R72 to R77 and the
  // datasheet comparison (R78: circulating pumps and expansion vessels). Piping is not fire
  // safety: no fire safety alias is measured here.
  subjects: new Set([
    ...[
      ...RULE_GROUPS.general,
      "ratio_min",
      "ratio_max",
      "sum_balance",
      "classification_match",
      "friction_loss_consistency",
      ...RULE_GROUPS.piping,
    ].map((r) => `rule/${r}`),
    "feature/datasheet_comparison",
  ]),
  /**
   * At zero misses: the six piping rules, which stand for what the tool checks first on a water
   * network (the power a flow carries, the pump against the network, the vessel, the simultaneity,
   * the gravity flow, the insulation loss), and the datasheet comparison, which holds pumps and
   * vessels. Piping is not fire safety, so the fire safety aliases are not in the sample and
   * `threshold` is judged at a rate, as in M-CVCD's HVAC half.
   */
  zeroMiss: new Set([
    ...RULE_GROUPS.piping.map((r) => `rule/${r}`),
    "feature/datasheet_comparison",
  ]),
  thresholds: PIPING_THRESHOLDS,
};

export const judgePiping = (rows: ReportRow[]) => judgeTrade(PIPING, rows);

export const pipingReport = (facts: CampaignFacts, rows: ReportRow[]) =>
  tradeReport(PIPING, facts, rows);
