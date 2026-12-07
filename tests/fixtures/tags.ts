// Equipment tags on a drawing (R21): a fabricated HVAC drawing of three pages. Page 1 has a text
// layer with planted tags (one split over two runs, one rotated, one written with a space) and
// decoys that are longer codes; page 2 is a scan (one raster image, no text layer) that only the
// local OCR reads; page 3 is blank. Ground truth in TAGS_FIXTURE. All content is fabricated.
import { crc32 } from "node:zlib";
import { zlibSync } from "fflate";
import { degrees, PDFHexString, PDFName, type PDFDocument, PDFString, StandardFonts } from "pdf-lib";
import { GLYPHS } from "./drawing.ts";

const A3_LANDSCAPE: [number, number] = [1190.55, 841.89];

export const TAGS_FIXTURE = {
  file: "plan-reperes-cvc.pdf",
  pattern: { prefixes: ["CTA", "VEX", "DSF"], separators: ["-", " "], digitsMin: 2, digitsMax: 2, suffixLetters: 0 },
  /** Page 1, text layer: each tag with its lower-left corner. */
  text: [
    { tag: "CTA-01", at: [150, 650] },
    { tag: "CTA-05", written: "CTA 05", at: [150, 450] },
    { tag: "VEX-09", at: [420, 450] },
    { tag: "DSF-01", at: [650, 450] },
  ],
  /** Page 1: written as two runs, "VEX" then "-02", side by side. */
  split: { tag: "VEX-02", runs: ["VEX", "-02"], at: [420, 650] },
  /** Page 1: written upwards (rotated 90 degrees). */
  rotated: { tag: "CTA-03", at: [900, 300] },
  /** Page 1: longer codes, none of which is a tag of the pattern. */
  decoys: "Hors motif : XCTA-01, CTA-012, PLN-CTA-01, CTA-01-B, VEX-1",
  /** Page 1: a reviewer's note; annotations are not the drawing's text, so never read. */
  annotation: "Vérifier le repère CTA-08 sur ce plan.",
  /** Page 2: a scan; the tag and a label drawn into the image, lower-left corner in points. */
  scanned: { tag: "VEX-04", at: [500, 420], label: "GAINE 600X400", labelAt: [500, 330] },
  pages: { text: 1, scanned: 2, blank: 3 },
  /** Contract pieces and a note that list equipment (fragment texts and note quantities). */
  dpgfCvc:
    "1.1 CTA-01 Centrale de traitement d'air 4000 m3/h\n1.2 VEX-02 Ventilateur d'extraction sanitaires\n1.3 CTA-03 Centrale double flux bureaux\n1.4 VEX-04 Ventilateur du local technique\n1.5 VEX-05 Ventilateur du parking",
  dpgfDes: "2.1 DSF-01 Ventilateur de désenfumage du hall",
  schedule: "Semaine 12 : livraison de la CTA-03 et levage en toiture",
  noteQuantities: ["Débit de soufflage CTA-05", "Débit d'air neuf CTA-07"],
  /** A note item left proposed: it lists nothing. */
  undecidedQuantity: "Débit d'extraction VEX-09",
  expected: {
    matched: ["CTA-01", "CTA-03", "CTA-05", "VEX-02", "VEX-04"],
    misplaced: [{ tag: "DSF-01", page: 1 }],
    extra: [{ tag: "VEX-09", page: 1 }],
    missing: ["CTA-07", "VEX-05"],
    pages: { text_layer: 1, ocr: 1, unreadable: 1 },
  },
} as const;

/**
 * R22b: a one-page airflow schematic whose tags are in its text layer, each with its lower-left
 * corner. CTA-01 is also listed in the DES work package; DSF-01 is on no line of the list.
 */
export const SCHEMATIC_FIXTURE = {
  file: "schema-reperes-cvc.pdf",
  title: "Schéma de principe ventilation - Résidence des Tilleuls - indice A (fixture)",
  tags: [
    { tag: "CTA-01", at: [200, 600], label: "Centrale de traitement d'air" },
    { tag: "VEX-02", at: [650, 600], label: "Ventilateur d'extraction" },
    { tag: "DSF-01", at: [650, 300], label: "Ventilateur de désenfumage" },
  ],
} as const;

/**
 * R22b: a scanned drawing. Page 1 is a scan (one raster image, no text layer) with tags drawn into
 * it; page 2 is its transmittal slip, with text, as a drawing must have some text to be imported.
 */
export const SCANNED_FIXTURE = {
  file: "plan-scan-cvc.pdf",
  title: "Plan CVC niveau 2 scanné - Résidence des Tilleuls (fixture)",
  slip: "Bordereau d'envoi - Plan CVC niveau 2 scanné - indice A (fixture)",
  scanned: [
    { text: "CTA-01", at: [250, 600] },
    { text: "VEX-02", at: [700, 600] },
  ],
} as const;

