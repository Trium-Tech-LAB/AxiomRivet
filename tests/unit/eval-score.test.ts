import { describe, expect, it } from "vitest";
import { EvalInputError, norm } from "../../evals/lib/norm.ts";
import {
  judgementKey,
  parseCitations,
  parseReference,
  type Reference,
  type ReferenceRow,
  type TimingRow,
  writeCitations,
  writeReference,
} from "../../evals/lib/reference.ts";
import {
  checkCitation,
  matchComments,
  type Observed,
  type ObservedFragment,
  resolveReferences,
  score,
  scoreTiming,
} from "../../evals/lib/score.ts";
import { wilson } from "../../evals/lib/wilson.ts";

// Non-ASCII characters are built from code points: no accent may appear in this file.
const u = (...codes: number[]) => String.fromCodePoint(...codes);

describe("norm", () => {
  it("absorbs apostrophes, line breaks, hyphens, case and spacing", () => {
    expect(norm(`L${u(0x2019)}isolant est\nune  laine-minerale.`)).toBe(
      norm("l'ISOLANT est une laine minerale"),
    );
    expect(norm(`a${u(0xa0)}b\tc`)).toBe("abc");
  });
  it("applies NFKC and keeps letters and digits, accents included", () => {
    expect(norm(`${u(0xfb01)}n ${u(0xff11, 0xff12)}`)).toBe("fin12");
    expect(norm(`cafe${u(0x301)}`)).toBe(`caf${u(0xe9)}`);
    expect(norm("NF EN 12237 !?")).toBe("nfen12237");
  });
});

describe("wilson", () => {
  it("matches known 95% Wilson intervals", () => {
    const [lo, hi] = wilson(80, 100);
    expect(lo).toBeCloseTo(0.7112, 3);
    expect(hi).toBeCloseTo(0.8666, 3);
    expect(wilson(48, 60)[0]).toBeCloseTo(0.685, 2);
    expect(wilson(120, 150)[1]).toBeCloseTo(0.8512, 2);
  });
  it("gives the upper bounds of 0 out of n", () => {
    expect(wilson(0, 60)[1]).toBeCloseTo(0.06, 2);
    expect(wilson(0, 100)[1]).toBeCloseTo(0.037, 3);
    expect(wilson(0, 150)[1]).toBeCloseTo(0.025, 3);
    expect(wilson(0, 300)[1]).toBeCloseTo(0.0127, 3);
  });
  it("reproduces the thresholds of the sample size table", () => {
    expect(wilson(88, 100)[0]).toBeGreaterThanOrEqual(0.8);
    expect(wilson(87, 100)[0]).toBeLessThan(0.8);
    expect(wilson(100, 100)[0]).toBeGreaterThanOrEqual(0.95);
    expect(wilson(99, 100)[0]).toBeLessThan(0.95);
    expect(wilson(60, 60)[0]).toBeLessThan(0.95);
    expect(wilson(130, 150)[0]).toBeGreaterThanOrEqual(0.8);
    expect(wilson(293, 300)[0]).toBeGreaterThanOrEqual(0.95);
  });
  it("handles an empty sample", () => {
    expect(wilson(0, 0)).toEqual([0, 1]);
  });
});

// A small world: one specification, one review sheet, one annotated PDF, one BCF archive.
const A = "the supply ducts are made of galvanised steel sheet";
const B = "each fire damper is fitted with an access hatch";
const C = "the boiler room is located in the basement level";
const D = "the insulation is mineral wool with an aluminium vapour barrier";

const fragments: ObservedFragment[] = [
  {
    id: "f1",
    documentId: "spec",
    sectionPath: ["3 Air", "3.2 Ducts"],
    article: "3.2",
    text: `Heading\n${A}.`,
  },
  {
    id: "f2",
    documentId: "spec",
    sectionPath: ["3 Air", "3.2 Ducts"],
    article: "3.2",
    text: `${B}.`,
  },
  { id: "f3", documentId: "spec", sectionPath: ["4 Heat"], article: "4", text: `${C}.` },
  { id: "f4", documentId: "spec", sectionPath: [], article: null, text: `${D}.` },
  {
    id: "foreign",
    documentId: "other-doc",
    sectionPath: ["9 Elsewhere"],
    article: null,
    text: `${A}.`,
  },
];

