import { beforeAll, describe, expect, it } from "vitest";
import { equipmentOverview } from "@/lib/equipment/equipment.server";
import { linesForTag, tagKey } from "@/lib/equipment/lines";
import { importExecutionFile } from "@/lib/execution/import.server";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { SCHEMATIC_FIXTURE } from "../fixtures/tags";
import { piece } from "./access-setup";
import { fixtureBytes, settleInventory } from "./deposit-setup";
import { type EquipmentProject, equipmentProject } from "./equipment-setup";
import { type Db, ownerSql, storedAt } from "./helpers";
import { event, must, TODAY } from "./register-setup";

// R22b: lines written by a person only (by hand or confirming a proposal whose source names the
// tag); a new datasheet index, a new index of the note and of the schematic, and a remark on the
// note each flag the right lines "to update" with their reason and change no line; a tag placed by
// hand within bounds, on a drawing of the line's package; what each account reads (R11).

const PERMISSION_DENIED = "42501";
const RULE = "AR095";
const CHECK = "23514";
const code = (r: { error: { code?: string } | null }) => r.error?.code;

let t: EquipmentProject;
const TABLES = [
  "equipment",
  "equipment_line",
  "equipment_placement",
  "equipment_flag",
  "equipment_flag_clearance",
] as const;

const ids = async (db: Db, table: (typeof TABLES)[number]) => {
  const { data, error } = await db.from(table).select("id");
  if (error) throw new Error(`${table}: ${error.message}`);
  return data.map((r) => r.id).sort();
};

/** Every line version, as stored: compared before and after each act. */
const lines = () =>
  ownerSql(`select json_agg(l order by l.seq) from public.equipment_line l
    where l.project_id = '${t.projectId}'`);

/** The open flags, as [line, cause, via, source entry, index or remark text]. */
async function flags(db: Db = t.owner.db) {
  const rows = await must(
    db
      .from("equipment_flag")
      .select(
        "id, equipment_id, cause, via, source_entry_id, source_index_label, comment_id, author_id, equipment_flag_clearance(id)",
      )
      .eq("project_id", t.projectId)
      .order("seq"),
  );
  return rows;
}
const named = (id: string) => Object.entries(t.equipment).find(([, v]) => v === id)?.[0] ?? id;

/**
 * Takes an index of an entry of ours through verification, approval and deposit. A calculation
 * note is verified only once its file is read and its inventory settled (maintainer, 2026-12-07).
 */
async function deposit(entryId: string) {
  if (entryId === t.entries.note) {
    const read = await importExecutionFile(
      t.owner.db,
      t.projectId,
      { name: NOTE_PDF.file, type: "application/pdf", bytes: fixtureBytes(NOTE_PDF.file) },
      { entryId, index: "A" },
    );
    if (!read.ok) throw new Error(`note not read: ${read.error}`);
    await settleInventory(t.checker.db, read.documentId);
  }
  for (const [db, kind, extra] of [
    [t.checker.db, "verified", {}],
    [t.approver.db, "approved", {}],
    [t.owner.db, "deposited", { on: TODAY }],
  ] as const) {
    const { error } = await event(db, entryId, kind, extra);
    if (error) throw new Error(`${kind}: ${error.message}`);
  }
}

beforeAll(async () => {
  t = await equipmentProject();
}, 300_000);

