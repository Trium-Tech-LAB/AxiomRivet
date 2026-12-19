import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { beforeAll, describe, expect, it } from "vitest";
import { vectorCandidates } from "@/lib/search/hybrid.server";
import {
  type AccessProject,
  accessProject,
  addExternal,
  ok,
  piece,
  readList,
  TERM,
} from "./access-setup";
import { anonClient, DB_URL, type Db, digest, newUser, ownerSql, serviceClient } from "./helpers";
import { event, importReturn, must, newEntry } from "./register-setup";
import { hashEmbedder } from "./search-helpers";

// R11: what each kind of account reads and writes (design, section 4). One fabricated project
// with packages A, B and C; DO1 is a design office scoped to A, DO2 one scoped to B.

const PERMISSION_DENIED = "42501";
const PARTY_RULE = "AR030";
const SHARE_RULE = "AR031";
const CONFIRM = "AR032";

let t: AccessProject & { a2Comments: string[] };

beforeAll(async () => {
  const project = await accessProject();
  const a2 = await must(
    project.owner.db.from("comment").select("id").eq("document_id", project.returns.a2),
  );
  t = { ...project, a2Comments: a2.map((c) => c.id) };
}, 300_000);

const sorted = (xs: (string | null | undefined)[]) => [...xs].map(String).sort();

/** The rows of a table or view `db` reads: none when the table is not granted at all. */
async function rows(db: Db, relation: string): Promise<Record<string, unknown>[]> {
  // biome-ignore lint/suspicious/noExplicitAny: every relation of the catalog, by name.
  const { data, error } = await (db as any).from(relation).select("*");
  if (error?.code === PERMISSION_DENIED) return [];
  if (error) throw new Error(`${relation}: ${error.message}`);
  return data;
}

// How each relation's rows are named in the expectations.
const KEY: Record<string, (r: Record<string, unknown>) => unknown> = {
  party_member: (r) => r.user_id,
  member_work_package: (r) => r.work_package_id,
  document_work_package: (r) => r.document_id,
  fragment: (r) => r.document_id,
  live_fragment: (r) => r.document_id,
  register_index_event: (r) => r.entry_id,
  register_entry_state: (r) => r.entry_id,
  review_return: (r) => r.document_id,
  review_return_state: (r) => r.document_id,
  remark_sort_state: (r) => r.comment_id,
};

/**
 * What DO1 reads, relation by relation: every table under row-level security and every view of
 * the schema has a line, so a new one fails here until its line says what an external account
 * reads of it. Ids, not counts.
 */
const seededGlossary = () =>
  ownerSql("select id from public.search_glossary_term where created_by is null").split("\n");

/** The rows compared, for a relation other test files write to at the same time. */
const COMPARED: Record<string, (r: Record<string, unknown>, seeded: Set<string>) => boolean> = {
  search_glossary_term: (r, seeded) => seeded.has(String(r.id)),
  search_glossary_retirement: (r, seeded) => seeded.has(String(r.term_id)),
};

