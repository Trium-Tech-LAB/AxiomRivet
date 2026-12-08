// R61: the correspondence table of the fire safety system (detection zones, safety zones and the
// operated safety devices of each) reconciled with the smoke zones of R27 and, through
// `reconcileZones`, with the schedules and the drawings (R21). Pure: the caller gathers only what
// the account reads (R11). Fire safety (ROADMAP.md): only possible gaps are listed, each with both
// sources where there are two; an item found is counted, never listed, and nothing here says that
// the fire safety system or the smoke control has no problem. The fire safety system
// coordinator's role is never taken. Every count is the length of its list (invariant 5).

import { canonical, reconcileZones, type Zone } from "../smoke/reconcile";
import type { TagPattern } from "../tags/pattern";
import type { DrawingRead, Listing } from "../tags/reconcile";

/** A current row of a correspondence table, as a person entered it, cited from the table. */
export type CorrespondenceRow = {
  id: string;
  documentId: string;
  /** The register entry and index of the table, as shown. */
  table: string;
  safetyZone: string;
  detectionZones: string[];
  devices: string[];
  fragmentId: string;
  passage: string;
};

/** A zone name compared without case and extra spaces: "ZF 1" is "zf  1". */
export const zoneKey = (zone: string) =>
  zone.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

export function reconcileFireDetection(
  rows: CorrespondenceRow[],
  smokeZones: Zone[],
  pattern: TagPattern | null,
  schedules: Listing[],
  /** Null: the drawings source is off (R21 is not measured on real drawings), never consulted. */
  zoneDrawings: DrawingRead[] | null,
) {
  // The operated devices against the schedules and drawings, as R27 and R54 do.
  const tags = reconcileZones<"device">(
    rows.map((r) => ({
      id: r.id,
      documentId: r.documentId,
      note: r.table,
      zone: r.safetyZone,
      fragmentId: r.fragmentId,
      passage: r.passage,
      items: r.devices.map((tag) => ({ kind: "device" as const, tag })),
    })),
    pattern,
    schedules,
    zoneDrawings,
  );

  // The safety zones against the smoke zones, by name. Several rows (two tables, or two
  // detection zones written apart) may name one safety zone: their devices add up.
  const rowsByZone = new Map<string, CorrespondenceRow[]>();
  for (const r of rows)
    rowsByZone.set(zoneKey(r.safetyZone), [...(rowsByZone.get(zoneKey(r.safetyZone)) ?? []), r]);
  const smokeByZone = new Map<string, Zone[]>();
  for (const z of smokeZones)
    smokeByZone.set(zoneKey(z.zone), [...(smokeByZone.get(zoneKey(z.zone)) ?? []), z]);

  /** A smoke zone of the smoke control note that no row of the correspondence table names. */
  const smokeZoneWithoutRow = smokeZones.filter((z) => !rowsByZone.has(zoneKey(z.zone)));
  /**
   * A row whose safety zone is no smoke zone: a compartment, a lift or a door group may be one,
   * so it is a name to review, listed with its table.
   */
  const rowZoneNotSmoke = rows.filter((r) => !smokeByZone.has(zoneKey(r.safetyZone)));

  // Devices, compared by the tag the pattern reads; without a pattern nothing is compared.
  const key = (tag: string) => canonical(tag, pattern);
  const prefixes = [...(pattern?.prefixes ?? [])].sort((a, b) => b.length - a.length);
  const prefixOf = (tag: string) => prefixes.find((p) => tag.startsWith(p)) ?? null;
  // The prefixes the smoke zones' items use: an operated device of such a prefix is a smoke
  // control item by the smoke note's own naming.
  const smokePrefixes = new Set(
    smokeZones
      .flatMap((z) => [...z.fans, ...z.devices])
      .flatMap((t) => {
        const k = key(t);
        const p = k ? prefixOf(k) : null;
        return p ? [p] : [];
      }),
  );
  type SmokeItem = Zone & { kind: "fan" | "device"; tag: string; rows: CorrespondenceRow[] };
  type RowItem = CorrespondenceRow & { tag: string; smoke: Zone[] };
  const smokeItemNotOperated: SmokeItem[] = [];
  /**
   * A fan or device of a matched smoke zone that the tag pattern does not read: it cannot be
   * compared with the table, so it is listed for a person, never dropped (invariant 5).
   */
  const smokeItemNotRead: SmokeItem[] = [];
  const operatedItemNotInZone: RowItem[] = [];
  let compared = 0;
  for (const [zone, zs] of smokeByZone) {
    const rs = rowsByZone.get(zone);
    if (!rs) continue;
    const operated = new Set(rs.flatMap((r) => r.devices.map(key)).filter((k) => k !== null));
    const inSmoke = new Set(
      zs.flatMap((z) => [...z.fans, ...z.devices].map(key)).filter((k) => k !== null),
    );
    for (const z of zs)
      for (const [kind, list] of [
        ["fan", z.fans],
        ["device", z.devices],
      ] as const)
        for (const tag of list) {
          const k = key(tag);
          if (k === null) {
            smokeItemNotRead.push({ ...z, kind, tag, rows: rs });
            continue;
          }
          compared += 1;
          if (!operated.has(k)) smokeItemNotOperated.push({ ...z, kind, tag, rows: rs });
        }
    for (const r of rs)
      for (const tag of r.devices) {
        const k = key(tag);
        if (k === null || inSmoke.has(k)) continue;
        const p = prefixOf(k);
        if (p && smokePrefixes.has(p)) operatedItemNotInZone.push({ ...r, tag, smoke: zs });
      }
  }
  const byZoneThenTag =
    <T extends { tag: string }>(zoneOf: (x: T) => string) =>
    (a: T, b: T) =>
      zoneOf(a).localeCompare(zoneOf(b)) || a.tag.localeCompare(b.tag);
  smokeItemNotOperated.sort(byZoneThenTag((x) => x.zone));
  smokeItemNotRead.sort(byZoneThenTag((x) => x.zone));
  operatedItemNotInZone.sort(byZoneThenTag((x) => x.safetyZone));

  return {
    counts: {
      rows: rows.length,
      smokeZones: smokeZones.length,
      zones: {
        smokeZoneWithoutRow: smokeZoneWithoutRow.length,
        rowZoneNotSmoke: rowZoneNotSmoke.length,
        // Smoke zones a row names, counted one by one: with the zones without a row, the smoke
        // zones read (two notes may name one zone).
        matched: smokeZones.filter((z) => rowsByZone.has(zoneKey(z.zone))).length,
      },
      devices: {
        compared,
        smokeItemNotOperated: smokeItemNotOperated.length,
        found: compared - smokeItemNotOperated.length,
        operatedItemNotInZone: operatedItemNotInZone.length,
        smokeItemNotRead: smokeItemNotRead.length,
      },
      tags: tags.counts,
    },
    smokeZoneWithoutRow,
    rowZoneNotSmoke,
    smokeItemNotOperated,
    smokeItemNotRead,
    operatedItemNotInZone,
    tags,
  };
}

export type FireDetectionReconciliation = ReturnType<typeof reconcileFireDetection>;
