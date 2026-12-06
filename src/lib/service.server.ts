import { execFileSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { supabaseUrl } from "./supabase-config";

let serviceKey: string | undefined;

/**
 * The server's own client, which bypasses row-level security: used only to write what a user
 * must not be able to forge (a check result). Its key is never stored in the repository:
 * SUPABASE_SERVICE_ROLE_KEY, or else the SERVICE_ROLE_KEY that `supabase status --env` prints for
 * the running local stack.
 */
export function serviceClient(): SupabaseClient<Database> {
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
  let status = cli([
    "status",
    "--env",
    "--output-format",
    "json",
    ...(stack ? ["--stack", stack] : []),
  ]);
  if (!status?.SERVICE_ROLE_KEY) {
    const listed = cli(["stack", "list", "--output-format", "json"]) as {
      stacks?: { id: string; project_root: string; owner: string }[];
    } | null;
    // This checkout's running stack, else the only running one (a git worktree has no stack).
    const reachable = listed?.stacks?.filter((s) => s.owner === "reachable") ?? [];
    const running =
      reachable.find((s) => s.project_root === process.cwd()) ??
      (reachable.length === 1 ? reachable[0] : undefined);
    if (running)
      status = cli(["status", "--env", "--output-format", "json", "--stack", running.id]);
  }
  const key = status?.SERVICE_ROLE_KEY;
  if (typeof key !== "string" || !key)
    throw new Error(
      "No service role key: set SUPABASE_SERVICE_ROLE_KEY, or SUPABASE_STACK to the running local stack",
    );
  return key;
}
