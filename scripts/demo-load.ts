// Loads the fabricated HVAC demonstration project into a new account, so that the tool can be
// tried without any client document (R33 of docs/ROADMAP.md):
//   pnpm demo:load [--email demo@axiomrivet.test]
// On a server: sudo axr demo [EMAIL], or install.sh --demo. Every document comes from
// tests/fixtures/files, all of it invented ("Résidence des Tilleuls", lot CVC). The documents go
// through the same import functions as the screens, as the new account at its second factor:
// nothing is written behind the database's rules. No model is called and nothing is validated:
// assessments, requirements and checks are left for the person trying the tool, as on a real
// project.
//
// Safe to run again: when the account exists and holds the project, nothing changes. The account
// gets a generated password, printed once, and no second factor: its owner enrols one at the
// first sign-in, as every account does.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { type CommentSource, importCommentFile } from "../src/lib/comments/import.server.ts";
import type { Database } from "../src/lib/database.types.ts";
import { serviceClient } from "../src/lib/service.server.ts";
import {
  importSpecificationFile,
  type PieceOptions,
} from "../src/lib/specification/import.server.ts";
import { supabasePublishableKey, supabaseUrl } from "../src/lib/supabase-config.ts";
import { BASELINE_DRAWINGS, CCAP_DOCX, DPGF_XLSX } from "../tests/fixtures/baseline.ts";
import { ANNOTATED_PDF, BCF_21, CCTP_NUMBERED, VISA_XLSX } from "../tests/fixtures/expected.ts";
import { totp } from "../tests/totp.ts";

type Db = SupabaseClient<Database>;

/** The demonstration project's name: how a later run finds it. Data, not interface text. */
export const DEMO_PROJECT = "Demonstration: Résidence des Tilleuls, HVAC (fabricated)";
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
    .find((p) => p?.name === DEMO_PROJECT);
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

  // The factor was only for loading: its owner enrols their own at the first sign-in.
  await db.auth.signOut();
  const removed = await admin.auth.admin.mfa.deleteFactor({ id: factorId, userId });
  if (removed.error) throw removed.error;
  return { state: "loaded", email, password, projectId, documents } satisfies DemoResult;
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
