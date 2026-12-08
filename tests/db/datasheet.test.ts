import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import { fireSafetyOf, pairToCheck, runComparison } from "@/lib/datasheet/compare.server";
import { importExecutionFile } from "@/lib/execution/import.server";
import { SimulatedModel } from "@/lib/llm";
import { createAudit, readAudits } from "@/lib/sampled-audit/sampled-audit.server";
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
    const reasons = async () => {
      const read = await fireSafetyOf(t.owner.db, t.projectId, [damper, t.docs.cta, t.docs.ved]);
      return [damper, t.docs.cta, t.docs.ved].map((d) => read.get(d)?.reason ?? null);
    };
    expect(await reasons()).toEqual(["term", null, "package"]);

    const mark = (db: Db, document: string, equipment: boolean | null) =>
      db.rpc("set_fire_safety_equipment", {
        p_document_id: document,
        p_equipment: equipment as boolean,
      });
    // A design office marks nothing, nor does a limited account outside its packages.
    expect((await mark(t.office.db, damper, false)).error?.code).toBe("42501");
    expect((await mark(t.limited.db, damper, false)).error).not.toBeNull();
    // A person decides either way; null gives the datasheet back to the reading of its terms.
    expect((await mark(t.owner.db, damper, false)).error).toBeNull();
    expect((await mark(t.owner.db, t.docs.cta, true)).error).toBeNull();
    expect(await reasons()).toEqual([null, "person", "package"]);
    // The smoke control package decides whatever a person marks.
    expect((await mark(t.owner.db, t.docs.ved, false)).error).toBeNull();
    expect((await mark(t.owner.db, damper, null)).error).toBeNull();
    expect(await reasons()).toEqual(["term", "person", "package"]);
    // Only a datasheet document is marked.
    expect((await mark(t.owner.db, t.docs.cctp, true)).error).not.toBeNull();

    // Every marking kept, in the audit chain; never changed or removed; the office reads none.
    const rows = await must(
      t.owner.db.from("datasheet_fire_safety").select("id, equipment").eq("document_id", damper),
    );
    expect(rows.map((r) => String(r.equipment)).sort()).toEqual(["false", "null"]);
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

  it("keeps a damper's marking to the index it was made on (review S3)", async () => {
    const entry = await must(
      t.owner.db
        .from("register_entry")
        .insert({
          project_id: t.projectId,
          code: "FT-CVC-VDS-03",
          title: "FT-CVC-VDS-03",
          kind: "datasheet",
          work_package_id: t.wp.CVC,
        })
        .select("id")
        .single(),
    );
    // Each index its own bytes (the same file would be the same document): the damper's datasheet
    // with its project tag changed in the text.
    const variant = (index: string) => {
      const files = unzipSync(file("datasheet-vds-01.docx").bytes);
      const xml = strFromU8(files["word/document.xml"] as Uint8Array);
      // A paragraph of its own at the end of the body, so the text differs whatever the runs are.
      files["word/document.xml"] = strToU8(
        xml.replace("</w:body>", `<w:p><w:r><w:t>Indice ${index}.</w:t></w:r></w:p></w:body>`),
      );
      return { name: `datasheet-vds-03${index}.docx`, type: "", bytes: zipSync(files) };
    };
    const importIndex = async (index: string) => {
      await must(
        t.owner.db.rpc("record_index_event", {
          p_entry_id: entry.id,
          p_kind: "drafted",
          p_index: index,
        }),
      );
      const imported = await importExecutionFile(t.owner.db, t.projectId, variant(index), {
        entryId: entry.id,
        index,
      });
      if (!imported.ok) throw new Error(imported.error);
      return imported.documentId;
    };
    const a = await importIndex("A");
    // Index A is returned at its verification; index B is drafted.
    const checker = await newUser();
    await must(
      t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: checker.email,
        p_role: "checker",
      }),
    );
    await must(
      checker.db.rpc("record_index_event", {
        p_entry_id: entry.id,
        p_kind: "verification_returned",
        p_index: "A",
        p_reason: "Reprendre la fiche.",
      }),
    );
    expect(
      (await t.owner.db.rpc("set_fire_safety_equipment", { p_document_id: a, p_equipment: false }))
        .error,
    ).toBeNull();
    const b = await importIndex("B");
    expect(b).not.toBe(a);
    const read = await fireSafetyOf(t.owner.db, t.projectId, [a, b]);
    expect([read.get(a)?.reason ?? null, read.get(b)?.reason ?? null]).toEqual([null, "term"]);
  });

  it("makes a damper pair a smoke control check, and keeps its value within out of the audit", async () => {
    // A project of its own, so that the audit draws every row of the damper's comparison.
    const owner = t.owner;
    const { id: projectId } = await must(
      owner.db.from("project").insert({ name: "Damper in HVAC" }).select("id").single(),
    );
    const cvc = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CVC",
        p_name: "CVC",
        p_trade: "hvac",
      }),
    );
    const cctp = await importSpecificationFile(owner.db, projectId, file("datasheet-cctp.docx"));
    if (!cctp.ok) throw new Error(cctp.error);
    for (const key of ["R31", "R32", "R33", "R34"])
      await writeRequirement(owner.db, cctp.documentId, key, { CVC: cvc, DES: cvc });
    const damper = await datasheet(
      owner.db,
      projectId,
      "FT-CVC-VDS-01",
      cvc,
      "datasheet-vds-01.docx",
    );
    expect((await runComparison(owner.db, new SimulatedModel(), damper)).error).toBeNull();
    const { rows } = await rowsOf(owner.db, damper);
    const within = rows.find((r) => r.flag === "within");
    const pair = rows.find((r) => r.kind === "pair" && r.value !== null);
    if (!within || !pair) throw new Error("no within row or quantified pair");

    const deliverable = await must(
      owner.db.rpc("create_deliverable", {
        p_project_id: projectId,
        p_title: "Note VDS",
        p_work_package_id: cvc,
      }),
    );
    const made = await pairToCheck(owner.db, pair.id, deliverable, "VDS-01");
    expect(made.error).toBeNull();
    const check = await must(
      owner.db
        .from("rule_check")
        .select("rule")
        .eq("id", made.checkId as string)
        .single(),
    );
    expect(check.rule).toBe("smoke_threshold");

    const audit = await createAudit(owner.db, {
      projectId,
      periodStart: new Date(Date.now() - 3_600_000).toISOString(),
      periodEnd: new Date(Date.now() + 60_000).toISOString(),
      sizes: { finding: 100, no_gap: 100, not_found: 100, other: 100 },
    });
    if (!audit.ok) throw new Error(JSON.stringify(audit));
    const read = await readAudits(owner.db, projectId, audit.id);
    if (!read.allowed || !read.audit) throw new Error("no audit");
    const drawn = read.audit.items.filter((i) => i.kind === "datasheet_row");
    const item = drawn.find((i) => i.datasheet?.passage === within.passage);
    expect(item?.datasheet?.flag).toBe("not_shown");
    expect(drawn.some((i) => i.datasheet?.flag === "within")).toBe(false);
  });
});

