import { beforeAll, describe, expect, it } from "vitest";
import { loadsOverview } from "@/lib/loads/loads.server";
import type { Db } from "./helpers";
import { type LoadsProject, loadsProject } from "./loads-setup";
import { must } from "./register-setup";

// R100, part 1, on a fabricated project: an HVAC note stating the powers of its equipment and a
// power balance note of an electrical power package. Each planted gap (stated and not in the
// balance, powers that differ, a balance tag on no line, a tag the pattern cannot read) is listed
// with its sources and no other; the counts are the lists' lengths; nothing is a check result;
// a limited account reads its packages only and a design office nothing (R11).

let t: LoadsProject;

beforeAll(async () => {
  t = await loadsProject();
}, 300_000);

describe("R100 electrical loads between trades", () => {
  it("lists each planted gap with both sources and no other; counts are the lists", async () => {
    const o = await loadsOverview(t.owner.db, t.projectId);
    const r = o.reconciliation;
    if (!r) throw new Error("no reconciliation");
    expect(r.balanceRead).toBe(true);
    expect(r.stated_not_in_balance.map((e) => [e.tag, e.fireSafety])).toEqual([
      ["VEX-03", false],
      ["VEX-04", true],
    ]);
    expect(r.stated_not_in_balance[0]?.stated.map((s) => [s.origin, s.passage])).toEqual([
      ["note", "VEX-03 puissance absorbée 0,75 kW"],
    ]);
    // The note's power and the datasheet's validated value, each against the balance; never the
    // subtotal, the heating capacity or the rejected input.
    expect(
      r.powers_differ.map((p) => [
        p.equipment.tag,
        p.stated.origin,
        p.stated.value,
        p.balance.value,
        p.balance.document,
      ]),
    ).toEqual([
      ["VEX-02", "note", "1.1", "1.5", "NDC-ELE-BIL A"],
      ["VEX-02", "datasheet", "0,55", "1.5", "NDC-ELE-BIL A"],
    ]);
    expect(r.balance_not_on_list.map((b) => [b.tag, b.item.passage])).toEqual([
      ["DSF-09", "Départ DSF-09 : 3 kW"],
    ]);
    expect(r.not_sought.map((e) => e.tag)).toEqual(["PAC-01"]);
    expect(r.counts).toEqual({
      stating: 5,
      found: 2,
      sameValue: 1,
      notCompared: 0,
      notElectrical: 1,
      balanceItems: 6,
      balanceTagged: 5,
    });
    // Nothing of it is a check result.
    const results = await must(
      t.owner.db.from("displayed_check_result").select("id").eq("project_id", t.projectId),
    );
    expect(results).toEqual([]);
  });

  it("is read by our accounts within their packages, never by a design office (R11)", async () => {
    // The account limited to CVC reads no power balance: nothing is looked for in it, nothing is
    // listed missing from it.
    const limited = (await loadsOverview(t.limited.db, t.projectId)).reconciliation;
    expect(limited?.balanceRead).toBe(false);
    expect(limited?.stated_not_in_balance).toEqual([]);
    expect(limited?.balance_not_on_list).toEqual([]);
    expect(limited?.powers_differ).toEqual([]);
    expect(limited?.not_sought.map((e) => e.tag)).toEqual(["PAC-01"]);
    expect(limited?.counts).toMatchObject({ found: 0, balanceItems: 0 });
    // The account limited to CVC and ELE reads the balance but not the lines of DES or SMK: VEX-07
    // is on no line it reads, VEX-04 states nothing it reads.
    const both = (await loadsOverview(t.both.db, t.projectId)).reconciliation;
    expect(both?.balanceRead).toBe(true);
    expect(both?.stated_not_in_balance.map((e) => e.tag)).toEqual(["VEX-03"]);
    expect(both?.balance_not_on_list.map((b) => b.tag)).toEqual(["DSF-09", "VEX-07"]);
    expect(both?.powers_differ.map((p) => p.stated.value)).toEqual(["1.1", "0,55"]);
    const office = await loadsOverview(t.office.db, t.projectId);
    expect(office.external).toBe(true);
    expect(office.reconciliation).toBeNull();
  });

  it("takes feedback on a listed item the caller reads, and refuses one it does not", async () => {
    const o = await loadsOverview(t.owner.db, t.projectId);
    const pair = o.reconciliation?.powers_differ[0];
    const extra = o.reconciliation?.balance_not_on_list[0];
    if (!pair || !extra) throw new Error("no items");
    const send = (db: Db, anchor: string, list: string, tag: string | null, zone: string | null) =>
      db.rpc("send_loads_feedback", {
        p_anchor_id: anchor,
        p_locator: { list, tag, zone_id: zone },
        p_category: "wrong",
      });
    await must(send(t.owner.db, pair.equipment.id, "powers_differ", "VEX-02", pair.balance.id));
    await must(send(t.owner.db, extra.item.id, "balance_not_on_list", "DSF-09", null));
    await must(send(t.owner.db, t.projectId, "stated_not_in_balance", null, null));
    // Another tag than the equipment's, a balance item that names a listed tag, an external.
    expect(
      (await send(t.owner.db, pair.equipment.id, "powers_differ", "CTA-01", pair.balance.id)).error
        ?.code,
    ).toBe("42501");
    expect(
      (await send(t.owner.db, extra.item.id, "balance_not_on_list", "CTA-01", null)).error?.code,
    ).toBe("42501");
    expect(
      (await send(t.office.db, pair.equipment.id, "not_sought", "VEX-02", null)).error?.code,
    ).toBe("42501");
    // VEX-07 is on a line the owner reads, not on one the account limited to CVC and ELE reads.
    const vex07 = (
      await loadsOverview(t.both.db, t.projectId)
    ).reconciliation?.balance_not_on_list.find((b) => b.tag === "VEX-07");
    if (!vex07) throw new Error("no VEX-07");
    expect(
      (await send(t.owner.db, vex07.item.id, "balance_not_on_list", "VEX-07", null)).error?.code,
    ).toBe("42501");
    await must(send(t.both.db, vex07.item.id, "balance_not_on_list", "VEX-07", null));
    // A tag written in lower case is the same tag.
    await must(send(t.owner.db, pair.equipment.id, "not_sought", "vex-02", null));
    // The tags not looked for are reported as a whole by an account reading no power balance; the
    // balance side is not.
    await must(send(t.limited.db, t.projectId, "not_sought", null, null));
    expect(
      (await send(t.limited.db, t.projectId, "stated_not_in_balance", null, null)).error?.code,
    ).toBe("42501");
    // The limited account does not read the balance note of ELE.
    expect(
      (await send(t.limited.db, pair.equipment.id, "powers_differ", "VEX-02", pair.balance.id))
        .error?.code,
    ).toBe("42501");
    const rows = await must(
      t.owner.db
        .from("feedback")
        .select("subject_kind, subject_key, detail")
        .eq("project_id", t.projectId)
        .eq("subject_kind", "load_reconciliation_item"),
    );
    expect(rows.map((r) => (r.detail as { list: string }).list).sort()).toEqual([
      "balance_not_on_list",
      "balance_not_on_list",
      "not_sought",
      "not_sought",
      "powers_differ",
      "stated_not_in_balance",
    ]);
    expect(new Set(rows.map((r) => r.subject_key))).toEqual(
      new Set(["trade_loads_reconciliation"]),
    );
  });
});
