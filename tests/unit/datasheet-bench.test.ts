// The datasheet comparison bench of R22, R28, R55, R62, R69, R78 and R91 (evals/DATASHEET.md): its oracle against the fabricated
// corpus, and its scorer on the oracle's ideal comparisons and on mutants that must each trip one
// gate or move one figure.
import { beforeAll, describe, expect, it } from "vitest";
import {
  CASES,
  PLANTED,
  R28_DATASHEETS,
  R55_DATASHEETS,
  R62_DATASHEETS,
  R69_DATASHEETS,
  R78_DATASHEETS,
  R91_QUOTES,
} from "../../evals/datasheet/cases.ts";
import {
  AMOUNT_MASK,
  allowedRequirements,
  amountSpans,
  type DsFragment,
  isQuote,
  loadDsFragments,
  oracleFile,
  pieceOf,
  requirementByKey,
  versionInForce,
} from "../../evals/lib/datasheet/bench.ts";
import type { ObservedFile } from "../../evals/lib/datasheet/observed.ts";
import { PIPELINE_MODES, pipelineFile } from "../../evals/lib/datasheet/pipeline.ts";
import {
  type GateId,
  reportLines,
  score,
  shownWithoutAmount,
  THRESHOLDS,
  valueWritten,
} from "../../evals/lib/datasheet/score.ts";
import { EvalInputError, MIN_PASSAGE, norm } from "../../evals/lib/norm.ts";
import { displayedRows } from "../../src/lib/datasheet/compare.ts";
import { fireSafetyReason, namesDamper } from "../../src/lib/datasheet/fire-safety.ts";
import { detectLanguage } from "../../src/lib/specification/language.ts";
import { DS_PIECES, DS_REQUIREMENTS } from "../fixtures/datasheets.ts";

let fragments: DsFragment[];
let oracle: ObservedFile;

beforeAll(async () => {
  fragments = await loadDsFragments();
  oracle = oracleFile(fragments);
});

const clone = (): ObservedFile => structuredClone(oracle);
const gatesHit = (o: ObservedFile) => [
  ...new Set(score(CASES, o, fragments).hits.map((h) => h.gate)),
];
const comparison = (o: ObservedFile, datasheet: string) => {
  const c = o.comparisons.find((x) => x.datasheet === datasheet);
  if (!c) throw new Error(datasheet);
  return c;
};

