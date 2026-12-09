import { describe, expect, it } from "vitest";
import { type Extracted, extractRow, TableState } from "@/lib/calc-note/extract";
import {
  canonicalUnit,
  inlineValues,
  otherReading,
  readNumber,
  unreadWritings,
} from "@/lib/calc-note/numbers";
import { guardItem } from "@/lib/calc-note/propose.server";

// The audit of 1.7, first lot: what the note reader misread or dropped without a word.

/** Each value of a text as [value, folded unit, quantity kind]. */
const read = (text: string) =>
  inlineValues(text).map((m) => {
    const { unit, kind } = canonicalUnit(m.unitWritten);
    return [readNumber(m.number)?.value, unit, kind, m.passage];
  });

describe("a minus sign written with a dash", () => {
  it("reads the en dash, the figure dash and the typographic hyphens as a sign", () => {
    for (const dash of ["-", "−", "–", "‒", "‐", "‑"]) {
      const text = `Température extérieure de base : ${dash}7 °C`;
      expect(read(text), dash).toEqual([["-7", "°c", null, `${dash}7 °C`]]);
    }
  });

  it("does not read a dash between two numbers as a sign", () => {
    // A range: neither end is read, and the writing is counted as not read.
    for (const dash of ["-", "–"]) {
      const text = `Perte de charge : 10${dash}20 Pa`;
      expect(read(text)).toEqual([]);
      expect(unreadWritings(text, inlineValues(text)).map((u) => u.passage)).toEqual([
        `10${dash}20 Pa`,
      ]);
    }
    // A dash set apart by spaces is punctuation: the number after it has no sign.
    expect(read("Débit – 450 m³/h")).toEqual([["450", "m3/h", "volume_flow", "450 m³/h"]]);
  });
});

describe("pressures of fan and smoke control notes", () => {
  it("reads the decapascal, the hectopascal and the millimetre of water column", () => {
    expect(read("Pression disponible 30 daPa")).toEqual([["30", "dapa", "pressure", "30 daPa"]]);
    expect(read("2,5 hPa")).toEqual([["2.5", "hpa", "pressure", "2,5 hPa"]]);
    for (const written of ["mmCE", "mm CE", "mm CE", "mmWC"])
      expect(read(`Perte 12 ${written}`), written).toEqual([
        ["12", "mmce", "pressure", `12 ${written}`],
      ]);
  });

  it("never reads a millimetre of water column as a length", () => {
    expect(read("Épaisseur 12 mm")).toEqual([["12", "mm", "length", "12 mm"]]);
    for (const written of ["mm C.E.", "mm H2O", "mm de colonne d'eau"])
      expect(read(`Perte 12 ${written}`), written).toEqual([]);
    // Per metre of pipe: listed with no kind, as the metre of water column per metre is.
    expect(read("Perte linéique 1,5 mmCE/m")).toEqual([["1.5", "mmce/m", null, "1,5 mmCE/m"]]);
  });
});

describe("a thermal transmittance, however written", () => {
  it("folds the spellings without brackets to the engine's", () => {
    for (const written of [
      "W/(m².K)",
      "W/m².K",
      "W/m²K",
      "W/m2.K",
      "W/m²·K",
      "W/m² K",
      "W/m².°C",
      "W/m²°C",
      "W/(m².°C)",
      "W/m²/K",
    ]) {
      const [value] = read(`U = 0,25 ${written}`);
      expect(value?.[0], written).toBe("0.25");
      expect(["w/(m2.k)", "w/m2/k"], written).toContain(value?.[1]);
    }
  });

  it("still reads a power per area", () => {
    expect(read("Charge 25 W/m²")).toEqual([["25", "w/m2", null, "25 W/m²"]]);
    expect(read("Charge 25 W/m² K7")).toEqual([["25", "w/m2", null, "25 W/m²"]]);
  });
});

