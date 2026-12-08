// R61 (Done when): on a fabricated correspondence table of the fire safety system and the
// fabricated smoke control note of R27, each planted gap is listed with both sources (a smoke
// zone no row names, a safety zone that is no smoke zone, a smoke item the table does not
// operate, a smoke item operated in another zone), every count the length of its list, an item
// found counted and never listed; each row guarded (a document of a low-current package, an
// exact passage, the zones and tags), insert-only; a design office reads and enters nothing; a
// possible gap is reported through send_fire_detection_feedback, checked against what lists it.
import { beforeAll, describe, expect, it } from "vitest";
import { fireDetectionOverview } from "@/lib/fire-detection/fire-detection.server";
import { ok } from "./checks-setup";
import {
  enterRows,
  type FireDetectionProject,
  fireDetectionProject,
  ROWS,
  recordRow,
} from "./fire-detection-setup";
import { type Db, ownerSql, serviceClient } from "./helpers";
import { cite, enterZones } from "./smoke-setup";

let t: FireDetectionProject;
let db: Db;
let table: string;
let lowCurrent: FireDetectionProject["lowCurrent"];

beforeAll(async () => {
  t = await fireDetectionProject();
  db = t.owner.db;
  table = t.table;
  lowCurrent = t.lowCurrent;
}, 300_000);

const record = (client: Db, over: Record<string, unknown> = {}) => recordRow(client, table, over);

