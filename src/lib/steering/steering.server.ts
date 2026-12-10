import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChangeOrderStatus } from "../change-orders/change-orders";
import type { Database } from "../database.types";
import { readFollowUp } from "../follow-up/follow-up.server";
import { readInterfaces } from "../interfaces/interfaces.server";
import {
  awaitedReviewers,
  lateReturnsOf,
  readReviewersOfReturns,
} from "../late-returns/late-returns.server";
import { readPmQuestions } from "../pm-questions/pm-questions.server";
import { changesContractWithoutOrder, isWaiting } from "../pm-questions/state";
import { readQuestions } from "../questions/questions.server";
import { countQuestions } from "../questions/state";
import { readRefusals } from "../refusals/refusals.server";
import { parisToday, statusOf } from "../register/rank";
import { readCalibration, readRegister } from "../register/register.server";
import { keptByReviewer, NOT_RECORDED, type ReviewerFilter } from "../reviewers/reviewers";
import { readReviewers } from "../reviewers/reviewers.server";
import { readSnags } from "../snags/snags.server";
import { readSupplies } from "../supplies/supplies.server";
import { all, allIn } from "../tags/tags.server";
import {
  type ChangeOrderIn,
  type CheckIn,
  coverageRows,
  type HoursIndexIn,
  hoursTrend,
  type NoteIn,
  refusalCounts,
  type SteeringInput,
  steeringAlerts,
  steeringLists,
} from "./build";

type Client = SupabaseClient<Database>;

/** The windows of a project that never set them (R41 defaults, the most prudent reading). */
export const DEFAULT_DUE_SOON_DAYS = 7;
export const DEFAULT_OUT_OF_SCOPE_DAYS = 14;

const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

/**
 * Everything the steering view counts, read with the caller's own session: the policies and the
 * scoped readers of earlier steps decide what each account reads, so a figure only ever counts
 * lines its reader may open. Our accounts only; an external party reads no steering.
 */
