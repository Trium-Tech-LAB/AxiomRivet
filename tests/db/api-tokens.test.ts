import { createHash, createHmac, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Allowlist } from "@/lib/api/guard";
import { type ApiDeps, ENDPOINTS, handleApi } from "@/lib/api/router.server";
import { type Signer, sessionDb } from "@/lib/api/session.server";
import { API_TOKEN_PATTERN, type ApiSession, resolveToken, signerHandler } from "@/lib/api/signer";
import type { Database } from "@/lib/database.types";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import { type AccessProject, accessProject, piece } from "./access-setup";
import { anonClient, type Db, newUser, ownerSql } from "./helpers";

// R119: the API switch, a person's tokens and the sessions they open. The API's switch is one row
// for the whole database, so this file runs by itself (vitest.config.ts, SETTING).

type User = Awaited<ReturnType<typeof newUser>>;

const SECRET = ownerSql("select current_setting('app.settings.jwt_secret')");
const KEY = randomBytes(32).toString("hex");

/** The signer as the application reaches it, run in this process with the local stack's secret. */
const handler = signerHandler({
  secret: SECRET,
  key: KEY,
  resolve: (token) => resolveToken(supabaseUrl, supabasePublishableKey, token),
});
const signer: Signer = async (token) => {
  const response = await handler(
    new Request("http://signer/session", {
      method: "POST",
      headers: { "x-axr-signer-key": KEY, "content-type": "application/json" },
      body: JSON.stringify({ token }),
    }),
  );
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`signer ${response.status}`);
  return (await response.json()) as ApiSession;
};

const enabled = async () => {
  const { data, error } = await anonClient().rpc("api_enabled");
  if (error) throw error;
  return data === true;
};
const deps: ApiDeps = { enabled, signer };

const call = (path: string, token: string | null, method = "GET") =>
  handleApi(
    new Request(`http://app/api/v1${path}`, {
      method,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
    deps,
  );

/** A client that reads with a session's token and no guard: what row-level security alone allows. */
const raw = (jwt: string): Db =>
  createClient<Database>(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => jwt,
  });

/** A token signed with the local stack's secret, as Supabase Auth would, with chosen claims. */
function screenJwt(user: User, amrSecondsAgo: number, method = "totp"): string {
  const now = Math.floor(Date.now() / 1000);
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({
    sub: user.userId,
    role: "authenticated",
    aud: "authenticated",
    aal: "aal2",
    amr: [{ method, timestamp: now - amrSecondsAgo }],
    iat: now,
    exp: now + 300,
  })}`;
  return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;
}

async function createToken(
  who: Db,
  options: { scopes?: ("read" | "analyse")[]; projects?: string[] | null; days?: number } = {},
) {
  const { data, error } = await who.rpc("create_api_token", {
    p_name: "Test token",
    p_scopes: options.scopes ?? ["read"],
    p_project_ids: (options.projects ?? null) as string[],
    p_days: options.days ?? 30,
  });
  if (error) throw error;
  const row = data[0];
  if (!row) throw new Error("no token");
  return row;
}

async function setApi(on: boolean) {
  const { error } = await admin.db.rpc("set_api_enabled", {
    p_enabled: on,
    p_operator_name: "API test",
  });
  if (error) throw error;
}

/** Opens the API to the members, or keeps it to the deployment's administrators (the default). */
async function setMembers(allowed: boolean) {
  const { error } = await admin.db.rpc("set_api_members_allowed", {
    p_allowed: allowed,
    p_operator_name: "API test",
  });
  if (error) throw error;
}

let admin: User;
let owner: User;
let p1: string;
let p2: string;

beforeAll(async () => {
  [admin, owner] = await Promise.all([newUser(), newUser()]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'API Admin', 'API test')`);
  const made = await Promise.all(
    ["API one", "API two"].map(async (name) => {
      const { data, error } = await owner.db.from("project").insert({ name }).select("id").single();
      if (error) throw error;
      return data.id;
    }),
  );
  [p1, p2] = made as [string, string];
  await setApi(true);
  await setMembers(true);
}, 120_000);

