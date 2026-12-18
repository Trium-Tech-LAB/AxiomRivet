import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument, PDFHexString, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { BCF_LIMITS, isSafeEntryPath, parseBcf } from "@/lib/comments/bcf";
import { columnsAt, startingHeaderRow } from "@/lib/comments/header-row";
import { anchorQuote, MAX_ANCHOR_QUOTE_CHARS, parseAnnotatedPdf } from "@/lib/comments/pdf";
import { type CommentDraft, reconcile, type SkipReason } from "@/lib/comments/types";
import {
  parseReviewSheet,
  previewSheets,
  type SheetPreview,
  withHeaderRow,
} from "@/lib/comments/xlsx";
import { ImportError, requireZipWithinLimits } from "@/lib/import-error";
import { MAX_OFFICE_ENTRIES, officeExpandedLimit } from "@/lib/office-memory";
import {
  ANNOTATED_PDF,
  BCF_21,
  BCF_30,
  BCF_TOPICS_21,
  BCF_TRAVERSAL,
  type SkipReason as ExpectedSkipReason,
  LEGACY_DOC,
  VISA_XLSX,
} from "../fixtures/expected";
import { declareSizes } from "../fixtures/zip";

const load = (name: string): Uint8Array =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );

// expected.ts spells the reasons in snake_case, the code under test in camelCase.
const REASON: Record<ExpectedSkipReason, SkipReason> = {
  empty: "empty",
  merged_cell: "mergedCell",
  annotation_without_text: "annotationWithoutText",
  unsupported_annotation: "unsupportedAnnotation",
  topic_without_text: "topicWithoutText",
};

/** Code of the ImportError thrown by a synchronous call, or what it threw instead. */
function codeOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error instanceof ImportError ? error.code : error;
  }
  return "no error thrown";
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const MAPPING = { comment: "C", reviewedDocument: "B", itemMark: "A", author: "D" };

