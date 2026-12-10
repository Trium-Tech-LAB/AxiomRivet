import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_URL, ownerSql } from "./helpers";

// R6 test 1 and 2: the migration runs on a database holding v2 data and rewrites none of it.
// The shared stack is already migrated, so this builds a scratch database on the same server,
// applies every migration up to the pinned v2 version, seeds fabricated v2 rows, hashes them,
// applies R6 and hashes again. Auth and Storage are stubbed with the few objects the
// migrations reference.

const PINNED = "20261204140000";
const dir = fileURLToPath(new URL("../../supabase/migrations/", import.meta.url));
const name = `axr_r6_${randomUUID().slice(0, 8)}`;
const url = DB_URL.replace(/\/[^/?]*(\?.*)?$/, `/${name}`);

const psql = (...args: string[]) =>
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8" }).trim();
const sql = (query: string) => psql("-Atc", query);
const apply = (file: string) => psql("--single-transaction", "-f", `${dir}${file}`);

const STUBS = `
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text,
  name text, metadata jsonb);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`;

const U = "00000000-0000-4000-8000-000000000001";
const P = "00000000-0000-4000-8000-000000000002";
const sha = (n: number) => String(n).repeat(64).slice(0, 64);

// Fabricated v2 rows: two specifications, a review sheet, an assessment with its citation, a
// validated requirement, a deliverable, a check and its result, a submission.
const SEED = `
select set_config('request.jwt.claims', '{"sub":"${U}","role":"authenticated","aal":"aal2"}', false);
insert into auth.users values ('${U}', 'seed@example.test');
insert into public.project (id, name, owner_id) values ('${P}', 'Fabricated', '${U}');
select public.import_specification('${P}', 'cctp-a.docx', '${sha(1)}', '${P}/a.docx',
  '[{"ordinal":0,"section_path":["3 Ventilation"],"article":"3.1",
     "text":"La vitesse de l''air dans les gaines principales est limitée à 3 m/s."},
    {"ordinal":1,"section_path":["3 Ventilation"],"article":"3.2",
     "text":"Les registres coupe-feu sont fournis par le présent lot."}]');
select public.import_specification('${P}', 'cctp-b.pdf', '${sha(2)}', '${P}/b.pdf',
  '[{"ordinal":0,"section_path":[],"article":null,"page":2,
     "text":"Le désenfumage mécanique des circulations est à la charge du présent lot."}]');
-- 23:30 UTC on 1 November is 2 November in Paris: the effective date is the UTC day.
update public.document set imported_at = '2026-11-01T23:30:00Z' where file_name = 'cctp-a.docx';
insert into public.document (project_id, type, file_name, sha256, storage_path,
  source_entry_count) values ('${P}', 'review_sheet', 'sheet.xlsx', '${sha(3)}', '${P}/s.xlsx', 1);
insert into public.comment (project_id, document_id, ordinal, anchor, original_text)
select '${P}', d.id, 0, '{"kind":"cell","sheet":"S","cell":"A1"}', 'Préciser la vitesse.'
from public.document d where d.file_name = 'sheet.xlsx';
select public.record_assessment(
  p_comment_id => (select id from public.comment),
  p_technical_merit => 'justified', p_contract_status => 'in_scope',
  p_proposed_reply => 'Voir article 3.1.', p_origin => 'human', p_status => 'validated',
  p_citations => jsonb_build_array(jsonb_build_object(
    'fragment_id', (select id from public.fragment where article = '3.1'),
    'passage', 'vitesse de l''air dans les gaines principales')));
insert into public.requirement (project_id, fragment_id, created_by)
select '${P}', id, '${U}' from public.fragment where article = '3.1';
insert into public.requirement_version (project_id, requirement_id, status, version, text,
  passage, quantity_kind, comparator, threshold, unit, origin, author_id, fragment_id)
select '${P}', r.id, 'validated', 1, 'Air velocity in main ducts at most 3 m/s',
  'vitesse de l''air dans les gaines principales est limitée à 3 m/s', 'velocity', 'le', '3',
  'm/s', 'human', '${U}', r.fragment_id
from public.requirement r;
insert into public.deliverable (project_id, title, created_by)
values ('${P}', 'Air note', '${U}');
insert into public.rule_check (project_id, requirement_id, rule, object_label, deliverable_id,
  created_by)
select '${P}', r.id, 'duct_air_velocity_max', 'Duct G3', d.id, '${U}'
from public.requirement r, public.deliverable d;
insert into public.check_result (project_id, check_id, state, rule, actor_id)
select '${P}', id, 'not_checked', 'duct_air_velocity_max', '${U}' from public.rule_check;
insert into public.submission (project_id, document_code, revision)
values ('${P}', 'NOTE-001', 'A');
`;

