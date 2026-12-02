import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assessComment } from "@/lib/assessment/assess.server";
import type {
  AssessmentModel,
  CandidateFragment,
  LlmAssessment,
  ModelAnswer,
  Prompt,
} from "@/lib/llm";
import { type Db, digest, newUser } from "./helpers";

const PASSAGE = "Les gaines rectangulaires sont en tole galvanisee de classe B.";

/** Answers in turn from a list, with usage, and counts its calls. */
class Turns implements AssessmentModel {
  readonly model = "stability-test";
  calls = 0;
  constructor(private answers: ((candidates: CandidateFragment[]) => LlmAssessment)[]) {}
  async assess(_prompt: Prompt, candidates: CandidateFragment[]): Promise<ModelAnswer> {
    const answer = this.answers[this.calls++ % this.answers.length];
    if (!answer) throw new Error("no answer");
    return { ...answer(candidates), usage: { inputTokens: 100, outputTokens: 10 } };
  }
}

const says =
  (
    technical_merit: LlmAssessment["technical_merit"],
    contract_status: LlmAssessment["contract_status"],
  ) =>
  (candidates: CandidateFragment[]): LlmAssessment => ({
    technical_merit,
    contract_status,
    citations: [{ fragment_id: candidates[0]?.id ?? "", passage: PASSAGE }],
    proposed_reply: "Voir l'article 3.",
    missing_information: "",
  });

async function oneComment(db: Db) {
  const project = await db.from("project").insert({ name: "Stability" }).select("id").single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const spec = await db.rpc("import_specification", {
    p_project_id: projectId,
    p_file_name: "cctp.pdf",
    p_sha256: digest(),
    p_storage_path: `${projectId}/cctp-${randomUUID()}`,
    p_fragments: [{ ordinal: 0, section_path: ["3 Gaines"], article: "3", page: 1, text: PASSAGE }],
  });
  if (spec.error) throw spec.error;
  const sheet = await db.rpc("import_comments", {
    p_project_id: projectId,
    p_type: "review_sheet",
    p_file_name: "visa.xlsx",
    p_sha256: digest(),
    p_storage_path: `${projectId}/visa-${randomUUID()}`,
    p_source_entry_count: 1,
    p_skipped_entries: [],
    p_comments: [
      {
        ordinal: 0,
        anchor: { kind: "cell", sheet: "Visa", cell: "C2" },
        original_text: "Classe des gaines rectangulaires ?",
      },
    ],
  });
  if (sheet.error) throw sheet.error;
  const comment = await db.from("comment").select("id").eq("project_id", projectId).single();
  if (comment.error) throw comment.error;
  return comment.data.id;
}

async function rows(db: Db, commentId: string) {
  const all = await db
    .from("assessment")
    .select("run_id, technical_merit, contract_status, undetermined_reason, input_tokens")
    .eq("comment_id", commentId)
    .order("seq");
  const current = await db
    .from("current_assessment")
    .select("technical_merit, contract_status, undetermined_reason, input_tokens, run_id")
    .eq("comment_id", commentId)
    .single();
  return { all: all.data ?? [], current: current.data };
}

describe("assessment by three runs (step 16)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("records every run, keeps the axes they agree on, and sums their usage", async () => {
    vi.stubEnv("ASSESSMENT_RUNS", "3");
    const { db } = await newUser();
    const commentId = await oneComment(db);
    const model = new Turns([says("justified", "in_scope"), says("justified", "disputed")]);
    expect(await assessComment(db, model, commentId)).toBe("assessed");
    expect(model.calls).toBe(3);
    const { all, current } = await rows(db, commentId);
    const votes = all.filter((r) => r.run_id !== null);
    expect(votes).toHaveLength(3);
    expect(new Set(votes.map((r) => r.run_id)).size).toBe(1);
    expect(current).toMatchObject({
      technical_merit: "justified",
      contract_status: "undetermined",
      run_id: null,
      input_tokens: 300,
    });
  });

  it("gives undetermined, reason unstable, when no axis is common to the runs", async () => {
    vi.stubEnv("ASSESSMENT_RUNS", "3");
    const { db } = await newUser();
    const commentId = await oneComment(db);
    const model = new Turns([says("justified", "in_scope"), says("unjustified", "disputed")]);
    expect(await assessComment(db, model, commentId)).toBe("undetermined");
    const { current } = await rows(db, commentId);
    expect(current).toMatchObject({
      technical_merit: "undetermined",
      contract_status: "undetermined",
      undetermined_reason: "unstable",
    });
  });

  it("makes one call per assessment when the setting says one run", async () => {
    vi.stubEnv("ASSESSMENT_RUNS", "1");
    const { db } = await newUser();
    const commentId = await oneComment(db);
    const model = new Turns([says("justified", "in_scope")]);
    await assessComment(db, model, commentId);
    expect(model.calls).toBe(1);
    expect((await rows(db, commentId)).all).toHaveLength(1);
  });
});