describe("electrical datasheets (R55)", () => {
  it("compares A, kA, mA, V, kVA and lx as written, and refuses a folded unit or a mega prefix", async () => {
    const owner = t.owner;
    const { id: projectId } = await must(
      owner.db.from("project").insert({ name: "Electrical datasheets" }).select("id").single(),
    );
    const CFO = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CFO",
        p_name: "Courants forts",
        p_trade: "electrical_power",
      }),
    );
    const imported = await importSpecificationFile(
      owner.db,
      projectId,
      file("datasheet-cctp-cfo.docx"),
    );
    if (!imported.ok) throw new Error(imported.error);
    const versions: Record<string, string> = {};
    const requirements: Record<string, string> = {};
    for (const key of ["R37", "R38", "R39", "R40", "R41", "R42", "R43"]) {
      const r = await writeRequirement(owner.db, imported.documentId, key, { CFO });
      versions[key] = r.version;
      requirements[key] = r.requirement;
    }
    const tgbt = await datasheet(
      owner.db,
      projectId,
      "FT-CFO-TGBT-01",
      CFO,
      "datasheet-tgbt-01.docx",
    );
    const baes = await datasheet(
      owner.db,
      projectId,
      "FT-CFO-BAES-01",
      CFO,
      "datasheet-baes-01-en.docx",
    );
    for (const doc of [tgbt, baes])
      expect((await runComparison(owner.db, new SimulatedModel(), doc)).error).toBeNull();
    const shown = async (doc: string) => {
      const { comparison, rows } = await rowsOf(owner.db, doc);
      const prompt = await must(
        owner.db
          .from("datasheet_comparison")
          .select("prompt_version")
          .eq("id", comparison?.id ?? "")
          .single(),
      );
      expect(prompt.prompt_version).toBe("datasheet-5");
      return rows;
    };
    const tgbtRows = await shown(tgbt);
    const by = (rows: typeof tgbtRows, key: string) =>
      rows.find((r) => r.requirement_id === requirements[key]);
    expect(by(tgbtRows, "R37")).toMatchObject({
      kind: "pair",
      value: "15",
      unit: "kA",
      flag: "gap",
    });
    expect(by(tgbtRows, "R38")).toMatchObject({ value: "800", unit: "A", flag: "within" });
    expect(by(tgbtRows, "R39")).toMatchObject({ value: "400", unit: "kVA", flag: "within" });
    // Neither the delivery time ("3 a 4") nor the upstream power in MVA is read as a value.
    for (const r of tgbtRows) expect(r.unit ?? "", r.passage ?? "").not.toMatch(/^(a|MVA|mVA|VA)$/);
    const baesRows = await shown(baes);
    // 0.08 A against at most 50 mA: the database computes the same flag across the multiples.
    expect(by(baesRows, "R43")).toMatchObject({ value: "0.08", unit: "A", flag: "gap" });
    expect(by(baesRows, "R41")).toMatchObject({ value: "3", unit: "lx", flag: "gap" });
    expect(by(baesRows, "R42")).toMatchObject({ value: "230", unit: "V", flag: "within" });

    const line = async (doc: string, text: string) => {
      const f = await must(
        owner.db
          .from("fragment")
          .select("id, text")
          .eq("document_id", doc)
          .like("text", `%${text}%`)
          .single(),
      );
      return { fragment_id: f.id, passage: text };
    };
    const breaking = await line(
      tgbt,
      "Pouvoir de coupure des disjoncteurs de tête du tableau : 15 kA.",
    );
    const pair = (over: Record<string, unknown>) => ({
      kind: "pair",
      ...breaking,
      value: "15",
      unit: "kA",
      requirement_version_id: versions.R37,
      requirement_passage: DS_REQUIREMENTS.find((r) => r.key === "R37")?.passage,
      flag: "gap",
      ...over,
    });
    const record = (rows: unknown[], doc = tgbt) =>
      owner.db.rpc("record_datasheet_comparison", {
        p_document_id: doc,
        p_outcome: "compared",
        p_requirement_count: 1,
        p_removed: 0,
        p_model: "forged",
        p_prompt_version: "datasheet-2",
        p_rows: rows as never,
      });
    expect((await record([pair({})])).error).toBeNull();
    const alone = (
      passage: { fragment_id: string; passage: string },
      value: string,
      unit: string,
    ) => ({
      kind: "no_requirement",
      ...passage,
      value,
      unit,
      requirement_version_id: null,
      requirement_passage: null,
      flag: null,
    });
    const delivery = (await must(owner.db.from("fragment").select("text").eq("document_id", tgbt)))
      .flatMap((f) => f.text.split("\n"))
      .find((l) => / a \d/.test(l));
    const upstream = (await must(owner.db.from("fragment").select("text").eq("document_id", tgbt)))
      .flatMap((f) => f.text.split("\n"))
      .find((l) => l.includes("MVA"));
    const lines = (
      await must(owner.db.from("fragment").select("text").eq("document_id", tgbt))
    ).flatMap((f) => f.text.split("\n"));
    const capitals = lines.find((l) => / A \d/.test(l));
    const station = lines.find((l) => l.includes(" MW"));
    if (!delivery || !upstream || !capitals || !station) throw new Error("decoy lines");
    const capitalsLine = await line(tgbt, capitals);
    const stationLine = await line(tgbt, station);
    const deliveryLine = await line(tgbt, delivery);
    const upstreamLine = await line(tgbt, upstream);
    const deliveryValue = delivery.match(/(\d+) a \d/)?.[1] ?? "";
    const upstreamValue = upstream.match(/(\d+) MVA/)?.[1] ?? "";
    const forged: [string, unknown][] = [
      ["a unit folded to lower case", pair({ unit: "ka" })],
      ["a unit in another case", pair({ unit: "KA" })],
      ["the French word a as amperes", alone(deliveryLine, deliveryValue, "A")],
      ["the French word a as written", alone(deliveryLine, deliveryValue, "a")],
      ["a mega prefix folded to milli", alone(upstreamLine, upstreamValue, "mVA")],
      ["a mega prefix as written", alone(upstreamLine, upstreamValue, "MVA")],
      ["a mega prefix dropped", alone(upstreamLine, upstreamValue, "VA")],
      [
        "the French range word in capitals as amperes",
        alone(capitalsLine, capitals.match(/(\d+) A \d/)?.[1] ?? "", "A"),
      ],
      ["a mega prefix dropped from a watt", alone(stationLine, "2", "W")],
      ["a mega prefix folded on a watt", alone(stationLine, "2", "mW")],
      ["a flag across multiples the bound does not give", pair({ flag: "within" })],
    ];
    for (const [name, row] of forged) expect((await record([row])).error?.code, name).toBe("23514");
  });

  it("hides an emergency luminaire's values within, on the screen's reading and in the audit", async () => {
    // Emergency lighting is fire safety (maintainer, 2026-12-07): the BAES datasheet names it.
    const owner = t.owner;
    const { id: projectId } = await must(
      owner.db.from("project").insert({ name: "Emergency luminaire" }).select("id").single(),
    );
    const CFO = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CFO",
        p_name: "Courants forts",
        p_trade: "electrical_power",
      }),
    );
    const imported = await importSpecificationFile(
      owner.db,
      projectId,
      file("datasheet-cctp-cfo.docx"),
    );
    if (!imported.ok) throw new Error(imported.error);
    for (const key of ["R41", "R42", "R43"])
      await writeRequirement(owner.db, imported.documentId, key, { CFO });
    const baes = await datasheet(
      owner.db,
      projectId,
      "FT-CFO-BAES-01",
      CFO,
      "datasheet-baes-01-en.docx",
    );
    expect((await runComparison(owner.db, new SimulatedModel(), baes)).error).toBeNull();
    const read = await fireSafetyOf(owner.db, projectId, [baes]);
    expect(read.get(baes)?.reason).toBe("term");
    const { rows } = await rowsOf(owner.db, baes);
    const within = rows.find((r) => r.flag === "within");
    if (!within) throw new Error("no within row");
    const audit = await createAudit(owner.db, {
      projectId,
      periodStart: new Date(Date.now() - 3_600_000).toISOString(),
      periodEnd: new Date(Date.now() + 60_000).toISOString(),
      sizes: { finding: 100, no_gap: 100, not_found: 100, other: 100 },
    });
    if (!audit.ok) throw new Error(JSON.stringify(audit));
    const shown = await readAudits(owner.db, projectId, audit.id);
    if (!shown.allowed || !shown.audit) throw new Error("no audit");
    const drawn = shown.audit.items.filter((i) => i.kind === "datasheet_row");
    expect(drawn.find((i) => i.datasheet?.passage === within.passage)?.datasheet?.flag).toBe(
      "not_shown",
    );
    expect(drawn.some((i) => i.datasheet?.flag === "within")).toBe(false);
  });

  it("has a fire safety subject for every version of the comparison", async () => {
    const subjects = await must(
      serviceClient()
        .from("validation_subject")
        .select("key, version, fire_safety")
        .eq("kind", "feature")
        .in("key", ["datasheet_comparison", "datasheet_comparison_fire_safety"]),
    );
    const fire = subjects.filter((s) => s.key === "datasheet_comparison_fire_safety");
    for (const v of subjects.filter((s) => s.key === "datasheet_comparison"))
      expect(fire.find((f) => f.version === v.version)?.fire_safety, `v${v.version}`).toBe(true);
  });
});

