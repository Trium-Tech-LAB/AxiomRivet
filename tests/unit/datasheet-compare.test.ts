// The server's checks on a datasheet comparison (R22): what a model's rows must satisfy to be
// shown, how a flag is computed, which requirements may be offered.
import { describe, expect, it } from "vitest";
import {
  type Candidate,
  compareDatasheet,
  flagOf,
  MAX_REQUIREMENTS,
  type RegisterRequirement,
  readValue,
  selectRequirements,
} from "../../src/lib/datasheet/compare";
import type { DatasheetModel, DatasheetProposal } from "../../src/lib/llm";
import { LlmError } from "../../src/lib/llm";

const q = (
  comparator: "le" | "lt" | "ge" | "gt",
  threshold: string,
  unit: string,
  tolerance: string | null = null,
) => ({
  kind: "volume_flow" as const,
  comparator,
  threshold,
  unit,
  tolerance,
});

describe("flagOf", () => {
  it("compares exactly across units and grouping", () => {
    expect(flagOf("3 000", "m³/h", q("ge", "3 200", "m³/h"))).toBe("gap");
    expect(flagOf("3 200", "m3/h", q("ge", "3 200", "m³/h"))).toBe("within");
    expect(flagOf("3 200", "m3/h", q("gt", "3 200", "m³/h"))).toBe("gap");
    expect(flagOf("0,9", "m³/s", q("ge", "3 200", "m³/h"))).toBe("within"); // 3 240 m³/h
    expect(flagOf("250", "l/s", q("le", "900", "m³/h"))).toBe("within"); // 900 m³/h exactly
    expect(flagOf("250,1", "l/s", q("le", "900", "m³/h"))).toBe("gap");
    expect(flagOf("2,1", "kW", { ...q("le", "2 200", "W"), kind: "power" })).toBe("within");
  });

  it("widens the bound by the tolerance, floored at zero on a minimum", () => {
    expect(flagOf("3 150", "m³/h", q("ge", "3 200", "m³/h", "50"))).toBe("within");
    expect(flagOf("3 149", "m³/h", q("ge", "3 200", "m³/h", "50"))).toBe("gap");
    expect(flagOf("72", "dB(A)", { ...q("le", "70", "dB(A)", "2"), kind: "sound_level" })).toBe(
      "within",
    );
  });

  it("leaves to a person what is not one quantity of the same dimension", () => {
    expect(flagOf(null, null, q("ge", "3 200", "m³/h"))).toBe("to_compare");
    expect(flagOf("3 000", "m³/h", null)).toBe("to_compare");
    expect(flagOf("300", "Pa", q("ge", "3 200", "m³/h"))).toBe("to_compare");
  });
});

const candidate = (id: string, passage: string, quantity: Candidate["quantity"]): Candidate => ({
  requirementId: id,
  versionId: `${id}/v`,
  text: passage,
  passage,
  quantity,
});
const scripted = (rows: DatasheetProposal["rows"]): DatasheetModel => ({
  model: "scripted",
  compareDatasheet: async () => ({ rows }),
});
const LINE = "Débit d'air soufflé nominal de la centrale : 3 000 m³/h.";
const REQ = "Le débit d'air neuf soufflé par la centrale CTA-01 est d'au moins 3 200 m³/h.";
const french = {
  language: "french" as const,
  fragments: [{ id: "frag-a", text: `2 Performances\n${LINE}\nTrois vitesses de 2.500 m³/h.` }],
  requirements: [candidate("req-1", REQ, q("ge", "3 200", "m³/h"))],
};
const ch = (passage: string, value = "", unit = "", fragment_id = "f1") => ({
  fragment_id,
  passage,
  value,
  unit,
});

describe("compareDatasheet", () => {
  it("keeps a verified pair, maps the aliases back and computes the flag", async () => {
    const c = await compareDatasheet(
      scripted([
        {
          characteristic: ch(LINE, "3 000", "m³/h"),
          requirement: { requirement_id: "r1", passage: REQ },
        },
      ]),
      french,
    );
    expect(c.outcome).toBe("compared");
    expect(c.rows).toEqual([
      {
        kind: "pair",
        characteristic: { fragmentId: "frag-a", passage: LINE, value: "3 000", unit: "m³/h" },
        requirement: { requirementId: "req-1", versionId: "req-1/v", passage: REQ },
        flag: "gap",
      },
    ]);
  });

  it("drops forged citations and keeps the value only when it is read without doubt", async () => {
    const c = await compareDatasheet(
      scripted([
        { characteristic: ch(LINE.replace("3 000", "3 100")), requirement: null },
        { characteristic: ch(LINE, "", "", "f2"), requirement: null },
        { characteristic: ch("3 000 m³/h"), requirement: null },
        { characteristic: null, requirement: { requirement_id: "r2", passage: REQ } },
        {
          characteristic: null,
          requirement: { requirement_id: "r1", passage: REQ.replace("3 200", "3 000") },
        },
        { characteristic: null, requirement: null },
        // A value not written, a tail of a group, a unit outside the list, a verdict word.
        { characteristic: ch(LINE, "3 200", "m³/h"), requirement: null },
        { characteristic: ch(LINE, "000", "m³/h"), requirement: null },
        { characteristic: ch(LINE, "3 000", "m3"), requirement: null },
        { characteristic: ch(LINE, "conforme", "m³/h"), requirement: null },
      ]),
      french,
    );
    expect(c).toMatchObject({ outcome: "nothing_found", rows: [], removed: 10 });
  });

  it("refuses a French point before three digits and an English comma", async () => {
    const line = "Trois vitesses de 2.500 m³/h.";
    const fr = await compareDatasheet(
      scripted([
        {
          characteristic: ch(line, "2.500", "m³/h"),
          requirement: { requirement_id: "r1", passage: REQ },
        },
      ]),
      french,
    );
    expect(fr.rows[0]).toMatchObject({
      characteristic: { value: null, unit: null },
      flag: "to_compare",
    });
    const en = "Nominal water flow rate: 2,300 l/h.";
    const english = await compareDatasheet(
      scripted([{ characteristic: ch(en, "2,300", "l/h"), requirement: null }]),
      { ...french, language: "english", fragments: [{ id: "frag-b", text: en }] },
    );
    // Without a value, a characteristic no requirement concerns is not listed.
    expect(english).toMatchObject({ outcome: "nothing_found", removed: 1 });
  });

  it("shows a requirement or a characteristic once, pairs first", async () => {
    const c = await compareDatasheet(
      scripted([
        { characteristic: null, requirement: { requirement_id: "r1", passage: REQ } },
        { characteristic: ch(LINE, "3 000", "m³/h"), requirement: null },
        {
          characteristic: ch(LINE, "3 000", "m³/h"),
          requirement: { requirement_id: "r1", passage: REQ },
        },
      ]),
      french,
    );
    expect(c.rows.map((r) => r.kind)).toEqual(["pair"]);
    expect(c.removed).toBe(2);
  });

  it("reports a model error and does not call a model for an empty datasheet", async () => {
    const failing: DatasheetModel = {
      model: "x",
      compareDatasheet: async () => {
        throw new LlmError("down");
      },
    };
    expect((await compareDatasheet(failing, french)).outcome).toBe("model_error");
    expect((await compareDatasheet(failing, { ...french, fragments: [] })).outcome).toBe(
      "nothing_found",
    );
  });
});

