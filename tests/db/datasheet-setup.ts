import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { importExecutionFile } from "@/lib/execution/import.server";
import { DS_REQUIREMENTS } from "../fixtures/datasheets";
import { ok } from "./access-setup";
import type { Db } from "./helpers";
import { must } from "./register-setup";

// R22: the bench's fabricated project written through the application's own paths, for the
// database tests and the end-to-end test of the datasheet comparison.

export const file = (name: string) => ({
  name,
  type: "",
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  ),
});

/** Writes a requirement of the bench as its decisions say; returns its last version. */
export async function writeRequirement(
  db: Db,
  doc: string,
  key: string,
  wp: Partial<Record<"CVC" | "DES" | "CFO" | "CFA" | "SPK" | "PIP", string>>,
) {
  const r = DS_REQUIREMENTS.find((x) => x.key === key);
  if (!r) throw new Error(key);
  const fragment = await must(
    db.from("fragment").select("id").eq("document_id", doc).like("text", `%${r.passage}%`).single(),
  );
  const quantity = (q: (typeof r.versions)[number]["quantity"]) =>
    q
      ? {
          p_quantity_kind: q.kind,
          p_comparator: q.comparator,
          p_threshold: q.threshold,
          p_unit: q.unit,
        }
      : {};
  const [first, ...rest] = r.versions;
  let version = await must(
    db.rpc("propose_requirement", {
      p_fragment_id: fragment.id,
      p_text: r.passage,
      p_passage: r.passage,
      p_origin: "human",
      ...quantity(first?.quantity ?? null),
    }),
  );
  // The database proposes no revision of a decided requirement: a revision the bench leaves
  // pending has no row here, and the version validated before it stays the one in force.
  for (const v of rest.filter((x) => x.status !== "proposed"))
    version = await must(
      db.rpc("decide_requirement", {
        p_revises_id: version,
        p_status: v.status,
        p_text: r.passage,
        p_passage: r.passage,
        ...quantity(v.quantity),
      }),
    );
  const { requirement_id } = await must(
    db.from("requirement_version").select("requirement_id").eq("id", version).single(),
  );
  const workPackage = r.workPackage && wp[r.workPackage];
  if (r.workPackage && !workPackage) throw new Error(`no work package ${r.workPackage}`);
  if (workPackage)
    await ok(
      db.rpc("set_work_package", {
        p_table: "requirement",
        p_row_id: requirement_id,
        p_work_package_id: workPackage,
      }),
    );
  return { version, requirement: requirement_id };
}

export async function datasheet(
  db: Db,
  projectId: string,
  code: string,
  wpId: string,
  name: string,
) {
  const entry = await must(
    db
      .from("register_entry")
      .insert({
        project_id: projectId,
        code,
        title: code,
        kind: "datasheet",
        work_package_id: wpId,
      })
      .select("id")
      .single(),
  );
  await must(
    db.rpc("record_index_event", { p_entry_id: entry.id, p_kind: "drafted", p_index: "A" }),
  );
  const imported = await importExecutionFile(db, projectId, file(name), {
    entryId: entry.id,
    index: "A",
  });
  if (!imported.ok) throw new Error(`import refused: ${imported.error}`);
  return imported.documentId;
}
