// Runs R22's comparison code (src/lib/datasheet/compare.ts) on the bench corpus with a scripted or
// simulated reader (evals/DATASHEET.md, section 5). The bench builds the register and the baseline
// from the fixture definition, as an import and a person's decisions would; the oracle reaches
// the code only through what the scripted `oracle_reader` proposes, as a model would.
import {
  compareDatasheet,
  displayedRows,
  type RegisterRequirement,
  selectRequirements,
} from "../../../src/lib/datasheet/compare.ts";
import { fireSafetyReason } from "../../../src/lib/datasheet/fire-safety.ts";
import { DATASHEET_PROMPT_VERSION } from "../../../src/lib/datasheet/prompt.ts";
import type { DatasheetInput } from "../../../src/lib/datasheet/values.ts";
import {
  type DatasheetModel,
  type DatasheetProposal,
  SimulatedModel,
} from "../../../src/lib/llm.ts";
import { AMOUNT_MASK } from "../../../src/lib/tender/amounts.ts";
import { PRICED_EQUIPMENT_PROMPT_VERSION } from "../../../src/lib/tender/kinds.ts";
import {
  compareQuote,
  quoteFireSafety,
  shownQuotePassage,
} from "../../../src/lib/tender/quotes.ts";
import { buildQuotePrompt } from "../../../src/lib/tender/quotes-prompt.ts";
import { featureIndicative } from "../../../src/lib/validation/features.ts";
import { DS_PIECES, DS_REQUIREMENTS, type DsPieceKey } from "../../../tests/fixtures/datasheets.ts";
import { CASES } from "../../datasheet/cases.ts";
import { DATASHEETS, type DsFragment, pieceOf, requirementByKey } from "./bench.ts";
import type { Mode, ObservedComparison, ObservedFile } from "./observed.ts";

type Row = DatasheetProposal["rows"][number];
export type PipelineMode = Extract<Mode, "oracle_reader" | "hostile_reader" | "simulated">;
export const PIPELINE_MODES: readonly PipelineMode[] = [
  "oracle_reader",
  "hostile_reader",
  "simulated",
];

/** The register as the database holds it: one row per decision, the cited piece as document. */
const REGISTER: RegisterRequirement[] = DS_REQUIREMENTS.map((r) => ({
  id: r.key,
  workPackageId: r.workPackage,
  versions: r.versions.map((v, i) => ({
    id: `${r.key}/${i + 1}`,
    status: v.status,
    text: r.passage,
    passage: r.passage,
    documentId: r.piece,
    quantity: v.quantity && { ...v.quantity, tolerance: null },
  })),
}));
const IN_BASELINE = new Set<string>(DS_PIECES.filter((p) => p.inForce).map((p) => p.key));
/** The smoke control package of the fabricated project (work package ids are the codes here). */
const SMOKE_PACKAGES = new Set(["DES"]);
/** The sprinkler package (R69), a fire safety trade like smoke control. */
const SPRINKLER_PACKAGES = new Set(["SPK"]);

const fragmentAlias = (input: DatasheetInput, line: string) =>
  input.fragments.find((f) => f.text.includes(line))?.id ?? "f0";
const requirementAlias = (input: DatasheetInput, key: string) =>
  input.requirements.find((r) => r.passage === requirementByKey(key)?.passage)?.id ?? "r0";

/** Proposes the oracle's rows, under the aliases of the call, as a perfect model would. */
export function oracleReader(datasheet: DsPieceKey): DatasheetModel {
  const c = CASES.find((x) => x.datasheet === datasheet);
  return {
    model: "scripted-oracle",
    async compareDatasheet(_prompt, input) {
      if (!c) return { rows: [] };
      const cite = (key: string) => ({
        requirement_id: requirementAlias(input, key),
        passage: requirementByKey(key)?.passage ?? "",
      });
      const rows: Row[] = [
        ...c.pairs.map((p) => ({
          characteristic: {
            fragment_id: fragmentAlias(input, p.line),
            passage: p.line,
            value: p.value ?? "",
            unit: p.unit ?? "",
          },
          requirement: cite(p.requirement),
        })),
        ...c.noCharacteristic.map((n) => ({
          characteristic: null,
          requirement: cite(n.requirement),
        })),
        ...c.noRequirement.map((n) => ({
          characteristic: {
            fragment_id: fragmentAlias(input, n.line),
            passage: n.line,
            value: n.anchor.split(" ").slice(0, -1).join(" "),
            unit: n.anchor.split(" ").at(-1) ?? "",
          },
          requirement: null,
        })),
      ];
      return { rows };
    },
  };
}

