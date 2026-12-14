import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { collect, figures, loadFrame, sampleFrame } from "../../evals/lib/measure.ts";
import { ownerSession } from "../../evals/lib/owner-session.ts";
import { REPO_ROOT } from "../../evals/lib/run.ts";
import { type Deps, main } from "../../evals/measure.ts";
import { assessProject } from "../../src/lib/assessment/assess.server.ts";
import { importCommentFile } from "../../src/lib/comments/import.server.ts";
import {
  type AssessmentModel,
  type CandidateFragment,
  LlmError,
  type ModelAnswer,
} from "../../src/lib/llm.ts";
import { importSpecificationFile } from "../../src/lib/specification/import.server.ts";
import {
  ANNOTATED_PDF,
  CCTP_NUMBERED,
  CCTP_NUMBERED_ANNOTATED,
  VISA_XLSX,
} from "../fixtures/expected.ts";
import { type Db, newUser } from "./helpers.ts";

const dir = join(REPO_ROOT, "tests/fixtures/files");
const bytes = (name: string) => new Uint8Array(readFileSync(join(dir, name)));
const file = (name: string) => ({ name, type: "application/octet-stream", bytes: bytes(name) });

const UNDETERMINED: ModelAnswer = {
  technical_merit: "undetermined",
  contract_status: "undetermined",
  citations: [],
  proposed_reply: "",
  missing_information: "",
  usage: { inputTokens: 1000, outputTokens: 200 },
};

const remarkOf = new Map(CCTP_NUMBERED_ANNOTATED.remarks.map((r) => [r.contents, r]));
const sentence = (id: string) =>
  CCTP_NUMBERED_ANNOTATED.remarks.find((r) => r.id === id)?.quote ?? "";

/**
 * A model keyed on the comment text and on how many times it was asked about that comment, so a
 * run of three passes gets answers 1, 2 and 3 of each remark. Usage is 1000/200 tokens on every
 * answer but the third of T1. Every comment it does not know answers undetermined.
 */
class MeasureScript implements AssessmentModel {
  readonly model = "measure-script";
  readonly asked = new Map<string, number>();
  total = 0;

  async assess(_prompt: unknown, candidates: CandidateFragment[], comment: string) {
    this.total++;
    const index = this.asked.get(comment) ?? 0;
    this.asked.set(comment, index + 1);
    const remark = remarkOf.get(comment.trim());
    const cite = (passage: string) => {
      const fragment = candidates.find((c) => c.text.includes(passage));
      if (!fragment) throw new Error("MeasureScript: the passage is not among the candidates");
      return [{ fragment_id: fragment.id, passage }];
    };
    const answer = (overrides: Partial<ModelAnswer>): ModelAnswer => ({
      ...UNDETERMINED,
      proposed_reply: "Voir le CCTP.",
      ...overrides,
    });
    switch (remark?.id) {
      case "T1":
        return answer({
          technical_merit: "justified",
          contract_status: "in_scope",
          citations: cite(sentence("T1")),
          ...(index === 2 ? { usage: undefined } : {}),
        });
      case "T2":
        return answer({
          technical_merit: index === 1 ? "partially_justified" : "justified",
          contract_status: "in_scope",
          citations: cite(sentence("T2")),
        });
      case "T3":
        return answer({
          technical_merit: "unjustified",
          citations: cite(sentence("T5")),
        });
      case "T4":
        return index === 0
          ? answer({
              technical_merit: "justified",
              contract_status: "in_scope",
              citations: [
                {
                  fragment_id: candidates[0]?.id ?? "",
                  passage: "Les gaines sont en cuivre etame de qualite superieure.",
                },
              ],
            })
          : answer({});
      case "T5":
        if (index === 1) throw new LlmError("scripted refusal");
        return answer({
          technical_merit: "justified",
          contract_status: "in_scope",
          citations: cite(sentence("T5")),
          proposed_reply: "Cette installation est conforme.",
        });
      case "T6":
        throw new Error("MeasureScript: T6 has no candidate, it must never be asked");
      default:
        return answer({});
    }
  }
}

interface Setup {
  db: Db;
  projectId: string;
}

