import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { MAX_OFFICE_ENTRIES, officeExpandedLimit } from "@/lib/office-memory";
import {
  capLines,
  cutLine,
  DOCX_BLOCK_CAP,
  FRAGMENT_CAP,
  type FragmentDraft,
  ImportError,
  partsOf,
  splitSpecification,
} from "@/lib/specification/split";
import {
  CCTP_NUMBERED,
  CCTP_NUMBERED_PARAGRAPHS_DOCX,
  CCTP_PLAIN_DOCX,
  CCTP_PLAIN_PDF,
  CCTP_STYLES_DOCX,
  CCTP_TOC_PDF,
  LEGACY_DOC,
  SCAN_PDF,
} from "../fixtures/expected";
import { declareSizes } from "../fixtures/zip";

const load = (name: string): Uint8Array =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );

type Numbered = { number: string; title: string };

const headingLine = (s: Numbered) => `${s.number} ${s.title}`;

/** Heading lines from the root down to `target`: the sections whose number is a prefix of it. */
function pathOf(all: readonly Numbered[], target: Numbered): string[] {
  const parts = target.number.split(".");
  return all
    .filter((s) => {
      const own = s.number.split(".");
      return own.length <= parts.length && own.every((p, i) => p === parts[i]);
    })
    .map(headingLine);
}

async function refusal(bytes: Uint8Array): Promise<unknown> {
  return splitSpecification(bytes).then(
    () => null,
    (error: unknown) => error,
  );
}

describe("splitSpecification, numbered PDF", () => {
  const pairs = CCTP_NUMBERED.sections.flatMap((section) =>
    section.segments.map((segment, index) => ({ section, segment, index })),
  );

  it("gives one fragment per (section, page) pair, in order", async () => {
    const fragments = await splitSpecification(load(CCTP_NUMBERED.file));
    expect(fragments).toHaveLength(pairs.length);
    pairs.forEach(({ section, segment, index }, i) => {
      const fragment = fragments[i] as FragmentDraft;
      expect(fragment.article).toBe(section.number);
      expect(fragment.page).toBe(segment.page);
      expect(fragment.sectionPath).toEqual(pathOf(CCTP_NUMBERED.sections, section));
      for (const line of segment.body) expect(fragment.text).toContain(line);
      if (index === 0) expect(fragment.text.startsWith(headingLine(section))).toBe(true);
      else expect(fragment.text).not.toContain(headingLine(section));
    });
  });

  it("splits the section that spans two pages into two fragments", async () => {
    const { number, pages } = CCTP_NUMBERED.sectionAcrossPages;
    const fragments = (await splitSpecification(load(CCTP_NUMBERED.file))).filter(
      (f) => f.article === number,
    );
    expect(fragments.map((f) => f.page)).toEqual([...pages]);
    expect(fragments[1]?.sectionPath).toEqual(fragments[0]?.sectionPath);
  });

  it("keeps every trap line as body text of the expected section and page", async () => {
    const fragments = await splitSpecification(load(CCTP_NUMBERED.file));
    for (const trap of CCTP_NUMBERED.traps) {
      const owner = fragments.find((f) => f.article === trap.section && f.page === trap.page);
      expect(owner?.text).toContain(trap.text);
      for (const fragment of fragments) {
        expect(fragment.sectionPath.at(-1)).not.toBe(trap.text);
        expect(fragment.text.startsWith(trap.text)).toBe(false);
      }
      // No other fragment holds the trap line, and the deepest heading is not the trap itself.
      expect(fragments.filter((f) => f.text.includes(trap.text))).toHaveLength(1);
    }
  });

  it("numbers the headings found as the declared headings, no more", async () => {
    const fragments = await splitSpecification(load(CCTP_NUMBERED.file));
    const articles = [...new Set(fragments.map((f) => f.article))];
    expect(articles).toEqual(CCTP_NUMBERED.headings.map((h) => h.number));
  });
});

