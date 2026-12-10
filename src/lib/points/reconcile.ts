// R100, part 2: the control points list set against the equipment list, in both directions, for
// the presence of each tag only. Pure: the caller gathers what the account reads (R11).
//
// A tag is read from the mapped tag cell only, never from another column (a row naming a second
// tag in its label does not make that tag found). The lines expected in a list are those of the
// packages its reading names; a tag of a list is looked for on every line the reader reads. Two
// lines of different packages sharing a tag named by a list are listed apart, never counted found.
// Only possible gaps are listed, each with its sources; a found line is counted, never listed, and
// every count is its list's length (invariant 5).

import { tagKey } from "../equipment/lines";
import { canonical } from "../smoke/reconcile";
import { findTags, type TagPattern } from "../tags/pattern";

export const POINTS_LISTS = [
  "line_not_in_points",
  "points_not_on_list",
  "shared_tag",
  "row_not_read",
  "not_sought",
] as const;
export type PointsList = (typeof POINTS_LISTS)[number];

export type LineIn = {
  id: string;
  tag: string;
  designation: string;
  workPackageId: string;
  /** Of a smoke control, low-current (fire detection) or sprinkler package. */
  fireSafety: boolean;
};

export type RowIn = {
  id: string;
  rowNumber: number;
  cell: string;
  fragmentId: string;
  /** The row's whole text, shown as its source. */
  passage: string;
  tagText: string | null;
  skipReason: "empty" | "merged" | "unreadable" | null;
};

/** The latest reading of a current points list the reader reads. */
export type ListIn = {
  documentId: string;
  /** The document as shown (register code and index). */
  document: string;
  readingId: string;
  sheet: string;
  tagColumn: string;
  headerRow: number;
  scope: string[];
  rows: RowIn[];
};

export type RowRef = { list: ListIn; row: RowIn };
export type TagRow = RowRef & { tag: string };
export type NotRead = RowRef & { reason: "no_tag" | "empty" | "merged" | "unreadable" };

export type PointsReconciliation = {
  /** The reader reads a current points list with a reading: else nothing is looked for. */
  listsRead: boolean;
  /** A line of a package a list covers whose tag no row of those lists names. */
  line_not_in_points: LineIn[];
  /** A tag a row names that is on no line the reader reads. */
  points_not_on_list: TagRow[];
  /** A line whose tag a row names, shared with a line of another package: which is meant is unknown. */
  shared_tag: { line: LineIn; rows: RowRef[] }[];
  /** A row whose tag cell holds no tag the pattern reads, or was not read. */
  row_not_read: NotRead[];
  /** A line of a covered package whose tag the pattern cannot read. */
  not_sought: LineIn[];
  counts: {
    /** Lines of the packages the lists cover; outside them, not looked for. */
    inScope: number;
    outOfScope: number;
    /** Lines in scope named by a row. */
    found: number;
    /** Data rows of the lists, and of them the rows whose tag cell holds a tag read. */
    rows: number;
    rowsWithTag: number;
    /** Distinct tags the rows name, and of them those on a line the reader reads. */
    tags: number;
    tagsOnList: number;
  };
};

export function reconcilePoints(
  lines: LineIn[],
  lists: ListIn[],
  pattern: TagPattern | null,
): PointsReconciliation {
  const scope = new Set(lists.flatMap((l) => l.scope));
  const inScope = lines.filter((l) => scope.has(l.workPackageId));
  const out: PointsReconciliation = {
    listsRead: lists.length > 0,
    line_not_in_points: [],
    points_not_on_list: [],
    shared_tag: [],
    row_not_read: [],
    not_sought: [],
    counts: {
      inScope: lists.length > 0 ? inScope.length : 0,
      outOfScope: lists.length > 0 ? lines.length - inScope.length : 0,
      found: 0,
      rows: 0,
      rowsWithTag: 0,
      tags: 0,
      tagsOnList: 0,
    },
  };
  if (lists.length === 0) return out;

  // The tags of each row, read from its tag cell alone.
  const named = new Map<string, TagRow[]>();
  for (const list of lists)
    for (const row of list.rows) {
      out.counts.rows += 1;
      if (row.skipReason || row.tagText === null) {
        out.row_not_read.push({ list, row, reason: row.skipReason ?? "empty" });
        continue;
      }
      const found = pattern ? findTags(row.tagText, pattern) : [];
      if (found.length === 0) {
        out.row_not_read.push({ list, row, reason: "no_tag" });
        continue;
      }
      out.counts.rowsWithTag += 1;
      for (const m of found) {
        const key = tagKey(m.tag);
        named.set(key, [...(named.get(key) ?? []), { list, row, tag: m.tag }]);
      }
    }

  // Every line the reader reads, by its own key, as the database keys it.
  const linesOf = new Map<string, LineIn[]>();
  for (const l of lines) linesOf.set(tagKey(l.tag), [...(linesOf.get(tagKey(l.tag)) ?? []), l]);

  for (const line of inScope) {
    if (canonical(line.tag, pattern) === null) {
      out.not_sought.push(line);
      continue;
    }
    const key = tagKey(line.tag);
    // Only a list that covers the line's package finds it.
    const rows = (named.get(key) ?? []).filter((r) => r.list.scope.includes(line.workPackageId));
    if (rows.length === 0) out.line_not_in_points.push(line);
    else if ((linesOf.get(key) ?? []).length > 1)
      out.shared_tag.push({ line, rows: rows.map(({ list, row }) => ({ list, row })) });
    else out.counts.found += 1;
  }

  out.counts.tags = named.size;
  for (const [key, rows] of named)
    if (linesOf.has(key)) out.counts.tagsOnList += 1;
    else for (const r of rows) out.points_not_on_list.push(r);
  return out;
}
