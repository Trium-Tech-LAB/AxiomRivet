import { describe, expect, it } from "vitest";
import { holm } from "../../evals/lib/arms-compare.ts";
import {
  type CommentFacts,
  type FragmentFacts,
  figures,
  guardsOf,
  type MeasureData,
  type MeasureRow,
  mulberry32,
  outcomeOf,
  pairTwins,
  quantile,
  sampleFrame,
} from "../../evals/lib/measure.ts";
import { assertLocalStack } from "../../evals/lib/owner-session.ts";
import { formatCompare, formatReport, main } from "../../evals/measure.ts";

describe("quantile", () => {
  it("takes the sorted value at index ceil(q * n) - 1", () => {
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(quantile(ten, 0.5)).toBe(5);
    expect(quantile(ten, 0.9)).toBe(9);
    expect(quantile([7], 0.9)).toBe(7);
    expect(quantile([1, 2, 3], 0)).toBe(1);
    expect(quantile([], 0.5)).toBeNull();
  });
});

describe("sampleFrame", () => {
  const frame = Array.from({ length: 20 }, (_, i) => i);

  it("is the reference mulberry32 generator", () => {
    // Published first output of mulberry32 for the seed 1.
    expect(mulberry32(1)()).toBeCloseTo(0.6270739405881613, 12);
  });

  it("keeps K distinct members, the same for the same seed, and leaves the frame alone", () => {
    const copy = [...frame];
    const picked = sampleFrame(frame, 7, 42);
    expect(picked).toHaveLength(7);
    expect(new Set(picked).size).toBe(7);
    expect(picked.every((n) => frame.includes(n))).toBe(true);
    expect(sampleFrame(frame, 7, 42)).toEqual(picked);
    expect(sampleFrame(frame, 7, 43)).not.toEqual(picked);
    expect(frame).toEqual(copy);
    expect(sampleFrame(frame, 99, 1)).toHaveLength(20);
  });

  it("reads the seed as an unsigned 32-bit integer", () => {
    expect(sampleFrame(frame, 5, -1)).toEqual(sampleFrame(frame, 5, 0xffffffff));
  });
});

describe("pairTwins", () => {
  const A = "annotated";
  const text = (n: number) => `Le texte numero ${n} de la specification du lot ventilation.`;
  const spec = (id: string, ...pages: number[]): FragmentFacts[] =>
    pages.map((page, ordinal) => ({
      id: `${id}-${page}`,
      documentId: id,
      ordinal,
      page,
      text: text(page),
    }));
  const remark = (page: number, quote = text(page)): CommentFacts => ({
    id: `c${page}-${quote.length}`,
    documentId: A,
    pdf: true,
    page,
    quote,
  });
  const docs = [
    { id: A, type: "annotated_pdf" },
    { id: "s1", type: "specification" },
    { id: "s2", type: "specification" },
  ];

  it("pairs with the specification that holds the text on the same page", () => {
    const twins = pairTwins(docs, [remark(1)], [...spec("s1", 1), ...spec("s2", 2)]);
    expect(twins.get(A)).toBe("s1");
  });

  it("needs a vote at least twice the runner-up's: a tie pairs with nothing", () => {
    const both = [...spec("s1", 1, 2, 3), ...spec("s2", 1, 2, 3)];
    expect(pairTwins(docs, [remark(1)], both).size).toBe(0);
    // 2 votes against 1 is twice the runner-up; 3 against 2 is not.
    const twoToOne = [...spec("s1", 1, 2), ...spec("s2", 1)];
    expect(pairTwins(docs, [remark(1), remark(2)], twoToOne).get(A)).toBe("s1");
    const threeToTwo = [...spec("s1", 1, 2, 3), ...spec("s2", 1, 2)];
    expect(pairTwins(docs, [remark(1), remark(2), remark(3)], threeToTwo).size).toBe(0);
  });

  it("ignores a short quote, a quote on another page and a note without a page", () => {
    const fragments = spec("s1", 1);
    expect(pairTwins(docs, [remark(1, "Le texte")], fragments).size).toBe(0);
    expect(pairTwins(docs, [remark(2, text(1))], fragments).size).toBe(0);
    expect(pairTwins(docs, [{ ...remark(1), page: null }], fragments).size).toBe(0);
  });
});

