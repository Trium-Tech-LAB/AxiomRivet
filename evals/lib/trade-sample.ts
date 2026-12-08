// The sample of one trade's measurement (M-CVCD of R30, M-CFO of R56, M-CFA of R63, M-sprinkler of R70, M-piping of R78): the lines of a sampled
// audit campaign (R5b) for the results of the trade's work packages, judged against thresholds
// written in evals/ before any run. Counts only, as the audit report.
import {
  type CampaignFacts,
  estimateBySubject,
  type ReportRow,
  reportMarkdown,
} from "../../src/lib/sampled-audit/estimate.ts";

export type Trade =
  | "hvac"
  | "smoke_control"
  | "electrical_power"
  | "low_current"
  | "sprinkler"
  | "piping";

export type TradeThresholds = {
  /** Highest miss rate on `no_gap` (missed / reviewed). */
  noGapMissRate: number;
  /** Subjects judged at zero misses: highest number of missed `no_gap` items. */
  fireSafetyNoGapMissed: number;
  /** Highest false-alarm rate on `finding` (wrong / reviewed). */
  findingFalseAlarmRate: number;
  /** Fewest reviewed items of a stratum to judge a rate (evals/AUDIT.md, Wilson at 30). */
  minReviewed: number;
};

export type TradeMeasure = {
  /** "M-CVCD (R30)", "M-CFO (R56)". */
  title: string;
  /** The evals/ file that holds the thresholds. */
  doc: string;
  /** The trades whose work packages' results form the sample (cut in the database). */
  trades: Trade[];
  /** `kind/key` of the subjects measured. */
  subjects: ReadonlySet<string>;
  /** `kind/key` of the subjects judged at zero misses on `no_gap`. */
  zeroMiss: ReadonlySet<string>;
  thresholds: TradeThresholds;
};

export type Judgement = {
  subject: string;
  stratum: ReportRow["stratum"];
  verdict: "met" | "not met" | "too few" | "incomplete" | "not drawn" | "no threshold";
};

export const inMeasure = (m: TradeMeasure, row: Pick<ReportRow, "subject_kind" | "subject_key">) =>
  m.subjects.has(`${row.subject_kind}/${row.subject_key}`);

/**
 * Each stratum of each measured subject against its threshold. A stratum is judged only once every
 * drawn item is reviewed, and a rate only from `minReviewed` items: below it the verdict is
 * "too few", except a miss under a zero-miss threshold, which is "not met" at any count.
 */
export function judgeTrade(m: TradeMeasure, rows: ReportRow[]): Judgement[] {
  return estimateBySubject(rows.filter((r) => inMeasure(m, r))).flatMap((s) =>
    s.strata.map((e) => {
      const subject = `${s.kind} ${s.key} v${s.version}`;
      const verdict = (met: boolean, zeroMiss: boolean): Judgement["verdict"] => {
        if (!e.complete) return "incomplete";
        if (e.reviewed === 0) return "not drawn";
        if (zeroMiss && !met) return "not met";
        if (e.reviewed < m.thresholds.minReviewed) return "too few";
        return met ? "met" : "not met";
      };
      if (e.stratum === "no_gap") {
        const zeroMiss = m.zeroMiss.has(`${s.kind}/${s.key}`);
        const met = zeroMiss
          ? e.missed <= m.thresholds.fireSafetyNoGapMissed
          : (e.rate ?? 0) <= m.thresholds.noGapMissRate;
        return { subject, stratum: e.stratum, verdict: verdict(met, zeroMiss) };
      }
      if (e.stratum === "finding")
        return {
          subject,
          stratum: e.stratum,
          verdict: verdict((e.rate ?? 0) <= m.thresholds.findingFalseAlarmRate, false),
        };
      return { subject, stratum: e.stratum, verdict: "no threshold" as const };
    }),
  );
}

/** The trade's part of a campaign's report, each stratum judged: counts and identifiers only. */
export function tradeReport(m: TradeMeasure, facts: CampaignFacts, rows: ReportRow[]): string {
  const judged = judgeTrade(m, rows);
  return [
    `${m.title}: the results of the ${m.trades.join(" and ")} work packages, thresholds of ${m.doc}.`,
    "",
    reportMarkdown(
      facts,
      rows.filter((r) => inMeasure(m, r)),
    ).trimEnd(),
    "",
    "| Subject | Stratum | Threshold |",
    "|---|---|---|",
    ...judged.map((j) => `| ${j.subject} | ${j.stratum} | ${j.verdict} |`),
    ...(judged.length === 0 ? ["| none | | |"] : []),
    "",
  ].join("\n");
}
