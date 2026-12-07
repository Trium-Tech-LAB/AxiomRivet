// Loads the fabricated HVAC demonstration project into a new account, so that the tool can be
// tried without any client document (R33 of docs/ROADMAP.md):
//   pnpm demo:load [--email demo@axiomrivet.test]
// On a server: sudo axr demo [EMAIL], or install.sh --demo. Every document comes from
// tests/fixtures/files, all of it invented ("Résidence des Tilleuls", lots CVC and désenfumage).
// The documents go through the same import functions as the screens, as the new account at its
// second factor: nothing is written behind the database's rules. No model is called and nothing
// is validated: assessments, requirements and checks are left for the person trying the tool, as
// on a real project. Since the audit of 1.2 the project also holds what versions 0.7 to 1.2 work
// on: a quantified CCTP (requirements to propose), a change order awaiting its decision, a
// document register with a calculation note read for its inventory, a late drawing and a
// datasheet, and a design office holding the smoke control note.
//
// Safe to run again: when the account exists and holds the project, nothing changes. The account
// gets a generated password, printed once, and no second factor: its owner enrols one at the
// first sign-in, as every account does.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { importChangeOrderFile } from "../src/lib/change-orders/import.server.ts";
import { type CommentSource, importCommentFile } from "../src/lib/comments/import.server.ts";
import type { Database } from "../src/lib/database.types.ts";
import { importExecutionFile } from "../src/lib/execution/import.server.ts";
import { serviceClient } from "../src/lib/service.server.ts";
import {
  importSpecificationFile,
  type PieceOptions,
} from "../src/lib/specification/import.server.ts";
import { supabasePublishableKey, supabaseUrl } from "../src/lib/supabase-config.ts";
import {
  BASELINE_DRAWINGS,
  CCAP_DOCX,
  CHANGE_ORDER_DOCX,
  DPGF_XLSX,
} from "../tests/fixtures/baseline.ts";
import { NOTE_PDF } from "../tests/fixtures/calc-notes.ts";
import { ANNOTATED_PDF, BCF_21, CCTP_NUMBERED, VISA_XLSX } from "../tests/fixtures/expected.ts";
import { CCTP_QUANTIFIED_DOCX } from "../tests/fixtures/requirements.ts";
import { totp } from "../tests/totp.ts";

type Db = SupabaseClient<Database>;

/**
 * The demonstration project's name, shown as is to the person trying the tool, who works in
 * French: how a later run finds it. The name of releases up to 1.2.0 is still recognised.
 */
export const DEMO_PROJECT = "Démonstration : Résidence des Tilleuls, CVC (fictif)";
const EARLIER_NAMES = ["Demonstration: Résidence des Tilleuls, HVAC (fabricated)"];
export const DEMO_EMAIL = "demo@axiomrivet.test";

