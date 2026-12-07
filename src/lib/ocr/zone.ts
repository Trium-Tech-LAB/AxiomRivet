// The drawing around a remark: the zone a callout points at, rendered by pdf.js and read by a local
// Tesseract. Nothing leaves the machine: no network at render or OCR time. The text read is data
// about the drawing (invariant 7), never an instruction and never a citation source.

import { execFile, execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber } from "pdf-lib";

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
/** Longest time one zone may take to render; past it the rendering process is killed. */
export const RENDER_TIMEOUT_MS = 20_000;
/** Largest canvas side, in pixels: the largest zone at the OCR resolution. */
export const MAX_ZONE_PIXELS = Math.ceil((MAX_ZONE_PT * OCR_DPI) / 72);
/** Largest image pdf.js decodes, in pixels; a bigger one is skipped, not decoded. */
export const MAX_IMAGE_PIXELS = 50_000_000;

export type Zone = {
  /** [x1, y1, x2, y2] in PDF points. */
  box: number[];
  /** Where the zone comes from: the end of the callout line, or the annotation rectangle. */
  origin: "callout" | "rectangle";
};

export type OcrWord = {
  text: string;
  confidence: number;
  /** Left, top, width and height in pixels of the image read, and Tesseract's block.paragraph.line. */
  box?: [number, number, number, number];
  line?: string;
};

/**
 * The zone read for an annotation: around its callout target when it has one, else around it.
 * Null when the PDF gives coordinates that are not finite numbers.
 */
export function zoneOf(rect: number[], callout: number[] | null): Zone | null {
  if (![...rect.slice(0, 4), ...(callout ?? []).slice(0, 2)].every(Number.isFinite)) return null;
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
/** A rectangle written either way round gives the same key (pdf.js normalises it, pdf-lib not). */
const rectKey = (page: number, [x1 = 0, y1 = 0, x2 = 0, y2 = 0]: number[]) =>
  `${page}:${[Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)].map(round).join(",")}`;

/**
 * The callout line of every FreeText annotation, by page and rectangle (pdf.js does not expose
 * /CL). Read with pdf-lib, without rendering anything.
 */
export async function calloutLines(bytes: Uint8Array): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  // A PDF pdf-lib cannot walk (encrypted object streams, broken tree) gives no callout line: the
  // remarks fall back to their rectangle.
  try {
    // pdf-lib warns on the console with values read from the file: none of them may leave the
    // tool (no document content in logs or in the measure output).
    const warn = console.warn;
    const log = console.log;
    let pdf: PDFDocument;
    try {
      console.warn = () => {};
      console.log = () => {};
      pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    } finally {
      console.warn = warn;
      console.log = log;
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
        if (rect && rect.length === 4 && cl && cl.length >= 4)
          out.set(rectKey(index + 1, rect), cl);
      }
    });
  } catch {
    return new Map();
  }
  return out;
}

export function calloutFor(lines: Map<string, number[]>, page: number, rect: number[]) {
  return lines.get(rectKey(page, rect)) ?? null;
}

const WORKER = fileURLToPath(new URL("./render-worker.mjs", import.meta.url));

/** The environment a child process gets: no key, no token, only what it needs to run. */
const childEnv = () => ({
  PATH: process.env.PATH ?? "",
  // The canvas module asks for the home directory as it loads: a server account without an entry
  // in the password file (a container's) has none but HOME.
  ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
  ...(process.env.TESSDATA_PREFIX ? { TESSDATA_PREFIX: process.env.TESSDATA_PREFIX } : {}),
  OMP_THREAD_LIMIT: "1",
});

/**
 * Renders the zone of one page as a PNG, without the annotations themselves (the remark's own
 * text must not be read back as drawing context). Runs pdf.js in a child process killed past
 * RENDER_TIMEOUT_MS, with a bounded canvas and a bounded image size: a hostile PDF stalls or
 * bloats that process, never the server.
 */
export function renderZone(
  bytes: Uint8Array,
  pageNumber: number,
  zone: Zone,
  timeoutMs = RENDER_TIMEOUT_MS,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--max-old-space-size=512", WORKER], {
      env: childEnv(),
      stdio: ["pipe", "pipe", "ignore"],
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    const out: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve(new Uint8Array(Buffer.concat(out)));
      else reject(new Error(`zone rendering stopped (${signal ?? code})`));
    });
    const header = Buffer.from(
      JSON.stringify({
        page: pageNumber,
        box: zone.box,
        dpi: OCR_DPI,
        maxSide: MAX_ZONE_PIXELS,
        maxImagePixels: MAX_IMAGE_PIXELS,
      }),
    );
    const size = Buffer.alloc(4);
    size.writeUInt32BE(header.length);
    child.stdin.on("error", () => child.kill("SIGKILL"));
    child.stdin.end(Buffer.concat([size, header, Buffer.from(bytes)]));
  });
}

let languagesChecked = false;
/** The OCR reads French and English: without either data file it does not run at all. */
function requireLanguages() {
  if (languagesChecked) return;
  const listed = execFileSync("tesseract", ["--list-langs"], { env: childEnv(), encoding: "utf8" })
    .split("\n")
    .map((l) => l.trim());
  if (!listed.includes("fra") || !listed.includes("eng"))
    throw new Error("Tesseract lacks the French or English data");
  languagesChecked = true;
}

/** Words read by the local Tesseract (French and English data), image passed on stdin. */
export function ocr(png: Uint8Array): Promise<OcrWord[]> {
  requireLanguages();
  return new Promise((resolve, reject) => {
    const child = execFile(
      "tesseract",
      ["stdin", "stdout", "-l", "fra+eng", "--psm", "11", "tsv"],
      {
        timeout: OCR_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
        // No key or token of the server in Tesseract's environment.
        env: childEnv(),
      },
      (error, stdout) => {
        if (error) return reject(error);
        resolve(
          stdout
            .split("\n")
            .slice(1)
            .map((line) => line.split("\t"))
            .filter((cells) => cells.length >= 12 && cells[11]?.trim())
            .map((cells) => ({
              text: (cells[11] ?? "").trim(),
              confidence: Number(cells[10]),
              box: [cells[6], cells[7], cells[8], cells[9]].map(Number) as OcrWord["box"],
              line: cells.slice(2, 5).join("."),
            })),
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