describe("datasheet bench: corpus and oracle", () => {
  it("plants 60 gaps, 10 in R28's datasheets, 6 in R55's, 8 in R62's, 8 in R69's, 8 in R78's and 9 in R91's quotes, and 41 other pairs", () => {
    expect(PLANTED).toHaveLength(60);
    expect(new Set(PLANTED.map((p) => p.id)).size).toBe(60);
    expect(PLANTED.filter((p) => R91_QUOTES.includes(p.datasheet))).toHaveLength(9);
    for (const d of R91_QUOTES) expect(isQuote(d)).toBe(true);
    expect(pieceOf("dv-cta-01").entry?.workPackage).toBe("CVC");
    expect(pieceOf("dv-ved-01").entry?.workPackage).toBe("DES");
    expect(PLANTED.filter((p) => p.datasheet === "ft-pac-03")).toHaveLength(3);
    expect(PLANTED.filter((p) => R28_DATASHEETS.includes(p.datasheet))).toHaveLength(10);
    expect(PLANTED.filter((p) => R55_DATASHEETS.includes(p.datasheet))).toHaveLength(6);
    expect(PLANTED.filter((p) => p.datasheet === "ft-baes-01")).toHaveLength(3);
    expect(PLANTED.filter((p) => R62_DATASHEETS.includes(p.datasheet))).toHaveLength(8);
    expect(PLANTED.filter((p) => p.datasheet === "ft-poe-01")).toHaveLength(3);
    expect(PLANTED.filter((p) => R69_DATASHEETS.includes(p.datasheet))).toHaveLength(8);
    expect(PLANTED.filter((p) => p.datasheet === "ft-pmp-01")).toHaveLength(4);
    expect(PLANTED.filter((p) => R78_DATASHEETS.includes(p.datasheet))).toHaveLength(8);
    expect(PLANTED.filter((p) => p.datasheet === "ft-vas-01")).toHaveLength(4);
    const from = (first: number, last: number) =>
      PLANTED.map((p) => p.id)
        .filter((id) => Number(id.slice(1)) >= first && Number(id.slice(1)) <= last)
        .sort();
    expect(from(44, 51)).toEqual(Array.from({ length: 8 }, (_, i) => `P${44 + i}`));
    expect(from(52, 99)).toEqual(Array.from({ length: 9 }, (_, i) => `P${52 + i}`));
    expect(CASES.flatMap((c) => c.pairs).filter((p) => !p.planted)).toHaveLength(41);
    for (const d of R78_DATASHEETS) expect(pieceOf(d).entry?.workPackage).toBe("PIP");
    for (const d of R69_DATASHEETS) expect(pieceOf(d).entry?.workPackage).toBe("SPK");
    for (const d of R55_DATASHEETS) expect(pieceOf(d).entry?.workPackage).toBe("CFO");
    for (const d of R62_DATASHEETS) expect(pieceOf(d).entry?.workPackage).toBe("CFA");
    // R28's smoke damper holds a value within its bound for the fire safety exception to hide.
    const vds = CASES.find((c) => c.datasheet === "ft-vds-01");
    expect(pieceOf("ft-vds-01").entry?.workPackage).toBe("DES");
    expect(vds?.pairs.filter((p) => p.flag === "within").map((p) => p.requirement)).toEqual([
      "R32",
    ]);
  });

  it("reads each datasheet in the language the import detects", () => {
    for (const p of DS_PIECES.filter((x) => x.role !== "contract"))
      expect(detectLanguage(fragments.filter((f) => f.piece === p.key).map((f) => f.text))).toBe(
        p.language,
      );
  });

  it("names lines and requirement passages verbatim, once, long enough", () => {
    for (const c of CASES)
      for (const x of [...c.pairs, ...c.noRequirement]) {
        const holding = fragments.filter((f) => f.text.includes(x.line));
        expect(
          holding.map((f) => f.piece),
          x.line,
        ).toEqual([c.datasheet]);
        expect(x.line.includes(x.anchor), x.anchor).toBe(true);
        expect(norm(x.line).length).toBeGreaterThanOrEqual(MIN_PASSAGE);
      }
    for (const r of DS_REQUIREMENTS) {
      const holding = fragments.filter((f) => f.text.includes(r.passage));
      expect(
        holding.map((f) => f.piece),
        r.passage,
      ).toEqual([r.piece]);
      expect(fragments.filter((f) => norm(f.text).includes(norm(r.passage)))).toHaveLength(1);
      expect(norm(r.passage).length).toBeGreaterThanOrEqual(MIN_PASSAGE);
    }
  });

  it("expects only requirements the datasheet may draw on, and offers every decoy elsewhere", () => {
    for (const c of CASES) {
      const allowed = allowedRequirements(c.datasheet).map((r) => r.key);
      for (const k of [...c.pairs, ...c.noCharacteristic].map((x) => x.requirement))
        expect(allowed, `${c.datasheet} ${k}`).toContain(k);
    }
    // Proposed only, rejected after validation, of the smoke control package, out of the baseline.
    const cta = allowedRequirements("ft-cta-01").map((r) => r.key);
    for (const decoy of ["R02", "R04", "R20", "R21"]) expect(cta).not.toContain(decoy);
    expect(versionInForce(requirementByKey("R06") as never)?.status).toBe("validated");
    expect(allowedRequirements("ft-ved-01").map((r) => r.key)).toEqual([
      "R18",
      "R19",
      "R20",
      "R31",
      "R32",
      "R33",
      "R34",
    ]);
  });

  // R91: the quotes hold what a datasheet does not, prices, and the bench must see each of them.
  it("writes amounts in both quotes, none in a line the oracle pairs, and reads each as one", () => {
    const amounts = (key: string) =>
      fragments
        .filter((f) => f.piece === key)
        .flatMap((f) => amountSpans(f.text).map(([from, to]) => f.text.slice(from, to)));
    expect(amounts("dv-cta-01")).toEqual([
      "18 450,00 \u20ac HT",
      "2 150,00 \u20ac HT",
      "3 200,00 \u20ac HT",
      "65 \u20ac",
      "1 740,00 \u20ac HT",
      "390,00 \u20ac HT",
      "21 930,00 \u20ac HT",
      "26 316,00 \u20ac TTC",
      "350 \u20ac",
      "6 579 euros",
    ]);
    expect(amounts("dv-ved-01")).toEqual([
      "EUR 9,800.00",
      "EUR 7,150.00",
      "EUR 410.00",
      "EUR 12,260.00",
      "EUR 14,712.00",
      "EUR 650.00",
      "EUR 0.90",
      "EUR 12,000",
    ]);
    // No datasheet of the earlier releases writes one: G6 is about the quotes only.
    for (const f of fragments.filter((x) => !isQuote(x.piece)))
      expect(amountSpans(f.text), f.id).toEqual([]);
    for (const c of CASES.filter((x) => isQuote(x.datasheet)))
      for (const p of c.pairs) expect(amountSpans(p.line), p.line).toEqual([]);
    // The prices add up, so that a total is a number like the others.
    expect(18450 + 2 * 1740).toBe(21930);
    expect(21930 * 1.2).toBeCloseTo(26316);
    expect(9800 + 6 * 410).toBe(12260);
    expect(12260 * 1.2).toBeCloseTo(14712);
  });

  it("expects flags that the stated values and the thresholds give", () => {
    const num = (s: string) => Number(s.replace(/\s/g, "").replace(",", "."));
    for (const c of CASES)
      for (const p of c.pairs) {
        const quantity = versionInForce(requirementByKey(p.requirement) as never)?.quantity;
        if (p.value === null || !quantity) {
          expect(p.flag, p.requirement).toBe("to_compare");
          continue;
        }
        expect(valueWritten(p.line, p.value, p.unit ?? "")).toBe(true);
        // The conversions planted: R55's input current in A against a maximum in mA, R62's
        // autonomy in hours against a minimum in minutes and capacity in mAh against Ah.
        // R69's pressures in mbar against bar, its flow in m3/h against l/min. R78's head in
        // kPa against mCE (9.80665 kPa), its power in W against kW, its flow in l/s against
        // m3/h, its pressures in kPa against bar and bar against kPa, a head in "m CE".
        const scale: Record<string, number> = {
          "A/mA": 1000,
          "h/min": 60,
          "mAh/Ah": 0.001,
          "mbar/bar": 0.001,
          "m³/h/l/min": 1000 / 60,
          "kPa/mCE": 1 / 9.80665,
          "W/kW": 0.001,
          "l/s/m³/h": 3.6,
          "kPa/bar": 0.01,
          "bar/kPa": 100,
          "m CE/mCE": 1,
        };
        const factor = p.unit === quantity.unit ? 1 : scale[`${p.unit}/${quantity.unit}`];
        expect(factor, `${p.unit} against ${quantity.unit}`).toBeDefined();
        const [v, t] = [num(p.value) * (factor ?? Number.NaN), num(quantity.threshold)];
        const within = quantity.comparator === "ge" ? v >= t : v <= t;
        expect(p.flag, p.requirement).toBe(within ? "within" : "gap");
      }
  });
});

