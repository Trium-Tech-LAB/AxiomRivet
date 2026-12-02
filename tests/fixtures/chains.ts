// Revision chains fixtures (steps 12-13): three returned drawings of one document, two files that
// match no pattern, and a reply sheet. Ground truth in CHAIN_FIXTURE. All content is fabricated.
import ExcelJS from "exceljs";
import { PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts, rgb } from "pdf-lib";
import { FIXED_ISO_DATE } from "./expected.ts";

const A3_LANDSCAPE: [number, number] = [1190.55, 841.89];
const A4: [number, number] = [595.28, 841.89];
const REVIEWER = "Bureau de contrôle (fictif)";

export const CHAIN_FIXTURE = {
  documentCode: "CVC-SYN-001",
  pattern: "{code}_IND{revision}_VISA{reviewCode}",
  returns: [
    {
      file: "CVC-SYN-001_INDA_VISA3.pdf",
      revision: "A",
      reviewCode: "3",
      remarks: [
        {
          id: "A1",
          text: "1. Prévoir un clapet coupe-feu au droit de la traversée du mur CF 2h du local CTA.",
          rect: [100, 600, 340, 640],
          page: 1,
        },
        {
          id: "A2",
          text: "2. Indiquer le débit de soufflage de la bouche B12.",
          rect: [700, 500, 940, 540],
          page: 1,
        },
        {
          id: "A3",
          text: "3. Le calorifuge du réseau d'eau glacée n'est pas représenté.",
          rect: [400, 250, 640, 290],
          page: 1,
        },
      ],
    },
    {
      file: "CVC-SYN-001_INDB_VISA2.pdf",
      revision: "B",
      reviewCode: "2",
      remarks: [
        {
          id: "B1",
          text: "1. Clapet coupe-feu toujours absent à la traversée du mur coupe-feu 2h (local CTA).",
          rect: [160, 420, 400, 460],
          page: 1,
        },
        {
          id: "B2",
          text: "2. Hauteur sous plafond du couloir à coter.",
          rect: [710, 510, 950, 550],
          page: 1,
        },
        {
          id: "B3",
          text: "3. Repérer la gaine de reprise dans la légende.",
          rect: [420, 240, 660, 280],
          page: 1,
        },
      ],
    },
    {
      file: "CVC-SYN-001_INDC_VISA1.pdf",
      revision: "C",
      reviewCode: "1",
      remarks: [
        {
          id: "C1",
          text: "1. Hauteur sous plafond du couloir : cote toujours manquante.",
          rect: [720, 520, 960, 560],
          page: 1,
        },
      ],
    },
  ],
  unmatched: [
    { file: "Notice CTA.pdf", reason: "noMatch" },
  ],
  /** Remarks that carry on from one revision to the next. */
  expectedThreadLinks: [
    ["A1", "B1"],
    ["B2", "C1"],
  ],
  /** Close in position but about a different subject: must NOT be linked. */
  decoys: [
    ["A2", "B2"],
    ["A3", "B3"],
  ],
  notRaisedAgain: ["A2", "A3"],
  replySheet: {
    file: "CVC-SYN-001_INDA_reponses.xlsx",
    sheet: "Réponses",
    columns: { reference: "A", remark: "B", reply: "C" },
    rows: [
      { row: 2, reference: "3", attachesTo: "A3", by: "reference" },
      { row: 3, attachesTo: "A1", by: "similarity" },
      { row: 4, empty: true },
    ],
  },
} as const;

const NOTICE_REMARK = {
  text: "Fournir la notice du constructeur de la CTA.",
  rect: [100, 600, 340, 640],
} as const;

const REPLY_ROWS = [
  [
    "3",
    "",
    "Le calorifuge est représenté sur le plan de détail CVC-DET-004 indice B.",
  ],
  [
    "",
    "Prévoir un clapet coupe-feu au droit de la traversée du mur CF 2h",
    "Clapet ajouté à l'indice B.",
  ],
  ["", "", ""],
] as const;

type Remark = { text: string; rect: readonly number[] };
type Deps = {
  newPdf: (title: string) => Promise<PDFDocument>;
  normalizeZip: (data: Uint8Array) => Uint8Array;
};

async function drawing(
  deps: Deps,
  size: [number, number],
  titleLine: string,
  remarks: readonly Remark[],
): Promise<Uint8Array> {
  const pdf = await deps.newPdf(`${titleLine} (fixture)`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage(size);
  page.drawText(titleLine, { x: 56, y: size[1] - 60, size: 18, font });
  // A few shapes standing for ductwork.
  const black = rgb(0, 0, 0);
  page.drawRectangle({ x: 80, y: 120, width: 200, height: 120, borderWidth: 1, borderColor: black });
  page.drawRectangle({ x: 360, y: 400, width: 420, height: 40, borderWidth: 1, borderColor: black });
  page.drawRectangle({ x: 820, y: 300, width: 40, height: 260, borderWidth: 1, borderColor: black });
  page.drawLine({ start: { x: 280, y: 180 }, end: { x: 820, y: 180 }, thickness: 2, color: black });
  page.drawLine({ start: { x: 150, y: 240 }, end: { x: 150, y: 560 }, thickness: 2, color: black });

  const ctx = pdf.context;
  for (const r of remarks) {
    const dict = ctx.obj({
      Type: "Annot",
      Subtype: "FreeText",
      Rect: [...r.rect],
      T: PDFHexString.fromText(REVIEWER),
      M: PDFString.of("D:20260115100000Z"),
      F: 4,
      C: [1, 0, 0],
    });
    dict.set(PDFName.of("Contents"), PDFHexString.fromText(r.text));
    dict.set(PDFName.of("DA"), PDFString.of("0 0 0 rg /Helv 10 Tf"));
    page.node.addAnnot(ctx.register(dict));
  }
  return pdf.save({ useObjectStreams: false });
}

export async function genChains(
  write: (name: string, data: Uint8Array) => void,
  deps: Deps,
): Promise<void> {
  const returns = CHAIN_FIXTURE.returns;
  for (const r of returns) {
    write(r.file, await drawing(deps, A3_LANDSCAPE, `Synoptique de ventilation - indice ${r.revision}`, r.remarks));
  }
  write(CHAIN_FIXTURE.unmatched[0].file, await drawing(deps, A4, "Notice CTA", [NOTICE_REMARK]));

  const wb = new ExcelJS.Workbook();
  wb.creator = "AxiomRivet fixtures";
  wb.lastModifiedBy = "AxiomRivet fixtures";
  wb.created = new Date(FIXED_ISO_DATE);
  wb.modified = new Date(FIXED_ISO_DATE);
  const sheet = wb.addWorksheet(CHAIN_FIXTURE.replySheet.sheet);
  sheet.addRow(["N°", "Remarque", "Réponse"]);
  for (const row of REPLY_ROWS) sheet.addRow([...row]);
  write(
    CHAIN_FIXTURE.replySheet.file,
    deps.normalizeZip(new Uint8Array(await wb.xlsx.writeBuffer())),
  );
}