describe("splitSpecification, PDF with a table of contents and a running header and footer", () => {
  const headings = CCTP_TOC_PDF.sections.map(headingLine);

  it("takes articles and section paths from the body headings, never from a table of contents line", async () => {
    const fragments = await splitSpecification(load(CCTP_TOC_PDF.file));
    const articles = [...new Set(fragments.map((f) => f.article))].filter((a) => a !== null);
    expect(articles).toEqual(CCTP_TOC_PDF.sections.map((s) => s.number));
    for (const fragment of fragments) {
      for (const title of fragment.sectionPath) expect(headings).toContain(title);
    }
    for (const section of CCTP_TOC_PDF.sections) {
      const own = fragments.filter((f) => f.article === section.number);
      expect(own.map((f) => f.page)).toEqual([section.page]);
      expect(own[0]?.sectionPath).toEqual(pathOf(CCTP_TOC_PDF.sections, section));
      expect(own[0]?.text.startsWith(headingLine(section))).toBe(true);
      for (const line of section.body) expect(own[0]?.text).toContain(line);
    }
  });

  it("keeps the table of contents as body text with no article", async () => {
    const fragments = await splitSpecification(load(CCTP_TOC_PDF.file));
    const toc = fragments.filter((f) => f.page === 1);
    expect(toc).toHaveLength(1);
    expect(toc[0]?.article).toBeNull();
    expect(toc[0]?.sectionPath).toEqual([]);
    expect(toc[0]?.text).toContain(CCTP_TOC_PDF.tocTitle);
  });

  it("drops the running header and footer lines of every page", async () => {
    const fragments = await splitSpecification(load(CCTP_TOC_PDF.file));
    for (const fragment of fragments) {
      expect(fragment.text).not.toContain(CCTP_TOC_PDF.runningHeader);
      expect(fragment.text).not.toMatch(/Page \d\/\d/);
    }
  });
});

describe("splitSpecification, PDF without numbered headings", () => {
  it("falls back to one fragment per page", async () => {
    const fragments = await splitSpecification(load(CCTP_PLAIN_PDF.file));
    expect(fragments).toHaveLength(CCTP_PLAIN_PDF.pageCount);
    CCTP_PLAIN_PDF.pages.forEach((lines, i) => {
      const fragment = fragments[i] as FragmentDraft;
      expect(fragment.page).toBe(i + 1);
      expect(fragment.sectionPath).toEqual([]);
      expect(fragment.article).toBeNull();
      for (const line of lines) expect(fragment.text).toContain(line);
    });
  });
});

