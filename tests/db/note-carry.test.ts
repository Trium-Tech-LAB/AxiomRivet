import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { carryLines, readNoteCarry } from "@/lib/calc-note/carry.server";
import { readCalculationNote } from "@/lib/calc-note/read";
import { runCheck } from "@/lib/checks/run.server";
import { importExecutionFile } from "@/lib/execution/import.server";
import { buildResponseSheet } from "@/lib/export.server";
import { CARRY_A, CARRY_B, carryNote } from "../fixtures/carry-notes";
import { addExternal } from "./access-setup";
import { done, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { event, must, newEntry } from "./register-setup";

// R96: a note's inventory carried over to its next index. Nothing of B exists before a person
// confirms it; each carried line cites B and names the line of A; a check is set up again and
// computed by the engine, never copied; what cannot be shown unchanged stays with a person.

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let checker: Account;
let office: Account;
let projectId: string;
let requirementId: string;
let entryId: string;
let docA: string;
let docB: string;
const itemA = new Map<number, string>();
const checkA = { k1: "", k2: "", k3: "", k4: "" };

const code = (r: { error: { code?: string } | null }) => r.error?.code;
const items = async (db: Db, documentId: string) =>
  ok(await db.rpc("note_items", { p_document_id: documentId }));
const sources = async (documentId: string) =>
  ok(await checker.db.rpc("note_carry_sources", { p_document_id: documentId }));
/** The source row of one item of A, or a failure. */
const sourceOf = async (documentId: string, itemId: string) => {
  const found = (await sources(documentId)).find((s) => s.item_id === itemId);
  if (!found) throw new Error("no source row");
  return found;
};
const checksOf = async (documentId: string) =>
  ok(await owner.db.rpc("note_carry_checks", { p_document_id: documentId }));

async function imported(index: string, rows: typeof CARRY_A) {
  const r = await importExecutionFile(
    owner.db,
    projectId,
    { name: `note-${index}.xlsx`, type: "", bytes: await carryNote(index, rows) },
    { entryId, index },
  );
  if (!r.ok) throw new Error(`import refused: ${r.error}`);
  return r.documentId;
}

/** Each row of A proposed by hand as R19 would, cited "label | value", and validated. */
async function inventoryOfA() {
  const reading = await readCalculationNote(await carryNote("A", CARRY_A));
  const fragments = ok(
    await owner.db.from("fragment").select("id, ordinal, text").eq("document_id", docA),
  );
  for (const value of reading.values) {
    const fragment = fragments.find((f) => f.ordinal === value.fragment);
    if (!fragment) throw new Error("no fragment");
    const passage = fragment.text.slice(
      0,
      fragment.text.indexOf(value.passage) + value.passage.length,
    );
    const rowId = ok(
      await checker.db.rpc("propose_note_item", {
        p_document_id: docA,
        p_quantity: value.label ?? "",
        p_value: value.value,
        p_unit: value.unit ?? "",
        p_inputs: [],
        p_fragment_id: fragment.id,
        p_passage: passage,
      }),
    );
    ok(await checker.db.rpc("decide_note_item", { p_revises_id: rowId, p_status: "validated" }));
    const { item_id } = ok(
      await owner.db.from("note_item").select("item_id").eq("id", rowId).single(),
    );
    itemA.set(value.fragment, item_id);
  }
}

const item = (row: number) => itemA.get(row) as string;

beforeAll(async () => {
  [owner, checker, office] = await Promise.all([newUser(), newUser(), newUser()]);
  ({ projectId, requirementId } = await projectWithAirVelocity(owner.db));
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: checker.email,
      p_role: "checker",
    }),
  );
  const wp = await must(
    owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "A",
      p_name: "Lot A",
      p_trade: "hvac",
    }),
  );
  entryId = await newEntry(owner.db, projectId, "NDC-CARRY", {
    work_package_id: wp,
    kind: "calculation_note",
  });
  const party = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple Z" }),
  );
  await must(owner.db.rpc("assign_register_entry", { p_entry_id: entryId, p_party_id: party }));
  await addExternal(owner.db, party, office.email, [wp]);
  done(await event(owner.db, entryId, "drafted", { index: "A" }));
  docA = await imported("A", CARRY_A);
  await inventoryOfA();
  // K1: opened by "Nombre de personnes" with no input, its value from G1's velocity (R19a).
  checkA.k1 = ok(
    await owner.db.rpc("create_note_check", {
      p_item_id: item(3),
      p_requirement_id: requirementId,
      p_rule: "threshold",
      p_object_label: "Gaine G1",
    }),
  );
  ok(
    await owner.db.rpc("bind_note_item_input", {
      p_item_id: item(6),
      p_check_id: checkA.k1,
      p_input_name: "value",
    }),
  );
  // K2: the maximum velocity, which changes at index B.
  checkA.k2 = ok(
    await owner.db.rpc("create_note_check", {
      p_item_id: item(2),
      p_requirement_id: requirementId,
      p_rule: "threshold",
      p_object_label: "Gaine principale",
      p_input_name: "value",
    }),
  );
  // K3: G2's flow (changes) and section.
  checkA.k3 = ok(
    await owner.db.rpc("create_note_check", {
      p_item_id: item(7),
      p_requirement_id: requirementId,
      p_rule: "duct_air_velocity_max",
      p_object_label: "Gaine G2",
      p_input_name: "flow",
    }),
  );
  ok(
    await owner.db.rpc("bind_note_item_input", {
      p_item_id: item(8),
      p_check_id: checkA.k3,
      p_input_name: "area",
    }),
  );
  // K4: G3's velocity, kept for the requirement change at the end.
  checkA.k4 = ok(
    await owner.db.rpc("create_note_check", {
      p_item_id: item(9),
      p_requirement_id: requirementId,
      p_rule: "threshold",
      p_object_label: "Gaine G3",
      p_input_name: "value",
    }),
  );
  for (const id of Object.values(checkA))
    expect((await runCheck(owner.db, serviceClient(), owner.userId, id)).ok).toBe(true);
  done(await event(checker.db, entryId, "verification_returned", { reason: "Revise G2" }));
  done(await event(owner.db, entryId, "drafted", { index: "B" }));
  docB = await imported("B", CARRY_B);
}, 180_000);

