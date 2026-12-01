// Reference-set workbook: types, validation, reader and writer. The same writer produces the
// empty template and the fictional set. Only relative .ts imports, so plain Node can run it.
import ExcelJS from "exceljs";
import { EvalInputError, MIN_PASSAGE, norm } from "./norm.ts";

export const ROLES = ["specification", "review_sheet", "annotated_pdf", "bcf"] as const;
export const TECHNICAL_MERITS = [
  "justified",
  "partially_justified",
  "unjustified",
  "undetermined",
] as const;
export const CONTRACT_STATUSES = [
  "in_scope",
  "potentially_out_of_scope",
  "disputed",
  "undetermined",
] as const;
export const ARMS = ["without_tool", "with_tool"] as const;
export const JUDGEMENTS = ["on_topic", "wrong"] as const;

export type Role = (typeof ROLES)[number];
export type Arm = (typeof ARMS)[number];
export type Judgement = (typeof JUDGEMENTS)[number];

export interface SourceRow {
  source: string;
  role: Role;
  path: string;
  sheet: string;
  commentColumn: string;
  cycle: string;
}
export interface RefPassage {
  article: string;
  passage: string;
}
export interface ReferenceRow {
  id: string;
  source: string;
  locator: string;
  commentText: string;
  noReference: boolean;
  refs: RefPassage[];
  technicalMerit: string;
  contractStatus: string;
  note: string;
}
export interface TimingRow {
  cycle: string;
  arm: Arm;
  commentCount: number;
  minutes: number;
  operator: string;
  date: string;
  note: string;
}
export interface Reference {
  sources: SourceRow[];
  comments: ReferenceRow[];
  timing: TimingRow[];
}

export const SOURCES_HEADER = ["source", "role", "path", "sheet", "comment_column", "cycle"];
export const COMMENTS_HEADER = [
  "id",
  "source",
  "locator",
  "comment_text",
  "no_reference",
  "ref1_article",
  "ref1_passage",
  "ref2_article",
  "ref2_passage",
  "ref3_article",
  "ref3_passage",
  "technical_merit",
  "contract_status",
  "note",
];
export const TIMING_HEADER = [
  "cycle",
  "arm",
  "comment_count",
  "minutes",
  "operator",
  "date",
  "note",
];
export const CITATIONS_HEADER = ["id", "comment_text", "section", "passage", "judgement"];

const VALIDATED_ROWS = 500;

/** Text of a cell whatever its type (string, number, rich text, formula result). */
function text(cell: ExcelJS.Cell): string {
  const v = cell.value as unknown;
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const o = v as Record<string, unknown>;
  if (Array.isArray(o.richText))
    return (o.richText as { text: string }[])
      .map((p) => p.text)
      .join("")
      .trim();
  if ("result" in o)
    return o.result === null || o.result === undefined ? "" : String(o.result).trim();
  if ("text" in o) return String(o.text).trim();
  return "";
}

async function load(bytes: Uint8Array, name: string): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    throw new EvalInputError(`${name}: not a readable .xlsx file`);
  }
  return workbook;
}

/** Rows of a sheet as {column key -> text}, with their 1-based row number. Empty rows are skipped. */
function readSheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  header: string[],
  file: string,
): { line: number; cells: Record<string, string> }[] {
  const sheet = workbook.getWorksheet(sheetName);
  if (!sheet) throw new EvalInputError(`${file}: missing sheet "${sheetName}"`);
  const columns = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, col) => {
    columns.set(text(cell), col);
  });
  for (const key of header) {
    if (!columns.has(key))
      throw new EvalInputError(`${file}, sheet "${sheetName}": missing column "${key}" in row 1`);
  }
  const rows: { line: number; cells: Record<string, string> }[] = [];
  for (let line = 2; line <= sheet.rowCount; line++) {
    const row = sheet.getRow(line);
    const cells: Record<string, string> = {};
    for (const key of header) cells[key] = text(row.getCell(columns.get(key) as number));
    if (Object.values(cells).some((v) => v !== "")) rows.push({ line, cells });
  }
  return rows;
}

function oneOf<T extends string>(
  value: string,
  allowed: readonly T[],
  where: string,
  column: string,
  blank = false,
): T {
  if (blank && value === "") return "" as T;
  if (!(allowed as readonly string[]).includes(value))
    throw new EvalInputError(`${where}: column "${column}" must be one of ${allowed.join(", ")}`);
  return value as T;
}