describe("low-current datasheets (R62)", () => {
  const setup = async () => {
    const owner = t.owner;
    const { id: projectId } = await must(
      owner.db.from("project").insert({ name: "Low-current datasheets" }).select("id").single(),
    );
    const CFA = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CFA",
        p_name: "Courants faibles",
        p_trade: "low_current",
      }),
    );
    const imported = await importSpecificationFile(
      owner.db,
      projectId,
      file("datasheet-cctp-cfa.docx"),
    );
    if (!imported.ok) throw new Error(imported.error);
    const versions: Record<string, string> = {};
    const requirements: Record<string, string> = {};
    for (const key of ["R44", "R45", "R46", "R47", "R48", "R49", "R50", "R51", "R52", "R53"]) {
      const r = await writeRequirement(owner.db, imported.documentId, key, { CFA });
      versions[key] = r.version;
      requirements[key] = r.requirement;
    }
    const ecs = await datasheet(owner.db, projectId, "FT-CFA-ECS-01", CFA, "datasheet-ecs-01.docx");
    const poe = await datasheet(
      owner.db,
      projectId,
      "FT-CFA-POE-01",
      CFA,
      "datasheet-poe-01-en.docx",
    );
    return { owner, projectId, versions, requirements, ecs, poe };
  };
  const lineOf = async (db: Db, doc: string, text: string) => {
    const frags = await must(db.from("fragment").select("id, text").eq("document_id", doc));
    const f = frags.find((x) => x.text.split("\n").some((l) => l.includes(text)));
    const passage = f?.text.split("\n").find((l) => l.includes(text));
    if (!f || !passage) throw new Error(`no line with ${text}`);
    return { fragment_id: f.id, passage };
  };

  it("compares Ah, mAh, h and min as written, across multiples, and reads no decoy", async () => {
    const { owner, requirements, ecs, poe } = await setup();
    for (const doc of [ecs, poe])
      expect((await runComparison(owner.db, new SimulatedModel(), doc)).error).toBeNull();
    const read = async (doc: string) => {
      const { comparison, rows } = await rowsOf(owner.db, doc);
      const prompt = await must(
        owner.db
          .from("datasheet_comparison")
          .select("prompt_version")
          .eq("id", comparison?.id ?? "")
          .single(),
      );
      expect(prompt.prompt_version).toBe("datasheet-5");
      return rows;
    };
    const ecsRows = await read(ecs);
    const by = (key: string) => ecsRows.find((r) => r.requirement_id === requirements[key]);
    expect(by("R44")).toMatchObject({ kind: "pair", value: "12", unit: "Ah", flag: "gap" });
    expect(by("R45")).toMatchObject({ value: "48", unit: "h", flag: "gap" });
    // 0.5 h against at least 30 min: the database computes the same flag across the units.
    expect(by("R46")).toMatchObject({ value: "0,5", unit: "h", flag: "within" });
    expect(by("R48")).toMatchObject({ value: "1800", unit: "mAh", flag: "gap" });
    // A number of devices is read from no unit: a person compares.
    expect(by("R47")).toMatchObject({ kind: "pair", value: null, flag: "to_compare" });
    // None of the decoys is read as a value: a multiplier, a minimum, a clock time, minutes after
    // hours.
    const decoys = /14 h 30|1 h 30 min|2 x 17 Ah|2 x 12 V 17 Ah|min\. 24 h/;
    expect(ecsRows.filter((r) => decoys.test(r.passage ?? "") && r.value !== null)).toEqual([]);
    for (const r of await read(poe)) expect(r.passage ?? "").not.toContain("24 hours");
  });

  it("refuses a forged value in the wrong case, through a mega prefix, in a clock time or a compound duration", async () => {
    const { owner, versions, ecs, poe } = await setup();
    const battery = await lineOf(owner.db, ecs, "Capacité nominale de la batterie de l'équipement");
    const standby = await lineOf(owner.db, ecs, "Autonomie en veille sur batterie");
    const alarm = await lineOf(owner.db, ecs, "Autonomie en alarme à la suite de la veille");
    const module = await lineOf(owner.db, ecs, "1800 mAh");
    const clock = await lineOf(owner.db, ecs, "14 h 30");
    const training = await lineOf(owner.db, ecs, "1 h 30 min");
    const hours = await lineOf(owner.db, poe, "24 hours");
    const pair = (line: { fragment_id: string; passage: string }, key: string, over = {}) => ({
      kind: "pair",
      ...line,
      requirement_version_id: versions[key],
      requirement_passage: DS_REQUIREMENTS.find((r) => r.key === key)?.passage,
      ...over,
    });
    const alone = (
      line: { fragment_id: string; passage: string },
      value: string,
      unit: string,
    ) => ({
      kind: "no_requirement",
      ...line,
      value,
      unit,
      requirement_version_id: null,
      requirement_passage: null,
      flag: null,
    });
    const record = (doc: string, rows: unknown[]) =>
      owner.db.rpc("record_datasheet_comparison", {
        p_document_id: doc,
        p_outcome: "compared",
        p_requirement_count: 1,
        p_removed: 0,
        p_model: "forged",
        p_prompt_version: "datasheet-5",
        p_rows: rows as never,
      });
    // As written, and the flag across multiples the bound gives.
    const honest = [
      pair(battery, "R44", { value: "12", unit: "Ah", flag: "gap" }),
      pair(standby, "R45", { value: "48", unit: "h", flag: "gap" }),
      pair(alarm, "R46", { value: "0,5", unit: "h", flag: "within" }),
      pair(module, "R48", { value: "1800", unit: "mAh", flag: "gap" }),
    ];
    // Control: a value read as written on a line of the same kind is accepted.
    const lead = await lineOf(owner.db, ecs, "intervention du fabricant sous 2 h");
    honest.push(alone(lead, "2", "h") as never);
    for (const row of honest) expect((await record(ecs, [row])).error, String(row.kind)).toBeNull();
    const forged: [string, string, unknown][] = [
      [
        "a capacity folded to lower case",
        ecs,
        pair(battery, "R44", { value: "12", unit: "ah", flag: "gap" }),
      ],
      [
        "a capacity in capitals",
        ecs,
        pair(battery, "R44", { value: "12", unit: "AH", flag: "gap" }),
      ],
      [
        "a duration in a capital",
        ecs,
        pair(standby, "R45", { value: "48", unit: "H", flag: "gap" }),
      ],
      ["a mega prefix as written", ecs, alone(module, "1800", "MAh")],
      ["a milli-ampere-hour as ampere-hours", ecs, alone(module, "1800", "Ah")],
      ["a clock time as hours", ecs, alone(clock, "14", "h")],
      ["the hours of a compound duration", ecs, alone(training, "1", "h")],
      ["the minutes of a compound duration", ecs, alone(training, "30", "min")],
      ["a duration written in a word", poe, alone(hours, "24", "h")],
      [
        "a flag across hours and minutes the bound does not give",
        ecs,
        pair(alarm, "R46", { value: "0,5", unit: "h", flag: "gap" }),
      ],
      [
        "a flag across mAh and Ah the bound does not give",
        ecs,
        pair(module, "R48", { value: "1800", unit: "mAh", flag: "within" }),
      ],
      ["a seconds unit, not read on a datasheet", ecs, alone(training, "30", "s")],
      [
        "a number of devices, not read on a datasheet",
        ecs,
        alone(await lineOf(owner.db, ecs, "250 points adressables"), "250", "u"),
      ],
    ];
    for (const [name, doc, row] of forged)
      expect((await record(doc, [row])).error?.code, name).toBe("23514");
  });

  it("reads a fire alarm control panel as fire safety by its wording, not a PoE switch", async () => {
    const { owner, projectId, ecs, poe } = await setup();
    for (const doc of [ecs, poe])
      expect((await runComparison(owner.db, new SimulatedModel(), doc)).error).toBeNull();
    const read = await fireSafetyOf(owner.db, projectId, [ecs, poe]);
    expect(read.get(ecs)?.reason).toBe("term");
    expect(read.get(poe)?.reason).toBeNull();
    const { rows } = await rowsOf(owner.db, ecs);
    const within = rows.find((r) => r.flag === "within");
    if (!within) throw new Error("no within row");
    const audit = await createAudit(owner.db, {
      projectId,
      periodStart: new Date(Date.now() - 3_600_000).toISOString(),
      periodEnd: new Date(Date.now() + 60_000).toISOString(),
      sizes: { finding: 100, no_gap: 100, not_found: 100, other: 100 },
    });
    if (!audit.ok) throw new Error(JSON.stringify(audit));
    const shown = await readAudits(owner.db, projectId, audit.id);
    if (!shown.allowed || !shown.audit) throw new Error("no audit");
    const drawn = shown.audit.items.filter((i) => i.kind === "datasheet_row");
    expect(drawn.find((i) => i.datasheet?.passage === within.passage)?.datasheet?.flag).toBe(
      "not_shown",
    );
    expect(drawn.some((i) => i.datasheet?.flag === "within")).toBe(false);
  });
});