export async function readSteeringInput(
  supabase: Client,
  projectId: string,
  today = parisToday(),
  /** R99: only the documents, remarks and late returns of that reviewer's files. */
  reviewer?: ReviewerFilter,
): Promise<SteeringInput | null> {
  const level = must(await supabase.rpc("access_level", { p_project_id: projectId }));
  if (level !== "full" && level !== "limited") return null;
  // R95: one calibration read serves the register and the review durations of late returns.
  const calibration = readCalibration(supabase, projectId);
  const [setting, registerRead, followUp, outOfScope, links, orders, statuses, amendments] =
    await Promise.all([
      supabase
        .from("steering_setting")
        .select("due_soon_days, out_of_scope_days")
        .eq("project_id", projectId)
        .order("seq", { ascending: false })
        .limit(1)
        .maybeSingle(),
      readRegister(supabase, projectId, calibration),
      readFollowUp(supabase, projectId),
      all((from, to) =>
        supabase
          .from("current_assessment")
          .select("comment_id, created_at")
          .eq("project_id", projectId)
          .eq("contract_status", "potentially_out_of_scope")
          .eq("origin", "human")
          .eq("status", "validated")
          .order("comment_id")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("change_order_remark")
          .select("comment_id, document_id, linked, seq")
          .eq("project_id", projectId)
          .order("seq")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("change_order")
          .select("document_id, number, document(document_work_package(work_package_id))")
          .eq("project_id", projectId)
          .order("document_id")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("change_order_status_entry")
          .select("document_id, status, seq")
          .eq("project_id", projectId)
          .order("seq")
          .range(from, to),
      ),
      all((from, to) =>
        supabase
          .from("requirement_version")
          .select("requirement_id, change_order_id, text, seq")
          .eq("project_id", projectId)
          .eq("cause", "change_order")
          .eq("status", "validated")
          .order("seq")
          .range(from, to),
      ),
    ]);
  const settings = must(setting);

  // R99: the expected reviewers that have not returned an index count it as awaited (R95).
  const reviewersRead = readReviewersOfReturns(supabase, projectId);
  reviewersRead.catch(() => undefined);
  // R99: a reviewer filter keeps the entries with a file of that reviewer (any index) and the
  // remarks of its files; the other lists of the view are not about a reviewer.
  const files = reviewer ? (await reviewersRead).files : null;
  const register = files
    ? registerRead.filter((r) => keptByReviewer(files.ofCode.get(r.code), reviewer))
    : registerRead;
  // A late return still awaited from the filtered reviewer is about that reviewer even when it
  // never returned a file of the entry: those entries stay in the late returns list.
  const awaited =
    reviewer && reviewer !== NOT_RECORDED ? awaitedReviewers(await reviewersRead) : null;
  const lateRegister = awaited
    ? registerRead.filter(
        (r) =>
          keptByReviewer(files?.ofCode.get(r.code), reviewer) ||
          awaited(r).some((x) => x.id === reviewer),
      )
    : register;
  const followRemarks = files
    ? followUp.remarks.filter((r) => keptByReviewer(files.ofFile.get(r.documentId), reviewer))
    : followUp.remarks;

  // Remarks: the follow-up as its screen reads it.
  const remarkOf = new Map(followRemarks.map((r) => [r.id, r]));
  // The latest row of each (remark, change order) pair is the current link.
  const linked = new Map<string, boolean>();
  for (const l of links) linked.set(`${l.comment_id}:${l.document_id}`, l.linked);
  const linkedRemarks = new Set(
    [...linked.entries()].filter(([, on]) => on).map(([key]) => key.split(":")[0]),
  );

  // An out-of-scope flag counts from the first row of its latest unbroken run of human, validated
  // `potentially_out_of_scope` assessments: correcting the reply does not restart its clock.
  const flagRows = await allIn(
    outOfScope.map((a) => a.comment_id),
    (chunk, from, to) =>
      supabase
        .from("assessment")
        .select("comment_id, seq, origin, status, contract_status, created_at")
        .in("comment_id", chunk)
        .is("run_id", null)
        .order("seq", { ascending: false })
        .range(from, to),
  );
  const flaggedSince = new Map<string, string>();
  const runOver = new Set<string>();
  for (const a of flagRows) {
    if (runOver.has(a.comment_id)) continue;
    if (
      a.origin === "human" &&
      a.status === "validated" &&
      a.contract_status === "potentially_out_of_scope"
    )
      flaggedSince.set(a.comment_id, a.created_at);
    else runOver.add(a.comment_id);
  }

  // Checks: the states as the checks screen shows them now, with each check's package.
  const [states, checks, decisions] = await Promise.all([
    all((from, to) =>
      supabase.rpc("checks_as_of", { p_project_id: projectId }).order("check_id").range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("rule_check")
        .select("id, requirement_id, deliverable(title, work_package_id)")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    // The version of each requirement that applies today (R35's one definition).
    all((from, to) =>
      supabase
        .from("requirement_decision")
        .select("id, requirement_id, change_order_id")
        .eq("project_id", projectId)
        .order("requirement_id")
        .range(from, to),
    ),
  ]);
  const checkOf = new Map(checks.map((c) => [c.id, c]));
  const checkIn: CheckIn[] = states.flatMap((s) => {
    const c = checkOf.get(s.check_id);
    if (!c) return [];
    return [
      {
        id: s.check_id,
        label: [c.deliverable?.title, s.object_label].filter(Boolean).join(" · "),
        workPackageId: c.deliverable?.work_package_id ?? null,
        toRevalidate: s.state === "to_revalidate",
        reason: s.revalidation_reason,
      },
    ];
  });
  // A check is stale because of a change order's amendment when its result used another version
  // than the one that applies now and that version is the change order's (not any other cause).
  const decisionOf = new Map(decisions.map((d) => [d.requirement_id as string, d]));
  const resultVersion = new Map(states.map((st) => [st.check_id, st.requirement_version_id]));
  const staleByAmendment = (requirementId: string, changeOrderId: string) => {
    const decision = decisionOf.get(requirementId);
    if (!decision || decision.change_order_id !== changeOrderId) return 0;
    return checkIn.filter(
      (c) =>
        c.toRevalidate &&
        checkOf.get(c.id)?.requirement_id === requirementId &&
        resultVersion.get(c.id) !== decision.id,
    ).length;
  };

  // Change orders: latest status, retroactive decisions, amended requirements.
  const statusOf_ = new Map<string, ChangeOrderStatus>();
  for (const s of statuses) statusOf_.set(s.document_id, s.status as ChangeOrderStatus);
  const changeOrders: ChangeOrderIn[] = await Promise.all(
    orders.map(async (o) => {
      const status = statusOf_.get(o.document_id) ?? null;
      const retroactive = status
        ? must(await supabase.rpc("change_order_retroactive", { p_document_id: o.document_id }))
        : [];
      const amended = new Map<string, { requirementId: string; text: string }>();
      for (const v of amendments)
        if (v.change_order_id === o.document_id)
          amended.set(v.requirement_id, { requirementId: v.requirement_id, text: v.text });
      return {
        id: o.document_id,
        number: o.number,
        workPackageIds: (o.document?.document_work_package ?? []).map((l) => l.work_package_id),
        status,
        retroactive: retroactive.length,
        amended: [...amended.values()].map((a) => ({
          ...a,
          checksToRevalidate: staleByAmendment(a.requirementId, o.document_id),
        })),
      };
    }),
  );

  // R98: the supplies of the equipment the reader reads (none for a limited account outside the
  // packages, the policies return no row), with the register and calibration already read; read
  // beside the interface items and the questions.
  const suppliesRead = calibration.then((c) =>
    readSupplies(supabase, projectId, { register: registerRead, calibration: c }),
  );
  // Awaited below; a handler now keeps a failure from being reported as unhandled meanwhile.
  suppliesRead.catch(() => undefined);
  // Interface items: validated ones, open until their latest status is `done`.
  const interfaces = await readInterfaces(supabase, projectId);
  // R94: the questions to the project manager the reader reads (none for an account without a
  // role that raises them: the policies return no row).
  const pmQuestions = await readPmQuestions(supabase, projectId, today);
  const supplies = await suppliesRead;
  // R104: the snags the reader reads (none for a design office: the policies return no row).
  const snags = await readSnags(supabase, projectId);

  return {
    today,
    dueSoonDays: settings?.due_soon_days ?? DEFAULT_DUE_SOON_DAYS,
    outOfScopeDays: settings?.out_of_scope_days ?? DEFAULT_OUT_OF_SCOPE_DAYS,
    documents: register.map((r) => ({
      entryId: r.entryId,
      code: r.code,
      title: r.title,
      workPackageId: r.workPackageId,
      status: statusOf(r),
      plannedOn: r.plannedOn,
    })),
    lateReturns: lateReturnsOf(lateRegister, await calibration, today, await reviewersRead).overdue,
    remarks: followRemarks.map((r) => ({
      id: r.id,
      text: r.text,
      workPackageId: r.workPackageId,
      status: r.status,
      dueOn: r.dueOn,
      thread: r.thread,
      proposedOn: r.proposedOn,
    })),
    outOfScope: outOfScope.flatMap((a) => {
      const remark = remarkOf.get(a.comment_id);
      if (!remark) return [];
      return [
        {
          commentId: a.comment_id,
          text: remark.text,
          workPackageId: remark.workPackageId,
          // The day in Paris, as every other date of the view.
          flaggedOn: parisToday(new Date(flaggedSince.get(a.comment_id) ?? a.created_at)),
          linked: linkedRemarks.has(a.comment_id),
        },
      ];
    }),
    changeOrders,
    checks: checkIn,
    interfaces: interfaces.items
      .filter((i) => i.review === "validated")
      .map((i) => ({
        id: i.id,
        subject: i.subject,
        sides: [...new Set([i.sideA, i.sideB])],
        open: i.status?.status !== "done",
        due: i.due,
      })),
    pmQuestions: pmQuestions.map((q) => ({
      id: q.id,
      number: q.number,
      body: q.body,
      workPackageIds: q.workPackageIds,
      waiting: isWaiting(q.status),
      dueOn: q.dueOn,
      changesContractWithoutOrder: changesContractWithoutOrder(q),
    })),
    supplies,
    snags: snags.map((s) => ({
      id: s.id,
      reference: s.reference,
      description: s.description,
      workPackageId: s.workPackageId,
      state: s.state,
      dueOn: s.dueOn,
      inLatestList: s.inLatestList,
    })),
  };
}

/** The calculation notes the caller reads, each with its items' states (R19 coverage). */
export async function readNotes(supabase: Client, projectId: string): Promise<NoteIn[]> {
  const [notes, entries, producers, parties] = await Promise.all([
    all((from, to) =>
      supabase.rpc("note_list", { p_project_id: projectId }).order("document_id").range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("register_entry")
        .select("id, work_package_id")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    // The producing party of each entry: its latest assignment, as note_list names it.
    all((from, to) =>
      supabase
        .from("register_entry_party")
        .select("entry_id, party_id, seq")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    supabase.from("party").select("id, kind, name").eq("project_id", projectId),
  ]);
  const packageOf = new Map(entries.map((e) => [e.id, e.work_package_id]));
  const producerOf = new Map(producers.map((r) => [r.entry_id, r.party_id]));
  const partyOf = new Map(must(parties).map((x) => [x.id, x]));
  return Promise.all(
    notes.map(async (n) => {
      const items = must(await supabase.rpc("note_items", { p_document_id: n.document_id }));
      const party = partyOf.get(producerOf.get(n.entry_id) ?? "");
      const office = party && party.kind !== "internal" ? party : null;
      return {
        documentId: n.document_id,
        entryId: n.entry_id,
        label: `${n.code} ${n.index_label ?? ""}`.trim(),
        partyId: office?.id ?? null,
        party: office?.name ?? null,
        workPackageId: packageOf.get(n.entry_id) ?? null,
        items: items.map((i) => ({
          id: i.item_id,
          label: [i.quantity, i.value, i.unit].filter(Boolean).join(" "),
          state: i.state,
        })),
      };
    }),
  );
}

/**
 * Hours a design office declared on its deposits (R12), each index with the remarks of the
 * client's return on it: indices in deposit order, per entry.
 */
async function readHours(supabase: Client, projectId: string) {
  const [files, entries, submissions, returns] = await Promise.all([
    all((from, to) =>
      supabase
        .from("index_file")
        .select("entry_id, index_label, declared_hours, created_at")
        .eq("project_id", projectId)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("register_entry")
        .select("id, code, title, kind")
        .eq("project_id", projectId)
        .order("code")
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("submission")
        .select("id, document_code, revision")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("return_remark")
        .select("submission_id")
        .eq("project_id", projectId)
        .eq("about", true)
        .order("comment_id")
        .range(from, to),
    ),
  ]);
  // The remarks of an index are those routed to its return: a sheet returned for several
  // documents counts each remark once, on the document it is about; a remark naming a document
  // the file is not attached to is about none of them and counts nowhere.
  const submissionOf = new Map(submissions.map((s) => [s.id, s]));
  const remarksOf = new Map<string, number>();
  for (const r of returns) {
    const s = submissionOf.get(r.submission_id ?? "");
    if (!s) continue;
    const key = `${s.document_code}\u0000${s.revision}`;
    remarksOf.set(key, (remarksOf.get(key) ?? 0) + 1);
  }
  const codeOf = new Map(entries.map((e) => [e.id, e.code]));
  const indices: HoursIndexIn[] = files.map((f) => ({
    entryId: f.entry_id,
    index: f.index_label,
    at: f.created_at,
    hours: f.declared_hours,
    remarks: remarksOf.get(`${codeOf.get(f.entry_id) ?? ""}\u0000${f.index_label}`) ?? 0,
  }));
  return hoursTrend(
    entries.map((e) => ({ entryId: e.id, code: e.code, title: e.title, kind: e.kind })),
    indices,
  );
}

/** The steering view as the screen shows it, or `null` for an account that reads none. */
export async function readSteering(
  supabase: Client,
  projectId: string,
  today = parisToday(),
  reviewer?: ReviewerFilter,
) {
  const input = await readSteeringInput(supabase, projectId, today, reviewer);
  if (!input) return null;
  const [access, packages, parties, roles, owner, notes, refusals, hours] = await Promise.all([
    supabase.rpc("my_access", { p_project_id: projectId }),
    supabase
      .from("work_package")
      .select("id, code, name")
      .eq("project_id", projectId)
      .order("code"),
    supabase.from("party").select("id, kind, name").eq("project_id", projectId).order("created_at"),
    supabase.rpc("my_roles", { p_project_id: projectId }),
    supabase.rpc("owns_project", { p_project_id: projectId }),
    readNotes(supabase, projectId),
    readRefusals(supabase, projectId),
    readHours(supabase, projectId),
  ]);
  const level = must(await supabase.rpc("access_level", { p_project_id: projectId }));
  // R14's counts per design office, as the questions screen lists them: a limited account reads
  // no question, so it gets no figure rather than a zero.
  const questions =
    level === "full" ? countQuestions(await readQuestions(supabase, projectId, today)) : null;
  // A limited account's columns are its own packages; the policies already keep the rest out.
  const scoped = new Set(must(access).flatMap((a) => a.work_package_ids));
  const myRoles = new Set(must(roles) as string[]);
  return {
    today: input.today,
    dueSoonDays: input.dueSoonDays,
    outOfScopeDays: input.outOfScopeDays,
    canSet:
      level === "full" &&
      (must(owner) === true || myRoles.has("administrator") || myRoles.has("change_manager")),
    packages: must(packages).filter((p) => level === "full" || scoped.has(p.id)),
    parties: must(parties).map((p) => ({ id: p.id, name: p.kind === "internal" ? null : p.name })),
    lists: steeringLists(input),
    alerts: steeringAlerts(input),
    coverage: coverageRows(notes),
    refusals: refusalCounts(
      reviewer ? refusals.filter((r) => keptByReviewer(r.reviewerKey, reviewer)) : refusals,
    ),
    hours,
    questions,
    // R99: the reviewers the view filters by (our members only read them).
    reviewers: await readReviewers(supabase, projectId),
  };
}

export type Steering = NonNullable<Awaited<ReturnType<typeof readSteering>>>;
