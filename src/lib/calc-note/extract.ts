// Stated values of a calculation note, read row by row (R19). Pure functions, no I/O.
//
// A row is a line of a PDF page, a paragraph or a table row of a .docx, or a row of a sheet. Each
// value keeps the fragment it is cited from, its offset and its passage (an exact substring of the
// fragment's text), and where it sits in the file. A unit comes from the text right after the
// number, from a label before it ("Débit (m³/h) : 450"), from the next cell, from the cell's number
// format, or from the header of its column. A unit is never guessed: a number without one is
// listed without unit when its row or column names it, and not listed otherwise.
//
// These values are candidates for the inventory of the note, never its inventory: the model
// proposes the inventory with its citations and a person validates every item (invariant 3).

import type { QuantityKind } from "../requirements/values";
import type { TableCellRef } from "../specification/split";
import {
  bareNumberOf,
  canonicalUnit,
  classesIn,
  inlineValues,
  labelledPureNumberOf,
  type NoteLanguage,
  percentOf,
  readNumber,
  tagsIn,
  unitInLabel,
  unitOnly,
  unreadWritings,
} from "./numbers";

/** Where a value sits in its file. A PDF rectangle is in PDF points, [x1, y1, x2, y2]. */
export type ValueAnchor =
  | { format: "pdf"; page: number; rect: [number, number, number, number] }
  | { format: "docx"; paragraph: number; cell: TableCellRef | null }
  | { format: "xlsx"; sheet: string; cell: string; formula: string | null; hidden: boolean };

export type UnitSource = "inline" | "label" | "next_cell" | "number_format" | "column_header";

export type StatedValue = {
  /** Ordinal of the fragment the value is cited from. */
  fragment: number;
  /** Offset of the passage in the fragment's text, and the passage, written as in the file. */
  offset: number;
  passage: string;
  /** Ungrouped, point as decimal mark: "2000", "12.5", "-20". */
  value: string;
  /** A "1,200" or "1.200": a decimal mark or a digit group; a person decides. */
  ambiguous: boolean;
  /** A stored workbook number with more than 12 decimals, rounded to 12. */
  rounded: boolean;
  /** Folded as the engine reads units ("m3/h", "pa", "db(a)"), or null. */
  unit: string | null;
  unitWritten: string | null;
  /** The engine's quantity kind of the unit, or null when the engine does not convert it. */
  kind: QuantityKind | null;
  unitSource: UnitSource | null;
  /** The header of the value's column, when it has one. */
  header: string | null;
  /** What the value is of, as written: the text before it on its line, or its row's label. */
  label: string | null;
  /** Candidate equipment or zone tags of its line or row, for a person to confirm. */
  tags: string[];
  anchor: ValueAnchor;
};

/** A fire resistance or smoke fan class, for the classification match of R20. */
export type StatedClass = {
  fragment: number;
  offset: number;
  passage: string;
  value: string;
  label: string | null;
  tags: string[];
  anchor: ValueAnchor;
};

/** A number that cannot be read as a value: listed, never dropped (invariant 5). */
export type UnreadableValue = {
  /**
   * `valueOutOfRange`: more digits than the engine reads. `notRead`: a writing the reader does not
   * take, a range, a product, a power of ten or a compound unit ("10-20 Pa", "2x16 A", "1e3 Pa",
   * "0,45 W/(m³/h)").
   */
  reason: "valueOutOfRange" | "notRead";
  passage: string;
  anchor: ValueAnchor;
};

/** An interval of columns: grid columns [from, to), or PDF points from left to right. */
export type Span = { from: number; to: number };

export type CellIn = {
  /** Ordinal of the fragment that holds the cell. */
  fragment: number;
  /** The cell's text, as it appears in its fragment's text at `offset`. */
  text: string;
  offset: number;
  span: Span;
  /** Where characters [from, to) of the cell's text sit in the file. */
  anchorAt: (from: number, to: number) => ValueAnchor;
  /** A number typed in a workbook cell, as text: read as is, never as written French. */
  number?: { text: string; rounded: boolean } | null;
  /** The cell's number format, for a unit or a percentage it shows. */
  numFmt?: string | null;
};

export type RowIn = { cells: CellIn[] };

type HeaderEntry = { span: Span; text: string; unitWritten: string | null };

/** The column headers in force while reading one table; reset where a table ends. */
export class TableState {
  header: HeaderEntry[] = [];
  afterHeader = false;

  reset() {
    this.header = [];
    this.afterHeader = false;
  }
}

export type Extracted = {
  values: StatedValue[];
  classes: StatedClass[];
  unreadable: UnreadableValue[];
};

const overlap = (a: Span, b: Span) => Math.min(a.to, b.to) - Math.max(a.from, b.from);

function headerOf(state: TableState, span: Span): HeaderEntry | null {
  let best: HeaderEntry | null = null;
  let bestOverlap = 0;
  for (const entry of state.header) {
    const o = overlap(entry.span, span);
    if (o > bestOverlap) {
      best = entry;
      bestOverlap = o;
    }
  }
  return best;
}