describe("lines", () => {
  it("are written by a person only, from a source that names the tag", async () => {
    for (const table of TABLES) {
      // biome-ignore lint/suspicious/noExplicitAny: the new tables, by name.
      const direct = await (t.owner.db as any).from(table).insert({ project_id: t.projectId });
      expect(code(direct)).toBe(PERMISSION_DENIED);
    }
    const write = (db: Db, extra: Record<string, unknown> = {}) =>
      db.rpc("record_equipment_line", {
        p_work_package_id: t.wp.CVC,
        p_tag: "VEX-05",
        p_designation: "Ventilateur du parking",
        ...extra,
      });
    expect(code(await write(t.office.db))).toBe(PERMISSION_DENIED);
    expect(code(await write(t.outsider.db))).toBe(PERMISSION_DENIED);
    expect(code(await write(t.limited.db, { p_work_package_id: t.wp.DES }))).toBe(
      PERMISSION_DENIED,
    );
    // A datasheet of another package, or an entry that is not a datasheet.
    expect(code(await write(t.owner.db, { p_datasheet_entry_id: t.entries.dsDes }))).toBe(RULE);
    expect(code(await write(t.owner.db, { p_datasheet_entry_id: t.entries.note }))).toBe(RULE);

    // The proposals: the bill's row and the schematic's tags not on the list; reading them writes
    // nothing.
    const before = lines();
    const overview = await equipmentOverview(t.owner.db, t.projectId);
    expect(overview.proposals.map((p) => [p.tag, p.origin])).toEqual([
      ["DSF-01", "drawing"],
      ["VEX-05", "dpgf"],
    ]);
    expect(lines()).toBe(before);
    const [dsf, vex] = overview.proposals as [
      (typeof overview.proposals)[number],
      (typeof overview.proposals)[number],
    ];
    // A source that does not name the tag, or of another kind, is refused.
    expect(code(await write(t.owner.db, { p_origin: "dpgf", p_source_id: dsf.sourceId }))).toBe(
      RULE,
    );
    expect(code(await write(t.owner.db, { p_origin: "drawing", p_source_id: vex.sourceId }))).toBe(
      RULE,
    );
    expect(code(await write(t.owner.db, { p_origin: "dpgf" }))).toBe("22023");
    // The drawing's tag in another package than the drawing's.
    expect(
      code(
        await t.owner.db.rpc("record_equipment_line", {
          p_work_package_id: t.wp.DES,
          p_tag: "DSF-01",
          p_designation: "Ventilateur de désenfumage",
          p_origin: "drawing",
          p_source_id: dsf.sourceId,
        }),
      ),
    ).toBe(RULE);
    // The limited account confirms the bill's row in its own package; author and date recorded.
    await must(write(t.limited.db, { p_origin: "dpgf", p_source_id: vex.sourceId }));
    const row = await must(
      t.owner.db
        .from("equipment_line")
        .select("author_id, origin, source_id, created_at, equipment!inner(tag)")
        .eq("equipment.tag", "VEX-05")
        .single(),
    );
    expect([row.author_id, row.origin, row.source_id]).toEqual([
      t.limited.userId,
      "dpgf",
      vex.sourceId,
    ]);
    // "VEX 05" is the same piece of equipment: a second version, never a second line.
    await must(write(t.owner.db, { p_tag: "VEX 05", p_designation: "Ventilateur parking N-1" }));
    const after = await equipmentOverview(t.owner.db, t.projectId);
    const vex05 = after.lines.filter((l) => l.tag === "VEX-05");
    expect(vex05.map((l) => [l.designation, l.versions.length])).toEqual([
      ["Ventilateur parking N-1", 2],
    ]);
    expect(after.proposals.map((p) => p.tag)).toEqual(["DSF-01"]);
    // Insert-only.
    expect(() =>
      ownerSql(
        `update public.equipment_line set designation = 'x' where project_id = '${t.projectId}'`,
      ),
    ).toThrow();
    expect(() =>
      ownerSql(`delete from public.equipment where project_id = '${t.projectId}'`),
    ).toThrow();
  });

  it("are read by our accounts within their packages, never by the design office", async () => {
    const owner = await equipmentOverview(t.owner.db, t.projectId);
    expect(
      owner.lines.map((l) => `${l.tag}/${l.workPackageId === t.wp.CVC ? "CVC" : "DES"}`),
    ).toEqual(["CTA-01/CVC", "CTA-01/DES", "VEX-02/CVC", "VEX-05/CVC"]);
    const cta = owner.lines.find((l) => l.id === t.equipment["CTA-01/CVC"]);
    expect(cta?.datasheet).toMatchObject({
      code: "FT-CTA-01",
      index: "A",
      documentId: t.docs.dsCta,
    });
    const limited = await equipmentOverview(t.limited.db, t.projectId);
    expect(limited.lines.every((l) => l.workPackageId === t.wp.CVC)).toBe(true);
    expect(limited.lines).toHaveLength(3);
    const office = await equipmentOverview(t.office.db, t.projectId);
    expect(office.external).toBe(true);
    for (const table of TABLES) {
      expect(await ids(t.office.db, table)).toEqual([]);
      expect(await ids(t.outsider.db, table)).toEqual([]);
    }
  });

  it("opens, from a tag on the schematic, the line of the schematic's own package", async () => {
    const o = await equipmentOverview(t.owner.db, t.projectId);
    const schematic = o.drawings.find((d) => d.documentId === t.docs.schematic);
    expect(schematic?.occurrences.map((x) => x.tag).sort()).toEqual(
      SCHEMATIC_FIXTURE.tags.map((x) => x.tag).sort(),
    );
    const open = (tag: string) =>
      linesForTag(o.lines, tagKey(tag), schematic?.workPackageId ?? null).map((l) => l.id);
    expect(open("CTA-01")).toEqual([t.equipment["CTA-01/CVC"]]);
    expect(open("VEX 02")).toEqual([t.equipment["VEX-02/CVC"]]);
    expect(open("DSF-01")).toEqual([]);
    // A drawing common to every package offers both lines of CTA-01.
    expect(linesForTag(o.lines, "CTA01", null)).toHaveLength(2);
    // The scanned drawing has no reading: nothing to click, a tag is placed by hand.
    expect(o.drawings.find((d) => d.documentId === t.docs.scan)).toMatchObject({
      pages: null,
      occurrences: [],
    });
  });
});

