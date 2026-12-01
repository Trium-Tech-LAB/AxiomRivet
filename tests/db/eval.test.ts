import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EvalInputError } from "../../evals/lib/norm.ts";
import { parseReference, writeCitations, writeReference } from "../../evals/lib/reference.ts";
import { REPO_ROOT, run } from "../../evals/lib/run.ts";
import { scoreTiming } from "../../evals/lib/score.ts";
import { EVAL_CITATIONS, EVAL_EXPECTED, EVAL_REFERENCE, EVAL_SET } from "../fixtures/expected";

const files = join(REPO_ROOT, "tests/fixtures/files");
const input = {
  referencePath: join(files, EVAL_SET.reference),
  proposalsPath: join(files, EVAL_SET.proposals),
  judgementsPath: join(files, EVAL_SET.citations),
};

const categories = (wrong: { id: string; category: string }[]) => {
  const out: Record<string, string[]> = {};
  for (const w of wrong) out[w.category] = [...(out[w.category] ?? []), w.id];
  return out;
};

describe("evaluation bench, fictional set", () => {
  it("scores every measure as written by hand in expected.ts", async () => {
    const { score } = await run(input);
    const e = EVAL_EXPECTED;

    expect(score.m1.matched).toBe(e.m1.matched);
    expect(score.m1.total).toBe(e.m1.total);
    expect(score.m1.reportedMisses).toEqual(e.m1.reportedMisses);
    expect(score.m1.unreportedMisses).toEqual(e.m1.unreportedMisses);
    expect(score.m1.extras).toHaveLength(e.m1.extras);

    expect(score.m2.right).toBe(e.m2.right);
    expect(score.m2.total).toBe(e.m2.total);
    expect(categories(score.m2.wrong)).toEqual(e.m2.wrong);

    expect(score.m3.displayed).toBe(e.m3.displayed);
    expect(score.m3.failures3a).toHaveLength(e.m3.failures3a);
    expect(score.m3.toJudge).toHaveLength(e.m3.toJudge);
    expect(score.m3.judgedWrong).toBe(e.m3.judgedWrong);
    expect(score.m3.judgedOnTopic).toBe(e.m3.judgedOnTopic);
    expect(score.m3.pending).toHaveLength(e.m3.pending);

    expect(score.axes.technicalMerit).toEqual(e.axes.technicalMerit);
    expect(score.axes.contractStatus).toEqual(e.axes.contractStatus);
    expect(score.axes.outOfScope).toEqual(e.axes.outOfScope);

    const t = scoreTiming(EVAL_REFERENCE.timing);
    expect(t.without?.perComment).toBe(e.m4.withoutPerComment);
    expect(t.withTool?.perComment).toBe(e.m4.withPerComment);
    expect(t.ratio).toBeCloseTo(e.m4.ratio, 10);
  });

  it("leaves measure 3 pending, and lists the citations, when a judgement is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "eval-"));
    const judgementsPath = join(dir, "partial.citations.xlsx");
    writeFileSync(
      judgementsPath,
      await writeCitations(
        EVAL_CITATIONS.map((r) => (r.id === "B5" ? { ...r, judgement: "" } : r)),
      ),
    );
    const result = await run({ ...input, judgementsPath });
    expect(result.score.m3.pending.map((c) => c.id)).toEqual(["B5"]);
    expect(result.score.m3.judgedWrong).toBe(1);
    expect(result.citationRows).toHaveLength(EVAL_CITATIONS.length);
  });

  it("refuses to replay a source outside tests/fixtures", async () => {
    const dir = mkdtempSync(join(tmpdir(), "eval-"));
    const referencePath = join(dir, "outside.xlsx");
    const sources = EVAL_REFERENCE.sources.map((s) =>
      s.source === "visa" ? { ...s, path: "corpus/visa.xlsx" } : s,
    );
    writeFileSync(referencePath, await writeReference({ ...EVAL_REFERENCE, sources }));
    await expect(run({ ...input, referencePath })).rejects.toThrow(/outside tests\/fixtures/);
  });

  it("stops with an input error on an unresolved passage", async () => {
    const dir = mkdtempSync(join(tmpdir(), "eval-"));
    const referencePath = join(dir, "unresolved.xlsx");
    const comments = EVAL_REFERENCE.comments.map((c) =>
      c.id === "V-C3"
        ? {
            ...c,
            refs: [
              {
                article: "3.2.1",
                passage: "Un passage qui ne figure dans aucun fragment du CCTP.",
              },
            ],
          }
        : c,
    );
    writeFileSync(referencePath, await writeReference({ ...EVAL_REFERENCE, comments }));
    await expect(run({ ...input, referencePath })).rejects.toThrow(EvalInputError);
  });

  describe("live assessment without a provider", () => {
    const noProvider = { ANTHROPIC_API_KEY: "", LLM_MODEL: "", LLM_PROVIDER: "" };
    afterEach(() => vi.unstubAllEnvs());

    it("refuses to simulate, and names the three settings", async () => {
      for (const [name, value] of Object.entries(noProvider)) vi.stubEnv(name, value);
      const failure = await run({ ...input, proposalsPath: null }).catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(EvalInputError);
      for (const name of ["LLM_PROVIDER", "ANTHROPIC_API_KEY", "LLM_MODEL"])
        expect((failure as Error).message).toContain(name);
    });

    it("exits with code 2 from the command line", () => {
      const dir = mkdtempSync(join(tmpdir(), "eval-"));
      const referencePath = join(dir, "no-proposals.xlsx");
      copyFileSync(input.referencePath, referencePath);
      const result = spawnSync("pnpm", ["eval", referencePath], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: { ...process.env, ...noProvider },
      });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("LLM_PROVIDER");
    });
  });

  it("parses the empty template to zero rows", async () => {
    const bytes = new Uint8Array(
      await (await import("node:fs/promises")).readFile(
        join(REPO_ROOT, "evals/reference-template.xlsx"),
      ),
    );
    expect(await parseReference(bytes, "template")).toEqual({
      sources: [],
      comments: [],
      timing: [],
    });
  });
});
