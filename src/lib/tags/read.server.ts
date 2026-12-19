// R21: the equipment tags of a PDF drawing, each occurrence with its page and position. A page is
// read by its text layer; a page without one (a scan, or labels drawn as strokes), or every page
// when a person asks for it, by the local OCR of v1: pdf.js renders the page tile by tile in a
// child process and the machine's Tesseract reads each tile. Nothing leaves the machine. No
// geometry and no symbol is read, only text. The text read is data, never an instruction.
import {
  CONFIDENCE_FLOOR,
  MAX_ZONE_PT,
  OCR_DPI,
  type OcrWord,
  ocr,
  renderZone,
  usableWords,
} from "../ocr/zone";
import { type PdfDocument, withPdf } from "../pdf-document";
import { cleanText } from "../text";
import { findTags, type TagPattern, tagRegex } from "./pattern";

/**
 * Recorded with each reading, so that a later reader can be told apart. r2 (2026-12-19): a tile
 * whose image pdf.js did not draw makes its page unreadable instead of a page without text.
 */
export const TAG_ENGINE = `pdf.js text layer tags-1; tesseract fra+eng psm11 ${OCR_DPI}dpi tiles r2`;
/** Pages read at most in one drawing; past it a page is listed as unreadable (`ocr_limit`). */
export const MAX_PAGES = 500;
/** Pages a reading lists at most (the database's bound): a longer file is refused. */
const MAX_LISTED_PAGES = 2000;
/** Pages read by the OCR at most in one reading, and the time they may take together. */
export const MAX_OCR_PAGES = 20;
export const OCR_BUDGET_MS = 240_000;
/** Overlap of two neighbouring OCR tiles, in points: wider than a tag, so one tile sees it whole. */
export const TILE_OVERLAP_PT = 120;
/** Tiles per page at most (an A0 sheet takes 35). */
export const MAX_TILES = 60;
/** A coordinate beyond this, in points, cannot be placed on a page (the database's bound). */
const MAX_COORDINATE = 1e6;

export type PageSource = "text_layer" | "ocr" | "unreadable";
export type UnreadableReason = "no_text" | "ocr_failed" | "ocr_limit" | "text_failed";
export type PageReading = { page: number; source: PageSource; reason: UnreadableReason | null };
export type Occurrence = {
  page: number;
  tag: string;
  found: string;
  /** [x1, y1, x2, y2] in PDF points. */
  rect: number[];
  source: "text_layer" | "ocr";
  confidence: number | null;
};
export type TagReading = { pages: PageReading[]; occurrences: Occurrence[] };

type TextItem = { str: string; transform: number[]; width: number };
type Page = Awaited<ReturnType<PdfDocument["getPage"]>>;
/** Reads one tile (a box in PDF points) of a page; the default renders it and runs Tesseract. */
export type TileReader = (bytes: Uint8Array, page: number, box: number[]) => Promise<OcrWord[]>;

export const localTileReader: TileReader = async (bytes, page, box) =>
  ocr(await renderZone(bytes, page, { box, origin: "rectangle" }));

const round = (n: number) => Math.round(n * 100) / 100;
const boundsOf = (points: number[][]) => {
  const xs = points.map((p) => p[0] ?? 0);
  const ys = points.map((p) => p[1] ?? 0);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(round);
};
const found = (text: string) => cleanText(text).replace(/\s+/g, " ").trim().slice(0, 60);

/**
 * The lines of a text layer, rotated text included: items are grouped by direction and by
 * baseline, ordered along it, and joined with a space where a gap separates them, so a tag split
 * over several runs ("VEX" then "-02") reads whole. A wide gap ends the segment: two labels on the
 * same baseline far apart are never joined. A tag split over two lines is not read.
 */
