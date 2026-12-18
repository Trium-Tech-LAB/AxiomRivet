import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { translate } from "@/i18n";
import { runCheck } from "@/lib/checks/run.server";
import { buildResponseSheet } from "@/lib/export.server";
import { type Prompt, SimulatedModel } from "@/lib/llm";
import { readFragments } from "@/lib/reference/held";
import { importReferenceFile, type ReferenceOptions } from "@/lib/reference/import.server";
import { readReferenceSettings } from "@/lib/reference/settings.server";
import { proposeRequirements } from "@/lib/requirements/propose.server";
import { readSource } from "@/lib/source/read.server";
import { MARBLE_PASSAGE, md, REGULATION_MD, STANDARD_MD, standardPdf } from "../fixtures/reference";
import { addExternal, piece } from "./access-setup";
import { currentResult, done, ductCheck, ok } from "./checks-setup";
import { type Db, digest, newUser, ownerSql, serviceClient } from "./helpers";
import { newEntry } from "./register-setup";

// R17: regulations and standards imported per deployment. The mode and the switches are
// deployment-wide, so every test that depends on them is in this one file, run in order, and the
// public default (reference_only, both switches off) is restored at the end.

const AR070 = "AR070";
const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";
/** A check input's passage, quoted as the export carries it: a run of MARBLE_PASSAGE. */
const INPUT_PASSAGE = "fabricated pressure of 1234 Pa";
const SCAN = new Uint8Array(
  readFileSync(fileURLToPath(new URL("../fixtures/files/scan.pdf", import.meta.url))),
);

type User = Awaited<ReturnType<typeof newUser>>;
let admin: User;
let do1: User;
let stranger: User;
let projectId: string;
let partyId: string;

function grantAdmin(userId: string) {
  z.uuid().parse(userId);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${userId}', 'grant', 'Fabricated Admin', 'Test operator')`);
}

const settings = (
  db: Db,
  mode: "reference_only" | "licensed_text",
  modelPassages = false,
  externalPartyReads = false,
) =>
  db.rpc("set_reference_settings", {
    p_mode: mode,
    p_model_passages: modelPassages,
    p_external_party_reads: externalPartyReads,
    p_operator_name: "Fabricated Operator",
  });

const declare = (db: Db, storage: boolean, model: boolean, external: boolean) =>
  db.rpc("record_licence_declaration", {
    p_holder: "Fabricated Holder",
    p_licence_reference: "FAB-LIC-0001",
    p_scope: "Invented test licence, for this test only.",
    p_covers_shared_storage: storage,
    p_covers_model_provider: model,
    p_covers_external_party: external,
    p_declared_by_name: "Fabricated Operator",
  });

/** A file whose bytes, hence digest, are new to the project on every run. */
const markdown = (name: string, text: string) => ({
  name,
  type: "text/markdown",
  bytes: md(`${text}\nFabricated run ${digest()}.\n`),
});

const importAs = (
  db: Db,
  file: { name: string; type: string; bytes: Uint8Array },
  options: ReferenceOptions,
) => importReferenceFile(db, projectId, file, options);

async function imported(...args: Parameters<typeof importAs>) {
  const result = await importAs(...args);
  if (!result.ok) throw new Error(result.error);
  return result;
}

/** Every cell of the sheet of checks of the project's export, in English. */
async function checkCells(db: Db) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await buildResponseSheet(db, projectId, "en")) as never);
  const sheet = workbook.getWorksheet(translate("en", "export.checksSheet"));
  if (!sheet) throw new Error("no sheet of checks");
  const cells: string[] = [];
  sheet.eachRow((row) => {
    for (const v of (row.values as unknown[]).slice(1)) cells.push(String(v ?? ""));
  });
  return cells;
}

const clausesOf = async (db: Db, documentId: string) =>
  (
    ok(
      await db
        .from("reference_clause")
        .select("clause, ordinal")
        .eq("document_id", documentId)
        .order("ordinal"),
    ) as { clause: string }[]
  ).map((c) => c.clause);

const fragmentCount = async (db: Db, documentId: string) =>
  (ok(await db.from("fragment").select("id").eq("document_id", documentId)) as unknown[]).length;

