import { describe, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import { LOAD_LISTS as FEEDBACK_LOAD_LISTS } from "@/lib/feedback/values";
import {
  type BalanceIn,
  type EquipmentIn,
  LOAD_LISTS,
  type PowerSource,
  reconcileLoads,
  sameValue,
  textNamesTag,
} from "@/lib/loads/reconcile";

// R100, part 1: each planted missing, extra and differing load is listed with its sources and no
// other; what is found is counted; the counts are the lengths of the lists. Fabricated inputs.

const pattern = {
  prefixes: ["CTA", "VEX", "DSF"],
  separators: ["-", " "],
  digitsMin: 2,
  digitsMax: 2,
  suffixLetters: 0,
};

const source = (id: string, value: string, unit: string, over: Partial<PowerSource> = {}) => ({
  origin: "note" as const,
  id,
  documentId: "doc",
  document: "NDC A",
  fragmentId: "f",
  passage: `${value} ${unit}`,
  value,
  unit,
  kind: (unit.toLowerCase().endsWith("va") ? "apparent_power" : "power") as PowerSource["kind"],
  ...over,
});
const equipment = (tag: string, stated: PowerSource[], over: Partial<EquipmentIn> = {}) => ({
  id: tag,
  tag,
  designation: "",
  workPackageId: "CVC",
  fireSafety: false,
  stated,
  ...over,
});
const balance = (id: string, text: string, value: string, unit = "kw"): BalanceIn => ({
  ...source(id, value, unit, { document: "BILAN A" }),
  text,
  workPackageId: "ELE",
});

const list = [
  // Found, same power written two ways (7.5 kW and 7500 W).
  equipment("CTA-01", [source("s1", "7.5", "kw")]),
  // Found, the powers differ.
  equipment("VEX-02", [source("s2", "1.1", "kw")]),
  // Stated, not in the balance.
  equipment("VEX-03", [source("s3", "0,75", "kW", { origin: "datasheet" })]),
  // A tag the pattern cannot read.
  equipment("PAC-01", [source("s4", "12", "kw")]),
  // Found, but only an apparent power in the balance: not compared.
  equipment("CTA-04", [source("s5", "3", "kw")]),
  // States nothing: never looked for, never listed.
  equipment("CTA-05", []),
];
const items = [
  balance("b1", "Départ CTA-01", "7500", "w"),
  balance("b2", "Départ VEX 02", "1.5"),
  balance("b3", "Départ DSF-09", "3"),
  balance("b4", "Départ CTA-04", "4", "kva"),
  balance("b5", "Éclairage niveau 1", "4"),
  // A balance tag on a line that states no power is on the list: not listed.
  balance("b6", "Départ CTA-05", "2"),
];
const allTags = list.map((e) => e.tag);

describe("R100 loads reconciliation", () => {
  it("lists each planted gap with its sources, and no other", () => {
    const r = reconcileLoads(list, allTags, items, pattern);
    expect(r.stated_not_in_balance.map((e) => e.tag)).toEqual(["VEX-03"]);
    expect(r.powers_differ.map((p) => [p.equipment.tag, p.stated.id, p.balance.id])).toEqual([
      ["VEX-02", "s2", "b2"],
    ]);
    expect(r.balance_not_on_list.map((b) => [b.tag, b.item.id])).toEqual([["DSF-09", "b3"]]);
    expect(r.not_sought.map((e) => e.tag)).toEqual(["PAC-01"]);
    expect(r.counts).toEqual({
      stating: 5,
      found: 3,
      sameValue: 1,
      notCompared: 1,
      balanceItems: 6,
      balanceTagged: 5,
    });
  });

  it("without a pattern reads no tag: every equipment stating a power is not looked for", () => {
    const r = reconcileLoads(list, allTags, items, null);
    expect(r.not_sought.map((e) => e.tag)).toEqual([
      "CTA-01",
      "VEX-02",
      "VEX-03",
      "PAC-01",
      "CTA-04",
    ]);
    expect([r.stated_not_in_balance, r.powers_differ, r.balance_not_on_list]).toEqual([[], [], []]);
  });

  it("compares written values exactly, never an active with an apparent power", () => {
    expect(sameValue(source("a", "7,5", "kW"), source("b", "7500", "W"))).toBe(true);
    expect(sameValue(source("a", "7.5", "kw"), source("b", "7.51", "kw"))).toBe(false);
    expect(sameValue(source("a", "7.5", "kw"), source("b", "7.5", "kva"))).toBeNull();
  });

  it("finds a line's own tag in a note's text as the database does, without the pattern", () => {
    expect(textNamesTag("PAC 01 puissance 12 kW", "PAC01")).toBe(true);
    expect(textNamesTag("Départ pac-01", "PAC01")).toBe(true);
    expect(textNamesTag("XPAC-01 et PAC-012", "PAC01")).toBe(false);
  });

  it("keeps the feedback lists in step and labels every list in both languages", () => {
    expect([...FEEDBACK_LOAD_LISTS]).toEqual([...LOAD_LISTS]);
    for (const catalog of [en, fr])
      for (const l of LOAD_LISTS) expect(catalog.loads.lists[l]).toBeTruthy();
  });
});
