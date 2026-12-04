import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { serviceClient as serverServiceClient } from "@/lib/service.server";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";

export type Db = SupabaseClient<Database>;

export function anonClient(): Db {
  return createClient<Database>(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Signs up a fresh user on local Supabase (e-mail confirmation is off locally). */
export async function newUser(): Promise<{ db: Db; userId: string }> {
  const db = anonClient();
  const { data, error } = await db.auth.signUp({
    email: `test-${randomUUID()}@example.test`,
    password: `pw-${randomUUID()}`,
  });
  if (error || !data.user || !data.session) throw error ?? new Error("sign-up returned no session");
  return { db, userId: data.user.id };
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
