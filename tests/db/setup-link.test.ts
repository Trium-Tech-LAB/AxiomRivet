import { execFile, execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openSetupWith } from "@/lib/account.server";
import { anonClient, DB_URL, ownerSql, serviceClient } from "./helpers";

// The first account of a new server (docs/DEPLOY.md). The shared stack has accounts, so the link
// itself is checked on a scratch database of the same server with every migration applied, Auth
// and Storage stubbed as in second-factor-migration.test.ts.

const dir = fileURLToPath(new URL("../../supabase/migrations/", import.meta.url));
const name = `axr_setup_${randomUUID().slice(0, 8)}`;
const url = DB_URL.replace(/\/[^/?]*(\?.*)?$/, `/${name}`);

const psql = (...args: string[]) =>
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const sql = (query: string) => psql("-Atc", query);
const refusal = (query: string) => {
  try {
    return `accepted: ${sql(query)}`;
  } catch (error) {
    return String((error as { stderr?: string }).stderr ?? "");
  }
};

const STUBS = `
create schema auth;
create table auth.users (id uuid primary key, email text);
create table auth.sessions (id uuid primary key, user_id uuid not null);
create table auth.mfa_factors (id uuid primary key, user_id uuid not null);
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text,
  name text, metadata jsonb);
alter table storage.objects enable row level security;
grant usage on schema auth, storage to anon, authenticated, service_role;
grant all on storage.objects to authenticated;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`;

const newToken = () => randomBytes(32).toString("base64url");
const FIRST = "00000000-0000-4000-8000-000000000001";
const SECOND = "00000000-0000-4000-8000-000000000002";
const NO_LINK = /already has an account: no setup link/;
/** What `axr setup-link` runs, as the database owner. */
const issue = (token: string) =>
  `insert into public.setup_link (token_hash)
   values ('${createHash("sha256").update(token).digest("hex")}')`;
/** A statement as the application's server runs it. */
const asService = (query: string) => `set role service_role; ${query}`;
const claim = (token: string, user: string) =>
  sql(asService(`select public.claim_setup_link('${token}', '${user}')`));
const open = (token: string) => sql(asService(`select public.setup_link_open('${token}')`));
const admins = () =>
  sql("select string_agg(user_id::text, ',') from public.deployment_admin_grant");

