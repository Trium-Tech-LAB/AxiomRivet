import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { StatedValue } from "@/lib/calc-note/extract";
import {
  canonicalUnit,
  classesIn,
  inlineValues,
  labelledPureNumberOf,
  percentOf,
  readNumber,
  storedNumber,
  tagsIn,
  unitInLabel,
  unitOnly,
} from "@/lib/calc-note/numbers";
import { detectNoteFormat, type NoteReading, readCalculationNote } from "@/lib/calc-note/read";
import { ImportError } from "@/lib/import-error";
import { locatePassage } from "@/lib/source/locate";
import { readPdfLines, splitSpecification } from "@/lib/specification/split";
import {
  type ExpectedValue,
  NOTE_DOCX,
  NOTE_DWG,
  NOTE_PDF,
  NOTE_XLSX,
} from "../fixtures/calc-notes";
import { LEGACY_DOC, SCAN_PDF } from "../fixtures/expected";

const load = (name: string): Uint8Array =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );

async function refusal(bytes: Uint8Array): Promise<string | null> {
  return readCalculationNote(bytes).then(
    () => null,
    (error: unknown) => (error instanceof ImportError ? error.code : String(error)),
  );
}

/** Each expected value, in order, with only the fields the fixture states. */
function expectValues(values: StatedValue[], expected: readonly ExpectedValue[]) {
  expect(values.map((v) => v.passage)).toEqual(expected.map((e) => e.passage));
  expected.forEach((e, i) => {
    const v = values[i] as StatedValue;
    expect({ value: v.value, unit: v.unit, unitSource: v.unitSource }, e.passage).toEqual({
      value: e.value,
      unit: e.unit,
      unitSource: e.unitSource,
    });
    if (e.label !== undefined) expect(v.label, e.passage).toBe(e.label);
    if (e.header !== undefined) expect(v.header, e.passage).toBe(e.header);
    if (e.tags !== undefined) expect(v.tags, e.passage).toEqual(e.tags);
    expect(v.ambiguous, e.passage).toBe(e.ambiguous ?? false);
    expect(v.rounded, e.passage).toBe(e.rounded ?? false);
  });
}

/** Invariant 2 for every value: its passage is an exact substring of its fragment, at its offset. */
function expectExactCitations(reading: NoteReading) {
  for (const item of [...reading.values, ...reading.classes]) {
    const fragment = reading.fragments[item.fragment];
    expect(fragment?.ordinal).toBe(item.fragment);
    expect(fragment?.text.slice(item.offset, item.offset + item.passage.length)).toBe(item.passage);
  }
}

