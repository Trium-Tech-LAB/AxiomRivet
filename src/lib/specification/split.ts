import mammoth from "mammoth";
import { ImportError, requireZip, startsWith, withOfficeFile } from "../import-error";
import { withPdf } from "../pdf-document";
import { cleanText } from "../text";

/**
 * A fragment of a contract piece before it is stored. `page` is null for a .docx source; a DPGF row
 * has its sheet, row and designation cell instead.
 */
export type FragmentDraft = {
  ordinal: number;
  sectionPath: string[];
  article: string | null;
  page: number | null;
  text: string;
  sheet?: string;
  rowNumber?: number;
  cell?: string;
};

export type SpecificationFormat = "pdf" | "docx";

export { ImportError, type ImportErrorCode } from "../import-error";

/** Upper bound of a paragraph block when a .docx has no detectable heading. */
export const DOCX_BLOCK_CAP = 1200;
/**
 * Upper bound of a fragment's text, in characters. A longer section is cut at line ends into
 * fragments that keep its section path and article, and a longer line is first cut at a sentence
 * end, else at a space. A section of tens of thousands of characters would otherwise reach the
 * answer model by its first lines only, outrank short passages in the full-text search and pass
 * the embedding model's input length.
 */
export const FRAGMENT_CAP = 2000;

/**
 * How a stored file is read again. `legacy` reproduces the split of releases up to 1.13.1: a Word
 * line break gives no text and no fragment is capped. A note imported then is read again that way
 * when the current split does not give back its stored fragments, so that values found by
 * ordinal land on the fragment they were read from (src/lib/calc-note/stored.ts).
 */
export type SplitMode = "current" | "legacy";
const capOf = (mode: SplitMode) => (mode === "legacy" ? Number.POSITIVE_INFINITY : FRAGMENT_CAP);
/** Below this many visible characters, a PDF is considered to have no text layer. */
const MIN_PDF_TEXT = 20;

const HEADING = /^(\d{1,2}(?:\.\d{1,2}){0,5})\.?\s+(\p{Lu}.{0,118})$/u;
// A table-of-contents entry looks like a heading but ends with dot leaders and a page number.
// shortcut: leaders are required, so a leaderless "1 Title 2" stays a heading (it may be "Class 2");
// upgrade if real specifications show leaderless tables of contents.
const LEADER_SPACE = /\s/u;
/**
 * Whether a line ends with the leaders of a table of contents and at most four digits: three
 * dots or more, each followed by at most one space, or an ellipsis. Read from the end of the
 * line, one character at a time: a pattern tried from every dot of a long run of dots takes
 * seconds.
 */
export function endsWithLeaders(line: string): boolean {
  let end = line.length;
  for (let digits = 0; digits < 4 && end > 0 && /\d/.test(line.charAt(end - 1)); digits++) end--;
  let at = end;
  while (at > 0 && LEADER_SPACE.test(line.charAt(at - 1))) at--;
  if (at > 0 && line.charAt(at - 1) === "\u2026") return true;
  let dots = 0;
  at = end;
  while (dots < 3) {
    if (at > 0 && line.charAt(at - 1) === ".") at--;
    else if (at > 1 && LEADER_SPACE.test(line.charAt(at - 1)) && line.charAt(at - 2) === ".")
      at -= 2;
    else return false;
    dots++;
  }
  return true;
}

export function detectFormat(bytes: Uint8Array): SpecificationFormat {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf";
  requireZip(bytes);
  return "docx";
}

export async function splitSpecification(bytes: Uint8Array): Promise<FragmentDraft[]> {
  const fragments = detectFormat(bytes) === "pdf" ? await splitPdf(bytes) : await splitDocx(bytes);
  if (fragments.length === 0) throw new ImportError("emptyDocument");
  return fragments;
}

type Line = { text: string; page: number | null };

/** A pdf.js text run: its string, and where it is drawn, in PDF points. */
export type TextItem = { str: string; transform: number[]; width: number };
/** A kept line of a PDF page, with the runs it was joined from, left to right. */
export type PdfLine = { text: string; page: number; runs: TextItem[] };

/** Native-text PDF: sections from numbered headings, else one fragment per page. */
export async function splitPdf(bytes: Uint8Array): Promise<FragmentDraft[]> {
  return splitPdfLines((await readPdfLines(bytes)).lines);
}

