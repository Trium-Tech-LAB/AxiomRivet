import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { proposeNoteInventory } from "@/lib/calc-note/propose.server";
import { importExecutionFile } from "@/lib/execution/import.server";
import { SimulatedModel } from "@/lib/llm";
import { COVERAGE, FIGURES, itemsIn } from "@/lib/steering/build";
import { readSteering } from "@/lib/steering/steering.server";
import { NOTE_PDF, NOTE_XLSX } from "../fixtures/calc-notes";
import { type AccessProject, accessProject, ok } from "./access-setup";
import { type Db, ownerSql } from "./helpers";
import { event, must, newEntry } from "./register-setup";

// R41 (step 50 of docs/PLAN-v3.md, extended by docs/ROADMAP.md): the steering view read through
// the caller's own session. Every figure is the length of its list (per package and in total);
// a limited account reads only its packages; a design office reads no steering; alerts appear and
// disappear with their cause; the five coverage counts per party and package equal their lists.

const code = (r: { error: { code?: string } | null }) => r.error?.code;
const file = (name: string) => ({
  name,
  type: "",
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  ),
});

let p: AccessProject;
let lateA: string;
let lateB: string;

const steering = async (db: Db) => {
  const s = await readSteering(db, p.projectId);
  if (!s) throw new Error("no steering");
  return s;
};
const alertOf = (s: Awaited<ReturnType<typeof steering>>, kind: string, id: string) =>
  s.alerts.some((a) => a.alert === kind && a.id === id);

beforeAll(async () => {
  p = await accessProject();
  lateA = await newEntry(p.owner.db, p.projectId, "ST-LATE-A", {
    planned_on: "2026-01-05",
    work_package_id: p.wp.A,
  });
  lateB = await newEntry(p.owner.db, p.projectId, "ST-LATE-B", {
    planned_on: "2026-01-05",
    work_package_id: p.wp.B,
  });
  // Calculation notes: one of design office X on A, one of design office Y on B, both
  // inventoried by the simulated model.
  const noteX = await newEntry(p.owner.db, p.projectId, "ST-NDC-X", {
    work_package_id: p.wp.A,
    kind: "calculation_note",
  });
  const noteY = await newEntry(p.owner.db, p.projectId, "ST-NDC-Y", {
    work_package_id: p.wp.B,
    kind: "calculation_note",
  });
  for (const [entry, party] of [
    [noteX, p.parties.X],
    [noteY, p.parties.Y],
  ] as const) {
    await must(p.owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: party }));
    await ok(event(p.owner.db, entry, "drafted", { index: "A" }));
  }
  for (const [entryId, name] of [
    [noteX, NOTE_PDF.file],
    [noteY, NOTE_XLSX.file],
  ] as const) {
    const r = await importExecutionFile(p.owner.db, p.projectId, file(name), {
      entryId,
      index: "A",
    });
    if (!r.ok) throw new Error(`import refused: ${r.error}`);
    await proposeNoteInventory(p.checker.db, new SimulatedModel(), r.documentId);
  }
}, 180_000);

