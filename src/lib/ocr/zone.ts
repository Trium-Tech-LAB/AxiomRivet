// The drawing around a remark: the zone a callout points at, rendered by pdf.js and read by a local
// Tesseract. Nothing leaves the machine: no network at render or OCR time. The text read is data
// about the drawing (invariant 7), never an instruction and never a citation source.

import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber } from "pdf-lib";
import { getDocumentProxy, getResolvedPDFJS } from "unpdf";

/** Side of the square read around a callout target, in PDF points (about 7 cm). */
export const TARGET_ZONE_PT = 200;
/** Margin added around an annotation without a callout line, in PDF points. */
export const RECT_MARGIN_PT = 100;
/** Largest zone side rendered, in points: bounds memory and time whatever the PDF says. */
export const MAX_ZONE_PT = 600;
/** Resolution of the rendering read by the OCR. */
export const OCR_DPI = 300;
/** Words below this Tesseract confidence (0-100) are ignored. */
export const CONFIDENCE_FLOOR = 60;
/** Longest time one OCR run may take before it is abandoned. */
export const OCR_TIMEOUT_MS = 30_000;

export type Zone = {
  /** [x1, y1, x2, y2] in PDF points. */
  box: number[];
  /** Where the zone comes from: the end of the callout line, or the annotation rectangle. */
  origin: "callout" | "rectangle";
};

export type OcrWord = { text: string; confidence: number };

/** The zone read for an annotation: around its callout target when it has one, else around it. */
export function zoneOf(rect: number[], callout: number[] | null): Zone {
  const clamp = ([x1 = 0, y1 = 0, x2 = 0, y2 = 0]: number[]) => {
    const [cx, cy] = [(x1 + x2) / 2, (y1 + y2) / 2];
    const half = MAX_ZONE_PT / 2;
    return [
      Math.max(Math.min(x1, x2), cx - half),
      Math.max(Math.min(y1, y2), cy - half),
      Math.min(Math.max(x1, x2), cx + half),
      Math.min(Math.max(y1, y2), cy + half),
    ];
  };
  if (callout && callout.length >= 4) {
    // The callout line starts at the point the remark designates (PDF 1.7, 12.5.6.6, /CL).
    const [x = 0, y = 0] = callout;
    const h = TARGET_ZONE_PT / 2;
    return { box: clamp([x - h, y - h, x + h, y + h]), origin: "callout" };
  }
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = rect;
  const m = RECT_MARGIN_PT;
  return {
    box: clamp([
      Math.min(x1, x2) - m,
      Math.min(y1, y2) - m,
      Math.max(x1, x2) + m,
      Math.max(y1, y2) + m,
    ]),
    origin: "rectangle",
  };
}

const round = (n: number) => Math.round(n * 100) / 100;
const rectKey = (page: number, rect: number[]) => `${page}:${rect.map(round).join(",")}`;

/**
 * The callout line of every FreeText annotation, by page and rectangle (pdf.js does not expose
 * /CL). Read with pdf-lib, without rendering anything.
 */
export async function calloutLines(bytes: Uint8Array): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return out;
  }
  pdf.getPages().forEach((page, index) => {
    const annots = page.node.Annots();
    if (!annots) return;
    for (let i = 0; i < annots.size(); i++) {
      const dict = annots.lookup(i);
      if (!(dict instanceof PDFDict)) continue;
      if (dict.get(PDFName.of("Subtype"))?.toString() !== "/FreeText") continue;
      const numbers = (key: string) => {
        const array = dict.lookup(PDFName.of(key));
        if (!(array instanceof PDFArray)) return null;
        const values = array
          .asArray()
          .map((v) => (v instanceof PDFNumber ? v.asNumber() : Number.NaN));
        return values.every(Number.isFinite) ? values : null;
      };
      const rect = numbers("Rect");
      const cl = numbers("CL");
      if (rect && cl && cl.length >= 4) out.set(rectKey(index + 1, rect), cl);
    }
  });
  return out;
}

export function calloutFor(lines: Map<string, number[]>, page: number, rect: number[]) {
  return lines.get(rectKey(page, rect)) ?? null;
}

type Canvas = {
  getContext(type: "2d"): unknown;
  toBuffer(mime: "image/png"): Uint8Array;
};
// shortcut: the native canvas is reached through unpdf, which already depends on it; declare
// @napi-rs/canvas directly when the lockfile can be refreshed with network access.
const canvasModule = () =>
  createRequire(import.meta.resolve("unpdf"))("@napi-rs/canvas") as {
    createCanvas(width: number, height: number): Canvas;
    Path2D: unknown;
    ImageData: unknown;
    DOMMatrix: unknown;
  };

export type OpenedPdf = Awaited<ReturnType<typeof getDocumentProxy>>;

export async function openPdf(bytes: Uint8Array): Promise<OpenedPdf> {
  const napi = canvasModule();
  // pdf.js draws with the browser's path and image classes; Node gets the native ones.
  Object.assign(globalThis, {
    Path2D: napi.Path2D,
    ImageData: napi.ImageData,
    DOMMatrix: napi.DOMMatrix,
    // Where unpdf's pdf.js build looks for the canvas it draws images and patterns on.
    [Symbol.for("unpdf.canvasModule")]: napi,
  });
  return getDocumentProxy(new Uint8Array(bytes));
}

/**
 * Renders the zone of one page as a PNG, without the annotations themselves (the remark's own
 * text must not be read back as drawing context). The canvas has the size of the zone only.
 */
export async function renderZone(
  pdf: OpenedPdf,
  pageNumber: number,
  zone: Zone,
): Promise<Uint8Array> {
  const pdfjs = await getResolvedPDFJS();
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: OCR_DPI / 72 });
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = zone.box;
  const [ax, ay] = viewport.convertToViewportPoint(x1, y2);
  const [bx, by] = viewport.convertToViewportPoint(x2, y1);
  const left = Math.min(ax, bx);
  const top = Math.min(ay, by);
  const width = Math.max(1, Math.ceil(Math.abs(bx - ax)));
  const height = Math.max(1, Math.ceil(Math.abs(by - ay)));
  const canvas = canvasModule().createCanvas(width, height);
  const context = canvas.getContext("2d") as { fillStyle: string; fillRect(...a: number[]): void };
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  await page.render({
    canvas: canvas as unknown as HTMLCanvasElement,
    canvasContext: context as unknown as CanvasRenderingContext2D,
    viewport,
    transform: [1, 0, 0, 1, -left, -top],
    annotationMode: pdfjs.AnnotationMode.DISABLE,
  }).promise;
  page.cleanup();
  return canvas.toBuffer("image/png");
}

/** Words read by the local Tesseract (French and English data), image passed on stdin. */
export function ocr(png: Uint8Array): Promise<OcrWord[]> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "tesseract",
      ["stdin", "stdout", "-l", "fra+eng", "--psm", "11", "tsv"],
      {
        timeout: OCR_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, OMP_THREAD_LIMIT: "1" },
      },
      (error, stdout) => {
        if (error) return reject(error);
        resolve(
          stdout
            .split("\n")
            .slice(1)
            .map((line) => line.split("\t"))
            .filter((cells) => cells.length >= 12 && cells[11]?.trim())
            .map((cells) => ({ text: (cells[11] ?? "").trim(), confidence: Number(cells[10]) })),
        );
      },
    );
    child.stdin?.end(png);
  });
}

/** Words that count: confident enough, with at least two letters or digits. */
export const usableWords = (words: OcrWord[]) =>
  words.filter(
    (w) => w.confidence >= CONFIDENCE_FLOOR && /[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(w.text),
  );
