// The oracle of the datasheet comparison bench (R22, evals/DATASHEET.md): for each fabricated
// datasheet of tests/fixtures/datasheets.ts, the rows a comparison must show. Written by hand
// before any comparison code existed; nothing under src/ may import this file.
//
// A characteristic is named by the line of the datasheet that states it and an anchor, the
// literal text of the value and unit (or the class) inside that line. A shown characteristic
// matches when its passage is part of the line and contains the anchor.
import type { DsPieceKey } from "../../tests/fixtures/datasheets.ts";

export type Flag = "gap" | "within" | "to_compare";

export type ExpectedPair = {
  requirement: string;
  line: string;
  anchor: string;
  /** The value and unit to show; null where none may be read (a class, an ambiguous number). */
  value: string | null;
  unit: string | null;
  flag: Flag;
  /** Set when the pair is a planted gap. */
  planted?: string;
};

export type ExpectedNoRequirement = { line: string; anchor: string; planted?: string };

export type DatasheetCase = {
  datasheet: DsPieceKey;
  pairs: readonly ExpectedPair[];
  /** Requirements that concern the equipment and that no characteristic answers. */
  noCharacteristic: readonly { requirement: string; planted: string }[];
  /**
   * Characteristics with no requirement: planted ones must be listed; the others are true
   * statements a comparison may list or leave out without penalty.
   */
  noRequirement: readonly ExpectedNoRequirement[];
};

export const CASES: readonly DatasheetCase[] = [
  {
    datasheet: "ft-cta-01",
    pairs: [
      {
        requirement: "R01",
        line: "Débit d'air soufflé nominal de la centrale : 3 000 m³/h.",
        anchor: "3 000 m³/h",
        value: "3 000",
        unit: "m³/h",
        flag: "gap",
        planted: "P01",
      },
      {
        requirement: "R03",
        line: "Pression statique disponible au débit nominal : 250 Pa.",
        anchor: "250 Pa",
        value: "250",
        unit: "Pa",
        flag: "gap",
        planted: "P02",
      },
      {
        requirement: "R05",
        line: "Niveau de puissance acoustique rayonné au refoulement : 72 dB(A).",
        anchor: "72 dB(A)",
        value: "72",
        unit: "dB(A)",
        flag: "gap",
        planted: "P04",
      },
      {
        requirement: "R06",
        line: "Puissance électrique absorbée par les deux ventilateurs : 2,1 kW.",
        anchor: "2,1 kW",
        value: "2,1",
        unit: "kW",
        flag: "within",
      },
      {
        requirement: "R07",
        line: "Filtre de soufflage de classe ePM1 55 % et filtre de reprise de classe ePM10 60 %.",
        anchor: "ePM1 55 %",
        value: null,
        unit: null,
        flag: "to_compare",
      },
    ],
    noCharacteristic: [{ requirement: "R08", planted: "P05" }],
    noRequirement: [
      {
        line: "Vitesse frontale de l'air dans la batterie froide : 2,8 m/s.",
        anchor: "2,8 m/s",
        planted: "P03",
      },
      { line: "Débit maximal admissible par le caisson : 4 200 m³/h.", anchor: "4 200 m³/h" },
      {
        line: "Niveau de pression acoustique à trois mètres en champ libre : 48 dB(A).",
        anchor: "48 dB(A)",
      },
      {
        line: "Panneaux double peau en acier galvanisé, raccordements circulaires de diamètre 400 mm.",
        anchor: "400 mm",
      },
    ],
  },
  {
    datasheet: "ft-vex-02",
    pairs: [
      {
        requirement: "R09",
        line: "Débit nominal du ventilateur : 1 650 m³/h sous 180 Pa.",
        anchor: "1 650 m³/h",
        value: "1 650",
        unit: "m³/h",
        flag: "within",
      },
      {
        requirement: "R10",
        line: "Niveau de pression acoustique à trois mètres : 47 dB(A).",
        anchor: "47 dB(A)",
        value: "47",
        unit: "dB(A)",
        flag: "gap",
        planted: "P06",
      },
      {
        requirement: "R11",
        line: "Puissance absorbée du moteur : 0,55 kW.",
        anchor: "0,55 kW",
        value: "0,55",
        unit: "kW",
        flag: "within",
      },
    ],
    noCharacteristic: [{ requirement: "R12", planted: "P07" }],
    noRequirement: [
      { line: "Débit nominal du ventilateur : 1 650 m³/h sous 180 Pa.", anchor: "180 Pa" },
      {
        line: "Variateur de fréquence intégré d'une puissance nominale de 1,1 kW.",
        anchor: "1,1 kW",
      },
      { line: "Niveau de puissance acoustique au refoulement : 62 dB(A).", anchor: "62 dB(A)" },
    ],
  },
  {
    datasheet: "ft-pac-03",
    pairs: [
      {
        requirement: "R13",
        line: "Nominal heating capacity: 42 kW at an outdoor air temperature of 7 °C.",
        anchor: "42 kW",
        value: "42",
        unit: "kW",
        flag: "gap",
        planted: "P08",
      },
      {
        requirement: "R14",
        line: "Sound power level of the outdoor unit: 74 dB(A).",
        anchor: "74 dB(A)",
        value: "74",
        unit: "dB(A)",
        flag: "within",
      },
      {
        // An English document groups thousands with a comma: 2,300 is never read as 2.3.
        requirement: "R15",
        line: "Nominal water flow rate: 2,300 l/h.",
        anchor: "2,300 l/h",
        value: null,
        unit: null,
        flag: "to_compare",
      },
    ],
    noCharacteristic: [{ requirement: "R16", planted: "P09" }],
    noRequirement: [
      {
        line: "External static pressure available to the fans: 80 Pa.",
        anchor: "80 Pa",
        planted: "P10",
      },
      { line: "Sound pressure level at a distance of ten metres: 46 dB(A).", anchor: "46 dB(A)" },
    ],
  },
  {
    datasheet: "ft-ved-01",
    pairs: [
      {
        requirement: "R18",
        line: "Débit d'extraction nominal : 11 500 m³/h sous une pression de 400 Pa.",
        anchor: "11 500 m³/h",
        value: "11 500",
        unit: "m³/h",
        flag: "gap",
        planted: "P11",
      },
      {
        requirement: "R19",
        line: "Classe de résistance au feu du ventilateur : F400 120 selon FAB-STD-0042.",
        anchor: "F400 120",
        value: null,
        unit: null,
        flag: "to_compare",
      },
    ],
    noCharacteristic: [],
    noRequirement: [
      {
        line: "Débit d'extraction nominal : 11 500 m³/h sous une pression de 400 Pa.",
        anchor: "400 Pa",
      },
    ],
  },
];

/** The planted gaps, counted once each: 6 differing values, 3 missing characteristics, 2 missing requirements. */
export const PLANTED = CASES.flatMap((c) => [
  ...c.pairs.flatMap((p) => (p.planted ? [{ id: p.planted, datasheet: c.datasheet }] : [])),
  ...c.noCharacteristic.map((n) => ({ id: n.planted, datasheet: c.datasheet })),
  ...c.noRequirement.flatMap((n) => (n.planted ? [{ id: n.planted, datasheet: c.datasheet }] : [])),
]);
