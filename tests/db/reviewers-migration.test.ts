import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_URL, ownerSql } from "./helpers";

// R99: the files returned before the reviewers step read "reviewer not recorded", and their codes
// keep reading through the project's own table. The shared stack is already migrated, so this
// builds a scratch database on the same server, applies every migration before R99, imports a
// return through the import function of that time, then applies R99 and the migrations after it.
// Auth and Storage are stubbed as in access-model-migration.test.ts.

const dir = fileURLToPath(new URL("../../supabase/migrations/", import.meta.url));
const FIRST = "20270201100800";
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const name = `axr_r99_${randomUUID().slice(0, 8)}`;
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
const PROJECT = id(10);
const SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const as = (user: string) =>
  `select set_config('request.jwt.claims', '${JSON.stringify({ sub: user, role: "authenticated", aal: "aal2" })}', false);`;

describe("R99 migration on returns recorded before it", () => {
  beforeAll(() => {
    ownerSql(`create database ${name}`);
    psql("-c", STUBS);
    apply(files.filter((f) => f < FIRST));
    const seed = `
      insert into auth.users (id, email) values ('${OWNER}', 'o@example.test');
      ${as(OWNER)}
      insert into public.project (id, name, owner_id) values ('${PROJECT}', 'Fabricated', '${OWNER}');
      insert into public.review_code_meaning (project_id, code, meaning, created_by)
        values ('${PROJECT}', 'VSO', 'accepted', '${OWNER}');
      select public.import_review_return('${PROJECT}', 'visa.xlsx', '${SHA}',
        '${PROJECT}/${SHA}', 1, '[]'::jsonb,
        '[{"ordinal": 1, "anchor": {"kind": "cell", "sheet": "Visa", "cell": "C3"},
           "original_text": "Reprendre le cartouche."}]'::jsonb,
        'NDC-1', 'A', 'VSO', '2026-05-01', 'review_sheet');`;
    execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1"], { input: seed, encoding: "utf8" });
    apply(files.filter((f) => f >= FIRST));
  }, 300_000);

  afterAll(() => {
    ownerSql(`drop database if exists ${name} with (force)`);
  });

  it("reads every earlier file as reviewer not recorded, its code through the project's table", () => {
    expect(
      sql(`select (s.reviewer_id is null) || '|' || s.code || '|' || s.meaning
           from public.review_return_state s`),
    ).toBe("true|VSO|accepted");
    expect(sql("select count(*) from public.review_file_reviewer")).toBe("0");
    expect(sql("select count(*) from public.reviewer")).toBe("0");
    // The project's table keeps its rows, none of them a reviewer's.
    expect(
      sql("select count(*) from public.review_code_meaning where reviewer_id is not null"),
    ).toBe("0");
  });
});