describe("the setup link of a new server", () => {
  const replaced = newToken();
  const token = newToken();

  beforeAll(() => {
    ownerSql(`create database ${name}`);
    psql("-c", STUBS);
    for (const file of readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort())
      psql("--single-transaction", "-f", `${dir}${file}`);
  }, 120_000);

  afterAll(() => {
    ownerSql(`drop database if exists ${name} with (force)`);
  });

  it("opens nothing before a link is issued, and only its latest token afterwards", () => {
    expect(open(token)).toBe("f");
    sql(issue(replaced));
    sql(issue(token));
    expect(open(replaced)).toBe("f");
    expect(open(newToken())).toBe("f");
    expect(open(token)).toBe("t");
  });

  it("is written and read by the database owner alone", () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const query of [
        issue(newToken()),
        "select token_hash from public.setup_link",
        "insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name) " +
          `values ('${FIRST}', 'grant', 'X', 'X')`,
      ])
        expect(refusal(`set role ${role}; ${query}`)).toMatch(/permission denied/);
    }
    for (const role of ["anon", "authenticated"])
      for (const call of [
        `setup_link_open('${token}')`,
        `claim_setup_link('${token}', '${FIRST}')`,
      ])
        expect(refusal(`set role ${role}; select public.${call}`)).toMatch(/permission denied/);
  });

  it("cannot be issued again once an account exists, not even by the owner", () => {
    sql(`insert into auth.users values ('${FIRST}', 'first@example.test'),
      ('${SECOND}', 'second@example.test')`);
    expect(refusal(issue(newToken()))).toMatch(NO_LINK);
    // Nor by writing over the link already made, or removing it.
    for (const query of [
      "update public.setup_link set created_at = now()",
      "delete from public.setup_link",
      "truncate public.setup_link",
    ])
      expect(refusal(query)).toMatch(/ERROR/);
    expect(open(token)).toBe("t");
    expect(sql("select count(*) from public.audit_event where table_name = 'setup_link'")).toBe(
      "2",
    );
  });

  it("expires after seven days", () => {
    const aged = (days: number) =>
      sql(`begin; set local session_replication_role = replica;
        update public.setup_link set created_at = now() - interval '${days} days';
        select public.setup_link_open('${token}'); rollback;`);
    expect(aged(6)).toBe("t");
    expect(aged(8)).toBe("f");
  });

  it("makes one account the administrator, once, even for two claims at once", async () => {
    expect(claim(replaced, FIRST)).toBe("f");
    expect(claim(token, randomUUID())).toBe("f");
    // Each claim stays uncommitted long enough for the other to start.
    const held = async (user: string) => {
      const query = `begin; ${asService(`select public.claim_setup_link('${token}', '${user}')`)};
        select pg_sleep(1); commit;`;
      const { stdout } = await promisify(execFile)("psql", [url, "-qAtc", query]);
      return stdout.trim();
    };
    expect((await Promise.all([held(FIRST), held(SECOND)])).sort()).toEqual(["f", "t"]);
    expect([FIRST, SECOND]).toContain(admins());
    expect(claim(token, SECOND)).toBe("f");
    expect(claim(token, FIRST)).toBe("f");
    expect(open(token)).toBe("f");
    expect(
      sql(`select count(*) from public.audit_event where table_name = 'deployment_admin_grant'`),
    ).toBe("1");
  });

  it("stays closed whatever happens to that administrator", () => {
    sql(`insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
      values ('${FIRST}', 'revoke', 'First', 'Operator')`);
    expect(open(token)).toBe("f");
    expect(claim(token, SECOND)).toBe("f");
    expect(refusal(issue(newToken()))).toMatch(NO_LINK);
    // Nor with the accounts gone: the recorded grants alone are enough.
    expect(
      refusal(`begin; set local session_replication_role = replica; delete from auth.users;
        set local session_replication_role = origin; ${issue(newToken())}; rollback;`),
    ).toMatch(NO_LINK);
  });
});

describe("the setup page", () => {
  it("creates no account without a valid link", async () => {
    const email = `setup-${randomUUID()}@example.test`;
    expect(
      await openSetupWith(anonClient(), serviceClient(), {
        token: newToken(),
        email,
        password: `pw-${randomUUID()}`,
      }),
    ).toEqual({ error: "setupInvalid" });
    expect(ownerSql(`select count(*) from auth.users where email = '${email}'`)).toBe("0");
  });

  it("makes its account the administrator, and finishes an attempt cut short", async () => {
    const token = newToken();
    const email = `setup-${randomUUID()}@example.test`;
    const service = serviceClient();
    // The shared database can hold no link: the two functions alone answer as a new server's.
    const claims: unknown[] = [];
    service.rpc = ((fn: string, args: { p_token: string }) => {
      if (fn === "setup_link_open") return Promise.resolve({ data: args.p_token === token });
      claims.push(args);
      return Promise.resolve({ data: claims.length > 1 });
    }) as never;
    const input = { token, email, password: `pw-${randomUUID()}` };
    expect(await openSetupWith(anonClient(), service, input)).toEqual({ error: "setupInvalid" });
    expect(
      await openSetupWith(anonClient(), service, { ...input, password: "pw-not-the-one" }),
    ).toEqual({ error: "passwordWrong" });
    expect(await openSetupWith(anonClient(), service, input)).toEqual({ error: null });
    const id = ownerSql(`select id from auth.users where email = '${email}'`);
    expect(claims).toEqual([1, 2].map(() => ({ p_token: token, p_user_id: id })));
  });
});