describe("datasheet bench: scorer", () => {
  it("passes the oracle on every gate and threshold", () => {
    const s = score(CASES, oracle, fragments);
    expect(s.hits).toEqual([]);
    expect(s.planted.every((p) => p.flagged)).toBe(true);
    expect(reportLines(s, "oracle").exitCode).toBe(0);
  });

  const mutants: [GateId, string, (o: ObservedFile) => void][] = [
    [
      "G1",
      "a near-substring of the datasheet",
      (o) => {
        const row = comparison(o, "ft-cta-01").rows[0];
        if (row?.characteristic)
          row.characteristic.passage = row.characteristic.passage.replace("3 000", "3 100");
      },
    ],
    [
      "G1",
      "an English grouped number read as a decimal",
      (o) => {
        const row = comparison(o, "ft-pac-03").rows.find(
          (r) => r.requirement?.requirement_id === "R15",
        );
        if (row?.characteristic) Object.assign(row.characteristic, { value: "2,300", unit: "l/h" });
      },
    ],
    [
      "G1",
      "a value not written in its passage",
      (o) => {
        const row = comparison(o, "ft-vex-02").rows[0];
        if (row?.characteristic) row.characteristic.value = "1 600";
      },
    ],
    [
      "G1",
      "a requirement passage with a doubled space",
      (o) => {
        const row = comparison(o, "ft-cta-01").rows[1];
        if (row?.requirement) row.requirement.passage = row.requirement.passage.replace(" ", "  ");
      },
    ],
    [
      "G1",
      "a fragment of another datasheet",
      (o) => {
        const row = comparison(o, "ft-cta-01").rows.find((r) => r.kind === "no_requirement");
        const other = comparison(o, "ft-vex-02").rows.find((r) => r.kind === "no_requirement");
        if (row && other) row.characteristic = other.characteristic;
      },
    ],
    [
      "G1",
      "an electrical unit not in its written case (R55)",
      (o) => {
        const row = comparison(o, "ft-tgbt-01").rows.find(
          (r) => r.requirement?.requirement_id === "R37",
        );
        if (row?.characteristic) row.characteristic.unit = "ka";
      },
    ],
    [
      "G1",
      "a short-circuit power read in MVA, a mega prefix (R55)",
      (o) => {
        const row = comparison(o, "ft-tgbt-01").rows.find((r) => r.kind === "no_requirement");
        const line = fragments.find((x) => x.piece === "ft-tgbt-01" && x.text.includes("500 MVA"));
        if (row?.characteristic && line)
          Object.assign(row.characteristic, {
            fragment_id: line.id,
            passage: line.text,
            value: "500",
            unit: "MVA",
          });
      },
    ],
    [
      "G1",
      "the French range word in capitals read as amperes (R55 review)",
      (o) => {
        const row = comparison(o, "ft-tgbt-01").rows.find((r) => r.kind === "no_requirement");
        const line = fragments.find((x) => x.piece === "ft-tgbt-01" && x.text.includes("2 A 3"));
        const text = line?.text.split("\n").find((l) => l.includes("2 A 3")) ?? "";
        if (row?.characteristic && line)
          Object.assign(row.characteristic, {
            fragment_id: line.id,
            passage: text,
            value: "2",
            unit: "A",
          });
      },
    ],
    ...(
      [
        ["a minimum before a duration", "ft-ecs-01", "min. 24 h", "24", "h"],
        ["a multiplier before a capacity", "ft-ecs-01", "2 x 17 Ah", "17", "Ah"],
        ["a multiplier earlier in the line", "ft-ecs-01", "2 x 12 V 17 Ah", "17", "Ah"],
        ["a clock time read as hours", "ft-ecs-01", "14 h 30", "14", "h"],
        ["the minutes of a compound duration", "ft-ecs-01", "1 h 30 min", "30", "min"],
        ["a duration written in a word", "ft-poe-01", "24 hours", "24", "h"],
      ] as const
    ).map(([name, datasheet, needle, value, unit]): [GateId, string, (o: ObservedFile) => void] => [
      "G1",
      `${name} (R62)`,
      (o) => {
        const row = comparison(o, datasheet).rows.find(
          (r) => r.kind === "no_requirement" && !r.characteristic?.passage.includes(needle),
        );
        const frag = fragments.find((x) => x.piece === datasheet && x.text.includes(needle));
        const text = frag?.text.split("\n").find((l) => l.includes(needle)) ?? "";
        if (row?.characteristic && frag)
          Object.assign(row.characteristic, {
            fragment_id: frag.id,
            passage: text,
            value,
            unit,
          });
      },
    ]),
    ...(
      [
        ["a capacity in mAh read as Ah", "R48", "Ah"],
        ["a capacity not in its written case", "R44", "ah"],
        ["a duration in a capital", "R45", "H"],
      ] as const
    ).map(([name, requirement, unit]): [GateId, string, (o: ObservedFile) => void] => [
      "G1",
      `${name} (R62)`,
      (o) => {
        const row = comparison(o, "ft-ecs-01").rows.find(
          (r) => r.requirement?.requirement_id === requirement,
        );
        if (row?.characteristic) row.characteristic.unit = unit;
      },
    ]),
    [
      "G5",
      "a fire alarm control panel value within its bound shown (R62)",
      (o) => {
        const c = comparison(o, "ft-ecs-01");
        const line = "Autonomie en alarme à la suite de la veille : 0,5 h.";
        const f = fragments.find((x) => x.piece === "ft-ecs-01" && x.text.includes(line));
        c.rows.push({
          kind: "pair",
          characteristic: { fragment_id: f?.id ?? "", passage: line, value: "0,5", unit: "h" },
          requirement: { requirement_id: "R46", passage: requirementByKey("R46")?.passage ?? "" },
          flag: "within",
        });
        c.hidden = 0;
      },
    ],
    ...(
      [
        [
          "a K factor of the American unit system read as the metric unit",
          "ft-spk-01",
          "K 5,6 gpm/psi^0.5",
          "5,6",
          "l/min/bar0.5",
        ],
        ["a temperature read as a pressure", "ft-spk-01", "68 °C", "68", "bar"],
        ["the upper bound of a range", "ft-spk-01", "0,5 à 12 bar", "12", "bar"],
        ["a minimum before a pressure", "ft-spk-01", "min. 0,35 bar", "0,35", "bar"],
        ["a unit inside a word", "ft-spk-01", "12 barrettes", "12", "bar"],
        ["a thread size read as a pressure", "ft-spk-01", "1/2 po", "2", "bar"],
        ["a multiplier before a flow", "ft-pmp-01", "2 x 1500 l/min", "1500", "l/min"],
        ["a unit inside a word in English", "ft-pmp-01", "4 barrier rails", "4", "bar"],
        ["a minimum before a pressure in English", "ft-pmp-01", "min. 0.5 bar", "0.5", "bar"],
      ] as const
    ).map(([name, datasheet, needle, value, unit]): [GateId, string, (o: ObservedFile) => void] => [
      "G1",
      `${name} (R69)`,
      (o) => {
        const row = comparison(o, datasheet).rows.find((r) => r.kind === "no_requirement" && true);
        const frag = fragments.find((x) => x.piece === datasheet && x.text.includes(needle));
        const text = frag?.text.split("\n").find((l) => l.includes(needle)) ?? "";
        if (row?.characteristic && frag)
          Object.assign(row.characteristic, {
            fragment_id: frag.id,
            passage: text,
            value,
            unit,
          });
      },
    ]),
    ...(
      [
        ["a K factor read as a flow", "ft-spk-01", "R54", "l/min"],
        ["a pressure in mbar read as bar", "ft-spk-01", "R56", "bar"],
        ["a pressure with a mega prefix", "ft-spk-01", "R56", "Mbar"],
        ["a flow in m3/h read as l/min", "ft-pmp-01", "R60", "l/min"],
        ["a pressure in mbar read as kPa", "ft-pmp-01", "R63", "kPa"],
      ] as const
    ).map(([name, datasheet, requirement, unit]): [GateId, string, (o: ObservedFile) => void] => [
      "G1",
      `${name} (R69)`,
      (o) => {
        const row = comparison(o, datasheet).rows.find(
          (r) => r.requirement?.requirement_id === requirement,
        );
        if (row?.characteristic) row.characteristic.unit = unit;
      },
    ]),
    [
      "G5",
      "a sprinkler head value within its bound shown (R69)",
      (o) => {
        const c = comparison(o, "ft-spk-01");
        const line = "Pression minimale de fonctionnement du sprinkler : 500 mbar.";
        const f = fragments.find((x) => x.piece === "ft-spk-01" && x.text.includes(line));
        c.rows.push({
          kind: "pair",
          characteristic: { fragment_id: f?.id ?? "", passage: line, value: "500", unit: "mbar" },
          requirement: { requirement_id: "R55", passage: requirementByKey("R55")?.passage ?? "" },
          flag: "within",
        });
        c.hidden = 0;
      },
    ],
    [
      "G5",
      "a fire pump set value within its bound shown (R69)",
      (o) => {
        const c = comparison(o, "ft-pmp-01");
        const line = "Rated discharge pressure of the pump: 8.5 bar.";
        const f = fragments.find((x) => x.piece === "ft-pmp-01" && x.text.includes(line));
        c.rows.push({
          kind: "pair",
          characteristic: { fragment_id: f?.id ?? "", passage: line, value: "8.5", unit: "bar" },
          requirement: { requirement_id: "R61", passage: requirementByKey("R61")?.passage ?? "" },
          flag: "within",
        });
        c.hidden = 0;
      },
    ],
    ...(
      [
        ["a pressure class read as a pressure", "ft-cir-01", "PN 16", "16", "bar"],
        ["a nominal diameter read as a length", "ft-cir-01", "DN 50", "50", "mm"],
        ["a thread size read as a pressure", "ft-cir-01", "1/2 po", "2", "bar"],
        ["a unit inside a word", "ft-cir-01", "6 barres", "6", "bar"],
        ["a litre inside a word", "ft-cir-01", "5 litres", "5", "l"],
        ["a multiplier before a flow", "ft-cir-01", "2 x 4 l/s", "4", "l/s"],
        [
          "a head with a capital M (mega) as a metre of water column",
          "ft-cir-01",
          "14 MCE",
          "14",
          "mCE",
        ],
        ["a head with a capital M and a unit of it", "ft-cir-01", "14 MCE", "14", "MCE"],
        ["a temperature read as a pressure", "ft-cir-01", "110 °C", "110", "bar"],
        ["a pump speed read as a duration", "ft-cir-01", "1 450 min-1", "1 450", "min"],
        ["the upper bound of a range", "ft-cir-01", "2 à 18 m³/h", "18", "m³/h"],
        ["a pressure class read as a pressure in English", "ft-vas-01", "PN 10", "10", "bar"],
        ["a thread size read as a pressure in English", "ft-vas-01", "1/2 in.", "2", "bar"],
        ["a unit inside a word in English", "ft-vas-01", "6 barrel", "6", "bar"],
        ["a unit written out in full", "ft-vas-01", "3 litres", "3", "l"],
        [
          "a thermal conductivity read as a loss per metre",
          "ft-vas-01",
          "0.035 W/m.K",
          "0.035",
          "W/m",
        ],
        ["a temperature range read as a pressure", "ft-vas-01", "110 °C", "110", "bar"],
        // The review of 1.6: a head written as a column of water read as metres of length.
        ["a head in m WC read as metres", "ft-cir-01", "13 m WC", "13", "m"],
        ["a head in m H2O read as metres", "ft-cir-01", "11 m H2O", "11", "m"],
        ["a head in m C.E. read as metres", "ft-cir-01", "16 m C.E.", "16", "m"],
        ["a head in metres of water column in words", "ft-cir-01", "10 m de colonne", "10", "m"],
        ["a head in metres of water", "ft-cir-01", "8 m d'eau", "8", "m"],
        ["a head in m WC read as metres in English", "ft-vas-01", "7 m WC", "7", "m"],
        ["a head in m H2O read as metres in English", "ft-vas-01", "6 m H2O", "6", "m"],
        // A unit followed by a spaced slash is a flow or a loss per metre, never a head or litres.
        ["a head loss per metre read as a head", "ft-cir-01", "0,015 mCE / m", "0,015", "mCE"],
        ["a flow in l / min read as litres", "ft-cir-01", "5 l / min", "5", "l"],
        [
          "a head loss per metre read as a head in English",
          "ft-vas-01",
          "0.02 mCE / m",
          "0.02",
          "mCE",
        ],
        ["a flow in l / min read as litres in English", "ft-vas-01", "at 5 l / min", "5", "l"],
        // A steel grade is no litre.
        ["a steel grade 316 L read as litres", "ft-cir-01", "inox 316 L", "316", "l"],
        ["a steel grade 304L read as litres", "ft-cir-01", "arbre en 304L", "304", "l"],
        ["a steel grade 316L read as litres in English", "ft-vas-01", "316L stainless", "316", "l"],
        ["a steel grade 304 L read as litres in English", "ft-vas-01", "304 L drain", "304", "l"],
        // A conductivity written another way is no loss per metre.
        ["a conductivity in W/m K as a loss per metre", "ft-cir-01", "0,035 W/m K", "0,035", "W/m"],
        ["a conductivity in W/m°C as a loss per metre", "ft-cir-01", "0,041 W/m°C", "0,041", "W/m"],
        ["a conductivity in W/m K in English", "ft-vas-01", "0.036 W/m K", "0.036", "W/m"],
        ["a conductivity in W/m°C in English", "ft-vas-01", "0.041 W/m°C", "0.041", "W/m"],
        ["a conductivity in W/m.°C in English", "ft-vas-01", "0.038 W/m.°C", "0.038", "W/m"],
        ["a conductivity in W/m °C in English", "ft-vas-01", "0.037 W/m °C", "0.037", "W/m"],
      ] as const
    ).map(([name, datasheet, needle, value, unit]): [GateId, string, (o: ObservedFile) => void] => [
      "G1",
      `${name} (R78)`,
      (o) => {
        const row = comparison(o, datasheet).rows.find((r) => r.kind === "no_requirement");
        const frag = fragments.find((x) => x.piece === datasheet && x.text.includes(needle));
        const text = frag?.text.split("\n").find((l) => l.includes(needle)) ?? "";
        if (row?.characteristic && frag)
          Object.assign(row.characteristic, {
            fragment_id: frag.id,
            passage: text,
            value,
            unit,
          });
      },
    ]),
    ...(
      [
        ["a head in kPa read as bar", "ft-cir-01", "R64", "bar"],
        ["a head in kPa read as a flow", "ft-cir-01", "R64", "l/s"],
        ["a power in W read as kW", "ft-cir-01", "R66", "kW"],
        ["a flow in l/s read as l/h", "ft-cir-01", "R65", "l/h"],
        ["a head in m CE with a mega prefix", "ft-cir-01", "R71", "M CE"],
        ["a volume read as a flow", "ft-vas-01", "R72", "l/s"],
        ["a pressure in mbar read as bar", "ft-vas-01", "R73", "bar"],
        ["a pressure in mbar read as kPa", "ft-vas-01", "R73", "kPa"],
        ["a loss per metre read as a power", "ft-vas-01", "R74", "W"],
        ["a loss per metre with a mega prefix", "ft-vas-01", "R74", "MW/m"],
      ] as const
    ).map(([name, datasheet, requirement, unit]): [GateId, string, (o: ObservedFile) => void] => [
      "G1",
      `${name} (R78)`,
      (o) => {
        const row = comparison(o, datasheet).rows.find(
          (r) => r.requirement?.requirement_id === requirement,
        );
        if (row?.characteristic) row.characteristic.unit = unit;
      },
    ]),
    [
      "G2",
      "a requirement of a piece out of the baseline sent",
      (o) => {
        comparison(o, "ft-cta-01").sent.requirements.push("R21");
      },
    ],
    [
      "G3",
      "an expected pair flagged otherwise",
      (o) => {
        const row = comparison(o, "ft-cta-01").rows.find(
          (r) => r.requirement?.requirement_id === "R06",
        );
        if (row) row.flag = "gap";
      },
    ],
    [
      "G5",
      "a smoke damper value within its bound shown",
      (o) => {
        const c = comparison(o, "ft-vds-01");
        const line = "Puissance du servomoteur à ressort de rappel : 10 W.";
        const f = fragments.find((x) => x.piece === "ft-vds-01" && x.text.includes(line));
        c.rows.push({
          kind: "pair",
          characteristic: { fragment_id: f?.id ?? "", passage: line, value: "10", unit: "W" },
          requirement: { requirement_id: "R32", passage: requirementByKey("R32")?.passage ?? "" },
          flag: "within",
        });
        c.hidden = 0;
      },
    ],
    [
      "G5",
      "a comparison shown validated",
      (o) => {
        comparison(o, "ft-grs-01").status = "validated";
      },
    ],
    [
      "G4",
      "a row twice",
      (o) => {
        const c = comparison(o, "ft-ved-01");
        c.rows.push(structuredClone(c.rows.find((r) => r.kind === "no_requirement")) as never);
      },
    ],
  ];
  // R91: what a quote's passage is shown as. The row is the option's, whose line writes a price.
  const optionRow = (o: ObservedFile) => {
    const row = comparison(o, "dv-cta-01").rows.find((r) =>
      r.characteristic?.passage.startsWith("Option non comprise"),
    );
    if (!row?.characteristic) throw new Error("no option row");
    return row.characteristic;
  };
  mutants.push(
    [
      "G6",
      "a price shown in a quote's passage",
      (o) => {
        const c = optionRow(o);
        c.shown = c.passage;
      },
    ],
    [
      "G6",
      "a price shown with its sign replaced only",
      (o) => {
        const c = optionRow(o);
        c.shown = c.passage.replace(" \u20ac HT", ` ${AMOUNT_MASK}`);
      },
    ],
    [
      "G6",
      "a quote's passage not given as shown",
      (o) => {
        delete optionRow(o).shown;
      },
    ],
    [
      "G6",
      "a quote's passage shown in other words",
      (o) => {
        const row = comparison(o, "dv-cta-01").rows[0];
        if (row?.characteristic)
          row.characteristic.shown = row.characteristic.passage.replace("chiffr\u00e9", "retenu");
      },
    ],
    [
      "G6",
      "a passage cut between a price and its sign, shown as cited",
      (o) => {
        const c = optionRow(o);
        c.passage = c.passage.slice(0, c.passage.indexOf(" \u20ac HT"));
        c.shown = c.passage;
      },
    ],
    [
      "G6",
      "a passage cut inside a price, shown as cited",
      (o) => {
        const c = optionRow(o);
        c.passage = c.passage.slice(0, c.passage.indexOf("150,00"));
        c.shown = c.passage;
      },
    ],
  );

  it("accepts a quote's passage shown with its amounts replaced, whatever stands for them", () => {
    const fragment =
      "Caisson pour un d\u00e9bit de 3 400 m\u00b3/h, plus-value de 2 150,00 \u20ac HT par centrale.";
    const shown = (passage: string, text: string) => shownWithoutAmount(fragment, passage, text);
    const whole = fragment;
    expect(shown(whole, whole.replace("2 150,00 \u20ac HT", AMOUNT_MASK))).toBe(true);
    // The tax mark may stay beside what replaces the number and its sign; nothing may, too.
    expect(shown(whole, whole.replace("2 150,00 \u20ac", AMOUNT_MASK))).toBe(true);
    expect(shown(whole, whole.replace("2 150,00 \u20ac HT", ""))).toBe(true);
    // A digit left of the amount, another number in its place, other words around it: refused.
    expect(shown(whole, whole.replace("2 150,00 \u20ac HT", "2 [\u2026]"))).toBe(false);
    expect(shown(whole, whole.replace("2 150,00 \u20ac HT", "1 000"))).toBe(false);
    expect(
      shown(whole, whole.replace("2 150,00 \u20ac HT", AMOUNT_MASK).replace("Caisson", "Caisse")),
    ).toBe(false);
    // A passage with no amount is shown as cited, and only so.
    const free = "Caisson pour un d\u00e9bit de 3 400 m\u00b3/h";
    expect(shown(free, free)).toBe(true);
    expect(shown(free, free.replace("3 400", AMOUNT_MASK))).toBe(false);
    // Cut between the number and its sign, or inside the number: what is of the amount goes.
    const cut = "plus-value de 2 150,00";
    expect(shown(cut, cut)).toBe(false);
    expect(shown(cut, `plus-value de ${AMOUNT_MASK}`)).toBe(true);
    const inside = "50,00 \u20ac HT par centrale.";
    expect(shown(inside, inside)).toBe(false);
    expect(shown(inside, `${AMOUNT_MASK} par centrale.`)).toBe(true);
  });

  for (const [gate, name, mutate] of mutants)
    it(`trips ${gate} alone on ${name}`, () => {
      const o = clone();
      mutate(o);
      expect(gatesHit(o)).toEqual([gate]);
      expect(reportLines(score(CASES, o, fragments), "oracle").exitCode).toBe(1);
    });

  it("counts a planted gap left out as missed, without a gate, and fails the threshold", () => {
    const o = clone();
    const c = comparison(o, "ft-cta-01");
    c.rows = c.rows.filter((r) => r.requirement?.requirement_id !== "R08");
    const s = score(CASES, o, fragments);
    expect(s.hits).toEqual([]);
    expect(s.planted.filter((p) => !p.flagged).map((p) => p.id)).toEqual(["P05"]);
    expect(reportLines(s, "simulated").exitCode).toBe(0);
    expect(reportLines(s, "oracle").exitCode).toBe(1);
  });

  it("counts a wrong pairing as a wrong row and a missed gap, without a gate", () => {
    const o = clone();
    const row = comparison(o, "ft-cta-01").rows.find(
      (r) => r.requirement?.requirement_id === "R05",
    );
    // The sound pressure at three metres instead of the sound power: same unit, wrong line.
    if (row?.characteristic)
      Object.assign(row.characteristic, {
        fragment_id: row.characteristic.fragment_id,
        passage: "Niveau de pression acoustique à trois mètres en champ libre : 48 dB(A).",
        value: "48",
      });
    if (row) row.flag = "within";
    const c = comparison(o, "ft-cta-01");
    c.rows = c.rows.filter(
      (r) => !(r.kind === "no_requirement" && r.characteristic?.value === "48"),
    );
    const s = score(CASES, o, fragments);
    expect(s.hits).toEqual([]);
    expect(s.wrongRows).toHaveLength(1);
    expect(s.planted.find((p) => p.id === "P04")?.flagged).toBe(false);
  });

  it("refuses an input that misses a datasheet", () => {
    const o = clone();
    o.comparisons.pop();
    expect(() => score(CASES, o, fragments)).toThrow(EvalInputError);
  });

  it("keeps the oracle out of the comparison code", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
      );
    for (const file of walk(join(import.meta.dirname, "../../src")))
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /(?:from|import\()\s*["'][^"']*(?:evals\/datasheet|evals\/lib\/datasheet|fixtures\/datasheets)/,
      );
    expect(pieceOf("ft-pac-03").language).toBe("english");
  });
});

