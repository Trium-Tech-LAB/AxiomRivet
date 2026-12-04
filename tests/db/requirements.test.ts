import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { SimulatedModel } from "@/lib/llm";
import { proposeRequirements } from "@/lib/requirements/propose.server";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { CCTP_QUANTIFIED_DOCX, EXPECTED_QUANTIFIED } from "../fixtures/requirements";
import { projectWithAirVelocity } from "./checks-setup";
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

describe("tolerance, sound level and digit grouping (step 31)", () => {
  it("stores the tolerance on the validated version: zero by default, never on a model proposal", async () => {
    const { db } = await newUser();
    const s = await projectWithAirVelocity(db);
    expect(s.air.origin).toBe("llm");
    expect(s.air.tolerance).toBeNull();
    const versionOf = async (id: string) =>
      (await db.from("requirement_version").select("*").eq("id", id).single()).data;
    const first = await versionOf(s.validatedVersionId);
    expect([first?.version, first?.tolerance]).toEqual([1, "0"]);

    const decide = (revisesId: string, tolerance?: string) =>
      db.rpc("decide_requirement", {
        p_revises_id: revisesId,
        p_status: "validated",
        p_text: s.air.text as string,
        p_passage: s.air.passage as string,
        p_quantity_kind: "velocity",
        p_comparator: "le",
        p_threshold: "3",
        p_unit: "m/s",
        ...(tolerance !== undefined && { p_tolerance: tolerance }),
      });
    // The same decision with a zero tolerance, stated or not, inserts nothing.
    expect((await decide(s.validatedVersionId)).data).toBe(s.validatedVersionId);
    expect((await decide(s.validatedVersionId, "0")).data).toBe(s.validatedVersionId);
    // A change of tolerance alone is a new version.
    const second = await decide(s.validatedVersionId, "0,01");
    expect(second.error).toBeNull();
    const stored = await versionOf(second.data as string);
    expect([stored?.version, stored?.tolerance, stored?.threshold]).toEqual([2, "0,01", "3"]);
    const view = await db
      .from("requirement_decision")
      .select("tolerance")
      .eq("requirement_id", s.requirementId)
      .single();
    expect(view.data?.tolerance).toBe("0,01");
  });

  it("refuses a tolerance without a threshold, a negative one and a malformed grouping", async () => {
    const { db } = await newUser();
    const s = await projectWithAirVelocity(db);
    const decide = (args: Record<string, string>) =>
      db.rpc("decide_requirement", {
        p_revises_id: s.validatedVersionId,
        p_status: "validated",
        p_text: s.air.text as string,
        p_passage: s.air.passage as string,
        ...(args as { p_threshold?: string; p_tolerance?: string }),
      });
    const quantity = { p_quantity_kind: "velocity", p_comparator: "le", p_unit: "m/s" };
    expect((await decide({ p_tolerance: "0,01" })).error?.code).toBe(CHECK_VIOLATION);
    expect((await decide({ ...quantity, p_threshold: "3", p_tolerance: "-1" })).error?.code).toBe(
      CHECK_VIOLATION,
    );
    expect((await decide({ ...quantity, p_threshold: "2 00" })).error?.code).toBe(CHECK_VIOLATION);
    // Digits grouped by three, with a space, a no-break space or a narrow no-break space.
    const grouped = await decide({ ...quantity, p_threshold: "3\u202f000", p_tolerance: "1 000" });
    expect(grouped.error).toBeNull();
  });

  it("refuses, on a minimum, a tolerance that brings the bound to zero (expert review)", async () => {
    const decide = async (tolerance: string) => {
      const { db } = await newUser();
      const s = await projectWithAirVelocity(db);
      return db.rpc("decide_requirement", {
        p_revises_id: s.validatedVersionId,
        p_status: "validated",
        p_text: s.air.text as string,
        p_passage: s.air.passage as string,
        p_quantity_kind: "velocity",
        p_comparator: "ge",
        p_threshold: "1,5",
        p_unit: "m/s",
        p_tolerance: tolerance,
      });
    };
    expect((await decide("1,5")).error?.code).toBe(CHECK_VIOLATION);
    expect((await decide("2")).error?.code).toBe(CHECK_VIOLATION);
    expect((await decide("0,5")).error).toBeNull();
    expect((await decide("0")).error).toBeNull();
  });

  it("validates a sound level in dB(A)", async () => {
    const { db } = await newUser();
    const s = await projectWithAirVelocity(db);
    const validated = await db.rpc("decide_requirement", {
      p_revises_id: s.validatedVersionId,
      p_status: "validated",
      p_text: s.air.text as string,
      p_passage: s.air.passage as string,
      p_quantity_kind: "sound_level",
      p_comparator: "le",
      p_threshold: "35",
      p_unit: "dB(A)",
    });
    expect(validated.error).toBeNull();
    const stored = await db
      .from("requirement_version")
      .select("quantity_kind, unit, tolerance")
      .eq("id", validated.data as string)
      .single();
    expect(stored.data).toEqual({ quantity_kind: "sound_level", unit: "dB(A)", tolerance: "0" });
  });
});