beforeAll(async () => {
  [admin, do1, stranger] = await Promise.all([newUser(), newUser(), newUser()]);
  grantAdmin(admin.userId);
  ok(await settings(admin.db, "reference_only"));
  projectId = ok(
    await admin.db.from("project").insert({ name: "Reference texts" }).select("id").single(),
  ).id;
  const A = ok(
    await admin.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "A",
      p_name: "Lot A",
      p_trade: "hvac",
    }),
  );
  partyId = ok(
    await admin.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple" }),
  );
  await addExternal(admin.db, partyId, do1.email, [A]);
});

afterAll(async () => {
  // The public default, whatever a failed test left behind.
  await settings(admin.db, "reference_only");
});

describe("deployment settings and the licence declaration", () => {
  it("are set by a deployment administrator only", async () => {
    expect((await settings(stranger.db, "reference_only")).error?.code).toBe(PERMISSION_DENIED);
    expect((await declare(stranger.db, true, true, true)).error?.code).toBe(PERMISSION_DENIED);
    expect((await stranger.db.from("licence_declaration").select("id")).data).toEqual([]);
    expect((await stranger.db.from("reference_setting").select("id")).data).toEqual([]);
  });

  it("refuses licensed_text and the model switch without a declaration that covers them", async () => {
    // The shared database keeps every earlier declaration: the latest one is what counts.
    ok(await declare(admin.db, false, false, false));
    expect((await settings(admin.db, "licensed_text")).error?.code).toBe(AR070);
    expect((await settings(admin.db, "reference_only", true)).error?.code).toBe(AR070);
    ok(await declare(admin.db, true, false, false));
    expect((await settings(admin.db, "licensed_text", true)).error?.code).toBe(AR070);
    expect((await settings(admin.db, "licensed_text", false, true)).error?.code).toBe(AR070);
    // Nor an external party's reading in reference_only: it would reach a standard's stored file.
    expect((await settings(admin.db, "reference_only", false, true)).error?.code).toBe(AR070);
    expect(await readReferenceSettings(admin.db)).toEqual({
      mode: "reference_only",
      modelPassages: false,
      externalPartyReads: false,
    });
  });

  it("records the declaration and every settings change, with name and date, in the audit chain", async () => {
    const declarationId = ok(await declare(admin.db, true, true, true));
    const settingId = ok(await settings(admin.db, "licensed_text", true));
    // The chain records the row, its author and its date; the row keeps the name, never updated.
    for (const [table, id] of [
      ["licence_declaration", declarationId],
      ["reference_setting", settingId],
    ] as const) {
      z.uuid().parse(id);
      const event = ownerSql(
        `select actor_id || ' ' || (created_at is not null) from public.audit_event
         where table_name = '${table}' and row_id = '${id}'`,
      );
      expect(event).toBe(`${admin.userId} true`);
    }
    const declared = ok(
      await admin.db
        .from("licence_declaration")
        .select("declared_by_name, content_digest, created_at")
        .eq("id", declarationId)
        .single(),
    );
    expect(declared.declared_by_name).toBe("Fabricated Operator");
    expect(declared.content_digest).toMatch(/^[0-9a-f]{64}$/);
    const set = ok(
      await admin.db
        .from("reference_setting")
        .select("operator_name, declaration_id, content_digest, created_at")
        .eq("id", settingId)
        .single(),
    );
    expect([set.operator_name, set.declaration_id]).toEqual(["Fabricated Operator", declarationId]);
    expect(set.content_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await readReferenceSettings(admin.db)).toEqual({
      mode: "licensed_text",
      modelPassages: true,
      externalPartyReads: false,
    });
    // A narrower declaration turns off at once what it no longer covers.
    ok(await declare(admin.db, true, false, false));
    expect((await readReferenceSettings(admin.db)).modelPassages).toBe(false);
    ok(await declare(admin.db, false, false, false));
    expect((await readReferenceSettings(admin.db)).mode).toBe("reference_only");
    ok(await declare(admin.db, true, true, true));
    ok(await settings(admin.db, "reference_only"));
  });
});

