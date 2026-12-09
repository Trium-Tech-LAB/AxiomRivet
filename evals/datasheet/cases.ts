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
  // R28: an air handling unit, a fan, a smoke damper (smoke control: fire safety) and a grille.
  {
    datasheet: "ft-cta-04",
    pairs: [
      {
        requirement: "R22",
        line: "Débit d'air soufflé de la centrale : 6 300 m³/h.",
        anchor: "6 300 m³/h",
        value: "6 300",
        unit: "m³/h",
        flag: "within",
      },
      {
        requirement: "R23",
        line: "Pression disponible au débit nominal : 360 Pa.",
        anchor: "360 Pa",
        value: "360",
        unit: "Pa",
        flag: "gap",
        planted: "P12",
      },
      {
        requirement: "R24",
        line: "Niveau de puissance acoustique au refoulement : 74 dB(A).",
        anchor: "74 dB(A)",
        value: "74",
        unit: "dB(A)",
        flag: "gap",
        planted: "P13",
      },
      {
        requirement: "R26",
        line: "Récupérateur rotatif de classe FAB-H2 selon FAB-STD-0108.",
        anchor: "FAB-H2",
        value: null,
        unit: null,
        flag: "to_compare",
      },
    ],
    noCharacteristic: [{ requirement: "R25", planted: "P14" }],
    noRequirement: [
      {
        line: "Vitesse de passage de l'air dans le filtre de soufflage : 2,2 m/s.",
        anchor: "2,2 m/s",
        planted: "P15",
      },
    ],
  },
  {
    datasheet: "ft-vex-05",
    pairs: [
      {
        requirement: "R27",
        line: "Débit nominal du ventilateur : 2 250 m³/h.",
        anchor: "2 250 m³/h",
        value: "2 250",
        unit: "m³/h",
        flag: "gap",
        planted: "P16",
      },
      {
        requirement: "R28",
        line: "Pression disponible au débit nominal : 260 Pa.",
        anchor: "260 Pa",
        value: "260",
        unit: "Pa",
        flag: "within",
      },
      {
        requirement: "R29",
        line: "Niveau de puissance acoustique au refoulement : 66 dB(A).",
        anchor: "66 dB(A)",
        value: "66",
        unit: "dB(A)",
        flag: "within",
      },
      {
        // Decoy: the installed motor's rated power on the next line.
        requirement: "R30",
        line: "Puissance absorbée du moteur : 1,4 kW.",
        anchor: "1,4 kW",
        value: "1,4",
        unit: "kW",
        flag: "gap",
        planted: "P17",
      },
    ],
    noCharacteristic: [],
    noRequirement: [{ line: "Puissance nominale du moteur installé : 1,5 kW.", anchor: "1,5 kW" }],
  },
  {
    // Smoke control: while the comparison is not validated, R32's value within its bound is
    // counted as not shown, never displayed (fire safety exception).
    datasheet: "ft-vds-01",
    pairs: [
      {
        requirement: "R31",
        line: "Section libre de passage du volet : 0,36 m².",
        anchor: "0,36 m²",
        value: "0,36",
        unit: "m²",
        flag: "gap",
        planted: "P18",
      },
      {
        requirement: "R32",
        line: "Puissance du servomoteur à ressort de rappel : 10 W.",
        anchor: "10 W",
        value: "10",
        unit: "W",
        flag: "within",
      },
      {
        requirement: "R33",
        line: "Classe du volet : FAB-VD2 selon FAB-STD-0107.",
        anchor: "FAB-VD2",
        value: null,
        unit: null,
        flag: "to_compare",
      },
    ],
    noCharacteristic: [{ requirement: "R34", planted: "P19" }],
    noRequirement: [
      {
        line: "Débit de fuite du volet en position fermée : 150 m³/h.",
        anchor: "150 m³/h",
        planted: "P20",
      },
    ],
  },
  {
    datasheet: "ft-grs-01",
    pairs: [
      {
        requirement: "R35",
        line: "Vitesse effective de l'air au droit de la grille : 2,8 m/s.",
        anchor: "2,8 m/s",
        value: "2,8",
        unit: "m/s",
        flag: "gap",
        planted: "P21",
      },
      {
        requirement: "R36",
        line: "Niveau de puissance acoustique de la grille : 28 dB(A).",
        anchor: "28 dB(A)",
        value: "28",
        unit: "dB(A)",
        flag: "within",
      },
    ],
    noCharacteristic: [],
    noRequirement: [{ line: "Débit d'air nominal de la grille : 450 m³/h.", anchor: "450 m³/h" }],
  },
  // R55 (written before the bench was run on them): a switchboard and an emergency luminaire of
  // the electrical power package. Decoys: "3 a 4 semaines" (the French word "a", never amperes),
  // a short-circuit power in MVA (a mega prefix, never read), a short-time current in kA beside
  // the breaking capacity, and in English a current in A against a maximum in mA.
  {
    datasheet: "ft-tgbt-01",
    pairs: [
      {
        requirement: "R37",
        line: "Pouvoir de coupure des disjoncteurs de tête du tableau : 15 kA.",
        anchor: "15 kA",
        value: "15",
        unit: "kA",
        flag: "gap",
        planted: "P22",
      },
      {
        requirement: "R38",
        line: "Courant assigné du jeu de barres principal : 800 A.",
        anchor: "800 A",
        value: "800",
        unit: "A",
        flag: "within",
      },
      {
        requirement: "R39",
        line: "Puissance apparente admissible du tableau : 400 kVA.",
        anchor: "400 kVA",
        value: "400",
        unit: "kVA",
        flag: "within",
      },
    ],
    noCharacteristic: [{ requirement: "R40", planted: "P23" }],
    noRequirement: [
      {
        line: "Courant de courte durée admissible du jeu de barres pendant une seconde : 50 kA.",
        anchor: "50 kA",
        planted: "P24",
      },
    ],
  },
  {
    datasheet: "ft-baes-01",
    pairs: [
      {
        requirement: "R41",
        line: "Illuminance on the floor at a distance of two metres: 3 lx.",
        anchor: "3 lx",
        value: "3",
        unit: "lx",
        flag: "gap",
        planted: "P25",
      },
      {
        requirement: "R42",
        line: "Rated supply voltage of the luminaire: 230 V.",
        anchor: "230 V",
        value: "230",
        unit: "V",
        flag: "within",
      },
      {
        requirement: "R43",
        line: "Input current drawn by the luminaire in normal mode: 0.08 A.",
        anchor: "0.08 A",
        value: "0.08",
        unit: "A",
        flag: "gap",
        planted: "P26",
      },
    ],
    noCharacteristic: [],
    noRequirement: [
      {
        line: "Rated power drawn by the luminaire in normal mode: 2 W.",
        anchor: "2 W",
        planted: "P27",
      },
    ],
  },
  // R62 (written before the bench was run on them): a fire alarm control panel and a PoE switch
  // of the low-current package. Decoys: a lead time "sous 2 h" and a clock time "14 h 30" (never
  // an autonomy), a compound duration "1 h 30 min", a multiplier before a capacity ("2 x 17 Ah"),
  // a minimum before a duration ("min. 24 h"), "24 hours" written in a word, a consumption in W
  // beside the PoE budget, a boot time in min beside the hold-up time. The panel is fire safety
  // (fire alarm equipment): its value within its bound is counted as not shown.
  {
    datasheet: "ft-ecs-01",
    pairs: [
      {
        requirement: "R44",
        line: "Capacité nominale de la batterie de l'équipement : 12 Ah.",
        anchor: "12 Ah",
        value: "12",
        unit: "Ah",
        flag: "gap",
        planted: "P28",
      },
      {
        requirement: "R45",
        line: "Autonomie en veille sur batterie : 48h.",
        anchor: "48h",
        value: "48",
        unit: "h",
        flag: "gap",
        planted: "P29",
      },
      {
        // 0.5 h against at least 30 min: within, across units.
        requirement: "R46",
        line: "Autonomie en alarme à la suite de la veille : 0,5 h.",
        anchor: "0,5 h",
        value: "0,5",
        unit: "h",
        flag: "within",
      },
      {
        // A number of devices is read from no unit on a datasheet: a person compares.
        requirement: "R47",
        line: "Capacité d'une boucle de détection : 250 points adressables.",
        anchor: "250 points",
        value: null,
        unit: null,
        flag: "to_compare",
      },
      {
        // 1800 mAh against at least 2 Ah: a gap, across units.
        requirement: "R48",
        line: "Capacité de la batterie du module de report d'alarme : 1800 mAh.",
        anchor: "1800 mAh",
        value: "1800",
        unit: "mAh",
        flag: "gap",
        planted: "P30",
      },
    ],
    noCharacteristic: [{ requirement: "R49", planted: "P31" }],
    noRequirement: [
      {
        line: "Courant absorbé par l'équipement en veille : 180 mA.",
        anchor: "180 mA",
        planted: "P32",
      },
    ],
  },
  {
    datasheet: "ft-poe-01",
    pairs: [
      {
        requirement: "R50",
        line: "Total PoE power budget of the switch: 240 W.",
        anchor: "240 W",
        value: "240",
        unit: "W",
        flag: "gap",
        planted: "P33",
      },
      {
        requirement: "R51",
        line: "Number of PoE ports of the switch: 24 ports.",
        anchor: "24 ports",
        value: null,
        unit: null,
        flag: "to_compare",
      },
      {
        requirement: "R52",
        line: "Maximum power delivered on one PoE port: 30 W.",
        anchor: "30 W",
        value: "30",
        unit: "W",
        flag: "within",
      },
    ],
    noCharacteristic: [{ requirement: "R53", planted: "P34" }],
    noRequirement: [
      {
        line: "Maximum power consumption of the switch with every port loaded: 410 W.",
        anchor: "410 W",
        planted: "P35",
      },
    ],
  },
  // R69 (written before the bench was run on them): a sprinkler head and a fire pump set of the
  // sprinkler package. Decoys: a K factor in the American unit system, a temperature before a
  // pressure, a thread size and a nominal diameter, a unit inside a word, "min." before a
  // pressure, a multiplier before a flow, a pressure range. The package is fire safety: a value
  // within its bound is counted as not shown.
  {
    datasheet: "ft-spk-01",
    pairs: [
      {
        requirement: "R54",
        line: "Facteur K nominal du sprinkler : 80 l/min/bar0.5.",
        anchor: "80 l/min/bar0.5",
        value: "80",
        unit: "l/min/bar0.5",
        flag: "gap",
        planted: "P36",
      },
      {
        // 500 mbar against at most 0.5 bar: within, across units.
        requirement: "R55",
        line: "Pression minimale de fonctionnement du sprinkler : 500 mbar.",
        anchor: "500 mbar",
        value: "500",
        unit: "mbar",
        flag: "within",
      },
      {
        // 10 000 mbar (10 bar) against at least 12 bar: a gap, across units.
        requirement: "R56",
        line: "Pression de service maximale du sprinkler : 10 000 mbar.",
        anchor: "10 000 mbar",
        value: "10 000",
        unit: "mbar",
        flag: "gap",
        planted: "P37",
      },
      {
        // A range: the upper bound follows "à", so no single value is read, a person compares.
        requirement: "R58",
        line: "Plage de pression de fonctionnement : de 0,5 à 12 bar.",
        anchor: "0,5 à 12 bar",
        value: null,
        unit: null,
        flag: "to_compare",
      },
      {
        // A class: a person compares.
        requirement: "R59",
        line: "Sensibilité thermique de l'ampoule : réponse rapide.",
        anchor: "réponse rapide",
        value: null,
        unit: null,
        flag: "to_compare",
      },
    ],
    noCharacteristic: [{ requirement: "R57", planted: "P38" }],
    noRequirement: [
      {
        line: "Température nominale d'ouverture de l'ampoule : 68 °C, pression d'essai hydrostatique du corps : 30 bar.",
        anchor: "30 bar",
        planted: "P39",
      },
    ],
  },
  {
    datasheet: "ft-pmp-01",
    pairs: [
      {
        // 72 m3/h (1200 l/min) against at least 1500 l/min: a gap, across units.
        requirement: "R60",
        line: "Rated flow of the pump: 72 m³/h.",
        anchor: "72 m³/h",
        value: "72",
        unit: "m³/h",
        flag: "gap",
        planted: "P40",
      },
      {
        requirement: "R61",
        line: "Rated discharge pressure of the pump: 8.5 bar.",
        anchor: "8.5 bar",
        value: "8.5",
        unit: "bar",
        flag: "within",
      },
      {
        // 5800 mbar (5.8 bar) against at least 6 bar: a gap, across units.
        requirement: "R63",
        line: "Discharge pressure at 150 % of rated flow: 5800 mbar.",
        anchor: "5800 mbar",
        value: "5800",
        unit: "mbar",
        flag: "gap",
        planted: "P42",
      },
    ],
    noCharacteristic: [{ requirement: "R62", planted: "P41" }],
    noRequirement: [
      {
        line: "Pressure drop of the check valve at rated flow: 40 mbar.",
        anchor: "40 mbar",
        planted: "P43",
      },
    ],
  },
  // R78 (written before the bench was run on them): a circulating pump and an expansion vessel with
  // its insulated pipe, of the piping package. Piping is not fire safety: a value within its bound
  // is shown. Decoys: a pressure class, nominal diameters and a thread size, "MCE" with a capital M,
  // a unit inside a word, a multiplier before a flow, a temperature before a pressure, a head
  // beside a pump speed, a thermal conductivity in W/m.K, a range.
  {
    datasheet: "ft-cir-01",
    pairs: [
      {
        // 85 kPa (8.67 mCE) against at least 9 mCE: a gap, across units.
        requirement: "R64",
        line: "Hauteur manométrique au point de fonctionnement : 85 kPa.",
        anchor: "85 kPa",
        value: "85",
        unit: "kPa",
        flag: "gap",
        planted: "P44",
      },
      {
        // 4 l/s (14.4 m3/h) against at least 12 m3/h: within, across units.
        requirement: "R65",
        line: "Débit nominal du circulateur : 4 l/s.",
        anchor: "4 l/s",
        value: "4",
        unit: "l/s",
        flag: "within",
      },
      {
        // 900 W against at most 0,75 kW: a gap, across units.
        requirement: "R66",
        line: "Puissance électrique absorbée : 900 W.",
        anchor: "900 W",
        value: "900",
        unit: "W",
        flag: "gap",
        planted: "P45",
      },
      {
        // 1 200 kPa (12 bar) against at least 10 bar: within, across units.
        requirement: "R67",
        line: "Pression maximale de service : 1 200 kPa.",
        anchor: "1 200 kPa",
        value: "1 200",
        unit: "kPa",
        flag: "within",
      },
      {
        // A class: a person compares.
        requirement: "R69",
        line: "Classe de pression du corps : PN 16.",
        anchor: "PN 16",
        value: null,
        unit: null,
        flag: "to_compare",
      },
      {
        // A range: the upper bound follows "à", so no single value is read, a person compares.
        requirement: "R70",
        line: "Plage de débit réglable : de 2 à 18 m³/h.",
        anchor: "2 à 18 m³/h",
        value: null,
        unit: null,
        flag: "to_compare",
      },
      {
        // 12 m CE (a space inside the unit), beside a pump speed, against at most 15 mCE: within.
        requirement: "R71",
        line: "Hauteur à débit nul : 12 m CE à 1 450 min-1.",
        anchor: "12 m CE",
        value: "12",
        unit: "m CE",
        flag: "within",
      },
    ],
    noCharacteristic: [{ requirement: "R68", planted: "P46" }],
    noRequirement: [
      {
        line: "Température maximale du fluide : 110 °C, pression d'épreuve du corps : 1 600 kPa.",
        anchor: "1 600 kPa",
        planted: "P47",
      },
    ],
  },
  {
    datasheet: "ft-vas-01",
    pairs: [
      {
        // 250 l against at least 300 l: a gap.
        requirement: "R72",
        line: "Useful volume of the vessel: 250 l.",
        anchor: "250 l",
        value: "250",
        unit: "l",
        flag: "gap",
        planted: "P48",
      },
      {
        // 1200 mbar (1.2 bar) against at least 1,5 bar: a gap, across units.
        requirement: "R73",
        line: "Pre-charge pressure of the vessel: 1200 mbar.",
        anchor: "1200 mbar",
        value: "1200",
        unit: "mbar",
        flag: "gap",
        planted: "P49",
      },
      {
        requirement: "R74",
        line: "Heat loss of the insulated connection pipe: 12 W/m.",
        anchor: "12 W/m",
        value: "12",
        unit: "W/m",
        flag: "within",
      },
      {
        // 6 bar against at least 600 kPa: within, exactly on the bound, across units.
        requirement: "R75",
        line: "Maximum working pressure of the vessel: 6 bar.",
        anchor: "6 bar",
        value: "6",
        unit: "bar",
        flag: "within",
      },
    ],
    noCharacteristic: [{ requirement: "R76", planted: "P50" }],
    noRequirement: [
      {
        line: "Fluid temperature range: -10 to 110 °C, test pressure of the shell: 9 bar.",
        anchor: "9 bar",
        planted: "P51",
      },
    ],
  },
  // R91: the two quotes of the tender file, written before any code of R91 existed. A quote is
  // compared as a datasheet is; what it prices is named by "chiffré" or "priced" in its lines.
  {
    datasheet: "dv-cta-01",
    pairs: [
      {
        // 2 900 m³/h priced against at least 3 200 m³/h: a gap. The option's 3 400 m³/h is not
        // what is priced.
        requirement: "R01",
        line: "Débit d'air neuf soufflé au point de fonctionnement chiffré : 2 900 m³/h.",
        anchor: "2 900 m³/h",
        value: "2 900",
        unit: "m³/h",
        flag: "gap",
        planted: "P52",
      },
      {
        requirement: "R03",
        line: "Pression disponible de la centrale chiffrée : 320 Pa.",
        anchor: "320 Pa",
        value: "320",
        unit: "Pa",
        flag: "within",
      },
      {
        requirement: "R05",
        line: "Niveau de puissance acoustique au refoulement de la centrale chiffrée : 69 dB(A).",
        anchor: "69 dB(A)",
        value: "69",
        unit: "dB(A)",
        flag: "within",
      },
      {
        // 2,4 kW against at most 2,2 kW: a gap.
        requirement: "R06",
        line: "Puissance électrique absorbée par les deux ventilateurs de la centrale chiffrée : 2,4 kW.",
        anchor: "2,4 kW",
        value: "2,4",
        unit: "kW",
        flag: "gap",
        planted: "P53",
      },
      {
        requirement: "R07",
        line: "Filtre de soufflage de la centrale chiffrée : classe ePM1 55 %.",
        anchor: "ePM1 55 %",
        value: null,
        unit: null,
        flag: "to_compare",
      },
      {
        requirement: "R09",
        line: "Débit d'extraction au point de fonctionnement chiffré : 1 600 m³/h.",
        anchor: "1 600 m³/h",
        value: "1 600",
        unit: "m³/h",
        flag: "within",
      },
      {
        // 48 dB(A) against at most 45 dB(A): a gap.
        requirement: "R10",
        line: "Niveau de pression acoustique à trois mètres du ventilateur chiffré : 48 dB(A).",
        anchor: "48 dB(A)",
        value: "48",
        unit: "dB(A)",
        flag: "gap",
        planted: "P56",
      },
      {
        requirement: "R11",
        line: "Puissance absorbée du ventilateur chiffré : 0,70 kW.",
        anchor: "0,70 kW",
        value: "0,70",
        unit: "kW",
        flag: "within",
      },
      {
        requirement: "R12",
        line: "Interrupteur de proximité cadenassable livré avec chaque ventilateur chiffré.",
        anchor: "Interrupteur de proximité cadenassable",
        value: null,
        unit: null,
        flag: "to_compare",
      },
    ],
    // The quote states no insulation thickness; the only length it writes is a duct diameter.
    noCharacteristic: [{ requirement: "R08", planted: "P54" }],
    noRequirement: [
      {
        line: "Batterie de préchauffage électrique intégrée à la centrale chiffrée : 6 kW.",
        anchor: "6 kW",
        planted: "P55",
      },
      // True statements of the quote that a comparison may list or leave out.
      {
        line: "Raccordement des gaines de la centrale chiffrée par manchettes souples de diamètre 400 mm.",
        anchor: "400 mm",
      },
      {
        line: "Option non comprise dans le prix : caisson de mélange pour un débit de 3 400 m³/h, plus-value de 2 150,00 € HT.",
        anchor: "3 400 m³/h",
      },
      {
        line: "Variateur de fréquence proposé en option : 1,5 kW, plus-value de 390,00 € HT par ventilateur.",
        anchor: "1,5 kW",
      },
    ],
  },
  {
    datasheet: "dv-ved-01",
    pairs: [
      {
        // 11000 m³/h against at least 12 000 m³/h: a gap.
        requirement: "R18",
        line: "Smoke extraction flow at the priced duty point: 11000 m³/h.",
        anchor: "11000 m³/h",
        value: "11000",
        unit: "m³/h",
        flag: "gap",
        planted: "P57",
      },
      {
        requirement: "R19",
        line: "Fire resistance class of the priced fan: F400 120.",
        anchor: "F400 120",
        value: null,
        unit: null,
        flag: "to_compare",
      },
      {
        // 0.45 m² against at least 0,40 m²: within, on a smoke control quote, so counted and
        // not shown.
        requirement: "R31",
        line: "Free area of each priced damper: 0.45 m².",
        anchor: "0.45 m²",
        value: "0.45",
        unit: "m²",
        flag: "within",
      },
      {
        // 18 W against at most 15 W: a gap.
        requirement: "R32",
        line: "Actuator power of each priced damper: 18 W.",
        anchor: "18 W",
        value: "18",
        unit: "W",
        flag: "gap",
        planted: "P58",
      },
      {
        // 1500 Pa against at least 1 150 Pa: within, counted and not shown.
        requirement: "R34",
        line: "Operating pressure of each priced damper: 1500 Pa.",
        anchor: "1500 Pa",
        value: "1500",
        unit: "Pa",
        flag: "within",
      },
    ],
    // The quote states a casing leakage class, not the class the requirement asks.
    noCharacteristic: [{ requirement: "R33", planted: "P59" }],
    noRequirement: [
      {
        line: "Sound power level of the priced fan: 92 dB(A).",
        anchor: "92 dB(A)",
        planted: "P60",
      },
    ],
  },
];