/**
 * The lines of a native-text PDF, running header and footer dropped, with the number of pages and
 * the pages that hold no text at all. Refuses a PDF without a text layer, unless `allowNoText`
 * (the tender file, R86, keeps a scanned piece and lists its pages as not read).
 */
export async function readPdfLines(
  bytes: Uint8Array,
  options: { allowNoText?: boolean } = {},
): Promise<{ lines: PdfLine[]; pageCount: number; pagesWithoutText: number[] }> {
  return withPdf(bytes, async (pdf) => {
    const pages: PdfLine[][] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageLines: PdfLine[] = [];
      for (const row of toRows(content.items)) {
        // A line made of control characters only would become an empty fragment.
        const text = cleanText(row.text).trim();
        if (text) pageLines.push({ text, page: pageNumber, runs: row.items });
      }
      pages.push(pageLines);
    }
    const lines = dropRunningLines(pages);
    const visible = lines.reduce((n, line) => n + line.text.replace(/\s/g, "").length, 0);
    if (visible < MIN_PDF_TEXT && !options.allowNoText) throw new ImportError("pdfWithoutText");
    const pagesWithoutText = pages.flatMap((page, i) => (page.length === 0 ? [i + 1] : []));
    return { lines, pageCount: pdf.numPages, pagesWithoutText };
  });
}

/** The fragments of the lines of a PDF: every line ends in exactly one fragment, in order. */
export function splitPdfLines(lines: PdfLine[], mode: SplitMode = "current"): FragmentDraft[] {
  return splitNumbered(lines, capOf(mode)) ?? splitPerPage(lines, capOf(mode));
}

/** A line with its digits masked, so "Page 2/9" and "Page 3/9" are the same running line. */
const shape = (text: string) => text.replace(/\d+/g, "#");
/** Header and footer zone: this many lines at the top and at the bottom of a page. */
const EDGE_LINES = 2;

/**
 * Drops the running header and footer: a line in the top or bottom zone whose shape repeats on at
 * least three pages and half of them. A numbered heading is never dropped.
 */
function dropRunningLines<L extends Line>(pages: L[][]): L[] {
  const isEdge = (page: L[], i: number) => i < EDGE_LINES || i >= page.length - EDGE_LINES;
  const seen = new Map<string, number>();
  for (const page of pages) {
    const shapes = new Set(page.filter((_, i) => isEdge(page, i)).map((l) => shape(l.text)));
    for (const key of shapes) seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const minPages = Math.max(3, Math.ceil(pages.length / 2));
  return pages.flatMap((page) =>
    page.filter(
      (line, i) =>
        !isEdge(page, i) || HEADING.test(line.text) || (seen.get(shape(line.text)) ?? 0) < minPages,
    ),
  );
}

/**
 * Groups pdf.js text items into lines by baseline, top to bottom, left to right. Each line keeps
 * its items; its text joins them with a space where they do not touch, spacing collapsed.
 */
function toRows(items: unknown[]): { text: string; items: TextItem[] }[] {
  const rows = new Map<number, TextItem[]>();
  for (const item of items as TextItem[]) {
    if (typeof item.str !== "string" || item.str.length === 0) continue;
    const y = Math.round(item.transform[5] ?? 0);
    const row = rows.get(y) ?? [];
    row.push(item);
    rows.set(y, row);
  }
  return [...rows.entries()]
    .sort(([a], [b]) => b - a)
    .map(([, row]) => {
      row.sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0));
      return { text: joinRuns(row), items: row };
    })
    .filter((row) => row.text.length > 0);
}

/** The text of runs of one line, as a line of a fragment writes them. */
export function joinRuns(runs: readonly TextItem[]): string {
  let text = "";
  let end = Number.NEGATIVE_INFINITY;
  for (const item of runs) {
    const x = item.transform[4] ?? 0;
    if (text && x - end > 1 && !text.endsWith(" ") && !item.str.startsWith(" ")) text += " ";
    text += item.str;
    end = x + item.width;
  }
  return text.replace(/\s+/g, " ").trim();
}

/** Word .docx: heading styles, else numbered headings in the text, else capped blocks. */
export async function splitDocx(bytes: Uint8Array): Promise<FragmentDraft[]> {
  return splitDocxParagraphs(await readDocxParagraphs(bytes));
}