describe("sprinkler datasheets (R69)", () => {
  const setup = async () => {
    const owner = t.owner;
    const { id: projectId } = await must(
      owner.db.from("project").insert({ name: "Sprinkler datasheets" }).select("id").single(),
    );
    const SPK = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "SPK",
        p_name: "Sprinkler",
        p_trade: "sprinkler",
      }),
    );
    const imported = await importSpecificationFile(
      owner.db,
      projectId,
      file("datasheet-cctp-spk.docx"),
    );
    if (!imported.ok) throw new Error(imported.error);
    const versions: Record<string, string> = {};
    const requirements: Record<string, string> = {};
    for (const key of ["R54", "R55", "R56", "R57", "R58", "R59", "R60", "R61", "R62", "R63"]) {
      const r = await writeRequirement(owner.db, imported.documentId, key, { SPK });
      versions[key] = r.version;
      requirements[key] = r.requirement;
    }
    const head = await datasheet(
      owner.db,
      projectId,
      "FT-SPK-SPK-01",
      SPK,
      "datasheet-spk-01.docx",
    );
    const pump = await datasheet(
      owner.db,
      projectId,
      "FT-SPK-PMP-01",
      SPK,
      "datasheet-pmp-01-en.docx",
    );
    return { owner, projectId, versions, requirements, head, pump };
  };
  const lineOf = async (db: Db, doc: string, text: string) => {
    const frags = await must(db.from("fragment").select("id, text").eq("document_id", doc));
    const f = frags.find((x) => x.text.split("\n").some((l) => l.includes(text)));
    const passage = f?.text.split("\n").find((l) => l.includes(text));
    if (!f || !passage) throw new Error(`no line with ${text}`);
    return { fragment_id: f.id, passage };
  };

  it("compares l/min, mbar and the K factor as written, across units, and reads no decoy", async () => {
    const { owner, requirements, head, pump } = await setup();
    for (const doc of [head, pump])
      expect((await runComparison(owner.db, new SimulatedModel(), doc)).error).toBeNull();
    const read = async (doc: string) => {
      const { comparison, rows } = await rowsOf(owner.db, doc);
      const prompt = await must(
        owner.db
          .from("datasheet_comparison")
          .select("prompt_version")
          .eq("id", comparison?.id ?? "")
          .single(),
      );
      expect(prompt.prompt_version).toBe("datasheet-5");
      return rows;
    };
    const headRows = await read(head);
    const by = (key: string) => headRows.find((r) => r.requirement_id === requirements[key]);
    // The K factor against a K factor, in its own unit.
    expect(by("R54")).toMatchObject({
      kind: "pair",
      value: "80",
      unit: "l/min/bar0.5",
      flag: "gap",
    });
    // 10 000 mbar (10 bar) against at least 12 bar: the database computes the flag across units.
    expect(by("R56")).toMatchObject({ value: "10 000", unit: "mbar", flag: "gap" });
    // None of the decoys is read as a value: a K factor of the American unit system, a range, a
    // minimum, a unit inside a word, a multiplier, a thread size.
    const decoys =
      /gpm\/psi|0,5 à 12 bar|min\. 0,35 bar|barrettes|2 x 1500 l\/min|barrier|min\. 0\.5 bar|filetage/;
    for (const doc of [head, pump])
      expect(
        (await read(doc)).filter(
          (r) =>
            decoys.test(r.passage ?? "") &&
            r.value !== null &&
            // The temperature line states a pressure that no decoy hides: only 30 bar is read.
            !(r.value === "30" && r.unit === "bar"),
        ),
      ).toEqual([]);
    const ranged = (await read(head)).find((r) => (r.passage ?? "").includes("0,5 à 12 bar"));
    if (ranged) expect(ranged.value).toBeNull();
  });

  it("refuses forged values: another unit system, a mega prefix, a unit inside a word, a wrong flag, a K factor against a flow", async () => {
    const { owner, versions, head, pump } = await setup();
    const kLine = await lineOf(owner.db, head, "Facteur K nominal du sprinkler");
    const minLine = await lineOf(owner.db, head, "Pression minimale de fonctionnement");
    const maxLine = await lineOf(owner.db, head, "Pression de service maximale");
    const american = await lineOf(owner.db, head, "gpm/psi^0.5");
    const temperature = await lineOf(owner.db, head, "68 °C");
    const barrettes = await lineOf(owner.db, head, "12 barrettes");
    const flow = await lineOf(owner.db, pump, "Rated flow of the pump");
    const high = await lineOf(owner.db, pump, "Discharge pressure at 150 %");
    const drop = await lineOf(owner.db, pump, "Pressure drop of the check valve");
    const barrier = await lineOf(owner.db, pump, "4 barrier rails");
    const pair = (line: { fragment_id: string; passage: string }, key: string, over = {}) => ({
      kind: "pair",
      ...line,
      requirement_version_id: versions[key],
      requirement_passage: DS_REQUIREMENTS.find((r) => r.key === key)?.passage,
      ...over,
    });
    const alone = (
      line: { fragment_id: string; passage: string },
      value: string,
      unit: string,
    ) => ({
      kind: "no_requirement",
      ...line,
      value,
      unit,
      requirement_version_id: null,
      requirement_passage: null,
      flag: null,
    });
    const record = (doc: string, rows: unknown[]) =>
      owner.db.rpc("record_datasheet_comparison", {
        p_document_id: doc,
        p_outcome: "compared",
        p_requirement_count: 1,
        p_removed: 0,
        p_model: "forged",
        p_prompt_version: "datasheet-5",
        p_rows: rows as never,
      });
    // Controls: the values as written, and the flag the bound gives across units, are accepted.
    const honest: [string, unknown][] = [
      [head, pair(kLine, "R54", { value: "80", unit: "l/min/bar0.5", flag: "gap" })],
      [head, pair(kLine, "R54", { value: "80", unit: "L/min/bar0.5", flag: "gap" })],
      [head, pair(minLine, "R55", { value: "500", unit: "mbar", flag: "within" })],
      [head, pair(maxLine, "R56", { value: "10 000", unit: "mbar", flag: "gap" })],
      [head, alone(temperature, "30", "bar")],
      [pump, pair(flow, "R60", { value: "72", unit: "m³/h", flag: "gap" })],
      [pump, pair(high, "R63", { value: "5800", unit: "mbar", flag: "gap" })],
      [pump, alone(drop, "40", "mbar")],
    ];
    for (const [doc, row] of honest)
      expect((await record(doc, [row])).error, JSON.stringify(row)).toBeNull();
    const forged: [string, string, unknown][] = [
      [
        "a K factor of the American unit system as metric",
        head,
        alone(american, "5,6", "l/min/bar0.5"),
      ],
      ["the American unit itself", head, alone(american, "5,6", "gpm/psi^0.5")],
      ["a temperature as a pressure", head, alone(temperature, "68", "bar")],
      ["a unit inside a word", head, alone(barrettes, "12", "bar")],
      ["a unit inside a word in English", pump, alone(barrier, "4", "bar")],
      ["a mega prefix as written", head, alone(minLine, "500", "Mbar")],
      ["a mega prefix on a linear loss", head, alone(minLine, "500", "Mbar/m")],
      ["a K factor read as a flow", head, alone(kLine, "80", "l/min")],
      ["a K factor read as a density", head, alone(kLine, "80", "l/min/m2")],
      ["millibars read as bars", head, alone(maxLine, "10 000", "bar")],
      [
        "the K factor in the other spelling, not written",
        head,
        alone(kLine, "80", "l/min/bar^0.5"),
      ],
      ["a unit of no list", head, alone(maxLine, "10 000", "psi")],
      [
        "a flag across mbar and bar the bound does not give",
        head,
        pair(maxLine, "R56", { value: "10 000", unit: "mbar", flag: "within" }),
      ],
      [
        "a flag across m3/h and l/min the bound does not give",
        pump,
        pair(flow, "R60", { value: "72", unit: "m³/h", flag: "within" }),
      ],
      [
        "a flag across mbar and bar the bound does not give, in English",
        pump,
        pair(high, "R63", { value: "5800", unit: "mbar", flag: "within" }),
      ],
      [
        "a K factor against a requirement in l/min: to compare, never a gap",
        head,
        pair(kLine, "R57", { value: "80", unit: "l/min/bar0.5", flag: "gap" }),
      ],
      [
        "a pressure against a requirement on the K factor: to compare, never a gap",
        head,
        pair(minLine, "R54", { value: "500", unit: "mbar", flag: "gap" }),
      ],
    ];
    for (const [name, doc, row] of forged)
      expect((await record(doc, [row])).error?.code, name).toBe("23514");
    // A K factor beside a flow requirement is to compare, as the database computes it.
    expect(
      (
        await record(head, [
          pair(kLine, "R57", { value: "80", unit: "l/min/bar0.5", flag: "to_compare" }),
        ])
      ).error,
    ).toBeNull();
  });

  it("turns a quantified pair of a sprinkler datasheet into a check with the fire safety rule", async () => {
    const { owner, projectId, head } = await setup();
    expect((await runComparison(owner.db, new SimulatedModel(), head)).error).toBeNull();
    const { rows } = await rowsOf(owner.db, head);
    const pair = rows.find((r) => r.kind === "pair" && r.value === "80");
    if (!pair) throw new Error("no K factor pair");
    const spk = await must(
      owner.db
        .from("work_package")
        .select("id")
        .eq("project_id", projectId)
        .eq("code", "SPK")
        .single(),
    );
    const deliverable = await must(
      owner.db.rpc("create_deliverable", {
        p_project_id: projectId,
        p_title: "Note sprinkler",
        p_work_package_id: spk.id,
      }),
    );
    const made = await pairToCheck(owner.db, pair.id, deliverable, "SPK-01");
    expect(made.error).toBeNull();
    const check = await must(
      owner.db
        .from("rule_check")
        .select("rule")
        .eq("id", made.checkId as string)
        .single(),
    );
    // The fire safety variant of the threshold, as for a smoke control or a fire alarm datasheet.
    expect(check.rule).toBe("smoke_threshold");
  });

  it("reads a sprinkler datasheet as fire safety by its package, and hides a value within its bound", async () => {
    const { owner, projectId, head, pump } = await setup();
    for (const doc of [head, pump])
      expect((await runComparison(owner.db, new SimulatedModel(), doc)).error).toBeNull();
    const read = await fireSafetyOf(owner.db, projectId, [head, pump]);
    expect(read.get(head)?.reason).toBe("package");
    expect(read.get(pump)?.reason).toBe("package");
    const { rows } = await rowsOf(owner.db, head);
    const within = rows.find((r) => r.flag === "within");
    if (!within) throw new Error("no within row");
    const audit = await createAudit(owner.db, {
      projectId,
      periodStart: new Date(Date.now() - 3_600_000).toISOString(),
      periodEnd: new Date(Date.now() + 60_000).toISOString(),
      sizes: { finding: 100, no_gap: 100, not_found: 100, other: 100 },
    });
    if (!audit.ok) throw new Error(JSON.stringify(audit));
    const shown = await readAudits(owner.db, projectId, audit.id);
    if (!shown.allowed || !shown.audit) throw new Error("no audit");
    const drawn = shown.audit.items.filter((i) => i.kind === "datasheet_row");
    expect(drawn.find((i) => i.datasheet?.passage === within.passage)?.datasheet?.flag).toBe(
      "not_shown",
    );
    expect(drawn.some((i) => i.datasheet?.flag === "within")).toBe(false);
  });
});