describe("selectRequirements", () => {
  const version = (
    status: "proposed" | "validated" | "rejected",
    documentId: string | null = "cctp",
  ) => ({
    id: `${status}-${documentId}`,
    status,
    text: "t",
    passage: "p",
    documentId,
    quantity: null,
  });
  const scope = { inBaseline: new Set(["cctp"]), workPackageId: "cvc", datasheetText: "" };
  const req = (
    id: string,
    versions: RegisterRequirement["versions"],
    workPackageId: string | null = "cvc",
  ) => ({
    id,
    workPackageId,
    versions,
  });

  it("offers the validated version in force of a baseline document, of the package or common", () => {
    const register = [
      req("ok", [version("proposed"), version("validated")]),
      req("common", [version("validated")], null),
      req("proposed", [version("proposed")]),
      req("rejected", [version("validated"), version("rejected")]),
      req("revalidated", [version("validated"), version("proposed")]),
      req("other-package", [version("validated")], "des"),
      req("out-of-baseline", [version("validated", "cctp-old")]),
      req("clause", [version("validated", null)]),
    ];
    expect(selectRequirements(register, scope).map((c) => c.requirementId)).toEqual([
      "ok",
      "common",
      "revalidated",
    ]);
    expect(
      selectRequirements(register, { ...scope, workPackageId: null }).map((c) => c.requirementId),
    ).toEqual(["common"]);
  });

  it("caps what one call sends", () => {
    const many = Array.from({ length: MAX_REQUIREMENTS + 5 }, (_, i) =>
      req(`r${i}`, [version("validated")]),
    );
    expect(selectRequirements(many, scope)).toHaveLength(MAX_REQUIREMENTS);
  });
});

describe("readValue", () => {
  it("returns the value as written, no-break spaces included", async () => {
    const { readValue } = await import("../../src/lib/datasheet/compare");
    const passage = "Débit nominal du ventilateur : 2 000 m³/h sous 180 Pa.";
    expect(readValue("french", passage, "2 000", "m³/h")).toEqual({ value: "2 000", unit: "m³/h" });
    expect(readValue("french", passage, "180", "Pa")).toEqual({ value: "180", unit: "Pa" });
    expect(readValue("french", passage, "000", "m³/h")).toBeNull();
  });

  it("leaves a value to a person when a sign, a factor, a bound or a range comes before it", async () => {
    const { readValue } = await import("../../src/lib/datasheet/compare");
    const cases: [string, string, string][] = [
      ["Dépression de fonctionnement en régime établi : -50 Pa.", "50", "Pa"],
      ["Moteurs de ventilation de la centrale : 2 x 500 W.", "500", "W"],
      ["Plage de débit de soufflage réglable : 200 à 500 m³/h.", "500", "m³/h"],
      ["Débit de soufflage nominal de la centrale : 1'500 m³/h.", "500", "m³/h"],
      ["Niveau de puissance acoustique au refoulement ≤ 70 dB(A).", "70", "dB(A)"],
    ];
    for (const [passage, value, unit] of cases)
      expect(readValue("french", passage, value, unit), passage).toBeNull();
  });
  it("reads an electrical unit only as written, and no unit through a mega prefix (R55)", async () => {
    const { readValue } = await import("../../src/lib/datasheet/compare");
    const breaking = "Pouvoir de coupure des disjoncteurs de tête : 15 kA.";
    expect(readValue("french", breaking, "15", "kA")).toEqual({ value: "15", unit: "kA" });
    expect(readValue("french", breaking, "15", "ka")).toBeNull();
    expect(readValue("french", breaking, "15", "KA")).toBeNull();
    // "a" is a French word, never the ampere; "A" is not written there either.
    const delivery = "Le tableau est livré en 3 a 4 semaines après commande.";
    expect(readValue("french", delivery, "3", "A")).toBeNull();
    expect(readValue("french", delivery, "3", "a")).toBeNull();
    // The range word in capitals, unaccented, as a printed form writes it.
    for (const capitals of [
      "DELAI DE LIVRAISON DU TABLEAU : 3 A 4 SEMAINES APRES COMMANDE",
      "TEMPERATURE DE FONCTIONNEMENT DE 5 A40 DEGRES",
    ])
      expect(readValue("french", capitals, capitals.includes("3 A") ? "3" : "5", "A")).toBeNull();
    expect(readValue("french", "Départ moteur : 16 A, différentiel 30 mA.", "16", "A")).toEqual({
      value: "16",
      unit: "A",
    });
    expect(readValue("french", "Concentration de l'air extrait : 16 mMol.", "16", "m")).toBeNull();
    // A mega prefix: never milli, never the unit without its prefix.
    const upstream = "Puissance de court-circuit du réseau amont : 500 MVA.";
    for (const unit of ["MVA", "mVA", "VA", "kVA"])
      expect(readValue("french", upstream, "500", unit), unit).toBeNull();
    expect(readValue("french", "Longueur de la gaine principale : 5 Mm.", "5", "mm")).toBeNull();
    expect(readValue("french", "Courant de fuite assigné : 30 MA.", "30", "mA")).toBeNull();
    // A capital M before a digit is the metre, as the engine reads it.
    expect(
      readValue("french", "Débit de soufflage de la centrale : 900 M3/h.", "900", "m3/h"),
    ).toEqual({ value: "900", unit: "m3/h" });
    expect(readValue("english", "Input current in normal mode: 0.08 A.", "0.08", "A")).toEqual({
      value: "0.08",
      unit: "A",
    });
  });
});