function do1Expected(): Record<string, string[]> {
  const { projectId, parties, do1, wp, docs, entries } = t;
  const none = [
    "account_action",
    // Trades per account: an external account takes no domain, so reads no row of its own.
    "account_domain",
    "account_domain_change",
    // R119: the API's switch and tokens, read through no policy, only by their functions.
    "api_member_setting",
    "api_setting",
    "api_token",
    "api_token_revocation",
    // R123: the API's call log and limits, read only through their functions.
    "api_call",
    "api_call_end",
    "api_call_model",
    "api_limit",
    "assessment",
    // R43: an external account asks no free question; its preset answers are its own (none here).
    "assistant_exchange",
    "audit_event",
    "baseline_entry",
    // 1.7: a baseline review reads the whole baseline, so only a full-access member reads a run,
    // its findings, its triage and the CCAP's list; no external account.
    "baseline_finding",
    "baseline_finding_source",
    "baseline_finding_triage",
    "baseline_review",
    "baseline_review_document",
    "baseline_review_lease",
    "baseline_review_package",
    "baseline_review_reading",
    "baseline_review_step",
    "bug_report",
    // What a project's administrator sent of a bug report to the project (bug-report-send.test.ts).
    "bug_report_send_outcome",
    "bug_report_sent",
    // R35: an external account reads no change order, status or remark link.
    "change_order",
    "change_order_remark",
    "change_order_status_entry",
    "check_input",
    "check_result",
    "check_revalidation",
    "citation",
    "comment_ocr",
    // R22: an external account reads no datasheet comparison (datasheet.test.ts).
    "datasheet_comparison",
    // R28: nor a fire-safety marking of a datasheet (datasheet.test.ts).
    "datasheet_fire_safety",
    "datasheet_row",
    "deliverable",
    "deployment_admin_grant",
    "derogation",
    "document_share",
    // The server's own tables of stamps and receipts: no account has a grant on them
    // (server-written-rows.test.ts).
    "exchange_stamp",
    "stored_file",
    // Audit lot 3: nor a signed acknowledgement of a revision (masked-results.test.ts).
    "fire_safety_acknowledgement",
    // Audit lot 4: the passages of its own notes a run examined (note-inventory.test.ts), none
    // in this fixture.
    "note_examination",
    "note_fragment_examined",
    "review_return_code",
    // Audit lot 2b: nor a change of owner (ownership-transfer.test.ts).
    "project_owner_change",
    // Audit lot 5: nor a correction of a piece or of a work package (piece-corrections.test.ts).
    "baseline_finding_check",
    "document_work_package_unlink",
    "piece_kind_correction",
    "work_package_trade_change",
    // R12a: an external account reads no link, flag or impact decision; the kept impacts of its
    // packages in its scope only (linked-documents.test.ts), none in this fixture.
    "entry_flag",
    "entry_flag_clearance",
    "entry_link",
    "entry_link_withdrawal",
    // R22b: the equipment list, read by our accounts only (equipment.test.ts).
    "equipment",
    "equipment_flag",
    "equipment_flag_clearance",
    "equipment_line",
    "equipment_placement",
    // R98: the supply dates of the equipment, likewise (supplies.test.ts).
    "equipment_supply",
    "points_reading",
    "points_row",
    // R99: the reviewers and the reviewer of each file, read by our accounts only.
    "reviewer",
    "reviewer_version",
    "review_file_reviewer",
    "review_file_reviewer_state",
    "reviewer_state",
    // R101: the approval request form of a datasheet, ours only.
    "approval_form_template",
    "approval_form_request",
    "approval_form_line",
    // R103: the archives of a project, read by its owner and a deployment administrator only.
    "project_archive",
    "project_archive_download",
    // R104: the snag list of the handover, ours only; this fixture imports none (snags.test.ts).
    "snag_sheet_mapping",
    "snag_list",
    "snag",
    "snag_line",
    "snag_assignment",
    "snag_state",
    "feedback",
    "feedback_triage",
    "checklist_item",
    "checklist_item_state",
    "checklist_tick",
    // R143: additions, our decisions and the server's readings, read by our accounts only; the
    // office reads its own through functions (design-office-additions.test.ts).
    "arrival_analysis",
    "arrival_attempt",
    "arrival_finding",
    "arrival_setting",
    "deposit_reading",
    "register_entry_addition",
    "register_entry_addition_current",
    "register_entry_code_refusal",
    "register_entry_decision",
    // R12: rows of the entries its party produces; this fixture has none (design-office.test.ts).
    "index_file",
    "index_remark",
    "index_remark_link",
    "index_remark_reply",
    "intake_file",
    // R38: the interface register, never read by an external account.
    "interface_citation",
    "interface_due",
    "interface_due_current",
    "interface_item",
    "interface_item_current",
    "interface_item_version",
    "interface_link",
    "interface_link_current",
    "interface_scan",
    "interface_status",
    "interface_status_current",
    // R141: the decisions of site meetings, never read by an external account.
    "site_decision",
    "site_decision_citation",
    "site_decision_current",
    "site_decision_due",
    "site_decision_due_current",
    "site_decision_scan",
    "site_decision_status",
    "site_decision_status_current",
    "site_decision_version",
    // R39: prerequisites, needed-by dates and the project's delays, never read by an external
    // account.
    "project_duration_current",
    "project_duration_value",
    "register_needed_by",
    "register_needed_by_current",
    "register_prerequisite",
    "register_prerequisite_in_force",
    "register_prerequisite_withdrawal",
    // R40: the calibration's settings and the overrides of people.
    "calibration_setting",
    "duration_override",
    // R41: the windows of the steering view.
    "steering_setting",
    // R31: read through no policy at all (no grant), only by its functions.
    "invitation",
    // R42: the days a digest was sent, claimed by the digest command alone (no grant).
    "digest_sent",
    // R97: the event e-mails' outbox and records, the mail-events command's alone (no grant).
    "mail_batch",
    "mail_batch_failure",
    "mail_delivery",
    "mail_event",
    "mail_event_handled",
    // R17: reference texts and the deployment's licence; this fixture holds none.
    "licence_declaration",
    // Pending links of imports: never read by an external party (import-external.test.ts).
    "link_request",
    // R22a: rejected suggestions, read as R12a's links (link-suggestions.test.ts).
    "link_suggestion_rejection",
    // The mail server screen: read through its functions only, by a deployment administrator.
    "mail_settings",
    "mail_settings_secret",
    "model_call",
    // The price a deployment administrator recorded for a model, for the review's quote.
    "model_price",
    "model_settings",
    "model_settings_secret",
    // R19: a note's inventory; a design office reads its own notes' items through note_items only.
    "note_item",
    "note_item_outcome",
    // R13: the orders to its party, their packages, acknowledgements and clause decisions; this
    // fixture sends none (orders.test.ts). A piece's revision: never read by an external party.
    // R142: pairings of a deliverable's passages, made and read by our party only
    // (deliverable-pairing.test.ts).
    "pairing_candidate",
    "pairing_decision",
    "pairing_proposal",
    "party_order",
    "party_order_ack",
    "party_order_clause",
    "party_order_entry",
    "party_order_piece",
    // R32: each person reads their own preferences only; DO1 has saved none.
    "person_preference",
    "piece_list",
    "piece_list_line",
    "piece_list_match",
    "piece_revision",
    "precedence_order",
    "precedence_rank",
    "project_manager_current",
    "project_manager_label",
    // R18: precedence between reference texts and the contract, read by full internal accounts only.
    "precedence_decision",
    "precedence_group",
    "precedence_member",
    // R14: the questions with its party and their answers and closings; this fixture asks none
    // (questions.test.ts).
    "question",
    "question_event",
    "project_member",
    "reference_clause",
    // R36: the edition of a reference recorded for a project, read by full internal accounts.
    "reference_edition",
    "reference_setting",
    "register_entry_party",
    "register_pin",
    "register_status_record",
    // R37: the follow-up of our remarks, read by internal accounts only.
    "remark_assignment",
    "remark_due",
    "remark_due_rule",
    "remark_impact",
    // R37a: a person's decision on a remark proposed as new on an unchanged passage.
    "remark_novelty",
    "remark_sort",
    "remark_status",
    // R37b: themes, their remarks and the project manager's label, read by internal accounts;
    // the checklist, published to internal accounts only; its marks, with the entry.
    "remark_theme",
    "remark_theme_assignment",
    "remark_theme_current",
    "remark_theme_latest_name",
    "remark_theme_member",
    "remark_theme_name",
    "reply",
    "reply_link",
    // Audit lot 4b: the routing of remarks to returns reads submissions, which no external reads.
    "return_remark",
    "return_remark_count",
    "reply_sheet_template",
    // R12b: the returns of the entries its party produces, never our remarks not accepted; this
    // fixture returns none (refusals.test.ts).
    "refusal",
    "refusal_withdrawal",
    "requirement",
    "requirement_class",
    // Audit lot 3: nor the mark of a fire safety requirement (fire-safety-requirement.test.ts).
    "requirement_fire_safety",
    "requirement_scan",
    "requirement_version",
    "review_code_meaning",
    "review_sheet_mapping",
    "revision",
    "revision_transition",
    "rework_package",
    "rework_package_impact",
    "rework_package_remark",
    "rule_check",
    "sampled_audit",
    "sampled_audit_item",
    "sampled_audit_stratum",
    "sampled_audit_verdict",
    // The operator's second-factor setting: no account reads the table (second_factor_required).
    // R116: the questions per passage of the fragments it reads (none written here), and their
    // calls, a deployment administrator's (reverse-questions.test.ts).
    "reverse_question",
    "reverse_question_call",
    "reverse_question_call_end",
    "reverse_question_call_fragment",
    "reverse_question_none",
    // R115: the deployment's search switches, a deployment administrator's.
    "search_arm_setting",
    "second_factor_setting",
    // The setup link of a new server: read through no policy at all, only by its functions.
    "setup_link",
    // R27: smoke zones, read by our accounts only (smoke-control.test.ts).
    "smoke_zone",
    // The update button's requests and outcomes: read through no policy at all, only by
    // upgrade_status() for a deployment administrator (upgrade-request.test.ts).
    "upgrade_outcome",
    "upgrade_request",
    // R54: emergency lighting zones, read by our accounts only (emergency-lighting.test.ts).
    "lighting_zone",
    // R61: rows of the correspondence table, read by our accounts only (fire-detection.test.ts).
    "correspondence_row",
    // R68: installations of a sprinkler package, read by our accounts only (sprinkler.test.ts).
    "sprinkler_installation_row",
    "submission",
    // R43: the number of a contract piece and the kinds a requirement concerns; this fixture
    // records none (assistant.test.ts).
    "piece_reference",
    // R94: the questions to the project manager, read by internal accounts only
    // (pm-questions.test.ts).
    "pm_answer_contract",
    "pm_answer_source",
    "pm_question",
    "pm_question_change_order",
    "pm_question_event",
    "pm_question_package",
    "pm_question_sheet_template",
    "requirement_concern",
    // R96: a note's lines carried over to its next index, read by our accounts only
    // (note-carry.test.ts); the deployment's moment of the step, read by no account.
    "note_carry_setting",
    "note_carry_word",
    "note_check_carry",
    "note_item_carry",
    // R21: equipment tags, read by our accounts only (tags.test.ts).
    "tag_occurrence",
    "tag_pattern",
    "tag_reading",
    // R86, R87, R89: the tender file, its comparison with the signed baseline and the statuses of
    // its findings, never read by an external account (tender-file.test.ts,
    // tender-compare.test.ts, tender-register.test.ts).
    // R92b: the exchanges with the assistant that used the offer (tender-assistant.test.ts).
    "tender_assistant_exchange",
    "tender_finding",
    "tender_finding_source",
    "tender_finding_triage",
    "tender_fragment",
    // R90: the offer assumptions register, its runs and the deployment's setting
    // (tender-items.test.ts).
    "tender_item",
    "tender_item_call",
    "tender_item_fate",
    "tender_item_run",
    "tender_item_run_end",
    "tender_item_run_piece",
    "tender_item_scan",
    "tender_item_version",
    "tender_item_version_work_package",
    "tender_model_setting",
    "tender_pair",
    "tender_piece",
    "tender_piece_standing",
    "tender_piece_work_package",
    // R91: the quotes, their links to the equipment lines and their comparisons
    // (tender-quotes.test.ts).
    "tender_priced_reference",
    "tender_quote_call",
    "tender_quote_comparison",
    "tender_quote_detail",
    "tender_quote_line",
    "tender_quote_row",
    "tender_reader",
    "tender_reading",
    "tender_reading_pair",
    // R89b: the sampled audit of the tender file's findings (tender-audit.test.ts).
    "tender_sampled_audit",
    "tender_sampled_audit_item",
    "tender_sampled_audit_stratum",
    "tender_sampled_audit_verdict",
    "thread_link",
    "totp_code_use",
    // R125-R126: upload batches, read only by the person who opened them; an external account
    // stages no contract piece (upload.test.ts).
    // R133: naming patterns of the deployment, read and decided through functions only.
    "classification_pattern",
    "classification_pattern_refusal",
    "classification_pattern_withdrawal",
    // R134: proposals made again, read with their file; the seed has none
    // (classification-reproposals.test.ts).
    "classification_reproposal",
    // R136: the reports sent to the project, read through a function by a deployment
    // administrator only (classification-report.test.ts).
    "classification_report_send_outcome",
    "classification_report_sent",
    "upload_batch",
    "upload_batch_end",
    "upload_batch_purge",
    "upload_file",
    "upload_file_end",
    "upload_file_staged",
    "upload_limit",
    "upload_part",
    "upload_person_limit",
    "upload_setting",
    // R137: the tender uploads switch, read through a function; R138: a deposit made from a file
    // sent through the API, read by the office that made it (upload-targets.test.ts).
    "tender_upload_setting",
    "upload_file_deposit",
    "validation_decision",
    "validation_subject",
    "validator_grant",
    // Views.
    "current_assessment",
    "current_check_input",
    "current_feedback_triage",
    "current_pairing_decision",
    "current_requirement",
    "current_sampled_audit_verdict",
    "current_validation",
    "displayed_check_result",
    "requirement_decision",
    "revision_stage",
  ];
  return {
    ...Object.fromEntries(none.map((r) => [r, []])),
    // R115: generic trade words, read by every signed-in account. Only the seeded pairs are
    // compared: other test files add and retire pairs of their own meanwhile.
    search_glossary_term: sorted(seededGlossary()),
    search_glossary_retirement: [],
    project: [projectId],
    party: sorted([parties.internal, parties.X]),
    party_member: [do1.userId],
    member_work_package: [wp.A],
    work_package: [wp.A],
    document: sorted([docs.cctpA, docs.drawingA, t.returns.a2]),
    document_work_package: sorted([docs.cctpA, docs.drawingA]),
    // R15: the remarks of its entry's return, as fragments of phase `review`.
    fragment: sorted([docs.cctpA, ...t.a2Comments.map(() => t.returns.a2)]),
    // The fragments without parts (migration 20270211103500): none is cut here, so the same.
    live_fragment: sorted([docs.cctpA, ...t.a2Comments.map(() => t.returns.a2)]),
    register_entry: sorted([entries.entryA, entries.entryA2]),
    register_index_event: [entries.entryA],
    register_entry_state: sorted([entries.entryA, entries.entryA2]),
    // The client's return of its own entry A2, and its remarks; never our sort of them.
    review_return: [t.returns.a2],
    // R99: the same return with its code; no reviewer and no meaning (neither is read by DO1).
    review_return_state: [t.returns.a2],
    comment: sorted(t.a2Comments),
    remark_sort_state: sorted(t.a2Comments),
  };
}