describe("a note's inventory carried over to its next index (R96)", () => {
  it("finds exactly the planted lines, and creates no line of B before a person confirms", async () => {
    expect(await items(checker.db, docB)).toEqual([]);
    const carry = await readNoteCarry(checker.db, docB);
    if (!carry) throw new Error("no carry-over");
    expect(carry.earlierIndex).toBe("A");
    const rows = (list: { itemId: string }[]) =>
      list.map((i) => [...itemA].find(([, id]) => id === i.itemId)?.[0]).sort();
    expect(rows(carry.lists.unchanged.map((u) => u.earlier))).toEqual([1, 3, 4, 6, 8, 9]);
    expect(rows(carry.lists.changed.map((c) => c.earlier))).toEqual([2, 7]);
    expect(rows(carry.lists.gone)).toEqual([5]);
    expect(await items(checker.db, docB)).toEqual([]);
  });

  it("refuses a line whose passage is not in B, a stale row, and a design office", async () => {
    const fragment = ok(
      await owner.db
        .from("fragment")
        .select("id")
        .eq("document_id", docB)
        .eq("ordinal", 2)
        .single(),
    );
    const row2 = await sourceOf(docB, item(2));
    const line = (rowId: string) => ({
      earlier_item_id: item(2),
      earlier_row_id: rowId,
      fragment_id: fragment.id,
    });
    // "Vitesse maximale en gaine | 4" is not written in B, which states 5.
    expect(
      code(
        await checker.db.rpc("carry_note_items", {
          p_document_id: docB,
          p_items: [line(row2.row_id)],
        }),
      ),
    ).toBe("AR071");
    expect(
      code(
        await checker.db.rpc("carry_note_items", {
          p_document_id: docB,
          p_items: [line(fragment.id)],
        }),
      ),
    ).toBe("AR003");
    expect(
      code(
        await office.db.rpc("carry_note_items", {
          p_document_id: docB,
          p_items: [line(row2.row_id)],
        }),
      ),
    ).toBe("42501");
    // The server refuses a line it does not find unchanged, whatever the screen sent.
    expect(await carryLines(checker.db, docB, [item(2)])).toEqual({
      ok: false,
      error: "notUnchanged",
    });
  });

  it("carries the confirmed lines, each citing a fragment of B and naming the line of A", async () => {
    expect(await carryLines(checker.db, docB, [1, 3, 4, 6, 8].map(item))).toEqual({ ok: true });
    const carried = (await items(checker.db, docB)).filter((i) => i.carried_from_index === "A");
    expect(carried).toHaveLength(5);
    const fragments = ok(
      await owner.db.from("fragment").select("id, text").eq("document_id", docB),
    );
    for (const line of carried) {
      expect(line.status).toBe("validated");
      expect(line.origin).toBe("carried_over");
      expect(fragments.find((f) => f.id === line.fragment_id)?.text.includes(line.passage)).toBe(
        true,
      );
    }
    const links = ok(
      await checker.db
        .from("note_item_carry")
        .select("earlier_item_id, earlier_document_id")
        .eq("document_id", docB),
    );
    expect(links.map((l) => l.earlier_document_id)).toEqual(Array(5).fill(docA));
    expect(links.map((l) => l.earlier_item_id).sort()).toEqual([1, 3, 4, 6, 8].map(item).sort());
    // Twice is refused.
    expect(await carryLines(checker.db, docB, [item(1)])).toMatchObject({ ok: false });
    // A design office reads its note's lines as a person's, without where they came from.
    const seen = await items(office.db, docB);
    expect(seen.filter((i) => i.origin === "carried_over")).toEqual([]);
    expect(seen.every((i) => i.carried_from_index === null)).toBe(true);
    expect(
      ok(await office.db.from("note_item_carry").select("id").eq("document_id", docB)),
    ).toEqual([]);
    // Feedback on a carried line: taken from our checker on the carry-over, refused to the office.
    const first = carried[0];
    if (!first) throw new Error("no carried line");
    const feedback = (db: Db) =>
      db.rpc("send_feedback", {
        p_subject_kind: "note_item",
        p_subject_id: first.row_id,
        p_category: "wrong",
      });
    expect((await feedback(checker.db)).error).toBeNull();
    expect(
      ok(
        await serviceClient()
          .from("feedback")
          .select("subject_key, subject_version")
          .eq("subject_id", first.row_id),
      ),
    ).toEqual([{ subject_key: "note_carry_over", subject_version: 1 }]);
    expect((await feedback(office.db)).error?.code).toBe("42501");
  });

  it("refuses a model or a person writing a carried line, and keeps a correction carried", async () => {
    const fragment = ok(
      await owner.db
        .from("fragment")
        .select("id, text")
        .eq("document_id", docB)
        .eq("ordinal", 5)
        .single(),
    );
    expect(
      code(
        await checker.db.rpc("propose_note_item", {
          p_document_id: docB,
          p_quantity: "Puissance de la batterie",
          p_value: "12",
          p_unit: "kw",
          p_inputs: [],
          p_fragment_id: fragment.id,
          p_passage: fragment.text,
          p_origin: "carried_over",
        }),
      ),
    ).toBe("22023");
    // A person rejects a carried line, then corrects it: the rows keep the origin.
    const line = (await items(checker.db, docB)).find((i) => i.quantity === "Nombre de personnes");
    if (!line) throw new Error("no carried line");
    const rejected = ok(
      await checker.db.rpc("decide_note_item", { p_revises_id: line.row_id, p_status: "rejected" }),
    );
    ok(
      await checker.db.rpc("decide_note_item", {
        p_revises_id: rejected,
        p_status: "validated",
        p_value: "48",
      }),
    );
    const after = (await items(checker.db, docB)).find((i) => i.item_id === line.item_id);
    expect(after).toMatchObject({ status: "validated", origin: "carried_over" });
    // No longer the carried row: the label goes, the person's decision holds.
    expect(after?.carried_from_index).toBeNull();
  });

  it("carries onto B's open proposal on the same passage, after a person sorts duplicates", async () => {
    const fragment = ok(
      await owner.db
        .from("fragment")
        .select("id")
        .eq("document_id", docB)
        .eq("ordinal", 9)
        .single(),
    );
    const source = await sourceOf(docB, item(9));
    const propose = async (quantity: string) =>
      ok(
        await checker.db.rpc("propose_note_item", {
          p_document_id: docB,
          p_quantity: quantity,
          p_value: source.value,
          p_unit: source.unit ?? "",
          p_inputs: [],
          p_fragment_id: fragment.id,
          p_passage: source.passage,
        }),
      );
    const first = await propose("Vitesse G3");
    const second = await propose("Vitesse G3 bis");
    const carryG3 = () =>
      checker.db.rpc("carry_note_items", {
        p_document_id: docB,
        p_items: [
          { earlier_item_id: item(9), earlier_row_id: source.row_id, fragment_id: fragment.id },
        ],
      });
    // Two open lines of B on that passage: a person sorts them first.
    expect(code(await carryG3())).toBe("AR217");
    ok(await checker.db.rpc("decide_note_item", { p_revises_id: first, p_status: "rejected" }));
    expect(code(await carryG3())).toBeUndefined();
    const { item_id: secondItem } = ok(
      await owner.db.from("note_item").select("item_id").eq("id", second).single(),
    );
    const lines = (await items(checker.db, docB)).filter((i) => i.passage === source.passage);
    // One line validated by the carry, the proposal's own item, with A's quantity; no line twice.
    expect(lines.filter((l) => l.status === "validated")).toEqual([
      expect.objectContaining({
        item_id: secondItem,
        quantity: source.quantity,
        origin: "manual",
        carried_from_index: "A",
      }),
    ]);
    // A line a person already validated on that passage is never overridden.
    const row6 = await sourceOf(docB, item(6));
    expect(row6.carried_item_id).not.toBeNull();
  });

  it("keeps B in internal checking until every line of A is carried or given a word", async () => {
    expect(code(await event(checker.db, entryId, "verified"))).toBe("AR070");
    const pending = (await sources(docB)).filter((s) => !s.carried_item_id && !s.word);
    expect(pending.map((s) => s.item_id).sort()).toEqual([2, 5, 7].map(item).sort());
    expect(
      code(
        await checker.db.rpc("record_note_carry_word", {
          p_document_id: docB,
          p_earlier_item_id: item(5),
          p_word: "found",
        }),
      ),
    ).toBe("AR216");
    ok(
      await checker.db.rpc("record_note_carry_word", {
        p_document_id: docB,
        p_earlier_item_id: item(5),
        p_word: "withdrawn",
      }),
    );
    expect(
      code(
        await checker.db.rpc("record_note_carry_word", {
          p_document_id: docB,
          p_earlier_item_id: item(1),
          p_word: "withdrawn",
        }),
      ),
    ).toBe("AR212");
    const after = (await sources(docB)).filter((s) => !s.carried_item_id && !s.word);
    expect(after.map((s) => s.item_id).sort()).toEqual([2, 7].map(item).sort());
  });

  it("computes again a check whose inputs are all carried, and leaves the others to revalidate", async () => {
    const reasons = Object.fromEntries(
      (await checksOf(docB)).map((c) => [c.earlier_check_id, c.reason]),
    );
    // K1's opener ("Nombre de personnes") was corrected after its carry-over.
    expect(reasons[checkA.k1]).toBe("input_changed");
    expect(reasons[checkA.k2]).toBe("input_not_carried");
    expect(reasons[checkA.k3]).toBe("input_not_carried");
    // K4's line was carried onto B's proposal: it can be set up again.
    expect(reasons[checkA.k4]).toBeNull();
    expect(
      code(
        await owner.db.rpc("set_up_carried_check", {
          p_document_id: docB,
          p_earlier_check_id: checkA.k2,
        }),
      ),
    ).toBe("AR215");
  });
});