/** A project with the numbered specification, its annotated twin, an unrelated annotated PDF and a sheet. */
async function newProject(): Promise<Setup> {
  const { db } = await newUser();
  const project = await db.from("project").insert({ name: "Measure test" }).select("id").single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const spec = await importSpecificationFile(db, projectId, file(CCTP_NUMBERED.file));
  expect(spec.ok).toBe(true);
  for (const name of [CCTP_NUMBERED_ANNOTATED.file, ANNOTATED_PDF.file]) {
    const imported = await importCommentFile(db, projectId, file(name), { type: "annotated_pdf" });
    expect(imported.ok).toBe(true);
  }
  const visa = await importCommentFile(db, projectId, file(VISA_XLSX.file), {
    type: "review_sheet",
    sheet: VISA_XLSX.commentSheet,
    mapping: { comment: "C" },
  });
  expect(visa.ok).toBe(true);
  return { db, projectId };
}

const DASH = String.fromCodePoint(0x2013);
const PRICES = { input: 2, output: 10 };

/** Runs the CLI in process with the scripted model; everything it prints is collected. */
async function cli(setup: Setup, args: string[], deps: Partial<Deps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const model = new MeasureScript();
  const code = await main([setup.projectId, ...args], {
    io: { out: (l) => out.push(l), err: (l) => err.push(l) },
    session: async () => setup.db,
    model: () => model,
    env: { LLM_PRICE_INPUT_PER_MTOK: "2", LLM_PRICE_OUTPUT_PER_MTOK: "10" },
    ...deps,
  });
  return { code, out, err, model };
}

const line = (out: string[], key: string) => out.find((l) => l.startsWith(`${key}:`)) ?? "";
const runIdOf = (out: string[]) => out.find((l) => l.startsWith("run: "))?.slice(5) ?? "";
/** The figures part of a report: everything from the reconciliation on. */
const figureLines = (out: string[]) =>
  out.slice(out.findIndex((l) => l.startsWith("reconciliation:")));

/** The review loader's view of the project: each comment with its current assessment. */
async function reviewView(db: Db, projectId: string) {
  const rows = await db
    .from("comment")
    .select("id, current_assessment(id, origin, technical_merit)")
    .eq("project_id", projectId)
    .order("id");
  if (rows.error) throw rows.error;
  return rows.data;
}

async function runRows(db: Db, runId: string) {
  const rows = await db.from("assessment").select("*").eq("run_id", runId);
  if (rows.error) throw rows.error;
  return rows.data;
}

// What the fixture says, derived by hand (see the comments), not read from the code under test.
//  - entries: visa 12 (9 comments, 2 empty, 1 merged), annotated.pdf 5 (3 comments, 1 without text,
//    1 shape), the numbered copy 7 (T1-T6 and T7 without text): 24 entries, 18 comments, 6 skipped.
//  - twin: 5 of the 6 numbered-copy remarks quote a line of its own page of the numbered
//    specification (T6 quotes nothing); annotated.pdf quotes only its own sheet title.
//  - T6 ("?") has no candidate; neither has the injected instruction of the review sheet.
//    annotated.pdf's remark on the boiler-room tap shares no word with the specification: its
//    candidates come from the drawing's words around its callout (step 15), read by the local OCR.
//  - run 1 of the script: T1, T2 justified and in scope, T3 unjustified (contract undetermined);
//    T4 cites an invented passage, T5 writes a verdict word: both rejected by the guards.
const EXPECTED = {
  reconciliation: { entries: 24, comments: 18, skipped: 6, gap: 0 },
  skipped: { empty: 2, mergedCell: 1, annotationWithoutText: 2, unsupportedAnnotation: 1 },
  pinned: { paired: { k: 1, n: 2 }, inScope: 6, excludedNoPage: 9, excludedUnpairedDocument: 3 },
  candidates: { k: 5, n: 6 },
  determinedAtLeastOneAxis: { k: 3, n: 18, perRun: [3, 3, 3] },
  determinedBothAxes: { k: 2, n: 18, perRun: [2, 2, 2] },
  // T1 and T2 cite their own page; T3 cites article 2 on page 1, outside pages 2 to 4.
  citationCommenting: { k: 2, n: 6 },
  citationAmongCiting: { k: 2, n: 3 },
  citations: { k: 2, n: 3 },
  outcome: {
    determined: [3, 3, 3],
    undetermined_by_model: [11, 12, 12],
    no_candidate: [2, 2, 2],
    model_error: [0, 1, 0],
    rejected_by_guards: [2, 0, 1],
  },
  // T2 differs between runs 1 and 2 on the technical axis; T4 and T5 are undetermined in every run.
  agreementAll: { technicalMerit: [17, 18], contractStatus: [18, 18], both: [17, 18] },
  agreementDetermined: { technicalMerit: [2, 3], contractStatus: [2, 2], both: [2, 3] },
  // Calls of T1 run 3 and of T5 run 2 have no usage; 16 comments are called in each of 3 passes.
  calls: 48,
  callsWithoutUsage: 2,
  // (1000 * 2 + 200 * 10) / 1e6 per call; 48 calls over 54 rows.
  costPerCall: 0.004,
  costPerRow: (0.004 * 48) / 54,
  stable: { technicalMerit: 2, contractStatus: 2, either: 3, both: 1 },
};

