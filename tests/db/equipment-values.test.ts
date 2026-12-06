import { beforeAll, describe, expect, it } from "vitest";
import { runComparison } from "@/lib/datasheet/compare.server";
import { equipmentOverview } from "@/lib/equipment/equipment.server";
import { SimulatedModel } from "@/lib/llm";
import { type EquipmentProject, equipmentProject } from "./equipment-setup";

// A tag clicked on the P&ID opens its datasheet with a value read on it highlighted (mockup of
// R22b, 1.2 audit): the values of the latest comparison, each with the passage it was read from.

let t: EquipmentProject;
beforeAll(async () => {
  t = await equipmentProject();
}, 300_000);

describe("datasheet values of an equipment line", () => {
  it("lists what the latest comparison read, each passage taken from its fragment", async () => {
    const before = await equipmentOverview(t.owner.db, t.projectId);
    const withSheet = before.lines.find((l) => l.datasheet?.entryId === t.entries.dsCta);
    if (!withSheet?.datasheet) throw new Error("the fixture has no line with the CTA datasheet");
    expect(withSheet.datasheet.values).toEqual([]);

    const compared = await runComparison(t.owner.db, new SimulatedModel(), t.docs.dsCta);
    expect(compared.error).toBeNull();
    const after = await equipmentOverview(t.owner.db, t.projectId);
    const line = after.lines.find((l) => l.id === withSheet.id);
    const values = line?.datasheet?.values ?? [];
    expect(values.length).toBeGreaterThan(0);
    for (const v of values) {
      const fragment = await t.owner.db
        .from("fragment")
        .select("text, document_id")
        .eq("id", v.fragmentId)
        .single();
      expect(fragment.data?.document_id).toBe(t.docs.dsCta);
      expect(fragment.data?.text).toContain(v.passage);
    }
  });
});
