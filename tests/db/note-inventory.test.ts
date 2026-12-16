import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { proposeNoteInventory } from "@/lib/calc-note/propose.server";
import { runCheck } from "@/lib/checks/run.server";
import { dictionaryOf } from "@/lib/dictionary/dictionary";
import { importExecutionFile } from "@/lib/execution/import.server";
import { type InventoryModel, SimulatedModel } from "@/lib/llm";
import { readEntry } from "@/lib/register/register.server";
import { NOTE_DOCX, NOTE_DWG, NOTE_PDF, NOTE_XLSX } from "../fixtures/calc-notes";
import { SCAN_PDF } from "../fixtures/expected";
import { addExternal } from "./access-setup";
import { done, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, serviceClient } from "./helpers";
import { event, must, newEntry } from "./register-setup";

// R19 (plan v3 step 60): the inventory of a calculation note, proposed by the model with exact
// citations, decided by a person of our party, each item settled by a check or a human review;
// counts per note, the guard on internal checking, revision, and what a design office reads.

const file = (name: string) => ({
  name,
  type: "",
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  ),
});

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let checker: Account;
let approver: Account;
let do1: Account;
let do2: Account;
let projectId: string;
let requirementId: string;
const entry = { internal: "", external: "", other: "" };
const doc = { pdf: "", xlsx: "", revised: "" };
let velocityCheck = "";
let externalCheck = "";

const items = async (db: Db, documentId: string) =>
  ok(await db.rpc("note_items", { p_document_id: documentId }));
const counts = async (db: Db, documentId: string) =>
  ok(await db.rpc("note_list", { p_project_id: projectId })).find(
    (n) => n.document_id === documentId,
  );
const code = (r: { error: { code?: string } | null }) => r.error?.code;

async function imported(entryId: string, name: string, index = "A") {
  const r = await importExecutionFile(owner.db, projectId, file(name), { entryId, index });
  if (!r.ok) throw new Error(`import refused: ${r.error}`);
  return r.documentId;
}

/** Rejects every item still to decide: the reviewer finds nothing more worth checking. */
async function rejectProposed(documentId: string) {
  for (const item of await items(checker.db, documentId))
    if (item.state === "proposed")
      ok(
        await checker.db.rpc("decide_note_item", {
          p_revises_id: item.row_id,
          p_status: "rejected",
        }),
      );
}

beforeAll(async () => {
  [owner, checker, approver, do1, do2] = await Promise.all([
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
  ]);
  ({ projectId, requirementId } = await projectWithAirVelocity(owner.db));
  for (const [who, role] of [
    [checker, "checker"],
    [approver, "approver"],
  ] as const)
    await must(
      owner.db.rpc("grant_role", { p_project_id: projectId, p_email: who.email, p_role: role }),
    );
  const A = await must(
    owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "A",
      p_name: "Lot A",
      p_trade: "hvac",
    }),
  );
  entry.internal = await newEntry(owner.db, projectId, "NDC-INT", {
    work_package_id: A,
    kind: "calculation_note",
  });
  entry.external = await newEntry(owner.db, projectId, "NDC-EXT", {
    work_package_id: A,
    kind: "calculation_note",
  });
  entry.other = await newEntry(owner.db, projectId, "NDC-OTH", {
    work_package_id: A,
    kind: "calculation_note",
  });
  for (const id of Object.values(entry)) done(await event(owner.db, id, "drafted", { index: "A" }));
  const X = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple X" }),
  );
  const Y = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple Y" }),
  );
  await must(owner.db.rpc("assign_register_entry", { p_entry_id: entry.external, p_party_id: X }));
  await must(owner.db.rpc("assign_register_entry", { p_entry_id: entry.other, p_party_id: Y }));
  await addExternal(owner.db, X, do1.email, [A]);
  await addExternal(owner.db, Y, do2.email, [A]);
  doc.pdf = await imported(entry.internal, NOTE_PDF.file);
  doc.xlsx = await imported(entry.external, NOTE_XLSX.file);
}, 120_000);

