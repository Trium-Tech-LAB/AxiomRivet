import { beforeAll, describe, expect, it } from "vitest";
import { anonClient, type Db, newUser, serviceClient, storedAt } from "./helpers";

type Seed = {
  projectId: string;
  documentId: string;
  fragmentId: string;
  commentId: string;
  assessmentId: string;
};

const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";
const FOREIGN_KEY_VIOLATION = "23503";
const NIL = "00000000-0000-0000-0000-000000000000";

async function seedProject(db: Db): Promise<Seed> {
  const project = await db.from("project").insert({ name: "Projet test" }).select().single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const document = await db.rpc("import_specification", {
    p_project_id: projectId,
    p_file_name: "cctp.pdf",
    ...storedAt(projectId),
    p_fragments: [
      {
        ordinal: 0,
        section_path: ["3.2.1 Gaines"],
        article: "3.2.1",
        page: 4,
        text: "Les gaines de ventilation sont en acier galvanise.",
      },
    ],
  });
  if (document.error) throw document.error;
  const fragment = await db.from("fragment").select("id").eq("document_id", document.data).single();
  if (fragment.error) throw fragment.error;
  const comment = await serviceClient()
    .from("comment")
    .insert({
      project_id: projectId,
      document_id: document.data,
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
    p_citations: [
      {
        fragment_id: fragment.data.id,
        passage: "Les gaines de ventilation sont en acier galvanise.",
      },
    ],
  });
  if (assessment.error) throw assessment.error;
  return {
    projectId,
    documentId: document.data,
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

  it("an anonymous client is denied every table", async () => {
    const anon = anonClient();
    for (const table of tables) {
      const { error } = await anon.from(table).select("*");
      expect(error?.code, table).toBe(PERMISSION_DENIED);
    }
  });

  it("a second user cannot write into the first user's project", async () => {
    const document = await bob.rpc("import_specification", {
      p_project_id: seed.projectId,
      p_file_name: "intrus.pdf",
      ...storedAt(seed.projectId),
      p_fragments: [],
    });
    expect(document.error?.code).toBe(PERMISSION_DENIED);

    const fragment = await bob.from("fragment").insert({
      project_id: seed.projectId,
      document_id: seed.documentId,
      ordinal: 99,
      text: "Texte injecte.",
    });
    expect(fragment.error?.code).toBe(PERMISSION_DENIED);

    const comment = await bob.from("comment").insert({
      project_id: seed.projectId,
      document_id: seed.documentId,
      ordinal: 99,
      anchor: { kind: "cell", sheet: "Visa", cell: "B9" },
      original_text: "Remarque injectee.",
    });
    expect(comment.error?.code).toBe(PERMISSION_DENIED);

    const assessment = await bob.rpc("record_assessment", {
      p_comment_id: seed.commentId,
      p_technical_merit: "unjustified",
      p_contract_status: "in_scope",
      p_proposed_reply: "",
      p_origin: "human",
      p_status: "validated",
    });
    expect(assessment.error?.code).toBe(FOREIGN_KEY_VIOLATION);
    expect((await alice.from("assessment").select("id")).data).toHaveLength(1);
  });

  it("a second user cannot attach their rows to the first user's project", async () => {
    const own = await bob.from("project").insert({ name: "Projet de Bob" }).select().single();
    expect(own.error).toBeNull();
    const crossedRow = {
      project_id: own.data?.id ?? "",
      document_id: seed.documentId,
      ordinal: 77,
      text: "Fragment croise.",
    };
    // By hand, even into their own project: no account inserts a fragment.
    expect((await bob.from("fragment").insert(crossedRow)).error?.code).toBe(PERMISSION_DENIED);
    // With the server's key, the composite foreign key still refuses a document of another project.
    expect((await serviceClient().from("fragment").insert(crossedRow)).error?.code).toBe(
      FOREIGN_KEY_VIOLATION,
    );
    const { data: aliceProject } = await alice.from("project").select("owner_id").single();
    const forged = await bob
      .from("project")
      .insert({ name: "Usurpe", owner_id: aliceProject?.owner_id ?? "" });
    expect(forged.error?.code).toBe(PERMISSION_DENIED);
  });

  it("nobody can update or delete projects, documents, fragments or comments", async () => {
    for (const db of [alice, bob]) {
      for (const table of ["project", "document", "fragment", "comment"] as const) {
        const updated = await db.from(table).update({ id: seed.projectId }).neq("id", NIL);
        expect(updated.error?.code, table).toBe(PERMISSION_DENIED);
        const deleted = await db.from(table).delete().neq("id", NIL);
        expect(deleted.error?.code, table).toBe(PERMISSION_DENIED);
      }
    }
    expect((await alice.from("comment").select("*")).data).toHaveLength(1);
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
    expect(error?.code).toBe(PERMISSION_DENIED);
  });

  it("refuses DELETE, even by the owner", async () => {
    const { error } = await alice.from("assessment").delete().eq("id", seed.assessmentId);
    expect(error?.code).toBe(PERMISSION_DENIED);
    expect((await alice.from("assessment").select("id")).data).toHaveLength(1);
  });

  it("refuses an upsert over an existing assessment", async () => {
    const { error } = await alice.from("assessment").upsert({
      id: seed.assessmentId,
      project_id: seed.projectId,
      comment_id: seed.commentId,
      technical_merit: "unjustified",
      contract_status: "disputed",
      origin: "human",
      status: "validated",
      author_id: seed.projectId,
    });
    expect(error?.code).toBe(PERMISSION_DENIED);
  });

  it("refuses direct inserts, so the author and the date cannot be forged", async () => {
    const assessment = await alice.from("assessment").insert({
      project_id: seed.projectId,
      comment_id: seed.commentId,
      technical_merit: "justified",
      contract_status: "in_scope",
      origin: "human",
      status: "validated",
      author_id: seed.projectId,
      created_at: "2001-01-01T00:00:00Z",
    });
    expect(assessment.error?.code).toBe(PERMISSION_DENIED);
  });

  it("refuses appending, updating or deleting citations of an existing assessment", async () => {
    const appended = await alice.from("citation").insert({
      assessment_id: seed.assessmentId,
      ordinal: 1,
      project_id: seed.projectId,
      fragment_id: seed.fragmentId,
      passage: "gaines",
    });
    expect(appended.error?.code).toBe(PERMISSION_DENIED);
    const updated = await alice
      .from("citation")
      .update({ passage: "galvanise" })
      .eq("assessment_id", seed.assessmentId);
    expect(updated.error?.code).toBe(PERMISSION_DENIED);
    const deleted = await alice.from("citation").delete().eq("assessment_id", seed.assessmentId);
    expect(deleted.error?.code).toBe(PERMISSION_DENIED);
    expect((await alice.from("citation").select("*")).data).toHaveLength(1);
  });

  it("current_assessment returns the most recent row, the earlier one stays readable", async () => {
    const human = await alice.rpc("record_assessment", {
      p_comment_id: seed.commentId,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Reponse corrigee.",
      p_origin: "human",
      p_status: "validated",
      p_revises_id: seed.assessmentId,
      p_citations: [{ fragment_id: seed.fragmentId, passage: "acier galvanise" }],
    });
    expect(human.error).toBeNull();
    const current = await alice
      .from("current_assessment")
      .select("*")
      .eq("comment_id", seed.commentId);
    expect(current.data?.map((row) => [row.id, row.revises_id])).toEqual([
      [human.data, seed.assessmentId],
    ]);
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
      p_citations: [
        {
          fragment_id: seed.fragmentId,
          passage: "Les gaines de ventilation sont en acier galvanise.",
        },
      ],
    });
    expect(error?.code).toBe(CHECK_VIOLATION);
  });

  it("refuses a determined LLM proposal without citation", async () => {
    const { error } = await alice.rpc("record_assessment", {
      p_comment_id: seed.commentId,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "",
      p_origin: "llm",
      p_status: "proposed",
      p_model: "test-model",
      p_prompt_version: "test-1",
    });
    expect(error?.code).toBe(CHECK_VIOLATION);
  });

  it("refuses a citation whose passage is not in the fragment, and stores nothing", async () => {
    for (const passage of ["acier inoxydable", " "]) {
      const { error } = await alice.rpc("record_assessment", {
        p_comment_id: seed.commentId,
        p_technical_merit: "justified",
        p_contract_status: "in_scope",
        p_proposed_reply: "",
        p_origin: "human",
        p_status: "proposed",
        p_citations: [{ fragment_id: seed.fragmentId, passage }],
      });
      expect(error?.code, passage).toBe(CHECK_VIOLATION);
    }
    const { data } = await alice.from("assessment").select("id").eq("comment_id", seed.commentId);
    expect(data).toHaveLength(2);
  });

  it("refuses a revision that points to an assessment of another comment", async () => {
    const other = await seedProject(alice);
    const { error } = await alice.rpc("record_assessment", {
      p_comment_id: seed.commentId,
      p_technical_merit: "undetermined",
      p_contract_status: "undetermined",
      p_proposed_reply: "",
      p_origin: "human",
      p_status: "rejected",
      p_revises_id: other.assessmentId,
    });
    expect(error?.code).toBe(FOREIGN_KEY_VIOLATION);
  });
});