// The engine computing a carried check again, and a requirement change blocking it, on a note
// pair of its own so that the lines above stay as they are.
describe("a check computed again on the next index (R96)", () => {
  let a: string;
  let b: string;
  let entry: string;
  const rowsOf = new Map<number, string>();
  let k: string;
  let kStale: string;

  beforeAll(async () => {
    entry = await newEntry(owner.db, projectId, "NDC-CARRY-2", { kind: "calculation_note" });
    done(await event(owner.db, entry, "drafted", { index: "A" }));
    const save = entryId;
    entryId = entry;
    a = await imported("A", CARRY_A);
    const fragments = ok(
      await owner.db.from("fragment").select("id, ordinal, text").eq("document_id", a),
    );
    const reading = await readCalculationNote(await carryNote("A", CARRY_A));
    for (const row of [6, 9]) {
      const value = reading.values.find((v) => v.fragment === row);
      const fragment = fragments.find((f) => f.ordinal === row);
      if (!value || !fragment) throw new Error("no row");
      const rowId = ok(
        await checker.db.rpc("propose_note_item", {
          p_document_id: a,
          p_quantity: value.label ?? "",
          p_value: value.value,
          p_unit: value.unit ?? "",
          p_inputs: [],
          p_fragment_id: fragment.id,
          p_passage: fragment.text.slice(
            0,
            fragment.text.indexOf(value.passage) + value.passage.length,
          ),
        }),
      );
      ok(await checker.db.rpc("decide_note_item", { p_revises_id: rowId, p_status: "validated" }));
      rowsOf.set(
        row,
        ok(await owner.db.from("note_item").select("item_id").eq("id", rowId).single()).item_id,
      );
    }
    k = ok(
      await owner.db.rpc("create_note_check", {
        p_item_id: rowsOf.get(6) as string,
        p_requirement_id: requirementId,
        p_rule: "threshold",
        p_object_label: "Gaine G1",
        p_input_name: "value",
      }),
    );
    kStale = ok(
      await owner.db.rpc("create_note_check", {
        p_item_id: rowsOf.get(9) as string,
        p_requirement_id: requirementId,
        p_rule: "threshold",
        p_object_label: "Gaine G3",
        p_input_name: "value",
      }),
    );
    for (const id of [k, kStale])
      expect((await runCheck(owner.db, serviceClient(), owner.userId, id)).ok).toBe(true);
    done(await event(checker.db, entry, "verification_returned", { reason: "Revise G2" }));
    done(await event(owner.db, entry, "drafted", { index: "B" }));
    b = await imported("B", CARRY_B);
    entryId = save;
    expect(
      await carryLines(
        checker.db,
        b,
        [6, 9].map((r) => rowsOf.get(r) as string),
      ),
    ).toEqual({
      ok: true,
    });
  }, 120_000);

  it("sets the check up on B and the engine computes a new result, never a copy", async () => {
    const before = ok(await owner.db.from("displayed_check_result").select("id").eq("check_id", k));
    expect((await checksOf(b)).find((c) => c.earlier_check_id === k)?.reason).toBeNull();
    // Only a contributor sets a check up: an approver alone does not.
    const approver = await newUser();
    await must(
      owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: approver.email,
        p_role: "approver",
      }),
    );
    expect(
      code(
        await approver.db.rpc("set_up_carried_check", { p_document_id: b, p_earlier_check_id: k }),
      ),
    ).toBe("42501");
    const created = ok(
      await owner.db.rpc("set_up_carried_check", { p_document_id: b, p_earlier_check_id: k }),
    );
    expect(created).not.toBe(k);
    expect((await runCheck(owner.db, serviceClient(), owner.userId, created)).ok).toBe(true);
    const results = ok(
      await owner.db
        .from("displayed_check_result")
        .select("id, rule_version")
        .eq("check_id", created),
    );
    expect(results).toHaveLength(1);
    expect(results[0]?.rule_version).not.toBeNull();
    expect(before.map((r) => r.id)).not.toContain(results[0]?.id);
    const line = (await items(checker.db, b)).find((i) => i.item_id && i.check_id === created);
    expect(line).toMatchObject({ state: "checked", carried_from_index: "A" });
    expect((await checksOf(b)).find((c) => c.earlier_check_id === k)).toMatchObject({
      reason: "set_up",
      check_id: created,
    });
    expect(
      code(await owner.db.rpc("set_up_carried_check", { p_document_id: b, p_earlier_check_id: k })),
    ).toBe("AR215");
  });

  it("says in the checks export which index a check's inputs were carried from", async () => {
    for (const locale of ["en", "fr"] as const) {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load((await buildResponseSheet(owner.db, projectId, locale)) as never);
      const sheet = workbook.getWorksheet(translate(locale, "export.checksSheet"));
      if (!sheet) throw new Error("no sheet of checks");
      const inputs: string[] = [];
      sheet.eachRow((row) => inputs.push(String((row.values as unknown[])[7] ?? "")));
      const label = translate(locale, "export.carriedInputs", { index: "A" });
      expect(label).not.toBe("");
      expect(inputs.filter((cell) => cell.startsWith(label))).toHaveLength(1);
      for (const cell of inputs) expect(findBannedWords(cell), cell).toEqual([]);
    }
  });

  it("puts the carried lines in the sampled audit's population", async () => {
    const population = ok(
      await serviceClient().rpc("audit_population", {
        p_project_id: projectId,
        p_period_start: new Date(Date.now() - 3_600_000).toISOString(),
        p_period_end: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    );
    const carried = ok(
      await owner.db.from("note_item_carry").select("row_id").eq("document_id", b),
    ).map((c) => c.row_id);
    expect(carried).toHaveLength(2);
    for (const rowId of carried)
      expect(population.find((p) => p.result_id === rowId)).toMatchObject({
        result_kind: "note_item",
        subject_key: "note_carry_over",
      });
  });

  it("blocks the set-up once a later version of the rule runs", () => {
    // In a transaction rolled back, so that no other test sees the rule revised.
    const out = ownerSql(`begin;
      insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule)
        select 'rule', 'threshold', max(version) + 1, false, true, 'threshold'
        from public.validation_subject where kind = 'rule' and rule = 'threshold';
      select public.note_carry_check_reason('${b}', '${kStale}');
      rollback;`).split("\n");
    expect(out).toContain("stale");
    expect(ownerSql(`select public.note_carry_check_reason('${b}', '${kStale}')`)).toBe("");
  });

  it("refuses a result on a note a later index superseded", async () => {
    expect((await runCheck(owner.db, serviceClient(), owner.userId, kStale)).ok).toBe(false);
  });

  it("blocks the set-up once the requirement's version in force changed", async () => {
    const current = ok(
      await owner.db
        .from("current_requirement")
        .select("*")
        .eq("requirement_id", requirementId)
        .single(),
    );
    ok(
      await owner.db.rpc("decide_requirement", {
        p_revises_id: current.id as string,
        p_status: "validated",
        p_text: current.text as string,
        p_passage: current.passage as string,
        p_quantity_kind: "velocity",
        p_comparator: "le",
        p_threshold: "3.5",
        p_unit: "m/s",
      }),
    );
    expect((await checksOf(b)).find((c) => c.earlier_check_id === kStale)?.reason).toBe("stale");
    expect(
      code(
        await owner.db.rpc("set_up_carried_check", {
          p_document_id: b,
          p_earlier_check_id: kStale,
        }),
      ),
    ).toBe("AR215");
  });

  it("carries nothing to an index of two files, and leaves nothing pending on either", async () => {
    const second = await importExecutionFile(
      owner.db,
      projectId,
      {
        name: "note-B-annex.xlsx",
        type: "",
        bytes: await carryNote("B annex", [["Débit gaine G4", 900, "m3/h"]]),
      },
      { entryId: entry, index: "B" },
    );
    if (!second.ok) throw new Error(`import refused: ${second.error}`);
    for (const file of [b, second.documentId]) {
      expect(ownerSql(`select public.note_previous_document('${file}')`)).toBe("");
      expect(ownerSql(`select public.note_carry_pending('${file}')`)).toBe("0");
    }
    expect(
      code(
        await checker.db.rpc("record_note_carry_word", {
          p_document_id: second.documentId,
          p_earlier_item_id: rowsOf.get(6) as string,
          p_word: "withdrawn",
        }),
      ),
    ).toBe("AR210");
  });
});