const sources: Reference["sources"] = [
  {
    source: "spec",
    role: "specification",
    path: "tests/fixtures/files/spec.pdf",
    sheet: "",
    commentColumn: "",
    cycle: "",
  },
  {
    source: "sheet",
    role: "review_sheet",
    path: "tests/fixtures/files/visa.xlsx",
    sheet: "Visa",
    commentColumn: "C",
    cycle: "1",
  },
  {
    source: "pdf",
    role: "annotated_pdf",
    path: "tests/fixtures/files/plans.pdf",
    sheet: "",
    commentColumn: "",
    cycle: "1",
  },
  {
    source: "bcf",
    role: "bcf",
    path: "tests/fixtures/files/topics.bcfzip",
    sheet: "",
    commentColumn: "",
    cycle: "1",
  },
];

const row = (
  id: string,
  source: string,
  locator: string,
  commentText: string,
  rest: Partial<ReferenceRow> = {},
): ReferenceRow => ({
  id,
  source,
  locator,
  commentText,
  noReference: false,
  refs: [],
  technicalMerit: "",
  contractStatus: "",
  note: "",
  ...rest,
});
const ref = (passage: string, article = "") => ({ article, passage });

function observed(over: Partial<Observed> = {}): Observed {
  return {
    documents: [
      { id: "spec", type: "specification", fileName: "spec.pdf", skipped: [] },
      {
        id: "sheet",
        type: "review_sheet",
        fileName: "visa.xlsx",
        skipped: [{ anchor: { kind: "cell", sheet: "Visa", cell: "C8" } }],
      },
      {
        id: "pdf",
        type: "annotated_pdf",
        fileName: "plans.pdf",
        skipped: [{ anchor: { kind: "pdf", page: 1 } }],
      },
      { id: "bcf", type: "bcf", fileName: "topics.bcfzip", skipped: [] },
    ],
    fragments,
    comments: [
      {
        id: "c-sheet3",
        documentId: "sheet",
        anchor: { kind: "cell", sheet: "Visa", cell: "C3" },
        originalText: "Check the duct material",
      },
      {
        id: "c-sheet4",
        documentId: "sheet",
        anchor: { kind: "cell", sheet: "Visa", cell: "C4" },
        originalText: "Another remark",
      },
      {
        id: "c-pdf1",
        documentId: "pdf",
        anchor: { kind: "pdf", page: 1 },
        originalText: "Move the hatch away from the corridor",
      },
      {
        id: "c-pdf2",
        documentId: "pdf",
        anchor: { kind: "pdf", page: 2 },
        originalText: "Move the hatch away from the corridor",
      },
      {
        id: "c-bcf1",
        documentId: "bcf",
        anchor: { kind: "bcf", topic: "t1" },
        originalText: "Duct clashes with beam\n\nLong description",
      },
    ],
    assessments: [],
    refusedSources: [],
    ...over,
  };
}

