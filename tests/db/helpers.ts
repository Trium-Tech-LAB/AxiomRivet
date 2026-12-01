import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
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