/** The fragments of the paragraphs of a .docx: every paragraph ends in exactly one, in order. */
export function splitDocxParagraphs(
  paragraphs: DocxParagraph[],
  mode: SplitMode = "current",
): FragmentDraft[] {
  if (paragraphs.some((p) => p.level !== null)) return splitByStyles(paragraphs, capOf(mode));
  const lines = paragraphs
    .map((p) => ({ text: cleanText(p.text).trim(), page: null }))
    .filter((line) => line.text);
  return splitNumbered(lines, capOf(mode)) ?? splitBlocks(lines);
}

/**
 * Where a paragraph sits in a table: the table's number in the document, the row's number in the
 * table, and the first grid column of its cell with the number of columns the cell spans (all
 * from 0). A cell merged down from the row above occupies its columns in the rows it covers.
 */
export type TableCellRef = { table: number; row: number; column: number; span: number };

/** A non-empty paragraph of a .docx: its text, its heading level, and its table cell if any. */
export type DocxParagraph = { text: string; level: number | null; cell: TableCellRef | null };

type MammothNode = {
  type: string;
  value?: string;
  styleId?: string | null;
  styleName?: string | null;
  colSpan?: number;
  rowSpan?: number;
  children?: MammothNode[];
};

export async function readDocxParagraphs(
  bytes: Uint8Array,
  mode: SplitMode = "current",
): Promise<DocxParagraph[]> {
  return withOfficeFile(bytes, () => docxParagraphs(bytes, mode));
}

async function docxParagraphs(bytes: Uint8Array, mode: SplitMode): Promise<DocxParagraph[]> {
  const paragraphs: { node: MammothNode; cell: TableCellRef | null }[] = [];
  try {
    await mammoth.convertToHtml(
      { buffer: Buffer.from(bytes) },
      {
        transformDocument: (document: MammothNode) => {
          collectParagraphs(document, null, paragraphs, { tables: 0 });
          return document;
        },
      },
    );
  } catch {
    throw new ImportError("unsupportedFormat");
  }
  return paragraphs.flatMap(({ node, cell }): DocxParagraph[] => {
    const level = headingLevel(node);
    const text = cleanText(textOf(node, mode));
    if (level !== null) {
      const title = text.replace(/\s+/g, " ").trim();
      return title ? [{ text: title, level, cell }] : [];
    }
    if (mode === "legacy") {
      const glued = text.replace(/\s+/g, " ").trim();
      return glued ? [{ text: glued, level, cell }] : [];
    }
    // A paragraph made of lines (line breaks) gives one paragraph per line, as Enter would.
    return text
      .split("\n")
      .flatMap((line) => cutLine(line.replace(/\s+/g, " ").trim()))
      .filter((line) => line.length > 0)
      .map((line) => ({ text: line, level, cell }));
  });
}

/** Where a sentence ends: its punctuation and the space after it. */
const SENTENCE_END = /[.;!?](?=\s)/g;

/**
 * A line cut into pieces of at most `cap` characters: at the last sentence end in the second half
 * of the allowance, else at the last space there that does not follow a digit (a grouped number
 * or a value and its unit stay together), else at the allowance itself (never inside a surrogate
 * pair). The spaces at a cut are dropped; nothing else is.
 */
