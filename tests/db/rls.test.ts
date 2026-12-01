import { beforeAll, describe, expect, it } from "vitest";
import { anonClient, type Db, digest, newUser } from "./helpers";

type Seed = {
  projectId: string;
  documentId: string;
  fragmentId: string;
  commentId: string;
  assessmentId: string;
};

async function seedProject(db: Db): Promise<Seed> {
  const project = await db.from("project").insert({ name: "Projet test" }).select().single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const document = await db
    .from("document")
    .insert({
      project_id: projectId,
      type: "specification",
      file_name: "cctp.pdf",
      sha256: digest(),
      storage_path: `${projectId}/cctp.pdf`,
    })
    .select()
    .single();
  if (document.error) throw document.error;
  const fragment = await db
    .from("fragment")
    .insert({
      project_id: projectId,
      document_id: document.data.id,
      ordinal: 0,
      section_path: ["3.2.1 Gaines"],
      article: "3.2.1",
      page: 4,
      text: "Les gaines de ventilation sont en acier galvanise.",
    })
    .select()
    .single();
  if (fragment.error) throw fragment.error;
  const comment = await db
    .from("comment")
    .insert({
      project_id: projectId,
      document_id: document.data.id,
      ordinal: 0,
      anchor: { kind: "cell", sheet: "Visa", cell: "B2" },
      original_text: "Preciser la nature des gaines.",
    })
    .select()
    .single();
  if (comment.error) throw comment.error;
  const assessment = await db.rpc("record_assessment", {
    p_comment_id: comment.data.id,
    p_technical_merit: "justified",
    p_contract_status: "in_scope",
    p_proposed_reply: "Voir article 3.2.1.",
    p_origin: "llm",
    p_status: "proposed",
    p_model: "test-model",
    p_prompt_version: "test-1",
    p_citations: [{ fragment_id: fragment.data.id, passage: "acier galvanise" }],
  });
  if (assessment.error) throw assessment.error;
  return {
    projectId,
    documentId: document.data.id,
    fragmentId: fragment.data.id,
    commentId: comment.data.id,
    assessmentId: assessment.data,
  };
}

const tables = ["project", "document", "fragment", "comment", "assessment", "citation"] as const;

describe("isolation between two users", () => {
  let alice: Db;
  let bob: Db;
  let seed: Seed;

  beforeAll(async () => {
    alice = (await newUser()).db;
    bob = (await newUser()).db;
    seed = await seedProject(alice);
  });

  it("the owner reads every row of their project", async () => {
    for (const table of tables) {
      const { data, error } = await alice.from(table).select("*");
      expect(error, table).toBeNull();
      expect(data?.length, table).toBeGreaterThan(0);
    }
    const current = await alice.from("current_assessment").select("*");
    expect(current.data).toHaveLength(1);
  });

  it("a second user reads nothing of the first user's project", async () => {
    for (const table of tables) {
      const { data, error } = await bob.from(table).select("*");
      expect(error, table).toBeNull();
      expect(data, table).toEqual([]);
    }
    const current = await bob.from("current_assessment").select("*");
    expect(current.error).toBeNull();
    expect(current.data).toEqual([]);
  });

  it("an anonymous client reads nothing", async () => {
    const anon = anonClient();
    for (const table of tables) {
      const { data } = await anon.from(table).select("*");
      expect(data ?? [], table).toEqual([]);
    }
  });

  it("a second user cannot write into the first user's project", async () => {
    const document = await bob.from("document").insert({
      project_id: seed.projectId,
      type: "review_sheet",
      file_name: "visa.xlsx",
      sha256: digest(),
      storage_path: `${seed.projectId}/visa.xlsx`,
    });
    expect(document.error).not.toBeNull();

    const fragment = await bob.from("fragment").insert({
      project_id: seed.projectId,
      document_id: seed.documentId,
      ordinal: 99,
      text: "Texte injecte.",
    });
    expect(fragment.error).not.toBeNull();

    const comment = await bob.from("comment").insert({
      project_id: seed.projectId,
      document_id: seed.documentId,
      ordinal: 99,
      anchor: { kind: "cell", sheet: "Visa", cell: "B9" },
      original_text: "Remarque injectee.",
    });
    expect(comment.error).not.toBeNull();

    const assessment = await bob.rpc("record_assessment", {
      p_comment_id: seed.commentId,
      p_technical_merit: "unjustified",
      p_contract_status: "in_scope",
      p_proposed_reply: "",
      p_origin: "human",
      p_status: "validated",
    });
    expect(assessment.error).not.toBeNull();
  });

  it("a second user cannot hijack a project by inserting rows that point to it", async () => {
    const own = await bob.from("project").insert({ name: "Projet de Bob" }).select().single();
    expect(own.error).toBeNull();
    // A document of Bob's project cannot reference Alice's project.
    const crossed = await bob.from("fragment").insert({
      project_id: own.data?.id ?? "",
      document_id: seed.documentId,
      ordinal: 0,
      text: "Fragment croise.",
    });
    expect(crossed.error).not.toBeNull();
    // A project cannot be created on behalf of someone else.
    const { data: aliceProject } = await alice.from("project").select("owner_id").single();
    const forged = await bob
      .from("project")
      .insert({ name: "Usurpe", owner_id: aliceProject?.owner_id ?? "" });
    expect(forged.error).not.toBeNull();
  });

  it("a second user can neither update nor delete the first user's rows", async () => {
    for (const table of ["project", "document", "fragment", "comment"] as const) {
      const updated = await bob.from(table).update({ id: seed.projectId }).neq("id", "").select();
      expect(updated.data ?? [], table).toEqual([]);
      const deleted = await bob.from(table).delete().neq("id", "").select();
      expect(deleted.data ?? [], table).toEqual([]);
    }
    const { data } = await alice.from("comment").select("*");
    expect(data).toHaveLength(1);
  });
});