export async function parseReference(
  bytes: Uint8Array,
  file = "reference file",
): Promise<Reference> {
  const workbook = await load(bytes, file);

  const sources = readSheet(workbook, "sources", SOURCES_HEADER, file).map(({ line, cells: c }) => {
    const where = `${file}, sheet "sources", row ${line}`;
    if (!c.source) throw new EvalInputError(`${where}: empty source label`);
    const role = oneOf(c.role ?? "", ROLES, where, "role");
    if (!c.path) throw new EvalInputError(`${where}: empty path`);
    if (role === "review_sheet" && (!c.sheet || !/^[A-Za-z]{1,3}$/.test(c.comment_column ?? "")))
      throw new EvalInputError(
        `${where}: a review sheet needs "sheet" and a column letter in "comment_column"`,
      );
    return {
      source: c.source,
      role,
      path: c.path,
      sheet: c.sheet ?? "",
      commentColumn: (c.comment_column ?? "").toUpperCase(),
      cycle: c.cycle ?? "",
    };
  });
  const labels = new Set<string>();
  for (const s of sources) {
    if (labels.has(s.source))
      throw new EvalInputError(`${file}, sheet "sources": duplicate source "${s.source}"`);
    labels.add(s.source);
  }

  const ids = new Set<string>();
  const comments = readSheet(workbook, "comments", COMMENTS_HEADER, file).map(
    ({ line, cells: c }) => {
      const where = `${file}, sheet "comments", row ${line}`;
      if (!c.id) throw new EvalInputError(`${where}: empty id`);
      if (ids.has(c.id)) throw new EvalInputError(`${where}: duplicate id "${c.id}"`);
      ids.add(c.id);
      const source = sources.find((s) => s.source === c.source);
      if (!source) throw new EvalInputError(`${where} (${c.id}): unknown source "${c.source}"`);
      if (source.role === "specification")
        throw new EvalInputError(
          `${where} (${c.id}): source "${c.source}" is a specification, not a comment source`,
        );
      let locator = c.locator ?? "";
      if (source.role === "review_sheet") {
        locator = locator.toUpperCase();
        if (!/^[A-Z]{1,3}[1-9]\d*$/.test(locator))
          throw new EvalInputError(`${where} (${c.id}): locator must be a cell such as C4`);
      } else if (source.role === "annotated_pdf" && !/^[1-9]\d*$/.test(locator)) {
        throw new EvalInputError(`${where} (${c.id}): locator must be a page number`);
      }
      const noReference =
        oneOf(c.no_reference ?? "", ["yes", "no"], where, "no_reference", true) === "yes";
      const refs: RefPassage[] = [];
      for (const n of [1, 2, 3]) {
        const article = c[`ref${n}_article`] ?? "";
        const passage = c[`ref${n}_passage`] ?? "";
        if (!passage) {
          if (article)
            throw new EvalInputError(`${where} (${c.id}): ref${n}_article without ref${n}_passage`);
          continue;
        }
        if (norm(passage).length < MIN_PASSAGE)
          throw new EvalInputError(
            `${where} (${c.id}): ref${n}_passage is shorter than ${MIN_PASSAGE} characters`,
          );
        refs.push({ article, passage });
      }
      if (noReference && refs.length > 0)
        throw new EvalInputError(`${where} (${c.id}): no_reference=yes together with a reference`);
      return {
        id: c.id,
        source: c.source ?? "",
        locator,
        commentText: c.comment_text ?? "",
        noReference,
        refs,
        technicalMerit: oneOf(
          c.technical_merit ?? "",
          TECHNICAL_MERITS,
          where,
          "technical_merit",
          true,
        ),
        contractStatus: oneOf(
          c.contract_status ?? "",
          CONTRACT_STATUSES,
          where,
          "contract_status",
          true,
        ),
        note: c.note ?? "",
      };
    },
  );

  const timing = readSheet(workbook, "timing", TIMING_HEADER, file).map(({ line, cells: c }) => {
    const where = `${file}, sheet "timing", row ${line}`;
    const commentCount = Number(c.comment_count);
    const minutes = Number(c.minutes);
    if (!Number.isInteger(commentCount) || commentCount <= 0)
      throw new EvalInputError(`${where}: comment_count must be a positive integer`);
    if (!Number.isFinite(minutes) || minutes <= 0)
      throw new EvalInputError(`${where}: minutes must be a positive number`);
    return {
      cycle: c.cycle ?? "",
      arm: oneOf(c.arm ?? "", ARMS, where, "arm"),
      commentCount,
      minutes,
      operator: c.operator ?? "",
      date: c.date ?? "",
      note: c.note ?? "",
    };
  });
  return { sources, comments, timing };
}