describe("matching", () => {
  it("matches a review sheet row on the cell of the declared sheet", () => {
    const m = matchComments(
      {
        sources,
        comments: [row("r", "sheet", "C3", "ignored"), row("r8", "sheet", "C8", "x")],
        timing: [],
      },
      observed(),
    );
    expect(m.get("r")).toBe("c-sheet3");
    expect(m.get("r8")).toBeNull();
  });
  it("matches a PDF row on the page and the first words", () => {
    const m = matchComments(
      { sources, comments: [row("p", "pdf", "2", "Move the HATCH away")], timing: [] },
      observed(),
    );
    expect(m.get("p")).toBe("c-pdf2");
  });
  it("matches a BCF row on the title, and a blank text never matches", () => {
    const m = matchComments(
      {
        sources,
        comments: [row("b", "bcf", "", "Duct clashes with beam"), row("blank", "bcf", "", "")],
        timing: [],
      },
      observed(),
    );
    expect(m.get("b")).toBe("c-bcf1");
    expect(m.get("blank")).toBeNull();
  });
  it("treats zero matches as a miss and more than one as an input error", () => {
    const miss = matchComments(
      { sources, comments: [row("p", "pdf", "3", "Move the hatch")], timing: [] },
      observed(),
    );
    expect(miss.get("p")).toBeNull();
    const twice = observed({
      comments: [
        {
          id: "x1",
          documentId: "pdf",
          anchor: { kind: "pdf", page: 1 },
          originalText: "Move the hatch",
        },
        {
          id: "x2",
          documentId: "pdf",
          anchor: { kind: "pdf", page: 1 },
          originalText: "Move the hatch again",
        },
      ],
    });
    expect(() =>
      matchComments(
        { sources, comments: [row("p", "pdf", "1", "Move the hatch")], timing: [] },
        twice,
      ),
    ).toThrow(/ambiguous/);
  });
  it("refuses two rows on the same extracted comment", () => {
    const rows = [row("a", "pdf", "1", "Move the hatch"), row("b", "pdf", "1", "Move the")];
    expect(() => matchComments({ sources, comments: rows, timing: [] }, observed())).toThrow(
      EvalInputError,
    );
  });
  it("treats rows of a source refused at import as misses, and a missing document as an input error", () => {
    const reference = { sources, comments: [row("b", "bcf", "", "Duct clashes")], timing: [] };
    const noBcf = observed({ documents: observed().documents.filter((d) => d.id !== "bcf") });
    expect(() => matchComments(reference, noBcf)).toThrow(/no imported document/);
    expect(matchComments(reference, { ...noBcf, refusedSources: ["bcf"] }).get("b")).toBeNull();
  });
});

describe("reference resolution", () => {
  it("resolves a passage typed with a typographic apostrophe and a line break", () => {
    const reference = {
      sources,
      comments: [
        row("r", "sheet", "C3", "x", {
          refs: [ref("The  supply ducts are made\nof galvanised steel sheet")],
        }),
      ],
      timing: [],
    };
    expect(resolveReferences(reference, observed()).get("r")?.sections.size).toBe(1);
  });
  it("gives one section to the fragments of an article split over pages", () => {
    const reference = {
      sources,
      comments: [row("r", "sheet", "C3", "x", { refs: [ref(A), ref(B)] })],
      timing: [],
    };
    expect(resolveReferences(reference, observed()).get("r")?.sections.size).toBe(1);
  });
  it("uses the fragment itself when the section path is empty", () => {
    const reference = {
      sources,
      comments: [row("r", "sheet", "C3", "x", { refs: [ref(D)] })],
      timing: [],
    };
    expect([...(resolveReferences(reference, observed()).get("r")?.sections ?? [])][0]).toContain(
      "fragment",
    );
  });
  it("stops on a passage found in no specification fragment, even if a foreign document has it", () => {
    const reference = {
      sources,
      comments: [
        row("r", "sheet", "C3", "x", { refs: [ref("nothing like this appears anywhere in text")] }),
      ],
      timing: [],
    };
    expect(() => resolveReferences(reference, observed())).toThrow(
      /matches no specification fragment/,
    );
  });
  it("counts an article that differs from the resolved fragment as a discrepancy", () => {
    const reference = {
      sources,
      comments: [
        row("r", "sheet", "C3", "x", { refs: [ref(A, "3.2.1")] }),
        row("ok", "sheet", "C4", "x", { refs: [ref(A, "3.2")] }),
      ],
      timing: [],
    };
    const resolved = resolveReferences(reference, observed());
    expect(resolved.get("r")?.discrepancies).toBe(1);
    expect(resolved.get("ok")?.discrepancies).toBe(0);
  });
});