describe("in reference_only", () => {
  let standardId: string;
  let regulationId: string;

  beforeAll(async () => {
    ok(await settings(admin.db, "reference_only"));
  });

  it("imports a regulation with its text, split by clause", async () => {
    const result = await imported(admin.db, markdown("FAB-REG-0001.md", REGULATION_MD), {
      kind: "regulation",
      reference: "FAB-REG-0001",
      inForceOn: "2026-01-01",
    });
    regulationId = result.documentId;
    expect(result.stored).toBe(true);
    expect(await clausesOf(admin.db, regulationId)).toEqual(["1", "2"]);
    expect(await fragmentCount(admin.db, regulationId)).toBeGreaterThan(1);
  });

  it("stores a file under the type its bytes show, whatever type the sender declared", async () => {
    // A text file declared as an image a browser would render, scripts included.
    const file = { ...markdown("FAB-REG-0002.md", REGULATION_MD), type: "image/svg+xml" };
    const result = await imported(admin.db, file, {
      kind: "regulation",
      reference: "FAB-REG-0002",
      inForceOn: "2026-01-01",
    });
    expect(result.stored).toBe(true);
    const sha = createHash("sha256").update(file.bytes).digest("hex");
    const object = await serviceClient().storage.from("documents").download(`${projectId}/${sha}`);
    expect(object.data?.type).toBe("application/octet-stream");
  });

  it("reads a file as the format of its name as stored, cut to 255 characters", async () => {
    // Markdown by its full name, a PDF by the name the row keeps: refused, the bytes are no PDF.
    const name = `${"a".repeat(251)}.pdf.md`;
    const result = await importAs(admin.db, markdown(name, REGULATION_MD), {
      kind: "regulation",
      reference: "FAB-REG-0003",
      inForceOn: "2026-01-01",
    });
    expect(result).toEqual({ ok: false, error: "unsupportedFormat" });
  });

  it("keeps a standard's clauses, never its file or its words (.md and PDF)", async () => {
    const result = await imported(admin.db, markdown("FAB-STD-0001.md", STANDARD_MD), {
      kind: "mandatory_standard",
      reference: "FAB-STD-0001",
      title: "Fabricated marble joints",
      editionOn: "2025-06-01",
      inForceOn: "2025-09-01",
    });
    standardId = result.documentId;
    expect([result.stored, result.fragmentCount, result.clauseCount]).toEqual([false, 0, 5]);
    expect(await clausesOf(admin.db, standardId)).toEqual(["1", "2", "2.1", "2.2", "A"]);
    expect(await fragmentCount(serviceClient(), standardId)).toBe(0);
    const document = ok(
      await admin.db
        .from("document")
        .select("storage_path, reference_code, edition_on, phase")
        .eq("id", standardId)
        .single(),
    );
    expect(document).toEqual({
      storage_path: null,
      reference_code: "FAB-STD-0001",
      edition_on: "2025-06-01",
      phase: "reference",
    });
    const pdf = await imported(
      admin.db,
      { name: "FAB-STD-0002.pdf", type: "application/pdf", bytes: await standardPdf() },
      { kind: "voluntary_standard", reference: "FAB-STD-0002" },
    );
    expect([pdf.stored, pdf.fragmentCount, pdf.clauseCount]).toEqual([false, 0, 4]);
  });

  it("refuses a scanned PDF", async () => {
    expect(
      await importAs(
        admin.db,
        { name: "scan.pdf", type: "application/pdf", bytes: SCAN },
        { kind: "regulation", reference: "FAB-REG-0002" },
      ),
    ).toEqual({ ok: false, error: "pdfWithoutText" });
  });

  it("refuses, in the database, a fragment or a stored file of a standard", async () => {
    const sha = digest();
    const base = {
      p_project_id: projectId,
      p_file_name: "forged.md",
      p_sha256: sha,
      p_clauses: ["1"],
      p_piece_kind: "voluntary_standard" as const,
      p_reference_code: "FAB-STD-0003",
    };
    const fragment = {
      ordinal: 0,
      section_path: ["1"],
      article: "1",
      page: null,
      text: MARBLE_PASSAGE,
    };
    const withFragment = await admin.db.rpc("import_reference_text", {
      ...base,
      p_storage_path: null as unknown as string,
      p_fragments: [fragment],
    });
    expect(withFragment.error?.code).toBe(AR070);
    const withFile = await admin.db.rpc("import_reference_text", {
      ...base,
      p_storage_path: `${projectId}/${sha}`,
      p_fragments: [],
    });
    expect(withFile.error?.code).toBe(AR070);
    // Not even the service role writes one past the trigger.
    const document = ok(
      await admin.db.rpc("import_reference_text", {
        ...base,
        p_storage_path: null as unknown as string,
        p_fragments: [],
      }),
    );
    const forged = await serviceClient().from("fragment").insert({
      project_id: projectId,
      document_id: document,
      ordinal: 0,
      section_path: [],
      text: MARBLE_PASSAGE,
      phase: "reference",
    });
    expect(forged.error).not.toBeNull();
    expect(await fragmentCount(serviceClient(), document)).toBe(0);
  });

  it("checks a requirement typed with its clause like any other", async () => {
    const clause = ok(
      await admin.db
        .from("reference_clause")
        .select("id")
        .eq("document_id", standardId)
        .eq("clause", "2.1")
        .single(),
    );
    const proposed = ok(
      await admin.db.rpc("propose_clause_requirement", {
        p_clause_id: clause.id,
        p_text: "Air velocity in the fabricated marble duct is at most 3 m/s.",
        p_quantity_kind: "velocity",
        p_comparator: "le",
        p_threshold: "3",
        p_unit: "m/s",
      }),
    );
    const version = ok(
      await admin.db.from("requirement_version").select("*").eq("id", proposed).single(),
    );
    expect([version.status, version.origin, version.passage, version.fragment_id]).toEqual([
      "proposed",
      "human",
      null,
      null,
    ]);
    expect(version.clause_id).toBe(clause.id);
    ok(
      await admin.db.rpc("decide_requirement", {
        p_revises_id: proposed,
        p_status: "validated",
        p_text: version.text,
        p_passage: null as unknown as string,
        p_quantity_kind: "velocity",
        p_comparator: "le",
        p_threshold: "3",
        p_unit: "m/s",
      }),
    );
    const current = ok(
      await admin.db
        .from("current_requirement")
        .select("status, clause_id")
        .eq("requirement_id", version.requirement_id)
        .single(),
    );
    expect(current).toEqual({ status: "validated", clause_id: clause.id });
    const { checkId } = await ductCheck(admin.db, projectId, version.requirement_id);
    const run = await runCheck(admin.db, serviceClient(), admin.userId, checkId);
    expect(run.ok).toBe(true);
    const result = ok(await currentResult(admin.db, checkId));
    expect(result.displayed_state).toBe("satisfied");
    // A stranger to the project types nothing from its clauses.
    expect(
      (
        await stranger.db.rpc("propose_clause_requirement", {
          p_clause_id: clause.id,
          p_text: "Forged.",
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
  });

  it("gives an external party no reference text unless the operator allows it and it is shared", async () => {
    const reads = async () =>
      (
        ok(
          await do1.db
            .from("document")
            .select("id")
            .eq("phase", "reference")
            .eq("project_id", projectId),
        ) as {
          id: string;
        }[]
      ).map((d) => d.id);
    expect(await reads()).toEqual([]);
    expect(
      (await do1.db.from("reference_clause").select("id").eq("project_id", projectId)).data,
    ).toEqual([]);
    // Switch off: not even shareable.
    const refused = await admin.db.rpc("share_document", {
      p_document_id: regulationId,
      p_party_id: partyId,
      p_action: "share",
    });
    expect(refused.error).not.toBeNull();
    ok(await settings(admin.db, "reference_only", false, true));
    expect(await reads()).toEqual([]);
    ok(
      await admin.db.rpc("share_document", {
        p_document_id: regulationId,
        p_party_id: partyId,
        p_action: "share",
      }),
    );
    expect(await reads()).toEqual([regulationId]);
    expect(await clausesOf(do1.db, regulationId)).toEqual(["1", "2"]);
    expect(await fragmentCount(do1.db, regulationId)).toBeGreaterThan(1);
    expect(await clausesOf(do1.db, standardId)).toEqual([]);
    // The operator turns it off: the share stays recorded, the text is no longer read.
    ok(await settings(admin.db, "reference_only"));
    expect(await reads()).toEqual([]);
    expect(await fragmentCount(do1.db, regulationId)).toBe(0);
  });
});

describe("a decision on a requirement", () => {
  const passage = "Les gaines fabriquees respectent une vitesse de 4 m/s.";
  let proposedId: string;
  let otherFragmentId: string;
  let limited: User;

  const fragmentOf = async (documentId: string) =>
    ok(await admin.db.from("fragment").select("id").eq("document_id", documentId).single()).id;

  beforeAll(async () => {
    const packageA = ok(
      await admin.db
        .from("work_package")
        .select("id")
        .eq("project_id", projectId)
        .eq("code", "A")
        .single(),
    ).id;
    const packageB = ok(
      await admin.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "B",
        p_name: "Lot B",
        p_trade: "hvac",
      }),
    );
    const inB = await fragmentOf(
      (await piece(admin.db, projectId, "cctp", [packageB], passage)) as string,
    );
    otherFragmentId = await fragmentOf(
      (await piece(admin.db, projectId, "cctp", [packageB], passage)) as string,
    );
    proposedId = ok(
      await admin.db.rpc("propose_requirement", {
        p_fragment_id: inB,
        p_text: "Typed by a person.",
        p_passage: passage,
        p_origin: "human",
      }),
    );
    const { requirement_id } = ok(
      await admin.db
        .from("requirement_version")
        .select("requirement_id")
        .eq("id", proposedId)
        .single(),
    );
    done(
      await admin.db.rpc("set_work_package", {
        p_table: "requirement",
        p_row_id: requirement_id,
        p_work_package_id: packageB,
      }),
    );
    limited = await newUser();
    const internal = ok(
      await admin.db
        .from("party")
        .select("id")
        .eq("project_id", projectId)
        .eq("kind", "internal")
        .single(),
    ).id;
    ok(
      await admin.db.rpc("add_party_member", {
        p_party_id: internal,
        p_email: limited.email,
        p_work_package_ids: [packageA],
      }),
    );
    ok(
      await admin.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: limited.email,
        p_role: "producer",
      }),
    );
  });

  it("is refused to an account limited to another work package", async () => {
    const decided = await limited.db.rpc("decide_requirement", {
      p_revises_id: proposedId,
      p_status: "rejected",
      p_text: "Typed by a person.",
      p_passage: passage,
    });
    expect(decided.error?.code).toBe(PERMISSION_DENIED);
  });

  it("keeps the requirement on its own document", async () => {
    const repointed = await admin.db.rpc("decide_requirement", {
      p_revises_id: proposedId,
      p_status: "validated",
      p_text: "Typed by a person.",
      p_passage: passage,
      p_fragment_id: otherFragmentId,
      p_quantity_kind: "velocity",
      p_comparator: "le",
      p_threshold: "4",
      p_unit: "m/s",
    });
    expect(repointed.error?.code).toBe(CHECK_VIOLATION);
  });
});