describe("a tag placed by hand", () => {
  const place = (db: Db, extra: Record<string, unknown> = {}) =>
    db.rpc("place_equipment_tag", {
      p_equipment_id: t.equipment["CTA-01/CVC"],
      p_document_id: t.docs.scan,
      p_page: 1,
      p_x: 0.25,
      p_y: 0.4,
      ...extra,
    });

  it("is on a page of a drawing of the line's package, within the page", async () => {
    expect(code(await place(t.owner.db, { p_x: 1.5 }))).toBe(CHECK);
    expect(code(await place(t.owner.db, { p_y: -0.1 }))).toBe(CHECK);
    expect(code(await place(t.owner.db, { p_page: 0 }))).toBe(CHECK);
    // The schematic was read: one page.
    expect(code(await place(t.owner.db, { p_document_id: t.docs.schematic, p_page: 2 }))).toBe(
      RULE,
    );
    // A datasheet is no drawing; a line of DES does not go on a CVC drawing.
    expect(code(await place(t.owner.db, { p_document_id: t.docs.dsCta }))).toBe(RULE);
    expect(code(await place(t.owner.db, { p_equipment_id: t.equipment["CTA-01/DES"] }))).toBe(RULE);
    expect(code(await place(t.office.db))).toBe(PERMISSION_DENIED);
    expect(code(await place(t.outsider.db))).toBe(PERMISSION_DENIED);
    await must(place(t.limited.db));
    // A correction is a new row; the latest is shown, the earlier stays readable.
    await must(place(t.owner.db, { p_x: 0.3 }));
    const o = await equipmentOverview(t.owner.db, t.projectId);
    expect(o.drawings.find((d) => d.documentId === t.docs.scan)?.placements).toEqual([
      {
        equipment_id: t.equipment["CTA-01/CVC"],
        document_id: t.docs.scan,
        page: 1,
        x: 0.3,
        y: 0.4,
      },
    ]);
    expect(await ids(t.owner.db, "equipment_placement")).toHaveLength(2);
    expect(await ids(t.office.db, "equipment_placement")).toEqual([]);
  });
});

