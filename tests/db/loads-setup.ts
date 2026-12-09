import { type EquipmentProject, equipmentProject } from "./equipment-setup";
import { type Db, storedAt } from "./helpers";
import { event, must, newEntry } from "./register-setup";

// R100, part 1: the equipment project of R22b with an electrical power package ELE. An HVAC note
// of CVC states the powers of CTA-01 (7.5 kW), VEX-02 (1.1 kW), VEX-03 (0.75 kW) and PAC-01
// (12 kW, a tag the pattern cannot read); the power balance note of ELE names CTA-01 (7.5 kW, the
// same), VEX-02 (1.5 kW, another), DSF-09 (on no line) and the lighting (no tag). Every item is
// validated by the checker.

/** A calculation note of `workPackageId` read from `lines`, one fragment per line. */
async function note(t: EquipmentProject, code: string, workPackageId: string, lines: string[]) {
  const entryId = await newEntry(t.owner.db, t.projectId, code, {
    work_package_id: workPackageId,
  });
  await must(event(t.owner.db, entryId, "drafted", { index: "A" }));
  return must(
    t.owner.db.rpc("import_execution_document", {
      p_project_id: t.projectId,
      p_file_name: `${code}.pdf`,
      ...storedAt(t.projectId),
      p_fragments: lines.map((text, ordinal) => ({
        ordinal,
        section_path: ["1"],
        article: "1",
        page: 1,
        text,
      })),
      p_entry_id: entryId,
      p_index: "A",
    }),
  );
}

/** A checker of ours records an item by hand on the fragment holding `passage`, and validates it. */
async function item(
  db: Db,
  documentId: string,
  quantity: string,
  value: string,
  unit: string,
  passage: string,
) {
  const fragments = await must(
    db.from("fragment").select("id, text").eq("document_id", documentId),
  );
  const fragment = fragments.find((f) => f.text.includes(passage));
  if (!fragment) throw new Error(`no fragment holds ${passage}`);
  const id = await must(
    db.rpc("propose_note_item", {
      p_document_id: documentId,
      p_quantity: quantity,
      p_value: value,
      p_unit: unit,
      p_inputs: [],
      p_fragment_id: fragment.id,
      p_passage: passage,
      p_origin: "manual",
    }),
  );
  await must(db.rpc("decide_note_item", { p_revises_id: id, p_status: "validated" }));
}

export async function loadsProject() {
  const t = await equipmentProject();
  const notes: Record<"hvac" | "balance", string> = { hvac: "", balance: "" };
  const ele = await must(
    t.owner.db.rpc("create_work_package", {
      p_project_id: t.projectId,
      p_code: "ELE",
      p_name: "Lot ELE",
      p_trade: "electrical_power",
    }),
  );
  for (const [tag, designation] of [
    ["VEX-03", "Ventilateur des locaux techniques"],
    ["PAC-01", "Pompe à chaleur"],
  ] as const)
    await must(
      t.owner.db.rpc("record_equipment_line", {
        p_work_package_id: t.wp.CVC,
        p_tag: tag,
        p_designation: designation,
      }),
    );
  notes.hvac = await note(t, "NDC-CVC-PUI", t.wp.CVC, [
    "CTA-01 puissance absorbée 7,5 kW",
    "VEX-02 puissance absorbée 1,1 kW",
    "VEX-03 puissance absorbée 0,75 kW",
    "PAC-01 puissance absorbée 12 kW",
  ]);
  notes.balance = await note(t, "NDC-ELE-BIL", ele, [
    "Départ CTA-01 : 7,5 kW",
    "Départ VEX-02 : 1,5 kW",
    "Départ DSF-09 : 3 kW",
    "Éclairage niveau 1 : 4 kW",
  ]);
  const c = t.checker.db;
  await item(
    c,
    notes.hvac,
    "Puissance absorbée CTA-01",
    "7.5",
    "kW",
    "CTA-01 puissance absorbée 7,5 kW",
  );
  await item(
    c,
    notes.hvac,
    "Puissance absorbée VEX-02",
    "1.1",
    "kW",
    "VEX-02 puissance absorbée 1,1 kW",
  );
  await item(
    c,
    notes.hvac,
    "Puissance absorbée VEX-03",
    "0.75",
    "kW",
    "VEX-03 puissance absorbée 0,75 kW",
  );
  await item(
    c,
    notes.hvac,
    "Puissance absorbée PAC-01",
    "12",
    "kW",
    "PAC-01 puissance absorbée 12 kW",
  );
  await item(c, notes.balance, "Puissance CTA-01", "7.5", "kW", "Départ CTA-01 : 7,5 kW");
  await item(c, notes.balance, "Puissance VEX-02", "1.5", "kW", "Départ VEX-02 : 1,5 kW");
  await item(c, notes.balance, "Puissance DSF-09", "3", "kW", "Départ DSF-09 : 3 kW");
  await item(c, notes.balance, "Puissance éclairage", "4", "kW", "Éclairage niveau 1 : 4 kW");
  return { ...t, ele, notes };
}

export type LoadsProject = Awaited<ReturnType<typeof loadsProject>>;
