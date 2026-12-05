// R21: the tag pattern, the reading of a drawing's text layer and of its scanned page by the local
// OCR, and the counted reconciliation, on the fabricated drawing of tests/fixtures/tags.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { findTags, type TagPattern, tagPatternSchema, tagRegex } from "@/lib/tags/pattern";
import {
  localTileReader,
  readDrawingTags,
  TAG_ENGINE,
  textSegments,
  tilesOf,
} from "@/lib/tags/read.server";
import { reconcile } from "@/lib/tags/reconcile";
import { TAGS_FIXTURE } from "../fixtures/tags";

const PATTERN: TagPattern = {
  ...TAGS_FIXTURE.pattern,
  prefixes: [...TAGS_FIXTURE.pattern.prefixes],
  separators: [...TAGS_FIXTURE.pattern.separators],
};
const BYTES = new Uint8Array(
  readFileSync(join(import.meta.dirname, "../fixtures/files", TAGS_FIXTURE.file)),
);
const tags = (text: string, pattern = PATTERN) => findTags(text, pattern).map((m) => m.tag);

describe("tag pattern", () => {
  it("finds tags written with any listed separator and shows them with the first one", () => {
    expect(tags("CTA-01, cta 02 et VEX-10.")).toEqual(["CTA-01", "CTA-02", "VEX-10"]);
    expect(tags("CTA01", { ...PATTERN, separators: ["-", ""] })).toEqual(["CTA-01"]);
    expect(tags("CTA-01A", { ...PATTERN, suffixLetters: 1 })).toEqual(["CTA-01A"]);
  });

  it("never matches inside a longer code", () => {
    expect(tags(TAGS_FIXTURE.decoys)).toEqual([]);
    expect(tags("XCTA-01 CTA-012 PLN-CTA-01 CTA-01-B CTA-01_2 CTA-01.3 VEX-1 CTA-01A")).toEqual([]);
    // A list of tags is still read, and a sentence may end on one.
    expect(tags("CTA-01/CTA-02; VEX-03. (DSF-04)")).toEqual([
      "CTA-01",
      "CTA-02",
      "VEX-03",
      "DSF-04",
    ]);
  });

  it("reads dash look-alikes as a hyphen, and never a folded non-Latin letter", () => {
    expect(tags("CTA\u201101, CTA\u201302 et CTA\u221203")).toEqual(["CTA-01", "CTA-02", "CTA-03"]);
    // The Kelvin sign and a long s fold to K and S under case-insensitive matching.
    expect(tags("\u212ATA-01 C\u017FA-02", { ...PATTERN, prefixes: ["KTA", "CSA"] })).toEqual([]);
  });

  it("prefers the longest prefix", () => {
    expect(tags("CTA 01", { ...PATTERN, prefixes: ["CT", "CTA"] })).toEqual(["CTA-01"]);
  });

  it("refuses a pattern a person could turn into a costly expression", () => {
    const parse = (over: object) => tagPatternSchema.safeParse({ ...PATTERN, ...over }).success;
    expect(parse({})).toBe(true);
    expect(parse({ prefixes: ["CTA|.*"] })).toBe(false);
    expect(parse({ prefixes: ["(A+)+"] })).toBe(false);
    expect(parse({ prefixes: ["CTA", "CTA"] })).toBe(false);
    expect(parse({ prefixes: Array.from({ length: 21 }, (_, i) => `P${i}`) })).toBe(false);
    expect(parse({ separators: ["+"] })).toBe(false);
    expect(parse({ digitsMin: 3, digitsMax: 2 })).toBe(false);
    expect(parse({ digitsMax: 7 })).toBe(false);
    expect(parse({ suffixLetters: 3 })).toBe(false);
  });

  it("matches in linear time on hostile text", () => {
    const widest = {
      prefixes: Array.from({ length: 20 }, (_, i) => `A${"A".repeat(i % 9)}`).filter(
        (p, i, all) => all.indexOf(p) === i,
      ),
      separators: ["-", " ", "_", ".", "/", ""],
      digitsMin: 1,
      digitsMax: 6,
      suffixLetters: 2,
    };
    const regex = tagRegex(widest);
    for (const hostile of ["A".repeat(200_000), "AAAA-1111".repeat(30_000), "A-".repeat(100_000)]) {
      const started = performance.now();
      [...hostile.matchAll(regex)];
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });
});

describe("text layer lines", () => {
  const item = (str: string, x: number, y: number, rotate = false) => ({
    str,
    width: str.length * 6,
    transform: rotate ? [0, 12, -12, 0, x, y] : [12, 0, 0, 12, x, y],
  });
  it("joins runs that touch, keeps a space for a gap, splits far-apart labels and lines", () => {
    const text = textSegments([
      item("-02", 118, 100),
      item("VEX", 100, 100),
      item("CTA", 300, 100.5),
      item("01", 325, 100),
      item("CTA", 800, 100),
      item("VEX-", 100, 50),
      item("07", 100, 36),
    ]).map((s) => s.text);
    expect(text).toContain("VEX-02");
    expect(text).toContain("CTA 01");
    // A prefix far along the same baseline is not joined to the number before it.
    expect(text.some((t) => t.includes("01 CTA"))).toBe(false);
    // A tag split over two lines is not read.
    expect(text.some((t) => t.includes("VEX-07") || t.includes("VEX- 07"))).toBe(false);
  });

  it("reads text drawn twice over itself once, and never joins runs drawn back over each other", () => {
    const bold = textSegments([item("CTA-01", 100, 100), item("CTA-01", 100.3, 100)]).map(
      (s) => s.text,
    );
    expect(bold).toEqual(["CTA-01"]);
    const back = textSegments([item("VEX-02", 100, 200), item("CTA-01", 80, 200)]).map(
      (s) => s.text,
    );
    expect(back.sort()).toEqual(["CTA-01", "VEX-02"]);
  });

  it("skips a run that cannot be placed on the page", () => {
    const odd = [
      { str: "CTA-01", width: 36, transform: [12, 0, 0, Infinity, 10, 10] },
      { str: "CTA-02", width: 36, transform: [12, 0, 0, 12, 2e6, 10] },
      { str: "CTA-03", width: 36, transform: [1e7, 0, 0, 1e7, 10, 10] },
    ];
    expect(textSegments(odd)).toEqual([]);
  });

  it("reads rotated text along its own direction, with its rectangle", () => {
    const [segment] = textSegments([item("CTA-03", 900, 300, true)]);
    expect(segment?.text).toBe("CTA-03");
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = segment?.rect(0, 6) ?? [];
    expect(x2 - x1).toBeLessThan(y2 - y1);
    expect(y1).toBeCloseTo(300, 0);
  });
});

describe("reading the fabricated drawing", () => {
  it("lists every page once and every planted tag with its page and position", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const tileReads: number[] = [];
    const reading = await readDrawingTags(BYTES, PATTERN, {
      mode: "auto",
      readTile: (bytes, page, box) => {
        tileReads.push(page);
        return localTileReader(bytes, page, box);
      },
    });
    // The OCR runs on this machine only: no request leaves it, and only pages without text go to it.
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    expect(new Set(tileReads)).toEqual(new Set([2, 3]));
    expect(TAG_ENGINE).toContain("tesseract");

    expect(reading.pages).toEqual([
      { page: 1, source: "text_layer", reason: null },
      { page: 2, source: "ocr", reason: null },
      { page: 3, source: "unreadable", reason: "no_text" },
    ]);
    const byTag = new Map(reading.occurrences.map((o) => [o.tag, o]));
    expect([...byTag.keys()].sort()).toEqual(
      ["CTA-01", "CTA-03", "CTA-05", "DSF-01", "VEX-02", "VEX-04", "VEX-09"].sort(),
    );
    expect(reading.occurrences).toHaveLength(7);
    // The reviewer's annotation is not the drawing's text.
    expect(byTag.has("CTA-08")).toBe(false);
    const near = (tag: string, [x, y]: readonly number[], source: string, page: number) => {
      const o = byTag.get(tag);
      expect(o?.source).toBe(source);
      expect(o?.page).toBe(page);
      const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = o?.rect ?? [];
      expect(x1).toBeLessThanOrEqual((x ?? 0) + 2);
      expect(x2).toBeGreaterThan(x ?? 0);
      expect(y1).toBeLessThanOrEqual((y ?? 0) + 4);
      expect(y2).toBeGreaterThan(y ?? 0);
    };
    for (const t of TAGS_FIXTURE.text) near(t.tag, t.at, "text_layer", 1);
    near(TAGS_FIXTURE.split.tag, TAGS_FIXTURE.split.at, "text_layer", 1);
    near(
      TAGS_FIXTURE.rotated.tag,
      [TAGS_FIXTURE.rotated.at[0] - 5, TAGS_FIXTURE.rotated.at[1] + 5],
      "text_layer",
      1,
    );
    near(
      TAGS_FIXTURE.scanned.tag,
      [TAGS_FIXTURE.scanned.at[0] + 5, TAGS_FIXTURE.scanned.at[1] + 5],
      "ocr",
      2,
    );
    expect(byTag.get("VEX-04")?.confidence).toBeGreaterThanOrEqual(60);
  }, 180_000);

  it("lists a page as unreadable when the OCR fails or its cap is reached", async () => {
    const failed = await readDrawingTags(BYTES, PATTERN, {
      mode: "auto",
      readTile: async () => {
        throw new Error("tesseract missing");
      },
    });
    expect(failed.pages.map((p) => p.reason)).toEqual([null, "ocr_failed", "ocr_failed"]);
    expect(failed.occurrences.every((o) => o.page === 1)).toBe(true);
    const capped = await readDrawingTags(BYTES, PATTERN, {
      mode: "ocr",
      budgetMs: -1,
      readTile: async () => [],
    });
    expect(capped.pages.map((p) => [p.source, p.reason])).toEqual([
      ["unreadable", "ocr_limit"],
      ["unreadable", "ocr_limit"],
      ["unreadable", "ocr_limit"],
    ]);
    expect(capped.occurrences).toEqual([]);
  });

  it("gives each OCR tag to the one tile that holds its centre, whole", async () => {
    // Words in PDF points; a tile reads what lies in it, a word cut by its edge loses the characters
    // past that edge (6 points each), as a scan cut there would.
    const words = [
      { text: "CTA-012", x: 1045, y: 400 }, // across the edge at 1080 of the middle tile
      { text: "VEX-04", x: 1000, y: 300 }, // whole in both overlapping tiles
    ];
    const k = 300 / 72;
    const readTile = async (_bytes: Uint8Array, _page: number, box: number[]) => {
      const [bx1 = 0, , bx2 = 0, by2 = 0] = box;
      return words.flatMap((w) => {
        const kept = [...w.text].filter((_, i) => w.x + 6 * i >= bx1 && w.x + 6 * (i + 1) <= bx2);
        if (kept.length === 0 || w.x < bx1) return [];
        return [
          {
            text: kept.join(""),
            confidence: 90,
            box: [(w.x - bx1) * k, (by2 - w.y - 12) * k, 6 * kept.length * k, 12 * k] as [
              number,
              number,
              number,
              number,
            ],
            line: "1.1.1",
          },
        ];
      });
    };
    const reading = await readDrawingTags(
      BYTES,
      { ...PATTERN, digitsMax: 3 },
      { mode: "ocr", readTile },
    );
    const page1 = reading.occurrences
      .filter((o) => o.page === 1)
      .map((o) => o.tag)
      .sort();
    expect(page1).toEqual(["CTA-012", "VEX-04"]);
  });

  it("tiles a page with overlaps wider than a tag, inside the rendering cap", () => {
    const tiles = tilesOf([0, 0, 1190.55, 841.89]);
    expect(tiles).toHaveLength(6);
    for (const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] of tiles) {
      expect(x2 - x1).toBeLessThanOrEqual(600);
      expect(y2 - y1).toBeLessThanOrEqual(600);
    }
    expect(Math.max(...tiles.map((t) => t[2] ?? 0))).toBeCloseTo(1190.55);
  });
});

