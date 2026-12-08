// R68 (Done when): on a fabricated hydraulic calculation note and valve set schedule of a sprinkler
// work package, each planted gap is listed with its sources (an installation only one of them
// names, a head count that differs, a row stating none, an installation missing from or extra in
// the bill), every count the length of its list, an item found counted and never listed; each row
// guarded (a document of a sprinkler package, an exact passage, a tag), insert-only; a design
// office reads and enters nothing; a possible gap is reported through send_sprinkler_feedback,
// checked against what lists it, never through send_feedback.
import { Document, Packer, Paragraph } from "docx";
import { beforeAll, describe, expect, it } from "vitest";
import { importExecutionFile } from "@/lib/execution/import.server";
import { sprinklerOverview } from "@/lib/sprinkler/sprinkler.server";
import { ok } from "./checks-setup";
import { type Db, ownerSql, serviceClient } from "./helpers";
import { cite } from "./smoke-setup";
import {
  enterRows,
  ROWS,
  recordRow,
  SCHEDULE,
  type SprinklerProject,
  sprinklerProject,
} from "./sprinkler-setup";

let t: SprinklerProject;
let db: Db;
let sprinkler: SprinklerProject["sprinkler"];

beforeAll(async () => {
  t = await sprinklerProject();
  db = t.owner.db;
  sprinkler = t.sprinkler;
}, 300_000);

