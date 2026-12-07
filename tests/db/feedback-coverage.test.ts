import { beforeAll, describe, expect, it } from "vitest";
import { createAudit, readAudits } from "@/lib/sampled-audit/sampled-audit.server";
import { TAG_ENGINE } from "@/lib/tags/read.server";
import { type Db, newUser, serviceClient } from "./helpers";
import { must } from "./register-setup";
import { cite, enterZones, type SmokeProject, smokeProject } from "./smoke-setup";

// Continuous improvement (ROADMAP.md): feedback on the results that had no button, after the 1.2
// audit (2026-12-06). Stored results: a model's proposal of a calculation-note item (R19), a
// reading of a drawing's tags (R21). Computed results: an item of the smoke control
// reconciliation (R27), reported with what was displayed. Precedence (R18) and calibrated
// durations (R40) are tested beside their own fixtures (precedence.test.ts,
// duration-calibration.test.ts). Every refusal is the same 42501.

const code = (r: { error: { code?: string } | null }) => r.error?.code;
const DENIED = "42501";
let t: SmokeProject;
let stranger: Awaited<ReturnType<typeof newUser>>;
let zoneId: string;

const sendStored = (db: Db, kind: "note_item" | "tag_reading", id: string) =>
  db.rpc("send_feedback", { p_subject_kind: kind, p_subject_id: id, p_category: "wrong" });

const sendSmoke = (
  db: Db,
  anchor: string,
  locator: Record<string, string | null>,
  category: "wrong" | "missed" = "wrong",
) =>
  db.rpc("send_item_feedback", {
    p_subject_kind: "smoke_reconciliation_item",
    p_anchor_id: anchor,
    p_locator: locator,
    p_category: category,
  });

const population = async () =>
  must(
    serviceClient().rpc("audit_population", {
      p_project_id: t.projectId,
      p_period_start: "2000-01-01T00:00:00Z",
      p_period_end: "2100-01-01T00:00:00Z",
    }),
  );

beforeAll(async () => {
  [t, stranger] = await Promise.all([smokeProject(), newUser()]);
  await enterZones(t.owner.db, t.docs.note, ["ZD-1"]);
  zoneId = (
    await must(
      t.owner.db
        .from("smoke_zone")
        .select("id")
        .eq("document_id", t.docs.note)
        .eq("zone", "ZD-1")
        .single(),
    )
  ).id;
});

describe("feedback on a calculation-note item the model proposed (R19)", () => {
  it("takes it on the model's proposal only, from our accounts, and draws the proposal", async () => {
    const { fragmentId, passage } = await cite(t.owner.db, t.docs.note, "Zone ZD-1 : ventilateur");
    const propose = (origin: "llm" | "manual") =>
      must(
        t.owner.db.rpc("propose_note_item", {
          p_document_id: t.docs.note,
          p_quantity: "Fabricated quantity",
          p_value: "1",
          p_unit: "",
          p_inputs: [],
          p_fragment_id: fragmentId,
          p_passage: passage,
          p_origin: origin,
          ...(origin === "llm" && { p_model: "fabricated-model", p_prompt_version: "inventory-2" }),
        }),
      );
    const proposal = await propose("llm");
    const manual = await propose("manual");
    // A person's decision copies the model's origin: it is not the model's result.
    const decided = await must(
      t.owner.db.rpc("decide_note_item", { p_revises_id: proposal, p_status: "validated" }),
    );
    const sent = await must(sendStored(t.owner.db, "note_item", proposal));
    expect(code(await sendStored(t.owner.db, "note_item", decided))).toBe(DENIED);
    expect(code(await sendStored(t.owner.db, "note_item", manual))).toBe(DENIED);
    // The limited account reads the note of its package; the design office and a stranger do not
    // send (an external account sends no feedback at all).
    await must(sendStored(t.limited.db, "note_item", proposal));
    expect(code(await sendStored(t.office.db, "note_item", proposal))).toBe(DENIED);
    expect(code(await sendStored(stranger.db, "note_item", proposal))).toBe(DENIED);
    const row = await must(
      t.owner.db
        .from("feedback")
        .select("subject_key, subject_version, validation_kind")
        .eq("id", sent)
        .single(),
    );
    expect(row).toEqual({
      subject_key: "note_inventory",
      subject_version: 2,
      validation_kind: "feature",
    });
    const drawn = (await population()).filter((r) => r.result_kind === "note_item");
    expect(drawn.map((r) => [r.result_id, r.stratum])).toEqual([[proposal, "finding"]]);
  });
});