describe("splitSpecification, .docx with heading styles", () => {
  it("builds one fragment per heading with its path, no page and no article", async () => {
    const sections = CCTP_STYLES_DOCX.sections;
    const fragments = await splitSpecification(load(CCTP_STYLES_DOCX.file));
    expect(fragments).toHaveLength(sections.length);
    sections.forEach((section, i) => {
      const fragment = fragments[i] as FragmentDraft;
      expect(section.path).toHaveLength(section.level);
      expect(fragment.sectionPath).toEqual(section.path);
      expect(fragment.page).toBeNull();
      expect(fragment.article).toBeNull();
      expect(fragment.text.startsWith(section.title)).toBe(true);
      for (const line of section.body) expect(fragment.text).toContain(line);
    });
  });

  it("keeps the table text in the fragment of the section that holds the table", async () => {
    const fragments = await splitSpecification(load(CCTP_STYLES_DOCX.file));
    let checked = 0;
    for (const section of CCTP_STYLES_DOCX.sections) {
      const table = "table" in section ? section.table : undefined;
      if (!table) continue;
      const fragment = fragments.find((f) => f.sectionPath.join("/") === section.path.join("/"));
      for (const cell of table.flat()) expect(fragment?.text).toContain(cell);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("splitSpecification, .docx with numbered paragraphs", () => {
  it("builds sections from the numbers in the paragraph text", async () => {
    const sections = CCTP_NUMBERED_PARAGRAPHS_DOCX.sections;
    const fragments = await splitSpecification(load(CCTP_NUMBERED_PARAGRAPHS_DOCX.file));
    expect(fragments).toHaveLength(sections.length);
    sections.forEach((section, i) => {
      const fragment = fragments[i] as FragmentDraft;
      expect(fragment.article).toBe(section.number);
      expect(fragment.page).toBeNull();
      expect(fragment.sectionPath).toEqual(pathOf(sections, section));
      expect(fragment.text.startsWith(headingLine(section))).toBe(true);
      for (const line of section.body) expect(fragment.text).toContain(line);
    });
  });
});

describe("splitSpecification, .docx without any heading", () => {
  it("falls back to capped blocks of paragraphs", async () => {
    const fragments = await splitSpecification(load(CCTP_PLAIN_DOCX.file));
    expect(fragments.length).toBeGreaterThan(1);
    for (const fragment of fragments) {
      const lines = fragment.text.split("\n");
      expect(fragment.text.length <= DOCX_BLOCK_CAP || lines.length === 1).toBe(true);
      expect(fragment.page).toBeNull();
      expect(fragment.sectionPath).toEqual([]);
      expect(fragment.article).toBeNull();
    }
    const joined = fragments.flatMap((f) => f.text.split("\n"));
    expect(joined).toEqual(CCTP_PLAIN_DOCX.paragraphs.map((p) => p.normalize("NFC")));
    expect(joined).toHaveLength(CCTP_PLAIN_DOCX.paragraphCount);
  });
});

describe("splitSpecification, refusals", () => {
  it("refuses a PDF without a text layer", async () => {
    const error = await refusal(load(SCAN_PDF.file));
    expect(error).toBeInstanceOf(ImportError);
    expect((error as ImportError).code).toBe("pdfWithoutText");
  });

  it("refuses the legacy Word format", async () => {
    const bytes = load(LEGACY_DOC.file);
    expect(Buffer.from(bytes.subarray(0, 8)).toString("hex")).toBe(LEGACY_DOC.signatureHex);
    const error = await refusal(bytes);
    expect(error).toBeInstanceOf(ImportError);
    expect((error as ImportError).code).toBe("legacyWordFormat");
  });

  it("refuses bytes of an unknown format", async () => {
    const error = await refusal(Uint8Array.from({ length: 64 }, (_, i) => (i * 7 + 1) % 256));
    expect(error).toBeInstanceOf(ImportError);
    expect((error as ImportError).code).toBe("unsupportedFormat");
  });
});

describe("splitSpecification, invariants of every split", () => {
  const files = [
    CCTP_NUMBERED.file,
    CCTP_PLAIN_PDF.file,
    CCTP_STYLES_DOCX.file,
    CCTP_NUMBERED_PARAGRAPHS_DOCX.file,
    CCTP_PLAIN_DOCX.file,
  ];

  it.each(files)("%s: ordinals are 0..n-1, texts are NFC and non-empty", async (file) => {
    const fragments = await splitSpecification(load(file));
    expect(fragments.map((f) => f.ordinal)).toEqual(fragments.map((_, i) => i));
    for (const fragment of fragments) {
      expect(fragment.text.length).toBeGreaterThan(0);
      expect(fragment.text).toBe(fragment.text.normalize("NFC"));
    }
  });
});

describe("splitSpecification, control characters in .docx headings", () => {
  // The docx library drops control characters itself, so they are written into the XML afterwards.
  async function docxWithRawHeadings(): Promise<Uint8Array> {
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ text: "GainesA", heading: HeadingLevel.HEADING_1 }),
            new Paragraph("Body text of the section."),
            new Paragraph({ text: "RaccordsB", heading: HeadingLevel.HEADING_2 }),
            new Paragraph("Body text of the subsection."),
          ],
        },
      ],
    });
    const files = unzipSync(new Uint8Array(await Packer.toBuffer(doc)));
    const xml = strFromU8(files["word/document.xml"] as Uint8Array)
      .replace("GainesA", "Gai\u0007nes\u0007")
      .replace("RaccordsB", "Ra\u0007cc\u0007ords");
    return zipSync({ ...files, "word/document.xml": strToU8(xml) });
  }

  it("removes them from the heading titles that form the section path", async () => {
    const fragments = await splitSpecification(await docxWithRawHeadings());
    expect(fragments.map((f) => f.sectionPath)).toEqual([["Gaines"], ["Gaines", "Raccords"]]);
  });
});

describe("splitSpecification, .docx expansion limits", () => {
  const docx = load(CCTP_STYLES_DOCX.file);
  const extra = (count: number): Record<string, Uint8Array> =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`extra/${i}.bin`, strToU8("x")]));

  const archives: [string, () => Uint8Array][] = [
    ["an entry declared over the memory cap", () => declareSizes(docx, officeExpandedLimit() + 1)],
    [
      "entries each under the cap, declared over it together",
      () =>
        declareSizes(
          zipSync({ ...unzipSync(docx), ...extra(2) }),
          Math.ceil(officeExpandedLimit() / 2),
        ),
    ],
    [
      "more entries than the cap",
      () => zipSync({ ...unzipSync(docx), ...extra(MAX_OFFICE_ENTRIES) }),
    ],
  ];

  it.each(archives)("refuses a document with %s, before reading it", async (_label, build) => {
    const error = await refusal(build());
    expect(error).toBeInstanceOf(ImportError);
    expect((error as ImportError).code).toBe("officeFileTooLarge");
  });
});