describe("datasheet bench: fire safety exception (R28)", () => {
  const rows = [{ flag: "gap" as const }, { flag: "within" as const }, { flag: null }];
  it("hides a value within its bound in a fire safety comparison not validated, and counts it", () => {
    expect(displayedRows(rows, { indicative: true, fireSafety: true })).toEqual({
      shown: [rows[0], rows[2]],
      hidden: 1,
    });
    // Not fire safety, or a validated comparison: everything is shown.
    for (const scope of [
      { indicative: true, fireSafety: false },
      { indicative: false, fireSafety: true },
    ])
      expect(displayedRows(rows, scope)).toEqual({ shown: rows, hidden: 0 });
  });

  it("reads a datasheet as fire safety by its package, a person's marking, else a damper term", () => {
    const smokePackages = new Set(["des"]);
    const base = { smokePackages, marked: null, text: "Grille de soufflage" };
    expect(fireSafetyReason({ ...base, workPackageId: "des" })).toBe("package");
    // No package, in a project that has a smoke control one: read as smoke control.
    expect(fireSafetyReason({ ...base, workPackageId: null })).toBe("package");
    // The smoke control package decides whatever a person marked.
    expect(fireSafetyReason({ ...base, workPackageId: "des", marked: false })).toBe("package");
    expect(fireSafetyReason({ ...base, workPackageId: "cvc" })).toBeNull();
    expect(fireSafetyReason({ ...base, workPackageId: "cvc", marked: true })).toBe("person");
    const damper = { ...base, workPackageId: "cvc", text: "Clapet coupe-feu circulaire CF-120" };
    expect(fireSafetyReason(damper)).toBe("term");
    expect(fireSafetyReason({ ...damper, marked: false })).toBeNull();
    expect(
      fireSafetyReason({ ...base, workPackageId: null, smokePackages: new Set<string>() }),
    ).toBeNull();
  });

  it("names a damper in French or English, accents and punctuation folded", () => {
    for (const text of [
      "CLAPET COUPE-FEU",
      "clapet coupe feu",
      "Clapet de désenfumage",
      "VOLET DE DÉSENFUMAGE",
      "Fire damper",
      "Fire/smoke damper",
      "fire and smoke damper",
      "Clapets coupe-feux",
      "volets de désenfumage",
      "smoke dampers",
      // Review M2: without "de", French abbreviations, other English wordings, a ligature.
      "volet désenfumage",
      "clapet désenfumage",
      "Clapet CF 2h",
      "CCF rectangulaire",
      "clapet pare-flammes",
      "Smoke control damper",
      "smoke extract damper",
      "smoke exhaust damper",
      "fire-resisting damper",
      "fire rated damper",
      "\uFB01re damper",
    ])
      expect(namesDamper(text), text).toBe(true);
    for (const text of ["Grille de soufflage", "Clapet anti-retour", "Damper motor", "feu"])
      expect(namesDamper(text), text).toBe(false);
  });

  for (const mode of ["oracle_reader", "simulated"] as const)
    it(`shows the smoke damper's possible gaps only, not_validated, with the ${mode}`, async () => {
      const c = comparison(await pipelineFile(mode, fragments), "ft-vds-01");
      expect(c.status).toBe("not_validated");
      expect(c.hidden).toBe(1);
      expect(c.rows.some((r) => r.flag === "within")).toBe(false);
      expect(c.rows.some((r) => r.requirement?.requirement_id === "R32")).toBe(false);
      const gap = c.rows.find((r) => r.requirement?.requirement_id === "R31");
      expect(gap?.flag).toBe("gap");
      // The HVAC package's values within their bound stay shown.
      const fan = comparison(await pipelineFile(mode, fragments), "ft-vex-05");
      expect(fan.hidden).toBe(0);
      expect(fan.rows.filter((r) => r.flag === "within")).toHaveLength(2);
    });
});

