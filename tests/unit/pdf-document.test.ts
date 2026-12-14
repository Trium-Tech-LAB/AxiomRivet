import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { type PdfDocument, withPdf } from "@/lib/pdf-document";

const root = join(import.meta.dirname, "../..");

async function fabricatedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < 3; p++)
    doc.addPage([595, 842]).drawText(`Fabricated page ${p + 1}`, { x: 40, y: 800, size: 12, font });
  return doc.save();
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|mjs)$/.test(entry.name) ? [path] : [];
  });
}

describe("withPdf", () => {
  it("destroys the document once read, so that pdf.js lets its memory go", async () => {
    let opened: PdfDocument | undefined;
    const pages = await withPdf(await fabricatedPdf(), async (pdf) => {
      opened = pdf;
      expect(pdf.loadingTask.destroyed).toBe(false);
      return pdf.numPages;
    });
    expect(pages).toBe(3);
    expect(opened?.loadingTask.destroyed).toBe(true);
  });

  it("destroys the document when the reading fails", async () => {
    let opened: PdfDocument | undefined;
    await expect(
      withPdf(await fabricatedPdf(), async (pdf) => {
        opened = pdf;
        throw new Error("reading failed");
      }),
    ).rejects.toThrow("reading failed");
    expect(opened?.loadingTask.destroyed).toBe(true);
  });

  it("leaves the caller's bytes readable", async () => {
    const bytes = await fabricatedPdf();
    const length = bytes.byteLength;
    await withPdf(bytes, async (pdf) => pdf.numPages);
    expect(bytes.byteLength).toBe(length);
  });

  it("is the only way the server opens a PDF in its own process", () => {
    // The render worker runs in a child process that exits after one zone; the viewer runs in the
    // browser.
    const allowed = new Set([
      "src/lib/pdf-document.ts",
      "src/lib/ocr/render-worker.mjs",
      "src/components/review/PdfPage.tsx",
    ]);
    const offenders = sourceFiles(join(root, "src"))
      .filter((file) => !allowed.has(relative(root, file)))
      .filter((file) => /getDocumentProxy|getDocument\(/.test(readFileSync(file, "utf8")))
      .map((file) => relative(root, file));
    expect(offenders).toEqual([]);
  });
});