export function textSegments(items: TextItem[]) {
  type Run = { item: TextItem; size: number; ux: number; uy: number; s: number; t: number };
  const runs: Run[] = [];
  for (const item of items) {
    if (typeof item.str !== "string" || !item.str.trim()) continue;
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = item.transform;
    const size = Math.hypot(a, b) || Math.hypot(c, d);
    // A run that cannot be placed on the page (non-finite or absurd transform) is not read.
    if (
      !(size > 0 && size < MAX_COORDINATE) ||
      ![a, b, c, d, e, f].every(Number.isFinite) ||
      Math.abs(e) > MAX_COORDINATE ||
      Math.abs(f) > MAX_COORDINATE
    )
      continue;
    const [ux, uy] = Math.hypot(a, b) > 0 ? [a / Math.hypot(a, b), b / Math.hypot(a, b)] : [1, 0];
    runs.push({ item, size, ux, uy, s: e * ux + f * uy, t: -e * uy + f * ux });
  }
  const byDirection = new Map<number, Run[]>();
  for (const run of runs) {
    const angle = Math.round((Math.atan2(run.uy, run.ux) * 180) / Math.PI);
    const group = byDirection.get(angle);
    if (group) group.push(run);
    else byDirection.set(angle, [run]);
  }
  const segments: { text: string; chars: { s: number; w: number }[]; head: Run }[] = [];
  for (const group of byDirection.values()) {
    group.sort((x, y) => x.t - y.t);
    const lines: Run[][] = [];
    for (const run of group) {
      const line = lines.at(-1);
      const base = line?.[0];
      if (line && base && Math.abs(run.t - base.t) <= 0.3 * Math.max(base.size, run.size))
        line.push(run);
      else lines.push([run]);
    }
    for (const line of lines) {
      line.sort((x, y) => x.s - y.s);
      let segment: (typeof segments)[number] | null = null;
      let end = Number.NEGATIVE_INFINITY;
      let previous: Run | null = null;
      for (const run of line) {
        // The same text drawn twice over itself (fake bold) is read once.
        if (
          previous &&
          run.item.str === previous.item.str &&
          Math.abs(run.s - previous.s) < 0.5 * run.size
        )
          continue;
        previous = run;
        const gap = run.s - end;
        // A wide gap, or a run drawn back over the previous one, starts a new segment.
        if (!segment || gap > 2 * run.size || gap < -0.3 * run.size) {
          segment = { text: "", chars: [], head: run };
          segments.push(segment);
        } else if (
          gap > 0.15 * run.size &&
          !segment.text.endsWith(" ") &&
          !/^\s/.test(run.item.str)
        ) {
          segment.text += " ";
          segment.chars.push({ s: end, w: Math.max(gap, 0) });
        }
        const chars = [...run.item.str];
        const width = (run.item.width || run.size * 0.5 * chars.length) / chars.length;
        chars.forEach((ch, k) => {
          // Code units, as String.prototype.matchAll counts them.
          for (let u = 0; u < ch.length; u++)
            segment?.chars.push({ s: run.s + k * width, w: width });
          if (segment) segment.text += ch;
        });
        end = run.s + width * chars.length;
      }
    }
  }
  return segments.map((g) => ({
    text: g.text,
    /** The rectangle of characters [from, to) on the page, in PDF points. */
    rect(from: number, to: number) {
      const first = g.chars[from] ?? { s: 0, w: 0 };
      const last = g.chars[to - 1] ?? first;
      const { ux, uy, size, t } = g.head;
      const point = (s: number, dt: number) => [s * ux - (t + dt) * uy, s * uy + (t + dt) * ux];
      const s1 = first.s;
      const s2 = last.s + last.w;
      return boundsOf([
        point(s1, -0.25 * size),
        point(s2, -0.25 * size),
        point(s1, 0.85 * size),
        point(s2, 0.85 * size),
      ]);
    },
  }));
}

function tagsInText(page: number, items: TextItem[], pattern: TagPattern): Occurrence[] {
  const regex = tagRegex(pattern);
  return textSegments(items).flatMap((segment) =>
    findTags(segment.text, pattern, regex).map((m) => ({
      page,
      tag: m.tag,
      found: found(m.found),
      rect: segment.rect(m.index, m.index + m.length),
      source: "text_layer" as const,
      confidence: null,
    })),
  );
}

/** The tiles of a page, in PDF points, overlapping so that a tag cut by one is whole in another. */
export function tilesOf([x1 = 0, y1 = 0, x2 = 0, y2 = 0]: number[]) {
  const step = MAX_ZONE_PT - TILE_OVERLAP_PT;
  const starts = (from: number, to: number) => {
    const out = [from];
    while ((out.at(-1) ?? to) + MAX_ZONE_PT < to) out.push((out.at(-1) ?? to) + step);
    return out;
  };
  return starts(x1, x2).flatMap((x) =>
    starts(y1, y2).map((y) => [x, y, Math.min(x + MAX_ZONE_PT, x2), Math.min(y + MAX_ZONE_PT, y2)]),
  );
}

class OcrLimit extends Error {}

/**
 * One page by the OCR: every tile rendered and read, words mapped back to PDF points. Each tag
 * belongs to the one tile whose core (the tile less half the overlap on each inner side) holds its
 * centre: a tag cut at a tile's edge sits outside that tile's core, and whole in its neighbour's.
 * Null when no word of two letters or digits was read at all.
 */
