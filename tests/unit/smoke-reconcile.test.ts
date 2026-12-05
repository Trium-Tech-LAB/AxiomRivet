import { describe, expect, it } from "vitest";
import { reconcileSmoke, type Zone } from "@/lib/smoke/reconcile";
import { findTags } from "@/lib/tags/pattern";
import type { DrawingRead, Listing } from "@/lib/tags/reconcile";
import { SMOKE_NOTE } from "../fixtures/smoke";

// R27: the planted missing and extra fans and devices of the fabricated smoke control note, each
// listed with its source; every count is the length of its list; the drawings are compared only
// when a person switched them on and the tag reading read tags; an item found is counted, never
// listed.

const pattern = {
  ...SMOKE_NOTE.pattern,
  prefixes: [...SMOKE_NOTE.pattern.prefixes],
  separators: [...SMOKE_NOTE.pattern.separators],
};
const zones: Zone[] = SMOKE_NOTE.zones.map((z) => ({
  id: `zone-${z.zone}`,
  documentId: "note",
  note: "NDC-DES-001 A",
  zone: z.zone,
  fans: [...z.fans],
  devices: [...z.devices],
  fragmentId: `fragment-${z.zone}`,
  passage: `Zone ${z.zone}`,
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
  ...listing(SMOKE_NOTE.dpgf, "dpgf"),
  ...listing(SMOKE_NOTE.schedule, "schedule"),
];
const drawing = (tags: readonly string[]): DrawingRead => ({
  documentId: "drawing",
  label: "PLN-DES-101 A",
  workPackageId: "DES",
  reading: {
    id: "reading",
    mode: "auto",
    createdAt: "2026-12-05T00:00:00Z",
    pages: [{ page: 1, source: "text_layer", reason: null }],
    occurrences: tags.map((tag, i) => ({
      page: 1,
      tag,
      found: tag,
      rect: [i, 0, i + 1, 1],
      source: "text_layer",
      confidence: null,
    })),
  },
});
const line = (i: { zone: string; kind: string; tag: string }) => ({
  zone: i.zone,
  kind: i.kind,
  tag: i.tag,
});
const extra = (i: { tag: string; kinds: string[] }) => ({ tag: i.tag, kinds: i.kinds });

describe("smoke zone reconciliation (R27)", () => {
  const r = reconcileSmoke(zones, pattern, schedules, [drawing(SMOKE_NOTE.drawingTags)]);
  const e = SMOKE_NOTE.expected;

  it("lists each planted missing and extra fan and device with its source", () => {
    expect(r.schedules.missing.map(line)).toEqual(e.schedules.missing);
    expect(r.schedules.extra.map(extra)).toEqual(e.schedules.extra);
    expect(r.drawings.missing.map(line)).toEqual(e.drawings.missing);
    expect(r.drawings.extra.map(extra)).toEqual(e.drawings.extra);
    expect(r.notSought.map(line)).toEqual(e.notSought);
    // A missing item cites the note's passage; an extra one its schedule line or drawing page.
    for (const i of [...r.schedules.missing, ...r.drawings.missing])
      expect([i.fragmentId, i.passage]).toEqual([`fragment-${i.zone}`, `Zone ${i.zone}`]);
    expect(r.schedules.extra.map((l) => l.passage)).toEqual([
      "3.7 VDF-13 Volet de désenfumage",
      "3.8 VED-41 Ventilateur de désenfumage du parking",
    ]);
    expect(r.drawings.extra.map((o) => [o.documentId, o.page])).toEqual([
      ["drawing", 1],
      ["drawing", 1],
    ]);
    // A tag of a prefix no zone uses (CTA-01 in the schedule) is no smoke item: not extra.
    expect(JSON.stringify(r)).not.toContain("CTA-01");
  });

  it("counts each list by its length, and counts found items without listing them", () => {
    const c = r.counts;
    expect(c).toEqual({
      zones: 3,
      items: 10,
      notSought: r.notSought.length,
      schedules: {
        sought: 9,
        missing: r.schedules.missing.length,
        found: 6,
        extra: r.schedules.extra.length,
      },
      drawings: {
        switchedOn: true,
        on: true,
        drawings: 1,
        read: 1,
        notRead: 0,
        pagesUnreadable: 0,
        occurrences: SMOKE_NOTE.drawingTags.length,
        sought: 9,
        missing: r.drawings.missing.length,
        found: 7,
        extra: r.drawings.extra.length,
      },
    });
    expect(c.notSought + c.schedules.sought).toBe(c.items);
    expect(c.schedules.found + c.schedules.missing).toBe(c.schedules.sought);
    expect(c.drawings.found + c.drawings.missing).toBe(c.drawings.sought);
    // Nothing lists what was found.
    expect(Object.keys(r.schedules)).toEqual(["missing", "extra"]);
    expect(Object.keys(r.drawings)).toEqual(["missing", "extra", "notRead", "unreadable"]);
  });

  it("compares nothing with the drawings while they are switched off, even with tags read", () => {
    const off = reconcileSmoke(zones, pattern, schedules, null);
    expect(off.counts.drawings).toEqual({
      switchedOn: false,
      on: false,
      drawings: 0,
      read: 0,
      notRead: 0,
      pagesUnreadable: 0,
      occurrences: 0,
      sought: 0,
      missing: 0,
      found: 0,
      extra: 0,
    });
    expect(off.drawings).toEqual({ missing: [], extra: [], notRead: [], unreadable: [] });
    expect(off.schedules).toEqual(r.schedules);
    expect(off.notSought).toEqual(r.notSought);
  });

  it("compares nothing with the drawings while the tag reading has read no tag", () => {
    for (const drawings of [[], [{ ...drawing([]), reading: null }], [drawing([])]]) {
      const off = reconcileSmoke(zones, pattern, schedules, drawings);
      expect(off.counts.drawings).toMatchObject({
        switchedOn: true,
        on: false,
        sought: 0,
        missing: 0,
        found: 0,
      });
      expect([off.drawings.missing, off.drawings.extra]).toEqual([[], []]);
      // The schedules are still compared.
      expect(off.schedules.missing.map(line)).toEqual(e.schedules.missing);
    }
  });

  it("looks for nothing without a tag pattern, and lists every item as not read", () => {
    const none = reconcileSmoke(zones, null, [], [drawing(SMOKE_NOTE.drawingTags)]);
    expect(none.notSought).toHaveLength(10);
    expect(none.counts.schedules).toEqual({ sought: 0, missing: 0, found: 0, extra: 0 });
    expect(none.counts.drawings.missing + none.counts.drawings.found).toBe(0);
    expect(none.drawings.extra).toEqual([]);
  });

  it("lists the zone drawings and pages not read, whose tags show as missing", () => {
    const unread: DrawingRead = {
      ...drawing([]),
      documentId: "unread",
      label: "PLN-DES-102 A",
      reading: null,
    };
    const blank = drawing(["VED-21"]);
    const withBlank: DrawingRead = {
      ...blank,
      documentId: "blank",
      reading: blank.reading && {
        ...blank.reading,
        pages: [...blank.reading.pages, { page: 2, source: "unreadable", reason: "no_text" }],
      },
    };
    const p = reconcileSmoke(zones, pattern, schedules, [
      drawing(SMOKE_NOTE.drawingTags),
      unread,
      withBlank,
    ]);
    expect(p.drawings.notRead).toEqual([{ documentId: "unread", drawing: "PLN-DES-102 A" }]);
    expect(p.drawings.unreadable.map((u) => [u.documentId, u.page, u.reason])).toEqual([
      ["blank", 2, "no_text"],
    ]);
    expect(p.counts.drawings).toMatchObject({
      drawings: 3,
      read: 2,
      notRead: 1,
      pagesUnreadable: 1,
    });
    expect(p.drawings.missing.map((i) => i.tag)).toEqual(["OAA-21"]);
  });

  it("counts a tag written twice in a zone once", () => {
    const twice: Zone[] = [
      { ...(zones[0] as Zone), fans: ["VED-11"], devices: ["VED-11", "VDF-11"] },
    ];
    const r2 = reconcileSmoke(twice, pattern, schedules, []);
    expect(r2.counts).toMatchObject({ items: 2, notSought: 0 });
  });

  it("reads a tag the pattern writes another way as the same item", () => {
    const spaced = { ...pattern, separators: ["-", " "] };
    const one: Zone[] = [{ ...(zones[0] as Zone), fans: ["VED 11"], devices: [] }];
    const r2 = reconcileSmoke(one, spaced, listing("VED-11 ventilateur", "dpgf"), []);
    expect(r2.counts.schedules).toMatchObject({ sought: 1, missing: 0, found: 1 });
  });
});
