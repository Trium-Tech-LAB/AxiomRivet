import { wilson } from "../../../evals/lib/wilson";

/** One row of public.sampled_audit_report: counts for a subject and a stratum. */
export type ReportRow = {
  subject_kind: "rule" | "feature";
  subject_key: string;
  subject_version: number;
  stratum: "finding" | "no_gap" | "not_found" | "other";
  population: number;
  drawn: number;
  reviewed: number;
  agreed: number;
  wrong: number;
  missed: number;
  /** Items whose verdict was recorded more than once. */
  revised: number;
};

export type Counts = Pick<
  ReportRow,
  "population" | "drawn" | "reviewed" | "agreed" | "wrong" | "missed" | "revised"
>;

/**
 * What a stratum's rate measures (evals/AUDIT.md): on `finding`, false alarms (wrong / reviewed);
 * on every other stratum, misses (missed / reviewed). A `missed` verdict on a finding (another gap
 * on the same object) is counted but enters no rate.
 */
export type Measure = "miss" | "false_alarm";
export const measureOf = (stratum: ReportRow["stratum"]): Measure =>
  stratum === "finding" ? "false_alarm" : "miss";

/**
 * A stratum's counts with its rate and 95 % Wilson interval. The rate exists only once every
 * drawn item is reviewed (`complete`): a partial review is reported as incomplete, never as a rate.
 */
export type Estimate = Counts & {
  measure: Measure;
  complete: boolean;
  rate: number | null;
  interval: [number, number] | null;
};

const COUNT_KEYS = [
  "population",
  "drawn",
  "reviewed",
  "agreed",
  "wrong",
  "missed",
  "revised",
] as const;

const countsOf = (r: Counts) =>
  Object.fromEntries(COUNT_KEYS.map((k) => [k, Number(r[k] ?? 0)])) as Counts;

function estimate(stratum: ReportRow["stratum"], counts: Counts): Estimate {
  const measure = measureOf(stratum);
  const complete = counts.reviewed === counts.drawn;
  const hits = measure === "miss" ? counts.missed : counts.wrong;
  const rated = complete && counts.reviewed > 0;
  return {
    ...counts,
    measure,
    complete,
    rate: rated ? hits / counts.reviewed : null,
    interval: rated ? wilson(hits, counts.reviewed) : null,
  };
}

export type SubjectEstimate = {
  kind: ReportRow["subject_kind"];
  key: string;
  version: number;
  /** The strata summed: counts only. Strata are sampled at different rates, so no rate. */
  total: Counts;
  strata: (Estimate & { stratum: ReportRow["stratum"] })[];
};

/** Per subject: each stratum with its own rate, and the counts summed over the strata. */
export function estimateBySubject(rows: ReportRow[]): SubjectEstimate[] {
  const bySubject = new Map<string, ReportRow[]>();
  for (const row of rows) {
    const id = `${row.subject_kind}/${row.subject_key}/${row.subject_version}`;
    bySubject.set(id, [...(bySubject.get(id) ?? []), row]);
  }
  return [...bySubject.values()].map((group) => {
    const first = group[0] as ReportRow;
    return {
      kind: first.subject_kind,
      key: first.subject_key,
      version: first.subject_version,
      total: Object.fromEntries(
        COUNT_KEYS.map((k) => [k, group.reduce((sum, r) => sum + Number(r[k] ?? 0), 0)]),
      ) as Counts,
      strata: group.map((r) => ({ stratum: r.stratum, ...estimate(r.stratum, countsOf(r)) })),
    };
  });
}

const percent = (x: number) => `${(x * 100).toFixed(1)} %`;
const MEASURE_LABEL: Record<Measure, string> = { miss: "miss", false_alarm: "false alarm" };
const rate = (e: Estimate) =>
  !e.complete
    ? `incomplete ${e.reviewed}/${e.drawn}`
    : e.rate === null || e.interval === null
      ? "n/a"
      : `${MEASURE_LABEL[e.measure]} ${percent(e.rate)} [${percent(e.interval[0])}, ${percent(e.interval[1])}]`;

export type CampaignFacts = {
  periodStart: string;
  periodEnd: string;
  seed: number;
  /** The operator gave the seed: the campaign is not valid for a MEASUREMENT document. */
  seedGiven: boolean;
  /** Other campaigns of the project whose period overlaps this one's, and how many came first. */
  overlapping: number;
  overlappingEarlier: number;
};

/**
 * The audit report for a release's MEASUREMENT document, in English like the repository: the
 * period, the seed and counts per subject and stratum. Its only free text is catalog keys
 * (subject and stratum identifiers): no result, passage, name or file name can enter it.
 */
export function reportMarkdown(audit: CampaignFacts, rows: ReportRow[]): string {
  const subjects = estimateBySubject(rows);
  const revised = subjects.reduce((sum, s) => sum + s.total.revised, 0);
  const lines = [
    `Sampled audit, ${audit.periodStart} to ${audit.periodEnd}, seed ${audit.seed}.`,
    ...(audit.seedGiven ? ["", "Seed given: not valid for MEASUREMENT."] : []),
    "",
    `Overlapping campaigns: ${audit.overlapping} (${audit.overlappingEarlier} earlier). Where periods overlap, only the first campaign counts.`,
    "",
    `Verdicts revised: ${revised}.`,
    "",
    "| Subject | Stratum | Results | Drawn | Reviewed | Agreed | Wrong | Missed | Rate [95 % Wilson] |",
    "|---|---|---:|---:|---:|---:|---:|---:|---|",
  ];
  for (const s of subjects) {
    const subject = `${s.kind} ${s.key} v${s.version}`;
    for (const e of s.strata)
      lines.push(
        `| ${subject} | ${e.stratum} | ${e.population} | ${e.drawn} | ${e.reviewed} | ${e.agreed} | ${e.wrong} | ${e.missed} | ${rate(e)} |`,
      );
    const t = s.total;
    lines.push(
      `| ${subject} | all | ${t.population} | ${t.drawn} | ${t.reviewed} | ${t.agreed} | ${t.wrong} | ${t.missed} | |`,
    );
  }
  if (rows.length === 0) lines.push("| none | | 0 | 0 | 0 | 0 | 0 | 0 | |");
  return `${lines.join("\n")}\n`;
}
