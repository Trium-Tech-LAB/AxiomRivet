// R54 (Done when): on the fabricated lighting note, the emergency lighting units of each room or
// route are reconciled with the schedules and, when switched on and read, the drawings: each
// planted missing or extra unit listed with its source, each list counted by its length, a unit
// found counted and never listed; each entry guarded (the note of an electrical power package, an
// exact passage, the tags), insert-only; a design office reads and enters nothing; an item is
// reported through send_item_feedback, checked against the zone of the note that lists it.
import { beforeAll, describe, expect, it } from "vitest";
import { lightingOverview } from "@/lib/lighting/lighting.server";
import { LIGHTING_NOTE } from "../fixtures/lighting";
import { ok } from "./checks-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import {
  enterLightingZones,
  type LightingProject,
  lightingProject,
  readLightingDrawing,
} from "./lighting-setup";
import { cite } from "./smoke-setup";

let t: LightingProject;
let db: Db;

beforeAll(async () => {
  t = await lightingProject();
  db = t.owner.db;
}, 300_000);

const record = (client: Db, over: Record<string, unknown> = {}) =>
  client.rpc("record_lighting_zone", {
    p_document_id: t.docs.note,
    p_zone: "H-9",
    p_units: ["BAES-91"],
    ...over,
  } as never);

const line = (i: { zone: string; kind: string; tag: string }) => ({
  zone: i.zone,
  kind: i.kind,
  tag: i.tag,
});
const e = LIGHTING_NOTE.expected;