describe("row constraints", () => {
  let alice: Db;
  let seed: Seed;

  beforeAll(async () => {
    alice = (await newUser()).db;
    seed = await seedProject(alice);
  });

  it("refuses a comment anchor without a known kind", async () => {
    for (const anchor of [{}, [1], { kind: "other" }]) {
      const row = {
        project_id: seed.projectId,
        document_id: seed.documentId,
        ordinal: 50,
        anchor,
        original_text: "Remarque.",
      };
      // The table's check, reached with the server's key: no account inserts a remark by hand.
      const { error } = await serviceClient().from("comment").insert(row);
      expect(error?.code, JSON.stringify(anchor)).toBe(CHECK_VIOLATION);
      expect((await alice.from("comment").insert(row)).error?.code).toBe(PERMISSION_DENIED);
    }
  });

  it("refuses a storage path outside the project's folder", async () => {
    const other = await alice.from("project").insert({ name: "Autre" }).select().single();
    const { error } = await alice.rpc("import_specification", {
      p_project_id: seed.projectId,
      p_file_name: "cctp.pdf",
      ...storedAt(other.data?.id),
      p_fragments: [],
    });
    expect(error?.code).toBe(CHECK_VIOLATION);
  });

  it("refuses fragment text that is not NFC normalized", async () => {
    const { error } = await alice.rpc("import_specification", {
      p_project_id: seed.projectId,
      p_file_name: "nfd.pdf",
      ...storedAt(seed.projectId),
      p_fragments: [{ ordinal: 0, text: "Réseau" }],
    });
    expect(error?.code).toBe(CHECK_VIOLATION);
    const documents = await alice.from("document").select("id").eq("file_name", "nfd.pdf");
    expect(documents.data).toEqual([]);
  });
});

