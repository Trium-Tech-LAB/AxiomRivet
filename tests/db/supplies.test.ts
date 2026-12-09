import { beforeAll, describe, expect, it } from "vitest";
import { parisToday } from "@/lib/register/rank";
import { addDays, steeringAlerts, steeringLists } from "@/lib/steering/build";
import { readSteeringInput } from "@/lib/steering/steering.server";
import { supplyLists } from "@/lib/supplies/build";
import { readSupplies } from "@/lib/supplies/supplies.server";
import { type EquipmentProject, equipmentProject } from "./equipment-setup";
import { type Db, ownerSql } from "./helpers";
import { must } from "./register-setup";

// R98: long-lead supplies. Written by a person of ours within the line's work package, as
// inserted rows, the latest in force; the two derived days with the source of the durations; an
// order date takes a line out of both lists; the steering figures and alert are those lists; the
// table holds three dates and a number of weeks, never an amount or a supplier; a limited account
// reads its packages only and a design office nothing (R11).

const PERMISSION_DENIED = "42501";
const code = (r: { error: { code?: string } | null }) => r.error?.code;

let t: EquipmentProject;
const today = parisToday();

const record = (
  db: Db,
  equipmentId: string,
  neededOn: string,
  leadWeeks: number,
  orderedOn?: string,
) =>
  db.rpc("record_equipment_supply", {
    p_equipment_id: equipmentId,
    p_needed_on: neededOn,
    p_lead_weeks: leadWeeks,
    p_ordered_on: orderedOn,
  });

const ids = (list: { equipmentId: string }[]) => list.map((s) => s.equipmentId).sort();

beforeAll(async () => {
  t = await equipmentProject();
  await must(
    t.owner.db.rpc("set_project_duration", {
      p_project_id: t.projectId,
      p_duration: "client_review",
      p_days: 21,
    }),
  );
}, 300_000);