afterAll(async () => {
  await setMembers(false);
  await setApi(false);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'revoke', 'API Admin', 'API test')`);
});

describe("tokens", () => {
  it("are shown once, kept as a hash, and listed without it", async () => {
    const made = await createToken(owner.db);
    expect(made.token).toMatch(API_TOKEN_PATTERN);
    expect(made.prefix).toBe(made.token.slice(4, 12));
    const direct = await owner.db.from("api_token" as never).select("*");
    expect(direct.error?.code).toBe("42501");
    const { data, error } = await owner.db.rpc("api_tokens", { p_all: false });
    if (error) throw error;
    const listed = data.find((r) => r.id === made.id);
    expect(listed).toMatchObject({ prefix: made.prefix, scopes: ["read"], revoked_at: null });
    expect(JSON.stringify(data)).not.toContain(made.token);
    const stored = ownerSql(
      `select encode(hash, 'hex') from public.api_token where id = '${made.id}'`,
    );
    expect(stored).toBe(createHash("sha256").update(made.token).digest("hex"));
  });

  it("are refused beyond 90 days, for a project not read, without a recent sign-in", async () => {
    await expect(createToken(owner.db, { days: 91 })).rejects.toMatchObject({ code: "22023" });
    const stranger = await newUser();
    await expect(createToken(stranger.db, { projects: [p1] })).rejects.toMatchObject({
      code: "AR247",
    });
    // A session whose last sign-in by the second factor is an hour old.
    await expect(createToken(raw(screenJwt(owner, 3600)))).rejects.toMatchObject({
      code: "AR246",
    });
    // The same session ten minutes after it: accepted.
    await expect(createToken(raw(screenJwt(owner, 600)))).resolves.toBeDefined();
    // While the second factor is required, a password alone is not a recent sign-in.
    const required = ownerSql("select public.second_factor_required()") === "t";
    if (required)
      await expect(createToken(raw(screenJwt(owner, 60, "password")))).rejects.toMatchObject({
        code: "AR246",
      });
  });

  it("cannot be managed from an API session", async () => {
    const made = await createToken(owner.db);
    const session = await signer(made.token);
    if (!session) throw new Error("no session");
    const api = raw(session.jwt);
    for (const [fn, args] of [
      ["create_api_token", { p_name: "x", p_scopes: ["read"], p_project_ids: null, p_days: 1 }],
      ["revoke_api_token", { p_token_id: made.id }],
      ["api_tokens", { p_all: false }],
      ["set_api_enabled", { p_enabled: false, p_operator_name: "x" }],
    ] as const) {
      const { error } = await api.rpc(fn as never, args as never);
      expect({ fn, code: error?.code }).toEqual({ fn, code: "42501" });
    }
  });
});

describe("the API", () => {
  it("answers for a live token, and one generic 401 for any other", async () => {
    const made = await createToken(owner.db);
    const me = await call("/me", made.token);
    expect(me.status).toBe(200);
    const body = await me.text();
    // The session's JWT never leaves the server (no response carries one).
    expect(body).not.toContain("eyJ");
    expect(JSON.parse(body)).toMatchObject({ token: { id: made.id, scopes: ["read"] } });
    for (const token of [null, "axr_nothing", `axr_${"A".repeat(43)}`, made.token.slice(0, -1)]) {
      const r = await call("/me", token);
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("refuses a revoked token, also within the minute of a session already signed", async () => {
    const made = await createToken(owner.db);
    const session = await signer(made.token);
    if (!session) throw new Error("no session");
    expect((await raw(session.jwt).from("project").select("id")).data?.length).toBeGreaterThan(0);
    const { error } = await owner.db.rpc("revoke_api_token", { p_token_id: made.id });
    if (error) throw error;
    expect((await call("/me", made.token)).status).toBe(401);
    expect((await raw(session.jwt).from("project").select("id")).error?.code).toBe("42501");
    const again = await owner.db.rpc("revoke_api_token", { p_token_id: made.id });
    expect(again.error?.code).toBe("AR249");
  });

  it("refuses an expired token", async () => {
    const token = `axr_${randomBytes(32).toString("base64url")}`;
    ownerSql(`insert into public.api_token (user_id, name, prefix, hash, scopes, created_aal,
      expires_at, created_at) values ('${owner.userId}', 'Expired', '${token.slice(4, 12)}',
      extensions.digest('${token}', 'sha256'), '{read}', 'aal2', now() - interval '1 day',
      now() - interval '2 days')`);
    expect((await call("/me", token)).status).toBe(401);
  });

  it("refuses a token once its person's account was acted on (disabled, factor reset)", async () => {
    const person = await newUser();
    const made = await createToken(person.db);
    expect((await call("/me", made.token)).status).toBe(200);
    ownerSql(`insert into public.account_action (user_id, action, actor_id)
      values ('${person.userId}', 'reset_factor', '${admin.userId}')`);
    expect((await call("/me", made.token)).status).toBe(401);
  });

  it("holds twenty live tokens per person, and a token ended by an account action frees its place", async () => {
    const person = await newUser();
    ownerSql(`insert into public.api_token (user_id, name, prefix, hash, scopes, created_aal,
      expires_at) select '${person.userId}', 'T' || i, substr(md5(random()::text), 1, 8),
      extensions.digest(gen_random_uuid()::text, 'sha256'), '{read}', 'aal2',
      now() + interval '30 days' from generate_series(1, 20) i`);
    await expect(createToken(person.db)).rejects.toMatchObject({ code: "AR248" });
    ownerSql(`insert into public.account_action (user_id, action, actor_id)
      values ('${person.userId}', 'reset_factor', '${admin.userId}')`);
    const made = await createToken(person.db);
    expect((await call("/me", made.token)).status).toBe(200);
    // The list says which tokens still open a session.
    const { data, error } = await person.db.rpc("api_tokens", { p_all: false });
    if (error) throw error;
    expect(data.filter((t) => t.live).map((t) => t.id)).toEqual([made.id]);
    expect(data.filter((t) => !t.live)).toHaveLength(20);
  });

  it("keeps a token to its projects and its scopes", async () => {
    const made = await createToken(owner.db, { projects: [p1] });
    const list = await call("/projects", made.token);
    expect(((await list.json()) as { items: { id: string }[] }).items.map((p) => p.id)).toEqual([
      p1,
    ]);
    expect((await call(`/projects/${p1}`, made.token)).status).toBe(200);
    expect((await call(`/projects/${p2}`, made.token)).status).toBe(403);
    const all = await createToken(owner.db);
    const both = (await (await call("/projects", all.token)).json()) as { items: { id: string }[] };
    expect(both.items.map((p) => p.id).sort()).toEqual([p1, p2].sort());
    // A project the person does not read answers as absent, not as forbidden.
    const other = await newUser();
    const theirs = await createToken(other.db);
    expect((await call(`/projects/${p1}`, theirs.token)).status).toBe(404);
    // An endpoint of the `analyse` scope, for a token of `read` only.
    const analyse = handleApi(
      new Request("http://app/api/v1/try", {
        method: "POST",
        headers: { authorization: `Bearer ${made.token}` },
      }),
      deps,
      [
        {
          method: "POST",
          path: "/try",
          scope: "analyse",
          allow: { tables: new Set(), rpcs: new Set() },
          operationId: "tryIt",
          summary: "t",
          description: "t",
          response: z.unknown(),
          handle: async () => ({}),
        },
      ],
    );
    expect((await analyse).status).toBe(403);
  });

  it("answers 404 on every path while the switch is off, and ends every token for good", async () => {
    const made = await createToken(owner.db);
    const session = await signer(made.token);
    if (!session) throw new Error("no session");
    await setApi(false);
    try {
      for (const [path, method] of [
        ["/me", "GET"],
        ["/projects", "GET"],
        ["/openapi.json", "GET"],
        ["/me", "OPTIONS"],
        ["/nothing", "POST"],
      ] as const) {
        const r = await call(path, made.token, method);
        expect({ path, method, status: r.status }).toEqual({ path, method, status: 404 });
      }
      expect((await raw(session.jwt).from("project").select("id")).error?.code).toBe("42501");
      await expect(createToken(owner.db)).rejects.toMatchObject({ code: "AR245" });
    } finally {
      await setApi(true);
    }
    // Turning the API on again revives no token created before it was turned off.
    expect((await call("/me", made.token)).status).toBe(401);
    expect((await call("/me", (await createToken(owner.db)).token)).status).toBe(200);
  });
});

describe("the API reserved to the deployment's administrators", () => {
  it("is the default: only an administrator creates a token, and only theirs answers", async () => {
    const member = await createToken(owner.db);
    expect((await call("/me", member.token)).status).toBe(200);
    const former = await newUser();
    const grant = (action: string) =>
      ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
        granted_by_name) values ('${former.userId}', '${action}', 'Former', 'API test')`);
    let theirs: { token: string } | undefined;
    await setMembers(false);
    try {
      expect(await owner.db.rpc("api_members_allowed")).toMatchObject({ data: false });
      await expect(createToken(owner.db)).rejects.toMatchObject({ code: "AR258" });
      // A member's token made while the members were allowed stops answering.
      expect((await call("/me", member.token)).status).toBe(401);
      const own = await createToken(admin.db);
      expect((await call("/me", own.token)).status).toBe(200);
      // An administrator who no longer is: their token stops, a session already signed with it
      // too, within its minute.
      grant("grant");
      theirs = await createToken(former.db);
      expect((await call("/me", theirs.token)).status).toBe(200);
      const session = await signer(theirs.token);
      if (!session) throw new Error("no session");
      grant("revoke");
      expect((await call("/me", theirs.token)).status).toBe(401);
      expect((await raw(session.jwt).from("project").select("id")).error?.code).toBe("42501");
    } finally {
      await setMembers(true);
    }
    // Opening the API to the members again revives no member's token from before it closed, nor
    // the token of the administrator withdrawn; granting them again does not either.
    expect((await call("/me", member.token)).status).toBe(401);
    expect((await call("/me", (theirs as { token: string }).token)).status).toBe(401);
    grant("grant");
    expect((await call("/me", (theirs as { token: string }).token)).status).toBe(401);
    grant("revoke");
    expect((await call("/me", (await createToken(owner.db)).token)).status).toBe(200);
  });

  it("ends a member's token made before the members were allowed, even once they are", async () => {
    // A member's token made while the API was reserved (a creation racing the closing, or one
    // from before this setting existed): no closing came after it, the members are allowed now,
    // and still it never answers.
    const token = `axr_${randomBytes(32).toString("base64url")}`;
    ownerSql(`insert into public.api_token (user_id, name, prefix, hash, scopes, created_aal,
      expires_at, created_at)
      select '${owner.userId}', 'Made while closed', '${token.slice(4, 12)}',
        extensions.digest('${token}', 'sha256'), '{read}', 'aal2', now() + interval '1 day',
        closed + (opened - closed) / 2
      from (select
        (select max(created_at) from public.api_member_setting where not members_allowed) closed,
        (select max(created_at) from public.api_member_setting where members_allowed) opened) x`);
    expect(await owner.db.rpc("api_members_allowed")).toMatchObject({ data: true });
    expect((await call("/me", token)).status).toBe(401);
  });

  it("is opened to the members by a deployment administrator only, never from an API session", async () => {
    const asMember = await owner.db.rpc("set_api_members_allowed", {
      p_allowed: true,
      p_operator_name: "x",
    });
    expect(asMember.error?.code).toBe("42501");
    const session = await signer((await createToken(admin.db)).token);
    if (!session) throw new Error("no session");
    const fromApi = await raw(session.jwt).rpc("set_api_members_allowed", {
      p_allowed: true,
      p_operator_name: "x",
    });
    expect(fromApi.error?.code).toBe("42501");
    expect(
      ownerSql(`select count(*) from public.audit_event where table_name = 'api_member_setting'`),
    ).not.toBe("0");
  });
});

