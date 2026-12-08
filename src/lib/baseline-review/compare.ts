// R84: a run compared with the previous one, and the triage each finding shows. Pure.
//
// A finding's key is computed by the database from its kind, its object and the full text of its
// sources (and the pieces an absence rests on). Same key: unchanged, its triage holds. Same kind
// and object, another key: changed, back to triage, the earlier triage shown. A key of the
// previous run absent now: lifted.

import type { FindingKind, TriageStatus } from "./review";

export type Keyed = { id: string; kind: FindingKind; objectKey: string; findingKey: string };

export type Change = "new" | "unchanged" | "changed";

export type Comparison = {
  changes: Map<string, Change>;
  lifted: Keyed[];
};

export function compareRuns(current: Keyed[], previous: Keyed[] | null): Comparison {
  const changes = new Map<string, Change>();
  if (!previous) {
    for (const f of current) changes.set(f.id, "new");
    return { changes, lifted: [] };
  }
  const keys = new Set(previous.map((f) => f.findingKey));
  const objects = new Set(previous.map((f) => `${f.kind}|${f.objectKey}`));
  for (const f of current)
    changes.set(
      f.id,
      keys.has(f.findingKey)
        ? "unchanged"
        : objects.has(`${f.kind}|${f.objectKey}`)
          ? "changed"
          : "new",
    );
  const now = new Set(current.map((f) => f.findingKey));
  const nowObjects = new Set(current.map((f) => `${f.kind}|${f.objectKey}`));
  const lifted = previous.filter(
    (f) => !now.has(f.findingKey) && !nowObjects.has(`${f.kind}|${f.objectKey}`),
  );
  return { changes, lifted };
}

export type TriageRow = {
  findingKey: string;
  kind: FindingKind;
  objectKey: string;
  status: TriageStatus;
  seq: number;
  /** The row's own id, for the caller to find it again. */
  id?: string;
};

/**
 * The triage a finding shows: the latest row of its key; when none, `to_triage`, with the latest
 * triage of the same kind and object under another key as the earlier one (a changed finding).
 */
export function triageOf(
  finding: Keyed,
  rows: TriageRow[],
): { current: TriageRow | null; earlier: TriageRow | null } {
  const latest = (list: TriageRow[]) =>
    list.reduce<TriageRow | null>((a, b) => (a && a.seq > b.seq ? a : b), null);
  const current = latest(rows.filter((r) => r.findingKey === finding.findingKey));
  if (current) return { current, earlier: null };
  const earlier = latest(
    rows.filter(
      (r) =>
        r.kind === finding.kind &&
        r.objectKey === finding.objectKey &&
        r.findingKey !== finding.findingKey,
    ),
  );
  return { current: null, earlier };
}
