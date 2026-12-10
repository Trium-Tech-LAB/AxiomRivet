import { XMLParser } from "fast-xml-parser";
import { strFromU8, strToU8, unzipSync, type Zippable, zipSync } from "fflate";
import { ImportError, requireZip, requireZipWithinLimits } from "../import-error";
import { cleanText } from "../text";

/** Text to write into one cell, such as "E5". */
export type CellWrite = { cell: string; text: string };

/** Excel's limit on the text of one cell. */
const MAX_CELL_TEXT = 32767;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  trimValues: false,
});
const asArray = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

const columnIndex = (letters: string) =>
  [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);

const splitCell = (ref: string) => {
  const match = /^([A-Z]{1,3})(\d+)$/.exec(ref);
  if (!match?.[1] || !match[2]) throw new Error(`invalid cell reference ${ref}`);
  return { column: columnIndex(match[1]), row: Number(match[2]) };
};

const escapeXml = (text: string) =>
  // XML 1.0 refuses control characters other than tab and line breaks, and lone surrogates.
  cleanText(text)
    .replace(/\p{Cs}/gu, "\uFFFD")
    .replace(/[\uFFFE\uFFFF]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/** The part name of a worksheet, from the workbook and its relationships. */
function sheetPart(files: Record<string, Uint8Array>, sheetName: string): string {
  const read = (name: string) => {
    const file = files[name];
    if (!file) throw new ImportError("unsupportedFormat");
    return parser.parse(strFromU8(file));
  };
  const sheet = asArray<Record<string, string>>(
    read("xl/workbook.xml")?.workbook?.sheets?.sheet,
  ).find((s) => String(s.name) === sheetName);
  if (!sheet) throw new ImportError("unknownSheet");
  const target = asArray<Record<string, string>>(
    read("xl/_rels/workbook.xml.rels")?.Relationships?.Relationship,
  ).find((r) => r.Id === sheet["r:id"])?.Target;
  if (!target) throw new ImportError("unsupportedFormat");
  const part = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  if (!files[part]) throw new ImportError("unsupportedFormat");
  return part;
}

const CELL = /<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g;

/**
 * Writes the given texts into a copy of an .xlsx file and touches nothing else: every other part
 * of the archive keeps its bytes, and in the worksheet only the written cells change (their style
 * is kept). Nothing is evaluated. A cell holding a formula or a value, inside a merged range or on a row the
 * worksheet does not list is never written: it comes back in `blocked`, unless `createRows` is set
 * (R94: questions appended below the last row of a sheet), when such a row is added empty first.
 * With `replace` (R104: a snag's state written back into its mapped cells), a cell holding a plain
 * value is written over; a formula still blocks it.
 */
export function fillCells(
  bytes: Uint8Array,
  sheetName: string,
  writes: CellWrite[],
  options: { createRows?: boolean; replace?: boolean } = {},
): { bytes: Uint8Array; blocked: string[] } {
  requireZip(bytes);
  requireZipWithinLimits(bytes);
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new ImportError("unsupportedFormat");
  }
  const part = sheetPart(files, sheetName);
  let xml = strFromU8(files[part] as Uint8Array);

  const merges = [...xml.matchAll(/<mergeCell\b[^>]*\bref="([A-Z]+\d+)(?::([A-Z]+\d+))?"/g)].map(
    (m) => {
      const from = splitCell(m[1] as string);
      const to = splitCell(m[2] ?? (m[1] as string));
      return { from, to };
    },
  );
  const merged = (c: { column: number; row: number }) =>
    merges.some(
      ({ from, to }) =>
        c.row >= from.row && c.row <= to.row && c.column >= from.column && c.column <= to.column,
    );

  const blocked: string[] = [];
  const byRow = new Map<number, CellWrite[]>();
  for (const write of writes) {
    const at = splitCell(write.cell);
    if (merged(at) || write.text.length > MAX_CELL_TEXT) blocked.push(write.cell);
    else byRow.set(at.row, [...(byRow.get(at.row) ?? []), write]);
  }

  for (const [row, rowWrites] of byRow) {
    const rowPattern = new RegExp(`<row\\b[^>]*?\\sr="${row}"[^>]*?(?:/>|>([\\s\\S]*?)</row>)`);
    if (options.createRows && !rowPattern.test(xml)) xml = insertRow(xml, row);
    const found = rowPattern.exec(xml);
    if (!found) {
      blocked.push(...rowWrites.map((w) => w.cell));
      continue;
    }
    const open = found[0].replace(/\/?>[\s\S]*$/, ">");
    let cells = found[1] ?? "";
    for (const write of rowWrites) {
      const column = splitCell(write.cell).column;
      const existing = [...cells.matchAll(CELL)].map((m) => ({
        text: m[0],
        index: m.index,
        column: /\sr="([A-Z]+)\d+"/.exec(m[0])?.[1],
      }));
      // A cell without its reference cannot be placed safely.
      if (existing.some((c) => !c.column)) {
        blocked.push(write.cell);
        continue;
      }
      const same = existing.find((c) => columnIndex(c.column as string) === column);
      // A formula, or a value already there (an earlier reply, the project manager's own text).
      const holds = options.replace ? /<f[\s>/]/ : /<f[\s>/]|<v>[^<]|<t\b[^>]*>[^<]/;
      if (same && holds.test(same.text)) {
        blocked.push(write.cell);
        continue;
      }
      const style = same ? (/\ss="(\d+)"/.exec(same.text)?.[0] ?? "") : "";
      const cell = `<c r="${write.cell}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(write.text)}</t></is></c>`;
      if (same)
        cells = cells.slice(0, same.index) + cell + cells.slice(same.index + same.text.length);
      else {
        const after = existing.find((c) => columnIndex(c.column as string) > column);
        const at = after ? after.index : cells.length;
        cells = cells.slice(0, at) + cell + cells.slice(at);
      }
    }
    xml =
      xml.slice(0, found.index) +
      `${open}${cells}</row>` +
      xml.slice(found.index + found[0].length);
  }

  const out: Zippable = {};
  for (const [name, content] of Object.entries(files))
    out[name] = name === part ? strToU8(xml) : content;
  return { bytes: zipSync(out), blocked };
}

/** An empty row `row` placed in order in the sheet data, or the worksheet unchanged without one. */
function insertRow(xml: string, row: number): string {
  const empty = `<row r="${row}"></row>`;
  if (/<sheetData\s*\/>/.test(xml))
    return xml.replace(/<sheetData\s*\/>/, `<sheetData>${empty}</sheetData>`);
  const after = [...xml.matchAll(/<row\b[^>]*?\sr="(\d+)"/g)].find((m) => Number(m[1]) > row);
  if (after?.index !== undefined) return xml.slice(0, after.index) + empty + xml.slice(after.index);
  const end = xml.indexOf("</sheetData>");
  return end < 0 ? xml : xml.slice(0, end) + empty + xml.slice(end);
}