describe("readValue on low-current units (R62)", () => {
  it("reads Ah, mAh, h and min only as written, and never one that another reading changes", async () => {
    const { readValue } = await import("../../src/lib/datasheet/compare");
    const read = (
      passage: string,
      value: string,
      unit: string,
      language: "french" | "english" = "french",
    ) => readValue(language, passage, value, unit);
    expect(read("Capacité nominale de la batterie : 12 Ah.", "12", "Ah")).toEqual({
      value: "12",
      unit: "Ah",
    });
    expect(read("Capacité du module : 1800 mAh.", "1800", "mAh")).toEqual({
      value: "1800",
      unit: "mAh",
    });
    // Without a space, as a printed sheet writes it.
    expect(read("Autonomie en veille : 48h.", "48", "h")).toEqual({ value: "48", unit: "h" });
    expect(read("Autonomie en alarme : 30 min.", "30", "min")).toEqual({
      value: "30",
      unit: "min",
    });
    expect(read("Standby autonomy: 72 h.", "72", "h", "english")).toEqual({
      value: "72",
      unit: "h",
    });
    // Another case, a word, a mega prefix, the wrong multiple: not read.
    const battery = "Capacité nominale de la batterie : 12 Ah.";
    for (const unit of ["ah", "AH", "mAh", "MAh", "H"])
      expect(read(battery, "12", unit), unit).toBeNull();
    expect(read("Capacité du module : 1800 MAh.", "1800", "mAh")).toBeNull();
    expect(read("Capacité du module : 1800 MAh.", "1800", "MAh")).toBeNull();
    expect(read("Capacité du module : 1800 mAh.", "1800", "Ah")).toBeNull();
    expect(read("Conservation : 24 hours sans alimentation.", "24", "h", "english")).toBeNull();
    expect(read("Conservation : 24 heures sans alimentation.", "24", "h")).toBeNull();
    expect(read("Délai : 30 minutes.", "30", "min")).toBeNull();
    expect(read("Capacité minimale : 17 Ahmax.", "17", "Ah")).toBeNull();
    // A clock time and a compound duration are not one duration.
    expect(read("Séance fixée à 14 h 30 le jour de la livraison.", "14", "h")).toBeNull();
    expect(read("Formation : 1 h 30 min.", "1", "h")).toBeNull();
    expect(read("Formation : 1 h 30 min.", "30", "min")).toBeNull();
    expect(read("Formation : 1h30 min.", "30", "min")).toBeNull();
    // A multiplier, a minimum or a sign before the value changes what it states.
    expect(read("Batteries du coffret : 2 x 17 Ah.", "17", "Ah")).toBeNull();
    expect(read("Batteries : 2 x 12 V - 17 Ah.", "17", "Ah")).toBeNull();
    // A multiplier earlier in the clause: two batteries, not the capacity of the whole.
    expect(read("Batteries du module : 2 x 12 V 17 Ah en série.", "17", "Ah")).toBeNull();
    expect(read("Batteries du module : 2 x 12 V 17 Ah en série.", "12", "V")).toBeNull();
    expect(read("Deux blocs : 2 x 230 V 16 A.", "16", "A")).toBeNull();
    // ... but not one in an earlier sentence or clause.
    expect(read("Chargeur 2 x 12 V. Capacité : 17 Ah.", "17", "Ah")).toEqual({
      value: "17",
      unit: "Ah",
    });
    expect(read("Capacité de la batterie : 12 Ah.", "12", "mAh")).toBeNull();
    expect(read("Capacité du module : 1800 mAh.", "1800", "mA")).toBeNull();
    expect(read("Conservation des réglages : min. 24 h.", "24", "h")).toBeNull();
    expect(read("Autonomie : 24 à 48 h.", "48", "h")).toBeNull();
    // Adversarial review: a unit that goes on is another unit.
    expect(read("Vitesse du moteur : 1450 min-1.", "1450", "min")).toBeNull();
    expect(read("Vitesse du moteur : 1450 min⁻¹.", "1450", "min")).toBeNull();
    expect(read("Taux de brassage : 6 h-1.", "6", "h")).toBeNull();
    expect(read("Taux de brassage : 6 h⁻¹.", "6", "h")).toBeNull();
    expect(read("Service : 24 h sur 24.", "24", "h")).toBeNull();
    expect(read("Capacité : 17 A.h.", "17", "A")).toBeNull();
    expect(read("Capacité : 17 A h.", "17", "A")).toBeNull();
    expect(read("Capacité : 17 A·h.", "17", "A")).toBeNull();
    expect(read("Capacité : 2600 mA.h.", "2600", "mA")).toBeNull();
    expect(read("Conservation : 2 j 12 h.", "12", "h")).toBeNull();
    // A sentence that ends after the unit is still read.
    expect(read("Autonomie en veille : 72 h. Alarme : 30 min.", "72", "h")).toEqual({
      value: "72",
      unit: "h",
    });
    // Seconds and a number of devices are not read on a datasheet.
    expect(read("Délai de transmission : 10 s.", "10", "s")).toBeNull();
    expect(read("Capacité d'une boucle : 250 u.", "250", "u")).toBeNull();
    // Another unit of the datasheet is read as before, in any case.
    expect(read("Débit nominal : 3 000 M3/H.", "3 000", "m3/h")).toEqual({
      value: "3 000",
      unit: "m3/h",
    });
  });
});

