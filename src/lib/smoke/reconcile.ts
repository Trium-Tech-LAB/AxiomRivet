// R27: the fans and operated safety devices of each smoke zone of a smoke control note, set against
// the schedules and, only when a person switches that source on for the view and R21 has read
// tags, the zone drawings. R54 reconciles the emergency lighting units of an electrical note the
// same way (`reconcileZones`). Pure: the caller gathers only what the account reads (R11). Fire
// safety (ROADMAP.md): only possible gaps are listed; an item found is counted, never listed, and
// nothing here says that a zone or an installation has no problem. Every count is the length of
// its list (invariant 5).
import { findTags, type TagPattern } from "../tags/pattern";
import type { DrawingRead, Listing } from "../tags/reconcile";

export type Kind = "fan" | "device";

/** A current zone of a note, as a person entered it, cited from the note. */
export type Zone = {
  id: string;
  documentId: string;
  note: string;
  zone: string;
  fans: string[];
  devices: string[];
  fragmentId: string;
  passage: string;
};

/** A zone of any reconciliation, its items in the order entered, each with its kind. */
export type ItemZone<K extends string> = Omit<Zone, "fans" | "devices"> & {
  items: { kind: K; tag: string }[];
};

export type ZoneItem<K extends string = Kind> = Omit<Zone, "fans" | "devices"> & {
  kind: K;
  tag: string;
};

/** The tag as R21 writes it with `pattern`, or null when the pattern does not read it whole. */
export function canonical(tag: string, pattern: TagPattern | null): string | null {
  if (!pattern) return null;
  const [match, ...rest] = findTags(tag, pattern);
  return match && rest.length === 0 && match.found === tag ? match.tag : null;
}

export function reconcileSmoke(
  zones: Zone[],
  pattern: TagPattern | null,
  schedules: Listing[],
  /** Null: the drawings source is off (R21 is not measured on real drawings), never consulted. */
  zoneDrawings: DrawingRead[] | null,
) {
  // A fan before a device, as entered.
  const items = zones.map(({ fans, devices, ...zone }) => ({
    ...zone,
    items: [
      ...fans.map((tag) => ({ kind: "fan" as const, tag })),
      ...devices.map((tag) => ({ kind: "device" as const, tag })),
    ],
  }));
  return reconcileZones<Kind>(items, pattern, schedules, zoneDrawings);
}

/** The reconciliation of R27, for zones whose items have any kinds (R54: emergency lighting). */
export function reconcileZones<K extends string>(
  zones: ItemZone<K>[],
  pattern: TagPattern | null,
  schedules: Listing[],
  /** Null: the drawings source is off (R21 is not measured on real drawings), never consulted. */
  zoneDrawings: DrawingRead[] | null,
) {
  const drawings = zoneDrawings ?? [];
  // One item per tag of a zone as the pattern reads it: "VED-11" and "VED 11" are one item (the
  // first written is kept).
  const seen = new Set<string>();
  const items: (ZoneItem<K> & { key: string | null })[] = zones
    .flatMap(({ items: entered, ...zone }) =>
      entered.map((i) => ({ ...zone, ...i, key: canonical(i.tag, pattern) })),
    )
    .filter((i) => {
      if (i.key === null) return true;
      const k = `${i.id}:${i.key}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  const sought = items.filter((i) => i.key !== null);
  const keys = new Set(sought.map((i) => i.key));
  // Longest prefix first, as R21 reads them.
  const prefixes = [...(pattern?.prefixes ?? [])].sort((a, b) => b.length - a.length);
  const prefixOf = (tag: string) => prefixes.find((p) => tag.startsWith(p)) ?? null;
  // An extra is a tag of a prefix the note's items use (a smoke fan or device by the note's own
  // naming), absent from every zone; its kinds are those of the items sharing its prefix.
  const kindsOf = new Map<string, Set<K>>();
  for (const i of sought) {
    const p = prefixOf(i.key ?? "");
    if (p) kindsOf.set(p, (kindsOf.get(p) ?? new Set()).add(i.kind));
  }
  const extraKinds = (tag: string) => {
    if (keys.has(tag)) return null;
    const kinds = kindsOf.get(prefixOf(tag) ?? "");
    return kinds ? [...kinds].sort() : null;
  };
  const byTag = <T extends { tag: string }>(a: T, b: T) => a.tag.localeCompare(b.tag);
  const strip = ({ key: _, ...i }: (typeof items)[number]) => i;

  const listed = new Set(schedules.map((l) => l.tag));
  const schedulesMissing = sought.filter((i) => !listed.has(i.key ?? "")).map(strip);
  const schedulesExtra = schedules
    .flatMap((l) => {
      const kinds = extraKinds(l.tag);
      return kinds ? [{ ...l, kinds }] : [];
    })
    .sort(byTag);

  // R21 is not measured on real drawings: this source is on only when a person switched it on and
  // R21 read at least one tag.
  const read = drawings.filter((d) => d.reading);
  const occurrences = read.flatMap((d) =>
    (d.reading?.occurrences ?? []).map((o) => ({
      ...o,
      documentId: d.documentId,
      drawing: d.label,
    })),
  );
  const on = occurrences.length > 0;
  const placed = new Set(occurrences.map((o) => o.tag));
  const drawingsMissing = on ? sought.filter((i) => !placed.has(i.key ?? "")).map(strip) : [];
  const drawingsExtra = on
    ? occurrences
        .flatMap((o) => {
          const kinds = extraKinds(o.tag);
          return kinds ? [{ ...o, kinds }] : [];
        })
        .sort((a, b) => byTag(a, b) || a.page - b.page)
    : [];
  // A tag on a drawing not read, or on a page not read, shows as missing: both are listed.
  const notRead = drawings
    .filter((d) => !d.reading)
    .map((d) => ({ documentId: d.documentId, drawing: d.label }));
  const unreadable = read.flatMap((d) =>
    (d.reading?.pages ?? [])
      .filter((p) => p.source === "unreadable")
      .map((p) => ({ ...p, documentId: d.documentId, drawing: d.label })),
  );

  return {
    counts: {
      zones: zones.length,
      items: items.length,
      notSought: items.length - sought.length,
      schedules: {
        sought: sought.length,
        missing: schedulesMissing.length,
        found: sought.length - schedulesMissing.length,
        extra: schedulesExtra.length,
      },
      drawings: {
        switchedOn: zoneDrawings !== null,
        on,
        drawings: drawings.length,
        read: read.length,
        notRead: notRead.length,
        pagesUnreadable: unreadable.length,
        occurrences: occurrences.length,
        sought: on ? sought.length : 0,
        missing: drawingsMissing.length,
        found: on ? sought.length - drawingsMissing.length : 0,
        extra: drawingsExtra.length,
      },
    },
    /** Items the pattern does not read: looked for nowhere, listed (never dropped). */
    notSought: items.filter((i) => i.key === null).map(strip),
    schedules: { missing: schedulesMissing, extra: schedulesExtra },
    drawings: { missing: drawingsMissing, extra: drawingsExtra, notRead, unreadable },
  };
}

export type SmokeReconciliation = ReturnType<typeof reconcileSmoke>;
export type ZoneReconciliation<K extends string> = ReturnType<typeof reconcileZones<K>>;
