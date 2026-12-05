import { beforeAll, describe, expect, it } from "vitest";
import { recordTagReading, tagOverview } from "@/lib/tags/tags.server";
import { TAGS_FIXTURE } from "../fixtures/tags";
import type { Db } from "./helpers";
import { must } from "./register-setup";
import { type TagsProject, tagsProject } from "./tags-setup";

// R21 (plan v3 step 73): the tags of the fabricated drawing read by its text layer and, for its
// scanned page, by the local OCR; the planted missing, extra and misplaced tags each listed with
// its page; counts that reconcile, enforced by the database; what each account reads (R11).

let t: TagsProject;
const code = (r: { error: { code?: string } | null }) => r.error?.code;
const rows = async (db: Db, table: "tag_pattern" | "tag_reading" | "tag_occurrence") => {
  const { data, error } = await db.from(table).select("*");
  if (error) throw new Error(error.message);
  return data as { id: string; document_id?: string }[];
};

beforeAll(async () => {
  t = await tagsProject();
  for (const documentId of [t.docs.drawing, t.docs.drawingDes]) {
    const r = await recordTagReading(t.owner.db, documentId, "auto");
    if (!r.ok) throw new Error(r.error);
  }
}, 300_000);

describe("equipment tags on drawings (R21)", () => {
  it("lists each planted missing, extra and misplaced tag with its page, and the counts reconcile", async () => {
    const { reconciliation: r, drawings } = await tagOverview(t.owner.db, t.projectId);
    const e = TAGS_FIXTURE.expected;
    expect(r.extra.map((o) => ({ tag: o.tag, page: o.page }))).toEqual(e.extra);
    expect(r.misplaced.map((o) => ({ tag: o.tag, page: o.page }))).toEqual(e.misplaced);
    expect(r.missing.map((m) => m.tag)).toEqual(e.missing);
    // Each is placed on its drawing for the source viewer, and each missing one shows where it is listed.
    for (const o of [...r.extra, ...r.misplaced]) {
      expect(o.documentId).toBe(t.docs.drawing);
      expect(o.rect).toHaveLength(4);
    }
    expect(r.misplaced[0]?.listings.map((l) => l.workPackageIds)).toEqual([[t.wp.DES]]);
    expect(r.missing.find((m) => m.tag === "CTA-07")?.listings.map((l) => l.source)).toEqual([
      "note",
    ]);
    expect(
      r.missing.find((m) => m.tag === "VEX-05")?.listings.map((l) => [l.source, l.page]),
    ).toEqual([["dpgf", 1]]);

    const c = r.counts;
    expect(c).toMatchObject({
      drawings: 2,
      drawingsRead: 2,
      pages: 4,
      pagesText: 2,
      pagesOcr: 1,
      pagesUnreadable: 1,
      occurrences: 7,
      matched: e.matched.length,
      misplaced: 1,
      extra: 1,
      equipment: 8,
      equipmentFound: 6,
      equipmentMissing: 2,
    });
    expect(c.matched + c.misplaced + c.extra).toBe(c.occurrences);
    expect(c.equipmentFound + c.equipmentMissing).toBe(c.equipment);
    expect(c.pagesText + c.pagesOcr + c.pagesUnreadable).toBe(c.pages);
    expect(r.unreadable.map((p) => [p.documentId, p.page, p.reason])).toEqual([
      [t.docs.drawing, TAGS_FIXTURE.pages.blank, "no_text"],
    ]);
    const tagged = drawings.find((d) => d.documentId === t.docs.drawing);
    expect(tagged?.reading?.occurrences.find((o) => o.tag === "VEX-04")).toMatchObject({
      page: TAGS_FIXTURE.pages.scanned,
      source: "ocr",
    });

    // The database's own counts agree with the rows.
    const reading = await must(
      t.owner.db
        .from("tag_reading")
        .select("id, page_count, occurrence_count")
        .eq("document_id", t.docs.drawing)
        .single(),
    );
    const occurrences = await must(
      t.owner.db.from("tag_occurrence").select("id").eq("reading_id", reading.id),
    );
    expect([reading.page_count, reading.occurrence_count, occurrences.length]).toEqual([3, 7, 7]);
  });

  it("refuses a reading whose pages or occurrences do not reconcile", async () => {
    const call = (pages: unknown[], occurrences: unknown[] = [], documentId = t.docs.drawing) =>
      t.owner.db.rpc("record_tag_reading", {
        p_document_id: documentId,
        p_pattern_id: t.patternId,
        p_mode: "auto",
        p_engine: "test",
        p_pages: pages as never,
        p_occurrences: occurrences as never,
      });
    const read = (page: number) => ({ page, source: "text_layer", reason: null });
    const tag = (page: number, source = "text_layer") => ({
      page,
      tag: "CTA-01",
      found: "CTA-01",
      rect: [1, 2, 3, 4],
      source,
      confidence: source === "ocr" ? 80 : null,
    });
    expect(code(await call([read(1), read(2)], [tag(2)]))).toBeUndefined();
    expect(code(await call([]))).toBe("AR080");
    expect(code(await call([read(1), read(1)]))).toBe("AR080");
    expect(code(await call([read(2)]))).toBe("AR080");
    expect(code(await call([{ page: 1, source: "unreadable", reason: null }]))).toBe("AR080");
    expect(code(await call([{ page: 1, source: "ocr", reason: "no_text" }]))).toBe("AR080");
    // An occurrence on a page that was not read, or not read by its source.
    expect(code(await call([read(1)], [tag(2)]))).toBe("AR080");
    expect(code(await call([{ page: 1, source: "unreadable", reason: "no_text" }], [tag(1)]))).toBe(
      "AR080",
    );
    expect(code(await call([read(1)], [tag(1, "ocr")]))).toBe("AR080");
    expect(code(await call([read(1)], [{ ...tag(1), rect: [1, 2, 3] }]))).toBe("AR080");
    expect(code(await call([read(1)], [{ ...tag(1), tag: "ZZZ-01" }]))).toBe("AR080");
    // Written otherwise than the pattern writes it: separator, digits.
    expect(code(await call([read(1)], [{ ...tag(1), tag: "CTA 01" }]))).toBe("AR080");
    expect(code(await call([read(1)], [{ ...tag(1), tag: "CTA-001" }]))).toBe("AR080");
    // A page whose text layer failed is listed with its reason.
    expect(
      code(await call([read(1), { page: 2, source: "unreadable", reason: "text_failed" }])),
    ).toBeUndefined();
    // Only a drawing of the register.
    expect(code(await call([read(1)], [], t.docs.note))).toBe("AR080");
    expect(code(await call([read(1)], [], t.docs.dpgfCvc))).toBe("AR080");
  });

  it("refuses a reading with a pattern that is no longer the current one", async () => {
    const before = await must(
      t.owner.db
        .from("tag_pattern")
        .select("id")
        .eq("project_id", t.projectId)
        .order("seq", { ascending: false })
        .limit(1)
        .single(),
    );
    const newer = await must(
      t.owner.db.rpc("set_tag_pattern", {
        p_project_id: t.projectId,
        p_prefixes: ["cta", " vex ", "DSF"],
        p_separators: ["-", " "],
        p_digits_min: 2,
        p_digits_max: 2,
        p_suffix_letters: 0,
      }),
    );
    const stale = await t.owner.db.rpc("record_tag_reading", {
      p_document_id: t.docs.drawing,
      p_pattern_id: before.id,
      p_mode: "auto",
      p_engine: "test",
      p_pages: [{ page: 1, source: "text_layer", reason: null }] as never,
      p_occurrences: [] as never,
    });
    expect(code(stale)).toBe("AR003");
    // The earlier readings do not count under the new pattern: both drawings are listed as not read.
    const overview = await tagOverview(t.owner.db, t.projectId);
    expect(overview.pattern?.id).toBe(newer);
    expect(overview.pattern?.prefixes).toEqual(["CTA", "VEX", "DSF"]);
    expect(overview.reconciliation.notRead).toHaveLength(2);
    expect(overview.reconciliation.counts.occurrences).toBe(0);
    for (const documentId of [t.docs.drawing, t.docs.drawingDes]) {
      const r = await recordTagReading(t.owner.db, documentId, "auto");
      expect(r.ok).toBe(true);
    }
  }, 120_000);

  it("validates the pattern and lets only an administrator or change manager with every package set it", async () => {
    const set = (db: Db, prefixes: string[], separators = ["-"], digits = [2, 2]) =>
      db.rpc("set_tag_pattern", {
        p_project_id: t.projectId,
        p_prefixes: prefixes,
        p_separators: separators,
        p_digits_min: digits[0] ?? 2,
        p_digits_max: digits[1] ?? 2,
        p_suffix_letters: 0,
      });
    expect(code(await set(t.owner.db, ["CTA|.*"]))).toBe("23514");
    expect(code(await set(t.owner.db, ["CTA", "cta"]))).toBe("23514");
    expect(code(await set(t.owner.db, ["CTA"], ["+"]))).toBe("23514");
    expect(code(await set(t.owner.db, ["CTA"], ["-", "-"]))).toBe("23514");
    expect(code(await set(t.owner.db, ["CTA"], ["-"], [3, 2]))).toBe("23514");
    expect(code(await set(t.owner.db, ["CTA"], ["-"], [1, 7]))).toBe("23514");
    expect(code(await set(t.limited.db, ["CTA"]))).toBe("42501");
    expect(code(await set(t.office.db, ["CTA"]))).toBe("42501");
  });

  it("lets a limited account read only the drawings of its packages, and a design office nothing", async () => {
    const owner = await tagOverview(t.owner.db, t.projectId);
    const limited = await tagOverview(t.limited.db, t.projectId);
    expect(owner.drawings.map((d) => d.documentId).sort()).toEqual(
      [t.docs.drawing, t.docs.drawingDes].sort(),
    );
    expect(limited.drawings.map((d) => d.documentId)).toEqual([t.docs.drawing]);
    expect(new Set((await rows(t.limited.db, "tag_reading")).map((r) => r.document_id))).toEqual(
      new Set([t.docs.drawing]),
    );
    expect(new Set((await rows(t.limited.db, "tag_occurrence")).map((r) => r.document_id))).toEqual(
      new Set([t.docs.drawing]),
    );
    // The DES bill is outside its packages: DSF-01 is listed nowhere it reads.
    expect(limited.reconciliation.misplaced).toEqual([]);
    expect(limited.reconciliation.extra.map((o) => o.tag).sort()).toEqual(["DSF-01", "VEX-09"]);
    expect(
      limited.reconciliation.missing
        .flatMap((m) => m.listings)
        .some((l) => l.workPackageIds.includes(t.wp.DES)),
    ).toBe(false);
    // It may read the drawing of its package, never the other one.
    expect((await recordTagReading(t.limited.db, t.docs.drawingDes, "auto")).ok).toBe(false);
    expect(
      code(
        await t.limited.db.rpc("record_tag_reading", {
          p_document_id: t.docs.drawingDes,
          p_pattern_id: limited.pattern?.id ?? "",
          p_mode: "auto",
          p_engine: "test",
          p_pages: [{ page: 1, source: "text_layer", reason: null }] as never,
          p_occurrences: [] as never,
        }),
      ),
    ).toBe("42501");

    // The design office that produces the drawing reads none of R21 and records nothing.
    for (const table of ["tag_pattern", "tag_reading", "tag_occurrence"] as const)
      expect(await rows(t.office.db, table)).toEqual([]);
    const office = await tagOverview(t.office.db, t.projectId);
    expect(office.external).toBe(true);
    expect(office.drawings).toEqual([]);
    expect(office.reconciliation.counts.occurrences).toBe(0);
    expect(
      code(
        await t.office.db.rpc("record_tag_reading", {
          p_document_id: t.docs.drawing,
          p_pattern_id: limited.pattern?.id ?? "",
          p_mode: "auto",
          p_engine: "test",
          p_pages: [{ page: 1, source: "text_layer", reason: null }] as never,
          p_occurrences: [] as never,
        }),
      ),
    ).toBe("42501");
  }, 120_000);

  it("keeps every row: no update, no delete", async () => {
    const reading = (await rows(t.owner.db, "tag_reading"))[0];
    expect(reading).toBeDefined();
    const updated = await t.owner.db
      .from("tag_reading")
      .update({ mode: "ocr" })
      .eq("id", reading?.id ?? "")
      .select();
    expect(updated.error?.code).toBe("42501");
    const deleted = await t.owner.db
      .from("tag_occurrence")
      .delete()
      .eq("reading_id", reading?.id ?? "")
      .select();
    expect(deleted.error?.code).toBe("42501");
    expect((await rows(t.owner.db, "tag_reading")).length).toBeGreaterThan(0);
  });
});