const row = (over: Partial<MeasureRow> = {}): MeasureRow => ({
  id: "r1",
  commentId: "c1",
  seq: 1,
  origin: "llm",
  technicalMerit: "undetermined",
  contractStatus: "undetermined",
  reason: null,
  model: "m",
  promptVersion: "p",
  inputTokens: null,
  outputTokens: null,
  durationMs: null,
  citations: [],
  ...over,
});

describe("reasons and outcomes", () => {
  it("counts an unknown reason as other, once, and keeps the known ones", () => {
    expect(guardsOf("verdictWord,somethingNew,another")).toEqual(["verdictWord", "other"]);
    expect(guardsOf(null)).toEqual([]);
  });

  it("partitions rows: a determined row is determined whatever its reason", () => {
    expect(outcomeOf(row({ technicalMerit: "justified" }))).toBe("determined");
    expect(outcomeOf(row())).toBe("undetermined_by_model");
    expect(outcomeOf(row({ reason: "noCandidate" }))).toBe("no_candidate");
    expect(outcomeOf(row({ reason: "modelError" }))).toBe("model_error");
    expect(outcomeOf(row({ reason: "verdictWord" }))).toBe("rejected_by_guards");
    expect(outcomeOf(row({ reason: "somethingNew" }))).toBe("rejected_by_guards");
  });

  it("never prints an unknown reason, and says `undefined` for a proxy without scope", () => {
    const data: MeasureData = {
      projectId: "p",
      rows: "current",
      documents: [],
      comments: [{ id: "c1", documentId: "d", pdf: false, page: null, quote: "" }],
      fragments: [],
      humans: 0,
      set: [row({ reason: "leakedPassageOfTheSpecification" })],
      legacy: [],
      candidates: new Map(),
    };
    const f = figures(data);
    expect(f.guardReasons.other).toEqual([1]);
    expect(f.outcome.rejected_by_guards).toEqual([1]);
    expect(f.citationOnPinnedPage).toBeNull();
    expect(f.candidates).toBeNull();
    expect(f.agreement).toBeNull();
    expect(f.cost).toBe("noPrice");
    const printed = formatReport(f, "calls: none").join("\n");
    expect(printed).not.toContain("leakedPassage");
    expect(printed).toContain("undefined (0 of 0 annotated documents paired, 1 comments excluded)");
    expect(printed).toContain("cost_per_comment: not reported: no price configured");
  });
});

describe("arguments and refusals", () => {
  const run = async (argv: string[]) => {
    const err: string[] = [];
    const code = await main(argv, { io: { out: () => undefined, err: (l) => err.push(l) } });
    return { code, err };
  };
  const id = "11111111-2222-4333-8444-555555555555";

  it("refuses a Supabase URL that is not a local stack", () => {
    expect(() => assertLocalStack("https://abcdefgh.supabase.co")).toThrow(/not a local stack/);
    expect(() => assertLocalStack("http://127.0.0.1:54321")).not.toThrow();
    expect(() => assertLocalStack("http://localhost:54321")).not.toThrow();
    expect(() => assertLocalStack("http://[::1]:54321")).not.toThrow();
  });

  it("exits 2 on arguments it cannot use, before touching anything", async () => {
    for (const argv of [
      [],
      ["not-a-uuid"],
      [id, "--repeat", "6"],
      [id, "--repeat", "0"],
      [id, "--sample", "3"],
      [id, "--repeat", "2", "--sample", "3"],
      [id, "--max-calls", "5"],
      [id, "--repeat", "2", "--rows", "current"],
      [id, "--search-compare", "--rows", "current"],
      [id, "--search-compare", "--repeat", "2"],
      [id, "--search-compare", "--ocr-gate"],
      [id, "--contract-counts", "--ocr-gate"],
      [id, "--contract-counts", "--rows", "current"],
      [id, "--contract-counts", "--repeat", "2"],
      [id, "--arms-compare", "--search-compare"],
      [id, "--arms-compare", "--repeat", "2"],
      [id, "--arms-compare", "--arms-variants", "--max-calls", "5"],
      [id, "--arms-variants"],
      [id, "--arms-variants", "--max-calls", "5", "--seed", "1"],
      [id, "--unknown"],
    ]) {
      const { code, err } = await run(argv);
      expect({ argv, code }).toEqual({ argv, code: 2 });
      expect(err).toHaveLength(1);
    }
  });
});

