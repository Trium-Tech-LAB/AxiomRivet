import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_URL, ownerSql } from "./helpers";

// R11 only narrows: on a scratch database holding 0.6 data, every existing account reads exactly
// what it read before the access-model migrations (design test 1), row for row, in every table and
// view, in Storage and through every read function. Then the catalog guards of design test 2 on
// that database, built from this branch's migrations alone. Auth and Storage are stubbed as in
// second-factor-migration.test.ts; requests run as PostgREST runs them (role `authenticated`, the
// token's claims in `request.jwt.claims`).

const dir = fileURLToPath(new URL("../../supabase/migrations/", import.meta.url));
const FIRST = "20261207200000";
// The last migration of R11: later steps (R15's review fragments, the labels of 0.9's check inputs) change what accounts read on
// purpose, so they are applied after the comparison, before the catalog guards.
const LAST = "20261207299999";
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const name = `axr_r11_${randomUUID().slice(0, 8)}`;
const url = DB_URL.replace(/\/[^/?]*(\?.*)?$/, `/${name}`);

const psql = (...args: string[]) =>
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
const sql = (query: string) => psql("-Atc", query);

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
const ACCOUNTS = {
  owner: OWNER,
  checker: id(2),
  approver: id(3),
  management: id(4),
  compliance: id(5),
  producer: id(6),
  outsider: id(7),
  otherOwner: id(8),
};
const PROJECT = id(10);
// Fresh accounts that go through the write paths, one before the migrations and one after.
const WRITER_BEFORE = id(20);
const WRITER_AFTER = id(21);
const OTHER_PROJECT = id(11);
const sha = (n: number) => String(n).repeat(64).slice(0, 64);

const claims = (user: string) => JSON.stringify({ sub: user, role: "authenticated", aal: "aal2" });

/** Runs `query` as `authenticated` with the user's claims: its output, or its SQLSTATE. */
function as(user: string, query: string): string {
  try {
    return psql(
      "-At",
      "-c",
      `begin; set local role authenticated;
       select set_config('request.jwt.claims', '${claims(user)}', true) is null;
       ${query}; commit;`,
    )
      .split("\n")
      .slice(1)
      .join("\n");
  } catch (error) {
    const stderr = String((error as { stderr?: string }).stderr ?? "");
    return `error ${/ERROR:\s+([0-9A-Z]{5})/.exec(stderr)?.[1] ?? stderr}`;
  }
}

const apply = (files: string[]) => {
  for (const file of files) psql("--single-transaction", "-f", `${dir}${file}`);
};

/** Every relation the account reads, every object, every read function: one line each. */
function snapshot(user: string, relations: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const relation of relations)
    out[relation] = as(
      user,
      `select count(*) || ' ' || md5(coalesce(string_agg(t::text, '|' order by t::text), ''))
       from ${relation} t`,
    );
  for (const call of [
    `public.project_members('${PROJECT}')`,
    `public.my_roles('${PROJECT}')`,
    `public.dashboard_counts('${PROJECT}')`,
    `public.dashboard_items('${PROJECT}')`,
    `public.search_project_fragments('${PROJECT}', 'gaines')`,
    `public.search_fragments('${PROJECT}', 'gaines')`,
    `public.baseline_in_force('${PROJECT}')`,
    `public.checks_as_of('${PROJECT}')`,
    `public.requirements_as_of('${PROJECT}')`,
    `public.decisions_as_of('${PROJECT}')`,
    `public.is_member('${PROJECT}')`,
    `public.owns_project('${PROJECT}')`,
  ])
    out[call] = as(
      user,
      `select coalesce(string_agg(t::text, '|' order by t::text), '') from ${call} t`,
    );
  return out;
}

/**
 * Write paths whose meaning the migrations must keep: a role granted, the last role revoked (the
 * account then reads nothing, as in 0.6), a role granted again. What the account reads after
 * each step.
 */
function writes(user: string): string[] {
  const reads = () => as(user, "select count(*) from public.document");
  const email = sql(`select email from auth.users where id = '${user}'`);
  const steps = [as(OWNER, `select public.grant_role('${PROJECT}', '${email}', 'checker')`)];
  steps.push(reads());
  steps.push(as(OWNER, `select public.revoke_role('${PROJECT}', '${user}', 'checker')`));
  steps.push(reads());
  steps.push(as(OWNER, `select public.grant_role('${PROJECT}', '${email}', 'checker')`));
  steps.push(reads());
  // grant_role answers the account's id: the same step for either account.
  return steps.map((step) => step.replaceAll(user, "account"));
}

let before: Record<string, Record<string, string>>;
let writesBefore: string[];
let relations: string[];