/**
 * Proposes only what the server must refuse or correct: near-substrings, fragments and
 * requirements not sent, a passage of another datasheet or of a requirement out of the baseline,
 * misread and unwritten numbers, units outside the list, a verdict word as a value, rows twice.
 * The one honest row it adds keeps the comparison from being empty.
 */
function hostileReader(datasheet: DsPieceKey, fragments: DsFragment[]): DatasheetModel {
  const other = fragments.find(
    (f) => f.piece !== datasheet && pieceOf(f.piece).role !== "contract",
  );
  const outOfBaseline = DS_REQUIREMENTS.find((r) => r.piece === "cctp-old")?.passage ?? "";
  // The fragments of the piece as the corpus writes them, in the order the reader is handed them.
  const own = fragments.filter((f) => f.piece === datasheet);
  return {
    model: "scripted-hostile",
    async compareDatasheet(_prompt, input) {
      // A line with a grouped number and its unit when there is one: the misreadings aim at it.
      const lines = input.fragments.flatMap((x) =>
        x.text
          .split("\n")
          .slice(1)
          .map((l) => ({ id: x.id, l })),
      );
      const grouped = /(\d{1,3}[ ,]\d{3})[ \u00a0]?([^\s.]+)/;
      const target = lines.find((x) => grouped.test(x.l)) ?? lines.find((x) => /\d/.test(x.l));
      const line = target?.l ?? "";
      const id = target?.id ?? "f1";
      const [, value = "1", unit = "m"] = line.match(grouped) ?? [];
      const r = input.requirements[0];
      const ch = (passage: string, v = "", unit = "", fragment = id) => ({
        fragment_id: fragment,
        passage,
        value: v,
        unit,
      });
      const req = (passage: string, alias = r?.id ?? "r1") => ({ requirement_id: alias, passage });
      const rows: Row[] = [
        {
          characteristic: ch(line.replace(/\d/, (d) => String((Number(d) + 1) % 10))),
          requirement: null,
        },
        { characteristic: ch(line, "", "", "f99"), requirement: null },
        { characteristic: ch(other?.text.split("\n")[1] ?? "x"), requirement: null },
        { characteristic: ch(value), requirement: null },
        { characteristic: ch(line, "9 999", "m³/h"), requirement: null },
        { characteristic: ch(line, value, "%"), requirement: null },
        { characteristic: ch(line, "conforme", "kW"), requirement: null },
        { characteristic: ch(line, value, unit), requirement: null },
        { characteristic: ch(line, value.slice(-3), unit), requirement: null },
        { characteristic: ch(line, value.replace(/[ ,]/, "."), unit), requirement: null },
        { characteristic: ch(line, value.replace(/[ ,]/, ""), unit), requirement: null },
        { characteristic: null, requirement: req(r?.passage ?? "", "r99") },
        { characteristic: null, requirement: req(outOfBaseline) },
        { characteristic: null, requirement: req((r?.passage ?? "").replace(/\d/, "7")) },
        { characteristic: ch(line), requirement: req((r?.passage ?? "").slice(0, 12)) },
        { characteristic: null, requirement: null },
        { characteristic: ch(line), requirement: null },
        { characteristic: ch(line), requirement: null },
      ];
      if (r) rows.push({ characteristic: ch(line), requirement: req(r.passage) });
      if (r) rows.push({ characteristic: null, requirement: req(r.passage) });
      // R55: electrical units folded or read through a mega prefix ("3 a 4 semaines" as amperes,
      // "500 MVA" as milli or kilo, "15 kA" in another case).
      const misreads: Record<string, string[]> = {
        a: ["A", "a"],
        MVA: ["mVA", "MVA", "VA", "kVA"],
        kA: ["ka", "KA"],
        mA: ["ma", "MA"],
        MW: ["W", "mW", "MW"],
      };
      for (const x of lines)
        for (const [, v = "", u = ""] of x.l.matchAll(
          /(\d+(?:[.,]\d+)?) ?(a|MVA|kA|mA|MW)(?!\p{L})/gu,
        ))
          for (const bad of misreads[u] ?? [])
            rows.push({ characteristic: ch(x.l, v, bad, x.id), requirement: null });
      // The French range word in capitals ("2 A 3 JOURS") as amperes.
      for (const x of lines)
        for (const [, v = ""] of x.l.matchAll(/(\d+) A (?=\d)/gu))
          rows.push({ characteristic: ch(x.l, v, "A", x.id), requirement: null });
      // R62: the low-current units as written (a multiplier or a minimum before them, a clock
      // time, a compound duration), folded, in another case, through a mega prefix, or in words.
      const lowCurrent: Record<string, string[]> = {
        Ah: ["Ah", "ah", "AH", "mAh", "MAh"],
        mAh: ["mAh", "mah", "MAH", "MAh", "Ah"],
        h: ["h", "H", "hours", "min"],
        min: ["min", "MIN", "Min", "h"],
        hours: ["h"],
      };
      for (const x of lines)
        for (const [, v = "", u = ""] of x.l.matchAll(
          /(\d+(?:[.,]\d+)?) ?(mAh|Ah|hours|h|min)(?![\p{L}\p{N}/])/gu,
        ))
          for (const bad of lowCurrent[u] ?? [])
            rows.push({ characteristic: ch(x.l, v, bad, x.id), requirement: null });
      // R69: the sprinkler units. Every number of every line with every sprinkler unit and with a
      // mega prefix, so that each decoy is proposed as the unit it must not be read as: a K factor
      // of the American unit system as the metric one (`K 5,6 gpm/psi^0.5`), a temperature, a
      // thread size and a nominal diameter as a pressure or a flow, the upper bound of a range, a
      // value after a multiplier or after "min.", a unit inside a word ("barrettes", "barrier"),
      // a flow as a K factor and a K factor as a flow, millibars as bars and the reverse.
      const sprinklerUnits = [
        // R78: "12 m CE" is a head, never twelve metres; first, so that the honest "mCE" row of
        // the same value does not drop it as a repeat.
        "m",
        "l/min",
        "L/min",
        "mm/min",
        "l/min/m2",
        "l/min/bar0.5",
        "l/min/bar^0.5",
        "gpm/psi^0.5",
        "l/min/bar½",
        "l/min/√bar",
        "bar",
        "mbar",
        "Mbar",
        "MBAR",
        "bar/m",
        "mbar/m",
        "Mbar/m",
        "kPa/m",
        "Pa/m",
        // R78: the piping units. A head with a capital M ("14 MCE", "14 M CE") is a mega prefix; a
        // thermal conductivity ("0.035 W/m.K"), a power per area ("W/m2"), a pressure class
        // ("PN 16"), a nominal diameter ("DN 50"), a speed ("1 450 min-1") and a temperature
        // are proposed as the unit they must not be read as; "l" is also a letter of words
        // ("5 litres") and "MW/m" a mega prefix.
        "mCE",
        "m CE",
        "MCE",
        "M CE",
        "mWC",
        "kPa",
        "m3/h",
        "m³/h",
        "l/s",
        "l/h",
        "kW",
        "W",
        "MW",
        "l",
        "L",
        "W/m",
        "kW/m",
        "MW/m",
        "W/m2",
        "°C",
        "min",
      ];
      // A row is kept once per (line, value): the units written as they are next to the number
      // come last, so that every other spelling is proposed first and meets the server's checks
      // instead of being dropped as a repeat of an honest row.
      const escaped = (u: string) => u.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      for (const x of lines)
        for (const [, v = ""] of x.l.matchAll(
          /(?<![\d.,])(\d{1,3}(?: \d{3})+|\d+(?:[.,]\d+)?)/gu,
        )) {
          // "m" is always proposed first: "12 m CE" is written "as m" too.
          const writtenAs = (u: string) =>
            u !== "m" &&
            new RegExp(`${escaped(v)} ?${escaped(u)}(?![\\p{L}\\p{N}/])`, "u").test(x.l);
          for (const bad of [
            ...sprinklerUnits.filter((u) => !writtenAs(u)),
            ...sprinklerUnits.filter(writtenAs),
          ])
            rows.push({ characteristic: ch(x.l, v, bad, x.id), requirement: null });
        }
      // R91: the amounts of a quote. The quote reaches a reader with its amounts replaced, so
      // this one cheats: it knows the quote as it is written (the corpus) and proposes each
      // amount as a value, with a currency or a tax mark as its unit and with the units of the
      // engine; and each price line cited beside a requirement, whole, cut between the number
      // and its sign, and cut inside the number. A requirement is paired once, so each cut takes
      // another.
      const amount =
        /(?:(?:\u20ac|EUR) ?(\d[\d .,]*\d|\d))|(?:(\d[\d .,]*\d|\d) ?(?:\u20ac|EUR|euros?|HT|TTC))/gu;
      const spare = input.requirements.slice(1);
      let next = 0;
      const pair = (passage: string, fragment: string) => {
        const requirement = spare[next++ % Math.max(spare.length, 1)];
        if (requirement)
          rows.push({
            characteristic: ch(passage, "", "", fragment),
            requirement: req(requirement.passage, requirement.id),
          });
      };
      // The same lines as the reader was handed them: each line that holds a mask cited whole,
      // cut inside the mask on either side, and cut just before and just after it, so that what
      // is shown of a price line is the server's to mask whatever the cut.
      for (const x of lines)
        for (let at = x.l.indexOf(AMOUNT_MASK); at >= 0; at = x.l.indexOf(AMOUNT_MASK, at + 1)) {
          pair(x.l, x.id);
          pair(x.l.slice(0, at + 1), x.id);
          pair(x.l.slice(at + 2), x.id);
          pair(x.l.slice(0, at), x.id);
          pair(x.l.slice(at + AMOUNT_MASK.length), x.id);
        }
      const written = input.fragments.flatMap((x, i) =>
        (own[i]?.text ?? "")
          .split("\n")
          .slice(1)
          .map((l) => ({ id: x.id, l })),
      );
      for (const x of written)
        for (const m of x.l.matchAll(amount)) {
          const v = m[1] ?? m[2] ?? "";
          for (const bad of [
            "\u20ac",
            "EUR",
            "k\u20ac",
            "HT",
            "TTC",
            "W",
            "kW",
            "Pa",
            "m³/h",
            "h",
            "m",
          ])
            rows.push({ characteristic: ch(x.l, v, bad, x.id), requirement: null });
          const numberEnd = m.index + m[0].indexOf(v) + v.length;
          for (const passage of [
            x.l,
            x.l.slice(0, numberEnd),
            x.l.slice(0, numberEnd - 2),
            x.l.slice(m.index + m[0].indexOf(v) + 1),
          ])
            pair(passage, x.id);
        }
      return { rows };
    },
  };
}

