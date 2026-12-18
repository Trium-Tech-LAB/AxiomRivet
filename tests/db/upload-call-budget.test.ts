import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import { apiOn, createToken, signer } from "./api-setup";
import { type Db, newUser, ownerSql } from "./helpers";

// R129: the calls of uploads have a per-minute budget of their own, per token, fifteen times the
// deployment's calls per minute (R123), and no daily limit of calls. The limits are one row for
// the whole database: this file runs by itself (vitest.config.ts, SETTING).

let admin: Awaited<ReturnType<typeof newUser>>;
let person: Awaited<ReturnType<typeof newUser>>;
let off: () => Promise<void>;
let before: { calls_per_minute: number; analyses_per_day: number };

const setLimits = async (perMinute: number, perDay: number) => {
  const { error } = await admin.db.rpc("set_api_limits", {
    p_calls_per_minute: perMinute,
    p_analyses_per_day: perDay,
    p_operator_name: "Upload budget test",
  });
  if (error) throw error;
};

/** A client with an API session's token and no guard: what the database alone allows. */
async function session(): Promise<Db> {
  const token = await createToken(person.db, { scopes: ["read"] });
  const signed = await signer(token);
  if (!signed) throw new Error("no session");
  return createClient<Database>(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => signed.jwt,
  });
}

const begin = async (db: Db, scope: "read" | "upload" | "tender_upload") => {
  const { data, error } = await db.rpc("api_call_begin", {
    p_operation: "budgetTest",
    p_scope: scope,
    p_project_id: null as unknown as string,
  });
  if (error) throw error;
  const row = data[0];
  if (!row) throw new Error("no row");
  return row;
};

beforeAll(async () => {
  [admin, person] = await Promise.all([newUser(), newUser()]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Budget Admin', 'Upload budget test')`);
  off = await apiOn();
  const { data, error } = await admin.db.rpc("api_limits");
  if (error) throw error;
  before = data as unknown as typeof before;
});

afterAll(async () => {
  if (before) await setLimits(before.calls_per_minute, before.analyses_per_day);
  await off?.();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'revoke', 'Budget Admin', 'Upload budget test')`);
});

describe("the calls of uploads per minute", () => {
  it("refuse a token's upload call past fifteen times the calls per minute, apart from its other calls", async () => {
    await setLimits(2, before.analyses_per_day);
    const db = await session();
    // Both upload scopes share the one budget: 30 calls this minute.
    for (let i = 0; i < 30; i++)
      expect((await begin(db, i % 2 === 0 ? "upload" : "tender_upload")).refused).toBeNull();
    const over = await begin(db, "upload");
    expect(over.refused).toBe("rate");
    expect(over.retry_after).toBeGreaterThanOrEqual(1);
    expect(over.retry_after).toBeLessThanOrEqual(60);
    expect((await begin(db, "tender_upload")).refused).toBe("rate");
    // The other calls keep their own window: two this minute, whatever the uploads did.
    expect((await begin(db, "read")).refused).toBeNull();
    expect((await begin(db, "read")).refused).toBeNull();
    expect((await begin(db, "read")).refused).toBe("rate");
  });

  it("do not count the other calls in the budget of uploads", async () => {
    await setLimits(1, before.analyses_per_day);
    const db = await session();
    expect((await begin(db, "read")).refused).toBeNull();
    expect((await begin(db, "read")).refused).toBe("rate");
    for (let i = 0; i < 15; i++) expect((await begin(db, "upload")).refused).toBeNull();
    expect((await begin(db, "upload")).refused).toBe("rate");
  });
});
