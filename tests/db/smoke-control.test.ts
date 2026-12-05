// R27 (Done when): on the fabricated smoke control note, each smoke control check flags its planted
// gap, proved by Lean, while the value without a gap is never shown and is counted as "not shown:
// fire safety rule not validated"; the reconciliation of zones, fans and devices lists each planted
// missing or extra item with its source and counts each list by its length; the drawings are
// compared only once the tag reading has read tags; the full statement in the export, in English
// and French; what each account may do and read (R11).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import type { RuleId } from "@/lib/checks/rules";
import { runCheck } from "@/lib/checks/run.server";
import { importExecutionFile } from "@/lib/execution/import.server";
import { buildResponseSheet } from "@/lib/export.server";
import { smokeOverview } from "@/lib/smoke/smoke.server";
import { SMOKE_NOTE } from "../fixtures/smoke";
import { ok } from "./checks-setup";
import { type Db, ownerSql, serviceClient } from "./helpers";
import { event } from "./register-setup";
import { cite, enterZones, readZoneDrawing, type SmokeProject, smokeProject } from "./smoke-setup";

let t: SmokeProject;
let db: Db;
let deliverable: string;

beforeAll(async () => {
  t = await smokeProject();
  db = t.owner.db;
  deliverable = ok(
    await db.rpc("create_deliverable", {
      p_project_id: t.projectId,
      p_title: "Fabricated smoke control note",
      p_work_package_id: t.wp.DES,
    }),
  );
}, 300_000);

/** A requirement of the fabricated specification, validated by a person. */
async function requirement(
  passage: string,
  q:
    | {
        kind: "volume_flow" | "ratio" | "velocity" | "pressure";
        comparator: "ge" | "le";
        threshold: string;
        unit: string;
      }
    | { required: string[]; scales: string[][] },
) {
  const source = await cite(db, t.docs.cctp, passage);
  const proposed = ok(
    await db.rpc("propose_requirement", {
      p_fragment_id: source.fragmentId,
      p_text: `Fabricated: ${passage}`,
      p_passage: passage,
      p_origin: "human",
    }),
  );
  ok(
    "required" in q
      ? await db.rpc("decide_class_requirement", {
          p_revises_id: proposed,
          p_text: `Fabricated: ${passage}`,
          p_passage: passage,
          p_required: q.required,
          p_scales: q.scales,
        })
      : await db.rpc("decide_requirement", {
          p_revises_id: proposed,
          p_status: "validated",
          p_text: `Fabricated: ${passage}`,
          p_passage: passage,
          p_quantity_kind: q.kind,
          p_comparator: q.comparator,
          p_threshold: q.threshold,
          p_unit: q.unit,
        }),
  );
  return ok(
    await db.from("requirement_version").select("requirement_id").eq("id", proposed).single(),
  ).requirement_id;
}

