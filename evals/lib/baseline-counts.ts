// `pnpm measure <project id> --baseline-review` (R85, M-baseline): what the contract baseline
// reviews of a real project found and what people made of it, as counts only. No model call,
// never a file name, a passage, a tag or an article number: kinds, counts, shares and durations.
import type { Db } from "../../tests/db/helpers.ts";
import { MeasureInputError } from "./owner-session.ts";
import { all } from "./run.ts";

export type RunFacts = {
  id: string;
  seq: number;
  previous_id: string | null;
  started_at: string;
};
export type StepFacts = {
  review_id: string;
  state: string;
  pass: string | null;
  calls: number;
  input_tokens: number;
  output_tokens: number;
};
export type ReadingFacts = {
  review_id: string;
  pages: number | null;
  pages_without_text: number[];
  unreadable: string | null;
};
export type FindingFacts = {
  review_id: string;
  kind: string;
  finding_key: string;
  created_at: string;
};
export type TriageFacts = { finding_key: string; status: string; decided_at: string; seq: number };

export type BaselineFacts = {
  runs: RunFacts[];
  documents: { review_id: string }[];
  steps: StepFacts[];
  readings: ReadingFacts[];
  findings: FindingFacts[];
  triage: TriageFacts[];
};

export type RunCounts = {
  rerun: boolean;
  state: "open" | "finished" | "cancelled";
  documents: number;
  read: number;
  unreadable: number;
  pages: number;
  pagesWithoutText: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  findingsByKind: Record<string, number>;
};

export type BaselineCounts = {
  runs: RunCounts[];
  /** Over every finding key of the project: its latest triage. */
  triage: Record<
    string,
    { findings: number; triaged: number; dismissed: number; question: number; decided: number }
  >;
  /** Median hours from a finding's first appearance to its first triage, over triaged keys. */
  medianHoursToTriage: number | null;
};

const median = (values: number[]) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
};

export function countBaseline(facts: BaselineFacts): BaselineCounts {
  const runs = [...facts.runs]
    .sort((a, b) => a.seq - b.seq)
    .map((r): RunCounts => {
      const steps = facts.steps.filter((s) => s.review_id === r.id);
      const readings = facts.readings.filter((x) => x.review_id === r.id);
      const findingsByKind: Record<string, number> = {};
      for (const f of facts.findings.filter((x) => x.review_id === r.id))
        findingsByKind[f.kind] = (findingsByKind[f.kind] ?? 0) + 1;
      return {
        rerun: r.previous_id !== null,
        state: steps.some((s) => s.state === "cancelled")
          ? "cancelled"
          : steps.some((s) => s.state === "finished")
            ? "finished"
            : "open",
        documents: facts.documents.filter((d) => d.review_id === r.id).length,
        read: readings.filter((x) => !x.unreadable).length,
        unreadable: readings.filter((x) => x.unreadable).length,
        pages: readings.reduce((n, x) => n + (x.pages ?? 0), 0),
        pagesWithoutText: readings.reduce((n, x) => n + x.pages_without_text.length, 0),
        calls: steps.reduce((n, s) => n + s.calls, 0),
        inputTokens: steps.reduce((n, s) => n + Number(s.input_tokens), 0),
        outputTokens: steps.reduce((n, s) => n + Number(s.output_tokens), 0),
        findingsByKind,
      };
    });
  // One key is one finding across runs: its kind, its first appearance, its latest triage.
  const firstSeen = new Map<string, FindingFacts>();
  for (const f of facts.findings) {
    const seen = firstSeen.get(f.finding_key);
    if (!seen || f.created_at < seen.created_at) firstSeen.set(f.finding_key, f);
  }
  const latest = new Map<string, TriageFacts>();
  const first = new Map<string, TriageFacts>();
  for (const t of facts.triage) {
    if ((latest.get(t.finding_key)?.seq ?? -1) < t.seq) latest.set(t.finding_key, t);
    if ((first.get(t.finding_key)?.seq ?? Number.POSITIVE_INFINITY) > t.seq)
      first.set(t.finding_key, t);
  }
  const triage: BaselineCounts["triage"] = {};
  const hours: number[] = [];
  for (const [key, f] of firstSeen) {
    const row = triage[f.kind] ?? {
      findings: 0,
      triaged: 0,
      dismissed: 0,
      question: 0,
      decided: 0,
    };
    triage[f.kind] = row;
    row.findings++;
    const now = latest.get(key);
    if (now && now.status !== "to_triage") {
      row.triaged++;
      if (now.status === "dismissed") row.dismissed++;
      if (now.status === "question") row.question++;
      if (now.status === "decided") row.decided++;
    }
    const t = first.get(key);
    if (t) hours.push((Date.parse(t.decided_at) - Date.parse(f.created_at)) / 3_600_000);
  }
  return { runs, triage, medianHoursToTriage: median(hours) };
}