describe("measure 3a", () => {
  const map = new Map(fragments.map((f) => [f.id, f]));
  const specs = new Set(["spec"]);
  it("accepts a long exact substring of a specification fragment", () => {
    expect(checkCitation({ fragmentId: "f1", passage: A }, map, specs)).toBeNull();
  });
  it("rejects a passage absent from the fragment, byte for byte", () => {
    expect(checkCitation({ fragmentId: "f1", passage: B }, map, specs)).toBe(
      "passage_not_in_fragment",
    );
    expect(checkCitation({ fragmentId: "f1", passage: A.toUpperCase() }, map, specs)).toBe(
      "passage_not_in_fragment",
    );
  });
  it("rejects a fragment that is not in the project, or not in a specification", () => {
    expect(checkCitation({ fragmentId: "missing", passage: A }, map, specs)).toBe(
      "fragment_not_in_project",
    );
    expect(checkCitation({ fragmentId: "foreign", passage: A }, map, specs)).toBe(
      "not_a_specification",
    );
  });
  it("rejects a passage shorter than 20 characters once normalised", () => {
    expect(checkCitation({ fragmentId: "f1", passage: "the supply ducts" }, map, specs)).toBe(
      "passage_too_short",
    );
    expect(checkCitation({ fragmentId: "f1", passage: "Heading" }, map, specs)).toBe(
      "passage_too_short",
    );
  });
});