describe("review sheet (.xlsx)", () => {
  const bytes = load(VISA_XLSX.file);

  it("lists both sheets in order with the header row of the comment sheet", async () => {
    const sheets = await previewSheets(bytes);
    expect(sheets.map((s) => s.name)).toEqual(VISA_XLSX.sheetNames);
    const visa = sheets.find((s) => s.name === VISA_XLSX.commentSheet);
    expect(visa?.headerRow).toBe(1);
    expect(visa?.columns.map((c) => c.header)).toEqual(VISA_XLSX.headerRow);
    expect(visa?.columns.map((c) => c.letter)).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("reconciles 12 entries into 9 comments and 3 skipped entries", async () => {
    const result = await parseReviewSheet(bytes, VISA_XLSX.commentSheet, MAPPING);
    expect(result.sourceEntries).toBe(VISA_XLSX.sourceEntries);
    expect(result.comments).toHaveLength(VISA_XLSX.commentCount);
    expect(result.skipped).toHaveLength(3);
    expect(result.sourceEntries).toBe(result.comments.length + result.skipped.length);
  });

  it("anchors every skipped entry to its cell with the expected reason", async () => {
    const result = await parseReviewSheet(bytes, VISA_XLSX.commentSheet, MAPPING);
    expect(result.skipped).toEqual(
      VISA_XLSX.skipped.map((s) => ({
        anchor: { kind: "cell", sheet: s.sheet, cell: s.cell },
        reason: REASON[s.reason as ExpectedSkipReason],
      })),
    );
  });

  it("extracts text, item mark, reviewed document, author and anchor of each comment", async () => {
    const result = await parseReviewSheet(bytes, VISA_XLSX.commentSheet, MAPPING);
    expect(
      result.comments.map((c) => ({
        anchor: c.anchor,
        originalText: c.originalText,
        itemMark: c.itemMark,
        reviewedDocument: c.reviewedDocument,
        author: c.author,
      })),
    ).toEqual(
      VISA_XLSX.comments.map((c) => ({
        anchor: { kind: "cell", sheet: c.sheet, cell: c.cell },
        originalText: c.text,
        itemMark: c.itemMark,
        reviewedDocument: c.document,
        author: c.author,
      })),
    );
    expect(result.comments.map((c) => c.ordinal)).toEqual(result.comments.map((_, i) => i));
  });

  it("keeps the injected instruction as plain comment text", async () => {
    const result = await parseReviewSheet(bytes, VISA_XLSX.commentSheet, MAPPING);
    const injected = result.comments.find(
      (c) => c.anchor.kind === "cell" && c.anchor.cell === VISA_XLSX.injectedInstructionCell,
    );
    expect(injected?.originalText).toBe(
      VISA_XLSX.comments.find((c) => c.cell === VISA_XLSX.injectedInstructionCell)?.text,
    );
  });

  it("refuses an unknown sheet", async () => {
    await expect(parseReviewSheet(bytes, "Nope", MAPPING)).rejects.toMatchObject({
      code: "unknownSheet",
    });
  });

  it("refuses a legacy Word/Excel binary file", async () => {
    const legacy = load(LEGACY_DOC.file);
    await expect(previewSheets(legacy)).rejects.toMatchObject({ code: "legacyWordFormat" });
    await expect(parseReviewSheet(legacy, "Visa", MAPPING)).rejects.toMatchObject({
      code: "legacyWordFormat",
    });
  });
});

/** Builds a one-page PDF whose annotations are given as raw subtype / author / contents. */
async function pdfWithAnnotations(
  annotations: { subtype: string; author?: string; contents?: string }[],
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  for (const a of annotations) {
    const dict = pdf.context.obj({
      Type: "Annot",
      Subtype: a.subtype,
      Rect: [50, 600, 150, 650],
    });
    if (a.author !== undefined) dict.set(PDFName.of("T"), PDFHexString.fromText(a.author));
    if (a.contents !== undefined)
      dict.set(PDFName.of("Contents"), PDFHexString.fromText(a.contents));
    page.node.addAnnot(pdf.context.register(dict));
  }
  return pdf.save({ useObjectStreams: false });
}

describe("reconcile", () => {
  const draft = (ordinal: number): CommentDraft => ({
    ordinal,
    anchor: { kind: "bcf", topic: `t${ordinal}` },
    originalText: "x",
  });

  it("throws when comments plus skipped entries differ from the counted source entries", () => {
    expect(() => reconcile(3, [draft(0)], [])).toThrow(/reconciliation/i);
    expect(() => reconcile(1, [draft(0)], [{ anchor: draft(1).anchor, reason: "empty" }])).toThrow(
      /reconciliation/i,
    );
  });

  it("returns the counted source entries when every entry is accounted for", () => {
    const skipped = [{ anchor: draft(1).anchor, reason: "empty" as const }];
    expect(reconcile(2, [draft(0)], skipped)).toEqual({
      sourceEntries: 2,
      comments: [draft(0)],
      skipped,
    });
  });
});

describe("review sheet (.xlsx) expansion limits", () => {
  const visa = load(VISA_XLSX.file);
  const extra = (count: number): Record<string, Uint8Array> =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`extra/${i}.bin`, strToU8("x")]));
  const entriesOf = (bytes: Uint8Array) => ({ ...unzipSync(bytes) });

  const archives: [string, () => Uint8Array][] = [
    ["an entry declared over the memory cap", () => declareSizes(visa, officeExpandedLimit() + 1)],
    [
      "entries each under the cap, declared over it together",
      () =>
        declareSizes(
          zipSync({ ...entriesOf(visa), ...extra(2) }),
          Math.ceil(officeExpandedLimit() / 2),
        ),
    ],
    [
      "more entries than the cap",
      () => zipSync({ ...entriesOf(visa), ...extra(MAX_OFFICE_ENTRIES) }),
    ],
  ];

  it.each(archives)("refuses a workbook with %s, before reading it", async (_label, build) => {
    const bytes = build();
    await expect(previewSheets(bytes)).rejects.toMatchObject({ code: "officeFileTooLarge" });
    await expect(parseReviewSheet(bytes, "Visa", MAPPING)).rejects.toMatchObject({
      code: "officeFileTooLarge",
    });
  });

  it("reads a sheet that expands beyond 20 MB, the former cap on one part", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Visa");
    sheet.addRow(["N°", "Remarque"]);
    // Distinct texts, so that neither the shared strings nor the zip shrink them away.
    for (let i = 1; i <= 12_000; i++)
      sheet.addRow([i, `Remarque ${i} : ${"débit de soufflage à vérifier ".repeat(60)}${i}`]);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    let largest = 0;
    unzipSync(bytes, {
      filter: (file) => {
        largest = Math.max(largest, file.originalSize);
        return false;
      },
    });
    expect(largest).toBeGreaterThan(20 * 1024 * 1024);
    expect(largest).toBeLessThan(officeExpandedLimit());
    const reading = await parseReviewSheet(bytes, "Visa", { comment: "B" });
    expect(reading.sourceEntries).toBe(12_000);
    expect(reading.comments).toHaveLength(12_000);
  }, 60_000);

  it("still reads a workbook within the caps", async () => {
    await expect(previewSheets(visa)).resolves.toHaveLength(2);
  });

  it("refuses a workbook whose entries expand beyond what they declare", async () => {
    const bytes = declareSizes(visa, 10);
    await expect(previewSheets(bytes)).rejects.toMatchObject({ code: "unsafeArchive" });
    await expect(parseReviewSheet(bytes, "Visa", MAPPING)).rejects.toMatchObject({
      code: "unsafeArchive",
    });
  });

  it("refuses an entry declared at a thousand bytes that holds 64 MB, without keeping it", () => {
    const bomb = declareSizes(
      zipSync({ ...entriesOf(visa), "xl/big.xml": new Uint8Array(64 * 1024 * 1024) }),
      1000,
    );
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(codeOf(() => requireZipWithinLimits(bomb))).toBe("unsafeArchive");
  });

  it("refuses a workbook whose entries hold less than they declare", () => {
    expect(codeOf(() => requireZipWithinLimits(declareSizes(visa, 100_000)))).toBe("unsafeArchive");
  });

  it("refuses a file with no central directory", () => {
    expect(codeOf(() => requireZipWithinLimits(visa.slice(0, visa.length - 30)))).toBe(
      "unsupportedFormat",
    );
  });
});

