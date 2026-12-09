import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { importExecutionFile } from "@/lib/execution/import.server";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { LIGHTING_NOTE } from "../fixtures/lighting";
import { EXECUTION_DRAWING } from "../fixtures/phases";
import { addExternal, piece } from "./access-setup";
import { type Db, newUser } from "./helpers";
import { event, must } from "./register-setup";
import { cite } from "./smoke-setup";

// R54: one fabricated project with work packages CFO (electrical power) and CVC (HVAC). The
// lighting note and a drawing belong to CFO; a DPGF of CFO and a works schedule common to every
// package. Accounts: the owner (administrator, change manager, producer), an internal account
// limited to CFO with the checker role, and a design office scoped to CFO producing the drawing.

const file = (name: string) => ({
  name,
  type: name.endsWith(".docx")
    ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    : "application/pdf",
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  ),
});

export async function lightingProject() {
  const [owner, limited, office] = await Promise.all([newUser(), newUser(), newUser()]);
  const { id: projectId } = await must(
    owner.db.from("project").insert({ name: "Emergency lighting" }).select("id").single(),
  );
  const wp = async (code: string, trade: "hvac" | "electrical_power") =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: trade,
      }),
    );
  const CFO = await wp("CFO", "electrical_power");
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
  const imported = async (entryId: string, name: string) => {
    const r = await importExecutionFile(owner.db, projectId, file(name), { entryId, index: "A" });
    if (!r.ok) throw new Error(`import refused: ${r.error}`);
    return r.documentId;
  };
  const entries = {
    note: await entry("NDC-CFO-001", "calculation_note", CFO),
    noteCvc: await entry("NDC-CVC-001", "calculation_note", CVC),
    drawing: await entry("PLN-CFO-201", "drawing", CFO),
  };
  const docs = {
    note: await imported(entries.note, LIGHTING_NOTE.file),
    // A note of the HVAC package: not an electrical power note.
    noteCvc: await imported(entries.noteCvc, NOTE_PDF.file),
    drawing: await imported(entries.drawing, EXECUTION_DRAWING.file),
    dpgf: await piece(owner.db, projectId, "dpgf", [CFO], LIGHTING_NOTE.dpgf),
    schedule: await piece(owner.db, projectId, "equipment_schedule", [], LIGHTING_NOTE.schedule),
  };
  const internal = await must(
    owner.db.from("party").select("id").eq("project_id", projectId).eq("kind", "internal").single(),
  );
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal.id,
      p_email: limited.email,
      p_work_package_ids: [CFO],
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
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple E" }),
  );
  await must(owner.db.rpc("assign_register_entry", { p_entry_id: entries.drawing, p_party_id: X }));
  await addExternal(owner.db, X, office.email, [CFO]);
  const { pattern } = LIGHTING_NOTE;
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
  return { owner, limited, office, projectId, wp: { CFO, CVC }, entries, docs, patternId };
}

export type LightingProject = Awaited<ReturnType<typeof lightingProject>>;

/** Records each room or route of the note as the fixture gives it, citing its line of the note. */
export async function enterLightingZones(db: Db, document: string, only?: string[]) {
  for (const z of LIGHTING_NOTE.zones.filter((z) => !only || only.includes(z.zone))) {
    const { fragmentId, passage } = await cite(db, document, z.line);
    await must(
      db.rpc("record_lighting_zone", {
        p_document_id: document,
        p_zone: z.zone,
        p_units: [...z.units],
        p_fragment_id: fragmentId,
        p_passage: passage,
      }),
    );
  }
}

/** A reading of the drawing as R21 records one, with the fixture's tags on page 1. */
export async function readLightingDrawing(db: Db, t: LightingProject) {
  return must(
    db.rpc("record_tag_reading", {
      p_document_id: t.docs.drawing,
      p_pattern_id: t.patternId,
      p_mode: "auto",
      p_engine: "fabricated reading",
      p_pages: [{ page: 1, source: "text_layer", reason: null }],
      p_occurrences: LIGHTING_NOTE.drawingTags.map((tag, i) => ({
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
