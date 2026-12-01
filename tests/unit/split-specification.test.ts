import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DOCX_BLOCK_CAP,
  type FragmentDraft,
  ImportError,
  splitSpecification,
} from "@/lib/specification/split";
import {
  CCTP_NUMBERED,
  CCTP_NUMBERED_PARAGRAPHS_DOCX,
  CCTP_PLAIN_DOCX,
  CCTP_PLAIN_PDF,
  CCTP_STYLES_DOCX,
  LEGACY_DOC,
  SCAN_PDF,
} from "../fixtures/expected";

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
