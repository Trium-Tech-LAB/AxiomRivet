import { describe, expect, it } from "vitest";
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
import { formatReport, main } from "../../evals/measure.ts";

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
      [id, "--unknown"],
    ]) {
      const { code, err } = await run(argv);
      expect({ argv, code }).toEqual({ argv, code: 2 });
      expect(err).toHaveLength(1);
    }
  });
});
