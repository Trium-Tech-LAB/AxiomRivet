// R21: the tags read on the drawings set against the equipment the schedules and the notes list.
// Pure: the caller gathers only what the account reads (R11). Every count reconciles with its
// lists (invariant 5), and every result is a candidate a person reads, never a verdict.

/** Where a piece of equipment is listed: a row of a schedule or bill, or a note's inventory item. */
export type Listing = {
  tag: string;
  source: "schedule" | "dpgf" | "note";
  documentId: string;
  label: string;
  page: number | null;
  fragmentId: string;
  /** A note's listing: the validated item's row. */
  noteItemId?: string;
  passage: string;
  /** Empty: the piece is common to every work package. */
  workPackageIds: string[];
};

export type DrawingRead = {
  documentId: string;
  label: string;
  workPackageId: string | null;
  /** Null when the drawing has no reading with the project's current pattern. */
  reading: {
    id: string;
    mode: string;
    createdAt: string;
    pages: { page: number; source: string; reason: string | null }[];
    occurrences: Occurrence[];
  } | null;
};

type Occurrence = {
  page: number;
  tag: string;
  found: string;
  rect: number[];
  source: string;
  confidence: number | null;
};
export type Placed = Occurrence & {
  documentId: string;
  drawing: string;
  workPackageId: string | null;
};

export function reconcile(drawings: DrawingRead[], listings: Listing[]) {
  const listed = new Map<string, Listing[]>();
  for (const l of listings) listed.set(l.tag, [...(listed.get(l.tag) ?? []), l]);
  const read = drawings.filter((d) => d.reading);
  const occurrences: Placed[] = read.flatMap((d) =>
    (d.reading?.occurrences ?? []).map((o) => ({
      ...o,
      documentId: d.documentId,
      drawing: d.label,
      workPackageId: d.workPackageId,
    })),
  );
  const matched: Placed[] = [];
  const misplaced: (Placed & { listings: Listing[] })[] = [];
  const extra: Placed[] = [];
  for (const o of occurrences) {
    const where = listed.get(o.tag);
    if (!where) extra.push(o);
    // A drawing of no work package, or a listing common to all or in the drawing's own package.
    else if (
      o.workPackageId === null ||
      where.some(
        (l) => l.workPackageIds.length === 0 || l.workPackageIds.includes(o.workPackageId ?? ""),
      )
    )
      matched.push(o);
    else misplaced.push({ ...o, listings: where });
  }
  const onDrawings = new Set(occurrences.map((o) => o.tag));
  const missing = [...listed.entries()]
    .filter(([tag]) => !onDrawings.has(tag))
    .map(([tag, where]) => ({ tag, listings: where }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
  const pages = read.flatMap((d) =>
    (d.reading?.pages ?? []).map((p) => ({ ...p, documentId: d.documentId, drawing: d.label })),
  );
  const unreadable = pages.filter((p) => p.source === "unreadable");
  const byTag = (a: Placed, b: Placed) => a.tag.localeCompare(b.tag) || a.page - b.page;
  return {
    counts: {
      drawings: drawings.length,
      drawingsRead: read.length,
      pages: pages.length,
      pagesText: pages.filter((p) => p.source === "text_layer").length,
      pagesOcr: pages.filter((p) => p.source === "ocr").length,
      pagesUnreadable: unreadable.length,
      occurrences: occurrences.length,
      matched: matched.length,
      misplaced: misplaced.length,
      extra: extra.length,
      equipment: listed.size,
      equipmentFound: listed.size - missing.length,
      equipmentMissing: missing.length,
    },
    notRead: drawings.filter((d) => !d.reading),
    unreadable,
    missing,
    misplaced: misplaced.sort(byTag),
    extra: extra.sort(byTag),
  };
}

export type Reconciliation = ReturnType<typeof reconcile>;