// The service role has every grant and ignores row-level security, so the only thing left between
// it and the data is the trigger (audit finding 15): these tests exercise the triggers themselves.
describe("insert-only, enforced by triggers", () => {
  it.each([
    ["assessment", { proposed_reply: "Rewritten." }],
    ["citation", { passage: "Les gaines" }],
    ["fragment", { text: "Rewritten." }],
  ] as const)("refuses an UPDATE of %s even as the service role", async (table, change) => {
    const seed = await seedProject((await newUser()).db);
    const service = serviceClient();
    const updated = await service
      .from(table)
      .update(change as never)
      .eq("project_id", seed.projectId)
      .select();
    expect(updated.error?.message).toMatch(/is insert-only/);
    expect(updated.error?.code).toBe(PERMISSION_DENIED);
  });

  it.each(["assessment", "citation"] as const)(
    "refuses a DELETE of %s even as the service role",
    async (table) => {
      const seed = await seedProject((await newUser()).db);
      const service = serviceClient();
      const deleted = await service.from(table).delete().eq("project_id", seed.projectId).select();
      expect(deleted.error?.message).toMatch(/is insert-only/);
      const left = await service.from(table).select("project_id").eq("project_id", seed.projectId);
      expect(left.data).toHaveLength(1);
    },
  );

  it("still lets the deletion of a whole project remove its assessments and citations", async () => {
    const seed = await seedProject((await newUser()).db);
    const service = serviceClient();
    const deleted = await service.from("project").delete().eq("id", seed.projectId);
    expect(deleted.error).toBeNull();
    for (const table of ["assessment", "citation", "comment", "fragment"] as const) {
      const left = await service.from(table).select("project_id").eq("project_id", seed.projectId);
      expect(left.error).toBeNull();
      expect(left.data, table).toEqual([]);
    }
  });
});