describe("a compound unit that goes on in brackets", () => {
  it("is not read as the unit it starts with, and is counted", () => {
    for (const [text, passage] of [
      ["Fuite 0,5 l/(s.m)", "0,5 l/(s.m)"],
      ["Puissance 0,45 W/(m3.h)", "0,45 W/(m3.h)"],
    ] as const) {
      expect(read(text), text).toEqual([]);
      expect(
        unreadWritings(text, inlineValues(text)).map((u) => u.passage),
        text,
      ).toEqual([passage]);
    }
  });

  it("reads a specific fan power whole, never as the power it starts with (R107)", () => {
    expect(read("Puissance spécifique 0,45 W/(m3/h)")).toEqual([
      ["0.45", "w/(m3/h)", "specific_fan_power", "0,45 W/(m3/h)"],
    ]);
    expect(read("SFP 1250 W/(m³/s)")).toEqual([
      ["1250", "w/(m3/s)", "specific_fan_power", "1250 W/(m³/s)"],
    ]);
    expect(read("SFP 1,8 kW/(m3/s)")).toEqual([
      ["1.8", "kw/(m3/s)", "specific_fan_power", "1,8 kW/(m3/s)"],
    ]);
    expect(read("Δh = 20 kJ/kg")).toEqual([["20", "kj/kg", "specific_enthalpy", "20 kJ/kg"]]);
    expect(read("I²t 12 kA²s")).toEqual([["12", "ka2s", "let_through_energy", "12 kA²s"]]);
    // A specific heat goes on: not an enthalpy.
    expect(read("cp 1,005 kJ/kg.K").map((r) => r[2])).not.toContain("specific_enthalpy");
    for (const heat of [
      "cp 4,18 kJ/kg°C",
      "cp 1,005 kJ/kg K",
      "cp 4180 J/kg°C",
      "cp 1005 J/kgK",
      "cp 4,18 kJ/kg °C",
      "cp 1,005 kJ/kg\u202fK",
      "cp 1,005 kJ/kg\u00a0K",
    ])
      expect(
        read(heat).map((r) => r[2]),
        heat,
      ).not.toContain("specific_enthalpy");
  });

  it("reads the flows per area the engine converts", () => {
    expect(read("Débit de fuite 0,5 l/(s.m²)")).toEqual([["0.5", "l/s/m2", null, "0,5 l/(s.m²)"]]);
    expect(read("3 m³/(h.m²)")).toEqual([["3", "m3/h/m2", null, "3 m³/(h.m²)"]]);
  });
});

describe("writings the reader leaves unread", () => {
  const unread = (text: string) => unreadWritings(text, inlineValues(text)).map((u) => u.passage);

  it("counts a product and a power of ten", () => {
    expect(unread("Câble 2x16 A")).toEqual(["2x16 A"]);
    expect(unread("Pression 1e3 Pa")).toEqual(["1e3 Pa"]);
    expect(unread("Pression 1,5E-3 bar")).toEqual(["1,5E-3 bar"]);
  });

  it("counts nothing that was read", () => {
    // The section of each conductor of a cable is read as before.
    expect(read("Câble 3 x 2,5 mm²")).toEqual([["2.5", "mm2", "area", "2,5 mm²"]]);
    expect(unread("Câble 3 x 2,5 mm²")).toEqual([]);
    expect(unread("Débit 450 m³/h, vitesse 4 m/s")).toEqual([]);
    expect(unread("CTA01 fournit le local R410")).toEqual([]);
  });

  it("lists them among what a row could not read", () => {
    const out: Extracted = { values: [], classes: [], unreadable: [] };
    const text = "Perte de charge : 10-20 Pa, débit 450 m³/h";
    extractRow(
      {
        cells: [
          {
            fragment: 0,
            text,
            offset: 0,
            span: { from: 0, to: 1 },
            anchorAt: () => ({ format: "pdf", page: 1, rect: [0, 0, 1, 1] }),
          },
        ],
      },
      new TableState(),
      out,
    );
    expect(out.values.map((v) => v.passage)).toEqual(["450 m³/h"]);
    expect(out.unreadable).toMatchObject([{ reason: "notRead", passage: "10-20 Pa" }]);
  });
});

describe("a number that reads two ways", () => {
  it("gives its other meaning", () => {
    expect(otherReading("1.200")).toBe("1200");
    expect(otherReading("1200")).toBe("1.200");
    expect(otherReading("-1.200")).toBe("-1200");
    expect(otherReading("0.500")).toBeNull();
    expect(otherReading("12.5")).toBeNull();
    expect(otherReading("1200000")).toBeNull();
  });

  it("keeps the mark on the proposed item, from the reader or from the passage", () => {
    const text = "Débit soufflé : 1.200 m3/h au total.";
    const item = {
      quantity: "Débit soufflé",
      value: "1.2",
      unit: "m3/h",
      passage: "1.200 m3/h",
      inputs: [],
    };
    // The model's value, written in the passage with a point followed by three digits.
    expect(guardItem(text, { ...item, value: "1.200" }, [], "fr")?.anchor).toEqual({
      ambiguous: true,
    });
    // The reader's candidate carries the mark, with where the value sits.
    const candidate = {
      passage: "1.200 m3/h",
      value: "1.200",
      unit: "m3/h",
      label: "Débit soufflé",
      anchor: { format: "pdf", page: 2 },
      ambiguous: true,
      rounded: false,
    };
    expect(guardItem(text, { ...item, value: "1.200" }, [candidate], "fr")?.anchor).toEqual({
      format: "pdf",
      page: 2,
      ambiguous: true,
    });
    // An unambiguous value carries none.
    const plain = "Débit soufflé : 450 m3/h.";
    expect(
      guardItem(plain, { ...item, value: "450", passage: "450 m3/h" }, [], "fr")?.anchor,
    ).toBeNull();
  });
});