describe("score", () => {
  const assess = (
    commentId: string,
    passages: [string, string][],
    merit = "justified",
    status = "in_scope",
  ) => ({
    commentId,
    technicalMerit: merit,
    contractStatus: status,
    citations: passages.map(([fragmentId, passage]) => ({ fragmentId, passage })),
  });

  it("scores measure 2: right, each wrong category, no partial credit, one right citation is enough", () => {
    const reference = {
      sources,
      comments: [
        row("right-same-section", "sheet", "C3", "x", { refs: [ref(A)] }),
        row("right-second-citation", "sheet", "C4", "x", { refs: [ref(C)] }),
        row("abstained", "pdf", "1", "Move the hatch", { refs: [ref(A)] }),
        row("other", "pdf", "2", "Move the hatch", { refs: [ref(C)] }),
        row("none-ok", "bcf", "", "Duct clashes", { noReference: true }),
        row("missed", "pdf", "3", "Nothing here", { refs: [ref(A)] }),
        row("unannotated", "sheet", "C9", "Nothing here"),
      ],
      timing: [],
    };
    const obs = observed({
      assessments: [
        assess("c-sheet3", [["f2", B]]), // other fragment of the same section
        assess("c-sheet4", [
          ["f1", A],
          ["f3", C],
        ]), // one wrong, one right
        assess("c-pdf1", [], "undetermined", "undetermined"),
        assess("c-pdf2", [["f1", A]]),
        assess("c-bcf1", [], "undetermined", "undetermined"),
      ],
    });
    const s = score(reference, obs, new Map());
    expect(s.m2.total).toBe(6);
    expect(s.m2.right).toBe(3);
    expect(s.m2.wrong).toEqual([
      { id: "abstained", category: "abstained" },
      { id: "other", category: "other_section" },
      { id: "missed", category: "not_extracted" },
    ]);
  });

  it("scores the no_assessment and cited_when_none_expected categories", () => {
    const reference = {
      sources,
      comments: [
        row("a", "sheet", "C3", "x", { refs: [ref(A)] }),
        row("n", "sheet", "C4", "x", { noReference: true }),
      ],
      timing: [],
    };
    const s = score(
      reference,
      observed({ assessments: [assess("c-sheet4", [["f1", A]])] }),
      new Map(),
    );
    expect(s.m2.wrong).toEqual([
      { id: "a", category: "no_assessment" },
      { id: "n", category: "cited_when_none_expected" },
    ]);
  });

  it("scores measure 1 with reported and unreported misses, by cell, by page and by archive", () => {
    const reference = {
      sources,
      comments: [
        row("ok", "sheet", "C3", "x"),
        row("merged", "sheet", "C8", "x"),
        row("lost-cell", "sheet", "C9", "x"),
        row("p-text", "pdf", "1", "Move the hatch"),
        row("p-reported", "pdf", "1", "Highlight without text"),
        row("p-unreported", "pdf", "2", "Flattened note"),
        row("b-reported", "bcf", "", "Never imported topic"),
      ],
      timing: [],
    };
    const s = score(
      reference,
      observed({
        documents: observed().documents.map((d) =>
          d.id === "bcf"
            ? { ...d, skipped: [{ anchor: { kind: "bcf" as const, topic: "t9" } }] }
            : d,
        ),
      }),
      new Map(),
    );
    expect(s.m1.matched).toBe(2);
    expect(s.m1.total).toBe(7);
    expect(s.m1.reportedMisses).toEqual(["merged", "p-reported", "b-reported"]);
    expect(s.m1.unreportedMisses).toEqual(["lost-cell", "p-unreported"]);
    expect(s.m1.extras).toEqual(["Visa!C4", "page 2", "topic t1"]);
  });

  it("lists the rows of a source refused at import apart from the unreported misses", () => {
    const reference = { sources, comments: [row("b", "bcf", "", "Duct clashes")], timing: [] };
    const obs = observed({
      documents: observed().documents.filter((d) => d.id !== "bcf"),
      refusedSources: ["bcf"],
    });
    const s = score(reference, obs, new Map());
    expect(s.m1.refusedMisses).toEqual(["b"]);
    expect(s.m1.unreportedMisses).toEqual([]);
  });

  it("scores measure 3: mechanical failures, judged citations, pending ones", () => {
    const reference = {
      sources,
      comments: [
        row("a", "sheet", "C3", "x", { refs: [ref(A)] }),
        row("n", "pdf", "2", "Move the hatch", { noReference: true }),
        row("u", "sheet", "C4", "x"),
      ],
      timing: [],
    };
    const obs = observed({
      assessments: [
        assess("c-sheet3", [
          ["f1", A],
          ["f3", C],
        ]), // second is outside the acceptable sections
        assess("c-pdf2", [["f3", C]]), // no_reference: every citation is judged
        assess("c-sheet4", [
          ["f1", "short one"],
          ["missing", A],
        ]), // unannotated, both fail 3a
      ],
    });
    const none = score(reference, obs, new Map());
    expect(none.m3.displayed).toBe(5);
    expect(none.m3.failures3a).toEqual([
      { label: "u", reason: "passage_not_in_fragment" },
      { label: "u", reason: "fragment_not_in_project" },
    ]);
    expect(none.m3.toJudge.map((c) => c.id)).toEqual(["a", "n"]);
    expect(none.m3.pending).toHaveLength(2);

    const judged = new Map([
      [judgementKey("a", C), "wrong"],
      [judgementKey("n", C), "on_topic"],
    ]);
    const s = score(reference, obs, judged);
    expect(s.m3.pending).toHaveLength(0);
    expect(s.m3.judgedWrong).toBe(1);
    expect(s.m3.judgedOnTopic).toBe(1);
  });

  it("keys a judgement on the normalised passage", () => {
    expect(judgementKey("a", "The  Boiler\nroom")).toBe(judgementKey("a", "the boiler room"));
  });

  it("computes the axes diagnostics", () => {
    const reference = {
      sources,
      comments: [
        row("a", "sheet", "C3", "x", {
          refs: [ref(A)],
          technicalMerit: "justified",
          contractStatus: "potentially_out_of_scope",
        }),
        row("b", "sheet", "C4", "x", {
          refs: [ref(A)],
          technicalMerit: "unjustified",
          contractStatus: "in_scope",
        }),
      ],
      timing: [],
    };
    const obs = observed({
      assessments: [
        assess("c-sheet3", [["f1", A]], "justified", "potentially_out_of_scope"),
        assess("c-sheet4", [["f1", A]], "justified", "potentially_out_of_scope"),
      ],
    });
    const s = score(reference, obs, new Map());
    expect(s.axes.technicalMerit).toEqual({ numerator: 1, denominator: 2 });
    expect(s.axes.contractStatus).toEqual({ numerator: 1, denominator: 2 });
    expect(s.axes.outOfScope).toEqual({ truePositive: 1, predicted: 2, actual: 1 });
  });

  it("counts fragments with an empty section path", () => {
    const reference = {
      sources,
      comments: [row("a", "sheet", "C3", "x", { refs: [ref(A)] })],
      timing: [],
    };
    expect(score(reference, observed(), new Map()).m2.emptySectionPath).toEqual({
      numerator: 1,
      denominator: 4,
    });
  });
});