/** A check of `object` whose every input is cited from the note and validated by a person. */
async function check(
  rule: RuleId,
  requirementId: string,
  object: string,
  inputs: Record<string, { value?: [string, string]; label?: string; passage: string }>,
) {
  const id = ok(
    await db.rpc("create_check", {
      p_deliverable_id: deliverable,
      p_requirement_id: requirementId,
      p_rule: rule,
      p_object_label: object,
    }),
  );
  for (const [name, input] of Object.entries(inputs)) {
    const source = await cite(db, t.docs.note, input.passage);
    const entered = ok(
      input.label
        ? await db.rpc("enter_check_label", {
            p_check_id: id,
            p_name: name,
            p_label: input.label,
            p_source: "passage",
            p_fragment_id: source.fragmentId,
            p_passage: source.passage,
          })
        : await db.rpc("enter_check_input", {
            p_check_id: id,
            p_name: name,
            p_value: input.value?.[0] ?? "",
            p_unit: input.value?.[1] ?? "",
            p_source: "passage",
            p_fragment_id: source.fragmentId,
            p_passage: source.passage,
          }),
    );
    ok(await db.rpc("decide_check_input", { p_revises_id: entered, p_status: "validated" }));
  }
  const outcome = await runCheck(db, serviceClient(), t.owner.userId, id);
  if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.message}`);
  return ok(
    await db
      .from("displayed_check_result")
      .select("*")
      .eq("check_id", id)
      .eq("is_current", true)
      .single(),
  );
}

const v = (value: string, unit: string, passage = `${value} ${unit}`) => ({
  value: [value, unit] as [string, string],
  passage,
});

describe("smoke control checks on the fabricated note (R27)", () => {
  // Each case: the check with its planted gap, then the same check on a value without a gap.
  const cases = () => [
    {
      name: "extraction flow",
      rule: "smoke_threshold" as const,
      requirement: () =>
        requirement("extraction d'au moins 9300 m3/h", {
          kind: "volume_flow",
          comparator: "ge",
          threshold: "9300",
          unit: "m3/h",
        }),
      gap: ["Zone ZD-1", { value: v("8400", "m3/h") }],
      none: ["Zone ZD-2", { value: v("9900", "m3/h") }],
    },
    {
      name: "make-up air against extraction",
      rule: "smoke_ratio_min" as const,
      requirement: () =>
        requirement("amenée d'air d'au moins 53 %", {
          kind: "ratio",
          comparator: "ge",
          threshold: "53",
          unit: "%",
        }),
      gap: ["Zone ZD-1", { numerator: v("4200", "m3/h"), denominator: v("8400", "m3/h") }],
      none: ["Zone ZD-2", { numerator: v("5600", "m3/h"), denominator: v("9900", "m3/h") }],
    },
    {
      name: "velocity at an opening",
      rule: "smoke_opening_velocity" as const,
      requirement: () =>
        requirement("vitesse au plus 4,3 m/s", {
          kind: "velocity",
          comparator: "le",
          threshold: "4,3",
          unit: "m/s",
        }),
      gap: ["Opening OAA-21", { flow: v("5600", "m3/h"), area: v("0,35", "m2") }],
      none: ["Opening OAA-11", { flow: v("4200", "m3/h"), area: v("0,3", "m2") }],
    },
    {
      name: "fan class",
      rule: "smoke_class_match" as const,
      requirement: () =>
        requirement("ventilateurs de classe TF-3", {
          required: ["TF-3"],
          scales: [["TF-1", "TF-2", "TF-3", "TF-4"]],
        }),
      gap: ["Fan VED-11", { "stated_class.1": { label: "TF-2", passage: "VED-11 : TF-2" } }],
      none: ["Fan VED-21", { "stated_class.1": { label: "TF-4", passage: "VED-21 : TF-4" } }],
    },
    {
      name: "damper class",
      rule: "smoke_class_match" as const,
      requirement: () =>
        requirement("volets de classe VK-C", {
          required: ["VK-C"],
          scales: [["VK-A", "VK-B", "VK-C"]],
        }),
      gap: ["Damper VDF-11", { "stated_class.1": { label: "VK-B", passage: "VDF-11 : VK-B" } }],
      none: ["Damper VDF-21", { "stated_class.1": { label: "VK-C", passage: "VDF-21 : VK-C" } }],
    },
    {
      name: "pressure differential",
      rule: "smoke_threshold" as const,
      requirement: () =>
        requirement("différence de pression d'au moins 37 Pa", {
          kind: "pressure",
          comparator: "ge",
          threshold: "37",
          unit: "Pa",
        }),
      gap: ["Stair ES-1", { value: v("31", "Pa") }],
      none: ["Lobby SA-1", { value: v("42", "Pa") }],
    },
  ];

  it("flags each planted gap as a possible gap proved by Lean, and never shows a result without one", async () => {
    const states: string[] = [];
    for (const c of cases()) {
      const requirementId = await c.requirement();
      const [gapObject, gapInputs] = c.gap as [string, Parameters<typeof check>[3]];
      const gap = await check(c.rule, requirementId, gapObject, gapInputs);
      expect([c.name, gap.displayed_state, gap.assurance, gap.indicative]).toEqual([
        c.name,
        "possible_gap",
        "formal_proof",
        true,
      ]);
      // Lean proves the violation: the planted gap is refuted, not merely computed.
      expect(gap.proof).toMatchObject({ status: "refuted" });
      const [noneObject, noneInputs] = c.none as [string, Parameters<typeof check>[3]];
      const none = await check(c.rule, requirementId, noneObject, noneInputs);
      expect([c.name, none.displayed_state]).toEqual([c.name, "not_shown_fire_safety"]);
      // Nothing that would tell a reader the result found no gap.
      expect([
        none.value_num,
        none.certificate,
        none.engine_output,
        none.proof,
        none.snapshot,
      ]).toEqual([null, null, null, null, null]);
      states.push(gap.displayed_state as string, none.displayed_state as string);
    }
    // Counted, as the checks screen counts them: six possible gaps, six not shown.
    const shown = ok(
      await db
        .from("displayed_check_result")
        .select("displayed_state")
        .eq("project_id", t.projectId)
        .eq("is_current", true),
    ).map((r) => r.displayed_state);
    expect(shown.filter((s) => s === "possible_gap")).toHaveLength(6);
    expect(shown.filter((s) => s === "not_shown_fire_safety")).toHaveLength(6);
    expect(shown).not.toContain("satisfied");
    expect(states).toHaveLength(12);
  }, 300_000);

  it.each(["en", "fr"] as const)(
    "repeats the fire safety statement in full in the export and shows no result without a gap (%s)",
    async (locale) => {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load((await buildResponseSheet(db, t.projectId, locale)) as never);
      const sheet = workbook.getWorksheet(translate(locale, "export.checksSheet"));
      if (!sheet) throw new Error("no sheet of checks");
      const cells: string[] = [];
      sheet.eachRow((row) =>
        cells.push(...(row.values as unknown[]).slice(1).map((c) => String(c ?? ""))),
      );
      expect(cells).toContain(translate(locale, "checks.fireSafetyLine"));
      expect(cells).toContain(translate(locale, "validation.fireSafety"));
      expect(cells).toContain(translate(locale, "checks.states.not_shown_fire_safety"));
      expect(cells).not.toContain(translate(locale, "checks.states.satisfied"));
      for (const cell of cells) expect(findBannedWords(cell), cell).toEqual([]);
    },
  );
});

describe("reconciliation of zones, fans and devices (R27)", () => {
  // The screen orders zones by name; the fixture lists them as the note does.
  const byTag = (a: { tag: string }, b: { tag: string }) => a.tag.localeCompare(b.tag);
  const sorted = <T extends { tag: string }>(xs: readonly T[]) => [...xs].sort(byTag);
  const line = (i: { zone: string; kind: string; tag: string }) => ({
    zone: i.zone,
    kind: i.kind,
    tag: i.tag,
  });
  const e = SMOKE_NOTE.expected;

  it("compares nothing with the drawings before the tag reading has read tags", async () => {
    await enterZones(db, t.docs.note);
    const o = await smokeOverview(db, t.projectId, true);
    expect(o.zones.map((z) => z.zone)).toEqual(["ES-1", "ZD-1", "ZD-2"]);
    const r = o.reconciliation;
    expect(r?.counts.drawings).toMatchObject({ on: false, drawings: 1, read: 0, missing: 0 });
    expect([r?.drawings.missing, r?.drawings.extra]).toEqual([[], []]);
    expect(r?.drawings.notRead.map((d) => d.documentId)).toEqual([t.docs.drawing]);
    // A reading that read no tag does not turn the drawings on.
    await readZoneDrawing(db, t, []);
    const empty = (await smokeOverview(db, t.projectId, true)).reconciliation;
    expect(empty?.counts.drawings).toMatchObject({ on: false, read: 1, occurrences: 0 });
    expect(empty?.schedules.missing.map(line).sort(byTag)).toEqual(sorted(e.schedules.missing));
  });

  it("keeps the drawings off by default, even with tags read: no drawing item, none counted", async () => {
    await readZoneDrawing(db, t, SMOKE_NOTE.drawingTags);
    const r = (await smokeOverview(db, t.projectId)).reconciliation;
    expect(r?.counts.drawings).toMatchObject({
      switchedOn: false,
      on: false,
      drawings: 0,
      occurrences: 0,
      sought: 0,
      missing: 0,
      found: 0,
      extra: 0,
    });
    expect(r?.drawings).toEqual({ missing: [], extra: [], notRead: [], unreadable: [] });
    expect(r?.schedules.missing.map(line).sort(byTag)).toEqual(sorted(e.schedules.missing));
  });

  it("lists each planted missing and extra fan and device with its source, and counts its list", async () => {
    await readZoneDrawing(db, t, SMOKE_NOTE.drawingTags);
    const r = (await smokeOverview(db, t.projectId, true)).reconciliation;
    if (!r) throw new Error("no reconciliation");
    expect(r.schedules.missing.map(line).sort(byTag)).toEqual(sorted(e.schedules.missing));
    expect(r.schedules.extra.map((l) => ({ tag: l.tag, kinds: l.kinds }))).toEqual(
      e.schedules.extra,
    );
    expect(r.drawings.missing.map(line).sort(byTag)).toEqual(sorted(e.drawings.missing));
    expect(r.drawings.extra.map((o) => ({ tag: o.tag, kinds: o.kinds }))).toEqual(e.drawings.extra);
    expect(r.notSought.map(line)).toEqual(e.notSought);
    // Sources: the note's passage of the zone, the DPGF's line, the drawing's page.
    for (const i of [...r.schedules.missing, ...r.drawings.missing]) {
      expect(i.documentId).toBe(t.docs.note);
      const fragment = ok(await db.from("fragment").select("text").eq("id", i.fragmentId).single());
      expect(fragment.text).toContain(i.passage);
      expect(i.passage).toContain(i.zone);
    }
    for (const l of r.schedules.extra)
      expect([l.documentId, l.source]).toEqual([t.docs.dpgf, "dpgf"]);
    for (const o of r.drawings.extra) expect([o.documentId, o.page]).toEqual([t.docs.drawing, 1]);
    const c = r.counts;
    expect(c).toMatchObject({ zones: 3, items: 10, notSought: r.notSought.length });
    expect(c.schedules).toEqual({
      sought: 9,
      missing: r.schedules.missing.length,
      found: 9 - r.schedules.missing.length,
      extra: r.schedules.extra.length,
    });
    expect(c.drawings).toMatchObject({
      switchedOn: true,
      on: true,
      sought: 9,
      missing: r.drawings.missing.length,
      found: 9 - r.drawings.missing.length,
      extra: r.drawings.extra.length,
    });
  });

  it("guards each entry: the note, its passage, the tags; insert-only", async () => {
    const zone = await cite(db, t.docs.note, "Zone ZD-1 : ventilateur");
    const record = (over: Record<string, unknown>) =>
      db.rpc("record_smoke_zone", {
        p_document_id: t.docs.note,
        p_zone: "ZD-9",
        p_fans: ["VED-91"],
        p_devices: [],
        p_fragment_id: zone.fragmentId,
        p_passage: zone.passage,
        ...over,
      } as never);
    const code = async (over: Record<string, unknown>) => (await record(over)).error?.code;
    expect(await code({ p_passage: "Zone ZD-9 : ventilateur" })).toBe("AR071");
    const cvc = ok(
      await db
        .from("fragment")
        .select("id, text")
        .eq("document_id", t.docs.noteCvc)
        .limit(1)
        .single(),
    );
    expect(
      await code({
        p_document_id: t.docs.noteCvc,
        p_fragment_id: cvc.id,
        p_passage: cvc.text.slice(0, 10),
      }),
    ).toBe("AR071");
    expect(await code({ p_fans: ["ved 91"] })).toBe("23514");
    expect(await code({ p_fans: ["VED-91", "VED-91"] })).toBe("23514");
    expect(await code({ p_fans: ["VED-91"], p_devices: ["VED-91"] })).toBe("23514");
    expect(await code({ p_fans: [], p_devices: [] })).toBe("23514");
    expect(await code({ p_withdrawn: true })).toBe("23514");
    // A zone entered again replaces it; withdrawn, it is gone.
    ok(await record({}));
    ok(await record({ p_fans: ["VED-92"] }));
    let zones = (await smokeOverview(db, t.projectId)).zones;
    expect(zones.filter((z) => z.zone === "ZD-9").map((z) => z.fans)).toEqual([["VED-92"]]);
    ok(await record({ p_zone: " zd-9 ", p_withdrawn: true }));
    zones = (await smokeOverview(db, t.projectId)).zones;
    expect(zones.map((z) => z.zone)).toEqual(["ES-1", "ZD-1", "ZD-2"]);
    expect(() => ownerSql("update public.smoke_zone set zone = 'X'")).toThrow();
    expect(() => ownerSql("delete from public.smoke_zone")).toThrow();
  });

  it("lets our account of the package read and enter; a design office reads and enters nothing", async () => {
    const limited = await smokeOverview(t.limited.db, t.projectId);
    expect(limited.canEnter).toBe(true);
    expect(limited.zones.map((z) => z.zone)).toEqual(["ES-1", "ZD-1", "ZD-2"]);
    const office = await smokeOverview(t.office.db, t.projectId);
    expect([office.external, office.canEnter, office.zones, office.reconciliation]).toEqual([
      true,
      false,
      [],
      null,
    ]);
    const rows = await t.office.db.from("smoke_zone").select("id");
    expect(rows.data ?? []).toEqual([]);
    const zone = await cite(db, t.docs.note, "Zone ZD-2 : ventilateur");
    const refused = await t.office.db.rpc("record_smoke_zone", {
      p_document_id: t.docs.note,
      p_zone: "ZD-2",
      p_fans: ["VED-29"],
      p_devices: [],
      p_fragment_id: zone.fragmentId,
      p_passage: zone.passage,
    });
    expect(refused.error?.code).toBe("42501");
    expect(
      (await smokeOverview(db, t.projectId)).zones.find((z) => z.zone === "ZD-2")?.fans,
    ).toEqual(["VED-21"]);
  });
  it("counts the zones of an earlier index of the note, and reconciles only the current one", async () => {
    const returned = await event(t.limited.db, t.entries.note, "verification_returned", {
      reason: "Fabricated: revise the zones",
    });
    if (returned.error) throw new Error(returned.error.message);
    const drafted = await event(db, t.entries.note, "drafted", { index: "B" });
    if (drafted.error) throw new Error(drafted.error.message);
    // The same note at index B, its bytes changed by a trailing byte so it is a new document.
    const bytes = readFileSync(
      fileURLToPath(new URL(`../fixtures/files/${SMOKE_NOTE.file}`, import.meta.url)),
    );
    const imported = await importExecutionFile(
      db,
      t.projectId,
      {
        name: SMOKE_NOTE.file,
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        bytes: new Uint8Array([...bytes, 0]),
      },
      { entryId: t.entries.note, index: "B" },
    );
    if (!imported.ok) throw new Error(`import refused: ${imported.error}`);
    const o = await smokeOverview(db, t.projectId);
    expect(o.notes.map((n) => n.id)).toEqual([imported.documentId]);
    expect([o.zones, o.earlierZones]).toEqual([[], 3]);
    expect(o.reconciliation?.counts).toMatchObject({ zones: 0, items: 0 });
  });
});