function newSheet(workbook: ExcelJS.Workbook, name: string, header: string[], widths: number[]) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.addRow(header).font = { bold: true };
  header.forEach((_, i) => {
    sheet.getColumn(i + 1).width = widths[i] ?? 20;
  });
  return sheet;
}

type WithValidations = {
  dataValidations: { add: (range: string, validation: ExcelJS.DataValidation) => void };
};

/** Dropdown on rows 2.. of one column, as a single range (per-cell rules overlap in the file). */
function dropdown(sheet: ExcelJS.Worksheet, column: number, values: readonly string[]) {
  const letter = sheet.getColumn(column).letter;
  const { dataValidations } = sheet as unknown as WithValidations;
  dataValidations.add(`${letter}2:${letter}${VALIDATED_ROWS}`, {
    type: "list",
    allowBlank: true,
    formulae: [`"${values.join(",")}"`],
  });
}

/** Writes a reference workbook; with empty arrays it is the annotation template. */
export async function writeReference(reference: Reference): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sources = newSheet(workbook, "sources", SOURCES_HEADER, [16, 16, 48, 14, 16, 10]);
  for (const s of reference.sources)
    sources.addRow([s.source, s.role, s.path, s.sheet, s.commentColumn, s.cycle]);
  dropdown(sources, 2, ROLES);

  const comments = newSheet(
    workbook,
    "comments",
    COMMENTS_HEADER,
    [10, 14, 10, 50, 13, 12, 50, 12, 50, 12, 50, 20, 24, 30],
  );
  for (const r of reference.comments) {
    const cells = [r.id, r.source, r.locator, r.commentText, r.noReference ? "yes" : ""];
    for (let n = 0; n < 3; n++) cells.push(r.refs[n]?.article ?? "", r.refs[n]?.passage ?? "");
    comments.addRow([...cells, r.technicalMerit, r.contractStatus, r.note]);
  }
  comments.getColumn(4).alignment = { wrapText: true, vertical: "top" };
  for (const col of [7, 9, 11])
    comments.getColumn(col).alignment = { wrapText: true, vertical: "top" };
  dropdown(comments, 5, ["yes", "no"]);
  dropdown(comments, 12, TECHNICAL_MERITS);
  dropdown(comments, 13, CONTRACT_STATUSES);

  const timing = newSheet(workbook, "timing", TIMING_HEADER, [10, 14, 14, 10, 16, 12, 30]);
  for (const t of reference.timing)
    timing.addRow([t.cycle, t.arm, t.commentCount, t.minutes, t.operator, t.date, t.note]);
  dropdown(timing, 2, ARMS);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export interface CitationRow {
  id: string;
  commentText: string;
  section: string;
  passage: string;
  judgement: Judgement | "";
}

/** Key of a judgement: reference row id and normalised passage, stable across runs. */
export const judgementKey = (id: string, passage: string): string => `${id}\u0000${norm(passage)}`;

export async function writeCitations(rows: CitationRow[]): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = newSheet(workbook, "citations", CITATIONS_HEADER, [10, 50, 40, 60, 12]);
  for (const r of rows) sheet.addRow([r.id, r.commentText, r.section, r.passage, r.judgement]);
  for (const col of [2, 3, 4]) sheet.getColumn(col).alignment = { wrapText: true, vertical: "top" };
  dropdown(sheet, 5, JUDGEMENTS);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export async function parseCitations(
  bytes: Uint8Array,
  file = "citations file",
): Promise<CitationRow[]> {
  const workbook = await load(bytes, file);
  return readSheet(workbook, "citations", CITATIONS_HEADER, file).map(({ line, cells: c }) => ({
    id: c.id ?? "",
    commentText: c.comment_text ?? "",
    section: c.section ?? "",
    passage: c.passage ?? "",
    judgement: oneOf(
      c.judgement ?? "",
      JUDGEMENTS,
      `${file}, sheet "citations", row ${line}`,
      "judgement",
      true,
    ),
  }));
}
