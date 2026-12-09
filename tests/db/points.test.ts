import { beforeAll, describe, expect, it } from "vitest";
import { importExecutionFile } from "@/lib/execution/import.server";
import { pointsOverview, recordPointsReading } from "@/lib/points/points.server";
import type { Db } from "./helpers";
import { type PointsProject, pointsProject, pointsWorkbook, readPoints } from "./points-setup";
import { event, must, newEntry } from "./register-setup";

// R100, part 2, on a fabricated project: a control points list imported as an execution
// document, its tag column chosen by a person, set against the equipment list in both
// directions. Each planted missing, extra and shared item is listed with its source and no
// other; counts equal lists; nothing is a check result; a limited account reads its packages
// only and a design office nothing (R11); the reading is checked by the database and corrected
// by a new reading, never by an edit.

let t: PointsProject;
let reading: string;

beforeAll(async () => {
  t = await pointsProject();
  reading = await readPoints(t);
}, 300_000);

const overview = async (db: Db) => {
  const o = await pointsOverview(db, t.projectId);
  if (!o.reconciliation) throw new Error("no reconciliation");
  return o.reconciliation;
};

describe("R100 control points list against the equipment list", () => {
  it("imports one fragment per row and reads the tag column as recorded", async () => {
    const fragments = await must(
      t.owner.db.from("fragment").select("sheet, row_number, text").eq("document_id", t.pointsDoc),
    );
    expect(fragments.map((f) => [f.sheet, f.row_number])).toEqual([
      ["Points", 1],
      ["Points", 2],
      ["Points", 3],
      ["Points", 4],
      ["Points", 5],
      ["Points", 6],
      ["Points", 7],
      ["Notes", 1],
    ]);
    const rows = await must(
      t.owner.db
        .from("points_row")
        .select("row_number, cell, tag_text, skip_reason")
        .eq("reading_id", reading)
        .order("row_number"),
    );
    expect(rows).toEqual([
      { row_number: 2, cell: "A2", tag_text: "CTA-01", skip_reason: null },
      { row_number: 3, cell: "A3", tag_text: "VEX-02", skip_reason: null },
      { row_number: 4, cell: "A4", tag_text: "DSF-04", skip_reason: null },
      { row_number: 5, cell: "A5", tag_text: "VEX-09", skip_reason: null },
      { row_number: 6, cell: "A6", tag_text: null, skip_reason: "empty" },
      { row_number: 7, cell: "A7", tag_text: "Point général", skip_reason: null },
    ]);
  });

  it("lists each planted gap with its source and no other; counts are the lists", async () => {
    const r = await overview(t.owner.db);
    expect(r.listsRead).toBe(true);
    expect(r.line_not_in_points.map((l) => [l.tag, l.fireSafety])).toEqual([
      ["DSF-05", true],
      ["VEX-03", false],
    ]);
    expect(r.points_not_on_list.map((p) => [p.tag, p.row.cell, p.list.document])).toEqual([
      ["VEX-09", "A5", "LDP-CVC-001 A"],
    ]);
    expect(r.shared_tag.map((s) => [s.line.tag, s.rows.map((w) => w.row.cell)])).toEqual([
      ["CTA-01", ["A2"]],
    ]);
    expect(r.row_not_read.map((n) => [n.row.cell, n.reason])).toEqual([
      ["A6", "empty"],
      ["A7", "no_tag"],
    ]);
    expect(r.not_sought.map((l) => l.tag)).toEqual(["PAC-01"]);
    expect(r.counts).toEqual({
      inScope: 6,
      outOfScope: 1,
      found: 2,
      rows: 6,
      rowsWithTag: 4,
      tags: 4,
      tagsOnList: 3,
    });
    // Lines in scope = found + not in points + not looked for + shared.
    expect(
      r.counts.found + r.line_not_in_points.length + r.not_sought.length + r.shared_tag.length,
    ).toBe(r.counts.inScope);
    // Nothing of it is a check result.
    const results = await must(
      t.owner.db.from("displayed_check_result").select("id").eq("project_id", t.projectId),
    );
    expect(results).toEqual([]);
  });

  it("refuses a reading whose rows are not the sheet's, and keeps every reading", async () => {
    const rpc = (rows: unknown) =>
      t.owner.db.rpc("record_points_reading", {
        p_document_id: t.pointsDoc,
        p_sheet: "Points",
        p_header_row: 1,
        p_tag_column: "A",
        p_scope: [t.wp.CVC],
        p_rows: rows as never,
      });
    // A row left out, and a tag not in its row.
    const all = [2, 3, 4, 5, 6, 7].map((n) => ({
      row_number: n,
      cell: `A${n}`,
      tag_text: n === 6 ? null : "TOR",
      skip_reason: n === 6 ? "empty" : null,
    }));
    expect((await rpc(all.slice(1))).error?.code).toBe("AR221");
    expect(
      (await rpc(all.map((r) => ({ ...r, tag_text: r.tag_text && "VEX-77" })))).error?.code,
    ).toBe("AR222");
    // A new reading (column C, no tag in it) replaces it on the screen; the first stays readable.
    const second = await recordPointsReading(t.owner.db, {
      documentId: t.pointsDoc,
      sheet: "Points",
      headerRow: 1,
      tagColumn: "C",
      scope: [t.wp.CVC, t.smk],
    });
    expect(second.ok).toBe(true);
    const r = await overview(t.owner.db);
    expect(r.counts.rowsWithTag).toBe(0);
    const readings = await must(
      t.owner.db.from("points_reading").select("tag_column").eq("document_id", t.pointsDoc),
    );
    expect(readings.map((x) => x.tag_column).sort()).toEqual(["A", "C"]);
    // Its rows are no longer reported.
    const oldRow = await must(
      t.owner.db
        .from("points_row")
        .select("id")
        .eq("reading_id", reading)
        .eq("row_number", 5)
        .single(),
    );
    const refused = await t.owner.db.rpc("send_points_feedback", {
      p_anchor_id: oldRow.id,
      p_locator: { list: "points_not_on_list", tag: "VEX-09" },
      p_category: "wrong",
    });
    expect(refused.error?.code).toBe("42501");
    reading = await readPoints(t);
  });

  it("is read by our accounts within their packages, never by a design office (R11)", async () => {
    // The limited account reads CVC only: CTA-01 of DES and the SMK lines are not lines it reads.
    const limited = await overview(t.limited.db);
    expect(limited.shared_tag).toEqual([]);
    expect(limited.points_not_on_list.map((p) => p.tag)).toEqual(["DSF-04", "VEX-09"]);
    expect(limited.line_not_in_points.map((l) => l.tag)).toEqual(["VEX-03"]);
    expect(limited.counts.inScope).toBe(4);
    // It may not name a package it does not read.
    const named = await recordPointsReading(t.limited.db, {
      documentId: t.pointsDoc,
      sheet: "Points",
      headerRow: 1,
      tagColumn: "A",
      scope: [t.wp.CVC, t.smk],
    });
    expect(named).toEqual({ ok: false, error: "forbidden" });
    const office = await pointsOverview(t.office.db, t.projectId);
    expect(office.external).toBe(true);
    expect(office.reconciliation).toBeNull();
    expect(
      (await t.office.db.from("points_row").select("id").eq("reading_id", reading)).data,
    ).toEqual([]);
  });

  it("takes feedback on a listed item the caller reads, and refuses one it does not", async () => {
    const r = await overview(t.owner.db);
    const extra = r.points_not_on_list[0];
    const missing = r.line_not_in_points.find((l) => l.tag === "DSF-05");
    const empty = r.row_not_read[0];
    if (!extra || !missing || !empty) throw new Error("no items");
    const send = (db: Db, anchor: string, list: string, tag: string | null) =>
      db.rpc("send_points_feedback", {
        p_anchor_id: anchor,
        p_locator: { list, tag, zone_id: null },
        p_category: "wrong",
      });
    await must(send(t.owner.db, extra.row.id, "points_not_on_list", "VEX-09"));
    await must(send(t.owner.db, missing.id, "line_not_in_points", "DSF-05"));
    await must(send(t.owner.db, empty.row.id, "row_not_read", null));
    await must(send(t.owner.db, t.projectId, "line_not_in_points", null));
    // A tag on a line the owner reads; another tag than the line's; a design office.
    const vex02 = (
      await must(
        t.owner.db.from("points_row").select("id").eq("reading_id", reading).eq("row_number", 3),
      )
    )[0];
    if (!vex02) throw new Error("no row 3");
    expect((await send(t.owner.db, vex02.id, "points_not_on_list", "VEX-02")).error?.code).toBe(
      "42501",
    );
    expect((await send(t.owner.db, missing.id, "line_not_in_points", "VEX-03")).error?.code).toBe(
      "42501",
    );
    expect(
      (await send(t.office.db, extra.row.id, "points_not_on_list", "VEX-09")).error?.code,
    ).toBe("42501");
    // DSF-04 is on no line the limited account reads: it may report it, the owner may not.
    const dsf = (
      await must(
        t.owner.db.from("points_row").select("id").eq("reading_id", reading).eq("row_number", 4),
      )
    )[0];
    if (!dsf) throw new Error("no row 4");
    await must(send(t.limited.db, dsf.id, "points_not_on_list", "DSF-04"));
    expect((await send(t.owner.db, dsf.id, "points_not_on_list", "DSF-04")).error?.code).toBe(
      "42501",
    );
    const rows = await must(
      t.owner.db
        .from("feedback")
        .select("subject_key, detail")
        .eq("project_id", t.projectId)
        .eq("subject_kind", "points_reconciliation_item"),
    );
    expect(rows.map((x) => (x.detail as { list: string }).list).sort()).toEqual([
      "line_not_in_points",
      "line_not_in_points",
      "points_not_on_list",
      "points_not_on_list",
      "row_not_read",
    ]);
    expect(new Set(rows.map((x) => x.subject_key))).toEqual(
      new Set(["trade_points_reconciliation"]),
    );
  });
  it("reads a list common to every package, and refuses a reading naming no package", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "LDP-ALL-001", { kind: "points_list" });
    await must(event(t.owner.db, entryId, "drafted", { index: "A" }));
    const imported = await importExecutionFile(
      t.owner.db,
      t.projectId,
      { name: "liste-commune.xlsx", type: "", bytes: await pointsWorkbook("Liste commune") },
      { entryId, index: "A" },
    );
    if (!imported.ok) throw new Error(imported.error);
    const input = {
      documentId: imported.documentId,
      sheet: "Points",
      headerRow: 1,
      tagColumn: "A",
    };
    expect(await recordPointsReading(t.owner.db, { ...input, scope: [] })).toEqual({
      ok: false,
      error: "noScope",
    });
    expect((await recordPointsReading(t.owner.db, { ...input, scope: [t.wp.CVC] })).ok).toBe(true);
    // A feedback on a line names its tag.
    const vex = await must(
      t.owner.db.from("equipment").select("id").eq("project_id", t.projectId).eq("tag", "VEX-03"),
    );
    const noTag = await t.owner.db.rpc("send_points_feedback", {
      p_anchor_id: vex[0]?.id as string,
      p_locator: { list: "shared_tag", tag: null },
      p_category: "wrong",
    });
    expect(noTag.error?.code).toBe("42501");
  });
});
