import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { importExecutionFile } from "@/lib/execution/import.server";
import { recordTagReading } from "@/lib/tags/tags.server";
import { SG_ENTRIES, SG_ITEMS, SG_PATTERN, type SgKey } from "../fixtures/suggestions";
import { addExternal } from "./access-setup";
import { newUser } from "./helpers";
import { event, must } from "./register-setup";

// R22a: the bench's fabricated project written through the application's own paths (register,
// import, R19's items decided by a person, R21's reading of each drawing), for the database tests
// and the end-to-end test. Accounts: the owner (administrator, change manager, producer), an
// internal account limited to CVC with the checker role (and so the producer role), an internal
// account with no role (a reader), and a design office scoped to CVC.

const file = (name: string) => ({
  name,
  type: "",
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  ),
});

export async function suggestionsProject() {
  const [owner, limited, manager, office] = await Promise.all([
    newUser(),
    newUser(),
    newUser(),
    newUser(),
  ]);
  const { id: projectId } = await must(
    owner.db.from("project").insert({ name: "Suggested links" }).select("id").single(),
  );
  const wp = async (code: string, trade: "hvac" | "smoke_control") =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: trade,
      }),
    );
  const packages = { CVC: await wp("CVC", "hvac"), DES: await wp("DES", "smoke_control") };
  const entries = {} as Record<SgKey, string>;
  const docs = {} as Record<SgKey, string>;
  for (const e of SG_ENTRIES) {
    const { id } = await must(
      owner.db
        .from("register_entry")
        .insert({
          project_id: projectId,
          code: e.code,
          title: e.title,
          kind: e.kind,
          work_package_id: packages[e.workPackage],
        })
        .select("id")
        .single(),
    );
    const drafted = await event(owner.db, id, "drafted", { index: "A" });
    if (drafted.error) throw new Error(drafted.error.message);
    const imported = await importExecutionFile(owner.db, projectId, file(e.file), {
      entryId: id,
      index: "A",
    });
    if (!imported.ok) throw new Error(`import refused: ${imported.error}`);
    entries[e.key] = id;
    docs[e.key] = imported.documentId;
  }
  // R19: each item proposed from its line, then decided by a person as the bench says.
  for (const i of SG_ITEMS) {
    const fragment = await must(
      owner.db
        .from("fragment")
        .select("id")
        .eq("document_id", docs[i.note])
        .like("text", `%${i.line}%`)
        .single(),
    );
    const proposed = await must(
      owner.db.rpc("propose_note_item", {
        p_document_id: docs[i.note],
        p_quantity: i.quantity,
        p_value: i.value,
        p_unit: i.unit,
        p_inputs: [],
        p_fragment_id: fragment.id,
        p_passage: i.line,
      }),
    );
    if (i.status !== "proposed")
      await must(owner.db.rpc("decide_note_item", { p_revises_id: proposed, p_status: i.status }));
  }
  // R21: the project's pattern, then each drawing read by its text layer.
  await must(
    owner.db.rpc("set_tag_pattern", {
      p_project_id: projectId,
      p_prefixes: [...SG_PATTERN.prefixes],
      p_separators: [...SG_PATTERN.separators],
      p_digits_min: SG_PATTERN.digitsMin,
      p_digits_max: SG_PATTERN.digitsMax,
      p_suffix_letters: SG_PATTERN.suffixLetters,
    }),
  );
  for (const e of SG_ENTRIES.filter((x) => x.kind === "drawing")) {
    const read = await recordTagReading(owner.db, docs[e.key], "auto");
    if (!read.ok) throw new Error(`reading refused: ${read.error}`);
  }

  const internal = await must(
    owner.db.from("party").select("id").eq("project_id", projectId).eq("kind", "internal").single(),
  );
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal.id,
      p_email: limited.email,
      p_work_package_ids: [packages.CVC],
    }),
  );
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: limited.email,
      p_role: "checker",
    }),
  );
  // A reader: a member of the contractor's party who reads every work package and holds no role.
  await must(owner.db.rpc("add_party_member", { p_party_id: internal.id, p_email: manager.email }));
  const X = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple S" }),
  );
  await must(
    owner.db.rpc("assign_register_entry", { p_entry_id: entries["note-cvc"], p_party_id: X }),
  );
  await addExternal(owner.db, X, office.email, [packages.CVC]);
  return { owner, limited, manager, office, projectId, packages, entries, docs };
}

export type SuggestionsProject = Awaited<ReturnType<typeof suggestionsProject>>;