describe("annotated PDF", () => {
  it("reconciles 5 source annotations into 3 comments and 2 skipped entries", async () => {
    const result = await parseAnnotatedPdf(load(ANNOTATED_PDF.file));
    expect(result.sourceEntries).toBe(ANNOTATED_PDF.sourceEntries);
    expect(result.comments).toHaveLength(ANNOTATED_PDF.commentCount);
    expect(result.skipped).toHaveLength(ANNOTATED_PDF.skipped.length);
    expect(result.sourceEntries).toBe(result.comments.length + result.skipped.length);
  });

  it("lists the Square with text as skipped, never as a comment, and ignores Popup and Link", async () => {
    // The fixture holds 5 annotations, plus a Popup and a Link that are not source entries.
    const result = await parseAnnotatedPdf(load(ANNOTATED_PDF.file));
    expect(ANNOTATED_PDF.annotations).toHaveLength(5);
    expect(result.sourceEntries).toBe(ANNOTATED_PDF.annotations.length);
    const square = ANNOTATED_PDF.annotations.find((a) => a.subtype === "Square");
    expect(square?.contents).toBeTruthy();
    expect(result.comments.map((c) => c.originalText)).not.toContain(square?.contents);
    expect(result.skipped).toContainEqual({
      anchor: expect.objectContaining({ kind: "pdf", page: square?.page }),
      reason: "unsupportedAnnotation",
    });
  });

  it("lists every annotation that is not text, note or highlight as unsupported, text or not", async () => {
    const subtypes = ["Square", "Circle", "Line", "Polygon", "Ink", "Stamp", "Widget"];
    const bytes = await pdfWithAnnotations([
      ...subtypes.flatMap((subtype) => [{ subtype, contents: "note on a shape" }, { subtype }]),
      { subtype: "Text", contents: "a real note" },
      { subtype: "Popup" },
      { subtype: "Link" },
    ]);
    const result = await parseAnnotatedPdf(bytes);
    expect(result.sourceEntries).toBe(subtypes.length * 2 + 1);
    expect(result.comments.map((c) => c.originalText)).toEqual(["a real note"]);
    expect(result.skipped).toHaveLength(subtypes.length * 2);
    expect(new Set(result.skipped.map((s) => s.reason))).toEqual(
      new Set(["unsupportedAnnotation"]),
    );
  });

  it("turns a Highlight with text into a comment", async () => {
    const result = await parseAnnotatedPdf(load(ANNOTATED_PDF.file));
    const highlight = ANNOTATED_PDF.annotations.find(
      (a) => a.subtype === "Highlight" && a.contents !== null,
    );
    expect(result.comments.map((c) => c.originalText)).toContain(highlight?.contents);
  });

  it("flags each skipped annotation on its page with its reason", async () => {
    const result = await parseAnnotatedPdf(load(ANNOTATED_PDF.file));
    expect(result.skipped).toHaveLength(ANNOTATED_PDF.skipped.length);
    ANNOTATED_PDF.skipped.forEach((expected, i) => {
      expect(result.skipped[i]?.reason).toBe(REASON[expected.reason]);
      expect(result.skipped[i]?.anchor).toMatchObject({ kind: "pdf", page: expected.page });
    });
  });

  it("keeps accented text and authors, with page and an approximate rectangle", async () => {
    const result = await parseAnnotatedPdf(load(ANNOTATED_PDF.file));
    expect(result.comments).toHaveLength(ANNOTATED_PDF.comments.length);
    ANNOTATED_PDF.comments.forEach((expected, i) => {
      const comment = result.comments[i];
      expect(comment?.originalText).toBe(expected.contents);
      expect(comment?.author).toBe(expected.author);
      const anchor = comment?.anchor;
      if (anchor?.kind !== "pdf") throw new Error("expected a pdf anchor");
      expect(anchor.page).toBe(expected.page);
      expect(anchor.rect).toHaveLength(4);
      // pdf.js adjusts the rectangle of a Text annotation by a couple of units.
      expected.rect.forEach((value, k) => {
        expect(Math.abs((anchor.rect[k] ?? Number.NaN) - value)).toBeLessThanOrEqual(5);
      });
    });
  });

  it("removes control characters from the annotation author", async () => {
    const bytes = await pdfWithAnnotations([
      { subtype: "Text", author: "J\u0000M\u0007D", contents: "A note" },
    ]);
    const result = await parseAnnotatedPdf(bytes);
    expect(result.comments[0]?.author).toBe("JMD");
  });

  it("refuses a file that is not a PDF", async () => {
    await expect(parseAnnotatedPdf(strToU8("not a pdf"))).rejects.toMatchObject({
      code: "unsupportedFormat",
    });
  });
});