describe("flagOf on low-current units (R62)", () => {
  const q = (
    kind: "electric_charge" | "duration" | "device_count",
    comparator: "le" | "ge",
    threshold: string,
    unit: string,
    tolerance: string | null = null,
  ) => ({ kind, comparator, threshold, unit, tolerance });
  it("compares across multiples of one dimension, exactly, and leaves the rest to a person", () => {
    expect(flagOf("12", "Ah", q("electric_charge", "ge", "17", "Ah"))).toBe("gap");
    expect(flagOf("17", "Ah", q("electric_charge", "ge", "17", "Ah"))).toBe("within");
    expect(flagOf("1800", "mAh", q("electric_charge", "ge", "2", "Ah"))).toBe("gap");
    expect(flagOf("2500", "mAh", q("electric_charge", "ge", "2", "Ah"))).toBe("within");
    expect(flagOf("48", "h", q("duration", "ge", "72", "h"))).toBe("gap");
    // Exactly at the bound across hours and minutes (a minute is not a decimal fraction of an hour).
    expect(flagOf("0.5", "h", q("duration", "ge", "30", "min"))).toBe("within");
    expect(flagOf("0,5", "h", q("duration", "ge", "30", "min"))).toBe("within");
    expect(flagOf("29", "min", q("duration", "ge", "0.5", "h"))).toBe("gap");
    expect(flagOf("30", "min", q("duration", "ge", "0.5", "h"))).toBe("within");
    expect(flagOf("90", "min", q("duration", "le", "1,5", "h"))).toBe("within");
    expect(flagOf("91", "min", q("duration", "le", "1,5", "h"))).toBe("gap");
    expect(flagOf("71", "h", q("duration", "ge", "72", "h", "1"))).toBe("within");
    // Another dimension, a mega prefix, an unread unit: to compare.
    expect(flagOf("12", "Ah", q("duration", "ge", "17", "h"))).toBe("to_compare");
    expect(flagOf("12", "h", q("electric_charge", "ge", "17", "Ah"))).toBe("to_compare");
    expect(flagOf("2", "MAh", q("electric_charge", "ge", "17", "Ah"))).toBe("to_compare");
    expect(flagOf("12", "Ah", q("electric_charge", "ge", "2", "MAh"))).toBe("to_compare");
    expect(flagOf("250", "u", q("device_count", "ge", "200", "u"))).toBe("to_compare");
    expect(flagOf("10", "s", q("duration", "ge", "1", "h"))).toBe("to_compare");
    expect(flagOf(null, null, q("device_count", "ge", "200", "u"))).toBe("to_compare");
  });
});

