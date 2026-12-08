import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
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
  const verified = await db.auth.mfa.challengeAndVerify({
    factorId: factor.data.id,
    code: totp(secret),
  });
  if (verified.error) throw verified.error;
  return { db, userId: data.user.id, email, password, factorId: factor.data.id, secret };
}

export const digest = () => randomUUID().replaceAll("-", "").padEnd(64, "0");

/**
 * A client that bypasses row-level security and table grants, so that only triggers and checks
 * stand in its way.
 */
export const serviceClient = (): Db => serverServiceClient();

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