async function tagsByOcr(
  bytes: Uint8Array,
  page: Page,
  pageNumber: number,
  pattern: TagPattern,
  readTile: TileReader,
  deadline: number,
): Promise<Occurrence[] | null> {
  const view = page.view;
  const tiles = tilesOf(view);
  if (tiles.length > MAX_TILES) throw new OcrLimit();
  const viewport = page.getViewport({ scale: OCR_DPI / 72 });
  const regex = tagRegex(pattern);
  const out: Occurrence[] = [];
  let words = 0;
  for (const box of tiles) {
    if (Date.now() > deadline) throw new OcrLimit();
    const [bx1 = 0, by1 = 0, bx2 = 0, by2 = 0] = box;
    const [ax, ay] = viewport.convertToViewportPoint(bx1, by2);
    const [cx, cy] = viewport.convertToViewportPoint(bx2, by1);
    const [left, top] = [Math.min(ax, cx), Math.min(ay, cy)];
    const toPdf = (px: number, py: number) => viewport.convertToPdfPoint(px + left, py + top);
    const half = TILE_OVERLAP_PT / 2;
    const [vx1 = 0, vy1 = 0, vx2 = 0, vy2 = 0] = view;
    const core = [
      bx1 > vx1 ? bx1 + half : -Infinity,
      by1 > vy1 ? by1 + half : -Infinity,
      bx2 < vx2 ? bx2 - half : Infinity,
      by2 < vy2 ? by2 - half : Infinity,
    ];
    const lines = new Map<string, { text: string; rect: number[]; confidence: number }[]>();
    for (const w of await readTile(bytes, pageNumber, box)) {
      if (!(w.confidence >= CONFIDENCE_FLOOR) || !w.box || !w.text.trim()) continue;
      if (usableWords([w]).length) words++;
      const [l = 0, t = 0, wd = 0, ht = 0] = w.box;
      const rect = boundsOf([toPdf(l, t), toPdf(l + wd, t + ht)]);
      const key = w.line ?? "";
      lines.set(key, [...(lines.get(key) ?? []), { text: w.text, rect, confidence: w.confidence }]);
    }
    for (const line of lines.values()) {
      // Each character of the joined line points at its word.
      const owner: number[] = [];
      const text = line
        .map((w, i) => {
          owner.push(...[...w.text].flatMap((ch) => Array(ch.length).fill(i)), i);
          return w.text;
        })
        .join(" ");
      for (const m of findTags(text, pattern, regex)) {
        const hit = line.slice(owner[m.index] ?? 0, (owner[m.index + m.length - 1] ?? 0) + 1);
        const rect = boundsOf(hit.flatMap((w) => [w.rect.slice(0, 2), w.rect.slice(2)]));
        const mx = ((rect[0] ?? 0) + (rect[2] ?? 0)) / 2;
        const my = ((rect[1] ?? 0) + (rect[3] ?? 0)) / 2;
        const [cx1 = 0, cy1 = 0, cx2 = 0, cy2 = 0] = core;
        if (mx >= cx1 && mx < cx2 && my >= cy1 && my < cy2)
          out.push({
            page: pageNumber,
            tag: m.tag,
            found: found(m.found),
            rect,
            source: "ocr",
            confidence: Math.round(Math.min(...hit.map((w) => w.confidence)) * 10) / 10,
          });
      }
    }
  }
  return words === 0 ? null : out;
}

/**
 * Reads every page of a drawing: `auto` reads the text layer and sends a page without one to the
 * OCR; `ocr` sends every page to the OCR. Every page is listed once (invariant 5): read by its
 * text layer, read by the OCR, or unreadable with its reason. Throws when pdf.js cannot open the
 * file at all.
 */
export async function readDrawingTags(
  bytes: Uint8Array,
  pattern: TagPattern,
  options: { mode: "auto" | "ocr"; readTile?: TileReader; budgetMs?: number } = { mode: "auto" },
): Promise<TagReading> {
  return withPdf(bytes, async (pdf) => {
    if (pdf.numPages > MAX_LISTED_PAGES) throw new Error("drawing has too many pages");
    const readTile = options.readTile ?? localTileReader;
    const deadline = Date.now() + (options.budgetMs ?? OCR_BUDGET_MS);
    const pages: PageReading[] = [];
    const occurrences: Occurrence[] = [];
    let ocrPages = 0;
    const pageCount = Math.min(pdf.numPages, MAX_PAGES);
    for (let n = 1; n <= pageCount; n++) {
      let page: Page;
      let items: TextItem[] = [];
      try {
        page = await pdf.getPage(n);
        if (options.mode === "auto") items = (await page.getTextContent()).items as TextItem[];
      } catch {
        // One broken page is listed, never the end of the reading.
        pages.push({ page: n, source: "unreadable", reason: "text_failed" });
        continue;
      }
      if (options.mode === "auto") {
        if (items.some((i) => typeof i.str === "string" && i.str.trim())) {
          pages.push({ page: n, source: "text_layer", reason: null });
          occurrences.push(...tagsInText(n, items, pattern));
          continue;
        }
      }
      if (ocrPages >= MAX_OCR_PAGES || Date.now() > deadline) {
        pages.push({ page: n, source: "unreadable", reason: "ocr_limit" });
        continue;
      }
      ocrPages++;
      try {
        const read = await tagsByOcr(bytes, page, n, pattern, readTile, deadline);
        if (read === null) pages.push({ page: n, source: "unreadable", reason: "no_text" });
        else {
          pages.push({ page: n, source: "ocr", reason: null });
          occurrences.push(...read);
        }
      } catch (error) {
        // A page pdf.js or Tesseract cannot read, or one past a time or size cap.
        pages.push({
          page: n,
          source: "unreadable",
          reason: error instanceof OcrLimit ? "ocr_limit" : "ocr_failed",
        });
      }
    }
    // Pages past the cap are listed too, never dropped.
    for (let n = pageCount + 1; n <= pdf.numPages; n++)
      pages.push({ page: n, source: "unreadable", reason: "ocr_limit" });
    return { pages, occurrences };
  });
}
