// Writes every fixture into tests/fixtures/files/. Run: node tests/fixtures/generate.ts
// Deterministic: fixed dates, no randomness, zips rewritten with a fixed mtime.
// All content is fabricated and fictional.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  WidthType,
} from "docx";
import ExcelJS from "exceljs";
import { type Zippable, strToU8, unzipSync, zipSync, zlibSync } from "fflate";
import { PDFDocument, type PDFPage, PDFHexString, PDFName, PDFString, StandardFonts, rgb } from "pdf-lib";
import { writeCitations, writeReference } from "../../evals/lib/reference.ts";
import { genAssistant } from "./assistant.ts";
import { genBaseline } from "./baseline.ts";
import { genCalcNotes } from "./calc-notes.ts";
import { genChains } from "./chains.ts";
import { genDatasheets } from "./datasheets.ts";
import { genDrawing } from "./drawing.ts";
import { genEnglish } from "./english.ts";
import { genPhases } from "./phases.ts";
import { genSuggestions } from "./suggestions.ts";
import { genTags } from "./tags.ts";
import { CCTP_QUANTIFIED_DOCX } from "./requirements.ts";
import { genLighting } from "./lighting.ts";
import { genSmoke } from "./smoke.ts";
import {
  ANNOTATED_PDF,
  BCF_IFC_PROJECT,
  BCF_MODEL_FILE,
  BCF_TOPICS_21,
  BCF_TOPICS_30,
  BCF_TOPICS_TRAVERSAL,
  type BcfTopicFixture,
  CCTP_NUMBERED,
  CCTP_NUMBERED_ANNOTATED,
  CCTP_NUMBERED_PARAGRAPHS_DOCX,
  CCTP_PLAIN_DOCX,
  CCTP_PLAIN_PDF,
  CCTP_STYLES_DOCX,
  CCTP_TOC_PDF,
  EVAL_CITATIONS,
  EVAL_PROPOSALS,
  EVAL_REFERENCE,
  EVAL_SET,
  FIXED_ISO_DATE,
  LEGACY_DOC,
  type PdfAnnotationFixture,
  VISA_LONG_XLSX,
  VISA_XLSX,
} from "./expected.ts";

const OUT_DIR = join(import.meta.dirname, "files");
mkdirSync(OUT_DIR, { recursive: true });

const FIXED_DATE = new Date(FIXED_ISO_DATE);
// fflate reads the DOS date with local getters, so build the zip date in local time.
const ZIP_MTIME = new Date(2026, 0, 15, 10, 0, 0);

const write = (name: string, data: Uint8Array): void => {
  writeFileSync(join(OUT_DIR, name), data);
};

/** Rewrites a zip with a fixed mtime on every entry and fixed dates in docProps/core.xml. */
function normalizeZip(data: Uint8Array): Uint8Array {
  const out: Zippable = {};
  for (const [name, bytes] of Object.entries(unzipSync(data))) {
    const content =
      name === "docProps/core.xml"
        ? strToU8(
            new TextDecoder()
              .decode(bytes)
              .replace(
                /(<dcterms:(created|modified)[^>]*>)[^<]*(<\/dcterms:\2>)/g,
                `$1${FIXED_ISO_DATE}$3`,
              ),
          )
        : bytes;
    out[name] = [content, { mtime: ZIP_MTIME }];
  }
  return zipSync(out);
}

// ---------------------------------------------------------------------------------------------
// PDFs
// ---------------------------------------------------------------------------------------------

async function newPdf(title: string): Promise<PDFDocument> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle(title);
  pdf.setCreator("AxiomRivet fixtures");
  pdf.setProducer("pdf-lib");
  pdf.setCreationDate(FIXED_DATE);
  pdf.setModificationDate(FIXED_DATE);
  return pdf;
}

const A4: [number, number] = [595.28, 841.89];
const MARGIN_X = 56;