describe("formatCompare", () => {
  const cells = { a: 30, b: 1, c: 8, d: 2 };
  const figures = {
    inScope: 41,
    excludedNoPage: 0,
    excludedUnpairedDocument: 1,
    paired: { k: 3, n: 3 },
    config: "rrf_k 60, depth 8+8, cap 8, exact true, embedding test-hash-64",
    points: 120,
    fragments: 120,
    cells,
    withoutTop: { a: 20, b: 1, c: 5, d: 2 },
    long: cells,
    short: { a: 0, b: 0, c: 0, d: 0 },
    firstRank: { better: 4, equal: 25, worse: 1 },
    decision: "passes" as const,
    p: 10 / 512,
    overlap: {
      comments: 50,
      identical: 20,
      meanShared: 6.5,
      withCandidateFullText: 48,
      withCandidateHybrid: 50,
    },
    drawingContext: { stored: 10, eligible: 12 },
    repeatIdentical: 50,
    truncated: { queries: 0, passages: 3 },
  };

  it("prints both arms with numerators, denominators and intervals, and the paired cells", () => {
    const lines = formatCompare(figures);
    const dash = String.fromCodePoint(0x2013);
    expect(lines).toContain(
      `candidates_containing_pinned_page: full_text 31/41 75.6 % [60.7${dash}86.2] | hybrid 38/41 92.7 % [80.6${dash}97.5]`,
    );
    expect(lines).toContain(
      "paired: both 30, full_text_only 1, hybrid_only 8, neither 2 | exact one-sided p 0.0195",
    );
    expect(lines).toContain("decision: hybrid passes");
    expect(lines.at(-1)).toBe("calls: none made (search only)");
  });

  it("says undefined when no comment is in scope", () => {
    const lines = formatCompare({ ...figures, inScope: 0, decision: "undefined", p: null });
    expect(lines.some((l) => l.startsWith("candidates_containing_pinned_page: undefined ("))).toBe(
      true,
    );
    expect(lines).toContain("decision: undefined (no in-scope comment)");
  });
});

describe("holm (R118)", () => {
  it("tests the smallest p at alpha / 3, the next at alpha / 2, the last at alpha", () => {
    const r = holm([
      { name: "glossary", p: 0.012 },
      { name: "reverse_questions", p: 0.008 },
      { name: "reformulation", p: 0.02 },
    ]);
    expect(r.get("reverse_questions")).toEqual({ passes: true, threshold: 0.025 / 3 });
    expect(r.get("glossary")).toEqual({ passes: true, threshold: 0.0125 });
    expect(r.get("reformulation")).toEqual({ passes: true, threshold: 0.025 });
  });

  it("stops at the first test that fails, and counts an undefined test in the family", () => {
    const r = holm([
      { name: "glossary", p: 0.02 },
      { name: "reverse_questions", p: 0.001 },
      { name: "reformulation", p: null },
    ]);
    expect(r.get("reverse_questions")?.passes).toBe(true);
    expect(r.get("glossary")?.passes).toBe(false);
    expect(r.get("reformulation")).toEqual({ passes: false, threshold: 0.025 });
    // A p of 0.02 alone would pass at 0.025, never as the smallest of three.
    expect(
      holm([
        { name: "a", p: 0.02 },
        { name: "b", p: 0.5 },
        { name: "c", p: 0.6 },
      ]).get("a")?.passes,
    ).toBe(false);
  });
});
