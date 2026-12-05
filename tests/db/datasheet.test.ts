import { beforeAll, describe, expect, it } from "vitest";
import { fireSafetyOf, pairToCheck, runComparison } from "@/lib/datasheet/compare.server";
import { SimulatedModel } from "@/lib/llm";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { DS_REQUIREMENTS } from "../fixtures/datasheets";
import { addExternal, ok } from "./access-setup";
import { datasheet, file, writeRequirement } from "./datasheet-setup";
import { type Db, newUser, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R22: a datasheet compared with the contract. The database keeps only rows whose citations it
// can check again, whatever the write path; an external party reads nothing of a comparison and a
// limited account only those of its work packages; a row takes feedback, enters the sampled
// audit, and a quantified pair becomes a check. Fabricated corpus of the R22 bench.

type Team = {
  owner: Awaited<ReturnType<typeof newUser>>;
  limited: Awaited<ReturnType<typeof newUser>>;
  office: Awaited<ReturnType<typeof newUser>>;
  projectId: string;
  wp: { CVC: string; DES: string };
  docs: { cctp: string; old: string; cta: string; ved: string };
  /** The version of each requirement the bench names, as the test wrote it last. */
  versions: Record<string, string>;
  requirements: Record<string, string>;
};
let t: Team;

beforeAll(async () => {
  const [owner, limited, office] = await Promise.all([newUser(), newUser(), newUser()]);
  const { id: projectId } = await must(
    owner.db.from("project").insert({ name: "Datasheets" }).select("id").single(),
  );
  const wp = {
    CVC: await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CVC",
        p_name: "CVC",
        p_trade: "hvac",
      }),
    ),
    DES: await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "DES",
        p_name: "Désenfumage",
        p_trade: "smoke_control",
      }),
    ),
  };
  const piece = async (name: string) => {
    const r = await importSpecificationFile(owner.db, projectId, file(name));
    if (!r.ok) throw new Error(r.error);
    return r.documentId;
  };
  const cctp = await piece("datasheet-cctp.docx");
  const old = await piece("datasheet-cctp-old.docx");
  await must(
    owner.db.rpc("record_baseline_entry", {
      p_document_id: old,
      p_in_baseline: false,
      p_effective_on: null as unknown as string,
    }),
  );
  const versions: Record<string, string> = {};
  const requirements: Record<string, string> = {};
  for (const key of ["R01", "R02", "R03", "R04", "R05", "R08", "R18", "R20", "R21"]) {
    const r = await writeRequirement(owner.db, key === "R21" ? old : cctp, key, wp);
    versions[key] = r.version;
    requirements[key] = r.requirement;
  }
  const cta = await datasheet(
    owner.db,
    projectId,
    "FT-CVC-CTA-01",
    wp.CVC,
    "datasheet-cta-01.docx",
  );
  const ved = await datasheet(
    owner.db,
    projectId,
    "FT-DES-VED-01",
    wp.DES,
    "datasheet-ved-01.docx",
  );

  const internal = await must(
    owner.db.from("party").select("id").eq("project_id", projectId).eq("kind", "internal").single(),
  );
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal.id,
      p_email: limited.email,
      p_work_package_ids: [wp.DES],
    }),
  );
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: limited.email,
      p_role: "checker",
    }),
  );
  const officeParty = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Fictif" }),
  );
  await addExternal(owner.db, officeParty, office.email, [wp.CVC, wp.DES]);
  t = {
    owner,
    limited,
    office,
    projectId,
    wp,
    docs: { cctp, old, cta, ved },
    versions,
    requirements,
  };
}, 180_000);

const rowsOf = async (db: Db, document: string) => {
  const comparisons = await must(
    db
      .from("datasheet_comparison")
      .select("id, outcome")
      .eq("document_id", document)
      .order("seq", { ascending: false }),
  );
  const latest = comparisons[0];
  if (!latest) return { comparison: null, rows: [] };
  const rows = await must(
    db.from("datasheet_row").select("*").eq("comparison_id", latest.id).order("ordinal"),
  );
  return { comparison: latest, rows };
};

