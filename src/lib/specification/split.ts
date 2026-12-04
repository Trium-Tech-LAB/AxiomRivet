import mammoth from "mammoth";
import { getDocumentProxy } from "unpdf";
import { ImportError, requireZip, requireZipWithinLimits, startsWith } from "../import-error";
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
/** Below this many visible characters, a PDF is considered to have no text layer. */
const MIN_PDF_TEXT = 20;

const HEADING = /^(\d{1,2}(?:\.\d{1,2}){0,5})\.?\s+(\p{Lu}.{0,118})$/u;
// A table-of-contents entry looks like a heading but ends with dot leaders and a page number.
// shortcut: leaders are required, so a leaderless "1 Title 2" stays a heading (it may be "Class 2");
// upgrade if real specifications show leaderless tables of contents.
const TOC_LEADERS = /(?:\.\s?){3,}\d{0,4}$|\u2026\s*\d{0,4}$/u;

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

/** Native-text PDF: sections from numbered headings, else one fragment per page. */
export async function splitPdf(bytes: Uint8Array): Promise<FragmentDraft[]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const pages: Line[][] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageLines: Line[] = [];
    for (const raw of toLines(content.items)) {
      // A line made of control characters only would become an empty fragment.
      const text = cleanText(raw).trim();
      if (text) pageLines.push({ text, page: pageNumber });
    }
    pages.push(pageLines);
  }
  const lines = dropRunningLines(pages);
  const visible = lines.reduce((n, line) => n + line.text.replace(/\s/g, "").length, 0);
  if (visible < MIN_PDF_TEXT) throw new ImportError("pdfWithoutText");
  return splitNumbered(lines) ?? splitPerPage(lines);
}

/** A line with its digits masked, so "Page 2/9" and "Page 3/9" are the same running line. */
const shape = (text: string) => text.replace(/\d+/g, "#");
/** Header and footer zone: this many lines at the top and at the bottom of a page. */
const EDGE_LINES = 2;

/**
 * Drops the running header and footer: a line in the top or bottom zone whose shape repeats on at
 * least three pages and half of them. A numbered heading is never dropped.
 */
function dropRunningLines(pages: Line[][]): Line[] {
  const isEdge = (page: Line[], i: number) => i < EDGE_LINES || i >= page.length - EDGE_LINES;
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

type TextItem = { str: string; transform: number[]; width: number };

/** Groups pdf.js text items into lines by baseline, top to bottom, left to right. */
function toLines(items: unknown[]): string[] {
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
      let text = "";
      let end = Number.NEGATIVE_INFINITY;
      for (const item of row) {
        const x = item.transform[4] ?? 0;
        if (text && x - end > 1 && !text.endsWith(" ") && !item.str.startsWith(" ")) text += " ";
        text += item.str;
        end = x + item.width;
      }
      return text.replace(/\s+/g, " ").trim();
    })
    .filter((text) => text.length > 0);
}

/** Word .docx: heading styles, else numbered headings in the text, else capped blocks. */
export async function splitDocx(bytes: Uint8Array): Promise<FragmentDraft[]> {
  const paragraphs = await readDocxParagraphs(bytes);
  if (paragraphs.some((p) => p.level !== null)) return splitByStyles(paragraphs);
  const lines = paragraphs
    .map((p) => ({ text: cleanText(p.text).trim(), page: null }))
    .filter((line) => line.text);
  return splitNumbered(lines) ?? splitBlocks(lines);
}

// Present at runtime but missing from mammoth's type definitions.
const { transforms } = mammoth as unknown as {
  transforms: { getDescendantsOfType(node: MammothNode, type: string): MammothNode[] };
};

type DocxParagraph = { text: string; level: number | null };

type MammothNode = {
  type: string;
  value?: string;
  styleId?: string | null;
  styleName?: string | null;
  children?: MammothNode[];
};

async function readDocxParagraphs(bytes: Uint8Array): Promise<DocxParagraph[]> {
  requireZipWithinLimits(bytes);
  let paragraphs: MammothNode[] = [];
  try {
    await mammoth.convertToHtml(
      { buffer: Buffer.from(bytes) },
      {
        transformDocument: (document: MammothNode) => {
          paragraphs = transforms.getDescendantsOfType(document, "paragraph");
          return document;
        },
      },
    );
  } catch {
    throw new ImportError("unsupportedFormat");
  }
  return paragraphs
    .map((paragraph) => ({
      text: cleanText(textOf(paragraph)).replace(/\s+/g, " ").trim(),
      level: headingLevel(paragraph),
    }))
    .filter((p) => p.text.length > 0);
}

function textOf(node: MammothNode): string {
  if (node.type === "text") return node.value ?? "";
  if (node.type === "tab") return " ";
  return (node.children ?? []).map(textOf).join("");
}

function headingLevel(paragraph: MammothNode): number | null {
  const name = paragraph.styleName ?? "";
  const id = paragraph.styleId ?? "";
  const match = /^heading\s*(\d)$/i.exec(name) ?? /^(?:heading|titre)\s*(\d)$/i.exec(id);
  return match ? Number(match[1]) : null;
}

function splitByStyles(paragraphs: DocxParagraph[]): FragmentDraft[] {
  const builder = new FragmentBuilder();
  for (const paragraph of paragraphs) {
    if (paragraph.level === null) builder.append(paragraph.text, null);
    else {
      const article = HEADING.exec(paragraph.text)?.[1] ?? null;
      builder.heading(paragraph.level, paragraph.text, article, null);
    }
  }
  return builder.done();
}

/** Sections from numbered headings; null when the text has none. */
function splitNumbered(lines: Line[]): FragmentDraft[] | null {
  const builder = new FragmentBuilder();
  let previous: number[] | null = null;
  let found = false;
  for (const line of lines) {
    const number = TOC_LEADERS.test(line.text) ? undefined : HEADING.exec(line.text)?.[1];
    const parts = number?.split(".").map(Number);
    if (number && parts && (previous === null || compareNumbers(parts, previous) > 0)) {
      builder.heading(parts.length, line.text, number, line.page);
      previous = parts;
      found = true;
    } else builder.append(line.text, line.page);
  }
  return found ? builder.done() : null;
}

function splitPerPage(lines: Line[]): FragmentDraft[] {
  const builder = new FragmentBuilder();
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

  private flush() {
    if (this.lines.length === 0) return;
    this.fragments.push({
      ordinal: this.fragments.length,
      sectionPath: this.stack.map((entry) => entry.title),
      article: this.stack.at(-1)?.article ?? null,
      page: this.page,
      text: cleanText(this.lines.join("\n")),
    });
    this.lines = [];
  }
}