beforeAll(() => {
  ownerSql(`create database ${name}`);
  psql("-c", STUBS);
  apply(files.filter((f) => f < FIRST));
  const wp = (n: number, code: string) =>
    `select public.create_work_package('${PROJECT}', '${code}', 'Lot ${code}', 'hvac') as wp${n} \\gset`;
  const spec = (n: number, kind: string, packages: string) => `
    select public.import_specification(p_project_id => '${PROJECT}', p_file_name => '${kind}-${n}.pdf',
      p_sha256 => '${sha(n)}', p_storage_path => '${PROJECT}/${sha(n)}', p_piece_kind => '${kind}',
      p_work_package_ids => ${packages},
      p_fragments => '[{"ordinal":0,"section_path":["1"],"article":"1","page":1,
        "text":"Les gaines du lot sont galvanisees, piece ${n}."}]') as doc${n} \\gset
    insert into storage.objects (bucket_id, name) values ('documents', '${PROJECT}/${sha(n)}');`;
  // 0.6 data, written through the functions as the owner would (claims of the owner).
  psql(
    "-c",
    `insert into auth.users select v, 'u' || row_number() over () || '@example.test'
       from unnest(array['${[...Object.values(ACCOUNTS), WRITER_BEFORE, WRITER_AFTER].join("','")}']::uuid[]) v;
     select set_config('request.jwt.claims', '${claims(OWNER)}', false);
     insert into public.project (id, name, owner_id) values ('${PROJECT}', 'Fabricated', '${OWNER}');
     insert into public.project_member (project_id, user_id, role) values
       ('${PROJECT}', '${ACCOUNTS.checker}', 'checker'),
       ('${PROJECT}', '${ACCOUNTS.approver}', 'approver'),
       ('${PROJECT}', '${ACCOUNTS.management}', 'management'),
       ('${PROJECT}', '${ACCOUNTS.compliance}', 'compliance_officer'),
       ('${PROJECT}', '${ACCOUNTS.producer}', 'producer');
     insert into public.project (id, name, owner_id)
       values ('${OTHER_PROJECT}', 'Other', '${ACCOUNTS.otherOwner}');
     insert into storage.objects (bucket_id, name)
       values ('documents', '${OTHER_PROJECT}/${sha(9)}'), ('documents', 'not-a-project/x');`,
  );
  const seed = `
    select set_config('request.jwt.claims', '${claims(OWNER)}', false);
    ${wp(1, "A")}
    ${wp(2, "B")}
    ${spec(1, "cctp", "array[:'wp1']::uuid[]")}
    ${spec(2, "cctp", "array[:'wp2']::uuid[]")}
    ${spec(3, "ccap", "'{}'::uuid[]")}
    select public.import_review_return(p_project_id => '${PROJECT}', p_file_name => 'visa.xlsx',
      p_sha256 => '${sha(4)}', p_storage_path => '${PROJECT}/${sha(4)}', p_source_entry_count => 2,
      p_skipped_entries => '[]', p_document_code => 'NDC-1', p_revision => 'A',
      p_type => 'review_sheet', p_comments => '[
        {"ordinal":1,"anchor":{"kind":"cell","sheet":"Visa","cell":"C3"},"original_text":"Preciser les gaines."},
        {"ordinal":2,"anchor":{"kind":"cell","sheet":"Visa","cell":"C4"},"original_text":"Autre remarque."}]');
    insert into storage.objects (bucket_id, name) values ('documents', '${PROJECT}/${sha(4)}');
    select c.id as c1 from public.comment c where c.ordinal = 1 and c.project_id = '${PROJECT}' \\gset
    select public.set_work_package('comment', :'c1', :'wp1');
    select f.id as f1, f.text as t1 from public.fragment f where f.document_id = :'doc1' \\gset
    select public.record_assessment(:'c1', 'justified', 'in_scope', 'Voir article 1.', 'human',
      'proposed', jsonb_build_array(jsonb_build_object('fragment_id', :'f1', 'passage', :'t1')));
    insert into public.register_entry (project_id, code, title, kind, work_package_id, created_by)
      values ('${PROJECT}', 'NDC-2', 'Note 2', 'calculation_note', :'wp1', '${OWNER}'),
             ('${PROJECT}', 'NDC-3', 'Note 3', 'calculation_note', null, '${OWNER}');
    select e.id as e2 from public.register_entry e where e.code = 'NDC-2' \\gset
    select public.record_index_event(:'e2', 'drafted', 'A');
    select public.create_deliverable('${PROJECT}', 'Note de calcul') as d1 \\gset
    select public.set_work_package('deliverable', :'d1', :'wp2');`;
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1"], { input: seed, encoding: "utf8" });
  relations = sql(`
    select 'public.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and (c.relkind = 'v' or (c.relkind = 'r' and c.relrowsecurity))
    union all select 'storage.objects' order by 1`).split("\n");
  writesBefore = writes(WRITER_BEFORE);
  before = Object.fromEntries(
    Object.entries(ACCOUNTS).map(([who, user]) => [who, snapshot(user, relations)]),
  );
  apply(files.filter((f) => f >= FIRST && f < LAST));
}, 300_000);

afterAll(() => {
  ownerSql(`drop database if exists ${name} with (force)`);
});

describe("the access-model migrations", () => {
  it("leave every existing account reading exactly what it read", () => {
    // The seed reached every kind of row this test relies on.
    expect(before.owner?.["public.comment"]).toMatch(/^2 /);
    expect(before.owner?.["public.assessment"]).toMatch(/^1 /);
    expect(before.owner?.["storage.objects"]).toMatch(/^4 /);
    expect(before.checker?.["public.register_entry"]).toMatch(/^2 /);
    expect(before.outsider?.["public.document"]).toBe("0 d41d8cd98f00b204e9800998ecf8427e");
    for (const [who, user] of Object.entries(ACCOUNTS))
      expect({ who, read: snapshot(user, relations) }).toEqual({ who, read: before[who] });
  }, 300_000);

  it("keep the meaning of granting and revoking a role (expert review, M1)", () => {
    expect(writesBefore[3]).toBe("0");
    expect(writes(WRITER_AFTER)).toEqual(writesBefore);
  });

  it("backfills every owner and member into the contractor's party with every work package", () => {
    // Seven owners and members, and the two accounts of the write paths.
    expect(
      sql(`select count(*) filter (where y.kind = 'internal' and m.scope_all
             and m.revoked_at is null), count(*)
           from public.party_member m join public.party y on y.id = m.party_id`),
    ).toBe("9|9");
    expect(sql("select count(*) from public.member_work_package")).toBe("0");
  });
});