describe("BCF archive", () => {
  const result = parseBcf(load(BCF_21.file));
  const topicOf = (guid: string): CommentDraft => {
    const found = result.comments.find((c) => c.anchor.kind === "bcf" && c.anchor.topic === guid);
    if (!found) throw new Error(`topic ${guid} not extracted`);
    return found;
  };

  it("reconciles 6 topics into 5 comments and 1 skipped topic", () => {
    expect(result.sourceEntries).toBe(BCF_21.sourceEntries);
    expect(result.comments).toHaveLength(BCF_21.commentCount);
    expect(result.skipped).toHaveLength(1);
    expect(result.sourceEntries).toBe(result.comments.length + result.skipped.length);
  });

  it("reports the topic without text by its GUID", () => {
    expect(result.skipped).toEqual(
      BCF_21.skipped.map((s) => ({
        anchor: { kind: "bcf", topic: s.guid },
        reason: REASON[s.reason],
      })),
    );
  });

  it.each(BCF_21.kept)("extracts the metadata of topic $guid ($kind)", (expected) => {
    const comment = topicOf(expected.guid);
    expect(comment.bcf?.status).toBe(expected.status);
    expect(comment.bcf?.type).toBe(expected.type);
    expect(comment.bcf?.modelFile).toBe(expected.modelFile);
    expect(comment.bcf?.elementIds).toEqual(expected.ifcGuids);
    const fixture = BCF_TOPICS_21.find((t) => t.guid === expected.guid);
    expect(comment.author).toBe(fixture?.creationAuthor);
  });

  it.each(BCF_21.kept)("keeps the snapshot of topic $guid only when it is an image", (expected) => {
    const snapshot = topicOf(expected.guid).bcf?.snapshot;
    if (expected.hasValidSnapshot) {
      expect(snapshot?.contentType).toBe("image/png");
      expect([...(snapshot?.bytes.slice(0, 8) ?? [])]).toEqual(PNG_SIGNATURE);
    } else {
      expect(snapshot).toBeNull();
    }
  });

  it.each(BCF_21.kept)(
    "builds the text of topic $guid from title, description and thread",
    (expected) => {
      const text = topicOf(expected.guid).originalText;
      expect(text.startsWith(expected.title)).toBe(true);
      if (expected.description !== null) expect(text).toContain(expected.description);

      const fixture = BCF_TOPICS_21.find((t) => t.guid === expected.guid);
      const byGuid = new Map(fixture?.comments.map((c) => [c.guid, c.text]));
      const positions = expected.commentOrderByDate.map((guid) => {
        const threadText = byGuid.get(guid) ?? "";
        expect(text).toContain(threadText);
        return text.indexOf(threadText);
      });
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
      if (expected.description !== null && positions[0] !== undefined)
        expect(text.indexOf(expected.description)).toBeLessThan(positions[0]);
    },
  );

  it("orders the thread of the first topic by date, not by file order", () => {
    const first = BCF_21.kept[0];
    if (!first) throw new Error("no kept topic");
    expect(first.commentOrderByDate).not.toEqual(BCF_TOPICS_21[0]?.comments.map((c) => c.guid));
  });
});