describe("an external account (DO1, scoped to A)", () => {
  it("reads exactly its scope in every table and view", async () => {
    const relations = ownerSql(`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and (c.relkind = 'v' or (c.relkind = 'r' and c.relrowsecurity))
      order by 1`).split("\n");
    const expected = do1Expected();
    expect(Object.keys(expected).sort()).toEqual(relations);
    const seeded = new Set(seededGlossary());
    for (const relation of relations) {
      const key = KEY[relation] ?? ((r: Record<string, unknown>) => r.id);
      const compared = COMPARED[relation];
      const read = await rows(t.do1.db, relation);
      const got = sorted(
        (compared ? read.filter((r) => compared(r, seeded)) : read).map((r) => key(r) as string),
      );
      expect({ relation, got }).toEqual({ relation, got: expected[relation] });
    }
  });

  it("reads through the functions only its own party, and is refused the dashboard", async () => {
    const members = await must(t.do1.db.rpc("project_members", { p_project_id: t.projectId }));
    expect(members.map((m) => m.email)).toEqual([t.do1.email]);
    const parties = await must(t.do1.db.rpc("party_members", { p_project_id: t.projectId }));
    expect(parties.map((m) => m.user_id)).toEqual([t.do1.userId]);
    const access = await must(t.do1.db.rpc("my_access", { p_project_id: t.projectId }));
    expect(access).toEqual([
      {
        party_id: t.parties.X,
        party_kind: "external_design_office",
        scope_all: false,
        work_package_ids: [t.wp.A],
      },
    ]);
    for (const fn of ["dashboard_counts", "dashboard_items"] as const)
      expect((await t.do1.db.rpc(fn, { p_project_id: t.projectId })).error?.code).toBe(
        PERMISSION_DENIED,
      );
    // D5: the pieces it reads in force as recorded now, never a date nor a baseline row; the
    // same whatever date is asked (audit of 1.2, bug 3).
    for (const on of [undefined, "2001-01-01", "2099-01-01"]) {
      const rows = await must(
        t.do1.db.rpc("baseline_in_force", {
          p_project_id: t.projectId,
          ...(on && { p_effective_on: on }),
        }),
      );
      expect(sorted(rows.map((r) => r.document_id))).toEqual(
        sorted([t.docs.cctpA, t.docs.drawingA]),
      );
      expect(rows.every((r) => r.effective_on === null && r.entry_id === null)).toBe(true);
    }
    expect(await must(t.do1.db.rpc("checks_as_of", { p_project_id: t.projectId }))).toEqual([]);
    expect(await must(t.do1.db.rpc("requirements_as_of", { p_project_id: t.projectId }))).toEqual(
      [],
    );
    // D7: a validation status, never the decision rows.
    const status = await t.do1.db.rpc("subject_status", {
      p_kind: "feature",
      p_key: "piece_classification",
      p_version: 1,
    });
    expect(status.error).toBeNull();
    expect((await t.do1.db.rpc("party_read_list", { p_party_id: t.parties.X })).error?.code).toBe(
      PERMISSION_DENIED,
    );
  });

  it("cannot check, approve or record any index event, nor take a role", async () => {
    for (const kind of ["drafted", "verified", "approved", "deposited"] as const)
      expect((await event(t.do1.db, t.entries.entryA, kind, { index: "B" })).error?.code).toBe(
        PERMISSION_DENIED,
      );
    for (const fn of ["check_revision", "approve_revision"] as const)
      expect(
        (
          await t.do1.db.rpc(fn, {
            p_revision_id: randomUUID(),
            p_action: "validate",
            p_reason: "",
            p_content_digest: digest(),
          })
        ).error?.code,
      ).toBe(PERMISSION_DENIED);
    expect(
      (await t.do1.db.rpc("create_deliverable", { p_project_id: t.projectId, p_title: "x" })).error
        ?.code,
    ).toBe(PERMISSION_DENIED);
    const grant = await t.owner.db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: t.do1.email,
      p_role: "producer",
    });
    expect(grant.error?.code).toBe(PARTY_RULE);
  });

  it("cannot create a project nor receive a deployment right", async () => {
    const insert = await t.do1.db.from("project").insert({ name: "Mine" }).select().single();
    // Refused by the trigger that settles the owner's kind, before the policy is asked.
    expect(insert.error?.code).toBe(PARTY_RULE);
    expect(() =>
      ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
        granted_by_name) values ('${t.do1.userId}', 'grant', 'X', 'Operator')`),
    ).toThrow(/an account of an external party holds no deployment right/);
    expect(() =>
      ownerSql(`insert into public.validator_grant (user_id, action, fire_safety, display_name,
        granted_by_name) values ('${t.do1.userId}', 'grant', false, 'X', 'Operator')`),
    ).toThrow(/an account of an external party holds no deployment right/);
  });

  it("is refused below aal2 on the new helpers and tables", async () => {
    const db = anonClient();
    const signIn = await db.auth.signInWithPassword({
      email: t.do1.email,
      password: t.do1.password,
    });
    expect(signIn.error).toBeNull();
    expect((await db.from("party").select("id")).error?.code).toBe(PERMISSION_DENIED);
    expect((await db.rpc("access_level", { p_project_id: t.projectId })).error?.code).toBe(
      PERMISSION_DENIED,
    );
    expect((await db.rpc("my_access", { p_project_id: t.projectId })).error?.code).toBe(
      PERMISSION_DENIED,
    );
  });
});

describe("the client's returns (maintainer, 2026-12-04)", () => {
  it("reach a design office for the entries it produces only, without our sort or replies", async () => {
    const returns = async (db: Db) =>
      sorted(
        (await must(db.from("review_return").select("document_id"))).map((r) => r.document_id),
      );
    expect(await returns(t.do1.db)).toEqual([t.returns.a2]);
    expect(await returns(t.do2.db)).toEqual([t.returns.b]);
    const remarks = await must(t.do1.db.from("comment").select("id, document_id, original_text"));
    expect(remarks.every((c) => c.document_id === t.returns.a2)).toBe(true);
    expect(remarks.length).toBe(2);
    await must(t.owner.db.rpc("sort_remarks", { p_comment_ids: t.a2Comments, p_action: "rework" }));
    expect(await must(t.do1.db.from("remark_sort").select("id"))).toEqual([]);
    const state = await must(t.do1.db.from("remark_sort_state").select("action"));
    expect(state.every((r) => r.action === "to_sort")).toBe(true);
    // Not shared by hand.
    const share = await t.owner.db.rpc("share_document", {
      p_document_id: t.returns.b,
      p_party_id: t.parties.X,
      p_action: "share",
    });
    expect(share.error?.code).toBe(SHARE_RULE);
  });
});

describe("storage objects and signed URLs", () => {
  let intakePath: string;
  let snapshotPath: string;
  let snapshotA2: string;

  beforeAll(async () => {
    const service = serviceClient();
    const sha = digest();
    intakePath = `${t.projectId}/${sha}`;
    await must(
      service.storage.from("documents").upload(intakePath, new Blob(["staged"]), {
        contentType: "application/pdf",
      }),
    );
    await must(
      service
        .from("intake_file")
        .insert({
          project_id: t.projectId,
          batch_id: randomUUID(),
          ordinal: 0,
          path: "lot-a/piece.pdf",
          file_name: "piece.pdf",
          sha256: sha,
          byte_size: 6,
          work_package_ids: [t.wp.A],
          created_by: t.owner.userId,
          // Out of reach of intake.test.ts, which purges every staged file older than 0 seconds.
          created_at: new Date(Date.now() + 86_400_000).toISOString(),
        })
        .select("id")
        .single(),
    );
    snapshotPath = `${t.projectId}/${digest()}-snapshot-0.png`;
    await must(
      service.storage.from("documents").upload(snapshotPath, new Blob(["png"]), {
        contentType: "image/png",
      }),
    );
    await must(
      service
        .from("comment")
        .insert({
          project_id: t.projectId,
          document_id: t.comment.document_id,
          ordinal: 99,
          anchor: { kind: "bcf", guid: randomUUID() },
          original_text: "Topic on package A.",
          snapshot_path: snapshotPath,
          work_package_id: t.wp.A,
        })
        .select("id")
        .single(),
    );
    // A topic of the client's return on DO1's own entry A2, with its snapshot.
    snapshotA2 = `${t.projectId}/${digest()}-snapshot-1.png`;
    await must(
      service.storage.from("documents").upload(snapshotA2, new Blob(["png"]), {
        contentType: "image/png",
      }),
    );
    await must(
      service
        .from("comment")
        .insert({
          project_id: t.projectId,
          document_id: t.returns.a2,
          ordinal: 99,
          anchor: { kind: "bcf", guid: randomUUID() },
          original_text: "Topic on entry A2.",
          snapshot_path: snapshotA2,
        })
        .select("id")
        .single(),
    );
  });

  const path = (id: string) =>
    ownerSql(`select storage_path from public.document where id = '${id}'`);

  it("lets DO1 read its pieces and nothing else, and refuses its upload", async () => {
    const store = t.do1.db.storage.from("documents");
    expect((await store.download(path(t.docs.cctpA))).error).toBeNull();
    expect((await store.createSignedUrl(path(t.docs.cctpA), 300)).error).toBeNull();
    expect((await store.download(snapshotA2)).error).toBeNull();
    for (const other of [
      path(t.docs.ccapA),
      path(t.docs.dpgfA),
      path(t.docs.cctpB),
      path(t.docs.cctpCommon),
      intakePath,
      snapshotPath,
      `${t.projectId}/${digest()}`,
    ]) {
      expect((await store.download(other)).error).not.toBeNull();
      expect((await store.createSignedUrl(other, 300)).error).not.toBeNull();
    }
    const listed = await must(store.list(t.projectId, { limit: 1000 }));
    expect(sorted(listed.map((o) => `${t.projectId}/${o.name}`))).toEqual(
      sorted([path(t.docs.cctpA), path(t.docs.drawingA), snapshotA2]),
    );
    const upload = await store.upload(`${t.projectId}/${digest()}`, new Blob(["x"]));
    expect(upload.error).not.toBeNull();
  });

  it("lets the limited account read package A and common objects, not B's", async () => {
    const store = t.limited.db.storage.from("documents");
    for (const ok of [path(t.docs.ccapA), path(t.docs.cctpCommon), intakePath, snapshotPath])
      expect({ ok, error: (await store.download(ok)).error }).toEqual({ ok, error: null });
    for (const no of [path(t.docs.cctpB), path(t.docs.cctpC), `${t.projectId}/${digest()}`])
      expect((await store.download(no)).error).not.toBeNull();
  });

  it("lets a full account read every object of the project, as before", async () => {
    const store = t.checker.db.storage.from("documents");
    for (const ok of [path(t.docs.cctpB), intakePath, snapshotPath])
      expect((await store.download(ok)).error).toBeNull();
  });

  it("lets no account upload, the owner and a full account included: the server stores the bytes", async () => {
    for (const who of [t.owner, t.checker, t.limited, t.do1]) {
      const upload = await who.db.storage
        .from("documents")
        .upload(`${t.projectId}/${digest()}`, new Blob(["x"]));
      expect(upload.error, who.email).not.toBeNull();
    }
  });
});

describe("search (R9)", () => {
  const search = async (db: Db, extra: Record<string, unknown> = {}) =>
    sorted(
      (
        await must(
          db.rpc("search_project_fragments", {
            p_project_id: t.projectId,
            p_query: TERM,
            ...extra,
          }),
        )
      ).map((r) => r.document_id),
    );

  it("returns only what each account reads, with every filter", async () => {
    const { docs, wp } = t;
    // A drawing has no text to search.
    // R15: our own return's remark holds the term, as a fragment of phase `review`.
    const all = sorted([...Object.values(docs).filter((d) => d !== docs.drawingA), t.returns.own]);
    const limited = sorted([docs.cctpA, docs.ccapA, docs.dpgfA, docs.cctpCommon, t.returns.own]);
    const external = [docs.cctpA];
    expect(await search(t.owner.db)).toEqual(all);
    expect(await search(t.checker.db)).toEqual(all);
    expect(await search(t.limited.db)).toEqual(limited);
    expect(await search(t.do1.db)).toEqual(external);
    expect(await search(t.revoked.db)).toEqual([]);
    for (const extra of [
      { p_phase: "contract" },
      { p_work_package_id: wp.A },
      { p_work_package_id: wp.B },
      { p_piece_kind: "ccap" },
      { p_piece_kind: "cctp" },
      { p_effective_on: "2099-01-01" },
    ]) {
      const owner = await search(t.owner.db, extra);
      const lim = await search(t.limited.db, extra);
      const ext = await search(t.do1.db, extra);
      expect(lim.every((d) => limited.includes(d) && owner.includes(d))).toBe(true);
      expect(ext.every((d) => external.includes(d) && owner.includes(d))).toBe(true);
    }
    // D5: no effective date for an external account; the baseline as it stands, whatever date
    // is asked, its CCTP in force (audit of 1.2, bug 3).
    expect(await search(t.do1.db, { p_effective_on: "2001-01-01" })).toEqual(external);
    const rowsDo1 = await must(
      t.do1.db.rpc("search_project_fragments", { p_project_id: t.projectId, p_query: TERM }),
    );
    expect(rowsDo1.every((r) => r.effective_on === null && r.piece_index === null)).toBe(true);
    expect(rowsDo1.every((r) => r.in_force)).toBe(true);
    expect(rowsDo1.every((r) => r.work_package_ids.every((w) => w === wp.A))).toBe(true);
    const fragments = await must(
      t.do1.db.rpc("search_fragments", { p_project_id: t.projectId, p_query: TERM }),
    );
    expect(fragments.length).toBe(1);
  });

  it("hybrid search gives no count in its fallback message", async () => {
    const deps = { embedder: async () => hashEmbedder(8, `r11-${randomUUID().slice(0, 8)}`) };
    const error = await vectorCandidates(t.do1.db, t.projectId, TERM, deps).catch((e) => e);
    expect(error.reason).toBe("index_stale");
    expect(error.message).not.toMatch(/\d/);
  });
});

describe("common and shared pieces (D1, D2)", () => {
  it("shows a common CCTP inside only, and outside once shared until withdrawn", async () => {
    const reads = async (db: Db) =>
      (await db.from("document").select("id").eq("id", t.docs.cctpCommon)).data?.length;
    expect(await reads(t.limited.db)).toBe(1);
    expect(await reads(t.do1.db)).toBe(0);
    const share = (action: "share" | "withdraw") =>
      t.owner.db.rpc("share_document", {
        p_document_id: t.docs.cctpCommon,
        p_party_id: t.parties.X,
        p_action: action,
        p_reason: "Needed for the network layout",
      });
    await must(share("share"));
    expect(await reads(t.do1.db)).toBe(1);
    expect(await reads(t.do2.db)).toBe(0);
    await must(share("withdraw"));
    expect(await reads(t.do1.db)).toBe(0);
  });

  it("never shares a CCAP, a DPGF or a client's return, and only with an external party", async () => {
    const share = (document: string, party = t.parties.X) =>
      t.owner.db.rpc("share_document", {
        p_document_id: document,
        p_party_id: party,
        p_action: "share",
      });
    for (const document of [t.docs.ccapA, t.docs.dpgfA, t.comment.document_id])
      expect((await share(document)).error?.code).toBe(SHARE_RULE);
    expect((await share(t.docs.cctpA, t.parties.internal)).error?.code).toBe(SHARE_RULE);
    // A limited contributor shares nothing outside its packages.
    const limitedShare = await t.limited.db.rpc("share_document", {
      p_document_id: t.docs.cctpB,
      p_party_id: t.parties.X,
      p_action: "share",
    });
    expect(limitedShare.error?.code).toBe(PERMISSION_DENIED);
  });

  it("links a piece to an external package only once its reader is confirmed", async () => {
    const note = await piece(t.owner.db, t.projectId, "technical_note", [], `Note ${TERM}.`);
    const link = (confirm: boolean) =>
      t.owner.db.rpc("link_document_work_package", {
        p_document_id: note,
        p_work_package_id: t.wp.A,
        p_confirm_external: confirm,
      });
    expect((await link(false)).error?.code).toBe(CONFIRM);
    const exposure = await must(
      t.owner.db.rpc("link_exposure", { p_document_id: note, p_work_package_id: t.wp.A }),
    );
    expect(exposure.map((p) => p.party_id)).toEqual([t.parties.X]);
    await ok(link(true));
    expect((await t.do1.db.from("document").select("id").eq("id", note)).data).toHaveLength(1);
    // A kind it never reads by default links without a confirmation and stays unread.
    const ccap = await piece(t.owner.db, t.projectId, "ccap", [], `Clause ${TERM}.`);
    await ok(
      t.owner.db.rpc("link_document_work_package", {
        p_document_id: ccap,
        p_work_package_id: t.wp.A,
      }),
    );
    expect((await t.do1.db.from("document").select("id").eq("id", ccap)).data).toHaveLength(0);
    // An import that would link a default kind to a held package fails closed.
    await expect(
      piece(t.owner.db, t.projectId, "drawing", [t.wp.A], `Plan ${TERM}.`),
    ).rejects.toThrow(/confirm what it will read/);
  });

  it("matches the activation list with what DO1 reads", async () => {
    const list = await must(
      t.owner.db.rpc("party_read_list", { p_party_id: t.parties.X, p_work_package_ids: [t.wp.A] }),
    );
    const readable = await must(t.do1.db.from("document").select("id"));
    const entries = await must(t.do1.db.from("register_entry").select("id"));
    expect(sorted(list.filter((r) => r.item === "document").map((r) => r.id))).toEqual(
      sorted(readable.map((d) => d.id)),
    );
    expect(sorted(list.filter((r) => r.item === "register_entry").map((r) => r.id))).toEqual(
      sorted(entries.map((e) => e.id)),
    );
  });
});

describe("parties and scopes", () => {
  it("refuses moves between parties and mixing kinds across projects", async () => {
    const add = (party: string, email: string, packages: string[] | null = null) =>
      t.owner.db.rpc("add_party_member", {
        p_party_id: party,
        p_email: email,
        p_work_package_ids: packages ?? undefined,
      });
    expect((await add(t.parties.internal, t.do1.email)).error?.code).toBe(PARTY_RULE);
    expect((await add(t.parties.Y, t.do1.email, [t.wp.B])).error?.code).toBe(PARTY_RULE);
    // Another project: DO1 stays external, the checker internal.
    const other = await newUser();
    const project = await must(
      other.db.from("project").insert({ name: "Other" }).select("id").single(),
    );
    const otherInternal = (
      await must(other.db.from("party").select("id").eq("project_id", project.id).single())
    ).id;
    const office = await must(
      other.db.rpc("create_party", { p_project_id: project.id, p_name: "BE Autre" }),
    );
    expect(
      (
        await other.db.rpc("add_party_member", {
          p_party_id: otherInternal,
          p_email: t.do1.email,
        })
      ).error?.code,
    ).toBe(PARTY_RULE);
    const join = await other.db.rpc("add_party_member", {
      p_party_id: office,
      p_email: t.checker.email,
      p_work_package_ids: [],
      p_confirmed_ids: [],
    });
    expect(join.error?.code).toBe(PARTY_RULE);
    // The owner of a project cannot be made external either.
    const join2 = await t.owner.db.rpc("add_party_member", {
      p_party_id: t.parties.Y,
      p_email: other.email,
      p_work_package_ids: [],
      p_confirmed_ids: [],
    });
    expect(join2.error?.code).toBe(PARTY_RULE);
  });

  it("refuses scope_all to an external account and a stale confirmation", async () => {
    const scope = (packages: string[] | null, confirmed?: string[]) =>
      t.owner.db.rpc("set_member_scope", {
        p_project_id: t.projectId,
        p_user_id: t.do2.userId,
        // A null list asks for every work package: refused to an external account.
        p_work_package_ids: packages as string[],
        p_confirmed_ids: confirmed,
      });
    expect((await scope(null)).error?.code).toBe(PARTY_RULE);
    expect((await scope([t.wp.B, t.wp.C])).error?.code).toBe(CONFIRM);
    expect((await scope([t.wp.B, t.wp.C], [])).error?.code).toBe(CONFIRM);
  });

  it("hides a package at the next statement when it leaves the list, and all on revocation", async () => {
    const extra = await newUser();
    await addExternal(t.owner.db, t.parties.X, extra.email, [t.wp.A]);
    expect(await must(extra.db.from("register_entry").select("id"))).toHaveLength(2);
    await ok(
      t.owner.db.rpc("set_member_scope", {
        p_project_id: t.projectId,
        p_user_id: extra.userId,
        p_work_package_ids: [],
        p_confirmed_ids: await readList(t.owner.db, t.parties.X, []),
      }),
    );
    expect(await must(extra.db.from("document").select("id"))).toEqual([]);
    expect(await must(extra.db.from("register_entry").select("id"))).toEqual([]);
    expect(await must(extra.db.from("work_package").select("id"))).toEqual([]);
    await ok(
      t.owner.db.rpc("revoke_party_member", { p_project_id: t.projectId, p_user_id: extra.userId }),
    );
    expect(await must(extra.db.from("project").select("id"))).toEqual([]);
    expect(await must(extra.db.from("party").select("id"))).toEqual([]);
  });

  it("leaves a revoked internal account with no read and no role, until a role brings it back", async () => {
    for (const relation of ["project", "document", "fragment", "comment", "register_entry"])
      expect({ relation, rows: await rows(t.revoked.db, relation) }).toEqual({
        relation,
        rows: [],
      });
    expect(await must(t.revoked.db.rpc("my_roles", { p_project_id: t.projectId }))).toEqual([]);
    const regrant = await t.owner.db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: t.revoked.email,
      p_role: "producer",
    });
    // Expert review, M1: a role granted again restores the membership, as before R11.
    expect(regrant.error).toBeNull();
    expect((await rows(t.revoked.db, "project")).length).toBe(1);
  });

  it("refuses to limit an administrator, and to grant a limited account a project-wide role", async () => {
    const admin = await newUser();
    await must(
      t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: admin.email,
        p_role: "administrator",
      }),
    );
    const limit = await t.owner.db.rpc("set_member_scope", {
      p_project_id: t.projectId,
      p_user_id: admin.userId,
      p_work_package_ids: [t.wp.A],
    });
    expect(limit.error?.code).toBe(PARTY_RULE);
    const lim = await newUser();
    await must(
      t.owner.db.rpc("add_party_member", {
        p_party_id: t.parties.internal,
        p_email: lim.email,
        p_work_package_ids: [t.wp.B],
      }),
    );
    for (const role of [
      "administrator",
      "change_manager",
      "compliance_officer",
      "management",
    ] as const)
      expect(
        (
          await t.owner.db.rpc("grant_role", {
            p_project_id: t.projectId,
            p_email: lim.email,
            p_role: role,
          })
        ).error?.code,
      ).toBe(PARTY_RULE);
    const owner = await t.owner.db.rpc("set_member_scope", {
      p_project_id: t.projectId,
      p_user_id: t.owner.userId,
      p_work_package_ids: [t.wp.A],
    });
    expect(owner.error?.code).toBe(PARTY_RULE);
  });

  it("writes membership and sharing changes into the audit chain", () => {
    const tables = ownerSql(`select distinct table_name from public.audit_event
      where project_id = '${t.projectId}' order by 1`).split("\n");
    for (const table of ["party", "party_member", "member_work_package", "register_entry_party"])
      expect(tables).toContain(table);
  });
});

describe("an internal account limited to A (step 56)", () => {
  it("reads nothing linked to B or C, and the common rows", async () => {
    const { docs, entries, deliverables, wp } = t;
    const ids = async (relation: string) =>
      sorted((await rows(t.limited.db, relation)).map((r) => r.id as string));
    // Every piece and return but those linked to B or C only.
    expect(await ids("document")).toEqual(
      sorted(
        (await rows(t.owner.db, "document"))
          .map((d) => d.id as string)
          .filter((d) => d !== docs.cctpB && d !== docs.cctpC),
      ),
    );
    expect(await ids("register_entry")).toEqual(
      sorted([entries.entryA, entries.entryA2, entries.entryCommon]),
    );
    expect(await ids("deliverable")).toEqual([deliverables.deliverableA]);
    expect(await ids("work_package")).toEqual(sorted([wp.A, wp.B, wp.C]));
    expect((await ids("comment")).length).toBeGreaterThan(0);
    expect(await ids("audit_event")).toEqual([]);
    for (const fn of ["dashboard_counts", "dashboard_items"] as const)
      expect((await t.limited.db.rpc(fn, { p_project_id: t.projectId })).error?.code).toBe(
        PERMISSION_DENIED,
      );
  });

  it("cannot write outside A through a scoped function", async () => {
    const denied = async (call: PromiseLike<{ error: { code: string } | null }>) =>
      expect((await call).error?.code).toBe(PERMISSION_DENIED);
    await denied(event(t.limited.db, t.entries.entryB, "verified"));
    await denied(
      t.limited.db.rpc("submit_revision", {
        p_deliverable_id: t.deliverables.deliverableB,
        p_label: "A",
      }),
    );
    await denied(
      t.limited.db.rpc("deliverable_digest", { p_deliverable_id: t.deliverables.deliverableB }),
    );
    // R16's correction of a piece's language, as change manager.
    await denied(
      t.limited.db.rpc("set_document_language", {
        p_document_id: t.docs.cctpB,
        p_language: "english",
      }),
    );
    await denied(
      t.limited.db.from("register_entry").insert({
        project_id: t.projectId,
        code: "NDC-X",
        title: "Note X",
        kind: "calculation_note",
        work_package_id: t.wp.B,
        created_by: t.limited.userId,
      }),
    );
  });
});

describe("the policies of the two large tables", () => {
  it("agree with the scalar predicate on every fragment, for every account", async () => {
    const fragments = await must(
      t.owner.db.from("fragment").select("id, document_id").eq("project_id", t.projectId),
    );
    for (const who of [t.owner, t.checker, t.limited, t.do1, t.do2, t.revoked]) {
      const visible = new Set(
        (await must(who.db.from("fragment").select("id").eq("project_id", t.projectId))).map(
          (f) => f.id,
        ),
      );
      for (const f of fragments) {
        const scalar = await must(
          who.db.rpc("can_read_document", { p_document_id: f.document_id }),
        );
        expect({ id: f.id, set: visible.has(f.id) }).toEqual({ id: f.id, set: scalar });
      }
    }
  });

  it("agree with the scalar predicate on every register entry and document, for every account", async () => {
    const entries = await must(
      t.owner.db.from("register_entry").select("id").eq("project_id", t.projectId),
    );
    const documents = await must(
      t.owner.db.from("document").select("id").eq("project_id", t.projectId),
    );
    for (const who of [t.owner, t.checker, t.limited, t.do1, t.do2, t.revoked]) {
      const seen = async (relation: "register_entry" | "document") =>
        new Set(
          (await must(who.db.from(relation).select("id").eq("project_id", t.projectId))).map(
            (r) => r.id,
          ),
        );
      const visibleEntries = await seen("register_entry");
      for (const e of entries) {
        const scalar = await must(who.db.rpc("can_read_entry", { p_entry_id: e.id }));
        expect({ id: e.id, set: visibleEntries.has(e.id) }).toEqual({ id: e.id, set: scalar });
      }
      const visibleDocuments = await seen("document");
      for (const d of documents) {
        const scalar = await must(who.db.rpc("can_read_document", { p_document_id: d.id }));
        expect({ id: d.id, set: visibleDocuments.has(d.id) }).toEqual({ id: d.id, set: scalar });
      }
    }
  });
});

describe("the catalog (design test 2)", () => {
  // Every policy tests the row's columns against sets computed once per statement; a scalar
  // predicate per row is left only where a row is inserted or a stored object is named.
  it("calls a per-row access predicate only in reviewed policies", () => {
    const found = ownerSql(`select policyname from pg_policies
      where schemaname in ('public', 'storage')
        and coalesce(qual, '') || coalesce(with_check, '')
          ~ '(is_member|access_level|in_scope|can_read_[a-z]+)\\('
      order by 1`).split("\n");
    expect(found).toEqual([
      "documents_select",
      "register_pin_insert",
      "register_status_record_insert",
    ]);
  });

  it("reads the owner's projects as a set, never through owns_project per row", () => {
    // owns_project runs require_aal2 (a session lookup) for each row it is asked about: on 25,000
    // citations that was most of a limited account's read, through the assessments and remarks
    // its policy reads in turn.
    const found = ownerSql(`select policyname from pg_policies
      where schemaname in ('public', 'storage') and cmd = 'SELECT'
        and coalesce(qual, '') ~ 'owns_project\\('
      order by 1`);
    expect(found).toBe("");
  });
});

describe("removing an account's last role (expert review, M1)", () => {
  it("ends its access, and a role granted again restores it", async () => {
    const account = await newUser();
    const grant = () =>
      must(
        t.owner.db.rpc("grant_role", {
          p_project_id: t.projectId,
          p_email: account.email,
          p_role: "checker",
        }),
      );
    await grant();
    expect((await rows(account.db, "document")).length).toBeGreaterThan(0);
    await ok(
      t.owner.db.rpc("revoke_role", {
        p_project_id: t.projectId,
        p_user_id: account.userId,
        p_role: "checker",
      }),
    );
    expect(await account.db.rpc("access_level", { p_project_id: t.projectId })).toMatchObject({
      data: null,
    });
    for (const relation of ["project", "document", "comment", "register_entry"])
      expect({ relation, rows: await rows(account.db, relation) }).toEqual({ relation, rows: [] });
    await grant();
    expect((await rows(account.db, "document")).length).toBeGreaterThan(0);
  });
});

describe("a client's return with remarks beyond the entry (expert review, M2)", () => {
  let mixed: string;
  let own: string[];
  let returnPath: string;
  let ownSnapshot: string;
  let otherSnapshot: string;

  beforeAll(async () => {
    const service = serviceClient();
    const entry = await newEntry(t.owner.db, t.projectId, "NDC-A3", { work_package_id: t.wp.A });
    await must(
      t.owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: t.parties.X }),
    );
    mixed = await importReturn(t.owner.db, t.projectId, "NDC-A3", "A", "VAO", [
      "Reprendre la note.",
      "Remarque deplacee vers le lot B.",
    ]);
    const imported = await must(
      service.from("comment").select("id, ordinal").eq("document_id", mixed).order("ordinal"),
    );
    // A change manager moves the second remark to package B.
    await ok(
      t.owner.db.rpc("set_work_package", {
        p_table: "comment",
        p_row_id: imported[1]?.id as string,
        p_work_package_id: t.wp.B,
      }),
    );
    ownSnapshot = `${t.projectId}/${digest()}-snapshot-3.png`;
    otherSnapshot = `${t.projectId}/${digest()}-snapshot-4.png`;
    returnPath = (
      await must(service.from("document").select("storage_path").eq("id", mixed).single())
    ).storage_path as string;
    for (const path of [ownSnapshot, otherSnapshot, returnPath])
      await must(service.storage.from("documents").upload(path, new Blob(["x"])));
    const remark = (ordinal: number, reviewed: string, snapshot: string) =>
      must(
        service
          .from("comment")
          .insert({
            project_id: t.projectId,
            document_id: mixed,
            ordinal,
            anchor: { kind: "cell", sheet: "Visa", cell: `C${ordinal + 2}` },
            original_text: `Remarque ${ordinal}.`,
            reviewed_document: reviewed,
            snapshot_path: snapshot,
          })
          .select("id")
          .single(),
      );
    const ownWithSnapshot = await remark(3, "NDC-A3", ownSnapshot);
    // The sheet also names another document: DO2's entry.
    await remark(4, "NDC-B", otherSnapshot);
    own = sorted([imported[0]?.id, ownWithSnapshot.id]);
  });

  it("gives the office its own remarks and their snapshots, never the whole sheet", async () => {
    const remarks = await must(t.do1.db.from("comment").select("id").eq("document_id", mixed));
    expect(sorted(remarks.map((c) => c.id))).toEqual(own);
    expect(await must(t.do1.db.from("document").select("id").eq("id", mixed))).toEqual([]);
    expect(await must(t.do1.db.from("fragment").select("id").eq("document_id", mixed))).toEqual([]);
    expect(
      await must(t.do1.db.from("review_return").select("document_id").eq("document_id", mixed)),
    ).toEqual([{ document_id: mixed }]);
    const store = t.do1.db.storage.from("documents");
    expect((await store.download(ownSnapshot)).error).toBeNull();
    expect((await store.download(otherSnapshot)).error).not.toBeNull();
    expect((await store.download(returnPath)).error).not.toBeNull();
    // DO2 produces NDC-B, not NDC-A3: nothing of this sheet.
    expect(await must(t.do2.db.from("comment").select("id").eq("document_id", mixed))).toEqual([]);
    // A return whose remarks are all the office's is still read whole.
    expect(await must(t.do1.db.from("document").select("id").eq("id", t.returns.a2))).toHaveLength(
      1,
    );
  });

  it("lists those remarks one by one in the activation list", async () => {
    const list = await must(
      t.owner.db.rpc("party_read_list", { p_party_id: t.parties.X, p_work_package_ids: [t.wp.A] }),
    );
    expect(sorted(list.filter((i) => i.item === "comment").map((i) => i.id))).toEqual(own);
    expect(list.some((i) => i.id === mixed)).toBe(false);
    expect(list.some((i) => i.item === "document" && i.id === t.returns.a2)).toBe(true);
  });
});

/**
 * Holds the lock a write takes, in another session, for `seconds`. Resolves once it is held: a
 * write that takes the same lock then waits for it (expert review, S2 and S4).
 */
async function holdLock(key: string, seconds: number) {
  const child = spawn("psql", [DB_URL, "-At", "-v", "ON_ERROR_STOP=1"]);
  child.stdin.end(`begin;
    select pg_advisory_xact_lock(hashtextextended('${key}', 0));
    select 'held';
    select pg_sleep(${seconds});
    commit;\n`);
  await new Promise<void>((resolve, reject) => {
    child.stdout.on("data", (chunk) => String(chunk).includes("held") && resolve());
    child.on("exit", () => reject(new Error("the lock session ended early")));
  });
  return new Promise<void>((resolve) => child.on("exit", () => resolve()));
}

describe("the writes that change what an external party reads (expert review, S2 to S4)", () => {
  it("wait for the project's access lock, and a restore confirms its list again", async () => {
    const Z = await must(
      t.owner.db.rpc("create_party", { p_project_id: t.projectId, p_name: "BE Verrou" }),
    );
    const office = await newUser();
    const waits = async (call: () => PromiseLike<{ error: unknown }>) => {
      const released = holdLock(`axr.access:${t.projectId}`, 1.5);
      // Let the other session take the lock first.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const start = performance.now();
      const { error } = await call();
      const waited = performance.now() - start;
      await released;
      expect(error).toBeNull();
      expect(waited).toBeGreaterThan(900);
    };
    await waits(() =>
      t.owner.db.rpc("share_document", {
        p_document_id: t.docs.cctpCommon,
        p_party_id: Z,
        p_action: "share",
      }),
    );
    const entryC = await newEntry(t.owner.db, t.projectId, "NDC-C", { work_package_id: t.wp.C });
    await waits(() =>
      t.owner.db.rpc("assign_register_entry", { p_entry_id: entryC, p_party_id: Z }),
    );
    await waits(() =>
      t.owner.db.rpc("link_document_work_package", {
        p_document_id: t.docs.cctpC,
        p_work_package_id: t.wp.C,
        p_confirm_external: true,
      }),
    );
    const list = await readList(t.owner.db, Z, []);
    expect(list).toContain(t.docs.cctpCommon);
    await waits(() =>
      t.owner.db.rpc("add_party_member", {
        p_party_id: Z,
        p_email: office.email,
        p_work_package_ids: [],
        p_confirmed_ids: list,
      }),
    );
    await waits(() =>
      t.owner.db.rpc("set_member_scope", {
        p_project_id: t.projectId,
        p_user_id: office.userId,
        p_work_package_ids: [],
        p_confirmed_ids: list,
      }),
    );
    await ok(
      t.owner.db.rpc("revoke_party_member", {
        p_project_id: t.projectId,
        p_user_id: office.userId,
      }),
    );
    // S3: the shared CCTP comes back with the account, so the restore confirms it.
    const unconfirmed = await t.owner.db.rpc("restore_party_member", {
      p_project_id: t.projectId,
      p_user_id: office.userId,
    });
    expect(unconfirmed.error?.code).toBe(CONFIRM);
    await waits(() =>
      t.owner.db.rpc("restore_party_member", {
        p_project_id: t.projectId,
        p_user_id: office.userId,
        p_confirmed_ids: list,
      }),
    );
    expect(await must(office.db.from("document").select("id"))).toEqual([
      { id: t.docs.cctpCommon },
    ]);
  });

  it("creates a project only once the account's kind is settled, and never for an external one", async () => {
    const colleague = await newUser();
    const released = holdLock(`axr.account:${colleague.userId}`, 1.5);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const start = performance.now();
    await must(colleague.db.from("project").insert({ name: "Verrou" }).select("id").single());
    expect(performance.now() - start).toBeGreaterThan(900);
    await released;
    // The trigger refuses an external owner even where the policy is not asked (service role).
    const created = await serviceClient()
      .from("project")
      .insert({ name: "Externe", owner_id: t.do1.userId });
    expect(created.error?.code).toBe(PARTY_RULE);
  });
});