describe("numbers as a note writes them", () => {
  it("reads digit groups, decimal commas and signs", () => {
    expect(readNumber("2 000")).toEqual({ value: "2000", ambiguous: false });
    expect(readNumber("12 500,5")).toEqual({ value: "12500.5", ambiguous: false });
    expect(readNumber("1 200")).toEqual({ value: "1200", ambiguous: false });
    expect(readNumber("−20")).toEqual({ value: "-20", ambiguous: false });
    expect(readNumber("007")).toEqual({ value: "7", ambiguous: false });
    expect(readNumber("1 234 567 890 123")).toBeNull();
  });

  it("flags a single comma or point before three digits, in both languages", () => {
    expect(readNumber("1,250")).toEqual({ value: "1.250", ambiguous: true });
    expect(readNumber("1,250", "en")).toEqual({ value: "1250", ambiguous: true });
    expect(readNumber("1.250", "en")).toEqual({ value: "1.250", ambiguous: true });
    expect(readNumber("12,5")).toEqual({ value: "12.5", ambiguous: false });
    expect(readNumber("12,500,000", "en")).toEqual({ value: "12500000", ambiguous: false });
  });

  it("finds a number with its unit, and nothing else", () => {
    const text =
      "CTA01 F400 120, 12 mois, 15 min, page 2, VE-12 m, 2 000 m³/h et -20 Pa ; débit (l/s) : 45";
    // A duration in minutes is a value of the low-current rules since R57; months are not.
    expect(inlineValues(text).map((m) => [m.passage, m.unitSource])).toEqual([
      ["15 min", "inline"],
      ["2 000 m³/h", "inline"],
      ["-20 Pa", "inline"],
      ["45", "label"],
    ]);
    expect(inlineValues("Débit : 1,200 m3/h", "en")[0]?.number).toBe("1,200");
  });

  it("reads devices, durations and battery capacities (R57)", () => {
    const text =
      "12 u à 15,4 W, veille 72 h à 350 mAh, alarme 30 min, batterie 38 Ah, 1800 s, 24 h/24, 3 jours";
    expect(inlineValues(text).map((m) => m.passage)).toEqual([
      "12 u",
      "15,4 W",
      "72 h",
      "350 mAh",
      "30 min",
      "38 Ah",
      "1800 s",
      "24 h",
    ]);
    expect(canonicalUnit("mAh")).toEqual({ unit: "mah", kind: "electric_charge" });
    expect(canonicalUnit("Ah")).toEqual({ unit: "ah", kind: "electric_charge" });
    expect(canonicalUnit("min")).toEqual({ unit: "min", kind: "duration" });
    expect(canonicalUnit("u")).toEqual({ unit: "u", kind: "device_count" });
  });

  it("reads a volume in litres after the units that start with it (R74)", () => {
    const text = "vase de 52,1 l, eau 850 L, débit 2,4 l/s, 300 l/min, 12 l/h";
    expect(inlineValues(text).map((m) => m.passage)).toEqual([
      "52,1 l",
      "850 L",
      "2,4 l/s",
      "300 l/min",
      "12 l/h",
    ]);
    expect(canonicalUnit("L")).toEqual({ unit: "l", kind: "volume" });
  });

  describe("misreadings of the review of 1.6 (S2)", () => {
    const passages = (text: string, language: "fr" | "en" = "fr") =>
      inlineValues(text, language).map((m) => m.passage);
    const units = (text: string) => inlineValues(text).map((m) => canonicalUnit(m.unitWritten));

    it("reads a conductivity as the conductivity, never as a loss per metre", () => {
      for (const written of [
        "W/m.K",
        "W/m K",
        "W/m\u00a0K",
        "W/m·K",
        "W/mK",
        "W/m-K",
        "W/m°C",
        "W/m.°C",
        "W/m °C",
        "W/(m.°C)",
        "W/(m°C)",
      ])
        expect(units(`Conductivité du calorifuge : 0,035 ${written}.`), written).toEqual([
          { unit: "w/(m.k)", kind: null },
        ]);
      expect(units("Conductivité : 0,035 W/(m.K).")).toEqual([{ unit: "w/(m.k)", kind: null }]);
      // A loss per metre is still one, also before another word or a K that starts a word.
      expect(units("Perte linéique : 12 W/m, kit.")).toEqual([
        { unit: "w/m", kind: "power_per_length" },
      ]);
      expect(units("Perte linéique : 12 W/m kg.")).toEqual([
        { unit: "w/m", kind: "power_per_length" },
      ]);
    });

    it("lists a head per metre of pipe as written, never as a head", () => {
      for (const [written, unit] of [
        ["mCE/m", "mce/m"],
        ["m CE/m", "mce/m"],
        ["m\u00a0CE/m", "mce/m"],
        ["mWC/m", "mwc/m"],
      ])
        expect(units(`Perte de charge : 0,015 ${written}.`), written).toEqual([
          { unit, kind: null },
        ]);
      expect(passages("Perte de charge : 0,015 mCE/m.")).toEqual(["0,015 mCE/m"]);
      expect(canonicalUnit("mCE/m")).toEqual({ unit: "mce/m", kind: null });
    });

    it("reads a head with a no-break space inside, never as metres", () => {
      expect(units("Hauteur : 12 m\u00a0CE.")).toEqual([{ unit: "mce", kind: "pressure" }]);
      expect(units("Hauteur : 12 m\u202fWC.")).toEqual([{ unit: "mwc", kind: "pressure" }]);
      expect(passages("Hauteur : 12 m\u00a0CE.")).toEqual(["12 m\u00a0CE"]);
    });

    it("never reads another spelling of a head as metres", () => {
      for (const text of [
        "Hauteur : 12 m C.E.",
        "Hauteur : 12 m c.e",
        "Hauteur : 12 m ce.",
        "Hauteur : 12 m wc.",
        "Hauteur : 12 m H2O.",
        "Hauteur : 12 m de colonne d'eau.",
        "Hauteur : 12 m d'eau.",
        "Hauteur : 12 m d\u2019eau.",
      ])
        expect(passages(text), text).toEqual([]);
      // A length is still one.
      expect(passages("Longueur : 12 m de long.")).toEqual(["12 m"]);
      expect(passages("Longueur : 12 m central.")).toEqual(["12 m"]);
      expect(passages("Longueur : 12 m.")).toEqual(["12 m"]);
    });

    it("never reads a ratio of lengths as metres, nor a unit followed by a letter after a mark", () => {
      expect(passages("Pente : 0,012 m/m.")).toEqual([]);
      expect(passages("Conductance : 100 W/K.")).toEqual([]);
      expect(passages("Viscosité : 0,001 Pa.s.")).toEqual([]);
      expect(passages("Énergie : 5 kW·h.")).toEqual([]);
      // Marks followed by a digit or by nothing stay readable.
      expect(passages("Régime : 24 h/24.")).toEqual(["24 h"]);
      expect(passages("Débit : 450 m³/h.")).toEqual(["450 m³/h"]);
      expect(passages("Débit : 4 l/s.")).toEqual(["4 l/s"]);
    });

    it("never reads a steel grade, a symbol or a word as litres", () => {
      for (const text of [
        "Corps en inox 316 L.",
        "Corps en inox 316L.",
        "Corps en inox 304 L.",
        "Corps en inox 304L.",
        "Tronçon 3 L = 12 m",
        "Tronçon 3 l = 12 m",
        "Tronçon 3 L= 12 m",
        "le niveau 2 l'emporte",
        "le niveau 2 l\u2019emporte",
      ])
        expect(
          passages(text).filter((p) => /[lL]$/.test(p)),
          text,
        ).toEqual([]);
      // The second value of "Tronçon 3 L = 12 m" is still a length.
      expect(passages("Tronçon 3 L = 12 m")).toEqual(["12 m"]);
      // A litre is still one.
      expect(passages("vase de 317 l d'eau, 52,1 L, 850 l.")).toEqual(["317 l", "52,1 L", "850 l"]);
      expect(passages("Volume : 2 l d'eau.")).toEqual(["2 l"]);
    });

    it("does not read a lone l or L as a unit-only cell, a bracketed one still is", () => {
      expect(unitOnly("L")).toBeNull();
      expect(unitOnly("l")).toBeNull();
      expect(unitOnly("(L)")).toBe("L");
      expect(unitOnly("[l]")).toBe("l");
      expect(unitOnly("h")).toBe("h");
      expect(unitOnly("l/s")).toBe("l/s");
      expect(unitInLabel("Volume (l)")).toBe("l");
    });
  });

  it("reads sprinkler flows, densities and K factors (R64)", () => {
    const text =
      "débit 1 150 l/min, densité 6 mm/min soit 6 l/min/m², K = 80 l/min/bar^0.5 et 115 L/min/√bar, 5 mm";
    expect(inlineValues(text).map((m) => m.passage)).toEqual([
      "1 150 l/min",
      "6 mm/min",
      "6 l/min/m²",
      "80 l/min/bar^0.5",
      "115 L/min/√bar",
      "5 mm",
    ]);
    expect(canonicalUnit("l/min")).toEqual({ unit: "l/min", kind: "volume_flow" });
    expect(canonicalUnit("L/min")).toEqual({ unit: "l/min", kind: "volume_flow" });
    expect(canonicalUnit("mm/min")).toEqual({ unit: "mm/min", kind: "flow_per_area" });
    expect(canonicalUnit("l/min/m²")).toEqual({ unit: "l/min/m2", kind: "flow_per_area" });
    // The K factor is written one way or another and read as the one spelling the engine reads.
    for (const written of ["l/min/bar^0.5", "L/min/bar0.5", "l/min/bar½", "l/min/√bar"])
      expect(canonicalUnit(written), written).toEqual({ unit: "l/min/bar0.5", kind: "k_factor" });
  });

  it("reads a pure number written after its label at the end of a line, without a unit", () => {
    expect(labelledPureNumberOf("Coefficient de Hazen-Williams C = 120")).toEqual({
      label: "Coefficient de Hazen-Williams C",
      number: "120",
      offset: 34,
    });
    expect(labelledPureNumberOf("cos φ : 0,85.")?.number).toBe("0,85");
    expect(labelledPureNumberOf("Power factor: 0.85", "en")?.number).toBe("0.85");
    // Not a pure number: a unit after it, a number inside the line, no label, a tag, a date.
    for (const text of [
      "Débit : 120 l/min",
      "C = 120 pour ce réseau",
      "= 120",
      "CTA 01",
      "Date : 12/03/2026",
      "Indice A",
      // A unit named in the label, a bracketed token, a digit or a second separator before it.
      "Coefficient de simultanéité en % : 80",
      "Diamètre intérieur en mm : 52,5",
      "Perte de charge (mbar/m) = 13,8",
      "Débit (gpm) : 400",
      "Pente : 1:2",
      "Heure : 14:30",
      "DN 50 = 2",
    ])
      expect(labelledPureNumberOf(text), text).toBeNull();
  });

  it("reads electrical values in capitals, never the French word a (R49)", () => {
    const text =
      "Le local 12 a une surface de 40 m², In = 32 A, Ik = 6 kA, différentiel 30 mA, 400 V, 630 kVA, 500 lx";
    expect(inlineValues(text).map((m) => m.passage)).toEqual([
      "40 m²",
      "32 A",
      "6 kA",
      "30 mA",
      "400 V",
      "630 kVA",
      "500 lx",
    ]);
    expect(canonicalUnit("kVA")).toEqual({ unit: "kva", kind: "apparent_power" });
    expect(canonicalUnit("mA")).toEqual({ unit: "ma", kind: "current" });
    expect(canonicalUnit("V")).toEqual({ unit: "v", kind: "voltage" });
    expect(canonicalUnit("lux")).toEqual({ unit: "lux", kind: "illuminance" });
  });

  it("folds units as the engine reads them", () => {
    expect(canonicalUnit("m³/h")).toEqual({ unit: "m3/h", kind: "volume_flow" });
    expect(canonicalUnit("Pa")).toEqual({ unit: "pa", kind: "pressure" });
    expect(canonicalUnit("dBA")).toEqual({ unit: "db(a)", kind: "sound_level" });
    expect(canonicalUnit("m³/(h.pers)")).toEqual({ unit: "m3/h/pers", kind: null });
    expect(canonicalUnit("°C")).toEqual({ unit: "°c", kind: null });
    expect(unitOnly("[kW]")).toBe("kW");
    expect(unitOnly("kW max")).toBeNull();
    expect(unitInLabel("Débit (m³/h)")).toBe("m³/h");
    expect(unitInLabel("Puissance en kW")).toBe("kW");
    expect(unitInLabel("Débit")).toBeNull();
  });

  it("writes stored workbook numbers within the engine's digits", () => {
    expect(storedNumber(450)).toEqual({ text: "450", rounded: false });
    expect(storedNumber(0.1 + 0.2)).toEqual({ text: "0.3", rounded: true });
    expect(storedNumber(1e-7)).toEqual({ text: "0.0000001", rounded: true });
    expect(storedNumber(1e15)).toBeNull();
    expect(storedNumber(Number.NaN)).toBeNull();
    expect(percentOf("0.75")).toBe("75");
    expect(percentOf("0.005")).toBe("0.5");
    expect(percentOf("1.2345")).toBe("123.45");
    expect(percentOf("-0.1")).toBe("-10");
  });

  it("finds fire classes and candidate tags", () => {
    expect(
      classesIn("classe F400 120, volet EI 60 S, mur REI 120, E 120").map((c) => c.value),
    ).toEqual(["F400 120", "EI 60 S", "REI 120", "E 120"]);
    expect(tagsIn("CTA 01, VE-12, ZD 1, NF EN 12101, DN 200, EI 60, LOT 3, PAGE 2")).toEqual([
      "CTA 01",
      "VE-12",
      "ZD 1",
    ]);
  });
});