async function buildCctpNumbered(title: string): Promise<{ pdf: PDFDocument; pages: PDFPage[] }> {
  const pdf = await newPdf(title);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pages = Array.from({ length: CCTP_NUMBERED.pageCount }, () => pdf.addPage(A4));
  const cursor = new Map<number, number>();
  const y = (page: number, step: number): number => {
    const next = (cursor.get(page) ?? A4[1] - 70) - step;
    cursor.set(page, next);
    return next;
  };
  for (const section of CCTP_NUMBERED.sections) {
    section.segments.forEach((segment, i) => {
      const page = pages[segment.page - 1];
      if (!page) throw new Error(`no page ${segment.page}`);
      if (i === 0) {
        page.drawText(`${section.number} ${section.title}`, {
          x: MARGIN_X,
          y: y(segment.page, 30),
          size: 13,
          font: bold,
        });
      }
      for (const line of segment.body) {
        page.drawText(line, { x: MARGIN_X, y: y(segment.page, 16), size: 10, font: regular });
      }
    });
  }
  return { pdf, pages };
}

async function genCctpNumbered(): Promise<void> {
  const { pdf } = await buildCctpNumbered("CCTP lot CVC - Résidence des Tilleuls (fixture)");
  write("cctp-numbered.pdf", await pdf.save({ useObjectStreams: false }));
}

/** The pages of cctp-numbered.pdf with review annotations, as a client's review tool leaves them. */
async function genCctpNumberedAnnotated(): Promise<void> {
  const { pdf, pages } = await buildCctpNumbered(
    "CCTP lot CVC annoté - Résidence des Tilleuls (fixture)",
  );
  addAnnotations(pdf, pages, CCTP_NUMBERED_ANNOTATED.annotations);
  write(CCTP_NUMBERED_ANNOTATED.file, await pdf.save({ useObjectStreams: false }));
}

async function genCctpTocPdf(): Promise<void> {
  const pdf = await newPdf("CCTP lot CVC avec sommaire - Résidence des Tilleuls (fixture)");
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pages = Array.from({ length: CCTP_TOC_PDF.pageCount }, (_, i) => {
    const page = pdf.addPage(A4);
    // Running header at the top and footer at the bottom of every page, table of contents included.
    page.drawText(CCTP_TOC_PDF.runningHeader, { x: MARGIN_X, y: A4[1] - 40, size: 9, font: regular });
    page.drawText(CCTP_TOC_PDF.runningFooter(i + 1), { x: MARGIN_X, y: 36, size: 9, font: regular });
    return page;
  });
  const toc = pages[0];
  if (!toc) throw new Error("no page 1");
  let y = A4[1] - 90;
  toc.drawText(CCTP_TOC_PDF.tocTitle, { x: MARGIN_X, y, size: 14, font: bold });
  for (const s of CCTP_TOC_PDF.sections) {
    y -= 20;
    toc.drawText(`${s.number} ${s.title} ........ ${s.page}`, { x: MARGIN_X, y, size: 10, font: regular });
  }
  const cursor = new Map<number, number>();
  for (const s of CCTP_TOC_PDF.sections) {
    const page = pages[s.page - 1];
    if (!page) throw new Error(`no page ${s.page}`);
    const next = (step: number): number => {
      const value = (cursor.get(s.page) ?? A4[1] - 90) - step;
      cursor.set(s.page, value);
      return value;
    };
    page.drawText(`${s.number} ${s.title}`, { x: MARGIN_X, y: next(30), size: 13, font: bold });
    for (const line of s.body) page.drawText(line, { x: MARGIN_X, y: next(16), size: 10, font: regular });
  }
  write(CCTP_TOC_PDF.file, await pdf.save({ useObjectStreams: false }));
}

async function genCctpPlainPdf(): Promise<void> {
  const pdf = await newPdf("CCTP lot CVC - dispositions générales (fixture)");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const lines of CCTP_PLAIN_PDF.pages) {
    const page = pdf.addPage(A4);
    lines.forEach((line, i) => {
      page.drawText(line, { x: MARGIN_X, y: A4[1] - 80 - i * 18, size: 10, font });
    });
  }
  write("cctp-plain.pdf", await pdf.save({ useObjectStreams: false }));
}