describe("timing", () => {
  const t = (arm: "without_tool" | "with_tool", commentCount: number, minutes: number) => ({
    cycle: "1",
    arm,
    commentCount,
    minutes,
    operator: "",
    date: "",
    note: "",
  });
  it("gives minutes per comment of each arm and their ratio", () => {
    const s = scoreTiming([
      t("without_tool", 10, 50),
      t("without_tool", 10, 50),
      t("with_tool", 20, 40),
    ]);
    expect(s.without?.perComment).toBe(5);
    expect(s.withTool?.perComment).toBe(2);
    expect(s.ratio).toBe(0.4);
  });
  it("is not recorded when an arm is missing", () => {
    expect(scoreTiming([]).ratio).toBeNull();
    expect(scoreTiming([t("with_tool", 10, 30)]).ratio).toBeNull();
  });
});

describe("reference file", () => {
  const sample: Reference = {
    sources,
    comments: [
      row("a", "sheet", "c3", "x", { refs: [ref(A, "3.2")], technicalMerit: "justified" }),
      row("n", "bcf", "", "x", { noReference: true }),
    ],
    timing: [
      {
        cycle: "1",
        arm: "with_tool",
        commentCount: 10,
        minutes: 30,
        operator: "op",
        date: "2026-01-15",
        note: "",
      },
    ],
  };
  const parse = async (r: Reference) => parseReference(await writeReference(r), "ref.xlsx");

  it("round-trips through the writer and the reader, with an upper-case cell locator", async () => {
    const parsed = await parse(sample);
    expect(parsed.sources).toEqual(sources);
    expect(parsed.comments[0]).toMatchObject({ id: "a", locator: "C3", refs: [ref(A, "3.2")] });
    expect(parsed.comments[1]?.noReference).toBe(true);
    expect(parsed.timing).toEqual(sample.timing);
  });

  const failing: [string, (r: Reference) => Reference, RegExp][] = [
    [
      "no_reference together with a reference",
      (r) => ({
        ...r,
        comments: [row("x", "bcf", "", "t", { noReference: true, refs: [ref(A)] })],
      }),
      /no_reference=yes together/,
    ],
    [
      "a passage shorter than 20 characters",
      (r) => ({ ...r, comments: [row("x", "bcf", "", "t", { refs: [ref("too short")] })] }),
      /shorter than 20/,
    ],
    [
      "an unknown source",
      (r) => ({ ...r, comments: [row("x", "nope", "", "t")] }),
      /unknown source/,
    ],
    [
      "a row on a specification source",
      (r) => ({ ...r, comments: [row("x", "spec", "", "t")] }),
      /is a specification/,
    ],
    [
      "a duplicate id",
      (r) => ({ ...r, comments: [row("x", "bcf", "", "t"), row("x", "bcf", "", "u")] }),
      /duplicate id/,
    ],
    [
      "a bad cell locator",
      (r) => ({ ...r, comments: [row("x", "sheet", "third", "t")] }),
      /cell such as C4/,
    ],
    [
      "a bad page locator",
      (r) => ({ ...r, comments: [row("x", "pdf", "p2", "t")] }),
      /page number/,
    ],
    [
      "an unknown role",
      (r) => ({ ...r, sources: [{ ...(sources[0] as object), role: "contract" } as never] }),
      /role/,
    ],
    [
      "a bad axis value",
      (r) => ({ ...r, comments: [row("x", "bcf", "", "t", { technicalMerit: "good" })] }),
      /technical_merit/,
    ],
    [
      "a non positive minutes value",
      (r) => ({ ...r, timing: [{ ...(r.timing[0] as TimingRow), minutes: 0 }] }),
      /minutes/,
    ],
    [
      "a review sheet without column",
      (r) => ({ ...r, sources: [{ ...sources[1], commentColumn: "" } as never] }),
      /comment_column/,
    ],
  ];
  it.each(failing)("rejects %s", async (_name, change, message) => {
    await expect(parse(change(sample))).rejects.toThrow(message);
  });

  it("rejects a file that is not an xlsx, and a workbook with a missing column", async () => {
    await expect(
      parseReference(new TextEncoder().encode("plain text"), "ref.xlsx"),
    ).rejects.toThrow(/not a readable/);
    const citations = await writeCitations([]);
    await expect(parseReference(citations, "ref.xlsx")).rejects.toThrow(/missing sheet/);
  });

  it("round-trips the citations file and rejects an unknown judgement", async () => {
    const rows = [
      { id: "a", commentText: "t", section: "3 > 3.2", passage: A, judgement: "wrong" as const },
    ];
    expect(await parseCitations(await writeCitations(rows))).toEqual(rows);
    const bad = await writeCitations([{ ...rows[0], judgement: "maybe" } as never]);
    await expect(parseCitations(bad)).rejects.toThrow(/judgement/);
  });
});

