import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { SimulatedModel } from "@/lib/llm";
import { proposeRequirements } from "@/lib/requirements/propose.server";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { CCTP_QUANTIFIED_DOCX, EXPECTED_QUANTIFIED } from "../fixtures/requirements";
import { type Db, newUser, serviceClient } from "./helpers";

const NOT_VALIDATED = "AR001";
const CHECK_VIOLATION = "23514";
const PERMISSION_DENIED = "42501";

const docx = {
  name: CCTP_QUANTIFIED_DOCX.file,
  type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  bytes: new Uint8Array(
    readFileSync(
      fileURLToPath(new URL(`../fixtures/files/${CCTP_QUANTIFIED_DOCX.file}`, import.meta.url)),
    ),
  ),
};

async function quantifiedProject(db: Db) {
  const project = await db.from("project").insert({ name: "Requirements" }).select().single();
  if (project.error) throw project.error;
  const imported = await importSpecificationFile(db, project.data.id, docx);
  if (!imported.ok) throw new Error(`import failed: ${JSON.stringify(imported)}`);
  return project.data.id;
}

async function current(db: Db, projectId: string) {
  const rows = await db
    .from("current_requirement")
    .select("*, requirement!inner(fragment!inner(article, text))")
    .eq("project_id", projectId);
  if (rows.error) throw rows.error;
  return rows.data;
}

describe("requirements register on the fabricated specification", () => {
  let db: Db;
  let projectId: string;

  beforeAll(async () => {
    ({ db } = await newUser());
    projectId = await quantifiedProject(db);
  });

  it("proposes the expected quantified requirements, which can then be validated", async () => {
    const run = await proposeRequirements(db, new SimulatedModel(), projectId);
    expect(run.refused).toEqual([]);
    expect(run.remaining).toBe(0);
    const proposed = await current(db, projectId);
    const found = proposed
      .map((r) => ({
        article: r.requirement.fragment.article,
        passage: r.passage,
        kind: r.quantity_kind,
        comparator: r.comparator,
        threshold: r.threshold,
        unit: r.unit,
      }))
      .sort((a, b) => (a.article ?? "").localeCompare(b.article ?? ""));
    expect(found).toEqual(EXPECTED_QUANTIFIED.map((e) => ({ ...e })));
    for (const r of proposed) {
      expect(r.status).toBe("proposed");
      expect(r.origin).toBe("llm");
      const decided = await db.rpc("decide_requirement", {
        p_revises_id: r.id as string,
        p_status: "validated",
        p_text: r.text as string,
        p_passage: r.passage as string,
        p_quantity_kind: r.quantity_kind ?? undefined,
        p_comparator: r.comparator ?? undefined,
        p_threshold: r.threshold ?? undefined,
        p_unit: r.unit ?? undefined,
      });
      expect(decided.error).toBeNull();
    }
    const validated = await current(db, projectId);
    expect(validated.map((r) => [r.status, r.version, r.origin])).toEqual(
      EXPECTED_QUANTIFIED.map(() => ["validated", 1, "human"]),
    );
    // A second run asks nothing again.
    const again = await proposeRequirements(db, new SimulatedModel(), projectId);
    expect(again.calls).toBe(0);
  });

  it("refuses a citation that is not an exact substring of the fragment, with its code", async () => {
    const [r] = await current(db, projectId);
    if (!r) throw new Error("no requirement");
    const altered = `${r.passage as string} Et davantage.`;
    const decided = await db.rpc("decide_requirement", {
      p_revises_id: r.id as string,
      p_status: "validated",
      p_text: r.text as string,
      p_passage: altered,
    });
    expect(decided.error?.code).toBe(CHECK_VIOLATION);
    const fragment = await db
      .from("requirement")
      .select("fragment_id")
      .eq("id", r.requirement_id as string)
      .single();
    const proposed = await db.rpc("propose_requirement", {
      p_fragment_id: fragment.data?.fragment_id as string,
      p_text: "Une exigence",
      p_passage: "Un passage qui n'existe pas dans le fragment.",
      p_origin: "human",
    });
    expect(proposed.error?.code).toBe(CHECK_VIOLATION);
  });

  it("versions by inserted rows: a correction is version 2 and version 1 stays readable", async () => {
    const [r] = await current(db, projectId);
    if (!r) throw new Error("no requirement");
    const second = await db.rpc("decide_requirement", {
      p_revises_id: r.id as string,
      p_status: "validated",
      p_text: `${r.text} (corrected)`,
      p_passage: r.passage as string,
      p_quantity_kind: r.quantity_kind ?? undefined,
      p_comparator: r.comparator ?? undefined,
      p_threshold: r.threshold ?? undefined,
      p_unit: r.unit ?? undefined,
    });
    expect(second.error).toBeNull();
    const versions = await db
      .from("requirement_version")
      .select("status, version, text")
      .eq("requirement_id", r.requirement_id as string)
      .order("seq");
    expect(versions.data?.map((v) => [v.status, v.version])).toEqual([
      ["proposed", null],
      ["validated", 1],
      ["validated", 2],
    ]);
    expect(versions.data?.[1]?.text).toBe(r.text);
  });

  it("refuses UPDATE and DELETE of a requirement version, even for the service role", async () => {
    const [r] = await current(db, projectId);
    const service = serviceClient();
    const updated = await service
      .from("requirement_version")
      .update({ text: "rewritten" })
      .eq("id", r?.id as string);
    expect(updated.error?.code).toBe(PERMISSION_DENIED);
    const deleted = await service
      .from("requirement_version")
      .delete()
      .eq("id", r?.id as string);
    expect(deleted.error?.code).toBe(PERMISSION_DENIED);
  });
});

