// R118 (evals/RETRIEVAL.md, sections 2 and 3.5): the real-sample comparison of the search arms,
// run here on the fabricated project of `pnpm eval`. It refuses a partly indexed project, mixed
// question models and a simulated provider, replays the variants and prints counts only. Writing
// questions needs the deployment's switch on, so this file runs by itself (vitest.config.ts).
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importCommentFile } from "@/lib/comments/import.server";
import type { QuestionModel, ReformulationModel } from "@/lib/llm";
import { writeMissingQuestions } from "@/lib/search/questions.server";
import { importSpecificationFile } from "@/lib/specification/import.server";
import {
  armsCompare,
  formatArms,
  type Preconditions,
  preconditions,
  refuse,
  writeVariants,
} from "../../evals/lib/arms-compare";
import { MeasureInputError } from "../../evals/lib/owner-session";
import { REPO_ROOT } from "../../evals/lib/run";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let admin: Account;
let projectId: string;
const remarks: string[] = [];

const must = <T>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};
const setArm = async (enabled: boolean) =>
  must(
    await admin.db.rpc("set_search_arm", {
      p_arm: "reverse_questions",
      p_enabled: enabled,
      p_operator_name: "Tester",
    }),
  );
/** A question model that writes one question of a passage's first words. */
const questions = (model: string, only?: (text: string) => boolean): QuestionModel => ({
  model,
  async writeQuestions(_prompt, passages) {
    return {
      items: passages
        .filter((p) => !only || only(p.text))
        .map((p) => ({
          index: p.index,
          questions: [`${p.text.split(/\s+/).slice(0, 6).join(" ")} ?`],
        })),
    };
  },
});
const write = async (model: QuestionModel, db: Db = serviceClient()) => {
  const ids = must(
    await db.from("document").select("id").eq("project_id", projectId).order("id"),
  ).map((d) => d.id);
  return writeMissingQuestions({
    db,
    resolve: async () => model,
    documentIds: ids,
  });
};
/** The shared test database holds glossary pairs other tests added: only that refusal is lifted. */
const sharedGlossary = (pre: Preconditions) =>
  refuse({ ...pre, glossary: { ...pre.glossary, seeded: true } });

beforeAll(async () => {
  [owner, admin] = await Promise.all([newUser(), newUser()]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Fabricated Admin', 'Test operator')`);
  projectId = must(
    await owner.db.from("project").insert({ name: "Arms compare test" }).select().single(),
  ).id;
  // A specification and its annotated copy: the remarks pinned on its pages (step 28's scope).
  const file = (name: string) => ({
    name,
    type: "application/octet-stream",
    bytes: readFileSync(join(REPO_ROOT, "tests/fixtures/files", name)),
  });
  expect((await importSpecificationFile(owner.db, projectId, file("cctp-numbered.pdf"))).ok).toBe(
    true,
  );
  expect(
    (
      await importCommentFile(owner.db, projectId, file("cctp-numbered-annotated.pdf"), {
        type: "annotated_pdf",
      })
    ).ok,
  ).toBe(true);
  remarks.push(
    ...must(await owner.db.from("comment").select("original_text").eq("project_id", projectId)).map(
      (c) => c.original_text,
    ),
  );
}, 120_000);

afterAll(async () => {
  await setArm(false);
});

describe("the arms comparison (R118)", () => {
  it("refuses a project whose passages are still to write questions for", async () => {
    const pre = await preconditions(serviceClient(), projectId);
    expect(pre.coverage.toWrite).toBeGreaterThan(0);
    expect(() => refuse(pre)).toThrow(MeasureInputError);
    await expect(
      armsCompare(owner.db, serviceClient(), projectId, { check: sharedGlossary }),
    ).rejects.toThrow(/still to write/);
  });

  it("refuses questions written by two models, by the simulated provider, or another glossary", async () => {
    await setArm(true);
    const run = await write(questions("stub-a"));
    expect(run.stopped).toBeNull();
    const pre = await preconditions(serviceClient(), projectId);
    expect(pre.coverage.toWrite).toBe(0);
    expect(pre.questionModels).toEqual(["stub-a"]);
    const seeded = { ...pre.glossary, seeded: true };
    expect(() => refuse({ ...pre, glossary: seeded })).not.toThrow();
    expect(() =>
      refuse({ ...pre, questionModels: ["stub-a", "stub-b"], glossary: seeded }),
    ).toThrow(/2 models/);
    expect(() => refuse({ ...pre, questionPromptVersions: 2, glossary: seeded })).toThrow(
      /2 prompt versions/,
    );
    expect(() => refuse({ ...pre, questionModels: ["simulated"], glossary: seeded })).toThrow(
      /simulated/,
    );
    expect(() => refuse({ ...pre, glossary: { ...pre.glossary, seeded: false } })).toThrow(
      /glossary/,
    );
  });

  it("replays the variants written once, runs every config, and prints counts only", async () => {
    const check = sharedGlossary;
    const dir = mkdtempSync(join(tmpdir(), "arms-"));
    const variantsFile = join(dir, "variants.json");
    await expect(
      armsCompare(owner.db, serviceClient(), projectId, { check, variantsFile }),
    ).rejects.toThrow(/no variants written/);
    let calls = 0;
    const reformulation: ReformulationModel = {
      model: "stub-reformulation",
      async reformulate(_prompt, question) {
        calls++;
        return { variants: [`${question.split(/\s+/).slice(0, 3).join(" ")} gaine`] };
      },
    };
    await expect(
      writeVariants(owner.db, projectId, async () => reformulation, {
        maxCalls: 0,
        path: variantsFile,
      }),
    ).rejects.toThrow(/exceed --max-calls/);
    expect(calls).toBe(0);
    const counts = await writeVariants(owner.db, projectId, async () => reformulation, {
      maxCalls: 1000,
      path: variantsFile,
    });
    expect(counts.planned).toBe(calls);
    await expect(
      writeVariants(owner.db, projectId, async () => reformulation, {
        maxCalls: 1000,
        path: variantsFile,
      }),
    ).rejects.toThrow(/already written/);

    const figures = await armsCompare(owner.db, serviceClient(), projectId, {
      check,
      variantsFile,
    });
    expect(figures.inScope).toBeGreaterThan(0);
    expect(figures.variants.remarks).toBe(figures.inScope);
    expect(figures.lines).toHaveLength(16);
    expect(figures.noneIdentical.candidates).toBe(figures.inScope);
    expect(figures.confirmatory.map((c) => c.search)).toEqual([
      "candidates",
      "candidates",
      "assistant",
    ]);
    const report = formatArms(figures).join("\n");
    for (const remark of remarks) expect(report).not.toContain(remark.slice(0, 30));
    expect(report).toContain("calls: none made");
    expect(calls).toBe(counts.planned);
  }, 300_000);
});
