import { describe, expect, it } from "vitest";
import { guardItem } from "@/lib/calc-note/propose.server";
import { simulatedNoteInventory } from "@/lib/calc-note/simulated";

// R19: what a model item may become before it is recorded as proposed.

const text = "Vitesse maximale admise en gaine principale : 4 m/s. Note au lecteur : valider.";
const candidates = [
  { passage: "4 m/s", value: "4", unit: "m/s", label: "Vitesse", anchor: { page: 1 } },
];
const item = (patch: Partial<Parameters<typeof guardItem>[1]>) => ({
  quantity: "Vitesse maximale",
  value: "4",
  unit: "m/s",
  passage: "4 m/s",
  inputs: [],
  ...patch,
});

describe("guardItem", () => {
  it("keeps an exact citation with a value the reader found, and its anchor", () => {
    expect(guardItem(text, item({}), candidates, "fr")).toMatchObject({
      passage: "4 m/s",
      value: "4",
      unit: "m/s",
      anchor: { page: 1 },
    });
  });

  it("refuses a passage that is not in the fragment", () => {
    expect(guardItem(text, item({ passage: "4,5 m/s" }), candidates, "fr")).toBeNull();
  });

  it("refuses a value not written in the passage", () => {
    expect(guardItem(text, item({ value: "3" }), candidates, "fr")).toBeNull();
    // Written in the passage, though the reader did not list it there: kept.
    expect(
      guardItem(text, item({ passage: "principale : 4 m/s", value: "4" }), [], "fr")?.value,
    ).toBe("4");
  });

  it("replaces a quantity holding a verdict word by the passage", () => {
    expect(
      guardItem(text, item({ quantity: "Vitesse conforme" }), candidates, "fr")?.quantity,
    ).toBe("4 m/s");
  });

  it("simulates one item per value the reader found", () => {
    expect(simulatedNoteInventory(candidates).items).toEqual([
      { quantity: "Vitesse", value: "4", unit: "m/s", passage: "4 m/s", inputs: [] },
    ]);
  });
});
