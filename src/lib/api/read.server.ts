import { z } from "zod";
import { en } from "../../i18n/en";
import { readChecks } from "../checks/list.server";
import { readFollowUp } from "../follow-up/follow-up.server";
import { resolveModel } from "../model-settings/settings.server";
import { statusOf } from "../register/rank";
import { readCalibration, readRegister } from "../register/register.server";
import { readRequirements } from "../requirements/list.server";
import { readReview } from "../review.server";
import { searchSchema } from "../search/screen";
import { searchProjectWith } from "../search/screen.server";
import { NO_PACKAGE } from "../steering/build";
import { readSteering } from "../steering/steering.server";
import type { Allowlist } from "./guard";
import type { ApiCall, Endpoint } from "./router.server";

/**
 * R120: the API's read endpoints. Each runs the code of the matching screen, or reads the same
 * rows, with the token's session: row-level security decides every row, and a token limited to
 * some projects reaches no other (migration 20270211100700). Items carry their sources and their
 * status as stored: enums are the stored English identifiers, never a translated label.
 */

const notFound = () => Object.assign(new Error("not found"), { code: "not_found" });
const badRequest = () => Object.assign(new Error("bad request"), { code: "bad_request" });

/** The query's parameters through a screen's own schema; a refusal answers 400. */
function parse<T extends z.ZodType>(schema: T, query: URLSearchParams): z.infer<T> {
  const parsed = schema.safeParse(Object.fromEntries(query));
  if (!parsed.success) throw badRequest();
  return parsed.data;
}

/** A page of at most 100 items (R120): `offset` and `limit`, refused beyond. */
const paging = z.object({
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(100),
});

function page<T>(items: T[], at: { offset: number; limit: number }) {
  const end = at.offset + at.limit;
  return {
    items: items.slice(at.offset, end),
    total: items.length,
    next_offset: end < items.length ? end : null,
  };
}

/**
 * The keys of a screen's rows as the API names them: camelCase becomes snake_case. Only keys that
 * look like identifiers change; a row of the API holds no map keyed by data.
 */