describe("emergency lighting reconciliation (R54)", () => {
  it("lists each planted missing and extra unit with its source, drawings only when switched on", async () => {
    await enterLightingZones(db, t.docs.note);
    const off = await lightingOverview(db, t.projectId);
    expect(off.zones.map((z) => z.zone)).toEqual(["C-2", "H-1"]);
    expect(off.reconciliation?.counts.drawings).toMatchObject({ switchedOn: false, sought: 0 });
    expect(off.reconciliation?.schedules.missing.map(line)).toEqual(e.schedules.missing);
    await readLightingDrawing(db, t);
    const r = (await lightingOverview(db, t.projectId, true)).reconciliation;
    if (!r) throw new Error("no reconciliation");
    expect(r.schedules.missing.map(line)).toEqual(e.schedules.missing);
    expect(r.schedules.extra.map((l) => ({ tag: l.tag, kinds: l.kinds }))).toEqual(
      e.schedules.extra,
    );
    expect(r.drawings.missing.map(line)).toEqual(e.drawings.missing);
    expect(r.drawings.extra.map((o) => ({ tag: o.tag, kinds: o.kinds }))).toEqual(e.drawings.extra);
    expect(r.notSought.map(line)).toEqual(e.notSought);
    // A gap carries its zone, never the zone's units found (BAES-01 is in every source).
    expect(JSON.stringify([r.schedules.missing, r.drawings.missing, r.notSought])).not.toContain(
      "BAES-01",
    );
    for (const i of [...r.schedules.missing, ...r.drawings.missing]) {
      expect(i.documentId).toBe(t.docs.note);
      const fragment = ok(await db.from("fragment").select("text").eq("id", i.fragmentId).single());
      expect(fragment.text).toContain(i.passage);
    }
    for (const l of r.schedules.extra) expect(l.documentId).toBe(t.docs.dpgf);
    for (const o of r.drawings.extra) expect([o.documentId, o.page]).toEqual([t.docs.drawing, 1]);
    expect(r.counts).toMatchObject({
      zones: 2,
      items: 6,
      notSought: 1,
      schedules: { sought: 5, missing: 1, found: 4, extra: 1 },
      drawings: { on: true, sought: 5, missing: 1, found: 4, extra: 1 },
    });
  });

  it("guards each entry: the note of an electrical package, its passage, the tags; insert-only", async () => {
    const hall = await cite(db, t.docs.note, "Hall H-1 : blocs");
    const cited = { p_fragment_id: hall.fragmentId, p_passage: hall.passage };
    const code = async (over: Record<string, unknown>) =>
      (await record(db, { ...cited, ...over })).error?.code;
    expect(await code({ p_passage: "Hall H-9 : blocs" })).toBe("AR071");
    const cvc = ok(
      await db
        .from("fragment")
        .select("id, text")
        .eq("document_id", t.docs.noteCvc)
        .limit(1)
        .single(),
    );
    expect(
      await code({
        p_document_id: t.docs.noteCvc,
        p_fragment_id: cvc.id,
        p_passage: cvc.text.slice(0, 10),
      }),
    ).toBe("AR071");
    expect(await code({ p_units: ["baes 91"] })).toBe("23514");
    expect(await code({ p_units: ["BAES-91", "BAES-91"] })).toBe("23514");
    expect(await code({ p_units: [] })).toBe("23514");
    expect(await code({ p_units: [["BAES-91", "BAES-92"]] })).toBe("23514");
    // A fragment of another document, even holding the same words.
    const other = ok(
      await db.from("fragment").select("id").eq("document_id", t.docs.noteCvc).limit(1).single(),
    );
    expect(await code({ p_fragment_id: other.id })).toBe("AR071");
    expect(await code({ p_withdrawn: true })).toBe("23514");
    ok(await record(db, cited));
    ok(await record(db, { ...cited, p_units: ["BAES-92"] }));
    let zones = (await lightingOverview(db, t.projectId)).zones;
    expect(zones.filter((z) => z.zone === "H-9").map((z) => z.units)).toEqual([["BAES-92"]]);
    ok(await record(db, { p_zone: " h-9 ", p_units: [], p_withdrawn: true }));
    zones = (await lightingOverview(db, t.projectId)).zones;
    expect(zones.map((z) => z.zone)).toEqual(["C-2", "H-1"]);
    expect(() => ownerSql("update public.lighting_zone set zone = 'X'")).toThrow();
    expect(() => ownerSql("delete from public.lighting_zone")).toThrow();
  });

  it("lets our account of the package read and enter; a design office reads and enters nothing", async () => {
    const limited = await lightingOverview(t.limited.db, t.projectId);
    expect(limited.canEnter).toBe(true);
    expect(limited.zones.map((z) => z.zone)).toEqual(["C-2", "H-1"]);
    const office = await lightingOverview(t.office.db, t.projectId);
    expect([office.external, office.canEnter, office.zones, office.reconciliation]).toEqual([
      true,
      false,
      [],
      null,
    ]);
    expect((await t.office.db.from("lighting_zone").select("id")).data ?? []).toEqual([]);
    const hall = await cite(db, t.docs.note, "Hall H-1 : blocs");
    const refused = await record(t.office.db, {
      p_zone: "H-1",
      p_fragment_id: hall.fragmentId,
      p_passage: hall.passage,
    });
    expect(refused.error?.code).toBe("42501");
    // An account of ours limited to the HVAC package reads and enters nothing of the CFO note.
    const hvac = await newUser();
    const internal = ok(
      await db
        .from("party")
        .select("id")
        .eq("project_id", t.projectId)
        .eq("kind", "internal")
        .single(),
    );
    ok(
      await db.rpc("add_party_member", {
        p_party_id: internal.id,
        p_email: hvac.email,
        p_work_package_ids: [t.wp.CVC],
      }),
    );
    ok(
      await db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: hvac.email,
        p_role: "checker",
      }),
    );
    expect((await hvac.db.from("lighting_zone").select("id")).data ?? []).toEqual([]);
    expect(
      (
        await record(hvac.db, {
          p_zone: "H-1",
          p_fragment_id: hall.fragmentId,
          p_passage: hall.passage,
        })
      ).error?.code,
    ).toBe("42501");
  });

  it("takes a report on a possible gap, checked against the zone that lists it, never through send_feedback", async () => {
    const zones = (await lightingOverview(db, t.projectId)).zones;
    const hall = zones.find((z) => z.zone === "H-1");
    if (!hall) throw new Error("no zone H-1");
    const send = (client: Db, anchor: string, locator: Record<string, string | null>) =>
      client.rpc("send_item_feedback", {
        p_subject_kind: "lighting_reconciliation_item",
        p_anchor_id: anchor,
        p_locator: locator,
        p_category: "wrong",
      });
    const id = ok(
      await send(t.limited.db, t.docs.note, {
        list: "schedules_missing",
        tag: "BAES-02",
        zone_id: hall.id,
      }),
    );
    const row = ok(
      await serviceClient()
        .from("feedback")
        .select("subject_kind, subject_key, detail")
        .eq("id", id)
        .single(),
    );
    expect(row).toEqual({
      subject_kind: "lighting_reconciliation_item",
      subject_key: "lighting_reconciliation",
      detail: {
        list: "schedules_missing",
        tag: "BAES-02",
        zone_id: hall.id,
        anchor_id: t.docs.note,
      },
    });
    // A whole list, on the project.
    ok(await send(db, t.projectId, { list: "drawings_missing", tag: null, zone_id: null }));
    const refused = await Promise.all([
      // A tag the zone does not list; a smoke control item of a lighting zone.
      send(db, t.docs.note, { list: "schedules_missing", tag: "BAES-11", zone_id: hall.id }),
      db.rpc("send_item_feedback", {
        p_subject_kind: "smoke_reconciliation_item",
        p_anchor_id: t.docs.note,
        p_locator: { list: "schedules_missing", tag: "BAES-02", zone_id: hall.id },
        p_category: "wrong",
      }),
      // A design office reads no note of ours; the stored path takes no computed result.
      send(t.office.db, t.docs.note, {
        list: "schedules_missing",
        tag: "BAES-02",
        zone_id: hall.id,
      }),
      db.rpc("send_feedback", {
        p_subject_kind: "lighting_reconciliation_item",
        p_subject_id: t.docs.note,
        p_category: "wrong",
      }),
    ]);
    for (const r of refused) expect(r.error?.code).toBe("42501");
    // An extra on a listing of the package, or common to all, is taken; on a document of another
    // trade it is not, nor is a whole list on a project without an electrical power package.
    ok(await send(db, t.docs.dpgf, { list: "schedules_extra", tag: "BAES-21", zone_id: null }));
    ok(await send(db, t.docs.schedule, { list: "schedules_extra", tag: "BAES-21", zone_id: null }));
    expect(
      (await send(db, t.docs.noteCvc, { list: "schedules_extra", tag: "BAES-21", zone_id: null }))
        .error?.code,
    ).toBe("42501");
    const { id: hvacOnly } = ok(
      await db.from("project").insert({ name: "HVAC only" }).select("id").single(),
    );
    ok(
      await db.rpc("create_work_package", {
        p_project_id: hvacOnly,
        p_code: "CVC",
        p_name: "Lot CVC",
        p_trade: "hvac",
      }),
    );
    expect(
      (await send(db, hvacOnly, { list: "drawings_missing", tag: null, zone_id: null })).error
        ?.code,
    ).toBe("42501");
  });
});
