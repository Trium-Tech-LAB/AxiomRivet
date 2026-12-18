// R23, R49, R57 and R64: the HVAC and smoke control dictionary, the electrical power dictionary,
// the low-current dictionary and the sprinkler dictionary (docs/ROADMAP.md, trade packages 1 to 4,
// "Done when").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findBannedWords } from "@/i18n/banned-words";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import { buildInventoryPrompt } from "@/lib/calc-note/prompt";
import { guardItem } from "@/lib/calc-note/propose.server";
import { TRADES } from "@/lib/contract/contract";
import { DICTIONARIES, dictionaryOf } from "@/lib/dictionary/dictionary";
import {
  ELECTRICAL_UNIT_KINDS,
  ENGINE_UNIT_KINDS,
  foldUnit,
  UNIT_KINDS,
} from "@/lib/requirements/values";

const WITH_DICTIONARY = [
  "hvac",
  "smoke_control",
  "electrical_power",
  "low_current",
  "sprinkler",
  "piping",
];
const all = dictionaryOf(WITH_DICTIONARY as never);

describe("trade dictionary (R23)", () => {
  it("offers templates, deliverables and hints for hvac, smoke_control, electrical_power, low_current, sprinkler and piping, and for no other trade", () => {
    for (const trade of TRADES) {
      const d = dictionaryOf([trade]);
      const offered = WITH_DICTIONARY.includes(trade);
      for (const part of [d.requirements, d.deliverables, d.inventoryHints])
        expect(part.length > 0, trade).toBe(offered);
    }
    expect(dictionaryOf([null])).toEqual({
      requirements: [],
      deliverables: [],
      inventoryHints: [],
    });
    // A trade's dictionary never brings another's: smoke control templates are not HVAC's.
    const hvac = dictionaryOf(["hvac"]).requirements.map((r) => r.id);
    expect(hvac).not.toContain("smoke_extraction_flow");
    expect(hvac).not.toContain("voltage_drop_max");
    const electrical = dictionaryOf(["electrical_power"]).requirements.map((r) => r.id);
    expect(electrical).toContain("voltage_drop_max");
    expect(electrical).not.toContain("duct_velocity_max");
    const lowCurrent = dictionaryOf(["low_current"]).requirements.map((r) => r.id);
    expect(lowCurrent).toContain("battery_coefficient");
    expect(lowCurrent).not.toContain("voltage_drop_max");
    const sprinkler = dictionaryOf(["sprinkler"]);
    expect(sprinkler.requirements.map((r) => r.id)).toEqual(
      expect.arrayContaining([
        "design_density_min",
        "head_flow_min",
        "tank_reserve",
        "hazard_class",
      ]),
    );
    expect(sprinkler.requirements.map((r) => r.id)).not.toContain("battery_coefficient");
    // The hazard class is a class: the generic classification rule compares it.
    expect(sprinkler.requirements.find((r) => r.id === "hazard_class")?.kind).toBe("class");
    // The valve set schedule is a register entry of kind `other`: the only kind the sprinkler
    // reconciliation (R68) and its database guard take as the schedule side.
    expect(sprinkler.deliverables.find((d) => d.id === "valve_set_schedules")?.kind).toBe("other");
    expect(sprinkler.deliverables.map((d) => d.id)).toEqual(
      expect.arrayContaining([
        "hydraulic_calculation_note",
        "installation_drawings",
        "valve_set_schedules",
        "water_supply_note",
        "tank_note",
        "test_report",
      ]),
    );
    // Both trades: each entry once.
    expect(new Set(all.deliverables.map((d) => d.id)).size).toBe(all.deliverables.length);
  });

  it("carries no value in a template: kind, direction and unit only", () => {
    for (const r of all.requirements) {
      expect(Object.keys(r).sort(), r.id).toEqual(["comparator", "id", "kind", "unit"]);
      // A unit holds digits as exponents only (m3/h), never a number of its own.
      if (r.unit) expect(r.unit.replace(/[a-z]+[23]/gi, ""), r.id).not.toMatch(/\d/);
    }
    for (const d of all.deliverables) expect(Object.keys(d).sort()).toEqual(["id", "kind"]);
    for (const text of [
      ...all.inventoryHints,
      ...Object.values(en.dictionary.requirements),
      ...Object.values(fr.dictionary.requirements),
      ...Object.values(en.dictionary.deliverables),
      ...Object.values(fr.dictionary.deliverables),
    ]) {
      expect(text, text).not.toMatch(/\d/);
      expect(findBannedWords(text), text).toEqual([]);
    }
  });

  it("names every template in both catalogs, and every catalog label is a template", () => {
    for (const catalog of [en, fr]) {
      expect(Object.keys(catalog.dictionary.requirements).sort()).toEqual(
        all.requirements.map((r) => r.id).sort(),
      );
      expect(Object.keys(catalog.dictionary.deliverables).sort()).toEqual(
        all.deliverables.map((d) => d.id).sort(),
      );
    }
  });

  it("gives each quantified template a unit the engine reads", () => {
    const engine = readFileSync(join(import.meta.dirname, "../../engine/src/units.rs"), "utf8");
    const units = new Set(
      [...engine.matchAll(/^\s*((?:"[^"]+"\s*\|?\s*)+)=> \(/gm)].flatMap((m) =>
        [...(m[1] ?? "").matchAll(/"([^"]+)"/g)].map((u) => u[1]),
      ),
    );
    expect(units.has("m3/h")).toBe(true);
    for (const r of all.requirements)
      if (r.unit) expect(units.has(foldUnit(r.unit)), `${r.id} ${r.unit}`).toBe(true);
    expect(Object.keys(DICTIONARIES).sort()).toEqual([...WITH_DICTIONARY].sort());
  });
});

describe("electrical units (R49)", () => {
  it("maps every electrical unit to the kind of the engine's dimension, apart from the HVAC readers", () => {
    const engine = readFileSync(join(import.meta.dirname, "../../engine/src/units.rs"), "utf8");
    const dimensionOf = (unit: string) =>
      new RegExp(`"${unit}"[^=]*=> \\((\\w+),`).exec(engine)?.[1];
    const expected: Record<string, string> = {
      current: "Current",
      voltage: "Voltage",
      apparent_power: "ApparentPower",
      illuminance: "Illuminance",
    };
    for (const [unit, kind] of Object.entries(ELECTRICAL_UNIT_KINDS))
      expect(dimensionOf(unit), unit).toBe(expected[kind]);
    for (const unit of Object.keys(ELECTRICAL_UNIT_KINDS)) {
      expect(ENGINE_UNIT_KINDS[unit], unit).toBeDefined();
      // Link suggestions, the assistant and the datasheet comparison read units in any case.
      expect(UNIT_KINDS[unit], unit).toBeUndefined();
    }
  });
});

describe("inventory hints (R23 into R19)", () => {
  const fragment = { text: "Débit soufflé du local 12 : 450 m³/h.", sheet: null, cell: null };

  it("passes the hints after the fragment, as data, and none without a trade", () => {
    const hints = dictionaryOf(["hvac"]).inventoryHints;
    const prompt = buildInventoryPrompt(fragment, [], hints);
    expect(prompt.user).toContain(`Hints: ${JSON.stringify(hints)}`);
    const close = prompt.user.search(/<\/fragment-[0-9a-f]{16}>/);
    expect(close).toBeGreaterThan(0);
    expect(prompt.user.indexOf("Hints:")).toBeGreaterThan(close);
    expect(prompt.system).toContain("never copy a hint into a passage");
    expect(buildInventoryPrompt(fragment, []).user).not.toContain("Hints:");
  });

  it("refuses an item that cites a hint instead of the note", () => {
    const hint = dictionaryOf(["hvac"]).inventoryHints[0] ?? "";
    const item = { quantity: hint, value: "450", unit: "m³/h", passage: hint, inputs: [] };
    expect(guardItem(fragment.text, item, [], "fr")).toBeNull();
    // The same item citing the note is kept: a hint may name the quantity, never the passage.
    const kept = guardItem(fragment.text, { ...item, passage: "450 m³/h" }, [], "fr");
    expect(kept?.passage).toBe("450 m³/h");
  });
});