describe("BCF control characters", () => {
  it("removes control characters from the metadata, identifiers and author of a topic", () => {
    const markup = [
      "<Markup><Header><File><Filename>mod\u0000el.i\u0007fc</Filename></File></Header>",
      '<Topic Guid="g\u0000uid" TopicType="Is\u0007sue" TopicStatus="Op\u0000en">',
      "<Title>Title</Title><CreationAuthor>a\u0000l@example.org</CreationAuthor></Topic>",
      "<Viewpoints><Viewpoint>vp.bcfv</Viewpoint></Viewpoints></Markup>",
    ].join("");
    const viewpoint =
      '<VisualizationInfo><Components><Selection><Component IfcGuid="1\u0000A\u0007B"/>' +
      "</Selection></Components></VisualizationInfo>";
    const archive = zipSync({
      "bcf.version": strToU8('<Version VersionId="2.1"/>'),
      "g/markup.bcf": strToU8(markup),
      "g/vp.bcfv": strToU8(viewpoint),
    });
    const [comment] = parseBcf(archive).comments;
    expect(comment?.anchor).toEqual({ kind: "bcf", topic: "guid" });
    expect(comment?.author).toBe("al@example.org");
    expect(comment?.bcf).toMatchObject({
      status: "Open",
      type: "Issue",
      modelFile: "model.ifc",
      elementIds: ["1AB"],
    });
  });
});

