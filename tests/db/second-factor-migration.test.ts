import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_URL, ownerSql } from "./helpers";

// R2: what the database refuses below `aal2`, checked in SQL on a scratch database of the same
// server with every migration applied, as PostgREST runs a request (role `authenticated`, the
// token's claims in `request.jwt.claims`). Auth and Storage are stubbed with the few objects the
// migrations reference. tests/db/second-factor.test.ts covers the same through the API.

const dir = fileURLToPath(new URL("../../supabase/migrations/", import.meta.url));
const name = `axr_r2_${randomUUID().slice(0, 8)}`;
const url = DB_URL.replace(/\/[^/?]*(\?.*)?$/, `/${name}`);

const psql = (...args: string[]) =>
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const sql = (query: string) => psql("-Atc", query);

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

const ADMIN = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const PROJECT = "00000000-0000-4000-8000-000000000003";
const FACTOR = "00000000-0000-4000-8000-000000000004";
const OTHER_FACTOR = "00000000-0000-4000-8000-000000000005";
const SECOND_FACTOR = { code: "42501 a second factor is required" };

/** Runs `query` as `authenticated` with the given claims: its output, or SQLSTATE and message. */
function as(user: string, aal: "aal1" | "aal2", query: string): { out?: string; code?: string } {
  const claims = JSON.stringify({ sub: user, role: "authenticated", aal });
  try {
    return {
      out: psql(
        "-At",
        "-c",
        `begin; set local role authenticated;
         select set_config('request.jwt.claims', '${claims}', true) is null;
         ${query}; commit;`,
      )
        .split("\n")
        .slice(1)
        .join("\n"),
    };
  } catch (error) {
    const stderr = String((error as { stderr?: string }).stderr ?? "");
    const match = /ERROR:\s+([0-9A-Z]{5}): (.*)/.exec(stderr);
    return match ? { code: `${match[1]} ${match[2]}` } : { code: stderr };
  }
}

beforeAll(() => {
  ownerSql(`create database ${name}`);
  psql("-c", STUBS);
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    psql("--single-transaction", "-f", `${dir}${file}`);
  sql(`
    insert into auth.users values ('${ADMIN}', 'admin@example.test'), ('${OTHER}', 'other@example.test');
    insert into auth.mfa_factors values ('${FACTOR}', '${ADMIN}'), ('${OTHER_FACTOR}', '${OTHER}');
    insert into auth.sessions values (gen_random_uuid(), '${OTHER}'), (gen_random_uuid(), '${OTHER}');
    select set_config('request.jwt.claims', '{"sub":"${ADMIN}","role":"authenticated","aal":"aal2"}', false);
    insert into public.project (id, name, owner_id) values ('${PROJECT}', 'Fabricated', '${ADMIN}');
    insert into storage.objects (bucket_id, name) values ('documents', '${PROJECT}/a.pdf');
    insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
    values ('${ADMIN}', 'grant', 'Admin', 'Operator');
  `);
}, 120_000);

afterAll(() => {
  ownerSql(`drop database if exists ${name} with (force)`);
});

describe("an aal1 session", () => {
  it("is refused a read of project data, with 42501", () => {
    expect(as(ADMIN, "aal1", "select name from public.project")).toEqual(SECOND_FACTOR);
    expect(as(ADMIN, "aal2", "select name from public.project")).toEqual({ out: "Fabricated" });
  });

  it("is refused a write, with 42501", () => {
    const insert = `insert into public.project (name, owner_id) values ('Another', '${ADMIN}')`;
    expect(as(ADMIN, "aal1", insert)).toEqual(SECOND_FACTOR);
    expect(as(ADMIN, "aal2", insert).code).toBeUndefined();
  });

  it("is refused a security-definer function, with 42501", () => {
    const call = `select public.create_deliverable('${PROJECT}', 'Duct sizing note')`;
    expect(as(ADMIN, "aal1", call)).toEqual(SECOND_FACTOR);
    expect(as(ADMIN, "aal2", call).code).toBeUndefined();
    // Checked before the row lookup, so an aal1 caller cannot tell whether an id exists.
    const sort = "select public.sort_remarks(array[gen_random_uuid()], 'rework')";
    expect(as(ADMIN, "aal1", sort)).toEqual(SECOND_FACTOR);
    expect(as(ADMIN, "aal1", "select public.is_deployment_admin()")).toEqual(SECOND_FACTOR);
    expect(as(ADMIN, "aal2", "select public.is_deployment_admin()")).toEqual({ out: "t" });
  });

  it("is refused a Storage object of its own project", () => {
    const read = "select name from storage.objects";
    expect(as(ADMIN, "aal1", read)).toEqual(SECOND_FACTOR);
    expect(as(ADMIN, "aal2", read)).toEqual({ out: `${PROJECT}/a.pdf` });
  });
});

