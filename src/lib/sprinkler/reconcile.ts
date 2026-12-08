// R68: the installations (valve sets) of a sprinkler work package with the number of heads each
// document states for them, as a person entered them from the hydraulic calculation note
// (`note`) and from the valve set schedule (`schedule`), set against each other and, through
// `reconcileZones`, against the schedules and bills in force and the drawings (R21). Pure: the
// caller gathers only what the account reads (R11). Fire safety (ROADMAP.md): only possible gaps
// are listed, each with both sources where there are two; an item found is counted, never listed,
// and nothing here says that an installation is complete or sufficient, nor that an insurer or a
// certifier approves it. Head counts are never compared with the drawings: R21 reads equipment tags
// only and a head carries none. Every count is the length of its list (invariant 5).

import { reconcileZones } from "../smoke/reconcile";
import type { TagPattern } from "../tags/pattern";
import type { DrawingRead, Listing } from "../tags/reconcile";

export type Source = "note" | "schedule";

/** A current row, as a person entered it, cited from its document. */
export type InstallationRow = {
  id: string;
  documentId: string;
  /** The register entry and index of the document, as shown. */
  document: string;
  source: Source;
  /** The valve set as its document writes it, in capitals. */
  installation: string;
  /** The heads the document states for it; null when it states none. */
  heads: number | null;
  fragmentId: string;
  passage: string;
};

/** A tag compared without case and extra spaces: "PA 1" is "pa  1". */
export const installationKey = (tag: string) =>
  tag.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/** Why the two sources are not compared: one of them has no row (nothing to set against). */
export type NotCompared = "no_note" | "no_schedule" | "no_row";

export function reconcileSprinkler(
  rows: InstallationRow[],
  pattern: TagPattern | null,
  schedules: Listing[],
  /** Null: the drawings source is off (R21 is not measured on real drawings), never consulted. */
  zoneDrawings: DrawingRead[] | null,
) {
  // Each row's installation against the schedules and drawings, as R27, R54 and R61 do: one zone
  // per row (its document), one item (its valve set).
  const tags = reconcileZones<"installation">(
    rows.map((r) => ({
      id: r.id,
      documentId: r.documentId,
      note: r.document,
      zone: r.document,
      fragmentId: r.fragmentId,
      passage: r.passage,
      items: [{ kind: "installation" as const, tag: r.installation }],
    })),
    pattern,
    schedules,
    zoneDrawings,
  );

  const byOrder = (a: InstallationRow, b: InstallationRow) =>
    a.installation.localeCompare(b.installation) ||
    a.document.localeCompare(b.document) ||
    a.id.localeCompare(b.id);
  const noteRows = rows.filter((r) => r.source === "note").sort(byOrder);
  const scheduleRows = rows.filter((r) => r.source === "schedule").sort(byOrder);
  const noteKeys = new Set(noteRows.map((r) => installationKey(r.installation)));
  const scheduleKeys = new Set(scheduleRows.map((r) => installationKey(r.installation)));
  // Compared only when each source has at least one row; otherwise every installation would show
  // as missing from a source nobody entered.
  const notCompared: NotCompared | null =
    noteRows.length === 0 && scheduleRows.length === 0
      ? "no_row"
      : noteRows.length === 0
        ? "no_note"
        : scheduleRows.length === 0
          ? "no_schedule"
          : null;
  const compared = notCompared === null;

  /** An installation of the note that no row of the valve set schedule names. */
  const inNoteNotInSchedule = compared
    ? noteRows.filter((r) => !scheduleKeys.has(installationKey(r.installation)))
    : [];
  /** An installation of the valve set schedule that no row of the note names. */
  const inScheduleNotInNote = compared
    ? scheduleRows.filter((r) => !noteKeys.has(installationKey(r.installation)))
    : [];

  // The same installation with two stated head counts that differ: each pair of a note row and a
  // schedule row, both documents and both passages kept.
  type Pair = { tag: string; note: InstallationRow; schedule: InstallationRow };
  const headsDiffer: Pair[] = [];
  let pairs = 0;
  for (const n of noteRows)
    for (const s of scheduleRows) {
      if (installationKey(n.installation) !== installationKey(s.installation)) continue;
      if (n.heads === null || s.heads === null) continue;
      pairs += 1;
      if (n.heads !== s.heads) headsDiffer.push({ tag: n.installation, note: n, schedule: s });
    }
  /** A row whose document states no head count for its installation: to review. */
  const headsNotStated = rows.filter((r) => r.heads === null).sort(byOrder);

  return {
    counts: {
      rows: rows.length,
      noteRows: noteRows.length,
      scheduleRows: scheduleRows.length,
      compared,
      installations: {
        // Installations named by both sources, counted by key; the two lists are the others.
        inBoth: compared ? [...noteKeys].filter((k) => scheduleKeys.has(k)).length : 0,
        inNoteNotInSchedule: inNoteNotInSchedule.length,
        inScheduleNotInNote: inScheduleNotInNote.length,
      },
      heads: {
        compared: pairs,
        differ: headsDiffer.length,
        found: pairs - headsDiffer.length,
        notStated: headsNotStated.length,
      },
      tags: tags.counts,
    },
    notCompared,
    inNoteNotInSchedule,
    inScheduleNotInNote,
    headsDiffer,
    headsNotStated,
    tags,
  };
}

export type SprinklerReconciliation = ReturnType<typeof reconcileSprinkler>;