describe("in licensed_text", () => {
  let standardId: string;
  let pdfId: string;
  let marbleFragmentId: string;
  let validatedId: string;
  let checkId: string;

  /** A model that records each prompt it is sent. */
  class Recording extends SimulatedModel {
    readonly prompts: Prompt[] = [];
    override async proposeRequirement(...args: Parameters<SimulatedModel["proposeRequirement"]>) {
      this.prompts.push(args[0]);
      return super.proposeRequirement(...args);
    }
  }

  beforeAll(async () => {
    ok(await declare(admin.db, true, true, true));
    ok(await settings(admin.db, "licensed_text"));
  });

  it("imports a standard with its text, split by clause (.md and PDF)", async () => {
    const result = await imported(admin.db, markdown("FAB-STD-0011.md", STANDARD_MD), {
      kind: "voluntary_standard",
      reference: "FAB-STD-0011",
    });
    standardId = result.documentId;
    expect(result.stored).toBe(true);
    expect(result.clauseCount).toBe(5);
    expect(await fragmentCount(admin.db, standardId)).toBe(result.fragmentCount);
    const fragments = ok(
      await admin.db.from("fragment").select("article, text").eq("document_id", standardId),
    ) as { article: string | null; text: string }[];
    expect(fragments.find((f) => f.article === "2.1")?.text).toContain(MARBLE_PASSAGE);
    const pdf = await imported(
      admin.db,
      { name: "FAB-STD-0012.pdf", type: "application/pdf", bytes: await standardPdf() },
      { kind: "mandatory_standard", reference: "FAB-STD-0012" },
    );
    pdfId = pdf.documentId;
    expect([pdf.stored, pdf.clauseCount]).toEqual([true, 4]);
    expect(pdf.fragmentCount).toBeGreaterThanOrEqual(4);
  });

  it("sends no passage of a standard to the model while the switch is off", async () => {
    const model = new Recording();
    await proposeRequirements(admin.db, model, projectId);
    expect(model.prompts.length).toBeGreaterThan(0); // the regulation's fragments
    expect(model.prompts.some((p) => p.user.includes("violet chamber is inspected"))).toBe(true);
    expect(model.prompts.some((p) => /marble|fabricated rivet/i.test(p.user))).toBe(false);
    // The database refuses a model proposal from a standard as well.
    const fragment = ok(
      await admin.db
        .from("fragment")
        .select("id")
        .eq("document_id", standardId)
        .eq("article", "2.1")
        .single(),
    );
    marbleFragmentId = fragment.id;
    const forged = await admin.db.rpc("propose_requirement", {
      p_fragment_id: fragment.id,
      p_text: "Forged.",
      p_passage: MARBLE_PASSAGE,
      p_origin: "llm",
      p_model: "simulated",
      p_prompt_version: "test",
    });
    expect(forged.error?.code).toBe(AR070);
    // A person may still type it from the text, and validate it.
    const proposed = ok(
      await admin.db.rpc("propose_requirement", {
        p_fragment_id: fragment.id,
        p_text: "Typed by a person.",
        p_passage: MARBLE_PASSAGE,
        p_origin: "human",
      }),
    );
    validatedId = ok(
      await admin.db.rpc("decide_requirement", {
        p_revises_id: proposed,
        p_status: "validated",
        p_text: "Typed by a person.",
        p_passage: MARBLE_PASSAGE,
        p_quantity_kind: "velocity",
        p_comparator: "le",
        p_threshold: "3",
        p_unit: "m/s",
      }),
    );
    const version = ok(
      await admin.db
        .from("requirement_version")
        .select("requirement_id")
        .eq("id", proposed)
        .single(),
    );
    ({ checkId } = await ductCheck(admin.db, projectId, version.requirement_id));
    await runCheck(admin.db, serviceClient(), admin.userId, checkId);
    ok(
      await admin.db.rpc("enter_check_input", {
        p_check_id: checkId,
        p_name: "flow",
        p_value: "1234",
        p_unit: "m3/h",
        p_source: "passage",
        p_fragment_id: marbleFragmentId,
        p_passage: INPUT_PASSAGE,
      }),
    );
    // Nor does the export of the checks carry its passage, the requirement's or a value's.
    const cells = await checkCells(admin.db);
    expect(cells.some((c) => c.includes("Typed by a person."))).toBe(true);
    expect(cells.some((c) => c.includes(MARBLE_PASSAGE))).toBe(false);
    expect(cells.some((c) => c.includes(`"${INPUT_PASSAGE}"`))).toBe(false);
  });

  it("sends them once the operator turns the switch on under a declaration that covers it", async () => {
    ok(await settings(admin.db, "licensed_text", true));
    const model = new Recording();
    await proposeRequirements(admin.db, model, projectId);
    expect(model.prompts.some((p) => /fabricated rivet/i.test(p.user))).toBe(true);
    const cells = await checkCells(admin.db);
    expect(cells.some((c) => c.includes(MARBLE_PASSAGE))).toBe(true);
    expect(cells.some((c) => c.includes(`"${INPUT_PASSAGE}"`))).toBe(true);
  });

  it("hides a standard's fragments again once back in reference_only", async () => {
    const { storage_path: path } = ok(
      await admin.db.from("document").select("storage_path").eq("id", pdfId).single(),
    );
    if (!path) throw new Error("the standard's file is stored in licensed_text");
    expect((await admin.db.storage.from("documents").download(path)).error).toBeNull();
    expect(await readSource(admin.db, { documentId: pdfId })).not.toBeNull();
    // R142: a deliverable's passage paired with the standard's clause while its text is held.
    const entryId = await newEntry(admin.db, projectId, "NDC-R142");
    ok(
      await admin.db.rpc("record_index_event", {
        p_entry_id: entryId,
        p_kind: "drafted",
        p_index: "A",
      }),
    );
    const sha = digest();
    const noteId = ok(
      await admin.db.rpc("import_execution_document", {
        p_project_id: projectId,
        p_file_name: "note-r140.pdf",
        p_sha256: sha,
        p_storage_path: `${projectId}/${sha}`,
        p_fragments: [
          {
            ordinal: 0,
            section_path: ["1"],
            article: null,
            page: 1,
            text: "Each marble joint holds the fabricated pressure in the violet chamber.",
          },
        ],
        p_entry_id: entryId,
        p_index: "A",
      }),
    );
    const notePassage = ok(
      await admin.db.from("fragment").select("id").eq("document_id", noteId).single(),
    ).id;
    const pairing = (db: Db) =>
      db.rpc("record_pairing_proposal", {
        p_fragment_id: notePassage,
        p_mode: "full_text",
        p_contract: [],
        p_reference: [marbleFragmentId],
      });
    const searchMarble = async () =>
      (
        ok(
          await admin.db.rpc("search_reference_passages", {
            p_project_id: projectId,
            p_query: "marble joint violet chamber",
          }),
        ) as { id: string }[]
      ).map((r) => r.id);
    expect(await searchMarble()).toContain(marbleFragmentId);
    const [candidate] = ok(await pairing(admin.db)) as { candidate_id: string }[];
    if (!candidate) throw new Error("no candidate");
    ok(await settings(admin.db, "reference_only"));
    expect(await fragmentCount(admin.db, standardId)).toBe(0);
    // Its clause is no longer proposed, recorded, decided or shown beside the deliverable.
    expect(await searchMarble()).not.toContain(marbleFragmentId);
    expect((await pairing(admin.db)).error?.code).toBe("AR271");
    const decidedPairing = await admin.db.rpc("decide_pairing", {
      p_candidate_id: candidate.candidate_id,
      p_decision: "confirmed",
    });
    expect(decidedPairing.error?.code).toBe("AR272");
    expect(
      ok(await admin.db.from("pairing_candidate").select("id").eq("id", candidate.candidate_id)),
    ).toHaveLength(0);
    expect(await clausesOf(admin.db, standardId)).toHaveLength(5);
    // Its stored file is no longer read, nor its passages shown, exported or cited anew.
    expect((await admin.db.storage.from("documents").download(path)).error).not.toBeNull();
    expect(await readSource(admin.db, { documentId: pdfId })).toBeNull();
    expect((await readFragments(admin.db, [marbleFragmentId])).size).toBe(0);
    const cells = await checkCells(admin.db);
    expect(cells.some((c) => c.includes("Typed by a person."))).toBe(true);
    expect(cells.some((c) => c.includes(MARBLE_PASSAGE))).toBe(false);
    expect(cells.some((c) => c.includes(`"${INPUT_PASSAGE}"`))).toBe(false);
    const decided = await admin.db.rpc("decide_requirement", {
      p_revises_id: validatedId,
      p_status: "rejected",
      p_text: "Typed by a person.",
      p_passage: MARBLE_PASSAGE,
    });
    expect(decided.error?.code).toBe(AR070);
    const entered = await admin.db.rpc("enter_check_input", {
      p_check_id: checkId,
      p_name: "flow",
      p_value: "1234",
      p_unit: "m3/h",
      p_source: "passage",
      p_fragment_id: marbleFragmentId,
      p_passage: INPUT_PASSAGE,
    });
    expect(entered.error?.code).toBe(AR070);
    // A new import of a standard keeps references only again.
    const again = await imported(admin.db, markdown("FAB-STD-0013.md", STANDARD_MD), {
      kind: "voluntary_standard",
      reference: "FAB-STD-0013",
    });
    expect(again.stored).toBe(false);
  });
});