/** A grayscale PNG of `width` x `height` pixels, white, with `text` stroked in black. */
function scanPng(width: number, height: number, labels: { text: string; at: number[]; cap: number }[]) {
  const pixels = new Uint8Array(width * height).fill(255);
  const radius = 2;
  const dot = (cx: number, cy: number) => {
    for (let y = Math.floor(cy - radius); y <= cy + radius; y++)
      for (let x = Math.floor(cx - radius); x <= cx + radius; x++)
        if (x >= 0 && y >= 0 && x < width && y < height && (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2)
          pixels[y * width + x] = 0;
  };
  for (const { text, at, cap } of labels) {
    const unit = cap / 6;
    [...text].forEach((ch, i) => {
      for (const line of GLYPHS[ch] ?? [])
        line.slice(1).forEach(([x2 = 0, y2 = 0], j) => {
          const [x1 = 0, y1 = 0] = line[j] ?? [];
          // Glyphs have y up; image rows go down.
          const ax = (at[0] ?? 0) + i * 6 * unit + x1 * unit;
          const ay = (at[1] ?? 0) - y1 * unit;
          const bx = (at[0] ?? 0) + i * 6 * unit + x2 * unit;
          const by = (at[1] ?? 0) - y2 * unit;
          const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2) + 1;
          for (let s = 0; s <= steps; s++) dot(ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps);
        });
    });
  }
  const raw = new Uint8Array(height * (width + 1));
  for (let y = 0; y < height; y++) raw.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, height);
  ihdr.set([8, 0, 0, 0, 0], 8); // 8 bits, grayscale
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlibSync(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    png.set(p, offset);
    offset += p.length;
  }
  return png;
}

export async function genTags(
  write: (name: string, data: Uint8Array) => void,
  deps: { newPdf: (title: string) => Promise<PDFDocument> },
): Promise<void> {
  const f = TAGS_FIXTURE;
  const pdf = await deps.newPdf("Plan CVC niveau 1 avec repères - Résidence des Tilleuls (fixture)");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const size = 12;

  const page = pdf.addPage(A3_LANDSCAPE);
  page.drawText("Plan CVC niveau 1 - Résidence des Tilleuls - indice A (fixture)", {
    x: 56,
    y: A3_LANDSCAPE[1] - 60,
    size: 18,
    font,
  });
  for (const t of f.text)
    page.drawText("written" in t ? t.written : t.tag, { x: t.at[0], y: t.at[1], size, font });
  const [first, second] = f.split.runs;
  page.drawText(first, { x: f.split.at[0], y: f.split.at[1], size, font });
  page.drawText(second, {
    x: f.split.at[0] + font.widthOfTextAtSize(first, size),
    y: f.split.at[1],
    size,
    font,
  });
  page.drawText(f.rotated.tag, { x: f.rotated.at[0], y: f.rotated.at[1], size, font, rotate: degrees(90) });
  page.drawText(f.decoys, { x: 150, y: 250, size, font });
  const note = pdf.context.obj({
    Type: "Annot",
    Subtype: "FreeText",
    Rect: [700, 600, 1000, 640],
    T: PDFHexString.fromText("Bureau de contrôle (fictif)"),
    M: PDFString.of("D:20260115100000Z"),
    F: 4,
  });
  note.set(PDFName.of("Contents"), PDFHexString.fromText(f.annotation));
  note.set(PDFName.of("DA"), PDFString.of("0 0 0 rg /Helv 10 Tf"));
  page.node.addAnnot(pdf.context.register(note));

  // The scan: the whole page as one image at 100 dpi, no text operator.
  const dpi = 100;
  const k = dpi / 72;
  const [w, h] = [Math.round(A3_LANDSCAPE[0] * k), Math.round(A3_LANDSCAPE[1] * k)];
  const cap = 18 * k;
  const toPx = ([x = 0, y = 0]: readonly number[]) => [x * k, h - y * k];
  const scan = await pdf.embedPng(
    scanPng(w, h, [
      { text: f.scanned.tag, at: toPx(f.scanned.at), cap },
      { text: f.scanned.label, at: toPx(f.scanned.labelAt), cap },
    ]),
  );
  pdf.addPage(A3_LANDSCAPE).drawImage(scan, { x: 0, y: 0, width: A3_LANDSCAPE[0], height: A3_LANDSCAPE[1] });

  pdf.addPage(A3_LANDSCAPE);
  write(f.file, await pdf.save({ useObjectStreams: false }));

  // R22b: the schematic, text layer only.
  const schematic = await deps.newPdf(SCHEMATIC_FIXTURE.title);
  const sFont = await schematic.embedFont(StandardFonts.Helvetica);
  const sheet = schematic.addPage(A3_LANDSCAPE);
  sheet.drawText(SCHEMATIC_FIXTURE.title, { x: 56, y: A3_LANDSCAPE[1] - 60, size: 18, font: sFont });
  for (const { tag, at, label } of SCHEMATIC_FIXTURE.tags) {
    sheet.drawRectangle({ x: at[0] - 10, y: at[1] - 40, width: 180, height: 80, borderWidth: 1 });
    sheet.drawText(tag, { x: at[0], y: at[1], size: 14, font: sFont });
    sheet.drawText(label, { x: at[0], y: at[1] - 20, size: 9, font: sFont });
  }
  sheet.drawLine({ start: { x: 370, y: 600 }, end: { x: 640, y: 600 }, thickness: 2 });
  write(SCHEMATIC_FIXTURE.file, await schematic.save({ useObjectStreams: false }));

  // R22b: the scanned drawing and its transmittal slip.
  const scanned = await deps.newPdf(SCANNED_FIXTURE.title);
  const slipFont = await scanned.embedFont(StandardFonts.Helvetica);
  const scannedPng = await scanned.embedPng(
    scanPng(
      w,
      h,
      SCANNED_FIXTURE.scanned.map((s) => ({ text: s.text, at: toPx(s.at), cap })),
    ),
  );
  scanned
    .addPage(A3_LANDSCAPE)
    .drawImage(scannedPng, { x: 0, y: 0, width: A3_LANDSCAPE[0], height: A3_LANDSCAPE[1] });
  scanned
    .addPage([595.28, 841.89])
    .drawText(SCANNED_FIXTURE.slip, { x: 56, y: 760, size: 11, font: slipFont });
  write(SCANNED_FIXTURE.file, await scanned.save({ useObjectStreams: false }));
}