async function genScanPdf(): Promise<void> {
  const pdf = await newPdf("Scan sans couche texte (fixture)");
  const page = pdf.addPage(A4);
  // Drawn shapes only, no text operator: stands for a scan without a text layer.
  page.drawRectangle({ x: 56, y: 600, width: 480, height: 160, borderWidth: 1, borderColor: rgb(0, 0, 0) });
  page.drawRectangle({ x: 56, y: 380, width: 220, height: 180, color: rgb(0.85, 0.85, 0.85) });
  for (let i = 0; i < 12; i++) {
    page.drawLine({
      start: { x: 300, y: 540 - i * 14 },
      end: { x: 536, y: 540 - i * 14 },
      thickness: 1,
      color: rgb(0.2, 0.2, 0.2),
    });
  }
  write("scan.pdf", await pdf.save({ useObjectStreams: false }));
}

/** Adds annotations to the pages; a sticky note gets its popup, which is not a review entry. */
function addAnnotations(
  pdf: PDFDocument,
  pages: readonly PDFPage[],
  annotations: readonly PdfAnnotationFixture[],
): void {
  const ctx = pdf.context;
  const hex = (text: string) => PDFHexString.fromText(text);
  const modified = PDFString.of("D:20260115100000Z");

  for (const a of annotations) {
    const page = pages[a.page - 1];
    if (!page) throw new Error(`no page ${a.page}`);
    const [x1, y1, x2, y2] = a.rect;
    const dict = ctx.obj({
      Type: "Annot",
      Subtype: a.subtype,
      Rect: [x1, y1, x2, y2],
      T: hex(a.author),
      M: modified,
      F: 4,
      C: a.subtype === "Highlight" ? [1, 1, 0] : [1, 0, 0],
    });
    if (a.contents !== null) dict.set(PDFName.of("Contents"), hex(a.contents));
    if (a.subtype === "Highlight") {
      dict.set(PDFName.of("QuadPoints"), ctx.obj([x1, y2, x2, y2, x1, y1, x2, y1]));
    }
    if (a.subtype === "FreeText") dict.set(PDFName.of("DA"), PDFString.of("0 0 0 rg /Helv 10 Tf"));
    if (a.subtype === "Text") dict.set(PDFName.of("Name"), PDFName.of("Comment"));
    const ref = ctx.register(dict);
    page.node.addAnnot(ref);

    if (a.subtype === "Text") {
      // A popup of the sticky note: not a review entry.
      const popup = ctx.obj({
        Type: "Annot",
        Subtype: "Popup",
        Rect: [x2 + 10, y1 - 80, x2 + 210, y2],
        Parent: ref,
        Open: false,
      });
      const popupRef = ctx.register(popup);
      dict.set(PDFName.of("Popup"), popupRef);
      page.node.addAnnot(popupRef);
    }
  }
}

async function genAnnotatedPdf(): Promise<void> {
  const pdf = await newPdf("Plan annoté (fixture)");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = Array.from({ length: ANNOTATED_PDF.pageCount }, (_, i) => {
    const page = pdf.addPage(A4);
    page.drawText(`Plan de principe CVC - feuille ${i + 1}`, { x: MARGIN_X, y: 780, size: 12, font });
    return page;
  });
  const ctx = pdf.context;
  addAnnotations(pdf, pages, ANNOTATED_PDF.annotations);

  // A hyperlink on page 1: not a review entry either.
  const link = ctx.obj({
    Type: "Annot",
    Subtype: "Link",
    Rect: [60, 400, 260, 420],
    Border: [0, 0, 0],
    A: { Type: "Action", S: "URI", URI: PDFString.of("https://example.org/fiches-techniques") },
  });
  pages[0]?.node.addAnnot(ctx.register(link));

  write("annotated.pdf", await pdf.save({ useObjectStreams: false }));
}

// ---------------------------------------------------------------------------------------------
// Word documents
// ---------------------------------------------------------------------------------------------