export function snakeKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(snakeKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      /^[a-z][a-zA-Z0-9]*$/.test(key) ? key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`) : key,
      snakeKeys(v),
    ]),
  );
}

const allow = (tables: string[], rpcs: string[]): Allowlist => ({
  tables: new Set(tables),
  rpcs: new Set(rpcs),
});

const project = (call: ApiCall) => call.params.projectId ?? "";

/** The label of R5a beside every result of a rule no practitioner validated (English catalog). */
const INDICATIVE = en.validation.ruleIndicative;

// The relations each screen's code reads, found by running it and by reading it (tables by GET
// only; functions stable, tests/db/api-read.test.ts). The tender file's are never listed.
const REMARK_TABLES = [
  "citation",
  "comment",
  "comment_ocr",
  "current_assessment",
  "current_validation",
  "document",
  "fragment",
  "precedence_order",
  "precedence_rank",
  "remark_due_rule",
  "reply",
  "reply_link",
  "return_remark_count",
  "review_file_reviewer_state",
  "review_return",
  "review_return_code",
  "reviewer_state",
  "submission",
  "thread_link",
  "work_package",
];
const REMARK_RPCS = [
  "access_level",
  "document_remark_routes",
  "my_roles",
  "owns_project",
  "project_members",
  "remark_follow_up",
  "replies_to_record",
];
const REGISTER_TABLES = [
  "comment",
  "current_assessment",
  "current_validation",
  "document",
  "duration_override",
  "entry_link",
  "entry_link_withdrawal",
  "interface_item_current",
  "refusal",
  "refusal_withdrawal",
  "register_entry",
  "register_entry_state",
  "register_index_event",
  "register_needed_by_current",
  "register_prerequisite_in_force",
  "remark_impact",
  "remark_sort_state",
  "review_return",
  "review_return_code",
  "review_return_state",
  "submission",
  "work_package",
];
const REGISTER_RPCS = [
  "access_level",
  "entry_check_states",
  "register_waiting",
  "resolved_durations",
];
const STEERING_TABLES = [
  "assessment",
  "baseline_finding",
  "change_order",
  "change_order_remark",
  "change_order_status_entry",
  "comment",
  "current_assessment",
  "current_validation",
  "deliverable",
  "document",
  "document_work_package",
  "duration_override",
  "entry_link",
  "entry_link_withdrawal",
  "equipment",
  "equipment_line",
  "equipment_supply",
  "fragment",
  "index_file",
  "interface_citation",
  "interface_due_current",
  "interface_item_current",
  "interface_link_current",
  "interface_status_current",
  "note_item",
  "party",
  "party_order",
  "pm_answer_contract",
  "pm_answer_source",
  "pm_question",
  "pm_question_change_order",
  "pm_question_event",
  "pm_question_package",
  "question",
  "question_event",
  "refusal",
  "refusal_withdrawal",
  "register_entry",
  "register_entry_party",
  "register_entry_state",
  "register_index_event",
  "register_needed_by_current",
  "register_prerequisite_in_force",
  "remark_due_rule",
  "remark_impact",
  "remark_sort_state",
  "reply",
  "reply_link",
  "requirement_decision",
  "requirement_version",
  "return_remark",
  "return_remark_count",
  "review_file_reviewer_state",
  "review_return",
  "review_return_code",
  "review_return_state",
  "reviewer_state",
  "rule_check",
  "steering_setting",
  "submission",
  "tag_occurrence",
  "tag_pattern",
  "tag_reading",
  "thread_link",
  "work_package",
];
const STEERING_RPCS = [
  "access_level",
  "baseline_in_force",
  "change_order_retroactive",
  "checks_as_of",
  "document_remark_routes",
  "entry_check_states",
  "interface_flags",
  "my_access",
  "my_roles",
  "my_work_packages",
  "note_items",
  "note_list",
  "owns_project",
  "pm_question_has_change_order",
  "pm_relay_states",
  "pm_waiting_entries",
  "project_members",
  "register_waiting",
  "remark_follow_up",
  "replies_to_record",
  "resolved_durations",
  "snag_rows",
];

const count = <T>(items: T[], key: (item: T) => string) => {
  const counts: Record<string, number> = {};
  for (const item of items) counts[key(item)] = (counts[key(item)] ?? 0) + 1;
  return counts;
};

export const READ_ENDPOINTS: Endpoint[] = [
  {
    // The search screen (R9), with part A's arms where the deployment turned them on.
    method: "GET",
    path: "/projects/{projectId}/search",
    scope: "read",
    allow: allow(
      ["project"],
      [
        "search_arms",
        "search_project_fragments",
        "search_project_fragments_by_ids",
        "change_order_in_force",
      ],
    ),
    handle: async (call) => {
      const filters = parse(searchSchema.strict(), call.query);
      const { hits, search } = await searchProjectWith(call.db, project(call), filters, {
        reformulate: () => resolveModel("reformulation"),
      });
      return {
        items: hits.map((h) => ({
          fragment_id: h.id,
          document_id: h.document_id,
          file_name: h.file_name,
          piece_kind: h.piece_kind,
          piece_kind_label: h.piece_kind_label,
          phase: h.phase,
          article: h.article,
          page: h.page,
          sheet: h.sheet,
          row_number: h.row_number,
          text: h.text,
          in_force: h.in_force,
          effective_on: h.effective_on,
          work_package_ids: h.work_package_ids,
        })),
        search: {
          mode: search.mode,
          fallback: search.fallback,
          variants: search.variants?.texts ?? null,
        },
      };
    },
  },
  {
    // A fragment with its document, article and page: what the source viewer shows, as text.
    method: "GET",
    path: "/projects/{projectId}/fragments/{fragmentId}",
    scope: "read",
    allow: allow(["fragment", "document"], []),
    handle: async (call) => {
      const { data: fragment, error } = await call.db
        .from("fragment")
        .select(
          "id, document_id, ordinal, section_path, article, page, sheet, row_number, cell, phase, text",
        )
        .eq("project_id", project(call))
        .eq("id", call.params.fragmentId ?? "")
        .maybeSingle();
      if (error) throw error;
      if (!fragment) throw notFound();
      const { data: document, error: failed } = await call.db
        .from("document")
        .select(
          "id, type, file_name, piece_kind, piece_kind_label, phase, language, index_label, imported_at",
        )
        .eq("id", fragment.document_id)
        .maybeSingle();
      if (failed) throw failed;
      if (!document) throw notFound();
      return { fragment, document };
    },
  },
  {
    // The checks screen (R5a): each check with its validated requirement, its inputs and its
    // latest result, the assurance level, the rule's validation status and the label of R5a.
    method: "GET",
    path: "/projects/{projectId}/checks",
    scope: "read",
    allow: allow(
      [
        "deliverable",
        "rule_check",
        "current_check_input",
        "displayed_check_result",
        "requirement_decision",
        "fragment",
        "document",
        "reference_clause",
        "requirement_class",
        "work_package",
        "requirement",
      ],
      ["fire_safety_requirements"],
    ),
    handle: async (call) => {
      const at = parse(paging.strict(), call.query);
      const screen = await readChecks(call.db, project(call));
      const items = screen.deliverables.flatMap((d) =>
        d.checks.map((c) => ({
          id: c.id,
          deliverable: { id: d.id, title: d.title },
          rule: c.rule,
          object_label: c.objectLabel,
          fire_safety_rule: c.fireSafetyRule,
          requirement: c.requirement,
          inputs: c.inputs,
          result: c.result && {
            ...c.result,
            label: c.result.validationStatus === "validated" ? null : INDICATIVE,
          },
        })),
      );
      return snakeKeys({ ...page(items, at), work_packages: screen.workPackages });
    },
  },
  {
    // The requirements screen (R22): each requirement's latest version, its status and origin, the
    // passage it cites (none of a standard the person does not read) and its change order.
    method: "GET",
    path: "/projects/{projectId}/requirements",
    scope: "read",
    allow: allow(
      [
        "fragment",
        "document",
        "current_requirement",
        "requirement_scan",
        "current_validation",
        "reference_clause",
        "work_package",
        "change_order",
        "change_order_status_entry",
        "requirement",
        "requirement_class",
        "requirement_concern",
        "requirement_version",
      ],
      ["requirements_as_of", "requirements_applying_another"],
    ),
    handle: async (call) => {
      const { as_of, ...at } = parse(
        paging.extend({ as_of: z.iso.datetime({ offset: true }).optional() }).strict(),
        call.query,
      );
      const screen = await readRequirements(call.db, project(call), as_of);
      return snakeKeys({
        ...page(
          // The trades are the screen's dictionary offer, not a property of the requirement.
          screen.requirements.map(({ trades: _, ...r }) => ({
            ...r,
            label: r.indicative ? en.validation.featureIndicative : null,
          })),
          at,
        ),
        counts: screen.counts,
      });
    },
  },
  {
    // The review screen (R9-R13) and the follow-up (R37): each remark with its source, its current
    // assessment (two axes, reply, citations with their piece) and, for our own accounts, its
    // follow-up status and the signals of its revision chain. No file address.
    method: "GET",
    path: "/projects/{projectId}/remarks",
    scope: "read",
    allow: allow(REMARK_TABLES, REMARK_RPCS),
    handle: async (call) => {
      const at = parse(paging.strict(), call.query);
      const [review, followUp] = await Promise.all([
        readReview(call.db, project(call), async () => null),
        readFollowUp(call.db, project(call)),
      ]);
      const fragmentOf = new Map(review.fragments.map((f) => [f.id, f]));
      const followOf = new Map(followUp.remarks.map((r) => [r.id, r]));
      const items = review.comments.map((c) => {
        const f = followUp.internal ? followOf.get(c.id) : undefined;
        const a = c.assessment;
        return {
          id: c.id,
          text: c.text,
          author: c.author,
          itemMark: c.itemMark,
          reviewedDocument: c.reviewedDocument,
          anchor: c.anchor,
          source: c.source,
          drawing: c.drawing && { words: c.drawing.words, zone: c.drawing.zone },
          bcf: c.bcf && {
            status: c.bcf.status,
            type: c.bcf.type,
            modelFile: c.bcf.modelFile,
            elementIds: c.bcf.elementIds,
          },
          assessment: a && {
            id: a.id,
            technicalMerit: a.technical_merit,
            contractStatus: a.contract_status,
            proposedReply: a.proposed_reply,
            missingInformation: a.missing_information,
            undeterminedReason: a.undetermined_reason,
            origin: a.origin,
            status: a.status,
            createdAt: a.created_at,
            indicative: a.indicative,
            label: a.indicative ? en.validation.featureIndicative : null,
            citations: a.citation.map((x) => {
              const fragment = fragmentOf.get(x.fragment_id);
              return {
                fragmentId: x.fragment_id,
                passage: x.passage,
                documentId: fragment?.document_id ?? null,
                article: fragment?.article ?? null,
                page: fragment?.page ?? null,
              };
            }),
          },
          followUp: f
            ? {
                status: f.status,
                recorded: f.recorded,
                statusSource: f.statusSource,
                statusAt: f.statusAt,
                workPackageId: f.workPackageId,
                assigneeId: f.assigneeId,
                dueOn: f.dueOn,
                dueSource: f.dueSource,
                thread: f.thread,
                reply: f.reply,
              }
            : null,
        };
      });
      return snakeKeys(page(items, at));
    },
  },
  {
    // The register (R10-R12): each entry with its index, step, holder, derived and recorded
    // status, the code of its latest return and the date it is needed by.
    method: "GET",
    path: "/projects/{projectId}/register",
    scope: "read",
    allow: allow(REGISTER_TABLES, REGISTER_RPCS),
    handle: async (call) => {
      const at = parse(paging.strict(), call.query);
      const rows = await readRegister(
        call.db,
        project(call),
        readCalibration(call.db, project(call)),
      );
      return snakeKeys(
        page(
          rows.map((r) => ({ ...r, status: statusOf(r) })),
          at,
        ),
      );
    },
  },
  {
    // The steering view's counts (R41): each figure in total and per work package, the alerts by
    // kind, the coverage of notes, refusals and questions. Our own accounts only: 404 otherwise.
    method: "GET",
    path: "/projects/{projectId}/steering",
    scope: "read",
    allow: allow(STEERING_TABLES, STEERING_RPCS),
    handle: async (call) => {
      parse(z.object({}).strict(), call.query);
      const view = await readSteering(call.db, project(call));
      if (!view) throw notFound();
      return snakeKeys({
        today: view.today,
        dueSoonDays: view.dueSoonDays,
        outOfScopeDays: view.outOfScopeDays,
        figures: Object.fromEntries(
          Object.entries(view.lists).map(([figure, items]) => [
            figure,
            {
              total: items.length,
              perWorkPackage: count(
                items.flatMap((i) => (i.workPackageIds.length ? i.workPackageIds : [NO_PACKAGE])),
                (id) => id,
              ),
            },
          ]),
        ),
        alerts: count(view.alerts, (a) => a.alert),
        coverage: view.coverage.map((row) => ({
          partyId: row.partyId,
          workPackageId: row.workPackageId,
          counts: Object.fromEntries(Object.entries(row.lists).map(([k, v]) => [k, v.length])),
        })),
        refusals: view.refusals,
        questions: view.questions,
      });
    },
  },
];