describe("calculation note inventory (R19)", () => {
  it("lists a drawing as not read and refuses a scanned note with its message", async () => {
    expect(
      await importExecutionFile(owner.db, projectId, file(NOTE_DWG.file), {
        entryId: entry.other,
        index: "A",
      }),
    ).toEqual({ ok: false, error: "drawingNotRead" });
    expect(
      await importExecutionFile(owner.db, projectId, file(SCAN_PDF.file), {
        entryId: entry.other,
        index: "A",
      }),
    ).toEqual({ ok: false, error: "pdfWithoutText" });
  });

  it("proposes the inventory of both notes with exact citations, and validates nothing", async () => {
    // R23: the model reads the hints of the note's package's trade (HVAC), never smoke control's.
    const prompts: string[] = [];
    const simulated = new SimulatedModel();
    const recording: InventoryModel = {
      model: simulated.model,
      proposeNoteItems: (prompt, fragment, candidates) => {
        prompts.push(prompt.user);
        return simulated.proposeNoteItems(prompt, fragment, candidates);
      },
    };
    for (const documentId of [doc.pdf, doc.xlsx]) {
      const run = await proposeNoteInventory(checker.db, recording, documentId);
      expect(run.proposed).toBeGreaterThan(0);
      expect(run.refused).toEqual([]);
      const rows = await items(checker.db, documentId);
      expect(rows.every((i) => i.status === "proposed" && i.origin === "llm")).toBe(true);
      const fragments = ok(
        await owner.db.from("fragment").select("id, text").eq("document_id", documentId),
      );
      const text = new Map(fragments.map((f) => [f.id, f.text]));
      for (const item of rows) expect(text.get(item.fragment_id)).toContain(item.passage);
      // A proposal has no decider yet.
      expect(rows.every((i) => i.decided_by === null)).toBe(true);
      // A second run proposes nothing more: every fragment with a number has its items.
      expect(
        (await proposeNoteInventory(checker.db, new SimulatedModel(), documentId)).proposed,
      ).toBe(0);
    }
    const hints = JSON.stringify(dictionaryOf(["hvac"]).inventoryHints);
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.every((p) => p.endsWith(`Hints: ${hints}`))).toBe(true);
    const pdf = await items(checker.db, doc.pdf);
    expect(pdf.find((i) => i.passage === "4 m/s")).toMatchObject({ value: "4", unit: "m/s" });
    // The workbook's items keep their sheet and cell; a formula is shown, never computed.
    const velocity = (await items(checker.db, doc.xlsx)).find((i) => i.value === "3.125");
    expect(velocity?.anchor).toMatchObject({
      sheet: "Bilan débits",
      cell: "F5",
      formula: NOTE_XLSX.formulas.F5,
    });
    expect((await items(checker.db, doc.xlsx)).some((i) => i.value === NOTE_XLSX.hiddenValue)).toBe(
      true,
    );
  });

  it("refuses a citation that is not an exact passage of that same note", async () => {
    const pdfFragment = ok(
      await owner.db
        .from("fragment")
        .select("id, text")
        .eq("document_id", doc.pdf)
        .limit(1)
        .single(),
    );
    const propose = (documentId: string, passage: string, db = checker.db) =>
      db.rpc("propose_note_item", {
        p_document_id: documentId,
        p_quantity: "Vitesse",
        p_value: "4",
        p_unit: "m/s",
        p_inputs: [],
        p_fragment_id: pdfFragment.id,
        p_passage: passage,
      });
    expect(code(await propose(doc.pdf, "not written in the note"))).toBe("AR071");
    // A passage of the internal note cited for the design office's note.
    expect(code(await propose(doc.xlsx, pdfFragment.text.slice(0, 10)))).toBe("AR071");
    // A design office records nothing in an inventory.
    expect(code(await propose(doc.xlsx, pdfFragment.text.slice(0, 10), do1.db))).toBe("42501");
  });

  it("is validated, corrected or rejected by a person of our party only", async () => {
    const rows = await items(checker.db, doc.pdf);
    const velocity = rows.find((i) => i.passage === "4 m/s");
    const power = rows.find((i) => i.passage === "12,5 kW");
    const ambiguous = rows.find((i) => i.passage === "1,250 m³/h");
    if (!velocity || !power || !ambiguous) throw new Error("missing items");
    expect(
      code(
        await do1.db.rpc("decide_note_item", {
          p_revises_id: velocity.row_id,
          p_status: "validated",
        }),
      ),
    ).toBe("42501");
    ok(
      await checker.db.rpc("decide_note_item", {
        p_revises_id: velocity.row_id,
        p_status: "validated",
      }),
    );
    // "1,250 m³/h" reads two ways: the proposal carries the mark, and a validation that states
    // no value is refused (AR112).
    expect((ambiguous.anchor as { ambiguous?: boolean } | null)?.ambiguous).toBe(true);
    expect(
      code(
        await checker.db.rpc("decide_note_item", {
          p_revises_id: ambiguous.row_id,
          p_status: "validated",
        }),
      ),
    ).toBe("AR112");
    // The reader of "1,250 m³/h" is a person: it means 1250 here.
    ok(
      await checker.db.rpc("decide_note_item", {
        p_revises_id: ambiguous.row_id,
        p_status: "validated",
        p_value: "1250",
      }),
    );
    // The validated version states one value: it no longer carries the mark.
    const decided = (await items(checker.db, doc.pdf)).find((i) => i.item_id === ambiguous.item_id);
    expect([decided?.status, decided?.value]).toEqual(["validated", "1250"]);
    expect((decided?.anchor as { ambiguous?: boolean } | null)?.ambiguous).toBeUndefined();
    ok(
      await checker.db.rpc("decide_note_item", {
        p_revises_id: power.row_id,
        p_status: "rejected",
      }),
    );
    // Decided once: a second decision on the old row is stale.
    expect(
      code(
        await checker.db.rpc("decide_note_item", {
          p_revises_id: power.row_id,
          p_status: "validated",
        }),
      ),
    ).toBe("AR003");
    const after = new Map((await items(owner.db, doc.pdf)).map((i) => [i.item_id, i]));
    expect(after.get(velocity.item_id)).toMatchObject({
      state: "validated",
      decided_by: checker.userId,
    });
    expect(after.get(ambiguous.item_id)).toMatchObject({ state: "validated", value: "1250" });
    expect(after.get(power.item_id)?.state).toBe("rejected");
  });

  it("turns a validated item into a check, run and proved by Lean, its value cited from the note", async () => {
    const velocity = (await items(owner.db, doc.pdf)).find((i) => i.passage === "4 m/s");
    if (!velocity) throw new Error("no velocity item");
    velocityCheck = ok(
      await owner.db.rpc("create_note_check", {
        p_item_id: velocity.item_id,
        p_requirement_id: requirementId,
        p_rule: "threshold",
        p_object_label: "Gaine principale",
        p_input_name: "value",
      }),
    );
    expect(
      (await items(owner.db, doc.pdf)).find((i) => i.item_id === velocity.item_id)?.state,
    ).toBe("awaiting_run");
    const run = await runCheck(owner.db, serviceClient(), owner.userId, velocityCheck);
    expect(run.ok).toBe(true);
    const checked = (await items(owner.db, doc.pdf)).find((i) => i.item_id === velocity.item_id);
    expect(checked).toMatchObject({
      state: "checked",
      result_state: "violated",
      assurance: "formal_proof",
    });
    // A value typed in, or cited from another note, never enters a note's check.
    expect(
      code(
        await owner.db.rpc("enter_check_input", {
          p_check_id: velocityCheck,
          p_name: "value",
          p_value: "2",
          p_unit: "m/s",
          p_source: "manual",
          p_note: "typed",
        }),
      ),
    ).toBe("AR071");
    const xlsxFragment = ok(
      await owner.db
        .from("fragment")
        .select("id, text")
        .eq("document_id", doc.xlsx)
        .limit(1)
        .single(),
    );
    expect(
      code(
        await owner.db.rpc("enter_check_input", {
          p_check_id: velocityCheck,
          p_name: "value",
          p_value: "2",
          p_unit: "m/s",
          p_source: "passage",
          p_fragment_id: xlsxFragment.id,
          p_passage: xlsxFragment.text.slice(0, 5),
        }),
      ),
    ).toBe("AR071");
    // A zone of the note's pages carries a typed value: refused too.
    expect(
      code(
        await owner.db.rpc("enter_check_input", {
          p_check_id: velocityCheck,
          p_name: "value",
          p_value: "2",
          p_unit: "m/s",
          p_source: "drawing_zone",
          p_document_id: doc.pdf,
          p_page: 1,
          p_rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 },
        }),
      ),
    ).toBe("AR071");
    // The input the validated item fills is never entered again, even from the same note.
    expect(
      code(
        await owner.db.rpc("enter_check_input", {
          p_check_id: velocityCheck,
          p_name: "value",
          p_value: "4",
          p_unit: "m/s",
          p_source: "passage",
          p_fragment_id: velocity.fragment_id,
          p_passage: velocity.passage,
        }),
      ),
    ).toBe("AR071");
  });

  it("records an item no rule covers as not checked by the engine, then its human review", async () => {
    const ambiguous = (await items(owner.db, doc.pdf)).find((i) => i.passage === "1,250 m³/h");
    if (!ambiguous) throw new Error("no item");
    const outcome = (kind: "not_checked" | "reviewed", reason?: string, db = checker.db) =>
      db.rpc("record_note_item_outcome", {
        p_item_id: ambiguous.item_id,
        p_kind: kind,
        p_reason: reason,
      });
    expect(code(await outcome("reviewed", "Too early"))).toBe("AR005");
    ok(await outcome("not_checked"));
    expect(
      (await items(owner.db, doc.pdf)).find((i) => i.item_id === ambiguous.item_id)?.state,
    ).toBe("not_checked");
    expect(code(await outcome("reviewed", undefined))).not.toBeUndefined();
    ok(await outcome("reviewed", "Fresh air flow read against the occupancy schedule."));
    expect(
      (await items(owner.db, doc.pdf)).find((i) => i.item_id === ambiguous.item_id),
    ).toMatchObject({
      state: "reviewed",
      decided_by: checker.userId,
      reason: "Fresh air flow read against the occupancy schedule.",
    });
    const note = await counts(owner.db, doc.pdf);
    expect(note).toMatchObject({ checked: 1, reviewed: 1, rejected: 1 });
    expect(note?.pending).toBe((note?.items ?? 0) - 3);
  });

  it("keeps an item whose check computed nothing pending, until a person takes it over", async () => {
    const pressure = (await items(owner.db, doc.pdf)).find((i) => i.passage === "180 Pa");
    if (!pressure) throw new Error("no item");
    ok(
      await checker.db.rpc("decide_note_item", {
        p_revises_id: pressure.row_id,
        p_status: "validated",
      }),
    );
    // A pressure against a velocity requirement: the engine computes nothing.
    const checkId = ok(
      await owner.db.rpc("create_note_check", {
        p_item_id: pressure.item_id,
        p_requirement_id: requirementId,
        p_rule: "threshold",
        p_object_label: "CTA 01",
        p_input_name: "value",
      }),
    );
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const state = async () =>
      (await items(owner.db, doc.pdf)).find((i) => i.item_id === pressure.item_id);
    expect(await state()).toMatchObject({ state: "not_computed", result_state: "not_verifiable" });
    const before = await counts(owner.db, doc.pdf);
    expect(before?.checked).toBe(1);
    ok(
      await checker.db.rpc("record_note_item_outcome", {
        p_item_id: pressure.item_id,
        p_kind: "not_checked",
      }),
    );
    ok(
      await checker.db.rpc("record_note_item_outcome", {
        p_item_id: pressure.item_id,
        p_kind: "reviewed",
        p_reason: "Available pressure read against the fan curve.",
      }),
    );
    expect((await state())?.state).toBe("reviewed");
  });

  it("keeps a note with a pending item in internal checking", async () => {
    expect(code(await event(checker.db, entry.internal, "verified"))).toBe("AR070");
    // The same through the workflow, on the design office's note.
    const velocity = (await items(owner.db, doc.xlsx)).find((i) => i.value === "3.125");
    if (!velocity) throw new Error("no item");
    ok(
      await checker.db.rpc("decide_note_item", {
        p_revises_id: velocity.row_id,
        p_status: "validated",
      }),
    );
    externalCheck = ok(
      await owner.db.rpc("create_note_check", {
        p_item_id: velocity.item_id,
        p_requirement_id: requirementId,
        p_rule: "threshold",
        p_object_label: "Bureau 101",
        p_input_name: "value",
      }),
    );
    expect((await runCheck(owner.db, serviceClient(), owner.userId, externalCheck)).ok).toBe(true);
    const { deliverable_id } = ok(
      await owner.db.from("rule_check").select("deliverable_id").eq("id", externalCheck).single(),
    );
    const revisionId = ok(
      await owner.db.rpc("submit_revision", {
        p_deliverable_id: deliverable_id ?? "",
        p_label: "A",
      }),
    );
    const { content_digest } = ok(
      await owner.db.from("revision").select("content_digest").eq("id", revisionId).single(),
    );
    const validate = () =>
      checker.db.rpc("check_revision", {
        p_revision_id: revisionId,
        p_action: "validate",
        p_reason: "Checked",
        p_content_digest: content_digest,
      });
    expect(code(await validate())).toBe("AR070");
    expect(code(await event(checker.db, entry.external, "verified"))).toBe("AR070");
    await rejectProposed(doc.xlsx);
    expect((await counts(owner.db, doc.xlsx))?.pending).toBe(0);
    done(await validate());
    done(await event(checker.db, entry.external, "verified"));
    // Audit lot 4 (J7): the register does not approve the note while one of its checks shows a
    // gap; the entry's screen counts the checks of the note by the state they show.
    expect(code(await event(approver.db, entry.external, "approved"))).toBe("AR114");
    expect(ok(await approver.db.rpc("entry_check_states", { p_entry_id: entry.external }))).toEqual(
      [{ index_label: "A", state: "violated", checks: 1, blocking: 1 }],
    );
    // Another design office reads none of it.
    expect(ok(await do2.db.rpc("entry_check_states", { p_entry_id: entry.external }))).toEqual([]);
    // The approver lets the violated result through with a derogation: ours only.
    done(
      await approver.db.rpc("grant_derogation", {
        p_revision_id: revisionId,
        p_check_id: externalCheck,
        p_reason: "Accepted by the project manager for this office.",
      }),
    );
    // The derogation alone opens nothing: the revision that carries it is approved first.
    expect(code(await event(approver.db, entry.external, "approved"))).toBe("AR114");
    done(
      await approver.db.rpc("approve_revision", {
        p_revision_id: revisionId,
        p_action: "approve",
        p_reason: "Approved with the derogation",
        p_content_digest: content_digest,
      }),
    );
    done(await event(approver.db, entry.external, "approved"));
  });

  it("shows the design office its own notes' results, never derogations nor other notes", async () => {
    const list = ok(await do1.db.rpc("note_list", { p_project_id: projectId }));
    expect(list.map((n) => n.document_id)).toEqual([doc.xlsx]);
    // R143: it counts what its items show it, never our decisions; an item we decided on
    // without a check it reads stays proposed.
    expect(list[0]).toMatchObject({
      checked: 1,
      reviewed: 0,
      not_applicable: 0,
      rejected: 0,
      producer: "BE Exemple X",
    });
    const seen = await items(do1.db, doc.xlsx);
    expect(list[0]?.items).toBe(seen.length);
    expect(list[0]?.pending).toBe(seen.length - 1);
    expect(seen.find((i) => i.check_id === externalCheck)).toMatchObject({
      result_state: "violated",
      decided_by: null,
    });
    expect(seen.every((i) => i.decided_by === null && i.reason === null)).toBe(true);
    expect(code(await do1.db.rpc("note_items", { p_document_id: doc.pdf }))).toBe("42501");
    expect(ok(await do1.db.from("derogation").select("id"))).toEqual([]);
    expect(ok(await do1.db.from("note_item").select("id"))).toEqual([]);
    expect(ok(await do2.db.rpc("note_list", { p_project_id: projectId }))).toEqual([]);
    expect(code(await do2.db.rpc("note_items", { p_document_id: doc.xlsx }))).toBe("42501");
    // Ours still sees the derogation.
    expect(
      ok(await owner.db.from("derogation").select("id").eq("check_id", externalCheck)),
    ).toHaveLength(1);
  });

  it("turns the checks of a revised note to revalidate, and its new index has no inventory yet", async () => {
    done(
      await event(checker.db, entry.internal, "verification_returned", {
        reason: "Revise the flows",
      }),
    );
    done(await event(owner.db, entry.internal, "drafted", { index: "B" }));
    doc.revised = await imported(entry.internal, NOTE_DOCX.file, "B");
    const velocity = (await items(owner.db, doc.pdf)).find((i) => i.check_id === velocityCheck);
    expect(velocity?.state).toBe("to_revalidate");
    const revalidation = ok(
      await owner.db
        .from("check_revalidation")
        .select("cause, reason")
        .eq("check_id", velocityCheck),
    );
    expect(revalidation).toEqual([
      { cause: "note_revised", reason: expect.stringContaining("index B") },
    ]);
    // Running it again on the superseded note settles nothing.
    await runCheck(owner.db, serviceClient(), owner.userId, velocityCheck);
    expect((await items(owner.db, doc.pdf)).find((i) => i.check_id === velocityCheck)?.state).toBe(
      "to_revalidate",
    );
    // And the superseded note takes no new check.
    const temperature = (await items(owner.db, doc.pdf)).find((i) => i.passage === "19 °C");
    if (!temperature) throw new Error("no item");
    ok(
      await checker.db.rpc("decide_note_item", {
        p_revises_id: temperature.row_id,
        p_status: "validated",
      }),
    );
    expect(
      code(
        await owner.db.rpc("create_note_check", {
          p_item_id: temperature.item_id,
          p_requirement_id: requirementId,
          p_rule: "threshold",
          p_object_label: "Bureau",
        }),
      ),
    ).toBe("AR005");
    expect(code(await event(checker.db, entry.internal, "verified"))).toBe("AR070");
  });

  it("holds the verification while passages with a number are unexamined, unless the checker says why (audit lot 4)", async () => {
    const coverage = async (documentId: string) =>
      ok(await owner.db.rpc("note_coverage", { p_project_id: projectId })).find(
        (c) => c.document_id === documentId,
      );
    // The runs examined every passage with a number of the first note, items or not.
    const read = await coverage(doc.pdf);
    expect(read?.with_number).toBeGreaterThan(0);
    expect(read?.examined).toBe(read?.with_number);
    const unread = await coverage(doc.revised);
    expect(unread?.examined).toBe(0);
    expect(unread?.with_number).toBeGreaterThan(1);
    // A design office reads the coverage of its own note only, and records nothing.
    expect(
      ok(await do1.db.rpc("note_coverage", { p_project_id: projectId })).map((c) => c.document_id),
    ).toEqual([doc.xlsx]);
    expect(
      code(
        await do1.db.rpc("record_note_examined", { p_document_id: doc.xlsx, p_fragment_ids: [] }),
      ),
    ).toBe("42501");

    // One item typed by a person and rejected: the inventory is settled, the note is not read.
    const fragments = ok(
      await owner.db
        .from("fragment")
        .select("id, text")
        .eq("document_id", doc.revised)
        .order("ordinal"),
    );
    const numbered = fragments.find((f) => /\d/.test(f.text));
    if (!numbered) throw new Error("no passage with a number");
    const rowId = ok(
      await checker.db.rpc("propose_note_item", {
        p_document_id: doc.revised,
        p_quantity: "Valeur relevée",
        p_value: numbered.text.match(/\d+/)?.[0] ?? "",
        p_unit: "",
        p_inputs: [],
        p_fragment_id: numbered.id,
        p_passage: numbered.text,
      }),
    );
    ok(await checker.db.rpc("decide_note_item", { p_revises_id: rowId, p_status: "rejected" }));
    expect(await coverage(doc.revised)).toMatchObject({ examined: 1, without_item: 0 });
    // Index B is another note than A: each validated line of A is given a word, withdrawn by
    // its author, before B can leave internal checking (R96).
    const earlier = ok(
      await checker.db.rpc("note_carry_sources", { p_document_id: doc.revised }),
    ).filter((s) => !s.carried_item_id && !s.word);
    expect(earlier.length).toBeGreaterThan(0);
    for (const itemId of new Set(earlier.map((s) => s.item_id)))
      ok(
        await checker.db.rpc("record_note_carry_word", {
          p_document_id: doc.revised,
          p_earlier_item_id: itemId,
          p_word: "withdrawn",
        }),
      );
    expect(code(await event(checker.db, entry.internal, "verified"))).toBe("AR115");
    // A reason of blanks is no reason.
    expect(code(await event(checker.db, entry.internal, "verified", { reason: "\t\u00a0 " }))).toBe(
      "AR115",
    );
    // A passage of another note is not recorded for this one.
    const other = ok(
      await owner.db.from("fragment").select("id").eq("document_id", doc.pdf).limit(1).single(),
    );
    expect(
      ok(
        await checker.db.rpc("record_note_examined", {
          p_document_id: doc.revised,
          p_fragment_ids: [other.id],
        }),
      ),
    ).toBe(0);
    // Recording passages as examined is an act: who, how many, audited. A passage recorded
    // without an item is counted apart; one already recorded makes no second act.
    const another = fragments.find((f) => /\d/.test(f.text) && f.id !== numbered.id);
    if (!another) throw new Error("no second passage with a number");
    const record = () =>
      checker.db.rpc("record_note_examined", {
        p_document_id: doc.revised,
        p_fragment_ids: [another.id, numbered.id],
      });
    expect(ok(await record())).toBe(2);
    expect(ok(await record())).toBe(0);
    expect(await coverage(doc.revised)).toMatchObject({ examined: 2, without_item: 1 });
    const acts = ok(
      await owner.db
        .from("note_examination")
        .select("id, passages, author_id")
        .eq("document_id", doc.revised),
    );
    expect(acts).toEqual([{ id: expect.any(String), passages: 2, author_id: checker.userId }]);
    expect(
      ok(
        await serviceClient()
          .from("audit_event")
          .select("table_name, actor_id")
          .eq("row_id", acts[0]?.id ?? ""),
      ),
    ).toEqual([{ table_name: "note_examination", actor_id: checker.userId }]);
    // Only a calculation note of the register has passages to examine.
    const cctp = ok(
      await owner.db
        .from("document")
        .select("id")
        .eq("project_id", projectId)
        .neq("type", "execution_document")
        .limit(1)
        .single(),
    );
    expect(
      code(
        await checker.db.rpc("record_note_examined", {
          p_document_id: cctp.id,
          p_fragment_ids: [],
        }),
      ),
    ).toBe("22023");
    // With the checker's reason, kept with the act.
    done(
      await event(checker.db, entry.internal, "verified", {
        reason: "Appendix of catalogue pages left out",
      }),
    );
    const act = ok(
      await owner.db
        .from("register_index_event")
        .select("reason")
        .eq("entry_id", entry.internal)
        .eq("kind", "verified")
        .eq("index_label", "B")
        .single(),
    );
    expect(act.reason).toBe("Appendix of catalogue pages left out");
  });

  // Adversarial review of the lot: one person opened the approval by setting each gap aside, and
  // the checks of the index before left both the guard and the screen.
  it("judges a gap set aside as not applicable on the result beneath, and names the checks an earlier index left", async () => {
    const states = async (db: Db) =>
      ok(await db.rpc("entry_check_states", { p_entry_id: entry.internal }));
    // Index B waits for its approval. The checks of index A, to run again since the note was
    // revised, are counted under their index: they hold its approval, not the one of index B.
    const earlier = await states(approver.db);
    expect(earlier.map((s) => s.index_label)).toEqual(earlier.map(() => "A"));
    // Both checks of A: the run on the superseded note recorded no result (R96), so the
    // velocity check stays to run again beside the pressure check.
    expect(earlier).toContainEqual({
      index_label: "A",
      state: "to_revalidate",
      checks: 2,
      blocking: 2,
    });
    const left = earlier.reduce((sum, s) => sum + s.blocking, 0);
    const read = await readEntry(approver.db, entry.internal);
    expect(read?.noteChecks).toEqual({
      counts: {},
      blocking: 0,
      earlier: [{ index: "A", blocking: left }],
    });

    // A check on the note of index B, which shows a gap.
    const fragments = ok(
      await owner.db.from("fragment").select("id, text").eq("document_id", doc.revised),
    );
    const velocity = fragments.find((f) => f.text.includes("3,8 m/s"));
    if (!velocity) throw new Error("no velocity passage");
    const rowId = ok(
      await checker.db.rpc("propose_note_item", {
        p_document_id: doc.revised,
        p_quantity: "Vitesse en gaine principale",
        p_value: "3.8",
        p_unit: "m/s",
        p_inputs: [],
        p_fragment_id: velocity.id,
        p_passage: "3,8 m/s",
      }),
    );
    ok(await checker.db.rpc("decide_note_item", { p_revises_id: rowId, p_status: "validated" }));
    const item = (await items(owner.db, doc.revised)).find((i) => i.passage === "3,8 m/s");
    if (!item) throw new Error("no item");
    const checkId = ok(
      await owner.db.rpc("create_note_check", {
        p_item_id: item.item_id,
        p_requirement_id: requirementId,
        p_rule: "threshold",
        p_object_label: "Gaine principale, indice B",
        p_input_name: "value",
      }),
    );
    expect((await runCheck(owner.db, serviceClient(), owner.userId, checkId)).ok).toBe(true);
    expect(code(await event(approver.db, entry.internal, "approved"))).toBe("AR114");

    // The checker sets it aside alone: the gap beneath still stands in the way, and the screen
    // says so beside the state it shows.
    ok(
      await checker.db.rpc("decide_not_applicable", {
        p_check_id: checkId,
        p_reason: "Fabricated reason: outside this study.",
      }),
    );
    expect(await states(approver.db)).toEqual(
      expect.arrayContaining([
        { index_label: "B", state: "not_applicable", checks: 1, blocking: 1 },
      ]),
    );
    expect((await readEntry(approver.db, entry.internal))?.noteChecks).toMatchObject({
      counts: { not_applicable: 1 },
      blocking: 1,
    });
    expect(code(await event(approver.db, entry.internal, "approved"))).toBe("AR114");
  });
});