describe("pnpm measure on the fictional set", () => {
  let a: Setup;
  let runId = "";
  let run: Awaited<ReturnType<typeof cli>>;
  let before: Awaited<ReturnType<typeof reviewView>>;

  beforeAll(async () => {
    a = await newProject();
    before = await reviewView(a.db, a.projectId);
  }, 120_000);

  it("a dry run and a plan above --max-calls make no call and write no row", async () => {
    const dry = await cli(a, ["--repeat", "3"]);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("dry run, no call made");
    expect(dry.out).toContain("calls: planned 48, made 0");
    const capped = await cli(a, ["--repeat", "3", "--max-calls", "47"]);
    expect(capped.code).toBe(2);
    expect(capped.out).toContain("calls: planned 48, made 0");
    expect(dry.model.total + capped.model.total).toBe(0);
    const rows = await a.db.from("assessment").select("id").eq("project_id", a.projectId);
    expect(rows.data).toHaveLength(0);
  });

  it("measures 3 passes in place: planned calls = made calls = rows with a duration", async () => {
    run = await cli(a, ["--repeat", "3", "--max-calls", "48"]);
    runId = runIdOf(run.out);
    // The error, if any, names the cause in the failure message.
    expect(run.code, run.err.join("\n")).toBe(0);
    expect(run.out).toContain("calls: planned 48, made 48");
    expect(run.model.total).toBe(EXPECTED.calls);
    const rows = await runRows(a.db, runId);
    expect(rows).toHaveLength(18 * 3);
    expect(rows.every((r) => r.origin === "llm" && r.model === "measure-script")).toBe(true);
    expect(rows.filter((r) => r.duration_ms !== null)).toHaveLength(EXPECTED.calls);
    // A row without call (no candidate) has no duration; the refused call of T5 has one.
    const reasons = (r: { undetermined_reason: string | null }) => r.undetermined_reason ?? "";
    expect(
      rows.filter((r) => reasons(r).includes("noCandidate") && r.duration_ms !== null),
    ).toEqual([]);
    expect(
      rows.filter((r) => reasons(r).includes("modelError") && r.duration_ms !== null),
    ).toHaveLength(1);
  });

  it("figures: every value matches the hand derivation from the fixture", async () => {
    const data = await collect(a.db, a.projectId, runId);
    const f = figures(data, PRICES);
    expect(f.reconciliation).toEqual(EXPECTED.reconciliation);
    expect(f.skippedByReason).toMatchObject(EXPECTED.skipped);
    expect(Object.values(f.skippedByReason).reduce((x, y) => x + y)).toBe(6);
    expect(f.pinned).toEqual(EXPECTED.pinned);
    // The one in-scope comment without a candidate on its pinned page is the note "?" (T6).
    const missing = [...data.candidates].filter(([, ids]) => ids.length === 0);
    expect(missing).toHaveLength(1);
    expect(f.candidates?.census).toEqual(EXPECTED.candidates);
    expect(f.candidates?.sample).toBeNull();
    expect(f.determinedAtLeastOneAxis).toEqual(EXPECTED.determinedAtLeastOneAxis);
    expect(f.determinedBothAxes).toEqual(EXPECTED.determinedBothAxes);
    expect(f.citationOnPinnedPage).toMatchObject({
      commentsWithCitation: { ...EXPECTED.citationCommenting, perRun: [2, 2, 2] },
      amongCiting: { ...EXPECTED.citationAmongCiting, perRun: [2, 2, 2] },
      citations: EXPECTED.citations,
      citingOnlyOtherDocument: 0,
    });
    expect(f.outcome).toEqual(EXPECTED.outcome);
    for (const r of [0, 1, 2])
      expect(Object.values(f.outcome).reduce((sum, perRun) => sum + (perRun[r] ?? 0), 0)).toBe(18);
    expect(f.guardReasons).toMatchObject({
      invalidCitation: [1, 0, 0],
      verdictWord: [1, 0, 1],
      modelError: [0, 1, 0],
      noCandidate: [2, 2, 2],
      other: [0, 0, 0],
    });
    expect(f.time).toMatchObject({ n: EXPECTED.calls, notRecorded: 0 });
    expect(f.tokens).toEqual({
      meanInput: 1000,
      meanOutput: 200,
      n: EXPECTED.calls - EXPECTED.callsWithoutUsage,
      callsWithoutUsage: EXPECTED.callsWithoutUsage,
    });
    expect(f.cost).toEqual({
      perCall: expect.closeTo(EXPECTED.costPerCall, 12),
      perComment: expect.closeTo(EXPECTED.costPerRow, 12),
    });
    const [tk, tn] = EXPECTED.agreementAll.technicalMerit;
    expect(f.agreement).toMatchObject({ runs: 3, incomplete: 0 });
    expect(f.agreement?.full.all.technicalMerit).toEqual({ numerator: tk, denominator: tn });
    expect(f.agreement?.full.all.contractStatus).toEqual({ numerator: 18, denominator: 18 });
    expect(f.agreement?.full.all.both).toEqual({ numerator: 17, denominator: 18 });
    expect(f.agreement?.full.determined.technicalMerit).toEqual({ numerator: 2, denominator: 3 });
    expect(f.agreement?.full.determined.contractStatus).toEqual({ numerator: 2, denominator: 2 });
    expect(f.agreement?.full.determined.both).toEqual({ numerator: 2, denominator: 3 });
    // Only runs 1 and 2: the same two comments differ or not, T2 changes between them.
    expect(f.agreement?.firstTwo.all.technicalMerit).toEqual({ numerator: 17, denominator: 18 });
    expect(f.agreement?.stable).toEqual({ n: 18, ...EXPECTED.stable });
    expect(f.legacyOnSample).toBeNull();
  });

  it("the printed report carries the same figures, one line per figure, in the documented order", () => {
    const keys = [
      "calls",
      "reconciliation",
      "skipped_by_reason",
      "pinned_page",
      "candidates_containing_pinned_page",
      "determined_at_least_one_axis",
      "determined_both_axes",
      "citation_on_pinned_page",
      "outcome",
      "guard_reasons",
      "time_per_call_s",
      "tokens_per_call",
      "cost_per_comment",
      "agreement",
      "stable_and_determined",
      "legacy_on_sample",
    ];
    const at = keys.map((k) => run.out.findIndex((l) => l.startsWith(`${k}:`)));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(line(run.out, "determined_at_least_one_axis")).toBe(
      `determined_at_least_one_axis: 3/18 16.7 % [5.8${DASH}39.2] | per run: 3 3 3`,
    );
    expect(line(run.out, "adapter")).toBe("adapter: simulated: NOT EVIDENCE");
    expect(line(run.out, "cost_per_comment")).toMatch(
      /^cost_per_comment: 0\.003556 \(per call 0\.004000\)$/,
    );
    expect(line(run.out, "tokens_per_call")).toContain("calls without usage 2");
    expect(line(run.out, "candidates_containing_pinned_page")).toBe(
      "candidates_containing_pinned_page: census 5/6 83.3 %",
    );
  });

  it("leaves the current assessments and the review loader as they were", async () => {
    expect(await reviewView(a.db, a.projectId)).toEqual(before);
    const current = await a.db
      .from("current_assessment")
      .select("id")
      .eq("project_id", a.projectId);
    expect(current.data).toEqual([]);
    // The report on the current rows has nothing to measure: it says so instead of printing zeros.
    const report = await cli(a, ["--rows", "current"]);
    expect(report.code).toBe(2);
    expect(report.out).toEqual([]);
    expect(report.err.join("\n")).toContain("no row in this set");
    const legacy = await cli(a, ["--rows", "legacy"]);
    expect(legacy.code).toBe(2);
  });

  it("--rows <run id> reprints the same figures without any call", async () => {
    const again = await cli(a, ["--rows", runId]);
    expect(again.code).toBe(0);
    expect(again.model.total).toBe(0);
    expect(line(again.out, "calls")).toBe("calls: none made (report only)");
    expect(figureLines(again.out).slice(1)).toEqual(figureLines(run.out).slice(1));
  });

  it("prints no file name, comment, passage or e-mail, and only a code for an unexpected error", async () => {
    const secret = CCTP_NUMBERED_ANNOTATED.remarks.map((r) => r.quote).filter(Boolean)[0] ?? "";
    expect(secret.length).toBeGreaterThan(20);
    const leaking = await cli(a, ["--repeat", "1", "--max-calls", "16"], {
      model: () => ({
        model: "leaky",
        assess: async () => {
          throw new Error(secret);
        },
      }),
    });
    expect(leaking.code).toBe(2);
    expect(leaking.err).toEqual(["cannot measure: unexpected error: Error"]);
    expect(leaking.out.some((l) => /^calls: planned 16, made \d+$/.test(l))).toBe(true);

    const everything = [...run.out, ...leaking.out, ...leaking.err].join("\n");
    const forbidden = [
      CCTP_NUMBERED.file,
      CCTP_NUMBERED_ANNOTATED.file,
      ANNOTATED_PDF.file,
      VISA_XLSX.file,
      ".pdf",
      ".xlsx",
      "@",
      ...CCTP_NUMBERED_ANNOTATED.remarks.flatMap((r) => [r.contents, r.quote]).filter(Boolean),
      ...CCTP_NUMBERED.sections.flatMap((s) => s.segments.flatMap((g) => g.body)),
      ...VISA_XLSX.comments.map((c) => c.text),
      ...ANNOTATED_PDF.comments.map((c) => c.contents ?? ""),
    ];
    for (const text of forbidden) if (text) expect(everything).not.toContain(text);
  });

  it("a second user gets exit 2 and no number", async () => {
    const stranger = await newUser();
    const refused = await cli(a, ["--rows", runId], { session: async () => stranger.db });
    expect(refused.code).toBe(2);
    expect(refused.out).toEqual([]);
    expect(refused.err).toEqual(["cannot measure: project not found"]);
    const refusedRun = await cli(a, ["--repeat", "1", "--max-calls", "20"], {
      session: async () => stranger.db,
    });
    expect(refusedRun.code).toBe(2);
    expect(refusedRun.model.total).toBe(0);
  });

  it("mints a session that sees only the owner's own project, and measures with it", async () => {
    const other = await newProject();
    const minted = await ownerSession(a.projectId);
    const visible = await minted.from("project").select("id");
    expect(visible.data).toEqual([{ id: a.projectId }]);
    const foreign = await minted.from("project").select("id").eq("id", other.projectId);
    expect(foreign.data).toEqual([]);
    // The default session of the CLI is this one.
    const out: string[] = [];
    const code = await main([a.projectId, "--rows", runId], {
      io: { out: (l) => out.push(l), err: () => undefined },
      env: { LLM_PRICE_INPUT_PER_MTOK: "2", LLM_PRICE_OUTPUT_PER_MTOK: "10" },
    });
    expect(code).toBe(0);
    expect(figureLines(out).slice(1)).toEqual(figureLines(run.out).slice(1));
  });
});

