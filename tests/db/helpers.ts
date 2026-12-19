import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { challengeAndVerify } from "@/lib/challenge.server";
import type { Database, Json } from "@/lib/database.types";
import { serviceClient as serverServiceClient } from "@/lib/service.server";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import { totp } from "../totp";

export type Db = SupabaseClient<Database>;

export function anonClient(): Db {
  return createClient<Database>(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Signs up a fresh user on local Supabase (e-mail confirmation is off locally), enrols a TOTP
 * factor and verifies it, so the session is at `aal2` like a signed-in user's.
 */
export async function newUser() {
  const db = anonClient();
  const email = `test-${randomUUID()}@example.test`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await db.auth.signUp({ email, password });
  if (error || !data.user || !data.session) throw error ?? new Error("sign-up returned no session");
  const factor = await db.auth.mfa.enroll({ factorType: "totp" });
  if (factor.error) throw factor.error;
  const secret = factor.data.totp.secret;
  const refused = await challengeAndVerify(db, factor.data.id, totp(secret));
  if (refused) throw refused;
  return { db, userId: data.user.id, email, password, factorId: factor.data.id, secret };
}

export const digest = () => randomUUID().replaceAll("-", "").padEnd(64, "0");

/**
 * A client that bypasses row-level security and table grants, so that only triggers and checks
 * stand in its way.
 */
export const serviceClient = (): Db => serverServiceClient();

/** What the server records once it stored a deposit's bytes for an account (index_file_stored). */
export async function noteStored(db: Db, projectId: string, sha: string) {
  const session = (await db.auth.getSession()).data.session;
  if (!session) throw new Error("noteStored: no signed-in account");
  const { error } = await serviceClient().rpc("note_stored_file", {
    p_project_id: projectId,
    p_sha256: sha,
    p_stored_for: session.user.id,
  });
  if (error) throw new Error(`note_stored_file: ${error.code} ${error.message}`);
}

export const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

/**
 * As the database owner, through psql: the only role that writes deployment-level grants and
 * catalog rows (validators, validation subjects, deployment administrators). Callers pass only
 * values they generated or checked (uuids, numbers, fixed words).
 */
export const ownerSql = (query: string) =>
  execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-Atc", query], {
    encoding: "utf8",
  }).trim();

/** A fabricated digest and the path every stored document has: its project, then its digest. */
export const storedAt = (projectId: string | undefined, sha = digest()) => ({
  p_sha256: sha,
  p_storage_path: `${projectId}/${sha}`,
});

/** The same for a row inserted by hand. */
export const storedRow = (projectId: string | undefined, sha = digest()) => ({
  sha256: sha,
  storage_path: `${projectId}/${sha}`,
});

// biome-ignore lint/suspicious/noExplicitAny: the row as the chained select returns it.
type Inserted = { data: any; error: { code?: string; message: string } | null };
// biome-ignore lint/suspicious/noExplicitAny: a PostgREST builder of any table, chained as given.
type Step = (query: any) => any;

/**
 * An exchange with the assistant written by hand, as a test of the database's own checks: the
 * server's stamp first (stamp_exchange, what the assistant does before it records an answer),
 * then the insert with the account's session, chained as `.insert(row)` would be.
 */
export function stampedInsert(
  db: Db,
  table: "assistant_exchange" | "tender_assistant_exchange",
  row: Record<string, unknown>,
  steps: Step[] = [],
) {
  return {
    select: (...args: unknown[]) =>
      stampedInsert(db, table, row, [...steps, (q) => q.select(...args)]),
    single: () => stampedInsert(db, table, row, [...steps, (q) => q.single()]),
    // biome-ignore lint/suspicious/noThenProperty: awaited like the builder it stands for.
    then<A = Inserted, B = never>(
      resolve?: ((value: Inserted) => A | PromiseLike<A>) | null,
      reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
    ): Promise<A | B> {
      const run = async (): Promise<Inserted> => {
        const stamped = await serviceClient().rpc("stamp_exchange", {
          p_table: table,
          p_row: row as Json,
        });
        if (stamped.error) throw new Error(stamped.error.message);
        let query = db.from(table).insert(row as never);
        for (const step of steps) query = step(query);
        return (await query) as Inserted;
      };
      return run().then(resolve, reject);
    },
  };
}