describe("R41 steering view", () => {
  it("counts each figure as its list, and a limited account reads only its packages", async () => {
    const full = await steering(p.owner.db);
    expect(full.packages.map((w) => w.code)).toEqual(["A", "B", "C"]);
    const late = full.lists.documents_late.map((i) => i.id);
    expect(late).toEqual(expect.arrayContaining([lateA, lateB]));
    expect(itemsIn(full.lists.documents_late, p.wp.A).map((i) => i.id)).toContain(lateA);
    expect(itemsIn(full.lists.documents_late, p.wp.A).map((i) => i.id)).not.toContain(lateB);
    // The total is the list itself: every line once, each in a column.
    for (const f of FIGURES) {
      const list = full.lists[f];
      expect(new Set(list.map((i) => `${i.kind}:${i.id}`)).size).toBe(list.length);
      const columns = [null, ...full.packages.map((w) => w.id)];
      for (const item of list)
        expect(columns.some((c) => itemsIn(list, c).includes(item))).toBe(true);
    }

    const limited = await steering(p.limited.db);
    expect(limited.packages.map((w) => w.code)).toEqual(["A"]);
    expect(limited.lists.documents_late.map((i) => i.id)).toContain(lateA);
    expect(limited.lists.documents_late.map((i) => i.id)).not.toContain(lateB);
    const ownOrCommon = (ids: string[]) => ids.length === 0 || ids.includes(p.wp.A);
    for (const f of FIGURES)
      for (const item of limited.lists[f]) expect(ownOrCommon(item.workPackageIds)).toBe(true);
    for (const a of limited.alerts) expect(ownOrCommon(a.workPackageIds)).toBe(true);
    for (const row of limited.coverage) expect(row.workPackageId).not.toBe(p.wp.B);
    // R14's question counts: a full account gets them, a limited one (which reads no question)
    // gets none rather than zeros.
    expect(full.questions).not.toBeNull();
    expect(limited.questions).toBeNull();

    // A design office reads no steering, and nothing leaks through an error.
    expect(await readSteering(p.do1.db, p.projectId)).toBeNull();
  });

  it("gives the five coverage counts per party and package as their lists", async () => {
    const s = await steering(p.owner.db);
    const row = (party: string, wp: string) =>
      s.coverage.find((r) => r.party === party && r.workPackageId === wp);
    const x = row("BE Exemple A", p.wp.A);
    const y = row("BE Exemple B", p.wp.B);
    expect(x?.lists.notes_received).toHaveLength(1);
    expect(y?.lists.notes_received).toHaveLength(1);
    for (const r of [x, y]) {
      if (!r) throw new Error("row missing");
      // Proposed items are inventoried and pending; none is checked or reviewed yet.
      expect(r.lists.items_inventoried.length).toBeGreaterThan(0);
      expect(r.lists.items_pending.map((l) => l.id)).toEqual(
        r.lists.items_inventoried.map((l) => l.id),
      );
      expect(r.lists.items_engine_checked).toEqual([]);
      expect(r.lists.items_human_reviewed).toEqual([]);
      expect(Object.keys(r.lists)).toEqual([...COVERAGE]);
    }
    // The items listed are the note's own, as the notes screen reads them.
    const listed = await must(p.owner.db.rpc("note_list", { p_project_id: p.projectId }));
    for (const note of listed) {
      const r = s.coverage.find((c) =>
        c.lists.notes_received.some((l) => l.id === note.document_id),
      );
      expect(r?.lists.items_pending.filter((l) => l.documentId === note.document_id)).toHaveLength(
        note.pending,
      );
    }
  });

  it("raises each alert while its cause holds, and drops it when the cause goes", async () => {
    // Late document: planned in the past, not validated.
    expect(alertOf(await steering(p.owner.db), "late_document", lateA)).toBe(true);
    await must(
      p.owner.db
        .from("register_status_record")
        .insert({ project_id: p.projectId, entry_id: lateA, status: "validated", reason: "Done" })
        .select("id"),
    );
    expect(alertOf(await steering(p.owner.db), "late_document", lateA)).toBe(false);

    // Overdue remark: a due date passed while it waits on us; answered, it waits on the client.
    const remark = p.comment.id;
    await ok(p.owner.db.rpc("set_remark_due", { p_comment_id: remark, p_due_on: "2026-01-15" }));
    expect(alertOf(await steering(p.owner.db), "overdue_remark", remark)).toBe(true);
    await ok(
      p.owner.db.rpc("record_remark_status", {
        p_comment_id: remark,
        p_status: "answered",
        p_source: "note",
        p_note: "Reply sent",
      }),
    );
    expect(alertOf(await steering(p.owner.db), "overdue_remark", remark)).toBe(false);

    // Out-of-scope flag older than the window with no change order, until one is linked.
    const fragment = await must(
      p.owner.db.from("fragment").select("id, text").eq("document_id", p.docs.cctpA).single(),
    );
    const flag = await must(
      p.owner.db.rpc("record_assessment", {
        p_comment_id: remark,
        p_technical_merit: "justified",
        p_contract_status: "potentially_out_of_scope",
        p_proposed_reply: "Demande a examiner.",
        p_origin: "human",
        p_status: "validated",
        p_revises_id: p.assessmentId,
        p_citations: [{ fragment_id: fragment.id, passage: fragment.text }],
      }),
    );
    let s = await steering(p.owner.db);
    expect(s.lists.out_of_scope_without_change_order.map((i) => i.id)).toContain(remark);
    expect(alertOf(s, "out_of_scope_without_change_order", remark)).toBe(false);
    // Fabricated age: the flag was validated 30 days ago (triggers off, as the timing tests do).
    ownerSql(`set session_replication_role = replica;
      update public.assessment set created_at = now() - interval '30 days' where id = '${flag}';`);
    expect(alertOf(await steering(p.owner.db), "out_of_scope_without_change_order", remark)).toBe(
      true,
    );
    // Correcting the reply keeps the flag: its clock does not restart.
    await must(
      p.owner.db.rpc("record_assessment", {
        p_comment_id: remark,
        p_technical_merit: "justified",
        p_contract_status: "potentially_out_of_scope",
        p_proposed_reply: "Demande a examiner, hors marche.",
        p_origin: "human",
        p_status: "validated",
        p_revises_id: flag,
        p_citations: [{ fragment_id: fragment.id, passage: fragment.text }],
      }),
    );
    expect(alertOf(await steering(p.owner.db), "out_of_scope_without_change_order", remark)).toBe(
      true,
    );
    const order = await must(
      p.owner.db.rpc("import_change_order", {
        p_project_id: p.projectId,
        p_file_name: "FM-ST.pdf",
        p_sha256: randomUUID().replaceAll("-", "").padEnd(64, "0"),
        p_storage_path: `${p.projectId}/${randomUUID()}`,
        p_fragments: [{ ordinal: 0, article: "1", page: 1, text: "Caisson ajoute au lot A." }],
        p_number: "FM-ST",
      }),
    );
    await ok(
      p.owner.db.rpc("link_change_order_remark", {
        p_comment_id: remark,
        p_document_id: order,
        p_linked: true,
      }),
    );
    s = await steering(p.owner.db);
    expect(alertOf(s, "out_of_scope_without_change_order", remark)).toBe(false);
    expect(s.lists.out_of_scope_without_change_order.map((i) => i.id)).not.toContain(remark);
    // A change order with no status yet is counted as such.
    expect(s.lists.change_orders_unrecorded.map((i) => i.id)).toContain(order);
  });

  it("lets a manager with full access set the windows, and refuses anyone else", async () => {
    expect(
      code(
        await p.checker.db.rpc("set_steering_setting", {
          p_project_id: p.projectId,
          p_due_soon_days: 3,
          p_out_of_scope_days: 3,
        }),
      ),
    ).toBe("42501");
    expect(
      code(
        await p.limited.db.rpc("set_steering_setting", {
          p_project_id: p.projectId,
          p_due_soon_days: 3,
          p_out_of_scope_days: 3,
        }),
      ),
    ).toBe("42501");
    expect(
      code(
        await p.owner.db.rpc("set_steering_setting", {
          p_project_id: p.projectId,
          p_due_soon_days: 0,
          p_out_of_scope_days: 3,
        }),
      ),
    ).toBe("23514");
    await ok(
      p.owner.db.rpc("set_steering_setting", {
        p_project_id: p.projectId,
        p_due_soon_days: 21,
        p_out_of_scope_days: 3,
      }),
    );
    const s = await steering(p.limited.db);
    expect([s.dueSoonDays, s.outOfScopeDays]).toEqual([21, 3]);
    // Insert-only: the row cannot be changed or removed.
    const rows = await must(
      p.owner.db.from("steering_setting").select("id").eq("project_id", p.projectId),
    );
    expect(rows).toHaveLength(1);
    expect(
      (
        await p.owner.db
          .from("steering_setting")
          .update({ due_soon_days: 5 })
          .eq("id", rows[0]?.id ?? "")
          .select("id")
      ).data ?? [],
    ).toEqual([]);
    expect(await readSteering(p.do1.db, p.projectId)).toBeNull();
  });
});