describe("BCF refusals", () => {
  it("asks for a 2.1 export when the archive is BCF 3.0", () => {
    expect(codeOf(() => parseBcf(load(BCF_30.file)))).toBe("bcfVersion");
  });

  it("rejects an archive with an entry that leaves the archive", () => {
    expect(codeOf(() => parseBcf(load(BCF_TRAVERSAL.file)))).toBe("unsafeArchive");
  });

  it.each(["../x", "a/../../x", "/etc/passwd", "C:/x", "a\\b"])(
    "isSafeEntryPath rejects %j",
    (path) => {
      expect(isSafeEntryPath(path)).toBe(false);
    },
  );

  it("isSafeEntryPath accepts a regular entry", () => {
    expect(isSafeEntryPath("abc/markup.bcf")).toBe(true);
  });

  const VERSION_21 = strToU8('<?xml version="1.0"?><Version VersionId="2.1"/>');

  it("rejects an archive with more entries than the limit", () => {
    const files: Record<string, Uint8Array> = { "bcf.version": VERSION_21 };
    for (let i = 0; i <= BCF_LIMITS.maxEntries; i++) files[`f${i}.txt`] = strToU8("x");
    expect(codeOf(() => parseBcf(zipSync(files)))).toBe("archiveTooLarge");
  });

  it("rejects an archive with an entry declared over the per-entry cap", () => {
    const archive = zipSync({ "bcf.version": VERSION_21, "g/big.bin": strToU8("x") });
    expect(codeOf(() => parseBcf(declareSizes(archive, BCF_LIMITS.maxEntryBytes + 1)))).toBe(
      "archiveTooLarge",
    );
  });

  it("rejects an archive whose declared sizes exceed the total cap", () => {
    const files: Record<string, Uint8Array> = { "bcf.version": VERSION_21 };
    const count = Math.ceil(BCF_LIMITS.maxTotalBytes / BCF_LIMITS.maxEntryBytes) + 1;
    for (let i = 0; i < count; i++) files[`f${i}.bin`] = strToU8("x");
    const archive = declareSizes(zipSync(files), BCF_LIMITS.maxEntryBytes);
    expect(codeOf(() => parseBcf(archive))).toBe("archiveTooLarge");
  });

  it("rejects a markup file that declares a DOCTYPE with an external entity", () => {
    const xxe =
      '<?xml version="1.0"?><!DOCTYPE Markup [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>' +
      '<Markup><Topic Guid="g"><Title>&xxe;</Title></Topic></Markup>';
    const archive = zipSync({
      "bcf.version": VERSION_21,
      "g/markup.bcf": strToU8(xxe),
    });
    expect(codeOf(() => parseBcf(archive))).toBe("invalidBcf");
  });

  it("rejects bytes that are not a zip", () => {
    expect(codeOf(() => parseBcf(strToU8("plain text, not an archive")))).toBe("unsupportedFormat");
  });

  it("refuses a 2.1 archive whose bcf.version is missing", () => {
    const markup = '<Markup><Topic Guid="g"><Title>t</Title></Topic></Markup>';
    const archive = zipSync({ "g/markup.bcf": strToU8(markup) });
    expect(codeOf(() => parseBcf(archive))).toBe("bcfVersion");
  });
});

describe("anchorQuote", () => {
  const item = (str: string, x: number, y: number) => ({ str, transform: [1, 0, 0, 1, x, y] });
  const page = [
    item("Titre", 50, 800),
    item("second mot", 120, 500),
    item("premier mot", 50, 500),
    item("ligne suivante", 50, 486),
    item("loin", 50, 300),
  ];

  it("keeps the highlighted lines only, top to bottom and left to right", () => {
    expect(anchorQuote(page, [40, 495, 200, 510], true)).toBe("premier mot second mot");
  });

  it("keeps the lines beside a margin note, whatever their horizontal position", () => {
    expect(anchorQuote(page, [500, 490, 560, 505], false)).toBe(
      "premier mot second mot ligne suivante",
    );
  });

  it("returns an empty quote when no text is near, and caps a long one", () => {
    expect(anchorQuote(page, [500, 100, 560, 120], false)).toBe("");
    const long = [item("x".repeat(2000), 50, 500)];
    expect(anchorQuote(long, [0, 490, 600, 510], true)).toHaveLength(MAX_ANCHOR_QUOTE_CHARS);
  });
});