describe("readValue on sprinkler units (R69)", () => {
  const read = (
    passage: string,
    value: string,
    unit: string,
    language: "french" | "english" = "french",
  ) => readValue(language, passage, value, unit);
  it("reads each sprinkler unit, the L in either case, and nothing that goes on", () => {
    const cases: [string, string, string][] = [
      ["Débit de décharge : 75 l/min.", "75", "l/min"],
      ["Débit de décharge : 75 L/min.", "75", "L/min"],
      ["Densité de décharge : 5 mm/min.", "5", "mm/min"],
      ["Densité de décharge : 5 l/min/m2.", "5", "l/min/m2"],
      ["Densité de décharge : 5 l/min/m².", "5", "l/min/m2"],
      ["Densité de décharge : 5 L/min/m².", "5", "l/min/m2"],
      ["Facteur K : 80 l/min/bar0.5.", "80", "l/min/bar0.5"],
      ["Facteur K : 80 L/min/bar0.5.", "80", "l/min/bar0.5"],
      ["Facteur K : 80 l/min/bar^0.5.", "80", "l/min/bar^0.5"],
      ["Pression : 500 mbar.", "500", "mbar"],
      ["Perte de charge : 12 mbar/m.", "12", "mbar/m"],
      ["Perte de charge : 0,5 bar/m.", "0,5", "bar/m"],
      ["Perte de charge : 20 kPa/m.", "20", "kPa/m"],
      ["Perte de charge : 20 000 Pa/m.", "20 000", "Pa/m"],
    ];
    for (const [passage, value, unit] of cases)
      expect(read(passage, value, unit), passage).toEqual({ value, unit });
    expect(read("Pressure drop: 40 mbar.", "40", "mbar", "english")).toEqual({
      value: "40",
      unit: "mbar",
    });
  });

  it("refuses a mega prefix, a unit inside a word, another unit and a unit that goes on", () => {
    expect(read("Pression : 5 Mbar.", "5", "mbar")).toBeNull();
    expect(read("Pression : 5 Mbar.", "5", "Mbar")).toBeNull();
    expect(read("Pression : 5 MBAR.", "5", "mbar")).toBeNull();
    expect(read("Perte de charge : 5 Mbar/m.", "5", "mbar/m")).toBeNull();
    expect(read("Perte de charge : 5 MPa/m.", "5", "Pa/m")).toBeNull();
    // A unit inside a word.
    expect(read("Conditionnement : 12 barrettes de montage.", "12", "bar")).toBeNull();
    expect(read("The skid is delivered with 4 barrier rails.", "4", "bar", "english")).toBeNull();
    // A flow is not read where the unit goes on ("l/min/m2", "l/min/bar0.5"), a millimetre not
    // before "/min", a pressure not where it is a linear loss.
    expect(read("Densité : 5 l/min/m2.", "5", "l/min")).toBeNull();
    expect(read("Facteur K : 80 l/min/bar0.5.", "80", "l/min")).toBeNull();
    expect(read("Densité : 5 mm/min.", "5", "mm")).toBeNull();
    expect(read("Perte de charge : 12 mbar/m.", "12", "mbar")).toBeNull();
    expect(read("Perte de charge : 0,5 bar/m.", "0,5", "bar")).toBeNull();
    expect(read("Perte de charge : 20 kPa/m.", "20", "kPa")).toBeNull();
    // A unit that goes on after a joining mark.
    expect(read("Densité : 5 l/min·m2.", "5", "l/min")).toBeNull();
    expect(read("Densité : 5 l/min.m2.", "5", "l/min")).toBeNull();
    expect(read("Pression : 6 mbar-1.", "6", "mbar")).toBeNull();
    // The K factor in another spelling or in the American unit system is never read.
    expect(read("Équivalent américain : K 5,6 gpm/psi^0.5.", "5,6", "l/min/bar0.5")).toBeNull();
    expect(read("Équivalent américain : K 5,6 gpm/psi^0.5.", "5,6", "gpm/psi^0.5")).toBeNull();
    expect(read("Facteur K : 80 l/min/bar½.", "80", "l/min/bar½")).toBeNull();
    expect(read("Facteur K : 80 l/min/√bar.", "80", "l/min/√bar")).toBeNull();
    expect(read("Facteur K : 80 l/min/bar0.55.", "80", "l/min/bar0.5")).toBeNull();
  });

  it("refuses a value the sentence around it changes", () => {
    // A temperature before a pressure, a thread, a nominal diameter, a range's upper bound.
    const line = "Ampoule à 68 °C, pression d'essai du corps : 30 bar.";
    expect(read(line, "68", "bar")).toBeNull();
    expect(read(line, "30", "bar")).toEqual({ value: "30", unit: "bar" });
    expect(read("Raccordement : filetage 1/2 po, DN 15.", "15", "mm")).toBeNull();
    expect(read("Plage de pression : de 0,5 à 12 bar.", "12", "bar")).toBeNull();
    expect(read("Plage de pression : de 0,5 à 12 bar.", "0,5", "bar")).toBeNull();
    // A multiplier or a minimum before the value.
    expect(read("Deux pompes, 2 x 1500 l/min en tout.", "1500", "l/min", "english")).toBeNull();
    expect(read("Required inlet pressure: min. 0.5 bar.", "0.5", "bar", "english")).toBeNull();
    expect(read("Pression d'alimentation : min. 0,35 bar.", "0,35", "bar")).toBeNull();
    expect(read("Pression d'alimentation : max. 6 bar.", "6", "bar")).toBeNull();
    // Another grouping than the document's.
    expect(read("Rated flow: 1,200 l/min.", "1,200", "l/min", "english")).toBeNull();
    expect(read("Rated flow: 1.200 l/min.", "1.200", "l/min")).toBeNull();
  });
});

describe("flagOf on sprinkler units (R69)", () => {
  const s = (
    kind: "volume_flow" | "pressure" | "flow_per_area" | "k_factor" | "pressure_per_length",
    comparator: "le" | "ge",
    threshold: string,
    unit: string,
    tolerance: string | null = null,
  ) => ({ kind, comparator, threshold, unit, tolerance });
  it("compares across the units of one dimension, exactly", () => {
    // Flows: 1 l/min is 0.06 m3/h and 1 l/s is 60 l/min.
    expect(flagOf("72", "m³/h", s("volume_flow", "ge", "1 500", "l/min"))).toBe("gap");
    expect(flagOf("90", "m³/h", s("volume_flow", "ge", "1 500", "l/min"))).toBe("within");
    expect(flagOf("25", "l/s", s("volume_flow", "ge", "1 500", "l/min"))).toBe("within");
    expect(flagOf("1 499", "l/min", s("volume_flow", "ge", "25", "l/s"))).toBe("gap");
    expect(flagOf("75", "L/min", s("volume_flow", "ge", "75", "l/min"))).toBe("within");
    // Pressures: 1 bar is 1000 mbar, 100 kPa.
    expect(flagOf("500", "mbar", s("pressure", "le", "0,5", "bar"))).toBe("within");
    expect(flagOf("501", "mbar", s("pressure", "le", "0,5", "bar"))).toBe("gap");
    expect(flagOf("10 000", "mbar", s("pressure", "ge", "12", "bar"))).toBe("gap");
    expect(flagOf("5800", "mbar", s("pressure", "ge", "6", "bar"))).toBe("gap");
    expect(flagOf("600", "kPa", s("pressure", "ge", "6 000", "mbar"))).toBe("within");
    expect(flagOf("8.5", "bar", s("pressure", "ge", "8", "bar"))).toBe("within");
    expect(flagOf("90", "mbar", s("pressure", "ge", "100", "mbar", "10"))).toBe("within");
    // Densities: a millimetre per minute is a litre per minute per square metre.
    expect(flagOf("5", "mm/min", s("flow_per_area", "ge", "5", "l/min/m²"))).toBe("within");
    expect(flagOf("4,9", "l/min/m2", s("flow_per_area", "ge", "5", "mm/min"))).toBe("gap");
    // Linear losses: 1 bar/m is 100 kPa/m, 1000 mbar/m, 100 000 Pa/m.
    expect(flagOf("0,5", "bar/m", s("pressure_per_length", "le", "50", "kPa/m"))).toBe("within");
    expect(flagOf("500", "mbar/m", s("pressure_per_length", "le", "50", "kPa/m"))).toBe("within");
    expect(flagOf("501", "mbar/m", s("pressure_per_length", "le", "50", "kPa/m"))).toBe("gap");
    expect(flagOf("51 000", "Pa/m", s("pressure_per_length", "le", "50", "kPa/m"))).toBe("gap");
    // The K factor compares with a K factor only, in either spelling.
    expect(flagOf("80", "l/min/bar0.5", s("k_factor", "ge", "115", "l/min/bar0.5"))).toBe("gap");
    expect(flagOf("115", "l/min/bar0.5", s("k_factor", "ge", "115", "l/min/bar^0.5"))).toBe(
      "within",
    );
  });

  it("leaves other dimensions, a mega prefix and the K factor beside a flow to a person", () => {
    // The K factor is a dimension of its own.
    expect(flagOf("80", "l/min/bar0.5", s("volume_flow", "ge", "75", "l/min"))).toBe("to_compare");
    expect(flagOf("80", "l/min", s("k_factor", "ge", "75", "l/min/bar0.5"))).toBe("to_compare");
    expect(flagOf("80", "l/min/bar0.5", s("pressure", "ge", "75", "bar"))).toBe("to_compare");
    expect(flagOf("80", "bar", s("k_factor", "ge", "75", "l/min/bar0.5"))).toBe("to_compare");
    // A pressure against a linear loss, a flow against a density, a density against a flow.
    expect(flagOf("5", "bar", s("pressure_per_length", "le", "50", "kPa/m"))).toBe("to_compare");
    expect(flagOf("5", "l/min", s("flow_per_area", "ge", "5", "mm/min"))).toBe("to_compare");
    expect(flagOf("5", "mm/min", s("volume_flow", "ge", "5", "l/min"))).toBe("to_compare");
    // A mega prefix on either side, the American K factor, an unread spelling.
    expect(flagOf("5", "Mbar", s("pressure", "ge", "1", "bar"))).toBe("to_compare");
    expect(flagOf("5", "bar", s("pressure", "ge", "1", "Mbar"))).toBe("to_compare");
    expect(flagOf("5,6", "gpm/psi^0.5", s("k_factor", "ge", "80", "l/min/bar0.5"))).toBe(
      "to_compare",
    );
    expect(flagOf("80", "l/min/bar½", s("k_factor", "ge", "75", "l/min/bar0.5"))).toBe(
      "to_compare",
    );
  });
});