describe("decisions after the expert review of step 20", () => {
  it("refuses a vacuous citation, a decision on a superseded row, and inserts nothing for a no-op", async () => {
    const { db } = await newUser();
    const projectId = await quantifiedProject(db);
    await proposeRequirements(db, new SimulatedModel(), projectId);
    const [r] = await current(db, projectId);
    if (!r) throw new Error("no requirement");
    for (const passage of ["\n", "e"]) {
      const vacuous = await db.rpc("decide_requirement", {
        p_revises_id: r.id as string,
        p_status: "validated",
        p_text: r.text as string,
        p_passage: passage,
      });
      expect(vacuous.error?.code).toBe(CHECK_VIOLATION);
    }
    const decide = (revises: string) =>
      db.rpc("decide_requirement", {
        p_revises_id: revises,
        p_status: "validated",
        p_text: r.text as string,
        p_passage: r.passage as string,
      });
    const first = await decide(r.id as string);
    expect(first.error).toBeNull();
    expect((await decide(r.id as string)).error?.code).toBe("AR003");
    const again = await decide(first.data as string);
    expect(again.data).toBe(first.data);
    const rows = await db
      .from("requirement_version")
      .select("id")
      .eq("requirement_id", r.requirement_id as string);
    expect(rows.data).toHaveLength(2);
  });

  it("refuses UPDATE and DELETE of a check, even for the service role", async () => {
    const { db } = await newUser();
    const projectId = await quantifiedProject(db);
    await proposeRequirements(db, new SimulatedModel(), projectId);
    const [r] = await current(db, projectId);
    await db.rpc("decide_requirement", {
      p_revises_id: r?.id as string,
      p_status: "validated",
      p_text: r?.text as string,
      p_passage: r?.passage as string,
      p_quantity_kind: r?.quantity_kind ?? undefined,
      p_comparator: r?.comparator ?? undefined,
      p_threshold: r?.threshold ?? undefined,
      p_unit: r?.unit ?? undefined,
    });
    const deliverable = await db.rpc("create_deliverable", {
      p_project_id: projectId,
      p_title: "Note",
    });
    const created = await db.rpc("create_check", {
      p_deliverable_id: deliverable.data as string,
      p_requirement_id: r?.requirement_id as string,
      p_rule: "threshold",
      p_object_label: "Object",
    });
    expect(created.error).toBeNull();
    const check = { data: { id: created.data as string } };
    const service = serviceClient();
    const updated = await service
      .from("rule_check")
      .update({ created_at: new Date().toISOString() })
      .eq("id", check.data?.id as string);
    expect(updated.error?.code).toBe(PERMISSION_DENIED);
    const deleted = await service
      .from("rule_check")
      .delete()
      .eq("id", check.data?.id as string);
    expect(deleted.error?.code).toBe(PERMISSION_DENIED);
  });
});

describe("a check references only a validated requirement", () => {
  it("refuses a proposed or rejected requirement with AR001 and accepts a validated one", async () => {
    const { db } = await newUser();
    const projectId = await quantifiedProject(db);
    await proposeRequirements(db, new SimulatedModel(), projectId);
    const [r] = await current(db, projectId);
    if (!r) throw new Error("no requirement");
    const deliverable = await db.rpc("create_deliverable", {
      p_project_id: projectId,
      p_title: "Note",
    });
    // Checks are created through create_check since step 23; the guard of step 20 still holds.
    const insertCheck = () =>
      db.rpc("create_check", {
        p_deliverable_id: deliverable.data as string,
        p_requirement_id: r.requirement_id as string,
        p_rule: "threshold",
        p_object_label: "Object",
      });

    expect((await insertCheck()).error?.code).toBe(NOT_VALIDATED);

    const rejected = await db.rpc("decide_requirement", {
      p_revises_id: r.id as string,
      p_status: "rejected",
      p_text: r.text as string,
      p_passage: r.passage as string,
    });
    expect(rejected.error).toBeNull();
    expect((await insertCheck()).error?.code).toBe(NOT_VALIDATED);

    const validated = await db.rpc("decide_requirement", {
      p_revises_id: rejected.data as string,
      p_status: "validated",
      p_text: r.text as string,
      p_passage: r.passage as string,
      p_quantity_kind: r.quantity_kind ?? undefined,
      p_comparator: r.comparator ?? undefined,
      p_threshold: r.threshold ?? undefined,
      p_unit: r.unit ?? undefined,
    });
    expect(validated.error).toBeNull();
    expect((await insertCheck()).error).toBeNull();
  });

  it("does not let another user propose or decide on the project", async () => {
    const { db } = await newUser();
    const projectId = await quantifiedProject(db);
    await proposeRequirements(db, new SimulatedModel(), projectId);
    const [r] = await current(db, projectId);
    const { db: other } = await newUser();
    expect(
      (await other.from("requirement_version").select("id").eq("project_id", projectId)).data,
    ).toEqual([]);
    const decided = await other.rpc("decide_requirement", {
      p_revises_id: r?.id as string,
      p_status: "validated",
      p_text: "x",
      p_passage: r?.passage as string,
    });
    // Since step 24 a missing role is refused with 42501, whether the row exists or not.
    expect(decided.error?.code).toBe("42501");
  });
});
