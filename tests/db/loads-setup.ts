import { piece } from "./access-setup";
import { type EquipmentProject, equipmentProject } from "./equipment-setup";
import { type Db, newUser, storedAt } from "./helpers";
import { event, must, newEntry } from "./register-setup";

// R100, part 1: the equipment project of R22b with an electrical power package ELE and a smoke
// control package SMK. An HVAC note of CVC states the absorbed powers of CTA-01 (7.5 kW), VEX-02
// (1.1 kW), VEX-03 (0.75 kW) and PAC-01 (12 kW, a tag the pattern cannot read), and the heating
// capacity of CTA-01 (25 kW, not an electrical power); the datasheet of VEX-02 gives 0.55 kW,
// validated as a check input (a second check's input, later rejected, gives 9 kW). A note of SMK
// states the motor power of VEX-04 (5.5 kW). The power balance note of ELE names CTA-01 (7.5 kW,
// the same), VEX-02 (1.5 kW, another), DSF-09 (on no line), VEX-07 (a line of DES that states no
// power), a subtotal of CTA-01 and VEX-02 (never compared) and the lighting (no tag). Every item
// is validated by the checker. `both` is an internal checker limited to CVC and ELE.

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
    "CTA-01 puissance de chauffage 25 kW",
  ]);
  notes.balance = await note(t, "NDC-ELE-BIL", ele, [
    "Départ CTA-01 : 7,5 kW",
    "Départ VEX-02 : 1,5 kW",
    "Départ DSF-09 : 3 kW",
    "Éclairage niveau 1 : 4 kW",
    "Départ VEX-07 : 2 kW",
    "Sous-total CTA-01 et VEX-02 : 9 kW",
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
  await item(c, notes.balance, "Puissance VEX-07", "2", "kW", "Départ VEX-07 : 2 kW");
  await item(
    c,
    notes.balance,
    "Puissance du sous-total",
    "9",
    "kW",
    "Sous-total CTA-01 et VEX-02 : 9 kW",
  );
  await item(
    c,
    notes.hvac,
    "Puissance de chauffage CTA-01",
    "25",
    "kW",
    "CTA-01 puissance de chauffage 25 kW",
  );
  // A smoke control package, its fan stating a motor power in a note of its own.
  const smk = await must(
    t.owner.db.rpc("create_work_package", {
      p_project_id: t.projectId,
      p_code: "SMK",
      p_name: "Lot SMK",
      p_trade: "smoke_control",
    }),
  );
  await must(
    t.owner.db.rpc("record_equipment_line", {
      p_work_package_id: smk,
      p_tag: "VEX-04",
      p_designation: "Ventilateur de désenfumage",
    }),
  );
  await must(
    t.owner.db.rpc("record_equipment_line", {
      p_work_package_id: t.wp.DES,
      p_tag: "VEX-07",
      p_designation: "Ventilateur du hall (lot DES)",
    }),
  );
  const smoke = await note(t, "NDC-SMK-PUI", smk, ["VEX-04 puissance moteur 5,5 kW"]);
  await item(c, smoke, "Puissance moteur VEX-04", "5.5", "kW", "VEX-04 puissance moteur 5,5 kW");

  // The absorbed power of VEX-02's datasheet, validated as the input of a check of a validated
  // requirement; a second check's input, validated then rejected, is no longer a value.
  const cctp = await piece(
    t.owner.db,
    t.projectId,
    "cctp",
    // Common to every package: no design office is asked to confirm what it reads.
    [],
    "La puissance électrique absorbée du ventilateur VEX-02 ne dépasse pas 0,75 kW.",
  );
  const requirementFragment = await must(
    t.owner.db.from("fragment").select("id, text").eq("document_id", cctp).single(),
  );
  const proposed = await must(
    t.owner.db.rpc("propose_requirement", {
      p_fragment_id: requirementFragment.id,
      p_text: requirementFragment.text,
      p_passage: requirementFragment.text,
      p_origin: "human",
      p_quantity_kind: "power",
      p_comparator: "le",
      p_threshold: "0,75",
      p_unit: "kW",
    }),
  );
  await must(
    t.owner.db.rpc("decide_requirement", {
      p_revises_id: proposed,
      p_status: "validated",
      p_text: requirementFragment.text,
      p_passage: requirementFragment.text,
      p_quantity_kind: "power",
      p_comparator: "le",
      p_threshold: "0,75",
      p_unit: "kW",
    }),
  );
  const requirementId = (
    await must(
      t.owner.db.from("requirement_version").select("requirement_id").eq("id", proposed).single(),
    )
  ).requirement_id;
  const deliverable = await must(
    t.owner.db.rpc("create_deliverable", { p_project_id: t.projectId, p_title: "Note VEX" }),
  );
  const placed = await t.owner.db.rpc("set_work_package", {
    p_table: "deliverable",
    p_row_id: deliverable,
    p_work_package_id: t.wp.CVC,
  });
  if (placed.error) throw new Error(placed.error.message);
  const sheetFragment = await must(
    t.owner.db
      .from("fragment")
      .select("id")
      .eq("document_id", t.docs.dsVex)
      .like("text", "%Puissance absorbée du moteur%")
      .single(),
  );
  const sheetInput = async (value: string, status: "validated" | "rejected") => {
    const check = await must(
      t.owner.db.rpc("create_check", {
        p_deliverable_id: deliverable,
        p_requirement_id: requirementId,
        p_rule: "threshold",
        p_object_label: "VEX-02",
      }),
    );
    const entered = await must(
      t.owner.db.rpc("enter_check_input", {
        p_check_id: check,
        p_name: "value",
        p_value: value,
        p_unit: "kW",
        p_source: "passage",
        p_fragment_id: sheetFragment.id,
        p_passage: "Puissance absorbée du moteur : 0,55 kW",
      }),
    );
    const validated = await must(
      t.owner.db.rpc("decide_check_input", { p_revises_id: entered, p_status: "validated" }),
    );
    if (status === "rejected")
      await must(
        t.owner.db.rpc("decide_check_input", { p_revises_id: validated, p_status: "rejected" }),
      );
  };
  await sheetInput("0,55", "validated");
  await sheetInput("9", "rejected");

  // An internal checker limited to CVC and ELE.
  const both = await newUser();
  const internal = await must(
    t.owner.db
      .from("party")
      .select("id")
      .eq("project_id", t.projectId)
      .eq("kind", "internal")
      .single(),
  );
  await must(
    t.owner.db.rpc("add_party_member", {
      p_party_id: internal.id,
      p_email: both.email,
      p_work_package_ids: [t.wp.CVC, ele],
    }),
  );
  await must(
    t.owner.db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: both.email,
      p_role: "checker",
    }),
  );
  return { ...t, ele, smk, both, notes };
}

export type LoadsProject = Awaited<ReturnType<typeof loadsProject>>;
