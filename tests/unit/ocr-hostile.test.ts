import { zlibSync } from "fflate";
import { PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { calloutFor, calloutLines, MAX_IMAGE_PIXELS, renderZone, type Zone } from "@/lib/ocr/zone";

const ZONE: Zone = { box: [100, 100, 300, 300], origin: "rectangle" };

async function onePage(edit: (pdf: PDFDocument) => void | Promise<void>) {
  const pdf = await PDFDocument.create();
  pdf.addPage([595, 842]);
  await edit(pdf);
  return pdf.save({ useObjectStreams: false });
}

/** Replaces the content of the first page by a raw stream. */
function setContent(pdf: PDFDocument, content: Uint8Array) {
  const stream = pdf.context.flateStream(content);
  pdf.getPage(0).node.set(PDFName.of("Contents"), pdf.context.register(stream));
}

describe("zone rendering on hostile PDFs", () => {
  it("refuses a zone that a huge page unit turns into a huge canvas", async () => {
    const bytes = await onePage((pdf) => {
      pdf.getPage(0).node.set(PDFName.of("UserUnit"), PDFNumber.of(12));
    });
    const started = performance.now();
    await expect(renderZone(bytes, 1, ZONE)).rejects.toThrow(/stopped/);
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  it("kills a rendering past its time cap, without stalling the server's event loop", async () => {
    const segments = "0 0 m 595 842 l S\n".repeat(400_000);
    const bytes = await onePage((pdf) => setContent(pdf, new TextEncoder().encode(segments)));
    let ticks = 0;
    const timer = setInterval(() => ticks++, 20);
    const started = performance.now();
    await expect(renderZone(bytes, 1, ZONE, 400)).rejects.toThrow(/SIGKILL/);
    clearInterval(timer);
    expect(performance.now() - started).toBeLessThan(5_000);
    // The parent kept running while the child worked: the timer fired all along.
    expect(ticks).toBeGreaterThan(5);
  });

  it("refuses a zone on a page whose image is over the decoding cap, without allocating it", async () => {
    const side = Math.ceil(Math.sqrt(MAX_IMAGE_PIXELS)) + 1000;
    const bytes = await onePage((pdf) => {
      const pixels = zlibSync(new Uint8Array(side * side));
      const image = pdf.context.stream(pixels, {
        Type: "XObject",
        Subtype: "Image",
        Width: side,
        Height: side,
        ColorSpace: "DeviceGray",
        BitsPerComponent: 8,
        Filter: "FlateDecode",
      });
      const ref = pdf.context.register(image);
      pdf.getPage(0).node.setXObject(PDFName.of("Big"), ref);
      setContent(pdf, new TextEncoder().encode("q 100 0 0 100 400 600 cm /Big Do Q\n"));
    });
    // pdf.js drops it from its declared size, before decoding; the zone is refused rather than
    // returned without it, even though the image lies outside the zone.
    const started = performance.now();
    await expect(renderZone(bytes, 1, ZONE, 15_000)).rejects.toThrow(/not drawn/);
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 30_000);
});

describe("calloutLines", () => {
  it("gives no callout line for a file it cannot walk, instead of failing", async () => {
    expect((await calloutLines(new TextEncoder().encode("%PDF-1.7\n garbage"))).size).toBe(0);
  });

  it("finds the callout line of an annotation whose rectangle is written right to left", async () => {
    const bytes = await onePage((pdf) => {
      const annot = pdf.context.obj({
        Type: "Annot",
        Subtype: "FreeText",
        Rect: [600, 540, 500, 500],
        CL: [120, 130, 300, 400, 500, 520],
        Contents: PDFHexString.fromText("Voir ici."),
        DA: PDFString.of("0 0 0 rg /Helv 10 Tf"),
      });
      pdf.getPage(0).node.addAnnot(pdf.context.register(annot));
    });
    const lines = await calloutLines(bytes);
    expect(calloutFor(lines, 1, [500, 500, 600, 540])).toEqual([120, 130, 300, 400, 500, 520]);
  });
});

describe("calloutLines output", () => {
  it("prints nothing read from the file while parsing it", async () => {
    const bytes = await onePage((pdf) => {
      pdf.getPage(0).node.set(PDFName.of("Rotate"), PDFNumber.of(2 ** 63));
    });
    const printed: unknown[] = [];
    const original = { warn: console.warn, log: console.log };
    console.warn = (...a: unknown[]) => printed.push(a);
    console.log = (...a: unknown[]) => printed.push(a);
    try {
      await calloutLines(bytes);
    } finally {
      console.warn = original.warn;
      console.log = original.log;
    }
    expect(printed).toEqual([]);
  });
});
