import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { importExecutionFile } from "@/lib/execution/import.server";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { EXECUTION_DRAWING } from "../fixtures/phases";
import { SMOKE_NOTE } from "../fixtures/smoke";
import { addExternal, piece } from "./access-setup";
import { type Db, newUser } from "./helpers";
import { event, must } from "./register-setup";

// R27: one fabricated project with work packages DES (smoke control) and CVC (HVAC). The smoke
// control note and a zone drawing belong to DES; a DPGF of DES, a works schedule common to every
// package and a specification of DES. Accounts: the owner (administrator, change manager,
// producer), an internal account limited to DES with the checker role, and a design office scoped
// to DES producing the drawing. No zone is entered and no drawing read here.

const file = (name: string) => ({
  name,
  type: name.endsWith(".docx")
    ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    : "application/pdf",
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  ),
});

export async function smokeProject() {
  const [owner, limited, office] = await Promise.all([newUser(), newUser(), newUser()]);
  const { id: projectId } = await must(
    owner.db.from("project").insert({ name: "Smoke control" }).select("id").single(),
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
  const DES = await wp("DES", "smoke_control");
  const CVC = await wp("CVC", "hvac");
  const entry = async (code: string, kind: "drawing" | "calculation_note", packageId: string) => {
    const { id } = await must(
      owner.db
        .from("register_entry")
        .insert({
          project_id: projectId,
          code,
          title: `Doc ${code}`,
          kind,
          work_package_id: packageId,
        })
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
    note: await entry("NDC-DES-001", "calculation_note", DES),
    noteCvc: await entry("NDC-CVC-001", "calculation_note", CVC),
    drawing: await entry("PLN-DES-101", "drawing", DES),
  };
  const docs = {
    note: await imported(owner.db, entries.note, SMOKE_NOTE.file),
    // A note of the HVAC package: not a smoke control note.
    noteCvc: await imported(owner.db, entries.noteCvc, NOTE_PDF.file),
    drawing: await imported(owner.db, entries.drawing, EXECUTION_DRAWING.file),
    dpgf: await piece(owner.db, projectId, "dpgf", [DES], SMOKE_NOTE.dpgf),
    schedule: await piece(owner.db, projectId, "equipment_schedule", [], SMOKE_NOTE.schedule),
    cctp: await piece(owner.db, projectId, "cctp", [DES], SMOKE_NOTE.requirementText),
  };

  const internal = await must(
    owner.db.from("party").select("id").eq("project_id", projectId).eq("kind", "internal").single(),
  );
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal.id,
      p_email: limited.email,
      p_work_package_ids: [DES],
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
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple S" }),
  );
  await must(owner.db.rpc("assign_register_entry", { p_entry_id: entries.drawing, p_party_id: X }));
  await addExternal(owner.db, X, office.email, [DES]);

  const { pattern } = SMOKE_NOTE;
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
  return { owner, limited, office, projectId, wp: { DES, CVC }, entries, docs, patternId };
}

export type SmokeProject = Awaited<ReturnType<typeof smokeProject>>;

/** The fragment of `document` holding `text`, and that text as its cited passage. */
export async function cite(db: Db, document: string, text: string) {
  const fragment = await must(
    db
      .from("fragment")
      .select("id, text")
      .eq("document_id", document)
      .like("text", `%${text}%`)
      .limit(1)
      .single(),
  );
  return { fragmentId: fragment.id, passage: text };
}

/** Records each zone of the note as the fixture gives it, citing the zone's line of the note. */
export async function enterZones(db: Db, document: string, only?: string[]) {
  for (const z of SMOKE_NOTE.zones.filter((z) => !only || only.includes(z.zone))) {
    const { fragmentId, passage } = await cite(
      db,
      document,
      z.zone === "ES-1" ? "Escalier ES-1 : ventilateur" : `Zone ${z.zone} : ventilateur`,
    );
    await must(
      db.rpc("record_smoke_zone", {
        p_document_id: document,
        p_zone: z.zone,
        p_fans: [...z.fans],
        p_devices: [...z.devices],
        p_fragment_id: fragmentId,
        p_passage: passage,
      }),
    );
  }
}

/** A reading of the zone drawing as R21 records one, with the fixture's tags on page 1. */
export async function readZoneDrawing(db: Db, t: SmokeProject, tags: readonly string[]) {
  return must(
    db.rpc("record_tag_reading", {
      p_document_id: t.docs.drawing,
      p_pattern_id: t.patternId,
      p_mode: "auto",
      p_engine: "fabricated reading",
      p_pages: [{ page: 1, source: "text_layer", reason: null }],
      p_occurrences: tags.map((tag, i) => ({
        page: 1,
        tag,
        found: tag,
        rect: [100 + 60 * i, 400, 150 + 60 * i, 412],
        source: "text_layer",
        confidence: null,
      })),
    }),
  );
}
