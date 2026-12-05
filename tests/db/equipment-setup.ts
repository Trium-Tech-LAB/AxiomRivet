import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { importExecutionFile } from "@/lib/execution/import.server";
import { recordTagReading } from "@/lib/tags/tags.server";
import { SCANNED_FIXTURE, SCHEMATIC_FIXTURE, TAGS_FIXTURE } from "../fixtures/tags";
import { addExternal, piece } from "./access-setup";
import { type Db, newUser } from "./helpers";
import { event, must, registerTeam } from "./register-setup";

// R22b: one fabricated project with work packages CVC and DES. CVC holds an airflow schematic with
// its tags in its text layer (read by R21), a scanned drawing (its page 1 without text), a calculation
// note linked to the datasheet of CTA-01, and two datasheets. The list: CTA-01 and VEX-02 in CVC
// with their datasheets, and CTA-01 again in DES. Accounts: the team of the register (owner,
// checker, approver, outsider), an internal account limited to CVC (checker) and a design office
// scoped to CVC, which reads none of the list.

const file = (name: string, type = "application/pdf") => ({
  name,
  type,
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  ),
});

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export async function equipmentProject() {
  const team = await registerTeam();
  const { owner, projectId } = team;
  const [limited, office] = await Promise.all([newUser(), newUser()]);
  const wp = (code: string) =>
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
    kind: "drawing" | "calculation_note" | "datasheet",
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
  const imported = async (db: Db, entryId: string, f: ReturnType<typeof file>) => {
    const r = await importExecutionFile(db, projectId, f, { entryId, index: "A" });
    if (!r.ok) throw new Error(`import refused: ${r.error}`);
    return r.documentId;
  };
  const entries = {
    schematic: await entry("SCH-CVC-001", "drawing", CVC),
    scan: await entry("PLN-CVC-002", "drawing", CVC),
    note: await entry("NDC-CVC-001", "calculation_note", CVC),
    dsCta: await entry("FT-CTA-01", "datasheet", CVC),
    dsVex: await entry("FT-VEX-02", "datasheet", CVC),
    dsDes: await entry("FT-DES-01", "datasheet", DES),
  };
  const docs = {
    schematic: await imported(owner.db, entries.schematic, file(SCHEMATIC_FIXTURE.file)),
    scan: await imported(owner.db, entries.scan, file(SCANNED_FIXTURE.file)),
    dsCta: await imported(owner.db, entries.dsCta, file("datasheet-ahu-en.pdf")),
    dsVex: await imported(owner.db, entries.dsVex, file("datasheet-vex-02.docx", DOCX)),
    dpgf: await piece(owner.db, projectId, "dpgf", [CVC], "3.1 VEX-05 Ventilateur du parking"),
  };

  const { pattern } = TAGS_FIXTURE;
  await must(
    owner.db.rpc("set_tag_pattern", {
      p_project_id: projectId,
      p_prefixes: [...pattern.prefixes],
      p_separators: [...pattern.separators],
      p_digits_min: pattern.digitsMin,
      p_digits_max: pattern.digitsMax,
      p_suffix_letters: pattern.suffixLetters,
    }),
  );
  const read = await recordTagReading(owner.db, docs.schematic, "auto");
  if (!read.ok) throw new Error(read.error);

  // The note sizes the equipment of the datasheet of CTA-01 (R12a).
  await must(
    owner.db.rpc("create_entry_link", {
      p_from_entry_id: entries.note,
      p_to_entry_id: entries.dsCta,
      p_kind: "specifies_equipment_of",
      p_origin: "template",
    }),
  );

  const line = (workPackageId: string, tag: string, designation: string, datasheet?: string) =>
    must(
      owner.db.rpc("record_equipment_line", {
        p_work_package_id: workPackageId,
        p_tag: tag,
        p_designation: designation,
        p_datasheet_entry_id: datasheet,
      }),
    );
  await line(CVC, "CTA-01", "Centrale de traitement d'air des logements", entries.dsCta);
  await line(CVC, "VEX-02", "Ventilateur d'extraction des sanitaires", entries.dsVex);
  await line(DES, "CTA-01", "Centrale du hall (lot DES)", entries.dsDes);
  const equipment = Object.fromEntries(
    (
      await must(
        owner.db.from("equipment").select("id, tag, work_package_id").eq("project_id", projectId),
      )
    ).map((q) => [`${q.tag}/${q.work_package_id === CVC ? "CVC" : "DES"}`, q.id]),
  ) as Record<"CTA-01/CVC" | "VEX-02/CVC" | "CTA-01/DES", string>;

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
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple Q" }),
  );
  await addExternal(owner.db, X, office.email, [CVC]);

  return { ...team, limited, office, wp: { CVC, DES }, entries, docs, equipment };
}

export type EquipmentProject = Awaited<ReturnType<typeof equipmentProject>>;