const docOptions = {
  creator: "AxiomRivet fixtures",
  lastModifiedBy: "AxiomRivet fixtures",
  title: "CCTP lot CVC (fixture)",
};

async function writeDocx(name: string, children: (Paragraph | Table)[]): Promise<void> {
  const doc = new Document({ ...docOptions, sections: [{ children }] });
  write(name, normalizeZip(await Packer.toBuffer(doc)));
}

const HEADINGS = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
} as const;

async function genCctpStylesDocx(): Promise<void> {
  const children: (Paragraph | Table)[] = [];
  for (const s of CCTP_STYLES_DOCX.sections) {
    children.push(new Paragraph({ text: s.title, heading: HEADINGS[s.level] }));
    for (const line of s.body) children.push(new Paragraph(line));
    if ("table" in s && s.table) {
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: s.table.map(
            (row) =>
              new TableRow({
                children: row.map((cell) => new TableCell({ children: [new Paragraph(cell)] })),
              }),
          ),
        }),
      );
    }
  }
  await writeDocx(CCTP_STYLES_DOCX.file, children);
}

async function genCctpNumberedParagraphsDocx(): Promise<void> {
  const children: Paragraph[] = [];
  for (const s of CCTP_NUMBERED_PARAGRAPHS_DOCX.sections) {
    children.push(new Paragraph(`${s.number} ${s.title}`));
    for (const line of s.body) children.push(new Paragraph(line));
  }
  await writeDocx(CCTP_NUMBERED_PARAGRAPHS_DOCX.file, children);
}

async function genCctpQuantifiedDocx(): Promise<void> {
  const children: Paragraph[] = [];
  for (const s of CCTP_QUANTIFIED_DOCX.sections) {
    children.push(new Paragraph(`${s.number} ${s.title}`));
    for (const line of s.body) children.push(new Paragraph(line));
  }
  await writeDocx(CCTP_QUANTIFIED_DOCX.file, children);
}

async function genCctpPlainDocx(): Promise<void> {
  const paragraphs = CCTP_PLAIN_DOCX.paragraphs;
  if (paragraphs.length !== CCTP_PLAIN_DOCX.paragraphCount) throw new Error("paragraph count");
  for (const p of paragraphs) {
    if (p.length < 150 || p.length > 400) throw new Error(`paragraph length ${p.length}`);
  }
  await writeDocx(
    CCTP_PLAIN_DOCX.file,
    paragraphs.map((p) => new Paragraph(p)),
  );
}

function genLegacyDoc(): void {
  const bytes = new Uint8Array(LEGACY_DOC.size);
  bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  write(LEGACY_DOC.file, bytes);
}

// ---------------------------------------------------------------------------------------------
// Review sheet
// ---------------------------------------------------------------------------------------------

async function genVisaXlsx(): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "AxiomRivet fixtures";
  wb.lastModifiedBy = "AxiomRivet fixtures";
  wb.created = FIXED_DATE;
  wb.modified = FIXED_DATE;

  const legend = wb.addWorksheet("Légende");
  legend.getCell("A1").value = "Tableau de visa - Résidence des Tilleuls, lot CVC";
  legend.getCell("A2").value = "Colonne A : repère de la remarque";
  legend.getCell("A3").value = "Colonne B : document visé et indice";
  legend.getCell("A4").value = "Colonne C : remarque du maître d'ouvrage";
  legend.getCell("A5").value = "Colonne D : initiales de l'émetteur";
  legend.getCell("A6").value = "Colonne E : réponse de l'entreprise (à remplir)";

  const visa = wb.addWorksheet(VISA_XLSX.commentSheet);
  visa.addRow([...VISA_XLSX.headerRow]);
  for (const r of VISA_XLSX.rows) {
    const row = visa.getRow(r.row);
    row.getCell("A").value = r.itemMark;
    if (r.kind === "empty") continue;
    row.getCell("B").value = r.document ?? null;
    row.getCell("C").value = r.text ?? null;
    if (r.kind === "comment") row.getCell("D").value = r.author ?? null;
  }
  visa.mergeCells(VISA_XLSX.mergedRange);

  const buffer = await wb.xlsx.writeBuffer();
  write(VISA_XLSX.file, normalizeZip(new Uint8Array(buffer)));
}

