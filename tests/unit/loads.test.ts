import { describe, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import { LOAD_LISTS as FEEDBACK_LOAD_LISTS } from "@/lib/feedback/values";
import {
  type BalanceIn,
  type EquipmentIn,
  LOAD_LISTS,
  namesElectricalPower,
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
  comparable: true,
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
  ownText: text,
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
  // Found only in a subtotal naming two tags: its power is not compared, nothing is listed.
  equipment("CTA-06", [source("s6", "9", "kw")]),
  // Its own power is not comparable (a note item naming several tags): found, not compared.
  equipment("CTA-07", [source("s7", "5", "kw", { comparable: false })]),
  // Named only in the inputs of an item that is another tag's power: found, not compared.
  equipment("CTA-09", [source("s9", "3", "kw")]),
];
const items = [
  balance("b1", "Départ CTA-01", "7500", "w"),
  balance("b2", "Départ VEX 02", "1.5"),
  balance("b3", "Départ DSF-09", "3"),
  balance("b4", "Départ CTA-04", "4", "kva"),
  balance("b5", "Éclairage niveau 1", "4"),
  // A balance tag on a line that states no power is on the list: not listed.
  balance("b6", "Départ CTA-05", "2"),
  balance("b7", "Sous-total CTA-06 et CTA-08", "11"),
  balance("b8", "Départ CTA-07", "6"),
  balance("b9", "Départ CTA-08", "2"),
  { ...balance("b10", "Départ DSF-07\nCTA-09", "50"), ownText: "Départ DSF-07" },
];
const allTags = list.map((e) => e.tag);

describe("R100 loads reconciliation", () => {
  it("lists each planted gap with its sources, and no other", () => {
    const r = reconcileLoads(list, [...allTags, "CTA-08"], items, pattern, true, 2);
    expect(r.stated_not_in_balance.map((e) => e.tag)).toEqual(["VEX-03"]);
    expect(r.powers_differ.map((p) => [p.equipment.tag, p.stated.id, p.balance.id])).toEqual([
      ["VEX-02", "s2", "b2"],
    ]);
    expect(r.balance_not_on_list.map((b) => [b.tag, b.item.id])).toEqual([
      ["DSF-09", "b3"],
      ["DSF-07", "b10"],
    ]);
    expect(r.not_sought.map((e) => e.tag)).toEqual(["PAC-01"]);
    expect(r.counts).toEqual({
      stating: 8,
      found: 6,
      sameValue: 1,
      notCompared: 4,
      notElectrical: 2,
      balanceItems: 10,
      balanceTagged: 9,
    });
    expect(r.balanceRead).toBe(true);
  });

  it("without a pattern reads no tag: every equipment stating a power is not looked for", () => {
    const r = reconcileLoads(list, allTags, items, null, true);
    expect(r.not_sought.map((e) => e.tag)).toEqual([
      "CTA-01",
      "VEX-02",
      "VEX-03",
      "PAC-01",
      "CTA-04",
      "CTA-06",
      "CTA-07",
      "CTA-09",
    ]);
    expect([r.stated_not_in_balance, r.powers_differ, r.balance_not_on_list]).toEqual([[], [], []]);
  });

  it("without a power balance the reader reads, looks for nothing in it and lists nothing missing", () => {
    const r = reconcileLoads(list, allTags, [], pattern, false);
    expect(r.balanceRead).toBe(false);
    expect([r.stated_not_in_balance, r.powers_differ, r.balance_not_on_list]).toEqual([[], [], []]);
    expect(r.not_sought.map((e) => e.tag)).toEqual(["PAC-01"]);
    expect(r.counts.found).toBe(0);
  });

  it("keys the equipment list as the database does, whatever the pattern reads", () => {
    const r = reconcileLoads([], ["DSF09"], [balance("b3", "Départ DSF-09", "3")], pattern, true);
    expect(r.balance_not_on_list).toEqual([]);
  });

  it("compares written values exactly, never an active with an apparent power", () => {
    expect(sameValue(source("a", "7,5", "kW"), source("b", "7500", "W"))).toBe(true);
    expect(sameValue(source("a", "7.5", "kw"), source("b", "7.51", "kw"))).toBe(false);
    expect(sameValue(source("a", "7.5", "kw"), source("b", "7.5", "kva"))).toBeNull();
  });

  it("finds a line's own tag in a note's text as the database does, without the pattern", () => {
    expect(textNamesTag("PAC 01 puissance 12 kW", "PAC-01")).toBe(true);
    expect(textNamesTag("Départ pac-01", "PAC-01")).toBe(true);
    expect(textNamesTag("Départ PAC01", "PAC-01")).toBe(true);
    expect(textNamesTag("XPAC-01 et PAC-012", "PAC-01")).toBe(false);
    // A number after the tag is never glued onto it, a non-breaking hyphen reads as "-".
    expect(textNamesTag("CTA-01 7,5 kW", "CTA-01")).toBe(true);
    expect(textNamesTag("VEX-02 1 200 W", "VEX-02")).toBe(true);
    expect(textNamesTag("VEX-02 1 200 W", "VEX-021")).toBe(false);
    expect(textNamesTag("Départ CTA\u201101", "CTA-01")).toBe(true);
    // A tag joined to another word by "-", "_" or "." does not stand apart.
    expect(textNamesTag("CTA-01-B et X.CTA-01", "CTA-01")).toBe(false);
  });

  it("reads a watt as electrical only when the text names an electrical power", () => {
    expect(namesElectricalPower("Puissance absorbée", "power")).toBe(true);
    expect(namesElectricalPower("Puissance moteur", "power")).toBe(true);
    expect(namesElectricalPower("Puissance de chauffage", "power")).toBe(false);
    expect(namesElectricalPower("Puissance frigorifique", "power")).toBe(false);
    expect(namesElectricalPower("Puissance", "apparent_power")).toBe(true);
    expect(namesElectricalPower("Puissance d\u2019entrée", "power")).toBe(true);
    expect(namesElectricalPower("Alimentation en eau", "power")).toBe(false);
  });

  it("keeps the feedback lists in step and labels every list in both languages", () => {
    expect([...FEEDBACK_LOAD_LISTS]).toEqual([...LOAD_LISTS]);
    for (const catalog of [en, fr])
      for (const l of LOAD_LISTS) expect(catalog.loads.lists[l]).toBeTruthy();
  });
});
