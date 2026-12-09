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
    expect(r.stated_not_in_balance.map((e) => e.tag)).toEqual(["VEX-03"]);
    expect(r.stated_not_in_balance[0]?.stated.map((s) => [s.origin, s.passage])).toEqual([
      ["note", "VEX-03 puissance absorbée 0,75 kW"],
    ]);
    expect(
      r.powers_differ.map((p) => [
        p.equipment.tag,
        p.stated.value,
        p.balance.value,
        p.balance.document,
      ]),
    ).toEqual([["VEX-02", "1.1", "1.5", "NDC-ELE-BIL A"]]);
    expect(r.balance_not_on_list.map((b) => [b.tag, b.item.passage])).toEqual([
      ["DSF-09", "Départ DSF-09 : 3 kW"],
    ]);
    expect(r.not_sought.map((e) => e.tag)).toEqual(["PAC-01"]);
    expect(r.counts).toMatchObject({
      stating: 4,
      found: 2,
      sameValue: 1,
      balanceItems: 4,
      balanceTagged: 3,
    });
    // Nothing of it is a check result.
    const results = await must(
      t.owner.db.from("displayed_check_result").select("id").eq("project_id", t.projectId),
    );
    expect(results).toEqual([]);
  });

  it("is read by our accounts within their packages, never by a design office (R11)", async () => {
    // The limited account reads CVC only: not the balance note of ELE, so every stating line of
    // CVC is unfound, none differs, and no balance tag is listed.
    const limited = (await loadsOverview(t.limited.db, t.projectId)).reconciliation;
    expect(limited?.balance_not_on_list).toEqual([]);
    expect(limited?.powers_differ).toEqual([]);
    expect(limited?.counts.balanceItems).toBe(0);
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
      "powers_differ",
      "stated_not_in_balance",
    ]);
    expect(new Set(rows.map((r) => r.subject_key))).toEqual(
      new Set(["trade_loads_reconciliation"]),
    );
  });
});
