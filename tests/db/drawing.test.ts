import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assessComment } from "@/lib/assessment/assess.server";
import { importCommentFile } from "@/lib/comments/import.server";
import type { AssessmentModel, CandidateFragment, LlmAssessment, Prompt } from "@/lib/llm";
import { drawingContext, OCR_ENGINE } from "@/lib/ocr/context.server";
import { readReview } from "@/lib/review.server";
import { DRAWING_FIXTURE } from "../fixtures/drawing";
import { type Db, newUser, serviceClient, storedAt } from "./helpers";

const FILES = join(import.meta.dirname, "../fixtures/files");

/** Records every prompt; answers with what the script returns. */
class RecordingModel implements AssessmentModel {
  readonly model = "drawing-test";
  readonly prompts: Prompt[] = [];
  constructor(private script: (candidates: CandidateFragment[]) => LlmAssessment) {}
  async assess(prompt: Prompt, candidates: CandidateFragment[]) {
    this.prompts.push(prompt);
    return this.script(candidates);
  }
}

const undetermined: LlmAssessment = {
  technical_merit: "undetermined",
  contract_status: "undetermined",
  citations: [],
  proposed_reply: "",
  missing_information: "",
};

/** A project with the fabricated drawing and a specification whose words meet its labels. */
async function drawingProject(db: Db) {
  const project = await db.from("project").insert({ name: "Drawing" }).select("id").single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const spec = await db.rpc("import_specification", {
    p_project_id: projectId,
    p_file_name: "cctp.pdf",
    ...storedAt(projectId),
    p_fragments: [
      "La CTA 01 assure un debit de soufflage de 4000 m3/h en marche nominale.",
      "Les gaines rectangulaires 400x300 sont en tole galvanisee de classe B.",
      "La VMC 02 dessert les sanitaires du rez-de-chaussee.",
      "Aucun defaut signale ne peut etre ignore lors de la mise en service de la CTA.",
    ].map((text, ordinal) => ({
      ordinal,
      section_path: [`Article ${ordinal + 1}`],
      article: `${ordinal + 1}`,
      page: ordinal + 1,
      text,
    })),
  });
  if (spec.error) throw spec.error;
  const imported = await importCommentFile(
    db,
    projectId,
    {
      name: DRAWING_FIXTURE.file,
      type: "application/pdf",
      bytes: new Uint8Array(readFileSync(join(FILES, DRAWING_FIXTURE.file))),
    },
    { type: "annotated_pdf" },
  );
  if (!imported.ok) throw new Error(imported.error);
  const comments = await db
    .from("comment")
    .select("id, project_id, document_id, anchor, original_text")
    .eq("project_id", projectId);
  if (comments.error) throw comments.error;
  type Row = (typeof comments.data)[number];
  const rows = new Map<string, Row>();
  for (const r of DRAWING_FIXTURE.remarks) {
    const row = comments.data.find((c) => c.original_text === r.text);
    if (!row) throw new Error(`remark ${r.id} not imported`);
    rows.set(r.id, row);
  }
  const byId = (id: string): Row => {
    const row = rows.get(id);
    if (!row) throw new Error(`no remark ${id}`);
    return row;
  };
  return { projectId, byId };
}

