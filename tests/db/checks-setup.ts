import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SimulatedModel } from "@/lib/llm";
import { proposeRequirements } from "@/lib/requirements/propose.server";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { CCTP_QUANTIFIED_DOCX } from "../fixtures/requirements";
import type { Db } from "./helpers";

const docx = {
  name: CCTP_QUANTIFIED_DOCX.file,
  type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  bytes: new Uint8Array(
    readFileSync(
      fileURLToPath(new URL(`../fixtures/files/${CCTP_QUANTIFIED_DOCX.file}`, import.meta.url)),
    ),
  ),
};

export const ok = <T>(r: {
  data: T;
  error: { message: string; code?: string } | null;
}): NonNullable<T> => {
  if (r.error) throw new Error(`${r.error.code}: ${r.error.message}`);
  if (r.data === null || r.data === undefined) throw new Error("no data");
  return r.data;
};

/** Asserts a call that returns nothing succeeded. */
export const done = (r: { error: { message: string; code?: string } | null }): void => {
  if (r.error) throw new Error(`${r.error.code}: ${r.error.message}`);
};

/** A project with the fabricated quantified specification and its 2.1 requirement validated. */
/** The latest result of a check, as the account reads it: masked where the screen masks it. */
export const currentResult = (db: Db, checkId: string) =>
  db
    .from("displayed_check_result")
    .select("*")
    .eq("check_id", checkId)
    .eq("is_current", true)
    .single();

export async function projectWithAirVelocity(db: Db) {
  const project = ok(await db.from("project").insert({ name: "Checks" }).select().single());
  const imported = await importSpecificationFile(db, project.id, docx);
  if (!imported.ok) throw new Error("import failed");
  await proposeRequirements(db, new SimulatedModel(), project.id);
  const proposals = ok(
    await db
      .from("current_requirement")
      .select("*")
      .eq("project_id", project.id)
      .eq("quantity_kind", "velocity"),
  );
  const air = proposals.find((p) => (p.passage as string).includes("gaines principales"));
  if (!air) throw new Error("no air velocity proposal");
  const validatedVersionId = ok(
    await db.rpc("decide_requirement", {
      p_revises_id: air.id as string,
      p_status: "validated",
      p_text: air.text as string,
      p_passage: air.passage as string,
      p_quantity_kind: "velocity",
      p_comparator: "le",
      p_threshold: "3",
      p_unit: "m/s",
    }),
  );
  return {
    projectId: project.id,
    requirementId: air.requirement_id as string,
    validatedVersionId,
    air,
  };
}

/** A duct check with validated flow and area. */
export async function ductCheck(db: Db, projectId: string, requirementId: string, area = "0,20") {
  const deliverableId = ok(
    await db.rpc("create_deliverable", { p_project_id: projectId, p_title: "Air note" }),
  );
  const checkId = ok(
    await db.rpc("create_check", {
      p_deliverable_id: deliverableId,
      p_requirement_id: requirementId,
      p_rule: "duct_air_velocity_max",
      p_object_label: "Duct G3",
    }),
  );
  await enterValidated(db, checkId, "flow", "2000", "m3/h");
  await enterValidated(db, checkId, "area", area, "m2");
  return { deliverableId, checkId };
}

export async function enterValidated(
  db: Db,
  checkId: string,
  name: string,
  value: string,
  unit: string,
) {
  const entered = ok(
    await db.rpc("enter_check_input", {
      p_check_id: checkId,
      p_name: name,
      p_value: value,
      p_unit: unit,
      p_source: "manual",
      p_note: "Fabricated design note",
    }),
  );
  return ok(await db.rpc("decide_check_input", { p_revises_id: entered, p_status: "validated" }));
}
