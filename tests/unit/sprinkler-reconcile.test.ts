import { describe, expect, it } from "vitest";
import {
  type InstallationRow,
  installationKey,
  reconcileSprinkler,
} from "@/lib/sprinkler/reconcile";
import type { DrawingRead, Listing } from "@/lib/tags/reconcile";

// R68: a fabricated hydraulic calculation note and valve set schedule of a sprinkler work package,
// with planted gaps: an installation only the note names, one only the schedule names, a head
// count that differs, a row stating no head count. Every gap is listed with its sources; every
// count is the length of its list; an item found is counted, never listed.

const pattern = {
  id: "pattern",
  createdAt: "2026-12-07T00:00:00Z",
  prefixes: ["PA", "PB"],
  separators: ["-"],
  digitsMin: 2,
  digitsMax: 2,
  suffixLetters: 0,
};

const row = (
  source: "note" | "schedule",
  installation: string,
  heads: number | null,
): InstallationRow => ({
  id: `${source}-${installation}`,
  documentId: source === "note" ? "doc-note" : "doc-schedule",
  document: source === "note" ? "NDC-SPK-001 A" : "BPC-SPK-001 A",
  source,
  installation,
  heads,
  fragmentId: `fragment-${source}-${installation}`,
  passage: `Poste ${installation}`,
});
const rows = [
  row("note", "PA-01", 120),
  row("note", "PA-02", 96),
  // Only the note names it.
  row("note", "PA-03", 48),
  // The note states no head count for it.
  row("note", "PA-04", null),
  row("schedule", "PA-01", 120),
  // Another case, another count.
  row("schedule", "pa-02", 90),
  // Only the valve set schedule names it.
  row("schedule", "PA-05", 32),
  row("schedule", "PA-04", 40),
];
const listing = (tag: string): Listing => ({
  tag,
  source: "dpgf",
  documentId: "dpgf",
  label: "dpgf.pdf",
  page: 1,
  fragmentId: `fragment-dpgf-${tag}`,
  passage: `${tag} poste de contrôle`,
  workPackageIds: [],
});
// PA-03 and PA-05 are on no schedule; PA-06 is on a schedule, entered from no document.
const schedules = ["PA-01", "PA-02", "PA-04", "PA-06"].map(listing);

