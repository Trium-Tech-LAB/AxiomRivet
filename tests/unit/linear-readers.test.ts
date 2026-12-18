import { describe, expect, it } from "vitest";
import { labelledPureNumberOf, unitInLabel } from "@/lib/calc-note/numbers";
import { endsWithLeaders, mdHeading } from "@/lib/specification/split";

// Three readers of document text replaced a pattern whose cost grew with the square or the cube
// of a line's length (seconds on one cell of a few thousand characters, on a server with one
// thread). Each is checked against the pattern it replaced, kept here as the reference, on short
// texts drawn at random, then timed on the long texts that were slow.

/** A small deterministic generator: the same texts on every run. */
function texts(alphabet: string[], count: number, maxLength: number, seed: number): string[] {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  return Array.from({ length: count }, () =>
    Array.from(
      { length: Math.floor(next() * (maxLength + 1)) },
      () => alphabet[Math.floor(next() * alphabet.length)] ?? "",
    ).join(""),
  );
}

/** The longest a linear reader may take on 20,000 characters; the patterns took minutes. */
const BUDGET_MS = 500;
const timed = (run: () => unknown) => {
  const start = performance.now();
  run();
  return performance.now() - start;
};

describe("the leaders of a table of contents", () => {
  const FORMER = /(?:\.\s?){3,}\d{0,4}$|\u2026\s*\d{0,4}$/u;

  it("are found where the former pattern found them", () => {
    const drawn = texts([".", " ", "\t", "1", "23", "a", "\u2026", "\u00a0"], 20_000, 12, 7);
    for (const text of [...drawn, "", "...", ". . . 12", "Title .... 12345", "Title\u2026 7"])
      expect([text, endsWithLeaders(text)]).toEqual([text, FORMER.test(text)]);
  });

  it("are read in a time that follows the length of the line", () => {
    expect(timed(() => endsWithLeaders(`${".".repeat(20_000)}x`))).toBeLessThan(BUDGET_MS);
    expect(timed(() => endsWithLeaders(`${". ".repeat(10_000)}x`))).toBeLessThan(BUDGET_MS);
  });
});

describe("a Markdown heading", () => {
  const FORMER = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
  const former = (line: string) => {
    const m = FORMER.exec(line);
    return m?.[1] && m[2] ? { level: m[1].length, title: m[2] } : null;
  };

  it("has the level and the title the former pattern gave it", () => {
    // Lines reach the reader trimmed (splitMarkdown), as these are.
    const drawn = texts(["#", " ", "\t", "a", "b#", "é"], 20_000, 14, 11).map((t) => t.trim());
    for (const line of [...drawn, "# Title", "## 4.2 Title ##", "# a # #", "#", "# #", "####### x"])
      expect([line, mdHeading(line)]).toEqual([line, former(line)]);
  });

  it("is read in a time that follows the length of the line", () => {
    const line = `# a${" ".repeat(7000)}${"#".repeat(7000)}${" ".repeat(6000)}!`;
    expect(timed(() => mdHeading(line))).toBeLessThan(BUDGET_MS);
  });
});

describe("a pure number after its label", () => {
  const NUMBER = "(?:\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+|\\d+)(?:[.,]\\d+)?";
  const FORMER = new RegExp(
    `^(.*\\p{L}{2}.*?)\\s*[:=]\\s*([\\-\\u2212\\u2010-\\u2013]?${NUMBER})\\s*\\.?$`,
    "u",
  );
  /** The former reading: the pattern, then the refusals that follow it, unchanged. */
  const former = (text: string) => {
    const m = FORMER.exec(text);
    if (!m) return null;
    const label = (m[1] ?? "").trim();
    if (
      unitInLabel(label) !== null ||
      /[)\]]$/u.test(label) ||
      /\p{N}$/u.test(label) ||
      /[:=]/u.test(label)
    )
      return null;
    const number = m[2] ?? "";
    return { label, number, offset: text.lastIndexOf(number) };
  };

  it("is read as the former pattern read it", () => {
    const alphabet = ["q", "é", "x", " ", "\t", "\n", ":", "=", "1", "20", ",5", ".", "-", "("];
    const drawn = texts(alphabet, 40_000, 12, 3);
    const written = [
      "Coefficient de Hazen-Williams C = 120",
      "cos φ : 0,85",
      "Heure : 14:30",
      "DN 50 = 2",
      "Pente : 1:2",
      "Débit (m³/h) : 450",
      "Coefficient = -0,5.",
      "ab = cd = 5",
      "ab\n= 5",
      "a\nb = 5",
    ];
    let read = 0;
    for (const text of [...drawn, ...written]) {
      const expected = former(text);
      if (expected) read++;
      expect([text, labelledPureNumberOf(text)]).toEqual([text, expected]);
    }
    // The comparison is not empty: some of the drawn texts are read.
    expect(read).toBeGreaterThan(50);
  });

  it("is read in a time that follows the length of the cell", () => {
    const cells = [
      `${"a".repeat(10_000)}${" ".repeat(10_000)}x`,
      `${"ab ".repeat(6_000)}: ${" ".repeat(2_000)}x`,
      `${"ab = ".repeat(4_000)}5`,
    ];
    for (const cell of cells)
      expect(timed(() => labelledPureNumberOf(cell))).toBeLessThan(BUDGET_MS);
  });
});