describe("a project with earlier proposals, a human decision and a sample", () => {
  let b: Setup;
  let humanComment = "";
  let current: { comment_id: string; id: string }[];

  beforeAll(async () => {
    b = await newProject();
    const legacy = await assessProject(b.db, new MeasureScript(), b.projectId);
    expect(legacy.remaining).toBe(0);
    const text = CCTP_NUMBERED_ANNOTATED.remarks.find((r) => r.id === "T2")?.contents ?? "";
    const comment = await b.db
      .from("comment")
      .select("id, current_assessment(id)")
      .eq("project_id", b.projectId)
      .eq("original_text", text)
      .single();
    if (comment.error) throw comment.error;
    humanComment = comment.data.id;
    const decided = await b.db.rpc("record_assessment", {
      p_comment_id: humanComment,
      p_revises_id: comment.data.current_assessment[0]?.id,
      p_technical_merit: "partially_justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Voir le CCTP.",
      p_origin: "human",
      p_status: "validated",
    });
    if (decided.error) throw decided.error;
    const rows = await b.db
      .from("current_assessment")
      .select("id, comment_id")
      .eq("project_id", b.projectId);
    if (rows.error) throw rows.error;
    current = rows.data;
  }, 120_000);

  it("excludes and counts the human-decided comment, and runs the sample of the frame only", async () => {
    const frame = await loadFrame(b.db, b.projectId);
    expect(frame.humans).toBe(1);
    expect(frame.frame).toHaveLength(17);
    const sample = sampleFrame(frame.frame, 6, 42);
    const run = await cli(b, [
      "--repeat",
      "2",
      "--sample",
      "6",
      "--seed",
      "42",
      "--max-calls",
      "100",
    ]);
    // The error, if any, names the cause in the failure message.
    expect(run.code, run.err.join("\n")).toBe(0);
    expect(run.out[0]).toMatch(/^plan: frame 17, humans excluded 1, sample 6, seed 42, passes 2, /);
    expect(line(run.out, "sample")).toBe("sample: 6 of 17");
    expect(line(run.out, "humans_excluded")).toBe("humans_excluded: 1");
    expect(line(run.out, "seed")).toBe("seed: 42");
    const rows = await runRows(b.db, runIdOf(run.out));
    expect(rows).toHaveLength(12);
    expect(new Set(rows.map((r) => r.comment_id))).toEqual(new Set(sample.map((s) => s.id)));
    expect(rows.some((r) => r.comment_id === humanComment)).toBe(false);
    expect(rows.filter((r) => r.duration_ms !== null)).toHaveLength(run.model.total);
    // The earlier proposals are still the current ones.
    const after = await b.db
      .from("current_assessment")
      .select("id, comment_id")
      .eq("project_id", b.projectId);
    expect(after.data).toEqual(current);
    // Their first rows are set beside the run, on the sampled comments that have one.
    const legacyLine = line(run.out, "legacy_on_sample");
    expect(legacyLine).toMatch(/same axes as run 1: \d+\/\d+$/);
    const [, same, of] = legacyLine.match(/same axes as run 1: (\d+)\/(\d+)$/) ?? [];
    expect(same).toBe(of);
    // The sample shows its own search-recall line next to the census.
    expect(line(run.out, "candidates_containing_pinned_page")).toMatch(
      /census 5\/6 83\.3 % \| sample \d+\/\d+/,
    );
  });

  it("--rows legacy reads the untagged LLM rows; --rows current leaves the human one out", async () => {
    const legacy = await collect(b.db, b.projectId, "legacy");
    expect(legacy.set).toHaveLength(18);
    expect(figures(legacy).determinedAtLeastOneAxis).toMatchObject({ k: 3, n: 18 });
    expect(figures(legacy).legacyOnSample).toBeNull();
    const now = await collect(b.db, b.projectId, "current");
    expect(now.set).toHaveLength(17);
    expect(figures(now).header).toMatchObject({ humansExcluded: 1, sample: { k: 17, of: 17 } });
  });

  it("selects the same (digest, ordinal) keys for the same seed after a second import", async () => {
    const [c, d] = [await newProject(), await newProject()];
    const key = (f: { sha256: string; ordinal: number }) => `${f.sha256}:${f.ordinal}`;
    const [frameC, frameD] = [
      await loadFrame(c.db, c.projectId),
      await loadFrame(d.db, d.projectId),
    ];
    // Different comment ids, same keys: it is the key that survives a re-import.
    expect(frameC.frame.map((f) => f.id)).not.toEqual(frameD.frame.map((f) => f.id));
    expect(frameC.frame.map(key)).toEqual(frameD.frame.map(key));
    expect(new Set(frameC.frame.map(key)).size).toBe(18);
    const sampleC = sampleFrame(frameC.frame, 8, 7).map(key);
    expect(sampleC).toHaveLength(8);
    expect(sampleFrame(frameD.frame, 8, 7).map(key)).toEqual(sampleC);
  });

  it("the database refuses a run row over a human decision, a human run row and a revised run row", async () => {
    const base = {
      p_comment_id: humanComment,
      p_technical_merit: "undetermined" as const,
      p_contract_status: "undetermined" as const,
      p_proposed_reply: "",
      p_origin: "llm" as const,
      p_status: "proposed" as const,
      p_model: "measure-script",
      p_prompt_version: "test",
    };
    const over = await b.db.rpc("record_assessment", { ...base, p_run_id: crypto.randomUUID() });
    expect(over.error?.message).toMatch(/^human decision exists/);

    const run = await cli(b, ["--repeat", "1", "--max-calls", "100"]);
    const tagged = (await runRows(b.db, runIdOf(run.out)))[0];
    if (!tagged) throw new Error("no run row");
    const human = await b.db.rpc("record_assessment", {
      ...base,
      p_comment_id: tagged.comment_id,
      p_origin: "human",
      p_status: "validated",
      p_run_id: crypto.randomUUID(),
    });
    expect(human.error?.code).toBe("23514");
    const revised = await b.db.rpc("record_assessment", {
      ...base,
      p_comment_id: tagged.comment_id,
      p_origin: "human",
      p_status: "validated",
      p_revises_id: tagged.id,
    });
    expect(revised.error?.code).toBe("23503");
  });
});