const share = (part: number, whole: number) => (whole === 0 ? "-" : (part / whole).toFixed(2));

export function formatBaseline(counts: BaselineCounts): string[] {
  const lines = counts.runs.map((r, i) => {
    const kinds = Object.entries(r.findingsByKind).sort(([a], [b]) => a.localeCompare(b));
    return `run ${i + 1}${r.rerun ? " (rerun)" : ""}: ${r.state}, documents ${r.documents}, read ${r.read}, unreadable ${r.unreadable}, pages ${r.pages}, pages_without_text ${r.pagesWithoutText}, calls ${r.calls}, input_tokens ${r.inputTokens}, output_tokens ${r.outputTokens}${kinds.map(([k, n]) => `, ${k} ${n}`).join("")}`;
  });
  for (const [kind, t] of Object.entries(counts.triage).sort(([a], [b]) => a.localeCompare(b)))
    lines.push(
      `triage ${kind}: findings ${t.findings}, triaged ${t.triaged}, dismissed ${t.dismissed} (share ${share(t.dismissed, t.triaged)}), question ${t.question}, decided ${t.decided}`,
    );
  lines.push(
    `median_hours_to_triage: ${counts.medianHoursToTriage === null ? "-" : counts.medianHoursToTriage.toFixed(1)}`,
  );
  if (counts.runs.length === 0) lines.unshift("baseline_review: no run yet");
  return lines;
}

/** One read under the owner's row-level security (a run is read by full-access members only). */
export async function baselineCounts(db: Db, projectId: string): Promise<BaselineCounts> {
  const project = await db.from("project").select("id").eq("id", projectId).maybeSingle();
  if (project.error) throw new Error("project lookup failed", { cause: project.error.code });
  if (!project.data) throw new MeasureInputError("project not found");
  // Ordered on a unique key, so that no row is skipped or read twice across pages.
  const page = <T>(table: string, columns: string, order: string[]) =>
    all<T>((from, to) => {
      let q = db
        .from(table as "baseline_review")
        .select(columns)
        .eq("project_id", projectId);
      for (const column of order) q = q.order(column);
      return q.range(from, to) as unknown as PromiseLike<{
        data: T[] | null;
        error: { message: string } | null;
      }>;
    });
  const [runs, documents, steps, readings, findings, triage] = await Promise.all([
    page<RunFacts>("baseline_review", "id, seq, previous_id, started_at", ["seq"]),
    page<{ review_id: string }>("baseline_review_document", "review_id", [
      "review_id",
      "document_id",
    ]),
    page<StepFacts>(
      "baseline_review_step",
      "review_id, state, pass, calls, input_tokens, output_tokens",
      ["seq"],
    ),
    page<ReadingFacts>(
      "baseline_review_reading",
      "review_id, pages, pages_without_text, unreadable",
      ["review_id", "document_id"],
    ),
    page<FindingFacts>("baseline_finding", "review_id, kind, finding_key, created_at", ["seq"]),
    page<TriageFacts>("baseline_finding_triage", "finding_key, status, decided_at, seq", ["seq"]),
  ]);
  return countBaseline({ runs, documents, steps, readings, findings, triage });
}