describe("account actions", () => {
  it("are recorded in the audit chain and end the account's sessions", () => {
    const { out, code } = as(
      ADMIN,
      "aal2",
      `select public.record_account_action('${OTHER}', 'reset_factor')`,
    );
    expect(code).toBeUndefined();
    expect(
      sql(`select actor_id || ' ' || action from public.audit_event
           where table_name = 'account_action' and row_id = '${out}'`),
    ).toBe(`${ADMIN} insert`);
    expect(sql(`select count(*) from auth.sessions where user_id = '${OTHER}'`)).toBe("0");
  });

  it("are refused to an aal1 administrator, a non-administrator and on one's own account", () => {
    const call = (target: string) => `select public.record_account_action('${target}', 'disable')`;
    expect(as(ADMIN, "aal1", call(OTHER))).toEqual(SECOND_FACTOR);
    expect(as(OTHER, "aal2", call(ADMIN)).code).toMatch(/^42501 this action needs/);
    expect(as(ADMIN, "aal2", call(ADMIN)).code).toMatch(/^42501 an administrator acts/);
  });
});

describe("TOTP code claims", () => {
  it("accept a code once, refuse another account's factor and cap the attempts", () => {
    const claim = (factor: string, code: string) =>
      as(ADMIN, "aal1", `select public.claim_totp_code('${factor}', '${code}')`);
    expect(claim(FACTOR, "123456")).toEqual({ out: "t" });
    expect(claim(FACTOR, "123456")).toEqual({ out: "f" });
    expect(claim(OTHER_FACTOR, "654321").code).toMatch(/^42501 not a factor/);
    for (let i = 0; i < 9; i++) claim(FACTOR, String(200000 + i));
    expect(claim(FACTOR, "300000").code).toMatch(/^AR020 /);
    // Thirty in a day, however spread out over it.
    for (const [offset, from] of [
      ["1 hour", 400000],
      ["2 hours", 500000],
    ] as const) {
      sql(`update public.totp_code_use set used_at = now() - interval '${offset}'`);
      for (let i = 0; i < 10; i++) expect(claim(FACTOR, String(from + i))).toEqual({ out: "t" });
    }
    sql(`update public.totp_code_use set used_at = now() - interval '3 hours'`);
    expect(claim(FACTOR, "600000").code).toMatch(/^AR020 /);
    sql(`update public.totp_code_use set used_at = now() - interval '25 hours'`);
    expect(claim(FACTOR, "600000")).toEqual({ out: "t" });
  });
});