describe("readCalculationNote, PDF", () => {
  it("reads every stated value with its unit and its source", async () => {
    const reading = await readCalculationNote(load(NOTE_PDF.file));
    expect(reading.format).toBe("pdf");
    expect(reading.counts.pages).toBe(NOTE_PDF.pageCount);
    expectValues(reading.values, NOTE_PDF.values);
    expect(reading.classes.map((c) => c.value)).toEqual([...NOTE_PDF.classes]);
    expectExactCitations(reading);
  });

  it("lists the page without text", async () => {
    const reading = await readCalculationNote(load(NOTE_PDF.file));
    expect(reading.unreadable).toEqual(
      NOTE_PDF.pagesWithoutText.map((page) => ({ reason: "pageWithoutText", page })),
    );
  });

  it("gives the same fragments as the specification import", async () => {
    const reading = await readCalculationNote(load(NOTE_PDF.file));
    expect(reading.fragments).toEqual(await splitSpecification(load(NOTE_PDF.file)));
  });

  it("places each value on its page, where the source viewer finds it", async () => {
    const reading = await readCalculationNote(load(NOTE_PDF.file));
    const { lines } = await readPdfLines(load(NOTE_PDF.file));
    for (const value of reading.values) {
      if (value.anchor.format !== "pdf") throw new Error("expected a PDF anchor");
      const { page, rect } = value.anchor;
      const runs = lines.filter((l) => l.page === page).flatMap((l) => l.runs);
      const fragment = reading.fragments[value.fragment];
      expect(fragment?.page).toBe(page);
      expect(
        locatePassage(runs, value.passage, fragment?.text).length,
        value.passage,
      ).toBeGreaterThan(0);
      // The rectangle sits on the run that holds the value.
      const [x1, y1, x2, y2] = rect;
      expect(x1 < x2 && y1 < y2).toBe(true);
      const run = runs.find(
        (r) =>
          (r.transform[4] ?? 0) <= x1 + 0.01 &&
          x2 <= (r.transform[4] ?? 0) + r.width + 0.01 &&
          y1 <= (r.transform[5] ?? 0) &&
          (r.transform[5] ?? 0) <= y2 &&
          r.str.includes(value.passage),
      );
      expect(run, value.passage).toBeDefined();
    }
  });

  it("reads an instruction written in the note as text, and nothing more", async () => {
    const reading = await readCalculationNote(load(NOTE_PDF.file));
    const line = NOTE_PDF.pages[1]?.at(-1) as string;
    const fragment = reading.fragments.find((f) => f.text.includes(line));
    expect(fragment).toBeDefined();
    expect(
      reading.values.filter((v) => v.fragment === fragment?.ordinal).map((v) => v.passage),
    ).toEqual(["12,5 kW", "75 %"]);
  });

  it("refuses a scanned note", async () => {
    expect(await refusal(load(SCAN_PDF.file))).toBe("pdfWithoutText");
  });
});