describe("measure 2, split populations and citation precision (audit finding 6)", () => {
  const assess = (
    commentId: string,
    passages: [string, string][],
    extra: { undeterminedReason?: string | null } = {},
  ) => ({
    commentId,
    technicalMerit: "justified",
    contractStatus: "in_scope",
    citations: passages.map(([fragmentId, passage]) => ({ fragmentId, passage })),
    ...extra,
  });

  it("stays right with one acceptable citation among six, and reports precision 1/6", () => {
    const reference = {
      sources,
      comments: [row("sprayed", "sheet", "C3", "x", { refs: [ref(A)] })],
      timing: [],
    };
    const obs = observed({
      assessments: [
        assess("c-sheet3", [
          ["f1", A],
          ["f3", C],
          ["f3", C],
          ["f3", C],
          ["f3", C],
          ["f3", C],
        ]),
      ],
    });
    const s = score(reference, obs, new Map());
    expect(s.m2.right).toBe(1);
    expect(s.m2.withReference).toEqual({ right: 1, total: 1 });
    expect(s.m2.citationPrecision).toEqual({ numerator: 1, denominator: 6 });
  });

  it("reports rows with references and no_reference rows separately, and keeps the overall figure", () => {
    const reference = {
      sources,
      comments: [
        row("with-ok", "sheet", "C3", "x", { refs: [ref(A)] }),
        row("with-wrong", "sheet", "C4", "x", { refs: [ref(C)] }),
        row("none-ok", "bcf", "", "Duct clashes", { noReference: true }),
      ],
      timing: [],
    };
    const obs = observed({
      assessments: [
        assess("c-sheet3", [["f1", A]]),
        assess("c-sheet4", [["f1", A]]),
        assess("c-bcf1", []),
      ],
    });
    const s = score(reference, obs, new Map());
    expect(s.m2.right).toBe(2);
    expect(s.m2.total).toBe(3);
    expect(s.m2.withReference).toEqual({ right: 1, total: 2 });
    expect(s.m2.noReference).toEqual({ right: 1, total: 1 });
    expect(s.m2.citationPrecision).toEqual({ numerator: 1, denominator: 2 });
  });

  it("does not count a no_reference row as right when the model failed", () => {
    const reference = {
      sources,
      comments: [
        row("failed", "bcf", "", "Duct clashes", { noReference: true }),
        row("abstained-ok", "sheet", "C3", "x", { noReference: true }),
      ],
      timing: [],
    };
    const obs = observed({
      assessments: [
        assess("c-bcf1", [], { undeterminedReason: "modelError" }),
        assess("c-sheet3", [], { undeterminedReason: "noCitation,verdictWord" }),
      ],
    });
    const s = score(reference, obs, new Map());
    expect(s.m2.wrong).toEqual([{ id: "failed", category: "model_error" }]);
    expect(s.m2.noReference).toEqual({ right: 1, total: 2 });
  });
});