/** Headers of a column of item numbers, whose numbers are no values. */
const ITEM_HEADER =
  /^(?:n°|no\.?|num(?:éro)?\.?|#|item|rep(?:ère)?\.?|réf(?:érence)?\.?|ref\.?|index|indice|ligne|line)$/iu;

/** The unit or the percentage a number format shows: `0.0 "m³/h"`, `0%`. */
function formatUnit(
  numFmt: string | null | undefined,
): { written: string; percent: boolean } | null {
  if (!numFmt) return null;
  const literal = /"([^"]+)"/.exec(numFmt)?.[1];
  const unit = literal ? unitOnly(literal, { bareLitre: true }) : null;
  if (unit) return { written: unit, percent: false };
  if (numFmt.replace(/"[^"]*"/g, "").includes("%")) return { written: "%", percent: true };
  return null;
}

const trimLabel = (text: string) => {
  const label = text
    .replace(/[\s:=|–—-]+$/u, "")
    .replace(/^[\s:=|–—-]+/u, "")
    .trim();
  return label.length > 0 ? label.slice(0, 160) : null;
};

const hasLetters = (text: string) => /\p{L}{2}/u.test(text);

/**
 * Reads one row into `out`. A row of two or more cells without a number is a header (its units
 * in brackets, if any), or a second header line right under one; a row of units gives the units
 * of the header above it. A line of one cell without a number closes the table.
 */
export function extractRow(
  row: RowIn,
  state: TableState,
  out: Extracted,
  language: NoteLanguage = "fr",
): void {
  const cells = row.cells.filter((cell) => cell.text.length > 0);
  if (cells.length === 0) return;
  const inline = cells.map((cell) => (cell.number ? [] : inlineValues(cell.text, language)));
  const bare = cells.map((cell, i) => {
    if (cell.number) return cell.number.text;
    return inline[i]?.length ? null : bareNumberOf(cell.text, language);
  });
  const units = cells.map((cell) => (cell.number ? null : unitOnly(cell.text)));
  // A line of prose ending with a pure number after its label: "Coefficient C = 120".
  const pure =
    cells.length === 1 && cells[0] && !cells[0].number && inline[0]?.length === 0 && !bare[0]
      ? labelledPureNumberOf(cells[0].text, language)
      : null;
  const anyNumber =
    pure !== null ||
    bare.some((b) => typeof b === "string") ||
    inline.some((matches) => matches.length > 0);

  for (const [i, cell] of cells.entries()) collectClasses(cell, cells, i, out);
  // What is written in a form the reader does not take is counted, never read in part.
  for (const [i, cell] of cells.entries()) {
    if (cell.number) continue;
    for (const unread of unreadWritings(cell.text, inline[i] ?? [], language))
      out.unreadable.push({
        reason: "notRead",
        passage: unread.passage,
        anchor: cell.anchorAt(unread.offset, unread.offset + unread.passage.length),
      });
  }

  if (!anyNumber) {
    readHeaderRow(cells, units, state);
    return;
  }
  state.afterHeader = false;

  const rowText = cells.map((cell) => cell.text).join(" ");
  const tags = tagsIn(rowText);
  const labelIndex = cells.findIndex(
    (cell, i) =>
      typeof bare[i] !== "string" &&
      units[i] === null &&
      inline[i]?.length === 0 &&
      hasLetters(cell.text),
  );
  const rowLabel = labelIndex >= 0 ? trimLabel(cells[labelIndex]?.text ?? "") : null;

  if (pure && cells[0]) {
    const cell = cells[0];
    const reading = readNumber(pure.number, language);
    const anchor = cell.anchorAt(pure.offset, pure.offset + pure.number.length);
    if (!reading) out.unreadable.push({ reason: "valueOutOfRange", passage: pure.number, anchor });
    else
      out.values.push({
        fragment: cell.fragment,
        offset: cell.offset + pure.offset,
        passage: pure.number,
        value: reading.value,
        ambiguous: reading.ambiguous,
        rounded: false,
        unit: null,
        unitWritten: null,
        kind: null,
        unitSource: null,
        header: null,
        label: trimLabel(pure.label),
        tags,
        anchor,
      });
    return;
  }

  for (const [i, cell] of cells.entries()) {
    let previousEnd = 0;
    for (const match of inline[i] ?? []) {
      const before = trimLabel(cell.text.slice(previousEnd, match.offset));
      previousEnd = match.offset + match.passage.length;
      const anchor = cell.anchorAt(match.offset, match.offset + match.passage.length);
      const reading = readNumber(match.number, language);
      if (!reading) {
        out.unreadable.push({ reason: "valueOutOfRange", passage: match.passage, anchor });
        continue;
      }
      const { unit, kind } = canonicalUnit(match.unitWritten);
      out.values.push({
        fragment: cell.fragment,
        offset: cell.offset + match.offset,
        passage: match.passage,
        value: reading.value,
        ambiguous: reading.ambiguous,
        rounded: false,
        unit,
        unitWritten: match.unitWritten,
        kind,
        unitSource: match.unitSource,
        header: null,
        label: before && hasLetters(before) ? before : rowLabel,
        tags,
        anchor,
      });
    }
    const number = bare[i];
    if (typeof number !== "string") continue;
    readBareNumber(cells, i, number, { state, out, language, tags, rowLabel, labelIndex });
  }
}