describe("flags", () => {
  it("a new index of a datasheet marks its line, with the reason, and changes no line", async () => {
    const before = lines();
    await deposit(t.entries.dsCta);
    const raised = await flags();
    expect(
      raised.map((f) => [named(f.equipment_id), f.cause, f.via, f.source_index_label]),
    ).toEqual([["CTA-01/CVC", "new_index", "datasheet", "A"]]);
    expect(raised[0]?.source_entry_id).toBe(t.entries.dsCta);
    expect(raised[0]?.author_id).toBe(t.owner.userId);
    expect(lines()).toBe(before);
  });

  it("a new index of the schematic or the scan marks the lines whose tag is on it, in its package", async () => {
    const before = lines();
    const count = (await flags()).length;
    await deposit(t.entries.schematic);
    await deposit(t.entries.scan);
    const raised = (await flags()).slice(count);
    expect(raised.map((f) => [named(f.equipment_id), f.source_entry_id, f.via]).sort()).toEqual(
      [
        // Read in the schematic's text layer: CTA-01 and VEX-02 of CVC, never CTA-01 of DES.
        ["CTA-01/CVC", t.entries.schematic, "tag"],
        ["VEX-02/CVC", t.entries.schematic, "tag"],
        // Placed by hand on the scan.
        ["CTA-01/CVC", t.entries.scan, "tag"],
      ].sort(),
    );
    expect(lines()).toBe(before);
  });

  it("a new index of the note and a remark on it mark the right lines with their reason", async () => {
    const before = lines();
    const count = (await flags()).length;
    await deposit(t.entries.note);
    const fromIndex = (await flags()).slice(count);
    // The note specifies the equipment of CTA-01's datasheet (R12a).
    expect(fromIndex.map((f) => [named(f.equipment_id), f.cause, f.via])).toEqual([
      ["CTA-01/CVC", "new_index", "link"],
    ]);

    await must(
      t.owner.db.rpc("import_review_return", {
        p_project_id: t.projectId,
        p_file_name: "NDC-CVC-001-A.xlsx",
        ...storedAt(t.projectId),
        p_source_entry_count: 2,
        p_skipped_entries: [],
        p_comments: ["Revoir le débit du VEX 02 au niveau 2.", "Reprendre le cartouche."].map(
          (text, i) => ({
            ordinal: i + 1,
            anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 3}` },
            original_text: text,
          }),
        ),
        p_document_code: "NDC-CVC-001",
        p_revision: "A",
        p_review_code: "VAO",
        p_returned_on: TODAY,
        p_type: "review_sheet",
      }),
    );
    const comments = await must(
      t.owner.db
        .from("comment")
        .select("id, original_text")
        .eq("project_id", t.projectId)
        .order("ordinal"),
    );
    const [first, second] = comments.map((c) => c.id);
    const fromRemarks = (await flags()).slice(count + 1);
    expect(
      fromRemarks.map((f) => [named(f.equipment_id), f.cause, f.via, f.comment_id]).sort(),
    ).toEqual(
      [
        ["CTA-01/CVC", "remark", "link", first],
        ["VEX-02/CVC", "remark", "tag", first],
        ["CTA-01/CVC", "remark", "link", second],
      ].sort(),
    );
    // One flag per line and act: the same remark never raises two.
    expect(new Set(fromRemarks.map((f) => `${f.equipment_id}|${f.comment_id}`)).size).toBe(3);
    expect(lines()).toBe(before);
  });

  it("stays open until a person clears it, and is read within the account's packages", async () => {
    const o = await equipmentOverview(t.owner.db, t.projectId);
    const vex = o.lines.find((l) => l.id === t.equipment["VEX-02/CVC"]);
    expect(vex?.flags.map((f) => [f.cause, f.via, f.source])).toEqual([
      ["new_index", "tag", "SCH-CVC-001"],
      ["remark", "tag", "NDC-CVC-001"],
    ]);
    expect(vex?.flags[1]?.remark).toBe("Revoir le débit du VEX 02 au niveau 2.");
    const flag = vex?.flags[1]?.id ?? "";
    const clear = (db: Db) =>
      db.rpc("clear_equipment_flag", { p_flag_id: flag, p_outcome: "updated" });
    expect(code(await clear(t.office.db))).toBe(PERMISSION_DENIED);
    expect(code(await clear(t.outsider.db))).toBe(PERMISSION_DENIED);
    // The person updates the line, then clears the flag; the flag stays readable beside it.
    await must(
      t.limited.db.rpc("record_equipment_line", {
        p_work_package_id: t.wp.CVC,
        p_tag: "VEX-02",
        p_designation: "Ventilateur d'extraction des sanitaires, débit revu",
        p_datasheet_entry_id: t.entries.dsVex,
      }),
    );
    await must(clear(t.limited.db));
    expect(code(await clear(t.owner.db))).toBe(RULE);
    const after = await equipmentOverview(t.owner.db, t.projectId);
    expect(after.lines.find((l) => l.id === t.equipment["VEX-02/CVC"])?.flags).toHaveLength(1);
    expect((await flags()).find((f) => f.id === flag)?.equipment_flag_clearance).toHaveLength(1);

    // Readers: the limited account its package's flags only; the office none.
    const mine = await flags(t.limited.db);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((f) => named(f.equipment_id).endsWith("/CVC"))).toBe(true);
    expect(await ids(t.office.db, "equipment_flag")).toEqual([]);
    expect(await ids(t.office.db, "equipment_flag_clearance")).toEqual([]);
  });

  it("a first reading of a drawing already deposited marks the lines whose tags it finds", async () => {
    const before = lines();
    const count = (await flags()).length;
    const pattern = await must(
      t.owner.db.from("tag_pattern").select("id").eq("project_id", t.projectId).single(),
    );
    // The scan's index A was deposited before any reading: its OCR now finds VEX-02.
    await must(
      t.owner.db.rpc("record_tag_reading", {
        p_document_id: t.docs.scan,
        p_pattern_id: pattern.id,
        p_mode: "auto",
        p_engine: "fabricated reading",
        p_pages: [
          { page: 1, source: "ocr" },
          { page: 2, source: "text_layer" },
        ],
        p_occurrences: [
          {
            page: 1,
            tag: "VEX-02",
            found: "VEX-02",
            rect: [700, 600, 760, 618],
            source: "ocr",
            confidence: 91,
          },
          {
            page: 1,
            tag: "CTA-01",
            found: "CTA-01",
            rect: [250, 600, 310, 618],
            source: "ocr",
            confidence: 90,
          },
        ],
      }),
    );
    const raised = (await flags()).slice(count);
    // CTA-01 was flagged by the deposit already (placed by hand): never twice for one index.
    expect(
      raised.map((f) => [named(f.equipment_id), f.source_entry_id, f.source_index_label]),
    ).toEqual([["VEX-02/CVC", t.entries.scan, "A"]]);
    expect(lines()).toBe(before);
  });
});

describe("the tag matcher", () => {
  it("finds a tag as R21 does, and refuses a row of another package's bill", async () => {
    const names = (text: string, tag: string) =>
      ownerSql(`select public.text_names_tag($q$${text}$q$, '${tag}')`);
    for (const text of [
      "Ventilateur VEX-02 1 200 m3/h",
      "VEX\u201102 Word",
      "la vex 02 2 500",
      "VEX–02",
    ])
      expect([text, names(text, "VEX-02")]).toEqual([text, "t"]);
    for (const text of ["PLN-VEX-02", "VEX-02-B", "VEX-021", "XVEX-02"])
      expect([text, names(text, "VEX-02")]).toEqual([text, "f"]);

    const des = await piece(t.owner.db, t.projectId, "dpgf", [t.wp.DES], "4.1 VEX-08 1 200 m3/h");
    const row = await must(
      t.owner.db.from("fragment").select("id").eq("document_id", des).single(),
    );
    const confirm = (workPackageId: string) =>
      t.owner.db.rpc("record_equipment_line", {
        p_work_package_id: workPackageId,
        p_tag: "VEX-08",
        p_designation: "Ventilateur",
        p_origin: "dpgf",
        p_source_id: row.id,
      });
    expect(code(await confirm(t.wp.CVC))).toBe(RULE);
    await must(confirm(t.wp.DES));
  });

  it("confirms a row of an equipment schedule, never one of the works planning", async () => {
    const rowOf = async (kind: "equipment_schedule" | "schedule", text: string) => {
      const id = await piece(t.owner.db, t.projectId, kind, [t.wp.DES], text);
      return (await must(t.owner.db.from("fragment").select("id").eq("document_id", id).single()))
        .id;
    };
    const listed = await rowOf("equipment_schedule", "VEX-09 Ventilateur 900 m3/h");
    const planned = await rowOf("schedule", "Semaine 12 : pose de VEX-10");
    const overview = await equipmentOverview(t.owner.db, t.projectId);
    expect(overview.proposals.filter((p) => p.tag === "VEX-09").map((p) => p.origin)).toEqual([
      "schedule",
    ]);
    expect(overview.proposals.some((p) => p.tag === "VEX-10")).toBe(false);
    const confirm = (tag: string, source: string) =>
      t.owner.db.rpc("record_equipment_line", {
        p_work_package_id: t.wp.DES,
        p_tag: tag,
        p_designation: "Ventilateur",
        p_origin: "schedule",
        p_source_id: source,
      });
    await must(confirm("VEX-09", listed));
    expect(code(await confirm("VEX-10", planned))).toBe(RULE);
  });
});