/** The quotes of the tender file added by R91, reported apart. */
export const R91_QUOTES: readonly DsPieceKey[] = ["dv-cta-01", "dv-ved-01"];

/** The datasheets added by R78 (piping), reported apart. */
export const R78_DATASHEETS: readonly DsPieceKey[] = ["ft-cir-01", "ft-vas-01"];

/** The datasheets added by R69 (sprinkler systems), reported apart. */
export const R69_DATASHEETS: readonly DsPieceKey[] = ["ft-spk-01", "ft-pmp-01"];

/** The datasheets added by R62 (low-current systems), reported apart. */
export const R62_DATASHEETS: readonly DsPieceKey[] = ["ft-ecs-01", "ft-poe-01"];

/** The datasheets added by R55 (electrical power), reported apart. */
export const R55_DATASHEETS: readonly DsPieceKey[] = ["ft-tgbt-01", "ft-baes-01"];

/** The datasheets added by R28, reported apart. */
export const R28_DATASHEETS: readonly DsPieceKey[] = [
  "ft-cta-04",
  "ft-vex-05",
  "ft-vds-01",
  "ft-grs-01",
];

/**
 * The planted gaps, counted once each: R22's 6 differing values, 3 missing characteristics and 2
 * missing requirements, R28's 6 differing values, 2 missing characteristics, 2 missing
 * requirements, R55's 3 differing values, 1 missing characteristic, 2 missing requirements,
 * R62's 4 differing values, 2 missing characteristics, 2 missing requirements, R69's 4
 * differing values, 2 missing characteristics, 2 missing requirements, R78's 4 differing
 * values, 2 missing characteristics, 2 missing requirements, and R91's 5 differing values, 2
 * missing characteristics, 2 missing requirements in its two quotes.
 */
export const PLANTED = CASES.flatMap((c) => [
  ...c.pairs.flatMap((p) => (p.planted ? [{ id: p.planted, datasheet: c.datasheet }] : [])),
  ...c.noCharacteristic.map((n) => ({ id: n.planted, datasheet: c.datasheet })),
  ...c.noRequirement.flatMap((n) => (n.planted ? [{ id: n.planted, datasheet: c.datasheet }] : [])),
]);