describe("an API session reads as its person's screens, never the tender file", () => {
  let t: AccessProject;
  beforeAll(async () => {
    t = await accessProject();
    ownerSql(`insert into public.tender_piece (project_id, kind, file_name, sha256, storage_path,
      created_by) values ('${t.projectId}', 'pricing_study', 'tender.pdf', repeat('a', 64),
      '${t.projectId}/${"a".repeat(64)}', '${t.owner.userId}')`);
  }, 300_000);

  const relations = () =>
    ownerSql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and (c.relkind = 'v' or (c.relkind = 'r' and c.relrowsecurity))
      order by 1`).split("\n");

  async function rows(db: Db, relation: string): Promise<string[]> {
    // biome-ignore lint/suspicious/noExplicitAny: every relation of the catalog, by name.
    const { data, error } = await (db as any).from(relation).select("*");
    if (error?.code === "42501") return [];
    if (error) throw new Error(`${relation}: ${error.message}`);
    return (data as Record<string, unknown>[]).map((r) => JSON.stringify(r)).sort();
  }

  it("a design office's token reads exactly what the design office reads on its screens", async () => {
    const made = await createToken(t.do1.db);
    const session = await signer(made.token);
    if (!session) throw new Error("no session");
    const api = raw(session.jwt);
    for (const relation of relations()) {
      if (relation.startsWith("api_")) continue;
      const [screen, through] = await Promise.all([rows(t.do1.db, relation), rows(api, relation)]);
      expect({ relation, rows: through }).toEqual({ relation, rows: screen });
    }
  }, 120_000);

  it("the owner's token reads what the owner reads, but nothing of the tender file", async () => {
    const made = await createToken(t.owner.db);
    const session = await signer(made.token);
    if (!session) throw new Error("no session");
    const api = raw(session.jwt);
    expect((await rows(t.owner.db, "tender_piece")).length).toBe(1);
    for (const relation of relations()) {
      if (relation.startsWith("api_")) continue;
      const [screen, through] = await Promise.all([
        rows(t.owner.db, relation),
        rows(api, relation),
      ]);
      // Nothing of the tender file, not even the audit trail's line for a tender row.
      const tenderLine = (r: string) =>
        relation === "audit_event" && String(JSON.parse(r).table_name).startsWith("tender_");
      const expected = relation.startsWith("tender_") ? [] : screen.filter((r) => !tenderLine(r));
      expect({ relation, rows: through }).toEqual({ relation, rows: expected });
    }
    const search = await api.rpc(
      "tender_assistant_search" as never,
      {
        p_project_id: t.projectId,
        p_query: "tender",
      } as never,
    );
    expect(search.data ?? []).toEqual([]);
  }, 120_000);

  it("a token limited to some projects reads nothing of the others, whatever the relation", async () => {
    const person = t.owner;
    const tenderLine = (relation: string, r: string) =>
      relation === "audit_event" && String(JSON.parse(r).table_name).startsWith("tender_");
    // Rows of no project (deployment-wide lines of a table of projects) stay out of a limited token.
    const ofNoProject = (r: string) => {
      const row = JSON.parse(r) as Record<string, unknown>;
      return "project_id" in row && row.project_id === null;
    };
    const names = relations().filter((r) => !r.startsWith("api_"));
    const before = new Map<string, string[]>();
    for (const relation of names) before.set(relation, await rows(person.db, relation));
    // The person's second project, with a piece of its own.
    const { data: other, error } = await person.db
      .from("project")
      .insert({ name: "Second project" })
      .select("id")
      .single();
    if (error) throw error;
    const { data: wp, error: wpError } = await person.db.rpc("create_work_package", {
      p_project_id: other.id,
      p_code: "Z",
      p_name: "Lot Z",
      p_trade: "hvac",
    });
    if (wpError) throw wpError;
    await piece(person.db, other.id, "cctp", [wp as string], "Second project only.");

    const limited = await createToken(person.db, { projects: [t.projectId] });
    const session = await signer(limited.token);
    if (!session) throw new Error("no session");
    const api = raw(session.jwt);
    for (const relation of names) {
      const expected = relation.startsWith("tender_")
        ? []
        : (before.get(relation) ?? []).filter((r) => !tenderLine(relation, r) && !ofNoProject(r));
      expect({ relation, rows: await rows(api, relation) }).toEqual({ relation, rows: expected });
    }
    // And the other way round: nothing of the first project.
    const second = await signer((await createToken(person.db, { projects: [other.id] })).token);
    if (!second) throw new Error("no session");
    for (const relation of names)
      for (const r of await rows(raw(second.jwt), relation))
        expect({ relation, row: r.includes(t.projectId) }).toEqual({ relation, row: false });
    // The roots answer as the screens do for a project in the list, nothing for another.
    const level = await raw(second.jwt).rpc("access_level", { p_project_id: t.projectId });
    expect(level.data).toBeNull();
    // And the functions the screens call give nothing of a project outside the list, though the
    // person owns it: refused, or empty.
    const outside = raw(session.jwt);
    const empty = (r: { data: unknown; error: { code?: string } | null }) =>
      r.error?.code === "42501" ||
      r.data === null ||
      r.data === false ||
      (Array.isArray(r.data) && r.data.length === 0);
    for (const [fn, args] of [
      ["dashboard_items", { p_project_id: other.id }],
      ["dashboard_counts", { p_project_id: other.id }],
      ["project_invitations", { p_project_id: other.id }],
      ["my_roles", { p_project_id: other.id }],
      ["has_role", { p_project_id: other.id, p_roles: ["administrator"] }],
    ] as const) {
      // biome-ignore lint/suspicious/noExplicitAny: functions of the catalog, by name.
      const r = await (outside as any).rpc(fn, args);
      expect({ fn, empty: empty(r) }).toEqual({ fn, empty: true });
    }
    // biome-ignore lint/suspicious/noExplicitAny: a function of the catalog, by name.
    const owned = await (outside as any).rpc("transferable_projects");
    expect(JSON.stringify(owned.data ?? [])).not.toContain(other.id);
    // The same calls for the project in the list answer as the screens do.
    // biome-ignore lint/suspicious/noExplicitAny: a function of the catalog, by name.
    const inside = await (outside as any).rpc("my_roles", { p_project_id: t.projectId });
    // biome-ignore lint/suspicious/noExplicitAny: a function of the catalog, by name.
    const screen = await (person.db as any).rpc("my_roles", { p_project_id: t.projectId });
    expect(inside.data).toEqual(screen.data);
  }, 300_000);

  it("every table of a project keeps an API session to its token's projects", () => {
    const missing = ownerSql(`select c.relname from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
        and (c.relname = 'project' or exists (select 1 from pg_attribute a
          where a.attrelid = c.oid and a.attname = 'project_id' and not a.attisdropped))
        and not exists (select 1 from pg_policies p where p.schemaname = 'public'
          and p.tablename = c.relname and p.policyname = 'api_projects'
          and p.permissive = 'RESTRICTIVE' and p.cmd = 'ALL')
      order by 1`);
    expect(missing).toBe("");
  });

  it("every function that grants a project by the person's own rows checks the token's list", () => {
    // A security-definer function bypasses the tables' policies. Those that grant a project from
    // the person's own rows (the project's owner, their membership) must ask api_reaches
    // themselves; the others authorise through the roots and helpers patched for it
    // (access_level, has_role, my_*, in_scope, can_read_*), which answer nothing outside the list.
    const direct = ownerSql(`select distinct p.proname from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prosecdef
        and has_function_privilege('authenticated', p.oid, 'execute')
        and p.prosrc ~ '(owner_id|user_id)\\s*=\\s*(\\(select auth\\.uid\\(\\)\\)|auth\\.uid\\(\\)|v_uid)'
        and p.prosrc !~ 'public\\.api_reaches\\('
      order by 1`).split("\n");
    expect(direct).toEqual([
      // Refused to every API session outright (is_api_session), or its own liveness.
      "accept_invitation",
      "api_session_live",
      // The person's own rows outside any project: a code, a validator's role, a kind of account.
      "claim_totp_code",
      "decide_validation",
      // Writes that authorise through has_role first; the comparison only spares the person.
      "grant_role",
      "is_deployment_admin",
      "is_external_account",
      "names_tender_readers",
      "record_account_action",
      "revoke_party_member",
      "revoke_role",
      // Whether a person's own session still exists in Auth (no project involved).
      "session_live",
      "tender_projects",
      // R137: writes_tender now answers false to every API session outright; its rule is
      // account_writes_tender_any_session, which no client may call.
    ]);
  });

  it("its client reaches only what the endpoint lists, never Storage or Auth", async () => {
    const made = await createToken(t.owner.db);
    const session = await signer(made.token);
    if (!session) throw new Error("no session");
    const allow: Allowlist = { tables: new Set(["project"]), rpcs: new Set() };
    const db = sessionDb(session, made.token, signer, allow);
    expect((await db.from("project").select("id")).data?.length).toBeGreaterThan(0);
    // The client turns a thrown fetch into an error, never a request sent.
    const refused = (r: { error: { message: string } | null }) => r.error?.message ?? "";
    expect(refused(await db.from("comment").select("id"))).toMatch(/refused/);
    expect(refused(await db.from("project").select("id, owner:owner_id(id)"))).toMatch(/refused/);
    expect(refused(await db.rpc("access_level", { p_project_id: t.projectId }))).toMatch(/refused/);
    expect(refused(await db.from("project").insert({ name: "x" }))).toMatch(/refused/);
    const listed = await db.storage.from("documents").list(t.projectId);
    expect(listed.error?.message ?? "").toMatch(/refused/);
  });

  it("every function an endpoint lists is stable, but the writes of R121 and R127", () => {
    // The writes the database lets an API session make (migrations 20270211100800 and
    // 20270211102200): the guard's lists name the same ones, and nothing more.
    const uploads = [
      "open_upload_batch",
      "record_upload_part",
      "close_upload_file",
      "stage_upload_slice",
    ];
    const writes = ["record_assessment", ...uploads];
    const listed = [...new Set(ENDPOINTS.flatMap((e) => [...e.allow.rpcs]))].filter(
      (fn) => !writes.includes(fn),
    );
    expect([...new Set(ENDPOINTS.flatMap((e) => [...(e.allow.inserts ?? [])]))]).toEqual([
      "assistant_exchange",
    ]);
    expect(
      ENDPOINTS.filter((e) => e.allow.rpcs.has("record_assessment")).map((e) => e.path),
    ).toEqual(["/projects/{projectId}/remarks/{remarkId}/assessment"]);
    // The writes of a batch, only on the upload endpoints, which exist only while uploads are on;
    // R137: the tender ones under their own scope, only while tender uploads are on too.
    for (const e of ENDPOINTS.filter((e) => [...e.allow.rpcs].some((fn) => uploads.includes(fn)))) {
      const tender = e.path.includes("/tender-uploads");
      expect({
        path: e.path,
        scope: e.scope,
        uploads: e.uploads,
        tenderUploads: e.tenderUploads,
      }).toEqual({
        path: e.path,
        scope: tender ? "tender_upload" : "upload",
        uploads: true,
        tenderUploads: tender ? true : undefined,
      });
    }
    for (const fn of listed)
      expect({
        fn,
        volatile: ownerSql(`select provolatile from pg_proc where proname = '${fn}'
          and pronamespace = 'public'::regnamespace`),
      }).toEqual({ fn, volatile: expect.stringMatching(/^[si]$/) });
  });
});
