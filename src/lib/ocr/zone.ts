// The drawing around a remark: the zone a callout points at, rendered by pdf.js and read by a local
// Tesseract. Nothing leaves the machine: no network at render or OCR time. The text read is data
// about the drawing (invariant 7), never an instruction and never a citation source.

import { existsSync, realpathSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber } from "pdf-lib";
import {
  isSystemPath,
  runSandboxed,
  SANDBOX,
  type Sandbox,
  SYSTEM_PATHS,
} from "../checks/sandbox.server";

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
/** Address space of one Tesseract run, in MiB: both languages' models and the largest zone. */
export const OCR_MEMORY_MB = 1024;
/** Heap of the rendering process, in MiB (V8's old space). */
export const RENDER_HEAP_MB = 512;
/**
 * Memory the rendering process may reserve, in MiB (RLIMIT_DATA): its heap, the canvas and the
 * images pdf.js decodes (MAX_IMAGE_PIXELS), with room to spare. The limit counts reservations,
 * not memory in use: Node 26 reserves about 570 MiB before any work, and a scanned sheet at the
 * largest image size reserves 2.8 GiB at its peak for about 0.8 GiB in use (measured, 2026-12-19).
 * What is in use stays bounded by MAX_IMAGE_PIXELS, MAX_ZONE_PIXELS and RENDER_SLOTS.
 */
export const RENDER_DATA_MB = 3072;
/** Zones rendered at once by one server process; the next ones wait for a free slot. */
export const RENDER_SLOTS = 2;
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

/**
 * The node_modules the worker resolves its packages from (unpdf, pdf.js, the canvas): the first
 * one above it that holds unpdf, as Node's own resolution finds it. pnpm links packages inside
 * it with relative links, so binding it whole makes them all resolvable.
 */
function workerModules(): string[] {
  for (let dir = dirname(WORKER); ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules");
    if (existsSync(join(candidate, "unpdf"))) return [candidate];
    if (dirname(dir) === dir) return [];
  }
}

/** The environment a child process gets: no key, no token, only what it needs to run. */
const childEnv = () => ({
  PATH: process.env.PATH ?? "",
  // The canvas module asks for the home directory as it loads, and the password file is not
  // visible in the sandbox: the private /tmp stands for it, whatever the server's own HOME.
  HOME: "/tmp",
  ...(process.env.TESSDATA_PREFIX ? { TESSDATA_PREFIX: process.env.TESSDATA_PREFIX } : {}),
  OMP_THREAD_LIMIT: "1",
});

let rendering = 0;
const waiting: (() => void)[] = [];

/** Runs one rendering once fewer than RENDER_SLOTS run in this process, and frees its slot after. */
export async function inRenderSlot<T>(render: () => Promise<T>): Promise<T> {
  if (rendering >= RENDER_SLOTS) await new Promise<void>((resolve) => waiting.push(resolve));
  else rendering++;
  try {
    return await render();
  } finally {
    // The slot passes to the next waiting rendering, or is given back.
    const next = waiting.shift();
    if (next) next();
    else rendering--;
  }
}

/**
 * Renders the zone of one page as a PNG, without the annotations themselves (the remark's own
 * text must not be read back as drawing context). pdf.js runs in a Node child process confined
 * by the sandbox of the checks, the PDF on stdin, killed past RENDER_TIMEOUT_MS, with a capped
 * heap, a bounded canvas and a bounded image size: a hostile PDF stalls or bloats that process,
 * never the server. On Linux (bubblewrap) the child has no network, sees nothing of the host but
 * the system's libraries, Node, the worker and its packages, writes only to a small private /tmp,
 * and its memory is bounded by RLIMIT_DATA rather than by an address-space limit, which V8's
 * reservations of unused address space make fail at random. On macOS (sandbox-exec) it has no
 * network and writes only to /dev, but its reads and its memory are not restricted beyond the
 * heap cap. Without a sandbox nothing is rendered. A page with an image pdf.js did not draw (one
 * it could not decode, or one over MAX_IMAGE_PIXELS) fails the zone: it would come back white,
 * read as a zone without text. At most RENDER_SLOTS zones render at once. Only the rendering is
 * confined: the server's own process still parses the PDF elsewhere (pdf.js for its text and
 * annotations, pdf-lib for the callout lines above).
 */