async function genVisaLongXlsx(): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "AxiomRivet fixtures";
  wb.lastModifiedBy = "AxiomRivet fixtures";
  wb.created = FIXED_DATE;
  wb.modified = FIXED_DATE;
  const sheet = wb.addWorksheet(VISA_LONG_XLSX.sheet);
  sheet.addRow([...VISA_LONG_XLSX.headerRow]);
  for (const c of VISA_LONG_XLSX.comments) {
    const row = sheet.getRow(c.row);
    row.getCell("A").value = c.itemMark;
    row.getCell("B").value = c.document;
    row.getCell("C").value = c.text;
    row.getCell("D").value = "MOA";
  }
  write(VISA_LONG_XLSX.file, normalizeZip(new Uint8Array(await wb.xlsx.writeBuffer())));
}

// ---------------------------------------------------------------------------------------------
// BCF archives
// ---------------------------------------------------------------------------------------------

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = strToU8(type);
  const body = new Uint8Array(typeBytes.length + data.length);
  body.set(typeBytes);
  body.set(data, typeBytes.length);
  const out = new Uint8Array(8 + data.length + 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(4 + body.length, crc32(body));
  return out;
}

/** A valid 4x4 RGB PNG of one colour. */
function tinyPng(r: number, g: number, b: number): Uint8Array {
  const size = 4;
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, size);
  view.setUint32(4, size);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB, deflate, no filter method variation, no interlace
  const raw = new Uint8Array(size * (1 + size * 3));
  for (let row = 0; row < size; row++) {
    const base = row * (1 + size * 3);
    raw[base] = 0; // filter: none
    for (let col = 0; col < size; col++) raw.set([r, g, b], base + 1 + col * 3);
  }
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlibSync(raw)),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

const xmlEscape = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const XSI = 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"';

const versionFile = (id: string): string =>
  `${XML_HEAD}<Version ${XSI} VersionId="${id}">\n  <DetailedVersion>${id}</DetailedVersion>\n</Version>\n`;

function markupXml(t: BcfTopicFixture): string {
  const lines = [
    `${XML_HEAD}<Markup ${XSI}>`,
    "  <Header>",
    `    <File IfcProject="${BCF_IFC_PROJECT}" isExternal="true">`,
    `      <Filename>${BCF_MODEL_FILE}</Filename>`,
    `      <Date>${FIXED_ISO_DATE}</Date>`,
    "    </File>",
    "  </Header>",
    `  <Topic Guid="${t.guid}" TopicType="${xmlEscape(t.type)}" TopicStatus="${xmlEscape(t.status)}">`,
    t.title ? `    <Title>${xmlEscape(t.title)}</Title>` : "    <Title></Title>",
    `    <CreationDate>${t.creationDate}</CreationDate>`,
    `    <CreationAuthor>${xmlEscape(t.creationAuthor)}</CreationAuthor>`,
  ];
  if (t.description !== null) lines.push(`    <Description>${xmlEscape(t.description)}</Description>`);
  lines.push("  </Topic>");
  for (const c of t.comments) {
    lines.push(
      `  <Comment Guid="${c.guid}">`,
      `    <Date>${c.date}</Date>`,
      `    <Author>${xmlEscape(c.author)}</Author>`,
      `    <Comment>${xmlEscape(c.text)}</Comment>`,
      "  </Comment>",
    );
  }
  if (t.viewpoint) {
    lines.push(
      `  <Viewpoints Guid="${t.viewpoint.guid}">`,
      "    <Viewpoint>viewpoint.bcfv</Viewpoint>",
      "    <Snapshot>snapshot.png</Snapshot>",
      "  </Viewpoints>",
    );
  }
  lines.push("</Markup>", "");
  return lines.join("\n");
}