describe("the operator's setting", () => {
  it("lets an aal1 session through only while the second factor is off, and audits each change", () => {
    const read = `select name from public.project where id = '${PROJECT}'`;
    expect(sql("select public.second_factor_required()")).toBe("t");
    // Nobody but the database owner writes it: neither a user, at either level, nor the server.
    const off = "insert into public.second_factor_setting (required) values (false)";
    expect(as(ADMIN, "aal2", off).code).toMatch(/^42501 /);
    try {
      sql(`set role service_role; ${off}`);
      expect.unreachable("the service role wrote the setting");
    } catch (error) {
      expect(String((error as { stderr?: string }).stderr)).toMatch(/permission denied/);
    }

    sql(`insert into public.second_factor_setting (required, note) values (false, 'test')`);
    expect(as(ADMIN, "aal1", "select public.second_factor_required()")).toEqual({ out: "f" });
    expect(as(ADMIN, "aal1", read)).toEqual({ out: "Fabricated" });
    expect(as(ADMIN, "aal1", "select public.is_deployment_admin()")).toEqual({ out: "t" });
    // A setting already written is never rewritten: the next one replaces it.
    expect(
      as(ADMIN, "aal1", "update public.second_factor_setting set required = true").code,
    ).toMatch(/^42501 /);

    sql("insert into public.second_factor_setting (required) values (true)");
    expect(as(ADMIN, "aal1", read)).toEqual(SECOND_FACTOR);
    expect(as(ADMIN, "aal2", read)).toEqual({ out: "Fabricated" });
    expect(
      sql(`select string_agg(action, ',' order by seq) from public.audit_event
           where table_name = 'second_factor_setting'`),
    ).toBe("insert,insert");
  });
});

describe("deny by default", () => {
  it("puts the second-factor policy on every table under row-level security", () => {
    expect(
      sql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p')
             and (not c.relrowsecurity or not exists (
               select 1 from pg_policies p where p.schemaname = 'public'
                 and p.tablename = c.relname and p.policyname = 'second_factor'
                 and p.permissive = 'RESTRICTIVE'))`),
    ).toBe("");
  });

  it("reads tables through views only as the caller, so their policies apply", () => {
    expect(
      sql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'v'
             and not coalesce('security_invoker=true' = any (c.reloptions), false)`),
    ).toBe("");
  });

  // A name match: it catches a function that forgot the check, not one that calls it late. Such a
  // function can still tell an aal1 caller whether an id exists (its "not found" comes first);
  // it returns no row content.
  it("checks the second factor in every security-definer function a user may call", () => {
    // Functions that read no project data, and the claim that is how a session reaches aal2.
    const exempt = [
      "displayed_check_state",
      "no_gap_hidden",
      "subject_status",
      // The catalog of rule versions only: whether a later one is in service.
      "rule_superseded",
      "claim_totp_code",
      // The operator's setting: a boolean, the same for everyone.
      "second_factor_required",
      // R119: whether the API is on, a boolean the same for everyone (read without a session too),
      // and the liveness of an API session's token, which require_aal2 itself calls.
      "api_enabled",
      "api_session_live",
      // Whether a person's session still exists in Auth, which require_aal2 itself calls.
      "session_live",
      // R120: whether an API session's token reaches a project, a boolean every policy of a
      // project's table asks beside the second factor's own policy.
      "api_reaches",
      // R121: whether an API session's token holds the scope `analyse`, which require_aal2 calls.
      "api_session_analyses",
      // R123: the API's two limits, integers the same for everyone.
      "api_limits",
      // R126: the two limits of an upload batch, numbers the same for everyone.
      "upload_limits",
      // R127: whether uploads through the API are on (a boolean the same for everyone), and
      // whether an API session's token holds the scope `upload`, which require_aal2 calls.
      "upload_api_enabled",
      "api_session_uploads",
      // R137: whether tender uploads through the API are on, and whether an API session's token
      // holds the scope `tender_upload`, the same way.
      "tender_upload_api_enabled",
      "api_session_tender_uploads",
      // R129: a person's upload limits, numbers the same for everyone.
      "upload_person_limits",
      // Whether the members, and not only the administrators, may hold API tokens: a boolean the
      // same for everyone, read by api_token_live, which require_aal2 calls.
      "api_members_allowed",
    ];
    const guards = [
      "require_aal2",
      "owns_project",
      "is_member",
      "has_role",
      "require_role",
      "my_roles",
      "is_deployment_admin",
      "may_audit",
    ];
    const unguarded = sql(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef
        and has_function_privilege('authenticated', p.oid, 'execute')
        and p.proname <> all (array['${exempt.join("','")}'])
        and not p.prosrc ~ '(${guards.join("|")})\\('
      order by 1`);
    expect(unguarded).toBe("");
  });
});