const rows = (relation: string, minus = "") =>
  `(select coalesce(md5(string_agg((to_jsonb(t)${minus})::text, '|' order by t::text)), 'empty')
    from ${relation} t)`;

// New nullable columns are left out of the row they extend; their values are checked apart.
// R35 adds the cause of a version (`reading` by default) and its change order (null).
const NEW_VERSION_COLUMNS = " - 'clause_id' - 'cause' - 'change_order_id'";
const HASHES = `
select set_config('request.jwt.claims', '{"sub":"${U}","role":"authenticated","aal":"aal2"}', false);
select jsonb_build_object(
  'assessment', ${rows("public.assessment")},
  'current_assessment', ${rows("public.current_assessment")},
  'citation', ${rows("public.citation")},
  'requirement', ${rows("public.requirement", " - 'work_package_id' - 'clause_id'")},
  'requirement_version', ${rows("public.requirement_version", NEW_VERSION_COLUMNS)},
  'current_requirement', ${rows("public.current_requirement", NEW_VERSION_COLUMNS)},
  'rule_check', ${rows("public.rule_check")},
  'check_result', ${rows("public.check_result")},
  'latest_check_result', ${rows(
    "(select distinct on (r.check_id) r.* from public.check_result r order by r.check_id, r.seq desc)",
  )},
  'search_fragments', ${rows(
    `public.search_fragments('${P}', 'vitesse air gaines désenfumage', array['3.2'])`,
    " - 'piece_kind' - 'sheet' - 'row_number'",
  )});
`;

describe("R6 migration on v2 data", () => {
  let before: string;

  beforeAll(() => {
    ownerSql(`create database ${name}`);
    sql(STUBS);
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files.filter((f) => f.slice(0, 14) <= PINNED)) apply(file);
    sql(SEED);
    before = sql(HASHES).split("\n").at(-1) ?? "";
    // R6 and every migration after it.
    for (const file of files.filter((f) => f.slice(0, 14) > PINNED)) apply(file);
  }, 120_000);

  afterAll(() => {
    ownerSql(`drop database if exists ${name} with (force)`);
  });

  it("rewrites no assessment, citation, requirement, check or search result", () => {
    const after = sql(HASHES).split("\n").at(-1) ?? "";
    expect(JSON.parse(after)).toEqual(JSON.parse(before));
    expect(JSON.parse(before).assessment).not.toBe("empty");
    expect(JSON.parse(before).check_result).not.toBe("empty");
    expect(JSON.parse(before).search_fragments).not.toBe("empty");
    expect(sql("select count(*) from public.requirement where work_package_id is not null")).toBe(
      "0",
    );
    // R17: a requirement may cite a clause of a reference text; none of the v2 rows does.
    expect(
      sql(`select count(*) from public.requirement r join public.requirement_version v
        on v.requirement_id = r.id where r.clause_id is not null or v.clause_id is not null`),
    ).toBe("0");
    // R35: every v2 version is a reading, amended by no change order.
    expect(
      sql(`select count(*) from public.requirement_version
        where cause <> 'reading' or change_order_id is not null`),
    ).toBe("0");
  });

  it("makes every specification a cctp piece with one entry effective from its import day", () => {
    const pieces = sql(`
      select d.file_name, d.piece_kind, d.phase, count(b.id), min(b.effective_on)::text,
        bool_and(b.origin = 'migration' and b.recorded_by is null and b.recorded_at = d.imported_at
          and b.in_baseline and b.supersedes_id is null)
      from public.document d left join public.baseline_entry b on b.document_id = d.id
      group by d.id order by d.file_name`);
    const today = sql("select (now() at time zone 'UTC')::date");
    expect(pieces.split("\n")).toEqual([
      "cctp-a.docx|cctp|contract|1|2026-11-01|t",
      `cctp-b.pdf|cctp|contract|1|${today}|t`,
      "sheet.xlsx||review|0||",
    ]);
    // Specification fragments only: R15 indexes the sheet's remarks under the phase review.
    expect(
      sql(`select count(*) from public.fragment f join public.document d on d.id = f.document_id
        where d.type = 'specification' and f.phase <> 'contract'`),
    ).toBe("0");
  });
});