describe("a number that starts with zero has one reading", () => {
  it("does not mark 0,045 or 0.037 as ambiguous: a digit group never starts with zero", () => {
    expect(readNumber("0,045")).toEqual({ value: "0.045", ambiguous: false });
    expect(readNumber("0.037", "en")).toEqual({ value: "0.037", ambiguous: false });
    expect(readNumber("−0,250")).toEqual({ value: "-0.250", ambiguous: false });
    expect(readNumber("1,250")).toEqual({ value: "1.250", ambiguous: true });
    expect(readNumber("012,500")?.ambiguous).toBe(false);
  });
});

// Adversarial review of the first lot.
const unread = (text: string, language: "fr" | "en" = "fr") =>
  unreadWritings(text, inlineValues(text, language), language).map((u) => u.passage);

describe("ranges, dashes and what is left unread (review of the first lot)", () => {
  it("never reads the tail of a grouped number after a dash as a value", () => {
    for (const dash of ["-", "–"]) {
      for (const [text, passage] of [
        [`Débit : 10 000${dash}12 000 m³/h`, `10 000${dash}12 000 m³/h`],
        [`Pression : 1 200${dash}1 500 Pa`, `1 200${dash}1 500 Pa`],
      ] as const) {
        expect(read(text), text).toEqual([]);
        expect(unread(text), text).toEqual([passage]);
      }
    }
    // A grouped number on its own is still one number.
    expect(read("Débit 12 500 m³/h")).toEqual([["12500", "m3/h", "volume_flow", "12 500 m³/h"]]);
    expect(read("Tronçon 3 12 m")).toEqual([["12", "m", "length", "12 m"]]);
  });

  it("counts a value stuck to a dash as not read, whatever stands before the dash", () => {
    expect(read("Puissance 12 kW–15 kW")).toEqual([["12", "kw", "power", "12 kW"]]);
    expect(unread("Puissance 12 kW–15 kW")).toEqual(["–15 kW"]);
    for (const text of ["CTA–12 kW", "Débit–450 m³/h", "CTA-12 kW"]) {
      expect(read(text), text).toEqual([]);
      expect(unread(text), text).toHaveLength(1);
    }
  });

  it("counts a head in metres or millimetres of water column it does not read", () => {
    for (const text of ["Perte 12 mm C.E.", "Perte 12 mm de colonne d'eau", "HMT 12 m d'eau"]) {
      expect(read(text), text).toEqual([]);
      expect(unread(text), text).toHaveLength(1);
    }
    // The French word "ce" after a length is no water column.
    expect(read("isolant de 30 mm ce qui donne")).toEqual([["30", "mm", "length", "30 mm"]]);
    expect(read("sur 12 m ce tronçon")).toEqual([["12", "m", "length", "12 m"]]);
    expect(read("HMT 12 m ce")).toEqual([]);
  });

  it("reads a decimal comma after a leading zero in an English document", () => {
    const en = (text: string) =>
      inlineValues(text, "en").map((m) => [readNumber(m.number, "en"), m.passage]);
    expect(en("Conductivity 0,045 W/m.K")).toEqual([
      [{ value: "0.045", ambiguous: false }, "0,045 W/m.K"],
    ]);
    expect(en("Leakage 0,200 m³/h")).toEqual([
      [{ value: "0.200", ambiguous: false }, "0,200 m³/h"],
    ]);
    expect(en("Velocity 0,5 m/s")).toEqual([[{ value: "0.5", ambiguous: false }, "0,5 m/s"]]);
    // A comma that groups digits is still one (and "12,500" alone still reads two ways).
    expect(en("Flow 1,250,000 m³/h")).toEqual([
      [{ value: "1250000", ambiguous: false }, "1,250,000 m³/h"],
    ]);
    expect(en("Flow 12,500 m³/h")).toEqual([[{ value: "12500", ambiguous: true }, "12,500 m³/h"]]);
    expect(readNumber("1,250", "en")).toEqual({ value: "1250", ambiguous: true });
  });

  it("stays fast on a long cell of digits and separators", () => {
    const hostile = `${"1,1.".repeat(2000)}${" 2x3 Pa".repeat(1000)}${"7".repeat(20_000)}`;
    const started = performance.now();
    unreadWritings(hostile, []);
    inlineValues(hostile);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
