// R17: invented reference texts under invented references (FAB-STD-..., FAB-REG-...). They describe
// no real product, copy no real regulation or standard and paraphrase none: the "marble joint" and
// the "violet chamber" exist only here. The PDF is generated at run time; no binary is committed.
import { PDFDocument, StandardFonts } from "pdf-lib";

/** The sentence a requirement is typed from; also the 12-word run the guard test looks for. */
export const MARBLE_PASSAGE =
  "Each marble joint shall withstand a fabricated pressure of 1234 Pa during 17 minutes in the violet chamber.";

export const STANDARD_MD = `# FAB-STD-0001 Fabricated marble joints (invented test text)

## 1 Scope

This invented text exists only to test the import of reference texts. It describes no real product.

## 2 Requirements

### 2.1 Pressure of a marble joint

${MARBLE_PASSAGE}

### 2.2 Violet chamber

The violet chamber keeps its air at 23 degrees during the fabricated trial.

## A Annex of invented examples

An invented example of a marble joint between two fabricated sections.
`;

export const REGULATION_MD = `# FAB-REG-0001 Invented decree on violet chambers

## 1 Purpose

This invented decree exists only to test the import of a regulation.

## 2 Obligation

A violet chamber is inspected every 9 fabricated months by an invented inspector.
`;

export const md = (text: string) => new TextEncoder().encode(text);

/** A native-text PDF of an invented standard, split by its clause numbers. */
export async function standardPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  const lines = [
    "1 Scope of the fabricated rivet standard",
    "This invented text exists only to test the import of a PDF reference text.",
    "2 Requirements",
    "2.1 Spacing of fabricated rivets",
    "Fabricated rivets are spaced 42 mm apart on the invented orange panel.",
    "2.2 Colour of fabricated rivets",
    "Each fabricated rivet is painted orange for the invented trial.",
  ];
  lines.forEach((text, i) => {
    page.drawText(text, { x: 60, y: 780 - i * 20, size: 11, font });
  });
  return pdf.save();
}