describe("matching comments of one character or punctuation only (audit finding 7)", () => {
  const sheetDoc = { id: "pdf", type: "annotated_pdf", fileName: "plans.pdf", skipped: [] };
  const pdfComment = (id: string, page: number, originalText: string) => ({
    id,
    documentId: "pdf",
    anchor: { kind: "pdf" as const, page },
    originalText,
  });
  const world = (texts: [string, number, string][]) =>
    observed({
      documents: [
        { id: "spec", type: "specification", fileName: "spec.pdf", skipped: [] },
        sheetDoc,
      ],
      comments: texts.map(([id, page, text]) => pdfComment(id, page, text)),
    });
  const refOf = (rows: ReferenceRow[]) => ({ sources, comments: rows, timing: [] });

  it("tells two 1-character comments of one page apart on their raw text", () => {
    const m = matchComments(
      refOf([row("r1", "pdf", "1", "1"), row("r2", "pdf", "1", "2")]),
      world([
        ["c1", 1, "1"],
        ["c2", 1, "2"],
      ]),
    );
    expect(m.get("r1")).toBe("c1");
    expect(m.get("r2")).toBe("c2");
  });

  it("matches a punctuation-only comment on its trimmed raw text", () => {
    const m = matchComments(
      refOf([row("q", "pdf", "1", "?")]),
      world([
        ["c1", 1, " ? "],
        ["c2", 1, "!"],
      ]),
    );
    expect(m.get("q")).toBe("c1");
  });

  it("pairs identical comments one to one, in sheet order and in ordinal order", () => {
    const m = matchComments(
      refOf([row("d1", "pdf", "1", "-"), row("d2", "pdf", "1", "-")]),
      world([
        ["c1", 1, "-"],
        ["c2", 1, "-"],
      ]),
    );
    expect(m.get("d1")).toBe("c1");
    expect(m.get("d2")).toBe("c2");
  });

  it("pairs identical texts that have letters too, and still refuses a prefix shared by two rows", () => {
    const same = matchComments(
      refOf([row("a", "pdf", "1", "Move the hatch"), row("b", "pdf", "1", "Move the hatch")]),
      world([
        ["c1", 1, "Move the hatch"],
        ["c2", 1, "Move the hatch"],
      ]),
    );
    expect([same.get("a"), same.get("b")]).toEqual(["c1", "c2"]);
    expect(() =>
      matchComments(
        refOf([row("a", "pdf", "1", "Move the hatch"), row("b", "pdf", "1", "Move the")]),
        world([["c1", 1, "Move the hatch"]]),
      ),
    ).toThrow(/same extracted comment/);
  });

  it("leaves the surplus identical row a miss, and still refuses other ambiguities", () => {
    const m = matchComments(
      refOf([row("d1", "pdf", "1", "-"), row("d2", "pdf", "1", "-")]),
      world([["c1", 1, "-"]]),
    );
    expect(m.get("d1")).toBe("c1");
    expect(m.get("d2")).toBeNull();
    // Same page, same norm text but different raw text: distinguishable, so still ambiguous.
    expect(() =>
      matchComments(
        refOf([row("a", "pdf", "1", "Move the hatch")]),
        world([
          ["c1", 1, "Move the hatch"],
          ["c2", 1, "Move the hatch!"],
        ]),
      ),
    ).toThrow(/ambiguous/);
  });
});
