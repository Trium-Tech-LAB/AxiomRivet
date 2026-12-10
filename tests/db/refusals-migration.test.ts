import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_URL, ownerSql } from "./helpers";

// R12b: the returns recorded before the register of refusals are carried over with the cause
// `other` and their reason. The shared stack is already migrated, so this builds a scratch
// database on the same server, applies every migration before R12b, records returns through
// R10's and R12's paths, then applies R12b and the migrations after it. Auth and Storage are
// stubbed as in access-model-migration.test.ts.

const dir = fileURLToPath(new URL("../../supabase/migrations/", import.meta.url));
const FIRST = "20261209100000";
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const name = `axr_r12b_${randomUUID().slice(0, 8)}`;
const url = DB_URL.replace(/\/[^/?]*(\?.*)?$/, `/${name}`);

const psql = (...args: string[]) =>
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...args], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
const sql = (query: string) => psql("-Atc", query);
const apply = (names: string[]) => {
  for (const file of names) psql("--single-transaction", "-f", `${dir}${file}`);
};

const STUBS = `
create schema auth;
create table auth.users (id uuid primary key, email text,
  email_confirmed_at timestamptz default now(), invited_at timestamptz);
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

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OWNER = id(1);
const CHECKER = id(2);
const APPROVER = id(3);
const PROJECT = id(10);
const as = (user: string) =>
  `select set_config('request.jwt.claims', '${JSON.stringify({ sub: user, role: "authenticated", aal: "aal2" })}', false);`;

describe("R12b migration on returns recorded before it", () => {
  beforeAll(() => {
    ownerSql(`create database ${name}`);
    psql("-c", STUBS);
    apply(files.filter((f) => f < FIRST));
    const seed = `
      insert into auth.users (id, email) values ('${OWNER}', 'o@example.test'),
        ('${CHECKER}', 'c@example.test'), ('${APPROVER}', 'a@example.test');
      ${as(OWNER)}
      insert into public.project (id, name, owner_id) values ('${PROJECT}', 'Fabricated', '${OWNER}');
      insert into public.project_member (project_id, user_id, role) values
        ('${PROJECT}', '${CHECKER}', 'checker'), ('${PROJECT}', '${APPROVER}', 'approver');
      select public.create_work_package('${PROJECT}', 'A', 'Lot A', 'hvac') as wp \\gset
      insert into public.register_entry (project_id, code, title, kind, work_package_id, created_by)
        values ('${PROJECT}', 'NDC-1', 'Note 1', 'calculation_note', :'wp', '${OWNER}');
      select e.id as e1 from public.register_entry e where e.code = 'NDC-1' \\gset
      select public.record_index_event(:'e1', 'drafted', 'A');
      ${as(CHECKER)}
      select public.record_index_event(:'e1', 'verification_returned', p_reason => 'Notes manquantes');
      ${as(OWNER)}
      select public.record_index_event(:'e1', 'drafted', 'A');
      ${as(CHECKER)}
      select public.record_index_event(:'e1', 'verified');
      ${as(APPROVER)}
      select public.return_index(:'e1', 'approval_returned', 'Cartouche incomplet',
        array['Indiquer la date.']);`;
    execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1"], { input: seed, encoding: "utf8" });
    apply(files.filter((f) => f >= FIRST));
  }, 300_000);

  afterAll(() => {
    ownerSql(`drop database if exists ${name} with (force)`);
  });

  it("carries every earlier return over with the cause `other` and its reason", () => {
    const rows = sql(`
      select r.kind || '|' || r.cause || '|' || r.note || '|' || r.index_label || '|'
        || r.document_code || '|' || (r.author_id = v.author_id) || '|'
        || (r.created_at = v.created_at) || '|' || (r.work_package_id is not null) || '|'
        || (r.party_id = (select y.id from public.party y where y.project_id = r.project_id
              and y.kind = 'internal'))
      from public.refusal r join public.register_index_event v on v.id = r.event_id
      order by v.seq`).split("\n");
    expect(rows).toEqual([
      "index_returned|other|Notes manquantes|A|NDC-1|true|true|true|true",
      "index_returned|other|Cartouche incomplet|A|NDC-1|true|true|true|true",
    ]);
    // Each carried-over row is in the audit chain.
    expect(sql("select count(*) from public.audit_event where table_name = 'refusal'")).toBe("2");
  });
});