describe("R98 supplies", () => {
  it("are written by a person of ours within the line's package, never directly", async () => {
    const cta = t.equipment["CTA-01/CVC"];
    // biome-ignore lint/suspicious/noExplicitAny: the new table, by name.
    const direct = await (t.owner.db as any)
      .from("equipment_supply")
      .insert({ project_id: t.projectId, equipment_id: cta, needed_on: today, lead_weeks: 2 });
    expect(code(direct)).toBe(PERMISSION_DENIED);
    const needed = addDays(today, 30);
    expect(code(await record(t.office.db, cta, needed, 2))).toBe(PERMISSION_DENIED);
    expect(code(await record(t.outsider.db, cta, needed, 2))).toBe(PERMISSION_DENIED);
    expect(code(await record(t.limited.db, t.equipment["CTA-01/DES"], needed, 2))).toBe(
      PERMISSION_DENIED,
    );
    // An order in the future, a lead time out of bounds.
    expect(code(await record(t.owner.db, cta, needed, 2, addDays(today, 1)))).toBe("AR220");
    expect(code(await record(t.owner.db, cta, needed, 0))).toBe("23514");
    expect(code(await record(t.owner.db, cta, needed, 261))).toBe("23514");
    // The limited account within its package.
    expect(code(await record(t.limited.db, cta, needed, 2))).toBeUndefined();
    // Inserted rows only.
    expect(() =>
      ownerSql(
        `update public.equipment_supply set lead_weeks = 3 where project_id = '${t.projectId}'`,
      ),
    ).toThrow();
    expect(() =>
      ownerSql(`delete from public.equipment_supply where project_id = '${t.projectId}'`),
    ).toThrow();
    expect(
      ownerSql(
        `select string_agg(lead_weeks::text, ',') from public.equipment_supply where project_id = '${t.projectId}'`,
      ),
    ).toBe("2");
  });

  it("derive the two days, list a late and a soon line, and an order date leaves both", async () => {
    const cta = t.equipment["CTA-01/CVC"];
    const vex = t.equipment["VEX-02/CVC"];
    const des = t.equipment["CTA-01/DES"];
    // CTA-01: latest day to order 3 days ago (late). VEX-02: in 2 days (soon, datasheet not
    // approved). DES: in 40 days (neither).
    await must(record(t.owner.db, cta, addDays(today, 4 * 7 - 3), 4));
    await must(record(t.owner.db, vex, addDays(today, 6 * 7 + 2), 6));
    await must(record(t.owner.db, des, addDays(today, 2 * 7 + 40), 2));
    const supplies = await readSupplies(t.owner.db, t.projectId);
    const of = (id: string) => supplies.find((s) => s.equipmentId === id);
    expect(of(cta)?.latestOrderOn).toBe(addDays(today, -3));
    // The project's review duration (21 days, entered), no resubmission margin set.
    expect(of(vex)?.latestSend).toMatchObject({
      on: addDays(today, 2 - 21),
      reviewDays: 21,
      reviewLevel: "entered",
      marginDays: 0,
      missing: ["resubmission_margin"],
    });
    expect(of(vex)?.datasheet).toMatchObject({ entryId: t.entries.dsVex, approved: false });
    const lists = supplyLists(supplies, today, 7);
    expect(ids(lists.order_late)).toEqual([cta]);
    expect(ids(lists.to_order_soon)).toEqual([vex]);

    // The steering view lists the same lines, and the alert names the late one.
    const input = await readSteeringInput(t.owner.db, t.projectId, today);
    if (!input) throw new Error("no steering");
    const steering = steeringLists(input);
    expect(steering.supplies_order_late.map((i) => i.id)).toEqual([cta]);
    expect(steering.supplies_to_order_soon.map((i) => i.id)).toEqual([vex]);
    expect(
      steeringAlerts(input)
        .filter((a) => a.alert === "supply_order_late")
        .map((a) => a.id),
    ).toEqual([cta]);

    // An order date, as a new row: both leave their list; the earlier rows stay readable.
    await must(record(t.owner.db, cta, addDays(today, 4 * 7 - 3), 4, today));
    await must(record(t.owner.db, vex, addDays(today, 6 * 7 + 2), 6, addDays(today, -1)));
    const after = supplyLists(await readSupplies(t.owner.db, t.projectId), today, 7);
    expect(after.order_late).toEqual([]);
    expect(after.to_order_soon).toEqual([]);
    const history = await must(
      t.owner.db.from("equipment_supply").select("id").eq("equipment_id", cta),
    );
    expect(history.length).toBe(3);
  });

  it("are read by our accounts within their packages, never by a design office (R11)", async () => {
    const all = ids(await readSupplies(t.owner.db, t.projectId));
    expect(all).toEqual(Object.values(t.equipment).sort());
    // The limited account: its package CVC only.
    expect(ids(await readSupplies(t.limited.db, t.projectId))).toEqual(
      [t.equipment["CTA-01/CVC"], t.equipment["VEX-02/CVC"]].sort(),
    );
    const des = await must(
      t.limited.db
        .from("equipment_supply")
        .select("id")
        .eq("equipment_id", t.equipment["CTA-01/DES"]),
    );
    expect(des).toEqual([]);
    for (const db of [t.office.db, t.outsider.db]) {
      expect(await must(db.from("equipment_supply").select("id"))).toEqual([]);
      expect(await readSupplies(db, t.projectId)).toEqual([]);
    }
  });

  it("hold three dates and a number of weeks: no amount, price or supplier column", () => {
    expect(
      ownerSql(`select string_agg(column_name, ',' order by ordinal_position)
        from information_schema.columns
        where table_schema = 'public' and table_name = 'equipment_supply'`),
    ).toBe("id,seq,project_id,equipment_id,needed_on,lead_weeks,ordered_on,author_id,created_at");
    expect(
      ownerSql(`select count(*) from information_schema.parameters
        where specific_schema = 'public' and specific_name like 'record_equipment_supply%'
          and parameter_name ~ '(amount|price|cost|supplier|vendor|order_number|document)'`),
    ).toBe("0");
  });
});