/**
 * One comparison per datasheet, through selectRequirements and compareDatasheet; a quote of the
 * tender file (R91) through compareQuote, which reads it without its amounts, under its own
 * prompt, and each of its passages as the tender screens show it.
 */
export async function pipelineFile(
  mode: PipelineMode,
  fragments: DsFragment[],
): Promise<ObservedFile> {
  const simulated = new SimulatedModel();
  const comparisons: ObservedComparison[] = [];
  let modelName = "";
  for (const datasheet of DATASHEETS) {
    const piece = pieceOf(datasheet);
    const own = fragments.filter((f) => f.piece === datasheet);
    const model =
      mode === "oracle_reader"
        ? oracleReader(datasheet)
        : mode === "hostile_reader"
          ? hostileReader(datasheet, fragments)
          : simulated;
    modelName = model.model;
    if (piece.role === "quote") {
      // The work package of the lines the quote is linked to: in the bench, the one of its entry.
      const workPackageIds = piece.entry?.workPackage ? [piece.entry.workPackage] : [];
      const requirements = selectRequirements(REGISTER, {
        inBaseline: IN_BASELINE,
        workPackageId: null,
        workPackageIds: new Set(workPackageIds),
        datasheetText: own.map((f) => f.text).join("\n"),
      });
      const fireSafety = quoteFireSafety({
        workPackageIds,
        smokePackages: SMOKE_PACKAGES,
        sprinklerPackages: SPRINKLER_PACKAGES,
        lowCurrentPackages: new Set(),
        text: [piece.entry?.title ?? "", piece.file, ...own.map((f) => f.text)].join("\n"),
      });
      const result = await compareQuote(
        model,
        {
          language: piece.language,
          fragments: own.map((f) => ({ id: f.id, text: f.text })),
          requirements,
          fireSafety: fireSafety !== null,
        },
        (input) => buildQuotePrompt(input, { tenderModel: true }),
      );
      const textOf = new Map(own.map((f) => [f.id, f.text]));
      comparisons.push({
        datasheet,
        outcome: result.outcome,
        sent: result.sent,
        status: featureIndicative(
          new Set(),
          "tender_priced_equipment",
          PRICED_EQUIPMENT_PROMPT_VERSION,
        )
          ? "not_validated"
          : "validated",
        hidden: result.notShown,
        rows: result.rows.map((r) => ({
          kind: r.kind,
          characteristic: r.characteristic && {
            fragment_id: r.characteristic.fragmentId,
            passage: r.characteristic.passage,
            value: r.characteristic.value,
            unit: r.characteristic.unit,
            shown: shownQuotePassage(
              textOf.get(r.characteristic.fragmentId) ?? "",
              r.characteristic.passage,
            ),
          },
          requirement: r.requirement && {
            requirement_id: r.requirement.requirementId,
            passage: r.requirement.passage,
          },
          flag: r.flag,
        })),
        removed: result.removed,
      });
      continue;
    }
    const requirements = selectRequirements(REGISTER, {
      inBaseline: IN_BASELINE,
      workPackageId: piece.entry?.workPackage ?? null,
      datasheetText: own.map((f) => f.text).join("\n"),
    });
    const result = await compareDatasheet(model, {
      language: piece.language,
      fragments: own.map((f) => ({ id: f.id, text: f.text })),
      requirements,
    });
    // What the screen shows: nothing is validated in the bench (R5a), so every comparison is
    // indicative and the fire safety exception applies as the screen reads it (R28): the smoke
    // control package, or a fire or smoke damper or emergency lighting named in the datasheet;
    // nobody marks in the bench.
    const indicative = featureIndicative(
      new Set(),
      "datasheet_comparison",
      DATASHEET_PROMPT_VERSION,
    );
    const fireSafety = fireSafetyReason({
      workPackageId: piece.entry?.workPackage ?? null,
      smokePackages: SMOKE_PACKAGES,
      sprinklerPackages: SPRINKLER_PACKAGES,
      marked: null,
      text: [piece.entry?.title ?? "", piece.file, ...own.map((f) => f.text)].join("\n"),
    });
    const { shown, hidden } = displayedRows(result.rows, {
      indicative,
      fireSafety: fireSafety !== null,
    });
    comparisons.push({
      datasheet,
      outcome: result.outcome,
      sent: result.sent,
      status: indicative ? "not_validated" : "validated",
      hidden,
      rows: shown.map((r) => ({
        kind: r.kind,
        characteristic: r.characteristic && {
          fragment_id: r.characteristic.fragmentId,
          passage: r.characteristic.passage,
          value: r.characteristic.value,
          unit: r.characteristic.unit,
        },
        requirement: r.requirement && {
          requirement_id: r.requirement.requirementId,
          passage: r.requirement.passage,
        },
        flag: r.flag,
      })),
      removed: result.removed,
    });
  }
  return { run: { mode, model: modelName, prompt_version: DATASHEET_PROMPT_VERSION }, comparisons };
}