describe("assessment is insert-only", () => {
  let alice: Db;
  let seed: Seed;

  beforeAll(async () => {
    alice = (await newUser()).db;
    seed = await seedProject(alice);
  });

  it("refuses UPDATE, even by the owner", async () => {
    const { error } = await alice
      .from("assessment")
      .update({ status: "validated" })
      .eq("id", seed.assessmentId);
    expect(error?.code).toBe("42501");
  });

  it("refuses DELETE, even by the owner", async () => {
    const { error } = await alice.from("assessment").delete().eq("id", seed.assessmentId);
    expect(error?.code).toBe("42501");
    const { data } = await alice.from("assessment").select("id");
    expect(data).toHaveLength(1);
  });

  it("refuses UPDATE and DELETE on citations", async () => {
    const updated = await alice
      .from("citation")
      .update({ passage: "galvanise" })
      .eq("assessment_id", seed.assessmentId);
    expect(updated.error?.code).toBe("42501");
    const deleted = await alice.from("citation").delete().eq("assessment_id", seed.assessmentId);
    expect(deleted.error?.code).toBe("42501");
  });

  it("current_assessment returns the most recent row, the earlier one stays readable", async () => {
    const human = await alice.rpc("record_assessment", {
      p_comment_id: seed.commentId,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Reponse corrigee.",
      p_origin: "human",
      p_status: "validated",
    });
    expect(human.error).toBeNull();
    const current = await alice
      .from("current_assessment")
      .select("*")
      .eq("comment_id", seed.commentId);
    expect(current.data?.map((row) => row.id)).toEqual([human.data]);
    const all = await alice.from("assessment").select("id").eq("comment_id", seed.commentId);
    expect(all.data).toHaveLength(2);
  });

  it("refuses a validated status written by the LLM", async () => {
    const { error } = await alice.rpc("record_assessment", {
      p_comment_id: seed.commentId,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "",
      p_origin: "llm",
      p_status: "validated",
      p_model: "test-model",
      p_prompt_version: "test-1",
    });
    expect(error?.code).toBe("23514");
  });

  it("refuses a citation whose passage is not in the fragment", async () => {
    const { error } = await alice.rpc("record_assessment", {
      p_comment_id: seed.commentId,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "",
      p_origin: "human",
      p_status: "proposed",
      p_citations: [{ fragment_id: seed.fragmentId, passage: "acier inoxydable" }],
    });
    expect(error?.code).toBe("23514");
    const { data } = await alice.from("assessment").select("id").eq("comment_id", seed.commentId);
    expect(data).toHaveLength(2);
  });
});