describe("installations of a sprinkler work package (R68)", () => {
  const r = reconcileSprinkler(rows, pattern, schedules, null);

  it("compares the note and the valve set schedule, each gap with its sources", () => {
    expect(r.notCompared).toBeNull();
    expect(r.inNoteNotInSchedule.map((x) => [x.installation, x.document, x.passage])).toEqual([
      ["PA-03", "NDC-SPK-001 A", "Poste PA-03"],
    ]);
    expect(r.inScheduleNotInNote.map((x) => [x.installation, x.document, x.passage])).toEqual([
      ["PA-05", "BPC-SPK-001 A", "Poste PA-05"],
    ]);
    // Both values, both documents, both passages.
    expect(
      r.headsDiffer.map((p) => [
        p.tag,
        p.note.heads,
        p.schedule.heads,
        p.note.document,
        p.schedule.document,
        p.note.passage,
        p.schedule.passage,
      ]),
    ).toEqual([["PA-02", 96, 90, "NDC-SPK-001 A", "BPC-SPK-001 A", "Poste PA-02", "Poste pa-02"]]);
    expect(r.headsNotStated.map((x) => [x.installation, x.source])).toEqual([["PA-04", "note"]]);
  });

  it("counts what it compared, every count the length of its list, found items never listed", () => {
    expect(r.counts.rows).toBe(8);
    expect(r.counts.noteRows).toBe(4);
    expect(r.counts.scheduleRows).toBe(4);
    expect(r.counts.compared).toBe(true);
    expect(r.counts.installations).toEqual({
      // PA-01, PA-02, PA-04 are named by both.
      inBoth: 3,
      inNoteNotInSchedule: r.inNoteNotInSchedule.length,
      inScheduleNotInNote: r.inScheduleNotInNote.length,
    });
    // PA-01 and PA-02 state a count on both sides; PA-04 states none in the note.
    expect(r.counts.heads).toEqual({
      compared: 2,
      differ: r.headsDiffer.length,
      found: 1,
      notStated: r.headsNotStated.length,
    });
    // The installation whose counts agree (PA-01) is in no list.
    const listed = JSON.stringify([r.headsDiffer, r.headsNotStated, r.inNoteNotInSchedule]);
    expect(listed).not.toContain("PA-01");
  });

  it("sets each row against the schedules, a tag no row names listed as extra", () => {
    const s = r.tags.schedules;
    expect(s.missing.map((i) => [i.tag, i.note, i.passage])).toEqual([
      ["PA-03", "NDC-SPK-001 A", "Poste PA-03"],
      ["PA-05", "BPC-SPK-001 A", "Poste PA-05"],
    ]);
    expect(s.extra.map((l) => [l.tag, l.kinds])).toEqual([["PA-06", ["installation"]]]);
    expect(r.counts.tags.schedules).toEqual({ sought: 8, missing: 2, found: 6, extra: 1 });
    expect(r.counts.tags.items).toBe(8);
    // The drawings source is off: nothing is consulted, nothing counted.
    expect(r.counts.tags.drawings).toMatchObject({ switchedOn: false, on: false, missing: 0 });
    expect(r.tags.drawings.missing).toEqual([]);
  });

  it("sets each row against the drawings when switched on, by valve set tag only", () => {
    const occurrence = (tag: string) => ({
      page: 1,
      tag,
      found: tag,
      rect: [10, 10, 40, 20],
      source: "text_layer",
      confidence: null,
    });
    const drawing: DrawingRead = {
      documentId: "drawing",
      label: "PLN-SPK-101 A",
      workPackageId: "spk",
      reading: {
        id: "reading",
        mode: "auto",
        createdAt: "2026-12-07T00:00:00Z",
        pages: [{ page: 1, source: "text_layer", reason: null }],
        occurrences: ["PA-01", "PA-02", "PA-05", "PA-07"].map(occurrence),
      },
    };
    const d = reconcileSprinkler(rows, pattern, schedules, [drawing]);
    // Rows for PA-03 (note) and PA-04 (both documents) are on no drawing.
    expect(d.tags.drawings.missing.map((i) => [i.tag, i.note])).toEqual([
      ["PA-03", "NDC-SPK-001 A"],
      ["PA-04", "NDC-SPK-001 A"],
      ["PA-04", "BPC-SPK-001 A"],
    ]);
    expect(d.tags.drawings.extra.map((o) => o.tag)).toEqual(["PA-07"]);
    expect(d.counts.tags.drawings).toMatchObject({ sought: 8, missing: 3, found: 5, extra: 1 });
    // Heads are compared with no drawing: the counts do not move with the drawings.
    expect(d.counts.heads).toEqual(r.counts.heads);
    expect(d.headsDiffer).toEqual(r.headsDiffer);
  });

  it("does not compare the sources when one of them has no row, and says why", () => {
    const noteOnly = reconcileSprinkler(
      rows.filter((x) => x.source === "note"),
      pattern,
      schedules,
      null,
    );
    expect(noteOnly.notCompared).toBe("no_schedule");
    expect(noteOnly.counts.compared).toBe(false);
    expect(noteOnly.inNoteNotInSchedule).toEqual([]);
    expect(noteOnly.headsDiffer).toEqual([]);
    // A row without a head count is still to review, whatever the other source holds.
    expect(noteOnly.headsNotStated.map((x) => x.installation)).toEqual(["PA-04"]);
    const scheduleOnly = reconcileSprinkler(
      rows.filter((x) => x.source === "schedule"),
      pattern,
      schedules,
      null,
    );
    expect(scheduleOnly.notCompared).toBe("no_note");
    expect(scheduleOnly.inScheduleNotInNote).toEqual([]);
    const none = reconcileSprinkler([], pattern, schedules, null);
    expect(none.notCompared).toBe("no_row");
    expect(none.counts.rows).toBe(0);
    // Every extra of the schedules is still listed: nothing names PA-xx.
    expect(none.counts.tags.schedules.extra).toBe(0);
  });

  it("lists a valve set the pattern does not read, never drops it", () => {
    const odd = reconcileSprinkler(
      [...rows, row("note", "ZZ-01", 12), row("schedule", "ZZ-01", 12)],
      pattern,
      schedules,
      null,
    );
    expect(odd.tags.notSought.map((i) => [i.tag, i.note]).sort()).toEqual([
      ["ZZ-01", "BPC-SPK-001 A"],
      ["ZZ-01", "NDC-SPK-001 A"],
    ]);
    expect(odd.counts.tags.notSought).toBe(2);
    // Compared by name between the sources whatever the pattern: ZZ-01 agrees on both.
    expect(odd.counts.installations.inBoth).toBe(4);
    const without = reconcileSprinkler(rows, null, [], null);
    expect(without.counts.tags.notSought).toBe(8);
    expect(without.counts.heads.differ).toBe(1);
  });

  it("keys a tag without case or extra spaces, as the database does", () => {
    expect(installationKey(" pa  02 ")).toBe("pa 02");
    expect(installationKey("PA‑02")).toBe("pa‑02".normalize("NFKC"));
  });
});