describe("reconciliation", () => {
  it("partitions occurrences and equipment so that the counts add up", () => {
    const occurrence = (tag: string, page: number) => ({
      page,
      tag,
      found: tag,
      rect: [0, 0, 1, 1],
      source: "text_layer",
      confidence: null,
    });
    const listing = (tag: string, workPackageIds: string[]) => ({
      tag,
      source: "dpgf" as const,
      documentId: "d",
      label: "DPGF",
      page: 1,
      fragmentId: "f",
      passage: tag,
      workPackageIds,
    });
    const result = reconcile(
      [
        {
          documentId: "p1",
          label: "PLN-1 A",
          workPackageId: "cvc",
          reading: {
            id: "r",
            mode: "auto",
            createdAt: "",
            pages: [
              { page: 1, source: "text_layer", reason: null },
              { page: 2, source: "unreadable", reason: "no_text" },
            ],
            occurrences: [
              occurrence("CTA-01", 1),
              occurrence("DSF-01", 1),
              occurrence("VEX-09", 1),
              occurrence("VEX-03", 1),
            ],
          },
        },
        { documentId: "p2", label: "PLN-2 A", workPackageId: null, reading: null },
      ],
      [
        listing("CTA-01", ["cvc"]),
        listing("DSF-01", ["des"]),
        listing("VEX-03", []),
        listing("VEX-05", ["cvc"]),
      ],
    );
    const c = result.counts;
    expect(c).toMatchObject({
      occurrences: 4,
      matched: 2,
      misplaced: 1,
      extra: 1,
      equipment: 4,
      equipmentFound: 3,
      equipmentMissing: 1,
    });
    expect(c.matched + c.misplaced + c.extra).toBe(c.occurrences);
    expect(c.equipmentFound + c.equipmentMissing).toBe(c.equipment);
    expect(c.pagesText + c.pagesOcr + c.pagesUnreadable).toBe(c.pages);
    expect(result.misplaced.map((o) => [o.tag, o.page])).toEqual([["DSF-01", 1]]);
    expect(result.extra.map((o) => [o.tag, o.page])).toEqual([["VEX-09", 1]]);
    expect(result.missing.map((m) => m.tag)).toEqual(["VEX-05"]);
    expect(result.notRead.map((d) => d.documentId)).toEqual(["p2"]);
    expect(result.unreadable).toEqual([expect.objectContaining({ page: 2, reason: "no_text" })]);
  });
});