describe("readValue on piping units (R78)", () => {
  const read = (
    passage: string,
    value: string,
    unit: string,
    language: "french" | "english" = "french",
  ) => readValue(language, passage, value, unit);
  it("reads a metre of water column with or without its inner space, a litre and a loss per metre", () => {
    const cases: [string, string, string][] = [
      ["Hauteur manométrique : 9 mCE.", "9", "mCE"],
      ["Hauteur manométrique : 9 m CE.", "9", "m CE"],
      ["Hauteur manométrique : 9 m CE.", "9", "mCE"],
      ["Hauteur manométrique : 9,5 mCE.", "9,5", "mCE"],
      ["Hauteur à débit nul : 12 m CE à 1 450 min-1.", "12", "m CE"],
      ["Volume utile : 300 l.", "300", "l"],
      ["Volume utile : 300 L.", "300", "L"],
      ["Volume utile : 1 200 l.", "1 200", "l"],
      ["Perte linéique : 12 W/m.", "12", "W/m"],
      ["Perte linéique : 12 w/m.", "12", "W/m"],
    ];
    for (const [passage, value, unit] of cases)
      expect(read(passage, value, unit), passage).toEqual({ value, unit });
    expect(read("Useful volume of the vessel: 250 l.", "250", "l", "english")).toEqual({
      value: "250",
      unit: "l",
    });
  });

  it("refuses a capital M before the letters, with or without a space, never reading milli", () => {
    for (const unit of ["MCE", "M CE", "MWC"])
      expect(read("Hauteur maximale : 14 MCE.", "14", unit), unit).toBeNull();
    expect(read("Hauteur maximale : 14 MCE.", "14", "mCE")).toBeNull();
    expect(read("Hauteur maximale : 14 M CE.", "14", "mCE")).toBeNull();
    expect(read("Hauteur maximale : 14 M CE.", "14", "m CE")).toBeNull();
    expect(read("Perte linéique : 5 MW/m.", "5", "W/m")).toBeNull();
    expect(read("Perte linéique : 5 MW/m.", "5", "MW/m")).toBeNull();
  });

  it("never reads 12 m CE as twelve metres, nor a metre inside a word", () => {
    expect(read("Hauteur à débit nul : 12 m CE à 1 450 min-1.", "12", "m")).toBeNull();
    expect(read("Hauteur à débit nul : 12 m ce.", "12", "m")).toBeNull();
    expect(read("Longueur de la gaine : 12 m de long.", "12", "m")).toEqual({
      value: "12",
      unit: "m",
    });
    // A word that starts with ce is not a metre of water column's CE.
    expect(read("Longueur : 12 m central.", "12", "m")).toEqual({ value: "12", unit: "m" });
    expect(read("Hauteur : 12 m centrale.", "12", "m CE")).toBeNull();
  });

  it("refuses a unit that goes on, inside a word or in full", () => {
    expect(read("Conductivité thermique : 0,035 W/m.K.", "0,035", "W/m")).toBeNull();
    expect(read("Conductivity: 0.035 W/m.K.", "0.035", "W/m", "english")).toBeNull();
    expect(read("Flux thermique : 12 W/m2.", "12", "W/m")).toBeNull();
    expect(read("Conductivité : 0,035 W/mK.", "0,035", "W/m")).toBeNull();
    expect(read("Conductivité : 0,035 W/m·K.", "0,035", "W/m")).toBeNull();
    expect(read("Remplissage : 5 litres de fluide.", "5", "l")).toBeNull();
    expect(read("Remplissage : 5 l/s.", "5", "l")).toBeNull();
    expect(read("Remplissage : 5 l/min.", "5", "l")).toBeNull();
    expect(read("Fourniture : 6 barres de fixation.", "6", "bar")).toBeNull();
    expect(read("Kit : 6 barrel clamps.", "6", "bar", "english")).toBeNull();
    // Units that already go on, now beside a head: a pump speed, a flow per hour.
    expect(read("Hauteur à débit nul : 12 m CE à 1 450 min-1.", "1 450", "min")).toBeNull();
    expect(read("Vitesse : 1 450 min-1.", "1 450", "min")).toBeNull();
  });

  it("refuses a conductivity written another way as a loss per metre (review M2)", () => {
    for (const [passage, value, language] of [
      ["Conductivité thermique : 0,035 W/m K.", "0,035", "french"],
      ["Conductivité thermique : 0,035 W/m°C.", "0,035", "french"],
      ["Conductivité thermique : 0,035 W/m.°C.", "0,035", "french"],
      ["Conductivité thermique : 0,035 W/m °C.", "0,035", "french"],
      ["Conductivité thermique : 0,035 W/m-K.", "0,035", "french"],
      ["Conductivité thermique : 0,035 W/m · K.", "0,035", "french"],
      ["Conductivité thermique : 0,035 w/m k", "0,035", "french"],
      ["Thermal conductivity: 0.035 W/m K, thickness 30 mm.", "0.035", "english"],
      ["Thermal conductivity: 0.035 W/m°C.", "0.035", "english"],
      ["Thermal conductivity: 0.035 W/m.°C.", "0.035", "english"],
      ["Thermal conductivity: 0.035 W/m °C.", "0.035", "english"],
    ] as const)
      expect(read(passage, value, "W/m", language), passage).toBeNull();
    // A loss per metre followed by another word, or by a K that starts a word, is still read.
    expect(read("Perte linéique : 12 W/m, kit de pose.", "12", "W/m")).toEqual({
      value: "12",
      unit: "W/m",
    });
    expect(read("Perte linéique : 12 W/m kg.", "12", "W/m")).toEqual({ value: "12", unit: "W/m" });
  });

  it("refuses a head written in another way as a length, and a unit followed by a slash (review S1)", () => {
    for (const passage of [
      "Hauteur manométrique : 12 m WC.",
      "Hauteur manométrique : 12 m wc.",
      "Hauteur manométrique : 12 m C.E.",
      "Hauteur manométrique : 12 m c.e à débit nul.",
      "Hauteur manométrique : 12 m H2O.",
      "Hauteur manométrique : 12 m de colonne d'eau.",
      "Hauteur manométrique : 12 m d’eau.",
      "Hauteur manométrique : 12 m d'eau.",
    ])
      expect(read(passage, "12", "m"), passage).toBeNull();
    expect(read("Pump head: 12 m WC.", "12", "m", "english")).toBeNull();
    expect(read("Pump head: 12 m H2O.", "12", "m", "english")).toBeNull();
    // A length still read: a metre followed by an ordinary word or by "wcm" is not a head.
    expect(read("Longueur : 12 m wcm.", "12", "m")).toEqual({ value: "12", unit: "m" });
    // A unit followed by a slash and a unit is another unit, spaced or not.
    expect(read("Perte de charge : 0.02 mCE / m.", "0.02", "mCE")).toBeNull();
    expect(read("Perte de charge : 0,02 mCE/m.", "0,02", "mCE")).toBeNull();
    expect(read("Perte de charge : 0,02 m CE / m.", "0,02", "m CE")).toBeNull();
    expect(read("Débit de remplissage : 5 l / min.", "5", "l")).toBeNull();
    expect(read("Débit de remplissage : 5 l /min.", "5", "l")).toBeNull();
    expect(read("Perte linéique : 12 W/m / K.", "12", "W/m")).toBeNull();
    expect(read("Perte linéique : 12 W/m /m2.", "12", "W/m")).toBeNull();
    // A steel grade is not a litre.
    for (const passage of [
      "Corps en inox 316 L, volume utile 250 l.",
      "Corps en inox 316L, volume utile 250 l.",
      "Corps en inox 304 L.",
      "Corps en inox 304L.",
      "Body in 316 l stainless steel.",
    ])
      expect(read(passage, passage.includes("304") ? "304" : "316", "l"), passage).toBeNull();
    expect(read("Corps en inox 316L, volume utile 250 l.", "250", "l")).toEqual({
      value: "250",
      unit: "l",
    });
  });

  it("refuses a pressure class, a nominal diameter, a thread size, a temperature and a multiplier", () => {
    expect(read("Raccordement : brides PN 16, DN 50, taraudage 1/2 po.", "16", "bar")).toBeNull();
    expect(read("Raccordement : brides PN 16, DN 50, taraudage 1/2 po.", "50", "mm")).toBeNull();
    expect(read("Raccordement : brides PN 16, DN 50, taraudage 1/2 po.", "2", "bar")).toBeNull();
    expect(read("Fluide à 110 °C, pression d'essai : 1 600 kPa.", "110", "kPa")).toBeNull();
    expect(read("Fluide à 110 °C, pression d'essai : 1 600 kPa.", "1 600", "kPa")).toEqual({
      value: "1 600",
      unit: "kPa",
    });
    expect(read("Version double, 2 x 4 l/s en tout.", "4", "l/s")).toBeNull();
    expect(read("Plage de débit réglable : de 2 à 18 m³/h.", "18", "m³/h")).toBeNull();
    expect(read("Température : -10 to 110 °C, essai : 9 bar.", "10", "bar")).toBeNull();
  });
});

