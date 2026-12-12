import { describe, expect, it } from "vitest";
import { qdrantUrl, searchMode } from "@/lib/search/config";
import { fuse } from "@/lib/search/hybrid.server";
import { collectionFor } from "@/lib/search/index.server";
import {
  cells,
  decide,
  mcnemarOneSided,
  type Pair,
  withoutTopDocument,
} from "../../evals/lib/search-compare";

describe("fuse", () => {
  it("ranks by the sum of reciprocal ranks", () => {
    // b: 1/62 + 1/61 beats a: 1/61 alone and c: 1/62 alone.
    expect(
      fuse(
        [
          ["a", "b"],
          ["b", "c"],
        ],
        60,
      ),
    ).toEqual(["b", "a", "c"]);
  });

  it("breaks ties by best rank, then earlier list, then the id seen first", () => {
    expect(fuse([["x"], ["y"]], 60)).toEqual(["x", "y"]);
    expect(fuse([["y"], ["x"]], 60)).toEqual(["y", "x"]);
    expect(
      fuse(
        [
          ["p", "q"],
          ["q", "p"],
        ],
        60,
      ),
    ).toEqual(["p", "q"]);
    // Not by the id itself: ids are random uuids, different in two builds of one project.
    expect(
      fuse(
        [
          ["q", "p"],
          ["p", "q"],
        ],
        60,
      ),
    ).toEqual(["q", "p"]);
  });

  it("is a function of its lists", () => {
    const lists = [
      ["f1", "f2", "f3", "f4"],
      ["f4", "f5", "f1", "f6"],
    ];
    expect(fuse(lists)).toEqual(fuse(lists.map((l) => [...l])));
    expect(fuse([[], []])).toEqual([]);
  });
});

describe("search configuration", () => {
  it("defaults to full text and accepts only known modes", () => {
    expect(searchMode({})).toBe("full_text");
    expect(searchMode({ SEARCH_MODE: "hybrid" })).toBe("hybrid");
    expect(searchMode({ SEARCH_MODE: "vector" })).toBe("full_text");
  });

  it("refuses a Qdrant outside this machine", () => {
    expect(qdrantUrl({})).toBe("http://127.0.0.1:6333");
    expect(qdrantUrl({ QDRANT_URL: "http://localhost:7000" })).toBe("http://localhost:7000");
    expect(() => qdrantUrl({ QDRANT_URL: "http://qdrant.example.test:6333" })).toThrow(/loopback/);
    expect(() =>
      qdrantUrl({ QDRANT_URL: "https://qdrant.example.test", QDRANT_API_KEY: "k" }),
    ).toThrow(/loopback/);
    expect(() => qdrantUrl({ QDRANT_URL: "file:///tmp/x" })).toThrow();
  });

  it("names one collection per model and pinned files", () => {
    expect(collectionFor({ id: "Xenova/multilingual-e5-small@0123456789ab" })).toBe(
      "fragment_v1_xenova_multilingual_e5_small_0123456789ab",
    );
  });
});

describe("search comparison statistics", () => {
  it("computes the exact one-sided McNemar tail", () => {
    expect(mcnemarOneSided(0, 0)).toBe(1);
    expect(mcnemarOneSided(0, 6)).toBeCloseTo(1 / 64, 12);
    expect(mcnemarOneSided(1, 8)).toBeCloseTo(10 / 512, 12);
    expect(mcnemarOneSided(3, 3)).toBeCloseTo(42 / 64, 12);
    // Beyond 1023 discordant pairs 2 ** n is no longer a finite double.
    expect(mcnemarOneSided(600, 600)).toBeGreaterThan(0.5);
    expect(mcnemarOneSided(600, 600)).toBeLessThan(0.52);
    expect(Number.isFinite(mcnemarOneSided(0, 1100))).toBe(true);
  });

  // Hand-computed by the expert review: the fewest hybrid-only wins that pass for b losses.
  it.each([
    [0, 6],
    [1, 8],
    [2, 10],
    [3, 12],
    [4, 13],
  ])("with %i full-text-only hits, hybrid needs %i hybrid-only hits", (b, c) => {
    expect(mcnemarOneSided(b, c)).toBeLessThanOrEqual(0.025);
    expect(mcnemarOneSided(b, c - 1)).toBeGreaterThan(0.025);
  });

  it("decides per project, refusing a win carried by one document", () => {
    expect(decide(0, { b: 0, c: 0 }, { b: 0, c: 0 }).decision).toBe("undefined");
    expect(decide(39, { b: 0, c: 0 }, { b: 0, c: 0 }).decision).toBe("does_not_pass");
    expect(decide(39, { b: 0, c: 6 }, { b: 0, c: 1 }).decision).toBe("passes");
    expect(decide(39, { b: 0, c: 6 }, { b: 0, c: 0 }).decision).toBe("does_not_pass");
    expect(decide(39, { b: 1, c: 7 }, { b: 1, c: 5 }).decision).toBe("does_not_pass");
  });

  it("counts the four cells and sets aside the document with the most hybrid-only wins", () => {
    const pair = (documentId: string, fullText: boolean, hybrid: boolean): Pair => ({
      documentId,
      fullText,
      hybrid,
      longQuote: true,
      fullTextRank: fullText ? 1 : null,
      hybridRank: hybrid ? 1 : null,
    });
    const pairs = [
      pair("d1", false, true),
      pair("d1", false, true),
      pair("d2", false, true),
      pair("d2", true, false),
      pair("d3", true, true),
      pair("d3", false, false),
    ];
    expect(cells(pairs)).toEqual({ a: 1, b: 1, c: 3, d: 1 });
    expect(withoutTopDocument(pairs)).toEqual({ a: 1, b: 1, c: 1, d: 1 });
  });
});