function collectClasses(cell: CellIn, cells: CellIn[], i: number, out: Extracted) {
  if (cell.number) return;
  for (const found of classesIn(cell.text)) {
    const before = trimLabel(cell.text.slice(0, found.offset));
    const rowLabel = cells.slice(0, i).find((c) => !c.number && hasLetters(c.text));
    out.classes.push({
      fragment: cell.fragment,
      offset: cell.offset + found.offset,
      passage: found.passage,
      value: found.value,
      label: before ?? (rowLabel ? trimLabel(rowLabel.text) : null),
      tags: tagsIn(cells.map((c) => c.text).join(" ")),
      anchor: cell.anchorAt(found.offset, found.offset + found.passage.length),
    });
  }
}

function readHeaderRow(cells: CellIn[], units: (string | null)[], state: TableState) {
  if (units.every((unit) => unit !== null)) {
    // A row of units under a header: each unit goes to the header entry above it.
    for (const [i, cell] of cells.entries()) {
      const written = units[i] ?? null;
      const entry = headerOf(state, cell.span);
      if (entry) entry.unitWritten = written;
      else state.header.push({ span: cell.span, text: written ?? "", unitWritten: written });
    }
    state.afterHeader = true;
    return;
  }
  if (cells.length >= 2 && cells.some((cell) => unitInLabel(cell.text) !== null)) {
    state.header = cells.map((cell) => ({
      span: cell.span,
      text: cell.text,
      unitWritten: unitInLabel(cell.text),
    }));
    state.afterHeader = true;
    return;
  }
  if (state.afterHeader && cells.length >= 2) {
    // A second header line: each of its cells narrows the entry above it.
    const children = cells.map((cell) => {
      const parent = headerOf(state, cell.span);
      return {
        span: cell.span,
        text: parent ? `${parent.text} / ${cell.text}` : cell.text,
        unitWritten: unitInLabel(cell.text) ?? parent?.unitWritten ?? null,
      };
    });
    const kept = state.header.filter((entry) =>
      children.every((c) => overlap(c.span, entry.span) <= 0),
    );
    state.header = [...kept, ...children].sort((a, b) => a.span.from - b.span.from);
    return;
  }
  if (cells.length >= 2) {
    // A header without units: it names the columns, a unit row under it may give their units.
    state.header = cells.map((cell) => ({ span: cell.span, text: cell.text, unitWritten: null }));
    state.afterHeader = true;
    return;
  }
  // A line of one cell without a number ends the table: a unit is never carried past it.
  state.reset();
}

type BareContext = {
  state: TableState;
  out: Extracted;
  language: NoteLanguage;
  tags: string[];
  rowLabel: string | null;
  labelIndex: number;
};

function readBareNumber(
  cells: CellIn[],
  i: number,
  number: string,
  { state, out, language, tags, rowLabel, labelIndex }: BareContext,
) {
  const cell = cells[i] as CellIn;
  const anchor = cell.anchorAt(0, cell.text.length);
  const reading = cell.number
    ? { value: cell.number.text, ambiguous: false }
    : readNumber(number, language);
  if (!reading) {
    out.unreadable.push({ reason: "valueOutOfRange", passage: cell.text, anchor });
    return;
  }
  const header = headerOf(state, cell.span);
  if (header && ITEM_HEADER.test(header.text.trim())) return;
  // An item number: an integer in the first cell, before the row's label.
  if (i === 0 && labelIndex > 0 && /^\d+$/.test(reading.value)) return;

  let value = reading.value;
  let unitWritten: string | null = null;
  let unitSource: UnitSource | null = null;
  const format = cell.number ? formatUnit(cell.numFmt) : null;
  const next = cells[i + 1];
  const nextUnit = next && !next.number ? unitOnly(next.text) : null;
  if (format) {
    unitWritten = format.written;
    unitSource = "number_format";
    if (format.percent) value = percentOf(value);
  } else if (nextUnit) {
    unitWritten = nextUnit;
    unitSource = "next_cell";
  } else if (header?.unitWritten) {
    unitWritten = header.unitWritten;
    unitSource = "column_header";
  } else if (!header && !rowLabel) return;

  const { unit, kind } = unitWritten ? canonicalUnit(unitWritten) : { unit: null, kind: null };
  out.values.push({
    fragment: cell.fragment,
    offset: cell.offset,
    passage: cell.text,
    value,
    ambiguous: reading.ambiguous,
    rounded: cell.number?.rounded ?? false,
    unit,
    unitWritten,
    kind,
    unitSource,
    header: header ? header.text : null,
    label: rowLabel,
    tags,
    anchor,
  });
}