const fixture = (name: string) => ({
  name,
  type: "application/octet-stream",
  bytes: new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../tests/fixtures/files/${name}`, import.meta.url))),
  ),
});

/** The pieces and comment sources of the project, in the order a site would receive them. */
const PIECES: { file: string; options: (hvac: string) => PieceOptions }[] = [
  { file: CCTP_NUMBERED.file, options: (hvac) => ({ kind: "cctp", workPackageIds: [hvac] }) },
  // Its quantified articles (velocities, pressures) are what "Propose requirements" finds.
  {
    file: CCTP_QUANTIFIED_DOCX.file,
    options: (hvac) => ({ kind: "cctp", workPackageIds: [hvac] }),
  },
  { file: CCAP_DOCX.file, options: () => ({ kind: "ccap" }) },
  {
    file: DPGF_XLSX.file,
    options: (hvac) => ({
      kind: "dpgf",
      workPackageIds: [hvac],
      dpgf: { sheet: DPGF_XLSX.sheet, mapping: DPGF_XLSX.mapping },
    }),
  },
  ...BASELINE_DRAWINGS.map((file) => ({
    file,
    options: (hvac: string): PieceOptions => ({ kind: "drawing", workPackageIds: [hvac] }),
  })),
];

const COMMENTS: { file: string; source: CommentSource }[] = [
  {
    file: VISA_XLSX.file,
    source: {
      type: "review_sheet",
      sheet: VISA_XLSX.commentSheet,
      mapping: { comment: "C", reviewedDocument: "B", itemMark: "A", author: "D" },
    },
  },
  { file: ANNOTATED_PDF.file, source: { type: "annotated_pdf" } },
  { file: BCF_21.file, source: { type: "bcf" } },
];

export type DemoResult =
  | { state: "loaded"; email: string; password: string; projectId: string; documents: number }
  | { state: "exists"; email: string; projectId: string };

async function findAccount(admin: Db, email: string) {
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const found = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (found) return found;
    if (data.users.length < 200) return null;
  }
}

/** The demonstration project of an account, if it holds one. */
async function demoProjectOf(admin: Db, userId: string): Promise<string | null> {
  const { data, error } = await admin
    .from("project_member")
    .select("project:project_id(id, name)")
    .eq("user_id", userId);
  if (error) throw error;
  const project = data
    .map((row) => row.project as unknown as { id: string; name: string } | null)
    .find((p) => p?.name === DEMO_PROJECT || EARLIER_NAMES.includes(p?.name ?? ""));
  return project?.id ?? null;
}

/** Signs the new account in at its second factor, as the screens do; returns the factor too. */
async function signInAtSecondFactor(email: string, password: string) {
  const db = createClient<Database>(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signedIn = await db.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  const factor = await db.auth.mfa.enroll({ factorType: "totp" });
  if (factor.error) throw factor.error;
  const verified = await db.auth.mfa.challengeAndVerify({
    factorId: factor.data.id,
    code: totp(factor.data.totp.secret),
  });
  if (verified.error) throw verified.error;
  return { db, userId: signedIn.data.user.id, factorId: factor.data.id };
}

export async function loadDemo(email = DEMO_EMAIL, admin: Db = serviceClient()) {
  const existing = await findAccount(admin, email);
  if (existing) {
    const projectId = await demoProjectOf(admin, existing.id);
    if (projectId) return { state: "exists", email, projectId } satisfies DemoResult;
    throw new Error(
      `the account ${email} exists without the demonstration project: choose another e-mail (axr demo OTHER-EMAIL)`,
    );
  }

  const password = randomBytes(18).toString("base64url");
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const { db, userId, factorId } = await signInAtSecondFactor(email, password);

  const project = await db.from("project").insert({ name: DEMO_PROJECT }).select("id").single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const hvac = await db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: "CVC",
    p_name: "Chauffage, ventilation, climatisation et désenfumage",
    p_trade: "hvac",
  });
  if (hvac.error) throw hvac.error;

  let documents = 0;
  for (const piece of PIECES) {
    const result = await importSpecificationFile(
      db,
      projectId,
      fixture(piece.file),
      piece.options(hvac.data),
    );
    if (!result.ok) throw new Error(`import of ${piece.file} failed: ${result.error}`);
    documents++;
  }
  for (const comments of COMMENTS) {
    const result = await importCommentFile(db, projectId, fixture(comments.file), comments.source);
    if (!result.ok) throw new Error(`import of ${comments.file} failed: ${result.error}`);
    documents++;
  }

  documents += await loadWork(db, projectId, hvac.data);

  // The factor was only for loading: its owner enrols their own at the first sign-in.
  await db.auth.signOut();
  const removed = await admin.auth.admin.mfa.deleteFactor({ id: factorId, userId });
  if (removed.error) throw removed.error;
  return { state: "loaded", email, password, projectId, documents } satisfies DemoResult;
}

const must = <T>(r: { data: T; error: { message: string } | null }, what: string) => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as NonNullable<T>;
};

/** A date `days` from today (UTC), as the register stores planned dates. */
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/**
 * What versions 0.7 to 1.2 work on: a change order awaiting its decision, a smoke control
 * package, a document register (a calculation note read for its inventory, a late drawing, a
 * datasheet) and a design office holding the smoke control note. Returns the documents imported.
 */
async function loadWork(db: Db, projectId: string, hvac: string) {
  let documents = 0;
  const order = await importChangeOrderFile(db, projectId, fixture(CHANGE_ORDER_DOCX.file), {
    number: CHANGE_ORDER_DOCX.number,
    workPackageIds: [hvac],
  });
  if (!order.ok) throw new Error(`import of ${CHANGE_ORDER_DOCX.file} failed: ${order.error}`);
  documents++;
  const smoke = must(
    await db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "DES",
      p_name: "Désenfumage",
      p_trade: "smoke_control",
    }),
    "smoke control package",
  );
  const entries = [
    {
      code: "NDC-CVC-001",
      title: "Note de calcul ventilation",
      kind: "calculation_note",
      wp: hvac,
      due: 7,
    },
    { code: "PLN-CVC-101", title: "Plan de ventilation R+1", kind: "drawing", wp: hvac, due: -3 },
    { code: "FT-CVC-201", title: "Fiche technique CTA", kind: "datasheet", wp: hvac, due: 14 },
    {
      code: "NDC-DES-001",
      title: "Note de calcul désenfumage",
      kind: "calculation_note",
      wp: smoke,
      due: 10,
    },
  ] as const;
  const ids = new Map<string, string>();
  for (const e of entries) {
    const row = must(
      await db
        .from("register_entry")
        .insert({
          project_id: projectId,
          code: e.code,
          title: e.title,
          kind: e.kind,
          work_package_id: e.wp,
          planned_on: inDays(e.due),
          planned_source: "entered",
        })
        .select("id")
        .single(),
      `register entry ${e.code}`,
    );
    ids.set(e.code, row.id);
  }
  // Index A of the ventilation note, drafted by us and read: its inventory can be proposed.
  const note = ids.get("NDC-CVC-001") ?? "";
  must(
    await db.rpc("record_index_event", { p_entry_id: note, p_kind: "drafted", p_index: "A" }),
    "index A of the ventilation note",
  );
  const read = await importExecutionFile(db, projectId, fixture(NOTE_PDF.file), {
    entryId: note,
    index: "A",
  });
  if (!read.ok) throw new Error(`import of ${NOTE_PDF.file} failed: ${read.error}`);
  documents++;
  // A design office produces the smoke control note: the register shows it with the office.
  const office = must(
    await db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple (fictif)" }),
    "design office",
  );
  must(
    await db.rpc("assign_register_entry", {
      p_entry_id: ids.get("NDC-DES-001") ?? "",
      p_party_id: office,
    }),
    "smoke control note to the design office",
  );
  return documents;
}

async function main() {
  const { values } = parseArgs({ options: { email: { type: "string", default: DEMO_EMAIL } } });
  const result = await loadDemo(values.email);
  if (result.state === "exists") {
    console.log(`demo: ${result.email} already holds the demonstration project; nothing changed`);
    return;
  }
  console.log(
    `demo: project "${DEMO_PROJECT}" loaded with ${result.documents} fabricated documents`,
  );
  console.log(`account ${result.email}; this password is shown once:`);
  console.log(result.password);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: Error) => {
    console.error(`demo: ${error.message}`);
    process.exit(1);
  });
}