describe("heads and installations against the note, the schedules and the drawings (R68)", () => {
  it("lists each planted gap with its sources; an item found is counted, never listed", async () => {
    await enterRows(sprinkler.db, t);
    const o = await sprinklerOverview(db, t.projectId);
    expect(o.canEnter).toBe(true);
    expect(o.documents.map((d) => [d.id, d.source]).sort()).toEqual(
      [
        [t.note, "note"],
        [t.schedule, "schedule"],
      ].sort(),
    );
    expect(o.rows).toHaveLength(ROWS.length);
    const r = o.reconciliation;
    if (!r) throw new Error("no reconciliation");
    expect(r.notCompared).toBeNull();
    expect(r.inNoteNotInSchedule.map((x) => [x.installation, x.documentId])).toEqual([
      ["PA-03", t.note],
    ]);
    expect(r.inScheduleNotInNote.map((x) => [x.installation, x.documentId])).toEqual([
      ["PA-05", t.schedule],
    ]);
    expect(
      r.headsDiffer.map((p) => [
        p.tag,
        p.note.heads,
        p.schedule.heads,
        p.note.documentId,
        p.schedule.documentId,
      ]),
    ).toEqual([["PA-02", 96, 90, t.note, t.schedule]]);
    expect(r.headsNotStated.map((x) => [x.installation, x.source])).toEqual([["PA-04", "note"]]);
    // Both sources of every gap: the passage of each row is in its fragment.
    for (const x of [
      ...r.inNoteNotInSchedule,
      ...r.inScheduleNotInNote,
      ...r.headsNotStated,
      ...r.headsDiffer.flatMap((p) => [p.note, p.schedule]),
    ]) {
      const f = ok(await db.from("fragment").select("text").eq("id", x.fragmentId).single());
      expect(f.text).toContain(x.passage);
    }
    // PA-01 agrees on both sides and on the bill: counted, listed nowhere.
    const lists = JSON.stringify([
      r.inNoteNotInSchedule,
      r.inScheduleNotInNote,
      r.headsDiffer,
      r.headsNotStated,
      r.tags.schedules,
    ]);
    expect(lists).not.toContain('"PA-01"');
    expect(r.counts).toMatchObject({
      rows: 8,
      noteRows: 4,
      scheduleRows: 4,
      compared: true,
      installations: { inBoth: 3, inNoteNotInSchedule: 1, inScheduleNotInNote: 1 },
      heads: { compared: 2, differ: 1, found: 1, notStated: 1 },
    });
    // The bill of the package: PA-03 and PA-05 missing, PA-06 listed and entered from no document.
    expect(r.tags.schedules.missing.map((i) => [i.tag, i.documentId]).sort()).toEqual(
      [
        ["PA-03", t.note],
        ["PA-05", t.schedule],
      ].sort(),
    );
    expect(r.tags.schedules.extra.map((l) => l.tag)).toEqual(["PA-06"]);
    expect(r.counts.tags.schedules).toEqual({ sought: 8, missing: 2, found: 6, extra: 1 });
    // The drawings source is off: R21 is not measured on real drawings.
    expect(r.counts.tags.drawings).toMatchObject({ switchedOn: false });
  });

  it("guards each row: a document of a sprinkler package, its passage and tag; insert-only", async () => {
    const line = await cite(db, t.note, "Poste PA-02");
    const cited = { p_fragment_id: line.fragmentId, p_passage: line.passage };
    const code = async (over: Record<string, unknown>, document = t.note) =>
      (await recordRow(db, document, { ...cited, ...over })).error?.code;
    expect(await code({ p_passage: "Poste PA-92" })).toBe("AR071");
    // A datasheet of the package, and the note of the HVAC package, are no sprinkler document.
    const sheet = await cite(db, t.datasheet, "Poste PA-02");
    expect(
      await code({ p_fragment_id: sheet.fragmentId, p_passage: sheet.passage }, t.datasheet),
    ).toBe("AR071");
    const hvac = await cite(db, t.docs.noteCvc, "");
    expect(
      await code(
        { p_fragment_id: hvac.fragmentId, p_passage: hvac.passage.slice(0, 5) },
        t.docs.noteCvc,
      ),
    ).toBe("AR071");
    // A fragment of another document, even holding words of the note.
    const other = await cite(db, t.schedule, "PA-02 : 90");
    expect(await code({ p_fragment_id: other.fragmentId, p_passage: "PA-02 : 90" })).toBe("AR071");
    // The source, when given, is the one the register entry gives.
    expect(await code({ p_source: "schedule" })).toBe("AR071");
    ok(await recordRow(db, t.note, { ...cited, p_source: "note", p_installation: "PA-08" }));
    for (const bad of ["", "é-01", "-PA", "PA-01\n", `PA-${"0".repeat(40)}`])
      expect(await code({ p_installation: bad }), JSON.stringify(bad)).toBe("23514");
    expect(await code({ p_heads: -1 })).toBe("23514");
    expect(await code({ p_heads: 100001 })).toBe("23514");
    // A withdrawal states no head and cites nothing; it needs a current row.
    expect(await code({ p_withdrawn: true, p_installation: "PA-77" })).toBe("23514");
    // Stored with its spaces collapsed: a correction written "PA 09" replaces "pa  09 ".
    const first = ok(await recordRow(db, t.note, { ...cited, p_installation: "pa  09 " }));
    ok(await recordRow(db, t.note, { ...cited, p_installation: "PA 09", p_heads: 7 }));
    let o = await sprinklerOverview(db, t.projectId);
    expect(
      o.rows
        .filter((r) => r.installation.toLowerCase() === "pa 09")
        .map((r) => [r.installation, r.heads]),
    ).toEqual([["PA 09", 7]]);
    // A report on the replaced row is refused: it is no longer listed.
    const refused = await db.rpc("send_sprinkler_feedback", {
      p_anchor_id: t.note,
      p_locator: { list: "not_sought", tag: "pa 09", zone_id: first },
      p_category: "wrong",
    });
    expect(refused.error?.code).toBe("42501");
    ok(await recordRow(db, t.note, { p_installation: " pa 09 ", p_withdrawn: true }));
    ok(await recordRow(db, t.note, { p_installation: "PA-08", p_withdrawn: true }));
    o = await sprinklerOverview(db, t.projectId);
    expect(o.rows).toHaveLength(ROWS.length);
    // A row stating no head count: allowed, listed to review.
    ok(await recordRow(db, t.note, { ...cited, p_installation: "PA-10", p_heads: null }));
    expect((await sprinklerOverview(db, t.projectId)).reconciliation?.counts.heads.notStated).toBe(
      2,
    );
    ok(await recordRow(db, t.note, { p_installation: "PA-10", p_withdrawn: true }));
    expect(() => ownerSql("update public.sprinkler_installation_row set heads = 1")).toThrow();
    expect(() => ownerSql("delete from public.sprinkler_installation_row")).toThrow();
    // The source of every row is the one of its document.
    const stored = ok(await db.from("sprinkler_installation_row").select("document_id, source"));
    expect(stored.every((r) => r.source === (r.document_id === t.note ? "note" : "schedule"))).toBe(
      true,
    );
  });

  it("scopes the reading: our accounts within their packages, a design office nothing", async () => {
    // Limited to the sprinkler package: its documents, no smoke zone is needed.
    const spk = await sprinklerOverview(sprinkler.db, t.projectId);
    expect(spk.canEnter).toBe(true);
    expect(spk.rows).toHaveLength(ROWS.length);
    // Limited to the smoke control package: no document, no row, and no entry.
    const smoke = await sprinklerOverview(t.limited.db, t.projectId);
    expect([smoke.documents, smoke.rows]).toEqual([[], []]);
    const line = await cite(db, t.note, "Poste PA-02");
    expect(
      (
        await recordRow(t.limited.db, t.note, {
          p_fragment_id: line.fragmentId,
          p_passage: line.passage,
        })
      ).error?.code,
    ).toBe("42501");
    const office = await sprinklerOverview(t.office.db, t.projectId);
    expect([office.external, office.canEnter, office.rows, office.reconciliation]).toEqual([
      true,
      false,
      [],
      null,
    ]);
    expect((await t.office.db.from("sprinkler_installation_row").select("id")).data ?? []).toEqual(
      [],
    );
    expect((await t.limited.db.from("sprinkler_installation_row").select("id")).data ?? []).toEqual(
      [],
    );
  });

  it("takes a report on a possible gap, checked against what lists it, never through send_feedback", async () => {
    const o = await sprinklerOverview(db, t.projectId);
    const r = o.reconciliation;
    if (!r) throw new Error("no reconciliation");
    const row = (source: string, tag: string) => {
      const x = o.rows.find((y) => y.source === source && y.installation === tag);
      if (!x) throw new Error(`row ${source} ${tag} missing`);
      return x;
    };
    const send = (client: Db, anchor: string, locator: Record<string, string | null>) =>
      client.rpc("send_sprinkler_feedback", {
        p_anchor_id: anchor,
        p_locator: locator,
        p_category: "wrong",
      });
    const accepted = [
      [
        t.note,
        {
          list: "installation_in_note_not_in_schedule",
          tag: "PA-03",
          zone_id: row("note", "PA-03").id,
        },
      ],
      [
        t.schedule,
        {
          list: "installation_in_schedule_not_in_note",
          tag: "PA-05",
          zone_id: row("schedule", "PA-05").id,
        },
      ],
      [t.note, { list: "heads_differ", tag: "PA-02", zone_id: row("note", "PA-02").id }],
      [t.note, { list: "heads_not_stated", tag: "PA-04", zone_id: row("note", "PA-04").id }],
      [
        t.schedule,
        { list: "schedules_missing", tag: "PA-05", zone_id: row("schedule", "PA-05").id },
      ],
      [t.note, { list: "not_sought", tag: "PA-03", zone_id: row("note", "PA-03").id }],
      [t.bill, { list: "schedules_extra", tag: "PA-06", zone_id: null }],
      // A list as a whole ("missed"): anchored on the project.
      [t.projectId, { list: "heads_differ", tag: null, zone_id: null }],
    ] as const;
    for (const [anchor, locator] of accepted) {
      const id = ok(await send(db, anchor, locator));
      const stored = ok(
        await serviceClient()
          .from("feedback")
          .select("subject_kind, subject_key, detail")
          .eq("id", id)
          .single(),
      );
      expect(stored).toMatchObject({
        subject_kind: "sprinkler_reconciliation_item",
        subject_key: "sprinkler_reconciliation",
        detail: { list: locator.list, tag: locator.tag, zone_id: locator.zone_id },
      });
    }
    const refused = [
      // An installation both sources name; a row of the other source; a head count that agrees.
      [
        t.note,
        {
          list: "installation_in_note_not_in_schedule",
          tag: "PA-01",
          zone_id: row("note", "PA-01").id,
        },
      ],
      [
        t.schedule,
        {
          list: "installation_in_note_not_in_schedule",
          tag: "PA-05",
          zone_id: row("schedule", "PA-05").id,
        },
      ],
      [
        t.note,
        {
          list: "installation_in_schedule_not_in_note",
          tag: "PA-03",
          zone_id: row("note", "PA-03").id,
        },
      ],
      [t.note, { list: "heads_differ", tag: "PA-01", zone_id: row("note", "PA-01").id }],
      [t.schedule, { list: "heads_differ", tag: "PA-02", zone_id: row("schedule", "PA-02").id }],
      // A row that states a head count; a head count where one is missing on one side only.
      [t.note, { list: "heads_not_stated", tag: "PA-01", zone_id: row("note", "PA-01").id }],
      [t.note, { list: "heads_differ", tag: "PA-04", zone_id: row("note", "PA-04").id }],
      // A tag the row does not hold; a row cited under another document; no tag or no row.
      [t.note, { list: "not_sought", tag: "PA-99", zone_id: row("note", "PA-03").id }],
      [t.schedule, { list: "not_sought", tag: "PA-03", zone_id: row("note", "PA-03").id }],
      [t.note, { list: "not_sought", tag: null, zone_id: row("note", "PA-03").id }],
      [t.note, { list: "not_sought", tag: "PA-03", zone_id: null }],
      // An extra with a row; an extra on a document of another trade; an unknown list.
      [t.bill, { list: "schedules_extra", tag: "PA-06", zone_id: row("note", "PA-03").id }],
      [t.docs.dpgf, { list: "schedules_extra", tag: "VED-41", zone_id: null }],
      [t.note, { list: "everything", tag: null, zone_id: null }],
    ] as const;
    for (const [anchor, locator] of refused)
      expect((await send(db, anchor, locator)).error?.code, JSON.stringify(locator)).toBe("42501");
    // A design office and an account that does not read the package report nothing, and
    // send_feedback takes no computed item.
    const gap = { list: "heads_not_stated", tag: "PA-04", zone_id: row("note", "PA-04").id };
    expect((await send(t.office.db, t.note, gap)).error?.code).toBe("42501");
    expect((await send(t.limited.db, t.note, gap)).error?.code).toBe("42501");
    // A whole list, anchored on the project: only an account reading a sprinkler package (expert
    // review of 1.5).
    const whole = { list: "heads_not_stated", tag: null, zone_id: null };
    expect((await send(t.limited.db, t.projectId, whole)).error?.code).toBe("42501");
    expect((await send(t.sprinkler.db, t.projectId, whole)).error).toBeNull();
    const generic = await db.rpc("send_feedback", {
      p_subject_kind: "sprinkler_reconciliation_item",
      p_subject_id: t.note,
      p_category: "wrong",
    } as never);
    expect(generic.error).not.toBeNull();
  });

  it("compares the sources only when each has a row, and a report on a gap needs both", async () => {
    // Withdraw every row of the valve set schedule: the note is no longer compared with it.
    for (const r of ROWS.filter((x) => x.source === "schedule"))
      ok(await recordRow(db, t.schedule, { p_installation: r.installation, p_withdrawn: true }));
    const o = await sprinklerOverview(db, t.projectId);
    const r = o.reconciliation;
    if (!r) throw new Error("no reconciliation");
    expect(r.notCompared).toBe("no_schedule");
    expect([r.inNoteNotInSchedule, r.headsDiffer]).toEqual([[], []]);
    expect(r.counts).toMatchObject({ rows: 4, scheduleRows: 0, compared: false });
    // A row stating no head count stays to review, whatever the other source holds.
    expect(r.headsNotStated.map((x) => x.installation)).toEqual(["PA-04"]);
    const pa03 = o.rows.find((x) => x.installation === "PA-03");
    const listed = await db.rpc("send_sprinkler_feedback", {
      p_anchor_id: t.note,
      p_locator: {
        list: "installation_in_note_not_in_schedule",
        tag: "PA-03",
        zone_id: pa03?.id ?? null,
      },
      p_category: "wrong",
    });
    expect(listed.error?.code).toBe("42501");
    // Entered again, the sources are compared again.
    await enterRows(sprinkler.db, t, ["schedule:PA-01"]);
    expect((await sprinklerOverview(db, t.projectId)).reconciliation?.notCompared).toBeNull();
  });
});