describe("splitSpecification, long sections and line breaks", () => {
  // Invented text: a sentence of about 80 characters repeated into a long section.
  const sentence = (i: number) =>
    `Phrase ${i} du texte inventé, sans autre objet que la longueur. `;
  const long = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => sentence(from + i))
      .join("")
      .trim();

  it("cuts a long section at line ends into fragments that keep its path, in order", async () => {
    const body = Array.from({ length: 60 }, (_, i) => new Paragraph(long(i * 3, 3)));
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ text: "Gaines inventées", heading: HeadingLevel.HEADING_1 }),
            ...body,
            new Paragraph({ text: "Raccords inventés", heading: HeadingLevel.HEADING_1 }),
            new Paragraph("Texte court."),
          ],
        },
      ],
    });
    const fragments = await splitSpecification(new Uint8Array(await Packer.toBuffer(doc)));
    const first = fragments.filter((f) => f.sectionPath[0] === "Gaines inventées");
    expect(first.length).toBeGreaterThan(5);
    for (const f of fragments) expect(f.text.length).toBeLessThanOrEqual(FRAGMENT_CAP);
    expect(fragments.map((f) => f.ordinal)).toEqual(fragments.map((_, i) => i));
    expect(first[0]?.text.startsWith("Gaines inventées\n")).toBe(true);
    const lines = first.flatMap((f) => f.text.split("\n"));
    expect(lines).toEqual([
      "Gaines inventées",
      ...Array.from({ length: 60 }, (_, i) => long(i * 3, 3)),
    ]);
    expect(fragments.at(-1)?.sectionPath).toEqual(["Raccords inventés"]);
  });

  it("ends a line at a line break inside a paragraph, and cuts an overlong paragraph", async () => {
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ text: "Évacuations", heading: HeadingLevel.HEADING_1 }),
            new Paragraph({
              children: [
                new TextRun("Première ligne"),
                new TextRun({ text: "Deuxième ligne", break: 1 }),
              ],
            }),
            new Paragraph(long(0, 80)),
          ],
        },
      ],
    });
    const fragments = await splitSpecification(new Uint8Array(await Packer.toBuffer(doc)));
    const lines = fragments.flatMap((f) => f.text.split("\n"));
    expect(lines.slice(0, 3)).toEqual(["Évacuations", "Première ligne", "Deuxième ligne"]);
    for (const f of fragments) expect(f.text.length).toBeLessThanOrEqual(FRAGMENT_CAP);
    // The overlong paragraph is cut at sentence ends: nothing but the spaces at a cut is lost.
    expect(lines.slice(3).join(" ")).toBe(long(0, 80));
    for (const line of lines.slice(3)) expect(line.endsWith(".")).toBe(true);
  });
});

describe("cutLine and capLines", () => {
  it("keeps a line within the cap whole", () => {
    expect(cutLine("Texte court.", 50)).toEqual(["Texte court."]);
  });

  it("cuts at a sentence end, else at a space, else at the cap", () => {
    expect(cutLine("Un deux trois. Quatre cinq six sept huit.", 20)).toEqual([
      "Un deux trois.",
      "Quatre cinq six sept",
      "huit.",
    ]);
    expect(cutLine("a".repeat(25), 10)).toEqual(["a".repeat(10), "a".repeat(10), "a".repeat(5)]);
  });

  it("never cuts after a digit, so a grouped number and its unit stay whole", () => {
    const line = `Débit ${"x ".repeat(996)}1 200 m3/h`;
    const pieces = cutLine(line, 2000);
    expect(pieces.some((p) => p.endsWith("1 200 m3/h"))).toBe(true);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(2000);
  });

  it("never splits a surrogate pair", () => {
    const pieces = cutLine(`${"a".repeat(9)}😀b`, 10);
    expect(pieces).toEqual(["a".repeat(9), "😀b"]);
  });

  it("groups lines in order within the cap, an overlong line alone", () => {
    expect(capLines(["aaaa", "bbbb", "cccc", "d".repeat(12), "e"], 10)).toEqual([
      "aaaa\nbbbb",
      "cccc",
      "d".repeat(12),
      "e",
    ]);
  });
});

describe("partsOf", () => {
  const core = (text: string) => text.replace(/[ \t\r\n]+/g, "");

  it("cuts a stored fragment into parts within the cap that give back its text", () => {
    const text = Array.from(
      { length: 80 },
      (_, i) => `Ligne ${i} : débit 1\u00a0200 m3/h, texte inventé pour la longueur du test.`,
    ).join("\n");
    const parts = partsOf(text, 500);
    expect(parts.length).toBeGreaterThan(5);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(500);
    expect(core(parts.join(""))).toBe(core(text));
  });

  it("cuts a single long line, keeping every character but the spaces at a cut", () => {
    const text = "Phrase inventée sans retour à la ligne. ".repeat(100).trim();
    const parts = partsOf(text, 300);
    expect(parts.length).toBeGreaterThan(10);
    expect(core(parts.join(""))).toBe(core(text));
  });
});