function viewpointXml(guid: string, ifcGuids: readonly string[]): string {
  for (const g of ifcGuids) if (g.length !== 22) throw new Error(`bad IfcGuid ${g}`);
  return [
    `${XML_HEAD}<VisualizationInfo ${XSI} Guid="${guid}">`,
    "  <Components>",
    "    <Selection>",
    ...ifcGuids.map((g) => `      <Component IfcGuid="${g}"/>`),
    "    </Selection>",
    '    <Visibility DefaultVisibility="true"/>',
    "  </Components>",
    "</VisualizationInfo>",
    "",
  ].join("\n");
}

function bcfFiles(versionId: string, topics: readonly BcfTopicFixture[]): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = { "bcf.version": strToU8(versionFile(versionId)) };
  topics.forEach((t, i) => {
    files[`${t.guid}/markup.bcf`] = strToU8(markupXml(t));
    if (t.viewpoint) {
      files[`${t.guid}/viewpoint.bcfv`] = strToU8(viewpointXml(t.viewpoint.guid, t.viewpoint.ifcGuids));
      files[`${t.guid}/snapshot.png`] =
        t.viewpoint.snapshot === "png"
          ? tinyPng(40 * (i + 1), 120, 200 - 20 * i)
          : strToU8("Ceci n'est pas une image PNG : fichier texte factice.\n");
    }
  });
  return files;
}

function writeZip(name: string, files: Record<string, Uint8Array>): void {
  const zippable: Zippable = {};
  for (const [path, bytes] of Object.entries(files)) zippable[path] = [bytes, { mtime: ZIP_MTIME }];
  write(name, zipSync(zippable));
}

function genBcf(): void {
  writeZip("topics-2.1.bcfzip", bcfFiles("2.1", BCF_TOPICS_21));
  writeZip("topics-3.0.bcfzip", bcfFiles("3.0", BCF_TOPICS_30));
  writeZip("traversal.bcfzip", {
    ...bcfFiles("2.1", BCF_TOPICS_TRAVERSAL),
    "../../evil.txt": strToU8("Fabricated harmless payload for the path traversal test.\n"),
  });
}

// ---------------------------------------------------------------------------------------------
// Evaluation bench: fictional reference set and the empty annotation template
// ---------------------------------------------------------------------------------------------

async function genEval(): Promise<void> {
  write(EVAL_SET.reference, normalizeZip(await writeReference(EVAL_REFERENCE)));
  write(EVAL_SET.proposals, strToU8(`${JSON.stringify(EVAL_PROPOSALS, null, 2)}\n`));
  write(EVAL_SET.citations, normalizeZip(await writeCitations(EVAL_CITATIONS)));
  // The template comes from the same writer, with no row.
  const template = normalizeZip(await writeReference({ sources: [], comments: [], timing: [] }));
  writeFileSync(join(import.meta.dirname, "../../evals/reference-template.xlsx"), template);
}

await genCctpNumbered();
await genCctpNumberedAnnotated();
await genCctpPlainPdf();
await genCctpTocPdf();
await genScanPdf();
await genAnnotatedPdf();
await genCctpStylesDocx();
await genCctpNumberedParagraphsDocx();
await genCctpPlainDocx();
await genCctpQuantifiedDocx();
genLegacyDoc();
await genVisaXlsx();
await genVisaLongXlsx();
genBcf();
await genEval();
await genChains(write, { newPdf, normalizeZip });
await genDrawing(write, { newPdf });
await genBaseline(write, { normalizeZip, fixedDate: FIXED_DATE });
await genAssistant(write, { normalizeZip, fixedDate: FIXED_DATE });
await genCalcNotes(write, { newPdf, normalizeZip, fixedDate: FIXED_DATE });
await genEnglish(write, { newPdf, normalizeZip });
await genPhases(write, { newPdf, normalizeZip });
await genTags(write, { newPdf });
await genDatasheets(write, { normalizeZip });
await genSmoke(write, { normalizeZip });
await genLighting(write, { normalizeZip });
await genSuggestions(write, { newPdf, normalizeZip });
console.log(`fixtures written to ${OUT_DIR}`);