describe("piping datasheets (R78)", () => {
  const KEYS = [
    "R64",
    "R65",
    "R66",
    "R67",
    "R68",
    "R69",
    "R70",
    "R71",
    "R72",
    "R73",
    "R74",
    "R75",
    "R76",
  ];
  const setup = async () => {
    const owner = t.owner;
    const { id: projectId } = await must(
      owner.db.from("project").insert({ name: "Piping datasheets" }).select("id").single(),
    );
    const PIP = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "PIP",
        p_name: "Plomberie",
        p_trade: "piping",
      }),
    );
    const imported = await importSpecificationFile(
      owner.db,
      projectId,
      file("datasheet-cctp-pip.docx"),
    );
    if (!imported.ok) throw new Error(imported.error);
    const versions: Record<string, string> = {};
    const requirements: Record<string, string> = {};
    for (const key of KEYS) {
      const r = await writeRequirement(owner.db, imported.documentId, key, { PIP });
      versions[key] = r.version;
      requirements[key] = r.requirement;
    }
    const pump = await datasheet(
      owner.db,
      projectId,
      "FT-PIP-CIR-01",
      PIP,
      "datasheet-cir-01.docx",
    );
    const vessel = await datasheet(
      owner.db,
      projectId,
      "FT-PIP-VAS-01",
      PIP,
      "datasheet-vas-01-en.docx",
    );
    return { owner, projectId, versions, requirements, pump, vessel };
  };
  const lineOf = async (db: Db, doc: string, text: string) => {
    const frags = await must(db.from("fragment").select("id, text").eq("document_id", doc));
    const f = frags.find((x) => x.text.split("\n").some((l) => l.includes(text)));
    const passage = f?.text.split("\n").find((l) => l.includes(text));
    if (!f || !passage) throw new Error(`no line with ${text}`);
    return { fragment_id: f.id, passage };
  };

  it("compares mCE, m CE, kPa, W, l, mbar and W/m as written, across units, and reads no decoy", async () => {
    const { owner, requirements, pump, vessel } = await setup();
    for (const doc of [pump, vessel])
      expect((await runComparison(owner.db, new SimulatedModel(), doc)).error).toBeNull();
    const read = async (doc: string) => {
      const { comparison, rows } = await rowsOf(owner.db, doc);
      const prompt = await must(
        owner.db
          .from("datasheet_comparison")
          .select("prompt_version")
          .eq("id", comparison?.id ?? "")
          .single(),
      );
      expect(prompt.prompt_version).toBe("datasheet-5");
      return rows;
    };
    const pumpRows = await read(pump);
    // What the simulated reader pairs depends on its order of requirements; what the database
    // reads and computes does not: the value, its unit as written, and the flag of its bound.
    const withValue = (rows: typeof pumpRows, value: string) => rows.find((r) => r.value === value);
    const byKey = (rows: typeof pumpRows, key: string) =>
      rows.find((r) => r.requirement_id === requirements[key]);
    // A head of 85 kPa is 8.67 mCE: within a maximum of 15 mCE, a gap against the minimum of 9 mCE
    // the database computes across the two units (the forged test below tries both).
    expect(withValue(pumpRows, "85")).toMatchObject({ kind: "pair", unit: "kPa" });
    expect(byKey(pumpRows, "R66")).toMatchObject({ value: "900", unit: "W", flag: "gap" });
    // A head with a space inside its unit, beside a pump speed: 12 m CE is read, 12 m is not.
    expect(withValue(pumpRows, "12")).toMatchObject({ unit: "m CE" });
    const vesselRows = await read(vessel);
    expect(withValue(vesselRows, "250")).toMatchObject({ unit: "l" });
    // None of the decoys is read as a value: a mega prefix, a unit inside a word or in full, a
    // pressure class, a speed, a thermal conductivity, a multiplier.
    const noValue = (rows: typeof pumpRows, passage: RegExp) =>
      rows.filter((r) => passage.test(r.passage ?? "") && r.value !== null);
    expect(noValue(pumpRows, /14 MCE|PN 16, DN 50|barres|2 x 4 l\/s/)).toEqual([]);
    // The decoys of the review of 1.6: a head in a column of water, a spaced slash, a steel grade
    // and a conductivity in W/m K are never read, whatever the simulated reader proposes.
    expect(
      noValue(pumpRows, /13 m WC|10 m de colonne|0,015 mCE \/ m|inox 316 L|0,035 W\/m K/),
    ).toEqual([]);
    expect(pumpRows.some((r) => r.value === "1 450" || r.unit === "min")).toBe(false);
    expect(
      pumpRows.filter((r) => (r.passage ?? "").includes("1 450 min-1")).map((r) => r.value),
    ).toEqual(["12"]);
    expect(noValue(vesselRows, /PN 10|barrel|litres/)).toEqual([]);
    expect(noValue(vesselRows, /0\.036 W\/m K|7 m WC|316L stainless|304 L drain/)).toEqual([]);
    // The thermal conductivity is never read as a loss per metre: only its thickness is.
    expect(
      vesselRows
        .filter((r) => (r.passage ?? "").includes("0.035 W/m.K"))
        .map((r) => [r.value, r.unit]),
    ).toEqual([["30", "mm"]]);
  });

  it("refuses forged values: a mega prefix, a metre, a speed, a conductivity, a word, a wrong flag, a wrong dimension", async () => {
    const { owner, versions, pump, vessel } = await setup();
    const headLine = await lineOf(
      owner.db,
      pump,
      "Hauteur manométrique au point de fonctionnement",
    );
    const zeroLine = await lineOf(owner.db, pump, "Hauteur à débit nul");
    const flowLine = await lineOf(owner.db, pump, "Débit nominal du circulateur");
    const powerLine = await lineOf(owner.db, pump, "Puissance électrique absorbée");
    const maxLine = await lineOf(owner.db, pump, "Pression maximale de service");
    const testLine = await lineOf(owner.db, pump, "pression d'épreuve du corps");
    const megaLine = await lineOf(owner.db, pump, "14 MCE");
    const wordsLine = await lineOf(owner.db, pump, "6 barres");
    const volLine = await lineOf(owner.db, vessel, "Useful volume of the vessel");
    const preLine = await lineOf(owner.db, vessel, "Pre-charge pressure");
    const lossLine = await lineOf(owner.db, vessel, "Heat loss of the insulated");
    const workLine = await lineOf(owner.db, vessel, "Maximum working pressure");
    const conductivity = await lineOf(owner.db, vessel, "0.035 W/m.K");
    const nitrogen = await lineOf(owner.db, vessel, "3 litres");
    const clamps = await lineOf(owner.db, vessel, "6 barrel clamps");
    const range = await lineOf(owner.db, vessel, "-10 to 110 °C");
    // The decoys of the review of 1.6 (M2, S1).
    const wcLine = await lineOf(owner.db, pump, "13 m WC");
    const columnLine = await lineOf(owner.db, pump, "10 m de colonne d'eau");
    const slashLine = await lineOf(owner.db, pump, "0,015 mCE / m");
    const steelLine = await lineOf(owner.db, pump, "inox 316 L");
    const pumpConductivity = await lineOf(owner.db, pump, "0,035 W/m K");
    const jacket = await lineOf(owner.db, vessel, "0.036 W/m K");
    const makeUp = await lineOf(owner.db, vessel, "7 m WC");
    const shell = await lineOf(owner.db, vessel, "316L stainless");
    const plug = await lineOf(owner.db, vessel, "304 L drain");
    const pair = (line: { fragment_id: string; passage: string }, key: string, over = {}) => ({
      kind: "pair",
      ...line,
      requirement_version_id: versions[key],
      requirement_passage: DS_REQUIREMENTS.find((r) => r.key === key)?.passage,
      ...over,
    });
    const alone = (
      line: { fragment_id: string; passage: string },
      value: string,
      unit: string,
    ) => ({
      kind: "no_requirement",
      ...line,
      value,
      unit,
      requirement_version_id: null,
      requirement_passage: null,
      flag: null,
    });
    const record = (doc: string, rows: unknown[]) =>
      owner.db.rpc("record_datasheet_comparison", {
        p_document_id: doc,
        p_outcome: "compared",
        p_requirement_count: 1,
        p_removed: 0,
        p_model: "forged",
        p_prompt_version: "datasheet-5",
        p_rows: rows as never,
      });
    // Controls: the values as written, and the flag the bound gives across units, are accepted.
    const honest: [string, unknown][] = [
      [pump, pair(headLine, "R64", { value: "85", unit: "kPa", flag: "gap" })],
      [pump, pair(zeroLine, "R71", { value: "12", unit: "m CE", flag: "within" })],
      [pump, pair(zeroLine, "R71", { value: "12", unit: "mCE", flag: "within" })],
      [pump, pair(flowLine, "R65", { value: "4", unit: "l/s", flag: "within" })],
      [pump, pair(powerLine, "R66", { value: "900", unit: "W", flag: "gap" })],
      [pump, pair(maxLine, "R67", { value: "1 200", unit: "kPa", flag: "within" })],
      [pump, alone(testLine, "1 600", "kPa")],
      [vessel, pair(volLine, "R72", { value: "250", unit: "l", flag: "gap" })],
      [vessel, pair(volLine, "R72", { value: "250", unit: "L", flag: "gap" })],
      [vessel, pair(preLine, "R73", { value: "1200", unit: "mbar", flag: "gap" })],
      [vessel, pair(lossLine, "R74", { value: "12", unit: "W/m", flag: "within" })],
      [vessel, pair(workLine, "R75", { value: "6", unit: "bar", flag: "within" })],
      [vessel, alone(conductivity, "30", "mm")],
      // Dimensions that do not meet are to compare, as the database computes it.
      [vessel, pair(volLine, "R74", { value: "250", unit: "l", flag: "to_compare" })],
      [pump, pair(powerLine, "R74", { value: "900", unit: "W", flag: "to_compare" })],
      [pump, pair(headLine, "R66", { value: "85", unit: "kPa", flag: "to_compare" })],
    ];
    for (const [doc, row] of honest)
      expect((await record(doc, [row])).error, JSON.stringify(row)).toBeNull();
    const forged: [string, string, unknown][] = [
      ["MCE as written", pump, alone(megaLine, "14", "MCE")],
      ["a mega prefix read as a metre of water column", pump, alone(megaLine, "14", "mCE")],
      ["a mega prefix read with a space", pump, alone(megaLine, "14", "m CE")],
      ["a mega prefix with a capital M and a space", pump, alone(megaLine, "14", "M CE")],
      ["a metre of water column read as metres", pump, alone(zeroLine, "12", "m")],
      ["a unit of no list (mWC)", pump, alone(zeroLine, "12", "mWC")],
      ["a pump speed read as a duration", pump, alone(zeroLine, "1 450", "min")],
      ["a temperature read as a pressure", pump, alone(testLine, "110", "bar")],
      ["a unit inside a word", pump, alone(wordsLine, "6", "bar")],
      ["a litre inside a word", pump, alone(wordsLine, "5", "l")],
      ["a unit in full read as a litre", vessel, alone(nitrogen, "3", "l")],
      ["a unit inside a word in English", vessel, alone(clamps, "6", "bar")],
      ["a thermal conductivity as a loss per metre", vessel, alone(conductivity, "0.035", "W/m")],
      ["a loss per metre read as a power", vessel, alone(lossLine, "12", "W")],
      ["a temperature range read as a pressure", vessel, alone(range, "110", "bar")],
      ["a loss per metre with a mega prefix", vessel, alone(lossLine, "12", "MW/m")],
      ["millibars read as kPa", vessel, alone(preLine, "1200", "kPa")],
      // Review of 1.6, M2: a conductivity written another way is no loss per metre.
      ["W/m K as a loss per metre", pump, alone(pumpConductivity, "0,035", "W/m")],
      ["W/m°C as a loss per metre", pump, alone(pumpConductivity, "0,041", "W/m")],
      ["W/m K as a loss per metre in English", vessel, alone(jacket, "0.036", "W/m")],
      ["W/m°C as a loss per metre in English", vessel, alone(jacket, "0.041", "W/m")],
      ["W/m.°C as a loss per metre in English", vessel, alone(jacket, "0.038", "W/m")],
      ["W/m °C as a loss per metre in English", vessel, alone(jacket, "0.037", "W/m")],
      // Review of 1.6, S1: a head written as a column of water is no length.
      ["m WC read as metres", pump, alone(wcLine, "13", "m")],
      ["m H2O read as metres", pump, alone(wcLine, "11", "m")],
      ["m C.E. read as metres", pump, alone(wcLine, "16", "m")],
      ["m de colonne d'eau read as metres", pump, alone(columnLine, "10", "m")],
      ["m d'eau read as metres", pump, alone(columnLine, "8", "m")],
      ["m WC read as metres in English", vessel, alone(makeUp, "7", "m")],
      ["m H2O read as metres in English", vessel, alone(makeUp, "6", "m")],
      // A unit followed by a spaced slash is another quantity.
      ["mCE / m read as a head", pump, alone(slashLine, "0,015", "mCE")],
      ["mCE / m read as a head with a space inside", pump, alone(slashLine, "0,015", "m CE")],
      ["l / min read as litres", pump, alone(slashLine, "5", "l")],
      ["mCE / m read as a head in English", vessel, alone(makeUp, "0.02", "mCE")],
      ["l / min read as litres in English", vessel, alone(makeUp, "5", "l")],
      // A steel grade is no litre.
      ["316 L read as litres", pump, alone(steelLine, "316", "l")],
      ["304L read as litres", pump, alone(steelLine, "304", "L")],
      ["316L read as litres in English", vessel, alone(shell, "316", "l")],
      ["304 L read as litres in English", vessel, alone(plug, "304", "l")],
      [
        "a flag across kPa and mCE the bound does not give",
        pump,
        pair(headLine, "R64", { value: "85", unit: "kPa", flag: "within" }),
      ],
      [
        "a flag across m CE and mCE the bound does not give",
        pump,
        pair(zeroLine, "R71", { value: "12", unit: "m CE", flag: "gap" }),
      ],
      [
        "a flag across W and kW the bound does not give",
        pump,
        pair(powerLine, "R66", { value: "900", unit: "W", flag: "within" }),
      ],
      [
        "a flag across l/s and m3/h the bound does not give",
        pump,
        pair(flowLine, "R65", { value: "4", unit: "l/s", flag: "gap" }),
      ],
      [
        "a flag across mbar and bar the bound does not give",
        vessel,
        pair(preLine, "R73", { value: "1200", unit: "mbar", flag: "within" }),
      ],
      [
        "a flag on the bound across bar and kPa the bound does not give",
        vessel,
        pair(workLine, "R75", { value: "6", unit: "bar", flag: "gap" }),
      ],
      [
        "a volume against a volume: a gap where the bound is not met is within, not the reverse",
        vessel,
        pair(volLine, "R72", { value: "250", unit: "l", flag: "within" }),
      ],
      [
        "a power against a loss per metre: to compare, never a gap",
        pump,
        pair(powerLine, "R74", { value: "900", unit: "W", flag: "gap" }),
      ],
      [
        "a volume against a loss per metre: to compare, never a gap",
        vessel,
        pair(volLine, "R74", { value: "250", unit: "l", flag: "gap" }),
      ],
      [
        "a head against a power: to compare, never a gap",
        pump,
        pair(headLine, "R66", { value: "85", unit: "kPa", flag: "gap" }),
      ],
    ];
    for (const [name, doc, row] of forged)
      expect((await record(doc, [row])).error?.code, name).toBe("23514");
  });

  it("turns a quantified pair of a piping datasheet into an ordinary threshold check, not a fire safety one", async () => {
    const { owner, projectId, pump } = await setup();
    expect((await runComparison(owner.db, new SimulatedModel(), pump)).error).toBeNull();
    const { rows } = await rowsOf(owner.db, pump);
    const pair = rows.find((r) => r.kind === "pair" && r.value === "85");
    if (!pair) throw new Error("no head pair");
    const pip = await must(
      owner.db
        .from("work_package")
        .select("id")
        .eq("project_id", projectId)
        .eq("code", "PIP")
        .single(),
    );
    const deliverable = await must(
      owner.db.rpc("create_deliverable", {
        p_project_id: projectId,
        p_title: "Note plomberie",
        p_work_package_id: pip.id,
      }),
    );
    const made = await pairToCheck(owner.db, pair.id, deliverable, "CIR-01");
    expect(made.error).toBeNull();
    const check = await must(
      owner.db
        .from("rule_check")
        .select("rule")
        .eq("id", made.checkId as string)
        .single(),
    );
    // Piping is not fire safety: the ordinary threshold rule, not the smoke control variant.
    expect(check.rule).toBe("threshold");
  });

  it("reads a piping datasheet as ordinary, and shows a value within its bound", async () => {
    const { owner, projectId, pump, vessel } = await setup();
    for (const doc of [pump, vessel])
      expect((await runComparison(owner.db, new SimulatedModel(), doc)).error).toBeNull();
    const read = await fireSafetyOf(owner.db, projectId, [pump, vessel]);
    expect(read.get(pump)?.reason ?? null).toBeNull();
    expect(read.get(vessel)?.reason ?? null).toBeNull();
    const { rows } = await rowsOf(owner.db, pump);
    const within = rows.find((r) => r.flag === "within");
    if (!within) throw new Error("no within row");
    const audit = await createAudit(owner.db, {
      projectId,
      periodStart: new Date(Date.now() - 3_600_000).toISOString(),
      periodEnd: new Date(Date.now() + 60_000).toISOString(),
      sizes: { finding: 100, no_gap: 100, not_found: 100, other: 100 },
    });
    if (!audit.ok) throw new Error(JSON.stringify(audit));
    const shown = await readAudits(owner.db, projectId, audit.id);
    if (!shown.allowed || !shown.audit) throw new Error("no audit");
    const drawn = shown.audit.items.filter((i) => i.kind === "datasheet_row");
    expect(drawn.find((i) => i.datasheet?.passage === within.passage)?.datasheet?.flag).toBe(
      "within",
    );
    expect(drawn.some((i) => i.datasheet?.flag === "not_shown")).toBe(false);
  });
});
