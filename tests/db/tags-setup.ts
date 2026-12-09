import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { importExecutionFile } from "@/lib/execution/import.server";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { EXECUTION_DRAWING } from "../fixtures/phases";
import { TAGS_FIXTURE } from "../fixtures/tags";
import { addExternal, piece } from "./access-setup";
import { type Db, newUser } from "./helpers";
import { event, must } from "./register-setup";

// R21: one fabricated project with work packages CVC and DES. The tagged drawing is a CVC drawing;
// another drawing belongs to DES. A DPGF per package, a works schedule and a CVC note list the
// equipment. Accounts: the owner (administrator, change manager, producer), an internal account
// limited to CVC with the checker role, and a design office scoped to CVC producing the drawing.

const file = (name: string) => ({
  name,
  type: "application/pdf",
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  ),
});

export async function tagsProject() {
  const [owner, limited, office] = await Promise.all([newUser(), newUser(), newUser()]);
  const { id: projectId } = await must(
    owner.db.from("project").insert({ name: "Equipment tags" }).select("id").single(),
  );
  const wp = async (code: string) =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: "hvac",
      }),
    );
  const CVC = await wp("CVC");
  const DES = await wp("DES");
  const entry = async (
    code: string,
    kind: "drawing" | "calculation_note",
    work_package_id: string,
  ) => {
    const { id } = await must(
      owner.db
        .from("register_entry")
        .insert({ project_id: projectId, code, title: `Doc ${code}`, kind, work_package_id })
        .select("id")
        .single(),
    );
    const drafted = await event(owner.db, id, "drafted", { index: "A" });
    if (drafted.error) throw new Error(drafted.error.message);
    return id;
  };
  const imported = async (db: Db, entryId: string, name: string) => {
    const r = await importExecutionFile(db, projectId, file(name), { entryId, index: "A" });
    if (!r.ok) throw new Error(`import refused: ${r.error}`);
    return r.documentId;
  };
  const entries = {
    drawing: await entry("PLN-CVC-101", "drawing", CVC),
    drawingDes: await entry("PLN-DES-201", "drawing", DES),
    note: await entry("NDC-CVC-001", "calculation_note", CVC),
  };
  const docs = {
    drawing: await imported(owner.db, entries.drawing, TAGS_FIXTURE.file),
    drawingDes: await imported(owner.db, entries.drawingDes, EXECUTION_DRAWING.file),
    note: await imported(owner.db, entries.note, NOTE_PDF.file),
    dpgfCvc: await piece(owner.db, projectId, "dpgf", [CVC], TAGS_FIXTURE.dpgfCvc),
    dpgfDes: await piece(owner.db, projectId, "dpgf", [DES], TAGS_FIXTURE.dpgfDes),
    schedule: await piece(owner.db, projectId, "equipment_schedule", [], TAGS_FIXTURE.schedule),
  };
  // The note's items name the equipment they compute; the passage is cited from the note.
  const fragment = await must(
    owner.db
      .from("fragment")
      .select("id, text")
      .eq("document_id", docs.note)
      .like("text", "%CTA 01%")
      .limit(1)
      .single(),
  );
  const propose = (quantity: string) =>
    must(
      owner.db.rpc("propose_note_item", {
        p_document_id: docs.note,
        p_quantity: quantity,
        p_value: "1200",
        p_unit: "m3/h",
        p_inputs: [],
        p_fragment_id: fragment.id,
        p_passage: "CTA 01",
      }),
    );
  // A person validates the items that name equipment.
  for (const quantity of TAGS_FIXTURE.noteQuantities)
    await must(
      owner.db.rpc("decide_note_item", {
        p_revises_id: await propose(quantity),
        p_status: "validated",
      }),
    );
  // A proposal nobody decided on lists nothing: VEX-09 stays listed nowhere.
  await propose(TAGS_FIXTURE.undecidedQuantity);

  const internal = await must(
    owner.db.from("party").select("id").eq("project_id", projectId).eq("kind", "internal").single(),
  );
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal.id,
      p_email: limited.email,
      p_work_package_ids: [CVC],
    }),
  );
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: limited.email,
      p_role: "checker",
    }),
  );
  const X = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple R" }),
  );
  await must(owner.db.rpc("assign_register_entry", { p_entry_id: entries.drawing, p_party_id: X }));
  await addExternal(owner.db, X, office.email, [CVC]);

  const { pattern } = TAGS_FIXTURE;
  const patternId = await must(
    owner.db.rpc("set_tag_pattern", {
      p_project_id: projectId,
      p_prefixes: [...pattern.prefixes],
      p_separators: [...pattern.separators],
      p_digits_min: pattern.digitsMin,
      p_digits_max: pattern.digitsMax,
      p_suffix_letters: pattern.suffixLetters,
    }),
  );
  return { owner, limited, office, projectId, wp: { CVC, DES }, entries, docs, patternId };
}

export type TagsProject = Awaited<ReturnType<typeof tagsProject>>;