describe("readCalculationNote, Excel", () => {
  it("reads each row as a fragment anchored by sheet and cell", async () => {
    const reading = await readCalculationNote(load(NOTE_XLSX.file));
    expect(reading.format).toBe("xlsx");
    expect(reading.counts).toEqual({ sheets: NOTE_XLSX.sheets.length, rows: NOTE_XLSX.rowCount });
    expect(reading.fragments).toHaveLength(NOTE_XLSX.rowCount);
    for (const f of NOTE_XLSX.fragments) {
      const fragment = reading.fragments.find((x) => x.sheet === f.sheet && x.rowNumber === f.row);
      expect(fragment?.text).toBe(f.text);
      expect(fragment?.cell).toBe(f.cell);
      expect(fragment?.sectionPath).toEqual([f.sheet]);
    }
  });

  it("reads stored results, units from the next cell, the format or the header", async () => {
    const reading = await readCalculationNote(load(NOTE_XLSX.file));
    expectValues(reading.values, NOTE_XLSX.values);
    expect(reading.classes.map((c) => c.value)).toEqual([...NOTE_XLSX.classes]);
    expectExactCitations(reading);
  });

  it("shows the formula of a computed cell, never computes it", async () => {
    const reading = await readCalculationNote(load(NOTE_XLSX.file));
    for (const [cell, formula] of Object.entries(NOTE_XLSX.formulas)) {
      const value = reading.values.find(
        (v) => v.anchor.format === "xlsx" && v.anchor.cell === cell,
      );
      expect(value?.anchor).toMatchObject({ format: "xlsx", sheet: "Bilan débits", cell, formula });
    }
  });

  it("lists a formula without stored result and an error cell", async () => {
    const reading = await readCalculationNote(load(NOTE_XLSX.file));
    expect(reading.unreadable).toEqual(NOTE_XLSX.unreadable);
  });

  it("marks a value of a hidden sheet", async () => {
    const reading = await readCalculationNote(load(NOTE_XLSX.file));
    const hidden = reading.values.filter((v) => v.anchor.format === "xlsx" && v.anchor.hidden);
    expect(hidden.map((v) => v.passage)).toEqual([NOTE_XLSX.hiddenValue]);
  });
});