describe("fire safety system correspondence against smoke control (R61)", () => {
  it("lists each planted gap with both sources; an item found is counted, never listed", async () => {
    await enterZones(db, t.docs.note);
    await enterRows(lowCurrent.db, table);
    const o = await fireDetectionOverview(db, t.projectId);
    expect(o.canEnter).toBe(true);
    expect(o.tables.map((x) => x.id)).toEqual([table]);
    expect(o.rows.map((r) => [r.safetyZone, r.detectionZones, r.devices])).toEqual(
      // Sorted by table, then safety zone.
      [ROWS[2], ROWS[0], ROWS[1]].map((r) => [r?.zone, r?.detection, r?.devices]),
    );
    const r = o.reconciliation;
    if (!r) throw new Error("no reconciliation");
    expect(r.smokeZoneWithoutRow.map((z) => [z.zone, z.documentId])).toEqual([
      ["ES-1", t.docs.note],
    ]);
    expect(r.rowZoneNotSmoke.map((x) => [x.safetyZone, x.documentId])).toEqual([["CF-3", table]]);
    expect(r.smokeItemNotOperated.map((i) => [i.zone, i.kind, i.tag, i.documentId])).toEqual([
      ["ZD-1", "device", "VDF-12", t.docs.note],
    ]);
    expect(r.operatedItemNotInZone.map((i) => [i.safetyZone, i.tag, i.documentId])).toEqual([
      ["ZD-1", "VDF-13", table],
    ]);
    // Both sources of every gap: the passage of the table and of the note, each in its fragment.
    for (const i of r.smokeItemNotOperated) {
      expect(i.rows.map((x) => x.documentId)).toEqual([table]);
      const f = ok(await db.from("fragment").select("text").eq("id", i.fragmentId).single());
      expect(f.text).toContain(i.passage);
    }
    for (const i of [...r.rowZoneNotSmoke, ...r.operatedItemNotInZone]) {
      const f = ok(await db.from("fragment").select("text").eq("id", i.fragmentId).single());
      expect(f.text).toContain(i.passage);
    }
    // A gap carries its zone, never the items found (VED-11 is operated in its zone).
    expect(JSON.stringify(r.smokeItemNotOperated.map((i) => i.tag))).not.toContain("VED-11");
    expect(r.counts).toMatchObject({
      rows: 3,
      smokeZones: 3,
      zones: { smokeZoneWithoutRow: 1, rowZoneNotSmoke: 1, matched: 2 },
      devices: { compared: 7, smokeItemNotOperated: 1, found: 6, operatedItemNotInZone: 1 },
    });
    // The operated devices against the schedules (the DPGF of the smoke package is not in scope:
    // only listings of a low-current package or common to every package are compared).
    expect(r.tags.counts.drawings).toMatchObject({ switchedOn: false });
  });

  it("guards each row: a document of a low-current package, its passage, zones and tags; insert-only", async () => {
    const line = await cite(db, table, "ZS ZD-2 : ZDI-3");
    const cited = { p_fragment_id: line.fragmentId, p_passage: line.passage };
    const code = async (client: Db, over: Record<string, unknown>) =>
      (await record(client, { ...cited, ...over })).error?.code;
    expect(await code(db, { p_passage: "ZS ZD-9 : ZDI-3" })).toBe("AR071");
    // The smoke control note is no low-current document.
    const note = await cite(db, t.docs.note, "Zone ZD-1 : ventilateur");
    expect(
      await code(db, {
        p_document_id: t.docs.note,
        p_fragment_id: note.fragmentId,
        p_passage: note.passage,
      }),
    ).toBe("AR071");
    // A fragment of another document, even holding words of the table.
    expect(await code(db, { p_fragment_id: note.fragmentId })).toBe("AR071");
    expect(await code(db, { p_devices: ["vdf 91"] })).toBe("23514");
    expect(await code(db, { p_devices: ["VDF-91", "VDF-91"] })).toBe("23514");
    expect(await code(db, { p_devices: [] })).toBe("23514");
    expect(await code(db, { p_devices: [["VDF-91", "VDF-92"]] })).toBe("23514");
    expect(await code(db, { p_detection_zones: ["ZDI-1", "ZDI-1"] })).toBe("23514");
    expect(await code(db, { p_detection_zones: [" ZDI-1"] })).toBe("23514");
    expect(await code(db, { p_withdrawn: true })).toBe("23514");
    // Stored with its spaces collapsed: a correction written "zd  9" replaces "ZD 9 ".
    const first = ok(await record(db, { ...cited, p_safety_zone: "ZD  9 " }));
    ok(await record(db, { ...cited, p_safety_zone: "zd 9", p_devices: ["VDF-93"] }));
    let current = (await fireDetectionOverview(db, t.projectId)).rows;
    expect(
      current.filter((r) => r.safetyZone.toLowerCase() === "zd 9").map((r) => r.devices),
    ).toEqual([["VDF-93"]]);
    // A report on the replaced row is refused: it is no longer listed.
    expect(
      (
        await db.rpc("send_fire_detection_feedback", {
          p_anchor_id: table,
          p_locator: { list: "operated_item_not_in_zone", tag: "VDF-91", zone_id: first },
          p_category: "wrong",
        })
      ).error?.code,
    ).toBe("42501");
    ok(
      await record(db, {
        p_safety_zone: "ZD 9",
        p_detection_zones: [],
        p_devices: [],
        p_withdrawn: true,
      }),
    );
    current = (await fireDetectionOverview(db, t.projectId)).rows;
    expect(current.map((r) => r.safetyZone)).toEqual(["CF-3", "ZD-1", "ZD-2"]);
    ok(await record(db, cited));
    ok(await record(db, { ...cited, p_devices: ["VDF-92"] }));
    let rows = (await fireDetectionOverview(db, t.projectId)).rows;
    expect(rows.filter((r) => r.safetyZone === "ZD-9").map((r) => r.devices)).toEqual([["VDF-92"]]);
    ok(
      await record(db, {
        p_safety_zone: " zd-9 ",
        p_detection_zones: [],
        p_devices: [],
        p_withdrawn: true,
      }),
    );
    rows = (await fireDetectionOverview(db, t.projectId)).rows;
    expect(rows.map((r) => r.safetyZone)).toEqual(["CF-3", "ZD-1", "ZD-2"]);
    expect(() => ownerSql("update public.correspondence_row set safety_zone = 'X'")).toThrow();
    expect(() => ownerSql("delete from public.correspondence_row")).toThrow();
  });

  it("scopes the reading: our accounts within their packages, a design office nothing", async () => {
    // Limited to the low-current package: the table, no smoke zone (said on the screen).
    const lc = await fireDetectionOverview(lowCurrent.db, t.projectId);
    expect(lc.canEnter).toBe(true);
    expect(lc.rows.map((r) => r.safetyZone)).toEqual(["CF-3", "ZD-1", "ZD-2"]);
    expect(lc.reconciliation?.counts.smokeZones).toBe(0);
    // Limited to the smoke package: the smoke zones, no table.
    const smoke = await fireDetectionOverview(t.limited.db, t.projectId);
    expect([smoke.tables, smoke.rows]).toEqual([[], []]);
    expect(smoke.reconciliation?.counts.smokeZones).toBe(3);
    const zd2 = await cite(db, table, "ZS ZD-2");
    expect(
      (await record(t.limited.db, { p_fragment_id: zd2.fragmentId, p_passage: zd2.passage })).error
        ?.code,
    ).toBe("42501");
    const office = await fireDetectionOverview(t.office.db, t.projectId);
    expect([office.external, office.canEnter, office.rows, office.reconciliation]).toEqual([
      true,
      false,
      [],
      null,
    ]);
    expect((await t.office.db.from("correspondence_row").select("id")).data ?? []).toEqual([]);
  });

  it("takes a report on a possible gap, checked against what lists it, never through send_feedback", async () => {
    const o = await fireDetectionOverview(db, t.projectId);
    const zd1 = o.rows.find((r) => r.safetyZone === "ZD-1");
    const cf3 = o.rows.find((r) => r.safetyZone === "CF-3");
    const es1 = o.reconciliation?.smokeZoneWithoutRow[0];
    const smokeZd1 = o.reconciliation?.smokeItemNotOperated[0];
    if (!zd1 || !cf3 || !es1 || !smokeZd1) throw new Error("planted gaps missing");
    const send = (client: Db, anchor: string, locator: Record<string, string | null>) =>
      client.rpc("send_fire_detection_feedback", {
        p_anchor_id: anchor,
        p_locator: locator,
        p_category: "wrong",
      });
    const accepted = [
      [table, { list: "operated_item_not_in_zone", tag: "VDF-13", zone_id: zd1.id }],
      [table, { list: "row_zone_not_smoke", tag: null, zone_id: cf3.id }],
      [t.docs.note, { list: "smoke_zone_without_row", tag: null, zone_id: es1.id }],
      [t.docs.note, { list: "smoke_item_not_operated", tag: "VDF-12", zone_id: smokeZd1.id }],
      [t.docs.note, { list: "smoke_item_not_read", tag: "VDF-12", zone_id: smokeZd1.id }],
      // A list as a whole ("missed"): anchored on the project.
      [t.projectId, { list: "smoke_item_not_operated", tag: null, zone_id: null }],
    ] as const;
    for (const [anchor, locator] of accepted) {
      const id = ok(await send(db, anchor, locator));
      const row = ok(
        await serviceClient()
          .from("feedback")
          .select("subject_kind, subject_key, detail")
          .eq("id", id)
          .single(),
      );
      expect(row).toMatchObject({
        subject_kind: "fire_detection_reconciliation_item",
        subject_key: "fire_detection_reconciliation",
        detail: { list: locator.list, tag: locator.tag, zone_id: locator.zone_id },
      });
    }
    const refused = [
      // A tag the row does not hold; a row cited as a smoke zone; no tag where one is needed.
      [table, { list: "operated_item_not_in_zone", tag: "VDF-99", zone_id: zd1.id }],
      [table, { list: "smoke_zone_without_row", tag: null, zone_id: zd1.id }],
      [table, { list: "operated_item_not_in_zone", tag: null, zone_id: zd1.id }],
      [table, { list: "row_zone_not_smoke", tag: "PCF-02", zone_id: cf3.id }],
      // A smoke zone cited with the table as anchor; an extra with a zone; an unknown list.
      [table, { list: "smoke_item_not_operated", tag: "VDF-12", zone_id: smokeZd1.id }],
      [table, { list: "schedules_extra", tag: "VED-41", zone_id: zd1.id }],
      [table, { list: "everything", tag: null, zone_id: null }],
      // The smoke note is no listing of the low-current trade.
      [t.docs.note, { list: "schedules_extra", tag: "VED-41", zone_id: null }],
    ] as const;
    for (const [anchor, locator] of refused)
      expect((await send(db, anchor, locator)).error?.code, JSON.stringify(locator)).toBe("42501");
    // A whole list needs a low-current package the caller reads (expert review of 1.5): an
    // account limited to the smoke control packages sends none.
    expect(
      (
        await send(t.limited.db, t.projectId, {
          list: "smoke_item_not_operated",
          tag: null,
          zone_id: null,
        })
      ).error?.code,
    ).toBe("42501");
    // A design office reports nothing; send_feedback takes no computed item.
    expect(
      (
        await send(t.office.db, table, {
          list: "operated_item_not_in_zone",
          tag: "VDF-13",
          zone_id: zd1.id,
        })
      ).error?.code,
    ).toBe("42501");
    const generic = await db.rpc("send_feedback", {
      p_subject_kind: "fire_detection_reconciliation_item",
      p_subject_id: table,
      p_category: "wrong",
    } as never);
    expect(generic.error).not.toBeNull();
  });
});