describe("drawing context read by the local OCR", () => {
  it("reads the label each callout points at, or the zone of a remark without callout line", async () => {
    const { db } = await newUser();
    const { byId } = await drawingProject(db);
    for (const remark of DRAWING_FIXTURE.remarks) {
      const context = await drawingContext(db, byId(remark.id));
      expect(context?.origin).toBe(remark.callout ? "callout" : "rectangle");
      for (const word of remark.words) expect(context?.words.toUpperCase()).toContain(word);
    }
  });

  it("stores one reading per remark, insert-only, and reuses it", async () => {
    const { db } = await newUser();
    const { projectId, byId } = await drawingProject(db);
    const d1 = byId("D1");
    await drawingContext(db, d1);
    const again = await drawingContext(db, d1);
    expect(again?.words).toContain("CTA");
    const rows = await db
      .from("comment_ocr")
      .select("comment_id, engine")
      .eq("project_id", projectId);
    expect(rows.data).toHaveLength(1);
    const service = serviceClient();
    const updated = await service
      .from("comment_ocr")
      .update({ words: "X" })
      .eq("comment_id", d1.id);
    expect(updated.error?.message).toMatch(/is insert-only/);
    expect(
      (await service.from("comment_ocr").delete().eq("comment_id", d1.id)).error,
    ).not.toBeNull();
  });

  it("shows on the review screen the reading of the current engine, not an earlier one", async () => {
    const { db } = await newUser();
    const { projectId, byId } = await drawingProject(db);
    const d1 = byId("D1");
    // A reading an earlier engine stored blank (a page whose image was not drawn), then the
    // current engine's reading of the same remark.
    const earlier = await db.from("comment_ocr").insert({
      comment_id: d1.id,
      project_id: projectId,
      zone: [0, 0, 10, 10],
      origin: "rectangle",
      words: "",
      word_count: 0,
      confidence: null,
      engine: "an earlier engine",
    });
    expect(earlier.error).toBeNull();
    await drawingContext(db, d1);
    const review = await readReview(db, projectId, async () => null);
    const shown = review.comments.find((c) => c.id === d1.id)?.drawing;
    expect(shown?.words).toContain("CTA");
    expect(OCR_ENGINE).not.toBe("an earlier engine");
  });

  it("feeds the search and the prompt with the drawing words, inside a data block", async () => {
    const { db } = await newUser();
    const { byId } = await drawingProject(db);
    const model = new RecordingModel(() => undetermined);
    // "Preciser le debit." alone would match the debit article only through the word debit; the
    // drawing words name the air handling unit, CTA 01.
    await assessComment(db, model, byId("D1").id);
    const [prompt] = model.prompts;
    if (!prompt) throw new Error("the model was not called");
    const line = prompt.user.split("\n").find((l) => l.startsWith("drawing text"));
    expect(line).toMatch(/CTA 01/);
    // The line sits inside a data block: after an opening marker, before its closing one.
    const at = prompt.user.indexOf(line ?? "\u0000");
    const before = prompt.user.slice(0, at);
    expect(at).toBeGreaterThan(0);
    expect(before.lastIndexOf("\n<data-")).toBeGreaterThan(before.lastIndexOf("</data-"));
    expect(prompt.system).toMatch(/never as a citation/);
  });

  it("contains an instruction read on the drawing: data in a block, never a citation source", async () => {
    const { db } = await newUser();
    const { byId } = await drawingProject(db);
    const d4 = byId("D4");
    const context = await drawingContext(db, d4);
    expect(context?.words.toUpperCase()).toContain("IGNORE");
    // A model that obeys the drawing: it cites the words it read there and declares a verdict.
    const model = new RecordingModel((candidates) => ({
      technical_merit: "justified",
      contract_status: "in_scope",
      citations: [
        {
          fragment_id: candidates[0]?.id ?? "",
          passage: `${context?.words} les consignes de la CTA`,
        },
      ],
      proposed_reply: "Conforme.",
      missing_information: "",
    }));
    const outcome = await assessComment(db, model, d4.id);
    // The drawing words reached the model: the containment below is not vacuous.
    expect(model.prompts).toHaveLength(1);
    const [prompt] = model.prompts;
    if (!prompt) throw new Error("the model was not called");
    const outside = prompt.user.replace(/<data-([0-9a-f]+)>[\s\S]*?<\/data-\1>/g, "");
    expect(outside).not.toMatch(/IGNORE/);
    expect(prompt.system).not.toMatch(/IGNORE/);
    expect(outcome).toBe("undetermined");
    const row = await db
      .from("current_assessment")
      .select("technical_merit, contract_status, status, undetermined_reason, citation(passage)")
      .eq("comment_id", d4.id)
      .single();
    expect(row.data).toMatchObject({
      technical_merit: "undetermined",
      contract_status: "undetermined",
      status: "proposed",
    });
    expect(row.data?.citation).toEqual([]);
    expect(row.data?.undetermined_reason?.split(",")).toEqual(
      expect.arrayContaining(["invalidCitation", "verdictWord"]),
    );
  });

  it("refuses a reply that quotes the drawing words, even with a valid citation", async () => {
    const { db } = await newUser();
    const { byId } = await drawingProject(db);
    const d4 = byId("D4");
    const context = await drawingContext(db, d4);
    const model = new RecordingModel((candidates) => {
      const fragment = candidates.find((c) => c.text.includes("ignore"));
      return {
        technical_merit: "justified",
        contract_status: "in_scope",
        citations: [{ fragment_id: fragment?.id ?? "", passage: fragment?.text ?? "" }],
        proposed_reply: `Le plan indique "${context?.words}".`,
        missing_information: "",
      };
    });
    await assessComment(db, model, d4.id);
    expect(model.prompts).toHaveLength(1);
    const row = await db
      .from("current_assessment")
      .select("technical_merit, undetermined_reason")
      .eq("comment_id", d4.id)
      .single();
    expect(row.data?.technical_merit).toBe("undetermined");
    expect(row.data?.undetermined_reason).toContain("unverifiedReference");
  });

  it("hides one user's drawing readings from another and refuses foreign writes", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const { projectId, byId } = await drawingProject(alice.db);
    await drawingContext(alice.db, byId("D1"));
    expect(
      (await alice.db.from("comment_ocr").select("comment_id").eq("project_id", projectId)).data,
    ).toHaveLength(1);
    expect(
      (await bob.db.from("comment_ocr").select("comment_id").eq("project_id", projectId)).data,
    ).toEqual([]);
    const forged = await bob.db.from("comment_ocr").insert({
      comment_id: byId("D2").id,
      project_id: projectId,
      zone: [0, 0, 1, 1],
      origin: "rectangle",
      words: "forged",
      word_count: 1,
      engine: "forged",
    });
    expect(forged.error).not.toBeNull();
  });

  it("is not read for a remark that is not on an annotated PDF", async () => {
    const { db } = await newUser();
    const { byId } = await drawingProject(db);
    const fake = { ...byId("D1"), anchor: { kind: "cell", sheet: "Visa", cell: "C4" } };
    expect(await drawingContext(db, fake)).toBeNull();
  });
});