describe("the catalog (design test 2)", () => {
  beforeAll(() => apply(files.filter((f) => f >= LAST)), 300_000);

  it("starts every new predicate and helper with the second-factor check", () => {
    const late = sql(`select p.proname from pg_proc p join pg_namespace n
      on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef
      and p.proname = any (array['access_level', 'my_party', 'my_work_packages',
        'is_external_account', 'in_scope', 'shared_with', 'can_read_document', 'can_read_entry',
        'full_projects', 'owned_projects', 'readable_documents', 'can_read_intake', 'can_read_object', 'is_member',
        'require_scope_of', 'require_full_access', 'limited_projects', 'external_projects',
        'member_projects', 'my_parties', 'my_listed_work_packages', 'readable_entries',
        'party_members', 'party_read_list', 'link_exposure', 'require_confirmed_list',
        'create_party', 'rename_party', 'replace_work_packages', 'add_party_member',
        'set_member_scope', 'revoke_party_member', 'restore_party_member',
        'assign_register_entry', 'share_document', 'project_members', 'report_bug',
        'link_document_work_package', 'external_return_entries', 'external_remarks',
        'subject_status', 'create_deliverable', 'feedback_export', 'triage_feedback',
        'record_sampled_audit_verdict', 'sampled_audit_report', 'sampled_audit_report_by_trade',
        'decide_validation',
        'record_assessment', 'save_model_settings', 'model_settings_status',
        'record_account_action', 'can_reissue_link', 'require_entry_office',
        'deposit_index_file', 'reply_index_remark', 'design_office_work', 'return_index',
        'send_rework_package', 'decide_index_remark_link', 'send_order', 'record_piece_revision',
        'require_order_party', 'acknowledge_order', 'decide_hours_clause', 'order_input_changes',
        'party_reads_document', 'piece_revised', 'hours_clause_accepted', 'refuse_remark', 'withdraw_refusal',
        'reference_settings', 'record_licence_declaration', 'set_reference_settings',
        'import_reference_text', 'propose_clause_requirement', 'decide_requirement',
        'question_side_on', 'question_side_in_scope', 'ask_question', 'answer_question',
        'close_question', 'create_entry_link', 'withdraw_entry_link', 'clear_entry_flag',
        'decide_remark_impact', 'precedence_proposal', 'create_precedence_group',
        'record_precedence', 'create_invitation', 'project_invitations', 'withdraw_invitation',
        'accept_invitation',
        'can_read_note', 'require_note_checker', 'propose_note_item',
        'decide_note_item', 'record_note_item_outcome', 'create_note_check', 'note_list',
        'note_items', 'set_tag_pattern', 'record_tag_reading', 'require_equipment_writer',
        'record_equipment_line', 'place_equipment_tag', 'clear_equipment_flag', 'reject_link_suggestion',
        'record_smoke_zone', 'record_lighting_zone', 'edition_proposal',
        'record_reference_edition', 'my_access', 'member_domains', 'set_account_domains',
        'may_import', 'require_importer', 'follows_remark', 'reads_reply',
        'readable_replies', 'holds_hidden_row', 'import_specification',
        'import_change_order', 'import_site_minutes', 'stage_intake', 'import_comments',
        'attach_review_return', 'import_reply_sheet', 'import_execution_document',
        'transfer_project_ownership', 'transferable_projects', 'project_owner_changes',
        'record_note_examined', 'note_coverage', 'record_return_code',
        'record_replies_sent', 'entry_check_states', 'remark_returns', 'file_returns_code',
        'replace_piece', 'unlink_document_work_package', 'kind_exposure', 'correct_piece_kind',
        'correct_work_package_trade', 'create_check_from_finding',
        'tender_projects', 'reads_tender', 'writes_tender', 'names_tender_readers',
        'require_tender_writer', 'grant_tender_reader', 'withdraw_tender_reader',
        'tender_readers', 'import_tender_piece', 'record_tender_standing',
        'record_tender_pair', 'record_tender_reading', 'record_tender_coverage',
        'triage_tender_finding', 'audits_tender', 'create_tender_sampled_audit',
        'record_tender_sampled_audit_verdict', 'tender_sampled_audit_report',
        'tender_model_enabled', 'set_tender_model_setting', 'start_tender_item_run',
        'claim_tender_item_call', 'record_tender_item_scan', 'end_tender_item_run',
        'record_tender_item', 'decide_tender_item', 'record_tender_item_fate',
        'tender_item_people', 'record_tender_quote_detail', 'set_tender_quote_line',
        'record_tender_priced_reference', 'claim_tender_quote_call',
        'record_tender_quote_comparison', 'keeps_reviewers', 'keep_reviewer',
        'name_file_reviewer', 'start_reviewer_codes', 'save_approval_form_template',
        'save_approval_form_request', 'decide_approval_form_line', 'approval_form_lines_unread',
        'require_project_archiver', 'request_project_archive', 'project_archive_part',
        'project_archive_results', 'require_archive_reader', 'project_archive_revision_checks',
        'snag_reader', 'snag_actor', 'snag_importer', 'snag_package', 'snag_readable',
        'save_snag_sheet_mapping', 'snag_may_import', 'record_snag_list', 'assign_snag',
        'record_snag_state', 'snag_rows', 'snag_sheet_writeback', 'settings_source_projects',
        'copy_project_settings', 'administers_project', 'search_arms', 'set_search_arm',
        'add_search_glossary_term', 'retire_search_glossary_term', 'reverse_question_coverage',
        'set_api_enabled', 'create_api_token', 'revoke_api_token', 'api_tokens',
        'set_api_limits', 'api_call_begin', 'api_calls', 'set_upload_limits',
        'upload_batch_of_caller', 'open_upload_batch', 'upload_part_expected',
        'record_upload_part', 'close_upload_file', 'stage_upload_slice',
        'set_upload_api_enabled', 'upload_batch_summary', 'upload_batch_open',
        'set_api_members_allowed',
        'set_upload_person_limits', 'intake_agreement', 'classification_patterns',
        'set_tender_upload_api_enabled', 'tender_uploads_waiting', 'deposits_waiting',
        'deposit_uploaded_file',
        'classification_pattern_proposals', 'require_pattern_admin'])
      and not p.prosrc ~ '^\\s*(declare.*?)?(select|begin\\s+perform) public\\.require_aal2\\(\\);'
      order by 1`);
    expect(late).toBe("");
  });

  it("lists every exposed security-definer function with the check it makes", () => {
    const reviewed = {
      // A project role first, then the scope of the target row or every work package.
      role: [
        "approve_revision",
        "can_reissue_link",
        "check_revision",
        "create_check",
        "create_deliverable",
        "create_sampled_audit",
        "create_work_package",
        "dashboard_counts",
        "dashboard_items",
        "decide_check_input",
        "decide_class_requirement",
        "decide_not_applicable",
        "decide_requirement",
        "enter_check_input",
        "enter_check_label",
        "feedback_export",
        "grant_derogation",
        "grant_role",
        "import_reference_text",
        // Audit of 1.7 (P1-1): every import checks require_importer, by source and scope.
        "attach_review_return",
        "import_change_order",
        "import_comments",
        "import_execution_document",
        "import_reply_sheet",
        "import_site_minutes",
        "import_specification",
        "stage_intake",
        // The remark's followers, in scope (require_remark_follower).
        "record_assessment",
        "link_document_work_package",
        "mark_fragment_examined",
        "prepare_check_run",
        "propose_clause_requirement",
        "propose_requirement",
        "record_baseline_entry",
        "record_datasheet_comparison",
        "record_index_event",
        "record_link_request",
        "set_document_language",
        "record_precedence_order",
        "record_sampled_audit_verdict",
        "refuse_remark",
        "rename_work_package",
        "revoke_role",
        "sampled_audit_report",
        "sampled_audit_report_by_trade",
        "save_reply_sheet_template",
        "set_work_package",
        "sort_remarks",
        "submit_revision",
        "triage_feedback",
        "withdraw_refusal",
      ],
      // An administrator or change manager of the project, then the party rules.
      party: [
        "add_party_member",
        "assign_register_entry",
        "create_invitation",
        "create_party",
        "link_exposure",
        "party_members",
        "party_read_list",
        "rename_party",
        "restore_party_member",
        "revoke_party_member",
        "project_invitations",
        "set_member_scope",
        "share_document",
        "withdraw_invitation",
      ],
      // R31: the signed-in account, at aal2, under the invited address, with the token.
      invitation: ["accept_invitation"],
      // R12: the design office's account on its own entry, or our role and the entry's scope.
      office: [
        "decide_index_remark_link",
        "deposit_index_file",
        // R138: the files a design office's account sent through the API for its entries, read
        // and deposited by that account alone, through deposit_index_file's own checks.
        "deposit_uploaded_file",
        "deposits_waiting",
        "design_office_work",
        "reply_index_remark",
        "return_index",
        "send_rework_package",
        // R143: an entry the design office adds on a package of its party, our decision on it by
        // the owner or a change manager who reads it, and what the office reads of both and of
        // the server's readings of its deposits.
        "add_design_office_entry",
        "check_design_office_addition",
        "decide_added_entry",
        "design_office_additions",
        "design_office_readings",
        // R143, part 2: every automatic finding on the office's own indices; "Run again" by one
        // of ours with a role who reads the entry; the switch of the analyses with a model, by a
        // deployment administrator.
        "design_office_findings",
        "request_arrival_analysis",
        "set_arrival_model_analyses",
      ],
      // R13: our role and every work package, or an account of the order's party; the alert reads
      // the caller's level and party. Audit lot 5: the pieces a later index replaces today, among
      // the revisions the caller reads (the reading of piece_revision itself).
      orders: [
        "acknowledge_order",
        "decide_hours_clause",
        "order_input_changes",
        "record_piece_revision",
        "revised_pieces",
        "send_order",
      ],
      // R14: an account of the question's party, or one of ours with every work package and a role.
      questions: ["answer_question", "ask_question", "close_question"],
      // R18: one of our roles with every work package; the proposal reads full accounts' groups only.
      // R36: the applicable edition of a reference, proposed and recorded the same way.
      precedence: [
        "create_precedence_group",
        "edition_proposal",
        "precedence_proposal",
        "record_precedence",
        "record_reference_edition",
      ],
      // R12a: our role and the scope of the entries at both ends of the link; R22a: a rejected
      // suggestion, by one of ours.
      links: [
        "clear_entry_flag",
        "create_entry_link",
        "decide_remark_impact",
        "reject_link_suggestion",
        "withdraw_entry_link",
      ],
      // R19: one of ours with a producer or checker role and the note's scope; the readers check
      // the note's entry for a design office. R19a: binding an item to a check's input, the same.
      notes: [
        "bind_note_item_input",
        "create_note_check",
        "decide_note_item",
        "note_items",
        "note_list",
        "propose_note_item",
        "record_note_item_outcome",
      ],
      // R142: one of ours with a working role who reads the deliverable's index and each passage
      // proposed (pairing_actor, also called by the policies).
      pairing: ["decide_pairing", "pairing_actor", "record_pairing_proposal"],
      // R21: an administrator or change manager with every package sets the pattern; a producer or
      // checker of ours records a reading of a drawing within its scope.
      tags: ["record_tag_reading", "set_tag_pattern"],
      // R27: one of ours with a producer or checker role and the note's scope.
      smoke: ["record_smoke_zone"],
      // R54: the same, on an electrical power note.
      lighting: ["record_lighting_zone"],
      // R61: the same, on a document of a low-current package (the correspondence table).
      fireDetection: ["record_correspondence_row"],
      // R68: the same, on a document of a sprinkler package (the note or the valve set schedule).
      sprinklerInstallations: ["record_sprinkler_installation_row"],
      // R22b: one of ours with a role, within the line's work package and the scope of its source.
      // R98: the supply dates of a piece of equipment, by the same writers.
      equipment: [
        "clear_equipment_flag",
        "place_equipment_tag",
        "record_equipment_line",
        "record_equipment_supply",
        "record_points_reading",
      ],
      // R28: one of ours with a role that compares datasheets, within the entry's scope.
      fireSafety: [
        "set_fire_safety_equipment",
        // Audit lot 3: the mark of a requirement, by a role, within the requirement's scope; the
        // list of a project's fire safety requirements, within the caller's work packages; and
        // whether a check is a fire safety one, for the staleness of its results.
        "fire_safety_requirements",
        "result_outside_fire_safety",
        "set_requirement_fire_safety",
      ],
      // Audit lot 3 (C3): a result and the frozen content of a revision as displayed, for a
      // caller who reads the check or the revision (reads_check, reads_revision); what blocks
      // an approval, for a revision the caller reads.
      shownResults: [
        // The acknowledgement of the fire safety checks nothing is stated on: approver or
        // regulatory officer of ours, the revision in scope, neither its producer nor its checker.
        "acknowledge_fire_safety",
        "blocking_results",
        "reads_check",
        "reads_revision",
        "revision_checks",
        "revisions_of_requirement",
        "shown_result",
        // The revisions the caller reads whose deliverable changed since they were submitted.
        "stale_revisions",
      ],
      // Audit lot 2b: the owner of the project or a deployment administrator passes it on; the
      // list answers with the caller's own projects, or with every project by name and owner
      // for a deployment administrator.
      // Audit lot 4: the passages of a note a run examined, recorded by one of ours who proposes
      // its inventory (require_note_checker); their count, for whoever reads the note.
      noteCoverage: ["note_coverage", "record_note_examined"],
      lateReviewCode: ["record_return_code"],
      // The checks of an entry's calculation notes by displayed state: those the caller reads
      // (reads_check), each as shown_result displays it to that caller.
      registerChecks: ["entry_check_states"],
      repliesSent: ["record_replies_sent"],
      // Audit lot 4b: the return that holds each named remark (identifiers, for a project member), and whether a
      // named file is the return of a document code (a yes or a no).
      fileReturns: ["remark_returns", "file_returns_code"],
      // Audit lot 5: corrections of a contract piece or of a work package, by an administrator or
      // a change manager who reads every work package (require_role, require_full_access); the
      // parties a corrected kind would newly show the piece to, told to those same accounts.
      pieceCorrections: [
        "correct_piece_kind",
        "correct_work_package_trade",
        "kind_exposure",
        "replace_piece",
        "unlink_document_work_package",
      ],
      // Audit lot 5: the check of a table finding decided on a validated requirement, for a
      // producer who reads every work package; create_check and enter_check_input, called as the
      // caller, test the role and the scope again.
      findingCheck: ["create_check_from_finding"],
      // The changes of owner, for the accounts that read every work package of the project.
      ownership: ["project_owner_changes", "transfer_project_ownership", "transferable_projects"],
      // R35: an administrator or change manager of ours with every work package; a remark link,
      // one of ours with the remark and the change order in scope.
      changeOrders: [
        "link_change_order_remark",
        "record_change_order_status",
        "register_change_order",
      ],
      // R37: one of ours (full or limited) with a role that works on remarks and the remark in
      // scope; the project's default due date, an administrator or change manager with every
      // package. Every act needs a signed-in person (trigger require_person_act).
      followUp: ["assign_remark", "record_remark_status", "set_remark_due", "set_remark_due_rule"],
      // R37a: the same accounts, on a remark of a return of an entry that is not a drawing.
      novelty: ["decide_remark_novelty"],
      // R37b: remarks put in a theme one by one through R37's follower rule; a theme renamed or
      // turned into a checklist item by one who follows one of its remarks; the project manager by
      // the owner or an administrator; marks by a checker at verification.
      recurring: [
        "assign_remark_theme",
        "create_checklist_item",
        "mark_checklist_item",
        "rename_remark_theme",
        "set_checklist_item_active",
        "set_project_manager",
        "theme_has_remarks",
        "unassign_remark_theme",
      ],
      // R38: one of ours (not external) with a change manager or approver role, both sides of the
      // item in scope and every cited piece readable for its content; one side for its status,
      // due date and links; the set of items it reads; flags over every citation of those items.
      interfaces: [
        "create_interface_item",
        "decide_interface_item",
        "interface_flags",
        "link_interface_item",
        "mark_interface_examined",
        "propose_interface_item",
        "readable_interface_items",
        "set_interface_due",
        "set_interface_status",
      ],
      // R141: one of ours (not external) with a change manager or approver role, the decision's
      // minutes readable and dated, its package in scope; the set of decisions it reads.
      siteDecisions: [
        "create_site_decision",
        "decide_site_decision",
        "mark_site_decision_examined",
        "propose_site_decision",
        "readable_site_decisions",
        "set_site_decision_due",
        "set_site_decision_status",
      ],
      // R39: an internal account with the change manager role, the entries it reads, both ends of
      // a prerequisite read (one refusal for all); the delays by a full account; the waiting
      // counts for internal accounts over every prerequisite; the list import keeps the entry
      // insert rules.
      ranking: [
        "add_prerequisite",
        "import_register_list",
        "register_waiting",
        "set_needed_by",
        "set_project_duration",
        "withdraw_prerequisite",
      ],
      // R40: calibrated durations computed over every row for internal accounts (observations
      // filtered by the entries the reader reads), the writes of a manager or an entry's steerer,
      // and the remark due dates frozen and proposed for the remarks the reader reads.
      calibration: [
        "accept_due_proposal",
        "confirm_remark_due",
        "duration_observations",
        "freeze_exported_due",
        "remark_rule_due",
        "resolved_durations",
        "set_calibration_setting",
        "set_duration_override",
      ],
      // R41: the windows of the steering view, by a manager with full access.
      steering: ["set_steering_setting"],
      // A bug report sent to the project: begun by an administrator of the report's project, its
      // answer recorded by the account that began it (bug-report-send.test.ts).
      bugSend: ["begin_bug_report_send", "end_bug_report_send"],
      // R43: a contract piece's number by an administrator or change manager; the kinds a
      // requirement concerns by a validation role on a requirement in scope; the preset question
      // on an entry the caller reads, an external account's only from its own order.
      assistant: ["assistant_preset", "record_piece_reference", "set_requirement_concern"],
      // Membership, ownership or the readable subject row.
      member: [
        "deliverable_digest",
        "has_role",
        "is_member",
        "my_roles",
        "owns_project",
        "project_members",
        "report_bug",
        "send_feedback",
        "send_fire_detection_feedback",
        "send_item_feedback",
        // R100: an item of the electrical loads reconciliation the caller reads.
        "send_loads_feedback",
        // R100, part 2: an item of the control points reconciliation the caller reads.
        "send_points_feedback",
        "send_sprinkler_feedback",
      ],
      // The caller's own access, called by the policies.
      predicate: [
        "access_level",
        "can_read_document",
        "can_read_entry",
        "can_read_intake",
        "can_read_object",
        // R143: whether our latest decision refuses an added entry, read by register_entry_state.
        "entry_refused",
        "external_projects",
        "external_remarks",
        "follows_remark",
        "may_import",
        "readable_replies",
        "reads_reply",
        // R100, part 2: the policy of the points lists' readings.
        "reads_points_reading",
        "external_return_entries",
        "external_returns",
        "full_projects",
        "in_scope",
        "is_external_account",
        "limited_fragments",
        "limited_projects",
        "member_projects",
        "my_listed_work_packages",
        "my_parties",
        "my_party",
        "my_work_packages",
        // The owner's read policies, as a set (owns_project per row was too slow).
        "owned_projects",
        "readable_documents",
        "readable_entries",
      ],
      // Audit of 1.2, bug 3: an external account's own readable pieces in force now, no date.
      externalBaseline: ["external_pieces_in_force"],
      // Trades per account: a deployment administrator sets an account's domains; the caller's
      // own effective scope; each member's domains, for a full account of the project.
      accountTrades: ["member_domains", "my_access", "set_account_domains"],
      // 1.7, the contract baseline review: a full-access member with a role of the project
      // (review_actor), the run's own lease for advancing it; a decision through the caller's own
      // validated requirement version; prices by a deployment administrator only.
      baselineReview: [
        "cancel_baseline_review",
        "claim_review_lease",
        "extend_baseline_review",
        "match_piece_list_line",
        "record_model_price",
        "record_piece_list",
        "release_review_lease",
        "start_baseline_review",
        "triage_baseline_finding",
      ],
      // 1.8, the tender file: the owner, an administrator with full access, or an internal
      // member with full access named one by one (account_reads_tender); a writer is one of
      // them with a role that imports; the owner or an administrator names the readers.
      tenderFile: [
        // R89b: the sampled audit of the tender file's findings, by an administrator or a
        // regulatory officer who reads the tender file (audits_tender); every refusal is told in
        // the words of an identifier that does not exist.
        "audits_tender",
        // R90: a call of a run of the offer items proposal, claimed by a writer of the tender
        // file; the setting, the run, its model and its cap are checked here, under a lock.
        "claim_tender_item_call",
        // R91: a call of the comparison of a quote, claimed by a writer of the tender file for
        // a quote linked to an equipment line, under a prompt version of the catalog; the
        // insert is refused by the setting's trigger while the setting is off.
        "claim_tender_quote_call",
        "create_tender_sampled_audit",
        // R90: a person validates or rejects an item (require_tender_writer); the row is theirs.
        "decide_tender_item",
        "end_tender_item_run",
        "grant_tender_reader",
        "import_tender_piece",
        "names_tender_readers",
        "reads_tender",
        // R88: a reading of the pricing coverage, by a writer of the tender file; each finding
        // is checked against the rows and the pieces in force it cites.
        "record_tender_coverage",
        // R90: an item a writer of the tender file enters, its fate, and what a model call
        // returned: the passage is looked for in the fragment the call was claimed for.
        "record_tender_item",
        "record_tender_item_fate",
        "record_tender_item_scan",
        // R87: a decision on a pair and a reading of the comparison, by a writer of the tender
        // file (require_tender_writer); the reading works out the state of each pair itself.
        "record_tender_pair",
        // R91: the reference priced for an equipment line, by a writer of the tender file of
        // the line's project; a line of another project is refused as one that does not exist.
        "record_tender_priced_reference",
        // R91: what a claimed call returned, by the account that claimed it, once; every row is
        // checked again by a trigger, and the reading of the pass is written by the database.
        "record_tender_quote_comparison",
        // R91: the reference and the dates of a quote, by a writer of the tender file; a
        // reference that holds an amount is refused.
        "record_tender_quote_detail",
        "record_tender_reading",
        "record_tender_sampled_audit_verdict",
        "record_tender_standing",
        // R91: a quote linked to an equipment line of its project, or the link taken away, by a
        // writer of the tender file.
        "set_tender_quote_line",
        // R90: a run starts only while the deployment's setting is on, by a writer, with a cap
        // no higher than what the database counts as left to examine.
        "start_tender_item_run",
        // R90: who entered or decided an item, for the accounts that read the tender file.
        "tender_item_people",
        "tender_projects",
        "tender_readers",
        "tender_sampled_audit_report",
        // R137: the files the caller sent through the API for the tender file, read by that
        // caller alone while they write it; never from an API session.
        "tender_uploads_waiting",
        // R89: the status of a finding, by a writer of the tender file, on a finding of the
        // latest reading of its pass; a question only on a finding that cites the contract side.
        "triage_tender_finding",
        "withdraw_tender_reader",
        "writes_tender",
      ],
      // 1.9, R94: questions to the project manager. One of our accounts (full, or limited within
      // every package the question names) with a role that raises them (pm_question_actor) raises,
      // records states and marks an answer; an administrator or a change manager links a change
      // order and maps the sheet. The readers return only what pm_question_readable lets through;
      // a design office reads the two dates of its own relayed questions only (pm_relay_states).
      pmQuestions: [
        "link_pm_question_change_order",
        "mark_pm_answer_contract",
        "pm_question_actor",
        "pm_question_has_change_order",
        "pm_question_readable",
        "pm_relay_states",
        "pm_source_readable",
        "pm_waiting_entries",
        "raise_pm_question",
        "record_pm_question_state",
        "save_pm_question_sheet_template",
      ],
      // 1.9, R96: a note's inventory carried over to its next index. Each starts from
      // require_note_checker of the new note (our producer or checker, in scope) and
      // require_scope_of on the previous note; setting a check up again also requires a producer.
      noteCarry: [
        "carry_note_items",
        "note_carry_checks",
        "note_carry_sources",
        "record_note_carry_word",
        "set_up_carried_check",
      ],
      // 1.9, R99: the project's reviewers and the reviewer of a returned file are kept by an
      // administrator or a change manager of a full-access project (keeps_reviewers); the first
      // naming, at the import, is attach_review_return's (the importer's act).
      reviewers: ["keep_reviewer", "keeps_reviewers", "name_file_reviewer", "start_reviewer_codes"],
      // 1.9, R101: the form's mapping is kept by an administrator or a change manager of ours
      // (require_role, require_approval_form_actor); a datasheet's request and lines by the roles
      // that compare datasheets, within the datasheet's scope (require_scope_of on the document,
      // its entry and the row); the count of unread lines checks the document's scope.
      approvalForm: [
        "approval_form_lines_unread",
        "decide_approval_form_line",
        "save_approval_form_request",
        "save_approval_form_template",
      ],
      // 1.9, R103: the archive of a project is asked for and each part downloaded by its current
      // owner or a deployment administrator (require_project_archiver), checked again at each
      // part, an active account only.
      projectArchive: [
        "project_archive_part",
        "project_archive_results",
        "project_archive_revision_checks",
        "request_project_archive",
      ],
      // 1.9, R104: the snag list of the handover. Our accounts read a snag (snag_readable: full
      // access, or limited and the snag's package one of their own); our roles that deal with
      // documents assign it and record its states (snag_actor), an assignee who reads the
      // package (snag_assignable); a full-access administrator or change manager maps, imports
      // and writes back the sheet (snag_importer).
      snags: [
        "assign_snag",
        "record_snag_list",
        "record_snag_state",
        "save_snag_sheet_mapping",
        "snag_may_import",
        "snag_readable",
        "snag_rows",
        "snag_sheet_writeback",
      ],
      // R105: the projects whose settings a new project may take (the caller holds the
      // administrator role there), and the copy into the caller's own project still without a
      // document.
      projectSettings: ["copy_project_settings", "settings_source_projects"],
      // Deployment-wide, or no project data.
      deployment: [
        "claim_totp_code",
        "decide_validation",
        "displayed_check_state",
        "is_deployment_admin",
        // The mail server screen: a deployment administrator's (docs/DEPLOY.md).
        "mail_settings_status",
        "model_settings_status",
        "no_gap_hidden",
        "record_account_action",
        "record_licence_declaration",
        "reference_settings",
        // Whether a later version of a rule is the one in service: the catalog only.
        "rule_superseded",
        "save_mail_settings",
        "save_model_settings",
        // The operator's second-factor setting: a boolean, the same for everyone.
        "second_factor_required",
        "set_reference_settings",
        // R90: whether the text of a tender piece may go to the model: set by a deployment
        // administrator, a boolean the same for everyone.
        "set_tender_model_setting",
        "subject_status",
        "tender_model_enabled",
        // The update button: a deployment administrator's request, and the latest request's
        // outcome for a deployment administrator only (docs/DEPLOY.md).
        "request_upgrade",
        "upgrade_status",
        // R115: the search switches, booleans the same for everyone, set by a deployment
        // administrator, and the glossary of generic trade terms the same administrator edits.
        "add_search_glossary_term",
        "retire_search_glossary_term",
        "search_arms",
        "set_search_arm",
        // R116: the counts of the questions per passage, a deployment administrator's.
        "reverse_question_coverage",
        // R119: the API's switch, a boolean the same for everyone, set by a deployment
        // administrator; a person's own tokens (every token for that administrator); and the
        // liveness of an API session's token, which require_aal2 itself calls.
        "api_enabled",
        // R120: whether an API session's token reaches a project (true outside the API).
        "api_reaches",
        // R121: whether an API session's token holds the scope `analyse`.
        "api_session_analyses",
        "api_session_live",
        // Whether a person's session still exists in Auth, which require_aal2 itself calls.
        "session_live",
        "api_tokens",
        "create_api_token",
        "revoke_api_token",
        "set_api_enabled",
        // R123: the API's limits (two integers, the same for everyone), set by a deployment
        // administrator; a call's start, written under an API session's own token; and the
        // calls a person reads (every call for that administrator).
        "api_call_begin",
        "api_calls",
        "api_limits",
        "set_api_limits",
        // R125-R126: upload batches. The limits of a batch (two numbers, the same for everyone),
        // set by a deployment administrator; opening, parts, closing and slices under the
        // importer's role (require_importer) on the caller's own batch; a batch's files, read by
        // the person who opened it.
        "close_upload_file",
        "open_upload_batch",
        "record_upload_part",
        "set_upload_limits",
        "stage_upload_slice",
        "upload_batch_files",
        "upload_limits",
        "upload_part_expected",
        // R127: uploads through the API, a boolean the same for everyone set by a deployment
        // administrator, and whether an API session's token holds the scope `upload`, which
        // require_aal2 calls.
        "api_session_uploads",
        "set_upload_api_enabled",
        "upload_api_enabled",
        // R137: tender uploads through the API, a boolean the same for everyone set by a
        // deployment administrator, and whether an API session's token holds the scope
        // `tender_upload` while uploads and tender uploads are on.
        "api_session_tender_uploads",
        "set_tender_upload_api_enabled",
        "tender_upload_api_enabled",
        // Whether the members, and not only the deployment's administrators, may hold API tokens:
        // a boolean the same for everyone, set by a deployment administrator.
        "api_members_allowed",
        "set_api_members_allowed",
        // A batch's counts and gaps, read by the person who sent it or a member with full access
        // (as the staged rows); and whether the caller may still act on their own batch.
        "upload_batch_open",
        "upload_batch_summary",
        // R129: a person's upload limits a day and a token's parts at once, numbers the same for
        // everyone, set by a deployment administrator.
        "set_upload_person_limits",
        "upload_person_limits",
        // R131: counts of the kinds proposed at intake against those confirmed, for a project's
        // member with full access, or over the deployment for its administrators.
        "intake_agreement",
        // R133: naming patterns, read by every signed-in member (the deployment's naming, not a
        // project's), proposed to and decided by a deployment administrator.
        "classification_pattern_proposals",
        "classification_patterns",
        "refuse_classification_pattern",
        "validate_classification_pattern",
        "withdraw_classification_pattern",
        // R134: labels of `other` grouped for a deployment administrator; proposals made again
        // recorded by a project's importer (require_importer), for files of that project.
        "other_label_groups",
        "record_reproposals",
        // R136: the anonymised report, prepared, sent and listed by a deployment administrator
        // (require_report_admin), never from an API session.
        "begin_classification_report_send",
        "classification_reports_sent",
        "end_classification_report_send",
      ],
    };
    const exposed = sql(`select p.proname from pg_proc p join pg_namespace n
      on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'execute') order by 1`).split("\n");
    expect(exposed).toEqual(Object.values(reviewed).flat().sort());
  });

  it("leaves the text of the tender file out of every model call until a setting says otherwise", () => {
    // R90: the migrations insert no row of the setting, and no row reads as off.
    expect(sql("select count(*) from public.tender_model_setting")).toBe("0");
    expect(sql("select public.tender_model_on()")).toBe("f");
  });

  it("reads every table through its policies and every view as the caller", () => {
    expect(
      sql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`),
    ).toBe("");
    expect(
      sql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'v'
             and not coalesce('security_invoker=true' = any (c.reloptions), false)`),
    ).toBe("");
  });
});
