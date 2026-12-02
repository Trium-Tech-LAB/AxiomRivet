import { execFileSync } from "node:child_process";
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

let serviceKey: string | undefined;

/**
 * A client that bypasses row-level security and table grants, so that only triggers and checks
 * stand in its way. Its key is never stored in the repository: SUPABASE_SERVICE_ROLE_KEY, or else
 * the SERVICE_ROLE_KEY that `supabase status --env` prints for the running local stack.
 */
export function serviceClient(): Db {
  serviceKey ??= process.env.SUPABASE_SERVICE_ROLE_KEY || statusServiceKey();
  return createClient<Database>(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Runs the Supabase CLI and parses the JSON object it prints, or returns null. */
function cli(args: string[]): Record<string, unknown> | null {
  try {
    const out = execFileSync("supabase", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return JSON.parse(out.slice(out.indexOf("{")));
  } catch {
    return null;
  }
}

/**
 * The native stack is per git branch: on a branch without its own stack, the key comes from the
 * running stack of this checkout (the database is shared, never reset).
 */
function statusServiceKey(): string {
  const stack = process.env.SUPABASE_STACK;
  let status = cli(["status", "--env", ...(stack ? ["--stack", stack] : [])]);
  if (!status?.SERVICE_ROLE_KEY) {
    const listed = cli(["stack", "list", "--output-format", "json"]) as {
      stacks?: { id: string; project_root: string; owner: string }[];
    } | null;
    // This checkout's running stack, else the only running one (a git worktree has no stack).
    const reachable = listed?.stacks?.filter((s) => s.owner === "reachable") ?? [];
    const running =
      reachable.find((s) => s.project_root === process.cwd()) ??
      (reachable.length === 1 ? reachable[0] : undefined);
    if (running) status = cli(["status", "--env", "--stack", running.id]);
  }
  const key = status?.SERVICE_ROLE_KEY;
  if (typeof key !== "string" || !key)
    throw new Error(
      "No service role key: set SUPABASE_SERVICE_ROLE_KEY, or SUPABASE_STACK to the running local stack",
    );
  return key;
}