describe("flagOf on piping units (R78)", () => {
  const p = (
    kind: "pressure" | "volume" | "power_per_length" | "volume_flow" | "power",
    comparator: "le" | "lt" | "ge" | "gt",
    threshold: string,
    unit: string,
    tolerance: string | null = null,
  ) => ({ kind, comparator, threshold, unit, tolerance });
  it("compares across the units of one dimension, exactly: a metre of water column is 9.80665 kPa", () => {
    // 9 mCE is 88.25985 kPa: 85 kPa falls short, 88.26 kPa meets it.
    expect(flagOf("85", "kPa", p("pressure", "ge", "9", "mCE"))).toBe("gap");
    expect(flagOf("88,25", "kPa", p("pressure", "ge", "9", "mCE"))).toBe("gap");
    expect(flagOf("88,26", "kPa", p("pressure", "ge", "9", "mCE"))).toBe("within");
    expect(flagOf("9", "mCE", p("pressure", "ge", "88,25985", "kPa"))).toBe("within");
    expect(flagOf("9", "m CE", p("pressure", "ge", "88,25986", "kPa"))).toBe("gap");
    expect(flagOf("12", "m CE", p("pressure", "le", "15", "mCE"))).toBe("within");
    expect(flagOf("16", "mCE", p("pressure", "le", "15", "m CE"))).toBe("gap");
    // 1 bar is 10.1972 mCE: 1 bar against at most 10 mCE is a gap, 0.98 bar is within.
    expect(flagOf("1", "bar", p("pressure", "le", "10", "mCE"))).toBe("gap");
    expect(flagOf("0,98", "bar", p("pressure", "le", "10", "mCE"))).toBe("within");
    expect(flagOf("900", "mbar", p("pressure", "le", "10", "mCE"))).toBe("within");
    expect(flagOf("1 200", "mbar", p("pressure", "ge", "1,5", "bar"))).toBe("gap");
    expect(flagOf("1 200", "kPa", p("pressure", "ge", "10", "bar"))).toBe("within");
    expect(flagOf("6", "bar", p("pressure", "ge", "600", "kPa"))).toBe("within");
    expect(flagOf("5,99", "bar", p("pressure", "ge", "600", "kPa"))).toBe("gap");
    // The tolerance of the requirement widens the bound in its own unit.
    expect(flagOf("85", "kPa", p("pressure", "ge", "9", "mCE", "0,5"))).toBe("within");
    // Powers, flows and the litre.
    expect(flagOf("900", "W", p("power", "le", "0,75", "kW"))).toBe("gap");
    expect(flagOf("700", "W", p("power", "le", "0,75", "kW"))).toBe("within");
    expect(flagOf("4", "l/s", p("volume_flow", "ge", "12", "m³/h"))).toBe("within");
    expect(flagOf("3", "l/s", p("volume_flow", "ge", "12", "m³/h"))).toBe("gap");
    expect(flagOf("30", "l/h", p("volume_flow", "le", "600", "l/h"))).toBe("within");
    expect(flagOf("250", "l", p("volume", "ge", "300", "l"))).toBe("gap");
    expect(flagOf("300", "L", p("volume", "ge", "300", "l"))).toBe("within");
    expect(flagOf("12", "W/m", p("power_per_length", "le", "15", "W/m"))).toBe("within");
    expect(flagOf("16", "W/m", p("power_per_length", "le", "15", "w/m"))).toBe("gap");
  });

  it("leaves other dimensions, a mega prefix and unread spellings to a person", () => {
    // A loss per metre is a dimension of its own: against a power or a pressure it is to compare.
    expect(flagOf("12", "W/m", p("power", "le", "15", "W"))).toBe("to_compare");
    expect(flagOf("12", "W", p("power_per_length", "le", "15", "W/m"))).toBe("to_compare");
    expect(flagOf("12", "W/m", p("pressure", "le", "15", "bar"))).toBe("to_compare");
    // A volume compares with a volume only, a head with a pressure only.
    expect(flagOf("250", "l", p("volume_flow", "ge", "300", "l/h"))).toBe("to_compare");
    expect(flagOf("250", "l/h", p("volume", "ge", "300", "l"))).toBe("to_compare");
    expect(flagOf("12", "mCE", p("power", "le", "15", "kW"))).toBe("to_compare");
    // A mega prefix on either side is never read as milli, with or without the space.
    expect(flagOf("12", "MCE", p("pressure", "le", "15", "mCE"))).toBe("to_compare");
    expect(flagOf("12", "M CE", p("pressure", "le", "15", "mCE"))).toBe("to_compare");
    expect(flagOf("12", "mCE", p("pressure", "le", "15", "MCE"))).toBe("to_compare");
    expect(flagOf("12", "MW/m", p("power_per_length", "le", "15", "W/m"))).toBe("to_compare");
    // Another spelling of the head is not read: the water-column unit of an English reader.
    expect(flagOf("12", "mWC", p("pressure", "le", "15", "mCE"))).toBe("to_compare");
  });
});

