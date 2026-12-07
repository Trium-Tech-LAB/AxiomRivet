import { describe, expect, it } from "vitest";
import { type CorrespondenceRow, reconcileFireDetection } from "@/lib/fire-detection/reconcile";
import type { Zone } from "@/lib/smoke/reconcile";
import { SMOKE_NOTE } from "../fixtures/smoke";

// R61: a fabricated correspondence table of the fire safety system against the fabricated smoke
// control note of R27, with planted gaps: a smoke zone no row names, a safety zone that is no
// smoke zone, a smoke device the table does not operate, a smoke device operated in the wrong
// zone. Every gap is listed with both sources; every count is the length of its list; an item
// found is counted, never listed.

const pattern = {
  ...SMOKE_NOTE.pattern,
  prefixes: [...SMOKE_NOTE.pattern.prefixes],
  separators: [...SMOKE_NOTE.pattern.separators],
};
const smokeZones: Zone[] = SMOKE_NOTE.zones.map((z) => ({
  id: `zone-${z.zone}`,
  documentId: "note",
  note: "NDC-DES-001 A",
  zone: z.zone,
  fans: [...z.fans],
  devices: [...z.devices],
  fragmentId: `fragment-${z.zone}`,
  passage: `Zone ${z.zone}`,
}));
const row = (safetyZone: string, devices: string[], detectionZones = ["ZDI-1"]) =>
  ({
    id: `row-${safetyZone}`,
    documentId: "table",
    table: "TC-SSI-001 A",
    safetyZone,
    detectionZones,
    devices,
    fragmentId: `fragment-row-${safetyZone}`,
    passage: `ZS ${safetyZone}`,
  }) satisfies CorrespondenceRow;
const rows = [
  // VDF-12 not operated; VDF-13 a smoke damper of no zone of the note.
  row("ZD-1", ["VED-11", "VDF-11", "OAA-11", "VDF-13"]),
  // Another case and spacing: the same zone. A door the pattern does not read: not sought.
  row(" zd-2 ", ["VED-21", "VDF-21", "OAA-21", "PCF-01"]),
  // A compartment, no smoke zone: a name to review.
  row("CF-3", ["PCF-02"]),
];

describe("fire safety system correspondence against smoke control (R61)", () => {
  const r = reconcileFireDetection(rows, smokeZones, pattern, [], null);

  it("lists the planted gaps, each with both sources", () => {
    expect(r.smokeZoneWithoutRow.map((z) => [z.zone, z.passage])).toEqual([["ES-1", "Zone ES-1"]]);
    expect(r.rowZoneNotSmoke.map((x) => [x.safetyZone, x.table])).toEqual([
      ["CF-3", "TC-SSI-001 A"],
    ]);
    expect(
      r.smokeItemNotOperated.map((i) => [
        i.zone,
        i.kind,
        i.tag,
        i.passage,
        i.rows.map((x) => x.id),
      ]),
    ).toEqual([["ZD-1", "device", "VDF-12", "Zone ZD-1", ["row-ZD-1"]]]);
    expect(
      r.operatedItemNotInZone.map((i) => [
        i.safetyZone,
        i.tag,
        i.passage,
        i.smoke.map((z) => z.id),
      ]),
    ).toEqual([["ZD-1", "VDF-13", "ZS ZD-1", ["zone-ZD-1"]]]);
  });

  it("counts what it compared, every count the length of its list", () => {
    expect(r.counts.rows).toBe(3);
    expect(r.counts.smokeZones).toBe(3);
    expect(r.counts.zones).toEqual({ smokeZoneWithoutRow: 1, rowZoneNotSmoke: 1, matched: 2 });
    // ZD-1: 4 items, ZD-2: 3 items; one not operated.
    expect(r.counts.devices).toEqual({
      compared: 7,
      smokeItemNotOperated: 1,
      found: 6,
      operatedItemNotInZone: 1,
    });
    // The doors are read by no prefix of the pattern: listed, never dropped.
    expect(r.tags.notSought.map((i) => i.tag).sort()).toEqual(["PCF-01", "PCF-02"]);
  });

  it("compares nothing without a tag pattern, and says so through the counts", () => {
    const none = reconcileFireDetection(rows, smokeZones, null, [], null);
    expect(none.counts.devices.compared).toBe(0);
    expect(none.smokeItemNotOperated).toEqual([]);
    // Zone names are still compared.
    expect(none.counts.zones.smokeZoneWithoutRow).toBe(1);
  });
});
