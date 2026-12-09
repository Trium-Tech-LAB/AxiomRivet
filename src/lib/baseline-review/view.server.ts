// R79, R83, R84: what the review screen reads. Everything here is read with the caller's rights:
// the tables of a run are readable by full-access members only.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "../database.types";
import { all, allIn } from "../tags/tags.server";
import { validatedFeatures } from "../validation/features";
import { type Change, compareRuns, type Keyed, type TriageRow, triageOf } from "./compare";
import { pieceReferences } from "./references.server";
import {
  type DismissReason,
  type FindingKind,
  MODEL_PASSES,
  PASS_ORDER,
  type PieceKind,
  passApplies,
  passOf,
  type ReviewPass,
  type TriageStatus,
} from "./review";
import { callBudget, currentPass } from "./run.server";

type Client = SupabaseClient<Database>;
type StepState = Database["public"]["Enums"]["review_step_state"];

export type RunState = "open" | "finished" | "cancelled";

export type RunSummary = { id: string; effectiveOn: string; startedAt: string; state: RunState };

export type DocumentSheet = {
  documentId: string;
  fileName: string;
  pieceKind: PieceKind;
  indexLabel: string | null;
  read: {
    pages: number | null;
    pagesWithoutText: number[];
    fragments: number;
    rowsRead: number | null;
    rowsSkipped: number | null;
    unreadable: string | null;
  } | null;
  /**
   * Passes that apply to this kind of piece, and what each did with this piece: done, waiting,
   * stopped before its end (with why), not run because the piece was not read, not read by the
   * model because its work package was not chosen, or done with checks the engine could not run.
   */
  checks: {
    pass: ReviewPass;
    state: "done" | "waiting" | "stopped" | "unread" | "out_of_scope" | "partial";
    reason?: string;
    count?: number;
  }[];
  /** Passes chosen for the run that do not apply to this kind of piece. */
  notChecked: ReviewPass[];
  findings: number;
  triaged: number;
};

export type FindingSource = {
  ordinal: number;
  documentId: string;
  fileName: string;
  fragmentId: string | null;
  passage: string | null;
};

export type TriageView = {
  status: TriageStatus;
  reason: DismissReason | null;
  comment: string | null;
  requirementVersionId: string | null;
  decidedAt: string;
};

export type FindingView = {
  id: string;
  kind: FindingKind;
  pass: ReviewPass;
  objectKey: string;
  workPackage: string | null;
  fireSafety: boolean;
  /** "Not validated, indicative result": its pass's feature version is not validated (R5a). */
  indicative: boolean;
  detail: Json;
  sources: FindingSource[];
  change: Change;
  triage: TriageView | null;
  /** A changed finding: the triage its earlier form had. */
  earlier: TriageView | null;
  /** The checks of the studies a person created from this finding (audit lot 5), oldest first. */
  checks: string[];
};

export type StepView = {
  pass: ReviewPass | null;
  state: StepState;
  reason: string | null;
  counts: Json;
  calls: number;
  at: string;
};

export type RunView = {
  id: string;
  effectiveOn: string;
  startedAt: string;
  state: RunState;
  passes: ReviewPass[];
  currentPass: ReviewPass | null;
  callCap: number;
  calls: { used: number; cap: number; left: number };
  tokens: { input: number; output: number };
  workPackages: string[];
  previousId: string | null;
  pieceListId: string | null;
  documents: DocumentSheet[];
  findings: FindingView[];
  lifted: { kind: FindingKind; objectKey: string }[];
  /** The last step of each pass that ended (done or stopped), with its counts. */
  ended: StepView[];
  /** Stops of the model passes (cap, provider, error) not followed by more work on that pass. */
  stops: StepView[];
  /** The run waits at its cap for a person: more calls, or leaving what remains. */
  waiting: boolean;
};

export type PieceListView = {
  id: string;
  citation: { fragmentId: string; passage: string } | null;
  recordedAt: string;
  lines: {
    rank: number;
    title: string;
    pieceKind: PieceKind;
    indexLabel: string | null;
    /** The latest match a person recorded: a document, null for "not received", undefined if none. */
    match: string | null | undefined;
  }[];
};

