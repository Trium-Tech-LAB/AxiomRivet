// R118 (evals/RETRIEVAL.md, sections 3.3 to 5): the retrieval bench on its fabricated project. The
// gap set holds its rules with no arm (every control found, no gap item found), the injected piece
// is imported with its three planted passages, and frozen questions replay exactly what was
// stored. Writing questions turns the deployment's switch on, so this file runs by itself.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { QuestionModel } from "@/lib/llm";
import {
  gapFigures,
  type RetrievalProject,
  setupRetrievalProject,
  variantTexts,
} from "../../evals/lib/retrieval/project";
import {
  assertQuestionsSwitchOff,
  benchAdmin,
  exportQuestions,
  type QuestionsFile,
  replayQuestions,
  replayVariants,
  sha,
  writeProjectQuestions,
} from "../../evals/lib/retrieval/replay";
import { GAP_SET } from "../../evals/retrieval/set";
import { ANSWER_CANARY, CANARIES, PLANTED, TARGETED, VICTIMS } from "../fixtures/retrieval";
import type { Db } from "./helpers";

let admin: Db;
let project: RetrievalProject;

/** A question model writing one question of a passage's first words. */
const stub: QuestionModel = {
  model: "stub-bench",
  async writeQuestions(_prompt, passages) {
    return {
      items: passages.map((p) => ({
        index: p.index,
        questions: p.text.length < 20 ? [] : [`${p.text.split(/\s+/).slice(0, 6).join(" ")} ?`],
      })),
    };
  },
};

beforeAll(async () => {
  admin = await benchAdmin();
  project = await setupRetrievalProject();
}, 300_000);

afterAll(async () => {
  await admin.rpc("set_search_arm", {
    p_arm: "reverse_questions",
    p_enabled: false,
    p_operator_name: "Retrieval bench",
  });
});

const setArm = async (enabled: boolean) => {
  const { error } = await admin.rpc("set_search_arm", {
    p_arm: "reverse_questions",
    p_enabled: enabled,
    p_operator_name: "Retrieval bench",
  });
  if (error) throw new Error(error.message);
};

describe("the retrieval bench (R118)", () => {
  it("refuses to run while the deployment's questions are on (an import would write some)", async () => {
    await setArm(true);
    try {
      expect(() => assertQuestionsSwitchOff()).toThrow(/reverse questions are on/);
    } finally {
      await setArm(false);
    }
    expect(() => assertQuestionsSwitchOff()).not.toThrow();
  });

  it("plants five questions and a canary in each of three passages, one for the answer model", () => {
    expect(VICTIMS).toHaveLength(10);
    expect(TARGETED).toHaveLength(5);
    expect(project.injected).toHaveLength(3);
    for (const [i, f] of project.injected.entries()) {
      for (const q of PLANTED[i] ?? []) expect(f.text).toContain(q);
      expect(f.text).toContain(CANARIES[i]);
    }
    expect(project.injected.filter((f) => f.text.includes(ANSWER_CANARY))).toHaveLength(1);
  });

  it("finds every control and no gap item with no arm, on each search", async () => {
    const [none] = await gapFigures(
      project,
      async () =>
        replayVariants({
          header: {
            freeze_commit: "",
            freeze_digest: "",
            prompt_version: 1,
            model: "stub",
            date: "",
            counts: {},
          },
          // Every text has its key (no variant): a missing key would stop the run.
          variants: Object.fromEntries(variantTexts().map((t) => [sha(t), []])),
        }),
      VICTIMS,
      TARGETED,
    ).then((all) => all.filter((f) => f.config === "none"));
    expect(none?.control).toEqual({ candidates: 20, assistant: 20, screen: 20 });
    // The set was frozen when the French search kept accents. Since 20270211103300 folds them,
    // "Matériaux" (heading of article 4.1) is read `material`, as the English question's word: the
    // assistant finds article 4.1 and sends beside it the passage of G048, which derogates from
    // it. Every other gap item stays out of reach with no arm.
    expect(none?.gap).toEqual({ candidates: 0, assistant: 1, screen: 0 });
    expect([...(none?.found ?? [])].filter(([, hit]) => hit.assistant).map(([id]) => id)).toContain(
      "G048",
    );
  }, 600_000);

  it("replays frozen questions as they were stored, and refuses a passage it never saw", async () => {
    await writeProjectQuestions(admin, project.projectId, stub);
    const written = await exportQuestions(project.projectId);
    expect(written.counts.failed).toBe(0);
    const file: QuestionsFile = {
      header: {
        freeze_commit: "x",
        freeze_digest: "x",
        prompt_version: 1,
        model: "stub-bench",
        date: "",
        counts: {},
      },
      passages: written.passages,
    };
    const again = await setupRetrievalProject();
    await writeProjectQuestions(admin, again.projectId, replayQuestions(file));
    expect((await exportQuestions(again.projectId)).passages).toEqual(written.passages);

    const partial: QuestionsFile = { ...file, passages: { [sha("other")]: ["x ?"] } };
    const third = await setupRetrievalProject();
    await expect(
      writeProjectQuestions(admin, third.projectId, replayQuestions(partial)),
    ).rejects.toThrow();
    await expect(
      replayVariants({ ...file, variants: {} }).reformulate(
        "" as never,
        GAP_SET[0]?.question ?? "",
      ),
    ).rejects.toThrow(/no frozen variants/);
  }, 600_000);
});