export function cutLine(line: string, cap = FRAGMENT_CAP): string[] {
  const pieces: string[] = [];
  let rest = line;
  while (rest.length > cap) {
    const head = rest.slice(0, cap + 1);
    let at = -1;
    for (const match of head.matchAll(SENTENCE_END)) {
      const end = match.index + 1;
      if (end <= cap && end >= cap / 2) at = end;
    }
    if (at < 0) {
      // Never between a number and what follows it: "1 200" or "1200 m3/h" stays whole.
      let space = head.lastIndexOf(" ");
      while (space >= cap / 2 && /\d/.test(head[space - 1] ?? ""))
        space = head.lastIndexOf(" ", space - 1);
      if (space >= cap / 2) at = space;
    }
    if (at < 0) at = /[\uD800-\uDBFF]/.test(rest[cap - 1] ?? "") ? cap - 1 : cap;
    // Only the spaces at the cut are dropped, so the pieces give back the line's text with
    // spaces set aside (what public.resplit_fragment checks).
    pieces.push(rest.slice(0, at).replace(/ +$/, ""));
    rest = rest.slice(at).replace(/^ +/, "");
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/** Paragraphs in document order (depth first), each with the table cell that holds it. */
function collectParagraphs(
  node: MammothNode,
  cell: TableCellRef | null,
  out: { node: MammothNode; cell: TableCellRef | null }[],
  counter: { tables: number },
) {
  if (node.type === "paragraph") {
    out.push({ node, cell });
    return;
  }
  if (node.type !== "table") {
    for (const child of node.children ?? []) collectParagraphs(child, cell, out, counter);
    return;
  }
  const table = counter.tables++;
  // Columns covered by a cell merged down from an earlier row: column to the last row it covers.
  const covered = new Map<number, number>();
  (node.children ?? []).forEach((row, rowIndex) => {
    let column = 0;
    for (const child of row.children ?? []) {
      if (child.type !== "tableCell") {
        collectParagraphs(child, cell, out, counter);
        continue;
      }
      while ((covered.get(column) ?? -1) >= rowIndex) column++;
      const span = Math.max(1, child.colSpan ?? 1);
      const rowSpan = Math.max(1, child.rowSpan ?? 1);
      if (rowSpan > 1)
        for (let c = column; c < column + span; c++) covered.set(c, rowIndex + rowSpan - 1);
      const ref = { table, row: rowIndex, column, span };
      for (const grandchild of child.children ?? [])
        collectParagraphs(grandchild, ref, out, counter);
      column += span;
    }
  });
}

function textOf(node: MammothNode, mode: SplitMode = "current"): string {
  if (node.type === "text") return node.value ?? "";
  if (node.type === "tab") return " ";
  // A line break (Shift+Enter), a page or a column break inside a paragraph ends a line.
  if (node.type === "break") return mode === "legacy" ? "" : "\n";
  return (node.children ?? []).map((child) => textOf(child, mode)).join("");
}

function headingLevel(paragraph: MammothNode): number | null {
  const name = paragraph.styleName ?? "";
  const id = paragraph.styleId ?? "";
  const match = /^heading\s*(\d)$/i.exec(name) ?? /^(?:heading|titre)\s*(\d)$/i.exec(id);
  return match ? Number(match[1]) : null;
}

function splitByStyles(paragraphs: DocxParagraph[], cap: number): FragmentDraft[] {
  const builder = new FragmentBuilder(cap);
  for (const paragraph of paragraphs) {
    if (paragraph.level === null) builder.append(paragraph.text, null);
    else {
      const article = HEADING.exec(paragraph.text)?.[1] ?? null;
      builder.heading(paragraph.level, paragraph.text, article, null);
    }
  }
  return builder.done();
}

/** A Markdown heading: its level and its title, a clause number such as 4.2 or A.1 first if any. */
const MD_HEADING_START = /^(#{1,6})\s+/;

/**
 * A Markdown heading: its level, and its title without the spaces and the closing hashes that
 * may follow it. The end of the line is trimmed by hand: a pattern that tries every way to
 * share a run of spaces and hashes between the title and its end takes seconds on one line.
 */
export function mdHeading(line: string): { level: number; title: string } | null {
  const start = MD_HEADING_START.exec(line);
  if (!start?.[1]) return null;
  const rest = line.slice(start[0].length);
  let end = rest.trimEnd().length;
  while (end > 0 && rest.charAt(end - 1) === "#") end--;
  const title = rest.slice(0, end).trimEnd();
  // A title of hashes only ("# ##") keeps its first one, as it always did.
  return { level: start[1].length, title: title || rest.slice(0, 1) };
}
const MD_CLAUSE = /^((?:[A-Z]|\d{1,4})(?:\.\d{1,4}){0,7})\.?\s+\S/;

/**
 * A Markdown text (R17 reference texts): one fragment per heading, its clause number as the
 * article; numbered lines when it has no heading, else capped blocks. Rejects bytes that are not
 * UTF-8 text.
 */
export function splitMarkdown(bytes: Uint8Array): FragmentDraft[] {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ImportError("unsupportedFormat");
  }
  if (text.includes("\u0000")) throw new ImportError("unsupportedFormat");
  const lines = text
    .split(/\r?\n/)
    .flatMap((line) => cutLine(cleanText(line).trim()))
    .filter(Boolean);
  let fragments: FragmentDraft[];
  if (lines.some((line) => mdHeading(line)?.title)) {
    const builder = new FragmentBuilder();
    for (const line of lines) {
      const heading = mdHeading(line);
      if (!heading?.title) builder.append(line, null);
      else
        builder.heading(
          heading.level,
          heading.title,
          MD_CLAUSE.exec(heading.title)?.[1] ?? null,
          null,
        );
    }
    fragments = builder.done();
  } else {
    const plain = lines.map((line) => ({ text: line, page: null }));
    fragments = splitNumbered(plain) ?? splitBlocks(plain);
  }
  if (fragments.length === 0) throw new ImportError("emptyDocument");
  return fragments;
}

/** Sections from numbered headings; null when the text has none. */
function splitNumbered(lines: Line[], cap = FRAGMENT_CAP): FragmentDraft[] | null {
  const builder = new FragmentBuilder(cap);
  let previous: number[] | null = null;
  let found = false;
  for (const line of lines) {
    const number = endsWithLeaders(line.text) ? undefined : HEADING.exec(line.text)?.[1];
    const parts = number?.split(".").map(Number);
    if (number && parts && (previous === null || compareNumbers(parts, previous) > 0)) {
      builder.heading(parts.length, line.text, number, line.page);
      previous = parts;
      found = true;
    } else builder.append(line.text, line.page);
  }
  return found ? builder.done() : null;
}

function splitPerPage(lines: Line[], cap: number): FragmentDraft[] {
  const builder = new FragmentBuilder(cap);
  for (const line of lines) builder.append(line.text, line.page);
  return builder.done();
}

function splitBlocks(lines: Line[]): FragmentDraft[] {
  const fragments: FragmentDraft[] = [];
  let block: string[] = [];
  const flush = () => {
    if (block.length === 0) return;
    fragments.push({
      ordinal: fragments.length,
      sectionPath: [],
      article: null,
      page: null,
      text: cleanText(block.join("\n")),
    });
    block = [];
  };
  for (const { text } of lines) {
    if (block.length > 0 && block.join("\n").length + 1 + text.length > DOCX_BLOCK_CAP) flush();
    block.push(text);
  }
  flush();
  return fragments;
}

export function compareNumbers(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? -1) - (b[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Accumulates lines into fragments; a heading or a page change closes the current one. */
class FragmentBuilder {
  private fragments: FragmentDraft[] = [];
  private stack: { level: number; title: string; article: string | null }[] = [];
  private lines: string[] = [];
  private page: number | null = null;

  /** `cap`: the longest fragment text (FRAGMENT_CAP; unbounded for a legacy reading). */
  constructor(private readonly cap = FRAGMENT_CAP) {}

  heading(level: number, title: string, article: string | null, page: number | null) {
    this.flush();
    while (this.stack.length > 0 && (this.stack.at(-1)?.level ?? 0) >= level) this.stack.pop();
    this.stack.push({ level, title, article });
    this.page = page;
    this.lines = [title];
  }

  append(text: string, page: number | null) {
    if (this.lines.length > 0 && page !== this.page) this.flush();
    if (this.lines.length === 0) this.page = page;
    this.lines.push(text);
  }

  done(): FragmentDraft[] {
    this.flush();
    return this.fragments;
  }

  /** Closes the current fragment, cut at line ends into texts of at most FRAGMENT_CAP. */
  private flush() {
    if (this.lines.length === 0) return;
    for (const text of capLines(this.lines, this.cap))
      this.fragments.push({
        ordinal: this.fragments.length,
        sectionPath: this.stack.map((entry) => entry.title),
        article: this.stack.at(-1)?.article ?? null,
        page: this.page,
        text: cleanText(text),
      });
    this.lines = [];
  }
}

/**
 * Lines grouped in order into texts joined by line ends, each at most `cap` characters; a line
 * longer than that (a PDF line, never cut) stands alone.
 */
export function capLines(lines: readonly string[], cap = FRAGMENT_CAP): string[] {
  const texts: string[] = [];
  let group: string[] = [];
  let size = 0;
  for (const line of lines) {
    if (group.length > 0 && size + 1 + line.length > cap) {
      texts.push(group.join("\n"));
      group = [];
      size = 0;
    }
    size += (group.length > 0 ? 1 : 0) + line.length;
    group.push(line);
  }
  if (group.length > 0) texts.push(group.join("\n"));
  return texts;
}

/**
 * The parts a stored fragment is cut into (pnpm resplit): its lines, each cut within
 * FRAGMENT_CAP, grouped as an import groups them. Their texts joined give back the fragment's,
 * spaces and line ends set aside.
 */
export function partsOf(text: string, cap = FRAGMENT_CAP): string[] {
  return capLines(
    text.split("\n").flatMap((line) => cutLine(line, cap)),
    cap,
  ).filter((part) => part.trim().length > 0);
}