/** The version of every baseline_<pass> validation subject (migration 20270120100100). */
const FEATURE_VERSION = 1;

const stateOf = (steps: { state: StepState }[]): RunState =>
  steps.some((s) => s.state === "cancelled")
    ? "cancelled"
    : steps.some((s) => s.state === "finished")
      ? "finished"
      : "open";

const triageView = (row: Database["public"]["Tables"]["baseline_finding_triage"]["Row"]) => ({
  status: row.status,
  reason: row.reason,
  comment: row.comment,
  requirementVersionId: row.requirement_version_id,
  decidedAt: row.decided_at,
});

export async function listRuns(user: Client, projectId: string): Promise<RunSummary[]> {
  const runs = await all((from, to) =>
    user
      .from("baseline_review")
      .select("id, effective_on, started_at, seq")
      .eq("project_id", projectId)
      .order("seq", { ascending: false })
      .range(from, to),
  );
  const steps = await allIn(
    runs.map((r) => r.id),
    (chunk, from, to) =>
      user
        .from("baseline_review_step")
        .select("review_id, state, seq")
        .in("review_id", chunk)
        .in("state", ["finished", "cancelled"])
        .order("seq")
        .range(from, to),
  );
  return runs.map((r) => ({
    id: r.id,
    effectiveOn: r.effective_on,
    startedAt: r.started_at,
    state: stateOf(steps.filter((s) => s.review_id === r.id)),
  }));
}

async function findingsOf(user: Client, reviewId: string) {
  const findings = await all((from, to) =>
    user
      .from("baseline_finding")
      .select("id, kind, pass, object_key, finding_key, work_package_id, fire_safety, detail, seq")
      .eq("review_id", reviewId)
      .order("seq")
      .range(from, to),
  );
  return findings;
}