export async function renderZone(
  bytes: Uint8Array,
  pageNumber: number,
  zone: Zone,
  timeoutMs = RENDER_TIMEOUT_MS,
  sandbox: Sandbox | null = SANDBOX,
): Promise<Uint8Array> {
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
  const run = await inRenderSlot(() =>
    runSandboxed(
      process.execPath,
      [`--max-old-space-size=${RENDER_HEAP_MB}`, WORKER],
      {
        input: Buffer.concat([size, header, Buffer.from(bytes)]),
        timeoutMs,
        // The PNG of the largest zone, in base64.
        maxOutputBytes: MAX_RENDER_OUTPUT_BYTES,
        env: childEnv(),
        readable: [process.execPath, WORKER, ...workerModules()],
        writable: [],
        processes: RENDER_PROCESSES,
        dataMb: RENDER_DATA_MB,
      },
      sandbox,
    ),
  );
  if (run.timedOut) throw new Error("zone rendering stopped (SIGKILL)");
  if (run.code === 4) throw new Error("zone rendering stopped: an image of the page was not drawn");
  if (run.code !== 0 || run.truncated)
    throw new Error(`zone rendering stopped (${run.truncated ? "output cap" : run.code})`);
  return new Uint8Array(Buffer.from(run.stdout, "base64"));
}
/** Base64 of an uncompressed PNG of the largest canvas, with room to spare. */
const MAX_RENDER_OUTPUT_BYTES =
  Math.ceil((MAX_ZONE_PIXELS * MAX_ZONE_PIXELS * 4 * 4) / 3) + 1024 * 1024;
/** Node's main thread, its libuv pool and V8's workers. */
const RENDER_PROCESSES = 32;
/** Tesseract runs one OpenMP thread (OMP_THREAD_LIMIT). */
const OCR_PROCESSES = 8;

/**
 * Tesseract's confinement: the sandbox of the checks, no network, the image on stdin, a time
 * limit. On Linux (bubblewrap) also its data and the system's libraries readable and nothing else
 * of the host, writes only to a small private /tmp, and an address-space limit; on macOS
 * (sandbox-exec) no write but to /dev, and reads and memory are not restricted.
 */
export const ocrLimits = () => ({
  timeoutMs: OCR_TIMEOUT_MS,
  maxOutputBytes: 8 * 1024 * 1024,
  // No key or token of the server in Tesseract's environment.
  env: childEnv(),
  // The data under /usr comes with the system paths; another one is named by TESSDATA_PREFIX.
  readable: process.env.TESSDATA_PREFIX ? [process.env.TESSDATA_PREFIX] : [],
  writable: [],
  memoryMb: OCR_MEMORY_MB,
  processes: OCR_PROCESSES,
});

/** Tesseract, as found on the server's PATH. */
function tesseract(): string {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const candidate = dir && join(dir, "tesseract");
    if (candidate && existsSync(candidate)) return candidate;
  }
  throw new Error("Tesseract is not installed");
}

const languagesChecked = new WeakSet<Sandbox>();
/**
 * The OCR reads French and English: without either data file it does not run at all. Bubblewrap
 * shows Tesseract only from the system paths: one installed elsewhere is named as such, rather
 * than reported as lacking its data.
 */
async function requireLanguages(sandbox: Sandbox | null) {
  if (sandbox && languagesChecked.has(sandbox)) return;
  const binary = tesseract();
  if (sandbox?.kind === "bwrap" && !isSystemPath(realpathSync(binary)))
    throw new Error(
      `Tesseract is installed outside the system paths the sandbox shows (${SYSTEM_PATHS.join(", ")}): install the system's package`,
    );
  const run = await runSandboxed(binary, ["--list-langs"], ocrLimits(), sandbox);
  const listed = `${run.stdout}\n${run.stderr}`.split("\n").map((l) => l.trim());
  if (run.code !== 0 || !listed.includes("fra") || !listed.includes("eng"))
    throw new Error("Tesseract lacks the French or English data");
  if (sandbox) languagesChecked.add(sandbox);
}

/**
 * Words read by the local Tesseract (French and English data), image passed on stdin, confined as
 * ocrLimits says. Without a sandbox Tesseract is not run.
 */
export async function ocr(png: Uint8Array, sandbox: Sandbox | null = SANDBOX): Promise<OcrWord[]> {
  await requireLanguages(sandbox);
  const run = await runSandboxed(
    tesseract(),
    ["stdin", "stdout", "-l", "fra+eng", "--psm", "11", "tsv"],
    { ...ocrLimits(), input: png },
    sandbox,
  );
  if (run.timedOut) throw new Error("OCR stopped past its time limit");
  if (run.code !== 0 || run.truncated) throw new Error(`OCR failed (${run.code})`);
  return run.stdout
    .split("\n")
    .slice(1)
    .map((line) => line.split("\t"))
    .filter((cells) => cells.length >= 12 && cells[11]?.trim())
    .map((cells) => ({
      text: (cells[11] ?? "").trim(),
      confidence: Number(cells[10]),
      box: [cells[6], cells[7], cells[8], cells[9]].map(Number) as OcrWord["box"],
      line: cells.slice(2, 5).join("."),
    }));
}

/** Words that count: confident enough, with at least two letters or digits. */
export const usableWords = (words: OcrWord[]) =>
  words.filter(
    (w) => w.confidence >= CONFIDENCE_FLOOR && /[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(w.text),
  );
