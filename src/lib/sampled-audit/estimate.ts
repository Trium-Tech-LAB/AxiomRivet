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
};

export type Counts = Pick<
  ReportRow,
  "population" | "drawn" | "reviewed" | "agreed" | "wrong" | "missed"
>;

/** Counts with the miss rate (missed / reviewed) and its 95 % Wilson interval; null when none reviewed. */
export type Estimate = Counts & { missRate: number | null; interval: [number, number] | null };

const COUNT_KEYS = ["population", "drawn", "reviewed", "agreed", "wrong", "missed"] as const;

function estimate(counts: Counts): Estimate {
  const reviewed = counts.reviewed;
  return {
    ...counts,
    missRate: reviewed === 0 ? null : counts.missed / reviewed,
    interval: reviewed === 0 ? null : wilson(counts.missed, reviewed),
  };
}

export type SubjectEstimate = Estimate & {
  kind: ReportRow["subject_kind"];
  key: string;
  version: number;
  strata: (Estimate & { stratum: ReportRow["stratum"] })[];
};

/**
 * Per subject: the strata summed (an unweighted rate over what was reviewed, as evals/AUDIT.md
 * states), and each stratum on its own, whose rate is the unbiased one for that stratum.
 */
export function estimateBySubject(rows: ReportRow[]): SubjectEstimate[] {
  const bySubject = new Map<string, ReportRow[]>();
  for (const row of rows) {
    const id = `${row.subject_kind}/${row.subject_key}/${row.subject_version}`;
    bySubject.set(id, [...(bySubject.get(id) ?? []), row]);
  }
  return [...bySubject.values()].map((group) => {
    const first = group[0] as ReportRow;
    const total = Object.fromEntries(
      COUNT_KEYS.map((k) => [k, group.reduce((sum, r) => sum + Number(r[k]), 0)]),
    ) as Counts;
    return {
      kind: first.subject_kind,
      key: first.subject_key,
      version: first.subject_version,
      ...estimate(total),
      strata: group.map((r) => ({
        stratum: r.stratum,
        ...estimate(Object.fromEntries(COUNT_KEYS.map((k) => [k, Number(r[k])])) as Counts),
      })),
    };
  });
}

const percent = (x: number) => `${(x * 100).toFixed(1)} %`;
const rate = (e: Estimate) =>
  e.missRate === null || e.interval === null
    ? "n/a"
    : `${percent(e.missRate)} [${percent(e.interval[0])}, ${percent(e.interval[1])}]`;

/**
 * The audit report for a release's MEASUREMENT document, in English like the repository: the
 * period, the seed and counts per subject and stratum. Its only free text is catalog keys
 * (subject and stratum identifiers): no result, passage, name or file name can enter it.
 */
export function reportMarkdown(
  audit: { periodStart: string; periodEnd: string; seed: number },
  rows: ReportRow[],
): string {
  const lines = [
    `Sampled audit, ${audit.periodStart} to ${audit.periodEnd}, seed ${audit.seed}.`,
    "",
    "| Subject | Stratum | Results | Drawn | Reviewed | Agreed | Wrong | Missed | Miss rate [95 % Wilson] |",
    "|---|---|---:|---:|---:|---:|---:|---:|---|",
  ];
  for (const s of estimateBySubject(rows)) {
    const subject = `${s.kind} ${s.key} v${s.version}`;
    for (const e of [...s.strata, { ...s, stratum: "all" }])
      lines.push(
        `| ${subject} | ${e.stratum} | ${e.population} | ${e.drawn} | ${e.reviewed} | ${e.agreed} | ${e.wrong} | ${e.missed} | ${rate(e)} |`,
      );
  }
  if (rows.length === 0) lines.push("| none | | 0 | 0 | 0 | 0 | 0 | 0 | n/a |");
  return `${lines.join("\n")}\n`;
}
