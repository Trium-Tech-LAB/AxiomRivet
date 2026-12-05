// Sources of every phase (R15, step 44): an execution drawing read around its annotations, a
// method statement (.docx) and site meeting minutes (PDF and .docx). The calculation note
// (calc-notes.ts), the datasheet (english.ts), the review returns (visa.xlsx, annotated.pdf) and the
// scan (scan.pdf) are reused. Fabricated and fictional. Written by generate.ts.
import { Document, Packer, Paragraph } from "docx";
import { PDFHexString, PDFName, type PDFDocument, PDFString, StandardFonts } from "pdf-lib";

/** One word every new source holds, so one query reaches each of them under its phase. */
export const PHASE_TERM = "calorifugeage";

/**
 * An execution drawing: a title block, labels as real text, and three annotations. Two notes carry
 * text (read with the labels around them); a square without text is counted and not read. The
 * labels far from every annotation are never read.
 */
export const EXECUTION_DRAWING = {
  file: "plan-execution-cvc.pdf",
  title: "Plan d'exécution CVC niveau 1 - indice B (fixture)",
  labels: [
    { text: "Plan d'exécution CVC - niveau 1 - indice B", at: [56, 780] },
    { text: "Gaine soufflage 500x300 en acier galvanisé", at: [80, 520] },
    { text: "Réseau eau glacée DN50 sous calorifugeage 19 mm", at: [80, 300] },
    { text: "Local stockage hors lot", at: [420, 100] },
  ],
  annotations: [
    { subtype: "FreeText", rect: [330, 510, 540, 540], contents: "Débit de soufflage 1200 m3/h." },
    {
      subtype: "FreeText",
      rect: [380, 290, 560, 320],
      contents: `Vérifier le ${PHASE_TERM} au droit des colliers.`,
    },
    { subtype: "Square", rect: [60, 60, 120, 90], contents: null },
  ],
  /** Never read: no annotation stands beside it. */
  unread: "Local stockage hors lot",
} as const;

export const METHOD_STATEMENT_DOCX = {
  file: "mode-operatoire-cvc.docx",
  paragraphs: [
    "1 Objet",
    "Le présent mode opératoire décrit la pose des réseaux d'eau glacée du lot CVC.",
    "2 Mise en oeuvre",
    `Le ${PHASE_TERM} est posé après les essais d'étanchéité, joints décalés et collés.`,
  ],
} as const;

export const MINUTES_PDF = {
  file: "cr-chantier-12.pdf",
  number: "12",
  meetingOn: "2026-11-03",
  lines: [
    "Compte rendu de réunion de chantier n° 12 (fictif)",
    "Réunion du 3 novembre 2026, Résidence des Tilleuls",
    "1 Avancement",
    "Le lot CVC a terminé les réseaux de soufflage du niveau 1.",
    "2 Points ouverts",
    `Le ${PHASE_TERM} du réseau eau glacée reste à reprendre au niveau 1.`,
  ],
} as const;

export const MINUTES_DOCX = {
  file: "cr-chantier-13.docx",
  number: "13",
  paragraphs: [
    "Compte rendu de réunion de chantier n° 13 (fictif)",
    "1 Points ouverts",
    `Le ${PHASE_TERM} du niveau 1 est repris ; levée de la réserve à la prochaine réunion.`,
  ],
} as const;

type Deps = {
  newPdf: (title: string) => Promise<PDFDocument>;
  normalizeZip: (data: Uint8Array) => Uint8Array;
};

const docx = (title: string, paragraphs: readonly string[]) =>
  Packer.toBuffer(
    new Document({
      creator: "AxiomRivet fixtures",
      lastModifiedBy: "AxiomRivet fixtures",
      title,
      sections: [{ children: paragraphs.map((p) => new Paragraph(p)) }],
    }),
  );

export async function genPhases(
  write: (name: string, data: Uint8Array) => void,
  { newPdf, normalizeZip }: Deps,
): Promise<void> {
  const drawing = await newPdf(EXECUTION_DRAWING.title);
  const font = await drawing.embedFont(StandardFonts.Helvetica);
  const page = drawing.addPage([595.28, 841.89]);
  for (const label of EXECUTION_DRAWING.labels)
    page.drawText(label.text, { x: label.at[0], y: label.at[1], size: 10, font });
  const ctx = drawing.context;
  for (const a of EXECUTION_DRAWING.annotations) {
    const dict = ctx.obj({
      Type: "Annot",
      Subtype: a.subtype,
      Rect: [...a.rect],
      T: PDFHexString.fromText("Bureau d'études (fictif)"),
      M: PDFString.of("D:20260115100000Z"),
      F: 4,
      C: [1, 0, 0],
    });
    if (a.contents) dict.set(PDFName.of("Contents"), PDFHexString.fromText(a.contents));
    if (a.subtype === "FreeText") dict.set(PDFName.of("DA"), PDFString.of("0 0 0 rg /Helv 10 Tf"));
    page.node.addAnnot(ctx.register(dict));
  }
  write(EXECUTION_DRAWING.file, await drawing.save({ useObjectStreams: false }));

  const minutes = await newPdf("Compte rendu de chantier n° 12 (fixture)");
  const minutesFont = await minutes.embedFont(StandardFonts.Helvetica);
  const minutesPage = minutes.addPage([595.28, 841.89]);
  MINUTES_PDF.lines.forEach((line, i) => {
    minutesPage.drawText(line, { x: 56, y: 760 - i * 18, size: 10, font: minutesFont });
  });
  write(MINUTES_PDF.file, await minutes.save({ useObjectStreams: false }));

  write(
    METHOD_STATEMENT_DOCX.file,
    normalizeZip(await docx("Mode opératoire (fixture)", METHOD_STATEMENT_DOCX.paragraphs)),
  );
  write(
    MINUTES_DOCX.file,
    normalizeZip(await docx("Compte rendu n° 13 (fixture)", MINUTES_DOCX.paragraphs)),
  );
}