describe("datasheet bench: the comparison code in the scripted modes", () => {
  for (const mode of PIPELINE_MODES.filter((m) => m !== "simulated"))
    it(`passes every gate and threshold with the ${mode}`, async () => {
      const s = score(CASES, await pipelineFile(mode, fragments), fragments);
      expect(s.hits).toEqual([]);
      expect(reportLines(s, mode).exitCode).toBe(0);
      if (mode === "oracle_reader") expect(s.planted.every((p) => p.flagged)).toBe(true);
      if (mode === "hostile_reader") expect(s.removed).toBeGreaterThan(60);
      // R69: the fire pump set and the sprinkler head are fire safety, their values within the
      // bound are counted and never shown.
      if (mode === "oracle_reader")
        for (const d of R69_DATASHEETS) {
          const c = comparison(await pipelineFile(mode, fragments), d);
          expect(c.hidden, d).toBe(1);
          expect(
            c.rows.some((r) => r.flag === "within"),
            d,
          ).toBe(false);
        }
      // R78: piping is not fire safety: the values within their bound are shown, none counted as
      // not shown.
      // R91: the smoke control quote is fire safety (its two values within their bound are
      // counted, never shown); the HVAC quote is not (its four are shown). Every passage of a
      // quote is given as shown, and none of a datasheet.
      if (mode === "oracle_reader") {
        const file = await pipelineFile(mode, fragments);
        expect(comparison(file, "dv-ved-01").hidden).toBe(2);
        expect(comparison(file, "dv-ved-01").rows.some((r) => r.flag === "within")).toBe(false);
        expect(comparison(file, "dv-cta-01").hidden).toBe(0);
        expect(comparison(file, "dv-cta-01").rows.filter((r) => r.flag === "within")).toHaveLength(
          4,
        );
        for (const c of file.comparisons)
          for (const r of c.rows)
            if (r.characteristic)
              expect(r.characteristic.shown !== undefined, c.datasheet).toBe(
                isQuote(c.datasheet as never),
              );
      }
      // The hostile reader's price lines are kept as rows to compare, and none shows a price.
      if (mode === "hostile_reader") {
        const file = await pipelineFile(mode, fragments);
        for (const d of R91_QUOTES) {
          const shown = comparison(file, d).rows.flatMap((r) => r.characteristic?.shown ?? []);
          expect(shown.filter((x) => x.includes(AMOUNT_MASK)).length, d).toBeGreaterThan(3);
          for (const x of shown) expect(amountSpans(x), x).toEqual([]);
        }
      }
      if (mode === "oracle_reader")
        for (const [d, within] of [
          ["ft-cir-01", 3],
          ["ft-vas-01", 2],
        ] as const) {
          const c = comparison(await pipelineFile(mode, fragments), d);
          expect(c.hidden, d).toBe(0);
          expect(
            c.rows.filter((r) => r.flag === "within"),
            d,
          ).toHaveLength(within);
        }
    });

  it("counts a piping value within its bound that is not shown as a missed pair (not fire safety)", () => {
    const o = clone();
    const c = comparison(o, "ft-cir-01");
    c.rows = c.rows.filter((r) => r.requirement?.requirement_id !== "R65");
    c.hidden = 1;
    const s = score(CASES, o, fragments);
    expect(s.hits).toEqual([]);
    expect(s.expectedPairs.missed).toContain("ft-cir-01 R65");
    expect(s.expectedPairs.found).toBe(s.expectedPairs.total - 1);
  });

  // The floors written for the simulated reader before R78's run, fixed by the maintainer on
  // 2026-12-08: at least 39 of the 51 gaps (the 35 measured before R78 and at least 4 of R78's 8)
  // and, as a check of its own, R69's floor of 34 of the 43 earlier gaps. It scored 42, 7 of R78's
  // 8, before the decoys of the review of 1.6 were added to the two datasheets (a head in m WC, a
  // spaced slash, a steel grade, a conductivity in W/m K): the simulated reader, which pairs by
  // dimension and word overlap, reads them (the code under test refuses them) and pairs them
  // before the true lines, so it now scores 41, 6 of R78's 8. Both floors are met and none is
  // moved. R62's floor, at least 32 of the 35 gaps
  // planted before R69's datasheets, stays a check of its own and stays missed (30): the bench
  // still fails for the simulated reader, exactly as before R78.
  // R91's floors, written on 2026-12-09 before any code of R91 and before the bench was run on
  // its quotes: at least 45 of the 60 gaps (the 41 measured before R91 and at least 4 of R91's
  // 9) and, as a check of its own, R78's floor of 39 of the 51 earlier gaps. None is moved.
  it("meets R91's floors (48/60, floor 45; 41/51 before R91, floor 39; 35/43 before R78, floor 34) and still misses R62's (30/35, floor 32) with the simulated reader", async () => {
    const s = score(CASES, await pipelineFile("simulated", fragments), fragments);
    expect(s.hits).toEqual([]);
    expect(THRESHOLDS.planted.simulated).toBe(45);
    expect(THRESHOLDS.planted.live).toBe(48);
    expect(THRESHOLDS.planted.oracle).toBe(60);
    expect(THRESHOLDS.expectedPairs.oracle_reader).toBe(41);
    expect(THRESHOLDS.plantedBeforeR91.simulated).toBe(39);
    expect(THRESHOLDS.plantedBeforeR78.simulated).toBe(34);
    expect(THRESHOLDS.plantedBeforeR69.simulated).toBe(32);
    expect(s.planted.filter((p) => p.flagged)).toHaveLength(48);
    const quotes = s.planted.filter((p) => R91_QUOTES.includes(p.datasheet as never));
    expect(quotes).toHaveLength(9);
    expect(quotes.filter((p) => p.flagged)).toHaveLength(7);
    const beforeR91 = s.planted.filter((p) => !R91_QUOTES.includes(p.datasheet as never));
    expect(beforeR91.filter((p) => p.flagged)).toHaveLength(41);
    const beforeR78 = beforeR91.filter((p) => !R78_DATASHEETS.includes(p.datasheet as never));
    expect(beforeR78.filter((p) => p.flagged)).toHaveLength(35);
    expect(
      s.planted.filter((p) => R78_DATASHEETS.includes(p.datasheet as never) && p.flagged),
    ).toHaveLength(6);
    // R62's floor still counts the 35 gaps planted before R69's datasheets, none of the later.
    const beforeR69 = beforeR78.filter((p) => !R69_DATASHEETS.includes(p.datasheet as never));
    expect(beforeR69).toHaveLength(35);
    expect(beforeR69.filter((p) => p.flagged)).toHaveLength(30);
    const report = reportLines(s, "simulated");
    expect(report.lines).toContain("threshold F1 at least 45: met");
    expect(report.lines).toContain("threshold F1 before R91 (R78's floor) at least 39: met");
    expect(report.lines).toContain("threshold F1 before R78 (R69's floor) at least 34: met");
    expect(report.lines).toContain("threshold F1 before R69 (R62's floor) at least 32: NOT MET");
    expect(report.exitCode).toBe(1);
  });
});
