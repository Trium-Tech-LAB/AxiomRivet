// Pieces in English (R16, step 62): a manufacturer's datasheet (PDF) and a technical note (.docx).
// Fabricated and fictional: an invented manufacturer and product. Written by generate.ts.
import { Document, Packer, Paragraph } from "docx";
import { type PDFDocument, StandardFonts } from "pdf-lib";

/** A one-page datasheet of an invented air handling unit, with numbered sections. */
export const DATASHEET_PDF = {
  file: "datasheet-ahu-en.pdf",
  title: "Datasheet - Fictive Air Systems AHU-40 (fixture)",
  lines: [
    "Fictive Air Systems - AHU-40 double flow air handling unit",
    "1 General description",
    "The AHU-40 is a double flow air handling unit with a counterflow plate heat exchanger.",
    "The casing is made of galvanised steel panels with 50 mm mineral wool insulation.",
    "2 Performance",
    "The nominal airflow of the unit is 4000 m3/h at an external static pressure of 250 Pa.",
    "The sound power level at the discharge is 68 dB(A) at nominal airflow.",
    "3 Filtration",
    "The supply air filter is of class ePM1 55% and the extract air filter of class ePM10 50%.",
  ],
  /** English terms the search screen finds in it. */
  query: "airflow pressure",
  passage: "The nominal airflow of the unit is 4000 m3/h at an external static pressure of 250 Pa.",
} as const;

/** A technical note of an invented design office, numbered paragraphs, one per section. */
export const TECHNICAL_NOTE_DOCX = {
  file: "technical-note-smoke-en.docx",
  sections: [
    {
      title: "1 Purpose of this note",
      body: "This note describes the smoke extraction of the car park of the fictitious building.",
    },
    {
      title: "2 Smoke extraction fans",
      body: "The smoke extraction fans are rated for 400 degrees for two hours and are fed by a protected circuit.",
    },
    {
      title: "3 Fire dampers",
      body: "Each fire damper is fitted with a thermal fuse and a limit switch reported to the fire alarm panel.",
    },
  ],
  query: "fans rated",
  passage:
    "The smoke extraction fans are rated for 400 degrees for two hours and are fed by a protected circuit.",
} as const;

type Deps = { newPdf: (title: string) => Promise<PDFDocument>; normalizeZip: (data: Uint8Array) => Uint8Array };

export async function genEnglish(
  write: (name: string, data: Uint8Array) => void,
  { newPdf, normalizeZip }: Deps,
): Promise<void> {
  const pdf = await newPdf(DATASHEET_PDF.title);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595.28, 841.89]);
  DATASHEET_PDF.lines.forEach((line, i) => {
    page.drawText(line, { x: 56, y: 760 - i * 18, size: 10, font });
  });
  write(DATASHEET_PDF.file, await pdf.save({ useObjectStreams: false }));

  const doc = new Document({
    creator: "AxiomRivet fixtures",
    lastModifiedBy: "AxiomRivet fixtures",
    title: "Technical note (fixture)",
    sections: [
      {
        children: TECHNICAL_NOTE_DOCX.sections.flatMap((s) => [
          new Paragraph(s.title),
          new Paragraph(s.body),
        ]),
      },
    ],
  });
  write(TECHNICAL_NOTE_DOCX.file, normalizeZip(await Packer.toBuffer(doc)));
}
