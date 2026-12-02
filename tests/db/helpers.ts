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