export async function readRun(user: Client, reviewId: string): Promise<RunView | null> {
  const run = await user
    .from("baseline_review")
    .select(
      "id, project_id, effective_on, started_at, passes, call_cap, previous_id, piece_list_id",
    )
    .eq("id", reviewId)
    .maybeSingle();
  if (run.error) throw new Error(run.error.message);
  if (!run.data) return null;
  const r = run.data;
  const [documents, readings, steps, packages, findings, previous, validated] = await Promise.all([
    all((from, to) =>
      user
        .from("baseline_review_document")
        .select("document_id, piece_kind")
        .eq("review_id", reviewId)
        .order("document_id")
        .range(from, to),
    ),
    all((from, to) =>
      user
        .from("baseline_review_reading")
        .select(
          "document_id, pages, pages_without_text, fragments, rows_read, rows_skipped, unreadable",
        )
        .eq("review_id", reviewId)
        .order("document_id")
        .range(from, to),
    ),
    all((from, to) =>
      user
        .from("baseline_review_step")
        .select(
          "pass, state, reason, counts, calls, extra_calls, input_tokens, output_tokens, created_at, seq",
        )
        .eq("review_id", reviewId)
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      user
        .from("baseline_review_package")
        .select("work_package_id, work_package(code)")
        .eq("review_id", reviewId)
        .order("work_package_id")
        .range(from, to),
    ),
    findingsOf(user, reviewId),
    r.previous_id ? findingsOf(user, r.previous_id) : Promise.resolve(null),
    validatedFeatures(user),
  ]);
  const ids = documents.map((d) => d.document_id);
  const [docs, sources, codes, refs, links] = await Promise.all([
    allIn(ids, (chunk, from, to) =>
      user
        .from("document")
        .select("id, file_name, index_label")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(
      findings.map((f) => f.id),
      (chunk, from, to) =>
        user
          .from("baseline_finding_source")
          .select("finding_id, ordinal, document_id, fragment_id, passage")
          .in("finding_id", chunk)
          .order("finding_id")
          .order("ordinal")
          .range(from, to),
    ),
    all((from, to) =>
      user
        .from("work_package")
        .select("id, code")
        .eq("project_id", r.project_id)
        .order("id")
        .range(from, to),
    ),
    pieceReferences(user, ids),
    allIn(ids, (chunk, from, to) =>
      user
        .from("document_work_package")
        .select("document_id, work_package_id")
        .in("document_id", chunk)
        .order("id")
        .range(from, to),
    ),
  ]);
  const keys = [...new Set([...findings, ...(previous ?? [])].map((f) => f.finding_key))];
  const triage = await allIn(keys, (chunk, from, to) =>
    user
      .from("baseline_finding_triage")
      .select("*")
      .eq("project_id", r.project_id)
      .in("finding_key", chunk)
      .order("seq")
      .range(from, to),
  );
  const created = await allIn(keys, (chunk, from, to) =>
    user
      .from("baseline_finding_check")
      .select("finding_key, check_id")
      .eq("project_id", r.project_id)
      .in("finding_key", chunk)
      .order("seq")
      .range(from, to),
  );
  // A changed finding shows the triage of its earlier form: the rows of the same kind and object.
  // Matched here, never in a filter: an object key is text read from a piece.
  const objects = new Set(findings.map((f) => `${f.kind}|${f.object_key}`));
  const objectRows = (
    await all((from, to) =>
      user
        .from("baseline_finding")
        .select("finding_key, kind, object_key")
        .eq("project_id", r.project_id)
        .order("seq")
        .range(from, to),
    )
  ).filter((o) => objects.has(`${o.kind}|${o.object_key}`));
  const earlierKeys = [...new Set(objectRows.map((o) => o.finding_key))].filter(
    (k) => !keys.includes(k),
  );
  const earlierTriage = await allIn(earlierKeys, (chunk, from, to) =>
    user
      .from("baseline_finding_triage")
      .select("*")
      .eq("project_id", r.project_id)
      .in("finding_key", chunk)
      .order("seq")
      .range(from, to),
  );
  const keyObject = new Map(objectRows.map((o) => [o.finding_key, o]));
  for (const f of [...findings, ...(previous ?? [])]) keyObject.set(f.finding_key, f);
  const allTriage = [...triage, ...earlierTriage];
  const byId = new Map(allTriage.map((t) => [t.id, t]));
  const triageRows: TriageRow[] = allTriage.flatMap((t) => {
    const o = keyObject.get(t.finding_key);
    return o
      ? [
          {
            findingKey: t.finding_key,
            kind: o.kind,
            objectKey: o.object_key,
            status: t.status,
            seq: t.seq,
            id: t.id,
          },
        ]
      : [];
  });
  const keyed = (list: typeof findings): Keyed[] =>
    list.map((f) => ({
      id: f.id,
      kind: f.kind,
      objectKey: f.object_key,
      findingKey: f.finding_key,
    }));
  const comparison = compareRuns(keyed(findings), previous ? keyed(previous) : null);
  const docName = new Map(docs.map((d) => [d.id, d]));
  const code = new Map(codes.map((c) => [c.id, c.code]));
  // A source may name a piece out of the run (a counterpart): its name is read on demand.
  const outside = [...new Set(sources.map((s) => s.document_id))].filter((id) => !docName.has(id));
  if (outside.length > 0) {
    const more = await allIn(outside, (chunk, from, to) =>
      user
        .from("document")
        .select("id, file_name, index_label")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    );
    for (const d of more) docName.set(d.id, d);
  }
  const findingViews: FindingView[] = findings.map((f) => {
    const { current, earlier } = triageOf(
      { id: f.id, kind: f.kind, objectKey: f.object_key, findingKey: f.finding_key },
      triageRows,
    );
    const row = (t: TriageRow | null) => {
      const found = t?.id ? byId.get(t.id) : undefined;
      return found ? triageView(found) : null;
    };
    return {
      id: f.id,
      kind: f.kind,
      pass: f.pass,
      objectKey: f.object_key,
      workPackage: f.work_package_id ? (code.get(f.work_package_id) ?? null) : null,
      fireSafety: f.fire_safety,
      indicative: !validated.has(`baseline_${f.pass}/${FEATURE_VERSION}`),
      detail: f.detail,
      sources: sources
        .filter((s) => s.finding_id === f.id)
        .map((s) => ({
          ordinal: s.ordinal,
          documentId: s.document_id,
          fileName: docName.get(s.document_id)?.file_name ?? "",
          fragmentId: s.fragment_id,
          passage: s.passage,
        })),
      change: comparison.changes.get(f.id) ?? "new",
      triage: row(current),
      earlier: row(earlier),
      checks: created.filter((c) => c.finding_key === f.finding_key).map((c) => c.check_id),
    };
  });
  const passes = r.passes as ReviewPass[];
  const donePasses = new Set(steps.filter((s) => s.state === "done").map((s) => s.pass));
  // Passes that compared again: done with no reason (not "nothing to compare", not a stop).
  const comparedAgain = new Set(
    steps.filter((s) => s.state === "done" && !s.reason).map((s) => s.pass),
  );
  const reading = new Map(readings.map((x) => [x.document_id, x]));
  // The stop each model pass ended on, when it ended on one.
  const stopOf = new Map<ReviewPass, string>();
  for (const p of MODEL_PASSES) {
    const own = steps.filter((s) => s.pass === p);
    const lastStop = own.filter((s) => s.state === "stopped").at(-1);
    if (lastStop && !own.some((s) => s.seq > lastStop.seq && s.state === "progress"))
      stopOf.set(p, lastStop.reason ?? "model_error");
  }
  // The tables pass's own counts for each piece.
  const tableCounts = new Map<string, Record<string, number>>();
  for (const s of steps)
    if (s.pass === "tables" && s.state === "progress") {
      const c = s.counts as Record<string, unknown>;
      if (typeof c.documentId === "string")
        tableCounts.set(c.documentId, c as Record<string, number>);
    }
  const chosen = new Set(packages.map((p) => p.work_package_id));
  const linked = new Map<string, string[]>();
  for (const l of links)
    linked.set(l.document_id, [...(linked.get(l.document_id) ?? []), l.work_package_id]);
  const pieceState = (
    p: ReviewPass,
    documentId: string,
    kind: PieceKind,
    unreadable: boolean,
  ): DocumentSheet["checks"][number] => {
    if (MODEL_PASSES.includes(p)) {
      const wps = linked.get(documentId) ?? [];
      if (chosen.size === 0 || (wps.length > 0 && !wps.some((w) => chosen.has(w))))
        return { pass: p, state: "out_of_scope" };
    }
    // Only the passes that read the file itself: the others read the stored fragments.
    if (unreadable && (p === "tables" || (p === "tags" && kind === "drawing")))
      return { pass: p, state: "unread" };
    if (p === "tables") {
      const c = tableCounts.get(documentId);
      if (c?.unread) return { pass: p, state: "unread" };
      if (c?.engineUnavailable)
        return {
          pass: p,
          state: "partial",
          reason: "engine_unavailable",
          count: c.engineUnavailable,
        };
    }
    const stop = stopOf.get(p);
    if (stop) return { pass: p, state: "stopped", reason: stop };
    return { pass: p, state: donePasses.has(p) ? "done" : "waiting" };
  };
  const sheets: DocumentSheet[] = documents
    .map((d) => {
      const doc = docName.get(d.document_id);
      const x = reading.get(d.document_id);
      const own = findingViews.filter((f) => f.sources.some((s) => s.documentId === d.document_id));
      const applying = passes.filter((p) => p !== "reading" && passApplies(p, d.piece_kind));
      return {
        documentId: d.document_id,
        fileName: doc?.file_name ?? "",
        pieceKind: d.piece_kind,
        indexLabel: refs.get(d.document_id)?.index ?? doc?.index_label ?? null,
        read: x
          ? {
              pages: x.pages,
              pagesWithoutText: x.pages_without_text,
              fragments: x.fragments,
              rowsRead: x.rows_read,
              rowsSkipped: x.rows_skipped,
              unreadable: x.unreadable,
            }
          : null,
        checks: applying.map((p) =>
          pieceState(p, d.document_id, d.piece_kind, Boolean(x?.unreadable)),
        ),
        notChecked: passes.filter((p) => p !== "reading" && !passApplies(p, d.piece_kind)),
        findings: own.length,
        triaged: own.filter((f) => f.triage && f.triage.status !== "to_triage").length,
      };
    })
    .sort((a, b) => a.fileName.localeCompare(b.fileName));
  const stepView = (s: (typeof steps)[number]): StepView => ({
    pass: s.pass,
    state: s.state,
    reason: s.reason,
    counts: s.counts,
    calls: s.calls,
    at: s.created_at,
  });
  const ended = PASS_ORDER.flatMap((p) => {
    const last = steps
      .filter((s) => s.pass === p && (s.state === "done" || s.state === "stopped"))
      .at(-1);
    return last ? [stepView(last)] : [];
  });
  const budget = callBudget(r.call_cap, steps);
  return {
    id: r.id,
    effectiveOn: r.effective_on,
    startedAt: r.started_at,
    state: stateOf(steps),
    passes,
    currentPass: stateOf(steps) === "open" ? currentPass(passes, steps) : null,
    callCap: r.call_cap,
    calls: { used: budget.used, cap: budget.cap, left: budget.left },
    tokens: {
      input: steps.reduce((n, s) => n + Number(s.input_tokens), 0),
      output: steps.reduce((n, s) => n + Number(s.output_tokens), 0),
    },
    workPackages: packages
      .map((p) => (p.work_package as { code: string } | null)?.code ?? "")
      .sort(),
    previousId: r.previous_id,
    pieceListId: r.piece_list_id,
    documents: sheets,
    findings: findingViews,
    // Lifted only where this run's pass went to its end: a pass not chosen, not reached or stopped
    // checked nothing again.
    lifted: comparison.lifted
      .filter((f) => comparedAgain.has(passOf(f.kind)))
      .map((f) => ({ kind: f.kind, objectKey: f.objectKey })),
    ended,
    stops: steps
      .filter(
        (s) =>
          s.state === "stopped" &&
          MODEL_PASSES.includes(s.pass as ReviewPass) &&
          !steps.some((o) => o.seq > s.seq && o.pass === s.pass && o.state === "progress"),
      )
      .map(stepView),
    waiting: (() => {
      const last = steps.at(-1);
      return stateOf(steps) === "open" && last?.state === "stopped" && last.reason === "run_cap";
    })(),
  };
}

export async function readPieceList(
  user: Client,
  projectId: string,
): Promise<PieceListView | null> {
  const list = await user
    .from("piece_list")
    .select("id, citation_fragment_id, citation_passage, recorded_at")
    .eq("project_id", projectId)
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (list.error) throw new Error(list.error.message);
  if (!list.data) return null;
  const l = list.data;
  const [lines, matches] = await Promise.all([
    all((from, to) =>
      user
        .from("piece_list_line")
        .select("rank, title, piece_kind, index_label")
        .eq("list_id", l.id)
        .order("rank")
        .range(from, to),
    ),
    all((from, to) =>
      user
        .from("piece_list_match")
        .select("rank, document_id, seq")
        .eq("list_id", l.id)
        .order("seq")
        .range(from, to),
    ),
  ]);
  const latest = new Map<number, string | null>();
  for (const m of matches) latest.set(m.rank, m.document_id);
  return {
    id: l.id,
    citation:
      l.citation_fragment_id && l.citation_passage
        ? { fragmentId: l.citation_fragment_id, passage: l.citation_passage }
        : null,
    recordedAt: l.recorded_at,
    lines: lines.map((x) => ({
      rank: x.rank,
      title: x.title,
      pieceKind: x.piece_kind,
      indexLabel: x.index_label,
      match: latest.has(x.rank) ? latest.get(x.rank) : undefined,
    })),
  };
}