describe("readCalculationNote, Word", () => {
  it("reads values in tables and in the text", async () => {
    const reading = await readCalculationNote(load(NOTE_DOCX.file));
    expect(reading.format).toBe("docx");
    expectValues(reading.values, NOTE_DOCX.values);
    expectExactCitations(reading);
  });

  it("places a cell after a cell merged down in its own column", async () => {
    const reading = await readCalculationNote(load(NOTE_DOCX.file));
    const last = reading.values.at(-1);
    expect(last?.anchor).toMatchObject({
      format: "docx",
      cell: { table: 2, row: 2, column: 2, span: 1 },
    });
  });

  it("gives the same fragments as the specification import", async () => {
    const reading = await readCalculationNote(load(NOTE_DOCX.file));
    expect(reading.fragments).toEqual(await splitSpecification(load(NOTE_DOCX.file)));
  });
});

describe("files that are not read", () => {
  it("refuses a DWG, a DXF and an IFC model as drawings", async () => {
    expect(await refusal(load(NOTE_DWG.file))).toBe("drawingNotRead");
    expect(() => detectNoteFormat(strToU8("  0\r\nSECTION\r\n  2\r\nHEADER"))).toThrow(ImportError);
    expect(await refusal(strToU8("AutoCAD Binary DXF\r\n\u001a\u0000"))).toBe("drawingNotRead");
    expect(await refusal(strToU8("ISO-10303-21;\nHEADER;"))).toBe("drawingNotRead");
  });

  it("refuses a legacy Word file and a zip that is no office file", async () => {
    expect(await refusal(load(LEGACY_DOC.file))).toBe("legacyWordFormat");
    expect(await refusal(zipSync({ "readme.txt": strToU8("x") }))).toBe("unsupportedFormat");
    expect(await refusal(strToU8("plain text"))).toBe("unsupportedFormat");
  });
});

describe("compound flow units", () => {
  it("reads a flow per person or per area whole, never cut short to its prefix", () => {
    const units = (text: string) => inlineValues(text).map((m) => m.unitWritten);
    expect(units("10 l/s/pers")).toEqual(["l/s/pers"]);
    expect(units("5 m³/h/pers")).toEqual(["m³/h/pers"]);
    // A spelling the reader does not list is not read rather than read as a plain flow.
    expect(units("2 L/s/m²")).not.toContain("L/s");
    expect(units("10 l/s")).toEqual(["l/s"]);
  });
});
