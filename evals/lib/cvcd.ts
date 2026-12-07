// Measurement M-CVCD (R30, evals/CVCD.md): the CVCD sample of a sampled audit campaign (R5b) and
// its thresholds, written on 2026-12-05 before any run. Counts only, as the audit report.
import { RULE_GROUPS } from "../../src/lib/checks/rules.ts";
import type { CampaignFacts, ReportRow } from "../../src/lib/sampled-audit/estimate.ts";
import {
  inMeasure,
  type Judgement,
  judgeTrade,
  type TradeMeasure,
  tradeReport,
} from "./trade-sample.ts";

export type { Judgement };

/**
 * The CVCD subjects: the general, HVAC and smoke control rules and the datasheet comparison of
 * R22 and R28. Since R56 the sample is also cut by the trade of the result's work package, in the
 * database (sampled_audit_report_by_trade): `threshold` and the datasheet comparison serve the
 * electrical power trade too.
 */
export const CVCD_SUBJECTS: ReadonlySet<string> = new Set([
  ...[...RULE_GROUPS.general, ...RULE_GROUPS.hvac, ...RULE_GROUPS.smoke_control].map(
    (r) => `rule/${r}`,
  ),
  "feature/datasheet_comparison",
]);

/** Written 2026-12-05, before any run (evals/CVCD.md, section 3). */
export const CVCD_THRESHOLDS = {
  noGapMissRate: 0.05,
  fireSafetyNoGapMissed: 0,
  findingFalseAlarmRate: 0.2,
  minReviewed: 30,
} as const;

export const CVCD: TradeMeasure = {
  title: "M-CVCD (R30)",
  doc: "evals/CVCD.md",
  trades: ["hvac", "smoke_control"],
  subjects: CVCD_SUBJECTS,
  /**
   * The smoke control rules, and the datasheet comparison, whose one subject mixes HVAC and smoke
   * damper datasheets (amended 2026-12-05, before any run).
   */
  zeroMiss: new Set([
    ...RULE_GROUPS.smoke_control.map((r) => `rule/${r}`),
    "feature/datasheet_comparison",
  ]),
  thresholds: CVCD_THRESHOLDS,
};

export const isCvcd = (row: Pick<ReportRow, "subject_kind" | "subject_key">) =>
  inMeasure(CVCD, row);

/** Each stratum of each CVCD subject against its threshold. */
export const judgeCvcd = (rows: ReportRow[]) => judgeTrade(CVCD, rows);

/** The CVCD part of a campaign's report, with each stratum judged: counts and identifiers only. */
export const cvcdReport = (facts: CampaignFacts, rows: ReportRow[]) =>
  tradeReport(CVCD, facts, rows);
