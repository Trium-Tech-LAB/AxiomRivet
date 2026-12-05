// Measurement M-CVCD (R30, evals/CVCD.md): the CVCD sample of a sampled audit campaign (R5b) and
// its thresholds, written on 2026-12-05 before any run. Counts only, as the audit report.
import { RULE_GROUPS, RULES } from "../../src/lib/checks/rules.ts";
import {
  type CampaignFacts,
  estimateBySubject,
  type ReportRow,
  reportMarkdown,
} from "../../src/lib/sampled-audit/estimate.ts";

/**
 * The CVCD subjects: every rule a check runs (all of them are HVAC or smoke control rules in 0.9)
 * and the datasheet comparison of R22 and R28. shortcut: cut by subject, not by work package
 * trade; when R49 onwards adds rules or reuses `threshold` for another trade, cut the population
 * by the trade of the result's work package in the database.
 */
export const CVCD_SUBJECTS: ReadonlySet<string> = new Set([
  ...RULES.map((r) => `rule/${r}`),
  "feature/datasheet_comparison",
]);
const FIRE_SAFETY: ReadonlySet<string> = new Set(RULE_GROUPS.smoke_control);

export const isCvcd = (row: Pick<ReportRow, "subject_kind" | "subject_key">) =>
  CVCD_SUBJECTS.has(`${row.subject_kind}/${row.subject_key}`);

/**
 * Written 2026-12-05, before any run (evals/CVCD.md, section 3). A stratum is judged only once
 * every drawn item is reviewed. Fire safety (smoke control rules): no miss is accepted.
 */
export const CVCD_THRESHOLDS = {
  /** Highest miss rate on `no_gap` (missed / reviewed). */
  noGapMissRate: 0.05,
  /** Smoke control rules: highest number of missed `no_gap` items. */
  fireSafetyNoGapMissed: 0,
  /** Highest false-alarm rate on `finding` (wrong / reviewed). */
  findingFalseAlarmRate: 0.2,
} as const;

export type Judgement = {
  subject: string;
  stratum: ReportRow["stratum"];
  verdict: "met" | "not met" | "incomplete" | "not drawn" | "no threshold";
};

/** Each stratum of each CVCD subject against its threshold. */
export function judgeCvcd(rows: ReportRow[]): Judgement[] {
  return estimateBySubject(rows.filter(isCvcd)).flatMap((s) =>
    s.strata.map((e) => {
      const subject = `${s.kind} ${s.key} v${s.version}`;
      const judged = (met: boolean): Judgement => ({
        subject,
        stratum: e.stratum,
        verdict: !e.complete
          ? "incomplete"
          : e.reviewed === 0
            ? "not drawn"
            : met
              ? "met"
              : "not met",
      });
      if (e.stratum === "no_gap")
        return judged(
          FIRE_SAFETY.has(s.key)
            ? e.missed <= CVCD_THRESHOLDS.fireSafetyNoGapMissed
            : (e.rate ?? 0) <= CVCD_THRESHOLDS.noGapMissRate,
        );
      if (e.stratum === "finding")
        return judged((e.rate ?? 0) <= CVCD_THRESHOLDS.findingFalseAlarmRate);
      return { subject, stratum: e.stratum, verdict: "no threshold" as const };
    }),
  );
}

/** The CVCD part of a campaign's report, with each stratum judged: counts and identifiers only. */
export function cvcdReport(facts: CampaignFacts, rows: ReportRow[]): string {
  const judged = judgeCvcd(rows);
  return [
    "M-CVCD (R30): the CVCD subjects of the campaign, thresholds of evals/CVCD.md.",
    "",
    reportMarkdown(facts, rows.filter(isCvcd)).trimEnd(),
    "",
    "| Subject | Stratum | Threshold |",
    "|---|---|---|",
    ...judged.map((j) => `| ${j.subject} | ${j.stratum} | ${j.verdict} |`),
    ...(judged.length === 0 ? ["| none | | |"] : []),
    "",
  ].join("\n");
}
