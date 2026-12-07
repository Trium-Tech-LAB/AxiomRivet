import { describe, expect, it } from "vitest";
import { type ItemZone, reconcileZones } from "@/lib/smoke/reconcile";
import { findTags } from "@/lib/tags/pattern";
import type { DrawingRead, Listing } from "@/lib/tags/reconcile";
import { LIGHTING_NOTE } from "../fixtures/lighting";

// R54: the emergency lighting units of the fabricated note, per room or route, reconciled as R27
// does for smoke zones: each planted missing and extra unit listed with its source, every count the
// length of its list, a unit found counted and never listed, the drawings compared only when
// switched on and read.

const pattern = {
  ...LIGHTING_NOTE.pattern,
  prefixes: [...LIGHTING_NOTE.pattern.prefixes],
  separators: [...LIGHTING_NOTE.pattern.separators],
};
const zones: ItemZone<"unit">[] = LIGHTING_NOTE.zones.map((z) => ({
  id: `zone-${z.zone}`,
  documentId: "note",
  note: "NDC-CFO-001 A",
  zone: z.zone,
  items: z.units.map((tag) => ({ kind: "unit" as const, tag })),
  fragmentId: `fragment-${z.zone}`,
  passage: z.line,
}));
const listing = (text: string, label: string): Listing[] =>
  text.split("\n").flatMap((line, n) =>
    findTags(line, pattern).map((m) => ({
      tag: m.tag,
      source: "dpgf" as const,
      documentId: label,
      label,
      page: 1,
      fragmentId: `${label}-${n}`,
      passage: line,
      workPackageIds: [],
    })),
  );
const schedules = [
  ...listing(LIGHTING_NOTE.dpgf, "dpgf"),
  ...listing(LIGHTING_NOTE.schedule, "schedule"),
];
const drawing: DrawingRead = {
  documentId: "drawing",
  label: "PLN-CFO-201 A",
  workPackageId: "CFO",
  reading: {
    id: "reading",
    mode: "auto",
    createdAt: "2026-12-07T00:00:00Z",
    pages: [{ page: 1, source: "text_layer", reason: null }],
    occurrences: LIGHTING_NOTE.drawingTags.map((tag, i) => ({
      page: 1,
      tag,
      found: tag,
      rect: [i, 0, i + 1, 1],
      source: "text_layer",
      confidence: null,
    })),
  },
};
const line = (i: { zone: string; kind: string; tag: string }) => ({
  zone: i.zone,
  kind: i.kind,
  tag: i.tag,
});
const extra = (i: { tag: string; kinds: string[] }) => ({ tag: i.tag, kinds: i.kinds });

describe("emergency lighting reconciliation (R54)", () => {
  const e = LIGHTING_NOTE.expected;

  it("lists each planted missing and extra unit with its source, and counts each list", () => {
    const r = reconcileZones(zones, pattern, schedules, [drawing]);
    expect(r.schedules.missing.map(line)).toEqual(e.schedules.missing);
    expect(r.schedules.extra.map(extra)).toEqual(e.schedules.extra);
    expect(r.drawings.missing.map(line)).toEqual(e.drawings.missing);
    expect(r.drawings.extra.map(extra)).toEqual(e.drawings.extra);
    expect(r.notSought.map(line)).toEqual(e.notSought);
    for (const i of [...r.schedules.missing, ...r.drawings.missing])
      expect(i.passage).toBe(LIGHTING_NOTE.zones.find((z) => z.zone === i.zone)?.line);
    // The main board of the schedule is no lighting unit: never extra.
    expect(JSON.stringify(r)).not.toContain("TGBT-01");
    expect(r.counts).toMatchObject({
      zones: 2,
      items: 6,
      notSought: 1,
      schedules: { sought: 5, missing: 1, found: 4, extra: 1 },
      drawings: { switchedOn: true, on: true, sought: 5, missing: 1, found: 4, extra: 1 },
    });
    expect(Object.keys(r.schedules)).toEqual(["missing", "extra"]);
  });

  it("keeps the drawings off unless switched on, and looks for nothing without a pattern", () => {
    const off = reconcileZones(zones, pattern, schedules, null);
    expect(off.counts.drawings).toMatchObject({ switchedOn: false, on: false, sought: 0 });
    expect([off.drawings.missing, off.drawings.extra]).toEqual([[], []]);
    const none = reconcileZones(zones, null, schedules, [drawing]);
    expect(none.notSought).toHaveLength(6);
    expect(none.counts.schedules).toEqual({ sought: 0, missing: 0, found: 0, extra: 0 });
  });
});
