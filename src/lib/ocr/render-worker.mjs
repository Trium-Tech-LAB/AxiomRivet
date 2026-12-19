// Renders one zone of one PDF page as a PNG, in a child process of its own so that a hostile PDF
// can stall or bloat only this process, which its parent kills past a time cap (zone.ts).
// stdin: 4-byte big-endian length of a JSON header {page, box, dpi, maxSide, maxImagePixels},
// then the PDF bytes. stdout: the PNG, in base64. Exit codes: 0 rendered, 3 zone too large, 4 an
// image of the page was not drawn, 1 failure. It runs in the sandbox of the checks
// (zone.ts): no network, no file of the host.
import { createRequire } from "node:module";
import { getDocumentProxy, getResolvedPDFJS } from "unpdf";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = Buffer.concat(chunks);
const length = input.readUInt32BE(0);
const {
  page: pageNumber,
  box,
  dpi,
  maxSide,
  maxImagePixels,
} = JSON.parse(input.subarray(4, 4 + length).toString("utf8"));
const bytes = new Uint8Array(input.subarray(4 + length));

const napi = createRequire(import.meta.resolve("unpdf"))("@napi-rs/canvas");
Object.assign(globalThis, {
  Path2D: napi.Path2D,
  ImageData: napi.ImageData,
  DOMMatrix: napi.DOMMatrix,
  // Where unpdf's pdf.js build looks for the canvas it draws images and patterns on.
  [Symbol.for("unpdf.canvasModule")]: napi,
});

// pdf.js warns about an image it could not decode (a broken stream, or memory past the
// sandbox's limit) or would not decode (over maxImagePixels), and draws the page without it: the
// zone would come back white and be read as a zone without text. Any such image fails the zone,
// even one drawn outside it.
const NOT_DRAWN = [
  "Warning: Unable to decode image",
  "Warning: Image exceeded maximum allowed size",
];
let undrawn = false;
const warn = console.warn;
console.warn = (...args) => {
  if (typeof args[0] === "string" && NOT_DRAWN.some((start) => args[0].startsWith(start)))
    undrawn = true;
  warn(...args);
};

const pdfjs = await getResolvedPDFJS();
const pdf = await getDocumentProxy(bytes, { maxImageSize: maxImagePixels, isEvalSupported: false });
const page = await pdf.getPage(pageNumber);
const viewport = page.getViewport({ scale: dpi / 72 });
const [x1, y1, x2, y2] = box;
const [ax, ay] = viewport.convertToViewportPoint(x1, y2);
const [bx, by] = viewport.convertToViewportPoint(x2, y1);
const width = Math.ceil(Math.abs(bx - ax));
const height = Math.ceil(Math.abs(by - ay));
// The page unit (/UserUnit) can enlarge a zone of a few points into a huge canvas: refuse it.
if (!(width >= 1 && height >= 1 && width <= maxSide && height <= maxSide)) process.exit(3);
const canvas = napi.createCanvas(width, height);
const context = canvas.getContext("2d");
context.fillStyle = "#ffffff";
context.fillRect(0, 0, width, height);
await page.render({
  canvas,
  canvasContext: context,
  viewport,
  transform: [1, 0, 0, 1, -Math.min(ax, bx), -Math.min(ay, by)],
  annotationMode: pdfjs.AnnotationMode.DISABLE,
}).promise;
if (undrawn) process.exit(4);
process.stdout.write(canvas.toBuffer("image/png").toString("base64"), () => process.exit(0));