describe("flagOf on electrical units (R55)", () => {
  const e = (
    kind: "current" | "voltage" | "apparent_power" | "illuminance",
    comparator: "le" | "ge",
    threshold: string,
    unit: string,
  ) => ({ kind, comparator, threshold, unit, tolerance: null });
  it("converts between multiples of one dimension and refuses a mega prefix", () => {
    expect(flagOf("0.08", "A", e("current", "le", "50", "mA"))).toBe("gap");
    expect(flagOf("0.05", "A", e("current", "le", "50", "mA"))).toBe("within");
    expect(flagOf("15", "kA", e("current", "ge", "25", "kA"))).toBe("gap");
    expect(flagOf("400", "kVA", e("apparent_power", "ge", "400 000", "VA"))).toBe("within");
    expect(flagOf("3", "lx", e("illuminance", "ge", "5", "lux"))).toBe("gap");
    expect(flagOf("230", "V", e("voltage", "le", "0,25", "kV"))).toBe("within");
    // Different dimensions, or a mega prefix on either side, go to a person.
    expect(flagOf("400", "kVA", e("current", "ge", "630", "A"))).toBe("to_compare");
    expect(flagOf("30", "mA", e("current", "le", "1", "MA"))).toBe("to_compare");
    expect(flagOf("1", "MA", e("current", "le", "30", "mA"))).toBe("to_compare");
  });
});