describe("datasheet comparison (R22)", () => {
  it("records only rows whose citations hold, against the baseline in force", async () => {
    const result = await runComparison(t.owner.db, new SimulatedModel(), t.docs.cta);
    expect(result.error).toBeNull();
    expect(result.outcome).toBe("compared");
    const { rows } = await rowsOf(t.owner.db, t.docs.cta);
    const fragments = await must(
      t.owner.db.from("fragment").select("id, text").eq("document_id", t.docs.cta),
    );
    for (const r of rows.filter((x) => x.fragment_id)) {
      const f = fragments.find((x) => x.id === r.fragment_id);
      expect(f?.text, r.passage ?? "").toContain(r.passage);
    }
    const flow = rows.find((r) => r.requirement_id === t.requirements.R01);
    expect(flow).toMatchObject({ kind: "pair", value: "3 000", flag: "gap" });
    // Proposed only, rejected after validation, of the smoke control package, out of the baseline.
    for (const decoy of ["R02", "R04", "R20", "R21"])
      expect(rows.map((r) => r.requirement_id)).not.toContain(t.requirements[decoy]);
  });

  it("refuses a forged row whatever the write path", async () => {
    const fragment = await must(
      t.owner.db
        .from("fragment")
        .select("id, text")
        .eq("document_id", t.docs.cta)
        .like("text", "%3 000 m³/h%")
        .single(),
    );
    const vedFragment = await must(
      t.owner.db
        .from("fragment")
        .select("id, text")
        .eq("document_id", t.docs.ved)
        .limit(1)
        .single(),
    );
    const line = "Débit d'air soufflé nominal de la centrale : 3 000 m³/h.";
    const requirement = (key: string) => ({
      requirement_version_id: t.versions[key],
      requirement_passage: DS_REQUIREMENTS.find((r) => r.key === key)?.passage,
    });
    const pair = (over: Record<string, unknown>) => ({
      kind: "pair",
      fragment_id: fragment.id,
      passage: line,
      value: "3 000",
      unit: "m³/h",
      ...requirement("R01"),
      flag: "gap",
      ...over,
    });
    const record = (rows: unknown[], outcome: "compared" | "nothing_found" = "compared") =>
      t.owner.db.rpc("record_datasheet_comparison", {
        p_document_id: t.docs.cta,
        p_outcome: outcome,
        p_requirement_count: 1,
        p_removed: 0,
        p_model: "forged",
        p_prompt_version: "datasheet-1",
        p_rows: rows as never,
      });
    expect((await record([pair({})])).error).toBeNull();
    const forged: [string, Record<string, unknown>][] = [
      ["a near-substring", { passage: line.replace("3 000", "3 100") }],
      ["a passage too short", { passage: "3 000 m³/h", value: "3 000" }],
      [
        "a fragment of another datasheet",
        { fragment_id: vedFragment.id, passage: vedFragment.text },
      ],
      ["a value not written", { value: "3 200" }],
      ["a unit outside the list", { unit: "m³" }],
      ["the tail of a grouped number", { value: "000" }],
      ["a unit not written next to the value", { unit: "kW" }],
      ["a flag the bound does not give", { flag: "within" }],
      ["a pair to compare that the bound settles", { flag: "to_compare" }],
      ["a proposed requirement", requirement("R02")],
      ["a requirement rejected after validation", requirement("R04")],
      ["a requirement of another work package", requirement("R20")],
      ["a requirement out of the baseline", requirement("R21")],
      [
        "a passage beside the requirement's",
        { requirement_passage: "débit d'air neuf soufflé par la centrale CTA-02" },
      ],
    ];
    for (const [name, over] of forged) {
      const { error } = await record([pair(over)]);
      expect(error?.code, name).toBe("23514");
    }
    expect((await record([])).error?.code).toBe("22023");
    const unknownPrompt = await t.owner.db.rpc("record_datasheet_comparison", {
      p_document_id: t.docs.cta,
      p_outcome: "compared",
      p_requirement_count: 1,
      p_removed: 0,
      p_model: "forged",
      p_prompt_version: "datasheet-9",
      p_rows: [pair({})] as never,
    });
    expect(unknownPrompt.error?.code).toBe("22023");
    expect((await record([pair({})], "nothing_found")).error?.code).toBe("22023");
    // Insert-only, and never written past the function.
    const { rows } = await rowsOf(t.owner.db, t.docs.cta);
    const row = rows[0];
    if (!row) throw new Error("no row");
    expect(
      (await t.owner.db.from("datasheet_row").update({ flag: "within" }).eq("id", row.id)).error,
    ).not.toBeNull();
    expect(
      (
        await t.owner.db
          .from("datasheet_row")
          .insert({ ...row, id: undefined, ordinal: 99 } as never)
      ).error,
    ).not.toBeNull();
  });

  it("shows an external party nothing and a limited account its work packages only", async () => {
    expect((await runComparison(t.owner.db, new SimulatedModel(), t.docs.ved)).error).toBeNull();
    for (const table of ["datasheet_comparison", "datasheet_row"] as const)
      expect(await must(t.office.db.from(table).select("id"))).toEqual([]);
    const byOffice = await t.office.db.rpc("record_datasheet_comparison", {
      p_document_id: t.docs.cta,
      p_outcome: "nothing_found",
      p_requirement_count: 0,
      p_removed: 0,
      p_model: "x",
      p_prompt_version: "datasheet-1",
      p_rows: [],
    });
    expect(byOffice.error?.code).toBe("42501");

    expect((await rowsOf(t.limited.db, t.docs.cta)).comparison).toBeNull();
    const ved = await rowsOf(t.limited.db, t.docs.ved);
    expect(ved.comparison?.outcome).toBe("compared");
    expect(ved.rows.length).toBe((await rowsOf(t.owner.db, t.docs.ved)).rows.length);
    await expect(runComparison(t.limited.db, new SimulatedModel(), t.docs.cta)).rejects.toThrow();
    expect((await runComparison(t.limited.db, new SimulatedModel(), t.docs.ved)).error).toBeNull();
  });

  it("takes feedback on a row and puts the rows in the sampled audit", async () => {
    const { rows } = await rowsOf(t.owner.db, t.docs.cta);
    const gap = rows.find((r) => r.flag === "gap");
    if (!gap) throw new Error("no gap");
    expect(
      (
        await t.owner.db.rpc("send_feedback", {
          p_subject_kind: "datasheet_row",
          p_subject_id: gap.id,
          p_category: "wrong",
        })
      ).error,
    ).toBeNull();
    const feedback = await must(
      t.owner.db.from("feedback").select("subject_key, subject_version").eq("subject_id", gap.id),
    );
    expect(feedback).toEqual([{ subject_key: "datasheet_comparison", subject_version: 1 }]);
    const population = await must(
      serviceClient().rpc("audit_population", {
        p_project_id: t.projectId,
        p_period_start: new Date(Date.now() - 3_600_000).toISOString(),
        p_period_end: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    );
    expect(population.find((p) => p.result_id === gap.id)).toMatchObject({
      result_kind: "datasheet_row",
      subject_key: "datasheet_comparison",
      stratum: "finding",
    });
  });

  it("turns a quantified pair into a check with the stated value proposed", async () => {
    const deliverable = await must(
      t.owner.db.rpc("create_deliverable", { p_project_id: t.projectId, p_title: "Note CTA" }),
    );
    await ok(
      t.owner.db.rpc("set_work_package", {
        p_table: "deliverable",
        p_row_id: deliverable,
        p_work_package_id: t.wp.CVC,
      }),
    );
    const { rows } = await rowsOf(t.owner.db, t.docs.cta);
    const flow = rows.find((r) => r.requirement_id === t.requirements.R01);
    if (!flow) throw new Error("no pair");
    const made = await pairToCheck(t.owner.db, flow.id, deliverable, "CTA-01");
    expect(made.error).toBeNull();
    const check = await must(
      t.owner.db
        .from("rule_check")
        .select("rule, requirement_id")
        .eq("id", made.checkId as string)
        .single(),
    );
    expect(check).toEqual({ rule: "threshold", requirement_id: t.requirements.R01 });
    const inputs = await must(
      t.owner.db
        .from("check_input")
        .select("name, value, unit, status, source")
        .eq("check_id", made.checkId as string),
    );
    expect(inputs).toEqual([
      { name: "value", value: "3 000", unit: "m³/h", status: "proposed", source: "passage" },
    ]);
    const unquantified = rows.find((r) => r.kind !== "pair");
    if (unquantified)
      expect((await pairToCheck(t.owner.db, unquantified.id, deliverable, "x")).error).toEqual({
        code: "AR001",
      });
  });
});

describe("fire and smoke dampers outside smoke control (R28)", () => {
  it("reads a damper datasheet of any package as fire safety, unless a person marks it otherwise", async () => {
    // The smoke damper's datasheet, filed under the HVAC package this time.
    const damper = await datasheet(
      t.owner.db,
      t.projectId,
      "FT-CVC-VDS-02",
      t.wp.CVC,
      "datasheet-vds-01.docx",
    );
    const entryOf = async (document: string) =>
      (
        await must(
          t.owner.db.from("document").select("register_entry_id").eq("id", document).single(),
        )
      ).register_entry_id as string;
    const reasons = async () => {
      const read = await fireSafetyOf(t.owner.db, t.projectId, [damper, t.docs.cta, t.docs.ved]);
      return [damper, t.docs.cta, t.docs.ved].map((d) => read.get(d)?.reason ?? null);
    };
    expect(await reasons()).toEqual(["term", null, "package"]);

    const mark = (db: Db, entry: string, equipment: boolean | null) =>
      db.rpc("set_fire_safety_equipment", {
        p_entry_id: entry,
        p_equipment: equipment as boolean,
      });
    const damperEntry = await entryOf(damper);
    const ctaEntry = await entryOf(t.docs.cta);
    // A design office marks nothing, nor does a limited account outside its packages.
    expect((await mark(t.office.db, damperEntry, false)).error?.code).toBe("42501");
    expect((await mark(t.limited.db, damperEntry, false)).error).not.toBeNull();
    // A person decides either way; null gives the datasheet back to the reading of its terms.
    expect((await mark(t.owner.db, damperEntry, false)).error).toBeNull();
    expect((await mark(t.owner.db, ctaEntry, true)).error).toBeNull();
    expect(await reasons()).toEqual([null, "person", "package"]);
    // The smoke control package decides whatever a person marks.
    expect((await mark(t.owner.db, await entryOf(t.docs.ved), false)).error).toBeNull();
    expect((await mark(t.owner.db, damperEntry, null)).error).toBeNull();
    expect(await reasons()).toEqual(["term", "person", "package"]);
    // Only a datasheet is marked.
    const note = await must(
      t.owner.db
        .from("register_entry")
        .insert({ project_id: t.projectId, code: "NDC-CVC-09", title: "Note", kind: "calculation_note" })
        .select("id")
        .single(),
    );
    expect((await mark(t.owner.db, note.id, true)).error).not.toBeNull();

    // Every marking kept, in the audit chain; never changed or removed; the office reads none.
    const rows = await must(
      t.owner.db.from("datasheet_fire_safety").select("id, equipment").eq("entry_id", damperEntry),
    );
    expect(rows.map((r) => r.equipment).sort()).toEqual([false, null].sort());
    const first = rows[0]?.id as string;
    const service = serviceClient();
    expect(
      (await service.from("datasheet_fire_safety").update({ equipment: true }).eq("id", first))
        .error,
    ).not.toBeNull();
    expect(
      (await service.from("datasheet_fire_safety").delete().eq("id", first)).error,
    ).not.toBeNull();
    expect(await must(t.office.db.from("datasheet_fire_safety").select("id"))).toEqual([]);
  });
});