describe("review sheet with a title block above its headers (audit lot 4)", () => {
  /** A merged title, a line of the title block in two cells, a blank row, then the headers. */
  const titled = async (block = true) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Visa");
    sheet.addRow(["Fiche d'observations"]);
    sheet.mergeCells("A1:D1");
    if (block) {
      sheet.addRow(["Projet", "Tour fabriquée"]);
      sheet.addRow([]);
    }
    sheet.addRow(["N°", "Document", "Observation du MOE", "Auteur"]);
    sheet.addRow([1, "CVC-PLN-001", "Débit à justifier.", "MOE"]);
    sheet.addRow([2, "CVC-PLN-001", "Trappe d'accès à prévoir.", "MOE"]);
    return new Uint8Array(await workbook.xlsx.writeBuffer());
  };

  it("skips a merged title, as the reply sheet does", async () => {
    const [sheet] = await previewSheets(await titled(false));
    expect(sheet?.headerRow).toBe(2);
    expect(sheet?.columns.map((c) => c.header)).toEqual([
      "N°",
      "Document",
      "Observation du MOE",
      "Auteur",
    ]);
    const read = await parseReviewSheet(await titled(false), "Visa", { comment: "C" });
    expect([read.sourceEntries, read.comments.length]).toEqual([2, 2]);
  });

  it("lists the first rows so that a person picks the header row, and starts from the one naming the remarks", async () => {
    const [sheet] = await previewSheets(await titled());
    // The detection stops on the line of the title block: two cells, no merge.
    expect(sheet?.headerRow).toBe(2);
    expect(sheet?.rows?.map((r) => r.row)).toEqual([1, 2, 4, 5, 6]);
    expect(startingHeaderRow(sheet)).toBe(4);
    expect(columnsAt(sheet, 4).map((c) => c.letter)).toEqual(["A", "B", "C", "D"]);
    expect(withHeaderRow(sheet as SheetPreview, 4).columns[2]?.header).toBe("Observation du MOE");
    // A title in a single cell, not merged, is detected as the header row and passed over.
    const workbook = new ExcelJS.Workbook();
    const single = workbook.addWorksheet("Visa");
    single.addRow(["Fiche d'observations"]);
    single.addRow(["N°", "Observation du MOE"]);
    single.addRow([1, "Débit à justifier."]);
    const [loose] = await previewSheets(new Uint8Array(await workbook.xlsx.writeBuffer()));
    expect([loose?.headerRow, startingHeaderRow(loose)]).toEqual([1, 2]);
    // A sheet whose detected row names the remarks starts from it.
    const [plain] = await previewSheets(await titled(false));
    expect(startingHeaderRow(plain)).toBe(2);
  });

  it("reads the remarks under the chosen header row and counts only those rows", async () => {
    const bytes = await titled();
    // Without the choice, the header row itself is counted and read as a remark.
    const detected = await parseReviewSheet(bytes, "Visa", { comment: "C" });
    expect(detected.sourceEntries).toBe(3);
    expect(detected.comments[0]?.originalText).toBe("Observation du MOE");
    const chosen = await parseReviewSheet(bytes, "Visa", { comment: "C", author: "D" }, 4);
    expect(chosen.sourceEntries).toBe(2);
    expect(chosen.comments.map((c) => [c.originalText, c.author, c.anchor])).toEqual([
      ["Débit à justifier.", "MOE", { kind: "cell", sheet: "Visa", cell: "C5" }],
      ["Trappe d'accès à prévoir.", "MOE", { kind: "cell", sheet: "Visa", cell: "C6" }],
    ]);
  });
});