describe("a revised valve set schedule (R68 review)", () => {
  it("checks a report against the current index of each document, as the screen lists it", async () => {
    // A project of its own: schedule index A lists PA-01, index B no longer does.
    const p = await sprinklerProject();
    await enterRows(p.sprinkler.db, p);
    const entry = ok(
      await p.owner.db.from("document").select("register_entry_id").eq("id", p.schedule).single(),
    ).register_entry_id;
    if (!entry) throw new Error("no register entry");
    // Index B drafted (the workflow before it, deposit and return, is not what this test is
    // about: the event is written directly, triggers off).
    ownerSql(`set session_replication_role = replica;
      insert into public.register_index_event (project_id, entry_id, index_label, kind, author_id)
      select project_id, entry_id, 'B', 'drafted', author_id from public.register_index_event
      where entry_id = '${entry}' limit 1;`);
    const lines = SCHEDULE.filter((l) => !l.startsWith("PA-01"));
    const doc = new Document({ sections: [{ children: lines.map((l) => new Paragraph(l)) }] });
    const imported = await importExecutionFile(
      p.owner.db,
      p.projectId,
      {
        name: "BPC-SPK-001-B.docx",
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        bytes: new Uint8Array(await Packer.toBuffer(doc)),
      },
      { entryId: entry, index: "B" },
    );
    if (!imported.ok) throw new Error(`import refused: ${imported.error}`);
    for (const r of ROWS.filter((x) => x.source === "schedule" && x.installation !== "PA-01")) {
      const line = lines.find((l) => l.startsWith(r.installation)) ?? "";
      const { fragmentId, passage } = await cite(
        p.sprinkler.db,
        imported.documentId,
        line.slice(0, 16),
      );
      ok(
        await recordRow(p.sprinkler.db, imported.documentId, {
          p_installation: r.installation,
          p_heads: r.heads,
          p_fragment_id: fragmentId,
          p_passage: passage,
        }),
      );
    }
    const o = await sprinklerOverview(p.owner.db, p.projectId);
    const listed = o.reconciliation?.inNoteNotInSchedule.map((x) => x.installation) ?? [];
    expect(listed).toEqual(expect.arrayContaining(["PA-01", "PA-03"]));
    const pa01 = o.rows.find((x) => x.source === "note" && x.installation === "PA-01");
    // Listed on the screen, so a report on it is taken (the row of index A no longer counts).
    const sent = await p.owner.db.rpc("send_sprinkler_feedback", {
      p_anchor_id: p.note,
      p_locator: {
        list: "installation_in_note_not_in_schedule",
        tag: "PA-01",
        zone_id: pa01?.id ?? null,
      },
      p_category: "wrong",
    });
    expect(sent.error).toBeNull();
  }, 300_000);
});