describe("feedback on a reading of a drawing's tags (R21)", () => {
  it("takes it on the reading, versioned by its engine, drawn as found or not found", async () => {
    const read = (tags: string[]) =>
      must(
        t.owner.db.rpc("record_tag_reading", {
          p_document_id: t.docs.drawing,
          p_pattern_id: t.patternId,
          p_mode: "auto",
          p_engine: TAG_ENGINE,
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
    const found = await read(["VED-11"]);
    const none = await read([]);
    const sent = await must(sendStored(t.owner.db, "tag_reading", none));
    // The limited account reads the drawing of its package; the design office sends nothing.
    await must(sendStored(t.limited.db, "tag_reading", found));
    expect(code(await sendStored(t.office.db, "tag_reading", found))).toBe(DENIED);
    expect(code(await sendStored(stranger.db, "tag_reading", found))).toBe(DENIED);
    const row = await must(
      t.owner.db.from("feedback").select("subject_key, subject_version").eq("id", sent).single(),
    );
    expect(row).toEqual({ subject_key: "tag_reading", subject_version: 1 });
    const drawn = (await population()).filter((r) => r.result_kind === "tag_reading");
    expect(new Map(drawn.map((r) => [r.result_id, r.stratum]))).toEqual(
      new Map([
        [found, "finding"],
        [none, "not_found"],
      ]),
    );
    // Drawn, a reading is reviewed with each tag it recorded and its place (Codex review, PR 42).
    const created = await createAudit(t.owner.db, {
      projectId: t.projectId,
      periodStart: new Date(Date.now() - 3_600_000).toISOString(),
      periodEnd: new Date(Date.now() + 60_000).toISOString(),
    });
    if (!created.ok) throw new Error(`audit refused: ${created.error}`);
    const audit = await readAudits(t.owner.db, t.projectId, created.id);
    if (!audit.allowed || !audit.audit) throw new Error("audit not read");
    const shown = new Map(
      audit.audit.items
        .filter((i) => i.kind === "tag_reading")
        .map((i) => [
          i.tagReading?.occurrences.map((o) => [o.tag, o.page]),
          i.tagReading?.documentId,
        ]),
    );
    expect([...shown]).toEqual(
      expect.arrayContaining([
        [[["VED-11", 1]], t.docs.drawing],
        [[], t.docs.drawing],
      ]),
    );
  });
});

describe("feedback on the smoke control reconciliation (R27, fire safety)", () => {
  it("takes it on a listed item or a whole list, keeps what it named, never on a guess", async () => {
    // A fan of the zone, as the note lists it.
    const id = await must(
      sendSmoke(t.owner.db, t.docs.note, {
        list: "schedules_missing",
        tag: "VED-11",
        zone_id: zoneId,
      }),
    );
    // A list as a whole, for what it missed: on the project.
    await must(
      sendSmoke(
        t.owner.db,
        t.projectId,
        { list: "drawings_missing", tag: null, zone_id: null },
        "missed",
      ),
    );
    // An extra tag shown by the works schedule.
    await must(
      sendSmoke(t.owner.db, t.docs.schedule, {
        list: "schedules_extra",
        tag: "CTA-01",
        zone_id: null,
      }),
    );
    // A tag read on the drawing (the reading above), by the limited account of its package.
    await must(
      sendSmoke(t.limited.db, t.docs.drawing, {
        list: "drawings_extra",
        tag: "VED-11",
        zone_id: null,
      }),
    );
    const row = await must(
      t.owner.db
        .from("feedback")
        .select("subject_kind, subject_id, subject_key, subject_version, detail")
        .eq("id", id)
        .single(),
    );
    expect(row).toEqual({
      subject_kind: "smoke_reconciliation_item",
      subject_id: t.docs.note,
      subject_key: "smoke_reconciliation",
      subject_version: 1,
      detail: {
        list: "schedules_missing",
        tag: "VED-11",
        zone_id: zoneId,
        anchor_id: t.docs.note,
      },
    });
    const refused = [
      // A tag the zone does not name, a zone of another document, a zone without a tag.
      sendSmoke(t.owner.db, t.docs.note, {
        list: "schedules_missing",
        tag: "VED-21",
        zone_id: zoneId,
      }),
      sendSmoke(t.owner.db, t.docs.drawing, {
        list: "drawings_missing",
        tag: "VED-11",
        zone_id: zoneId,
      }),
      sendSmoke(t.owner.db, t.projectId, { list: "drawings_missing", tag: null, zone_id: zoneId }),
      // An item of the note without its zone; an extra with a zone; a drawing's extra on a piece
      // that is not that drawing, or a tag that drawing does not show.
      sendSmoke(t.owner.db, t.docs.note, { list: "not_sought", tag: "VED-11", zone_id: null }),
      sendSmoke(t.owner.db, t.docs.drawing, {
        list: "drawings_extra",
        tag: "VED-11",
        zone_id: zoneId,
      }),
      sendSmoke(t.owner.db, t.docs.cctp, { list: "drawings_extra", tag: "VED-11", zone_id: null }),
      sendSmoke(t.owner.db, t.docs.drawing, {
        list: "drawings_extra",
        tag: "Free text",
        zone_id: null,
      }),
      // A list that does not exist (items found are never listed), a malformed tag or zone.
      sendSmoke(t.owner.db, t.docs.note, { list: "schedules_found", tag: "VED-11", zone_id: null }),
      sendSmoke(t.owner.db, t.docs.note, { list: "not_sought", tag: "<b>", zone_id: null }),
      sendSmoke(t.owner.db, t.docs.note, { list: "not_sought", tag: "VED-11", zone_id: "x" }),
      // Accounts that do not read the project, or send no feedback.
      sendSmoke(stranger.db, t.docs.note, { list: "not_sought", tag: "VED-11", zone_id: null }),
      sendSmoke(stranger.db, t.projectId, { list: "not_sought", tag: null, zone_id: null }),
      sendSmoke(t.office.db, t.docs.drawing, {
        list: "drawings_extra",
        tag: "VED-51",
        zone_id: null,
      }),
      // The stored path takes no computed result.
      t.owner.db.rpc("send_feedback", {
        p_subject_kind: "smoke_reconciliation_item",
        p_subject_id: t.docs.note,
        p_category: "wrong",
      }),
    ];
    for (const r of await Promise.all(refused)) expect(code(r)).toBe(DENIED);
    // A document the caller does not read gets the same refusal as one that does not exist.
    for (const anchor of [t.docs.noteCvc, crypto.randomUUID()]) {
      const r = await sendSmoke(t.limited.db, anchor, {
        list: "schedules_extra",
        tag: "VED-11",
        zone_id: null,
      });
      expect([code(r), r.error?.message]).toEqual([DENIED, "result not found"]);
    }
    // Not drawn in the sampled audit: computed when read, nothing a seed can draw again.
    expect((await population()).some((r) => r.result_kind === "smoke_reconciliation_item")).toBe(
      false,
    );
  });
});
