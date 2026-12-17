import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import { anonClient, type Db, newUser } from "./helpers";

// R32: a person's theme, accent and guide are theirs alone. Row-level security limits each
// person to their own row; another person neither reads nor writes it.

let a: Awaited<ReturnType<typeof newUser>>;
let b: Awaited<ReturnType<typeof newUser>>;

const read = (db: Db) =>
  db.from("person_preference").select("user_id, theme, accent, guide_hidden");

beforeAll(async () => {
  [a, b] = await Promise.all([newUser(), newUser()]);
  const saved = await a.db
    .from("person_preference")
    .upsert({ theme: "dark", accent: "heather", guide_hidden: true }, { onConflict: "user_id" });
  expect(saved.error).toBeNull();
});

describe("person preferences", () => {
  it("are read by their person only", async () => {
    const own = await read(a.db);
    expect(own.data).toEqual([
      { user_id: a.userId, theme: "dark", accent: "heather", guide_hidden: true },
    ]);
    const other = await read(b.db);
    expect(other.error).toBeNull();
    expect(other.data).toEqual([]);
  });

  it("are never written by another person", async () => {
    // An update of another person's row matches no row.
    const updated = await b.db
      .from("person_preference")
      .update({ accent: "sage" })
      .eq("user_id", a.userId)
      .select();
    expect(updated.data ?? []).toEqual([]);
    // An insert under another person's id is refused, and so is moving a row to them.
    const forged = await b.db
      .from("person_preference")
      .insert({ user_id: a.userId, theme: "light", accent: "sage" });
    expect(forged.error?.code).toBe("42501");
    const own = await b.db.from("person_preference").insert({ theme: "light", accent: "sky" });
    expect(own.error).toBeNull();
    const moved = await b.db
      .from("person_preference")
      .update({ user_id: a.userId })
      .eq("user_id", b.userId);
    expect(moved.error?.code).toBe("42501");
    const kept = await read(a.db);
    expect(kept.data?.[0]).toMatchObject({ theme: "dark", accent: "heather" });
  });

  it("refuses unknown themes and accents", async () => {
    const wrong = await b.db
      .from("person_preference")
      .upsert({ theme: "sepia", accent: "blue" }, { onConflict: "user_id" });
    expect(wrong.error?.code).toBe("23514");
    const orange = await b.db
      .from("person_preference")
      .upsert({ theme: "light", accent: "amber" }, { onConflict: "user_id" });
    expect(orange.error?.code).toBe("23514");
  });

  it("hold the interface a person chose, simple or full, and nothing else", async () => {
    // A new account has no choice yet: the deployment's default applies (docs/UI-SIMPLE.md).
    const fresh = await a.db.from("person_preference").select("ui_mode, ui_offer_hidden").single();
    expect(fresh.data).toEqual({ ui_mode: null, ui_offer_hidden: false });
    const chosen = await a.db
      .from("person_preference")
      .update({ ui_mode: "full", ui_offer_hidden: true })
      .eq("user_id", a.userId)
      .select("ui_mode, ui_offer_hidden");
    expect(chosen.data).toEqual([{ ui_mode: "full", ui_offer_hidden: true }]);
    const wrong = await a.db
      .from("person_preference")
      .update({ ui_mode: "expert" })
      .eq("user_id", a.userId);
    expect(wrong.error?.code).toBe("23514");
  });

  it("hold the guided tours a person saw, and only their own", async () => {
    // docs/UI-SIMPLE.md, "Guided tours": nothing seen, no choice about offers (the deployment's
    // default applies), no skip, for a new account.
    const fresh = await a.db
      .from("person_preference")
      .select("tours_seen, tours_off, tours_skipped")
      .single();
    expect(fresh.data).toEqual({ tours_seen: [], tours_off: null, tours_skipped: 0 });
    const saved = await a.db
      .from("person_preference")
      .update({ tours_seen: ["welcome:contributor"], tours_off: true, tours_skipped: 2 })
      .eq("user_id", a.userId)
      .select("tours_seen, tours_off, tours_skipped");
    expect(saved.data).toEqual([
      { tours_seen: ["welcome:contributor"], tours_off: true, tours_skipped: 2 },
    ]);
    const wrong = await a.db
      .from("person_preference")
      .update({ tours_skipped: -1 })
      .eq("user_id", a.userId);
    expect(wrong.error?.code).toBe("23514");
    const tooMany = await a.db
      .from("person_preference")
      .update({ tours_seen: Array.from({ length: 201 }, (_, i) => `screen:s${i}`) })
      .eq("user_id", a.userId);
    expect(tooMany.error?.code).toBe("23514");
    // Tour ids are short: the column stores nothing else.
    const tooLong = await a.db
      .from("person_preference")
      .update({ tours_seen: Array.from({ length: 3 }, () => "x".repeat(4000)) })
      .eq("user_id", a.userId);
    expect(tooLong.error?.code).toBe("23514");
    const other = await b.db
      .from("person_preference")
      .update({ tours_off: false })
      .eq("user_id", a.userId)
      .select();
    expect(other.data ?? []).toEqual([]);
  });

  it("are refused without the second factor, and to anonymous requests", async () => {
    const db = createClient<Database>(supabaseUrl, supabasePublishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const signedIn = await db.auth.signInWithPassword({ email: a.email, password: a.password });
    expect(signedIn.error).toBeNull();
    const aal1 = await read(db);
    expect(aal1.error?.code).toBe("42501");
    const anon = await read(anonClient());
    expect(anon.error?.code).toBe("42501");
  });
});
