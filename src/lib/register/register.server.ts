import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { z } from "zod";
import { type Locale, locales, translate } from "../../i18n";
import { type RemarkRoute, remarkRoutes } from "../chains/routes.server";
import {
  AlreadyInChainError,
  type CommentImportResult,
  type CommentSource,
  IndexNotOpenError,
  importCommentFile,
  ReviewerNotOfferedError,
} from "../comments/import.server";
import { readCodeCell } from "../comments/mapping.server";
import { cellText, headerRowOf, withWorkbook } from "../comments/xlsx";
import type { Database } from "../database.types";
import { ImportError } from "../import-error";
import { noExchange, readExchanges } from "../office/office.server";
import { readEntryChecklist } from "../recurring/checklist.server";
import type { RefusalCause } from "../refusals/list";
import { all } from "../tags/tags.server";
import { cleanText } from "../text";
import { featureIndicative, validatedFeatures } from "../validation/features";
import {
  DurationTable,
  type EntryOverride,
  forEntry,
  type Level,
  type Resolved,
  type ResolvedValue,
} from "./calibration";
import { REGISTER_KINDS } from "./kinds";
import { placedLabel } from "./placed";
import {
  type Durations,
  type Holder,
  isLate,
  latestSubmission,
  list,
  NEEDS,
  type Need,
  NO_WAITING,
  type RegisterRow,
  type Status,
  type StatusReason,
  type Step,
  statusOf,
} from "./rank";
import { pendingSorts } from "./sort.server";

/** Every row of a paged read, in the shape of one answer of the API. */
const paged = async <T>(
  page: Parameters<typeof all<T>>[0],
): Promise<{ data: T[]; error: null }> => ({ data: await all(page), error: null });

type Client = SupabaseClient<Database>;
type StateRow = Database["public"]["Views"]["register_entry_state"]["Row"];

const toRow = (
  s: StateRow,
): Omit<RegisterRow, "neededOn" | "neededNeed" | "waiting" | "latestSubmit"> => ({
  entryId: s.entry_id ?? "",
  code: s.code ?? "",
  title: s.title ?? "",
  kind: s.kind ?? "other",
  workPackageId: s.work_package_id,
  plannedOn: s.planned_on,
  plannedSource: s.planned_source,
  index: s.index_label,
  step: (s.step ?? "drafting") as Step,
  holder: s.holder as Holder | null,
  nextIndex: s.next_index ?? false,
  depositedOn: s.deposited_on,
  toSort: s.to_sort ?? 0,
  derivedStatus: (s.derived_status ?? "to_do") as Status,
  derivedReason: (s.derived_reason ?? "no_submission") as StatusReason,
  latestCode: s.latest_code,
  latestReviewerId: s.latest_reviewer_id,
  recordedStatus: s.recorded_status,
  recordedReason: s.recorded_reason,
  pinnedPosition: s.pinned_position,
  pinReason: s.pin_reason,
  openRework: s.open_rework ?? 0,
  returnDocumentId: s.return_document_id,
  returnsToSend: s.returns_to_send ?? 0,
});

/** The project's durations as R40 resolves them, and each entry's own overrides. */
export type Calibration = {
  rows: ResolvedValue[];
  entryOverrides: Record<string, EntryOverride[]>;
  /** When the values were computed: they are recomputed at every read. */
  computedAt: string;
  /** Whether a person validated the feature (R40 ships not validated). */
  validated: boolean;
};

export async function readCalibration(supabase: Client, projectId: string): Promise<Calibration> {
  const [resolved, overrides, validated] = await Promise.all([
    all((from, to) =>
      supabase
        .rpc("resolved_durations", { p_project_id: projectId })
        .order("work_package_id", { nullsFirst: true })
        .order("kind")
        .order("duration")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("duration_override")
        .select("entry_id, duration, value, reason, seq")
        .eq("project_id", projectId)
        .not("entry_id", "is", null)
        .order("seq", { ascending: false })
        .range(from, to),
    ),
    validatedFeatures(supabase),
  ]);
  const entryOverrides: Record<string, EntryOverride[]> = {};
  const seen = new Set<string>();
  for (const o of overrides) {
    const key = `${o.entry_id}|${o.duration}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = entryOverrides[o.entry_id as string] ?? [];
    entryOverrides[o.entry_id as string] = list;
    list.push({
      duration: o.duration as Resolved,
      value: o.value,
      reason: o.reason,
    });
  }
  return {
    rows: resolved.map(
      (r): ResolvedValue => ({
        duration: r.duration as Resolved,
        workPackageId: r.work_package_id,
        kind: r.kind,
        value: r.value,
        level: r.level as Level,
        n: r.n,
        total: r.total,
        openCounted: r.open_counted,
        excluded: r.excluded,
        kindN: r.kind_n,
        kindTotal: r.kind_total,
        windowK: r.window_k,
        minimumM: r.minimum_m,
        calibratedValue: r.calibrated_value,
        calibratedLevel: r.calibrated_level as ResolvedValue["calibratedLevel"],
        enteredDays: r.entered_days,
        enteredSource: r.entered_source as ResolvedValue["enteredSource"],
        enteredPassage: r.entered_passage,
        enteredFragmentId: r.entered_fragment_id,
        overrideReason: r.override_reason,
        overrideAt: r.override_at,
        components: r.components as ResolvedValue["components"],
      }),
    ),
    entryOverrides,
    computedAt: new Date().toISOString(),
    validated: validated.has("duration_calibration/1"),
  };
}

/** The two values of the latest date to send, for one entry. */
export function entryDurations(
  calibration: Calibration,
  table: DurationTable,
  row: { entryId: string; workPackageId: string | null; kind: string },
): Durations {
  const applied = forEntry(
    table,
    row.workPackageId,
    row.kind,
    calibration.entryOverrides[row.entryId] ?? [],
  );
  return { client_review: applied.client_review, resubmission_margin: applied.resubmission_margin };
}

export async function readRegister(
  supabase: Client,
  projectId: string,
  calibrationRead?: Promise<Calibration>,
): Promise<RegisterRow[]> {
  // Paged: PostgREST returns at most max_rows per request.
  const [states, needed, waiting, calibration] = await Promise.all([
    all((from, to) =>
      supabase
        .from("register_entry_state")
        .select("*")
        .eq("project_id", projectId)
        .order("code")
        .order("entry_id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("register_needed_by_current")
        .select("entry_id, needed_on, need")
        .eq("project_id", projectId)
        .order("entry_id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .rpc("register_waiting", { p_project_id: projectId })
        .order("entry_id")
        .range(from, to),
    ),
    calibrationRead ?? readCalibration(supabase, projectId),
  ]);
  const table = new DurationTable(calibration.rows);
  const neededOf = new Map(needed.map((n) => [n.entry_id as string, n]));
  const waitingOf = new Map(waiting.map((w) => [w.entry_id, w]));
  return states.map((s) => {
    const n = neededOf.get(s.entry_id ?? "");
    const w = waitingOf.get(s.entry_id ?? "");
    const neededOn = n?.needed_on ?? null;
    const base = toRow(s);
    return {
      ...base,
      neededOn,
      neededNeed: (n?.need ?? null) as Need | null,
      waiting: w
        ? {
            recorded: w.recorded,
            openEntries: w.open_entries,
            openItems: w.open_items,
            hidden: w.hidden,
          }
        : NO_WAITING,
      latestSubmit: latestSubmission(
        neededOn,
        entryDurations(calibration, table, base),
        calibration.validated,
      ),
    };
  });
}

/** Whether the caller reads our sort of remarks: a full or limited account, never an external. */
async function sortReader(supabase: Client, projectId: string) {
  const level = await supabase.rpc("access_level", { p_project_id: projectId });
  if (level.error) throw new Error(level.error.message);
  return level.data === "full" || level.data === "limited";
}

/** The contract axis of an assessment, when it states one and was not rejected. */
function contractOf(
  assessment: { status: string; contract_status: string } | undefined,
): { status: "in_scope" | "potentially_out_of_scope" | "disputed"; validated: boolean } | null {
  if (!assessment || assessment.status === "rejected") return null;
  const status = assessment.contract_status;
  if (status !== "in_scope" && status !== "potentially_out_of_scope" && status !== "disputed")
    return null;
  return { status, validated: assessment.status === "validated" };
}

/**
 * The remarks of an entry's returned file that another return of the file holds: those about
 * another document the file returns (`elsewhere`), and those kept with the first document the
 * file was returned for because they name no document, or one the file is not attached to
 * (`withFirst`). Counted here, listed there: none is dropped.
 */
export type OtherRemarks = { elsewhere: number; withFirst: number };

function otherRemarksOf(
  rows: { id: string; reviewed_document: string | null }[],
  routeOf: Map<string, RemarkRoute>,
): OtherRemarks {
  const other: OtherRemarks = { elsewhere: 0, withFirst: 0 };
  for (const r of rows)
    if (routeOf.get(r.id)?.about && r.reviewed_document?.trim()) other.elsewhere++;
    else other.withFirst++;
  return other;
}

/** One entry: its acts, index by index, and the remarks of its latest return with their sort. */
/** The checks of a calculation note's entry: counts per displayed state, never a statement. */
export type NoteChecks = {
  counts: Record<string, number>;
  /** Checks that hold the approval of the current index. */
  blocking: number;
  /** Earlier indices whose checks showed a gap or were to run again when the index moved on. */
  earlier: { index: string; blocking: number }[];
};

export async function readEntry(
  supabase: Client,
  entryId: string,
  calibrationRead?: Promise<Calibration>,
) {
  const state = await supabase
    .from("register_entry_state")
    .select("*")
    .eq("entry_id", entryId)
    .maybeSingle();
  if (state.error) throw new Error(state.error.message);
  if (!state.data) return null;
  // The files returned for the current index: one per reviewer, each with its own code. The
  // state names the one that decides; the remarks of all of them are this entry's.
  const indexReturns =
    state.data.return_id && state.data.code && state.data.index_label
      ? await supabase
          .from("review_return")
          .select(
            "id, document_id, review_code, returned_on, created_at, document(file_name), review_return_code(code, seq), submission!inner(document_code, revision)",
          )
          .eq("project_id", state.data.project_id ?? "")
          .eq("submission.document_code", state.data.code)
          .eq("submission.revision", state.data.index_label)
          .order("created_at")
          .order("id")
      : null;
  if (indexReturns?.error) throw new Error(indexReturns.error.message);
  const files = indexReturns?.data ?? [];
  // R99: each file's reviewer and the meaning of its code in that reviewer's table (empty for an
  // external design office, which reads no reviewer).
  const fileStates =
    files.length > 0
      ? await supabase
          .from("review_return_state")
          .select("return_id, reviewer_id, meaning")
          .in(
            "return_id",
            files.map((f) => f.id),
          )
      : null;
  if (fileStates?.error) throw new Error(fileStates.error.message);
  const stateOf = new Map((fileStates?.data ?? []).map((f) => [f.return_id, f]));
  const documentIds = files.map((f) => f.document_id);
  const documentId = documentIds.length > 0 ? documentIds : null;
  const [events, remarks, sorts, refused, links, impacts, routeLists] = await Promise.all([
    supabase
      .from("register_index_event")
      .select("id, index_label, kind, occurred_on, reason, created_at, author_id")
      .eq("entry_id", entryId)
      .order("seq"),
    // Read page by page: the files of the index together may hold more remarks than one answer
    // carries, and a file returned for several documents is partitioned below by the return
    // that holds each remark, so a truncated read would hide remarks.
    documentId
      ? paged((from, to) =>
          supabase
            .from("comment")
            .select(
              "id, ordinal, original_text, reviewed_document, work_package_id, current_assessment(status, contract_status)",
            )
            .in("document_id", documentId)
            .order("document_id")
            .order("ordinal")
            .order("id")
            .range(from, to),
        )
      : null,
    documentId
      ? paged((from, to) =>
          supabase
            .from("remark_sort_state")
            .select("comment_id, action, proposed_action, proposal_id, proposal_prompt_version")
            .in("document_id", documentId)
            .order("comment_id")
            .range(from, to),
        )
      : null,
    // R12b: the remarks of that return we do not accept, refusals in force only.
    documentId
      ? paged((from, to) =>
          supabase
            .from("refusal")
            .select("id, comment_id, cause, refusal_withdrawal(id), comment!inner(document_id)")
            .eq("kind", "remark_not_accepted")
            .in("comment.document_id", documentId)
            .order("id")
            .range(from, to),
        )
      : null,
    // R12a: the links in force of the entry are the possible impacts of each of its remarks.
    documentId
      ? supabase
          .from("entry_link")
          .select("id, from_entry_id, to_entry_id, kind, entry_link_withdrawal(id)")
          .or(`from_entry_id.eq.${entryId},to_entry_id.eq.${entryId}`)
          .order("seq")
      : null,
    documentId
      ? supabase
          .from("remark_impact")
          .select("comment_id, link_id, kept")
          .eq("entry_id", entryId)
          .order("seq")
      : null,
    // Audit lot 4b: the return that holds each remark of the file. The file may be the return
    // of other documents too; only the remarks this entry's return holds are listed here.
    Promise.all(documentIds.map((id) => remarkRoutes(supabase, id))),
  ]);
  for (const r of [events, remarks, sorts, refused, links, impacts])
    if (r?.error) throw new Error(r.error.message);
  const routeOf = new Map<string, RemarkRoute>(routeLists.flatMap((m) => [...m]));
  const returnIds = new Set(files.map((f) => f.id));
  const held = (r: { id: string }) => returnIds.has(routeOf.get(r.id)?.returnId ?? "");
  // In the order the files came, each file's remarks in their own order.
  const fileRank = new Map(files.map((f, i) => [f.id, i]));
  const rankOf = (r: { id: string }) => fileRank.get(routeOf.get(r.id)?.returnId ?? "") ?? 0;
  const own = (remarks?.data ?? [])
    .filter(held)
    .sort((a, b) => rankOf(a) - rankOf(b) || a.ordinal - b.ordinal);
  const otherRemarks = otherRemarksOf(
    (remarks?.data ?? []).filter((r) => !held(r)),
    routeOf,
  );
  const sortOf = new Map((sorts?.data ?? []).map((s) => [s.comment_id, s]));
  const validated = sorts?.data?.some((s) => s.proposal_id)
    ? await validatedFeatures(supabase)
    : new Set<string>();
  const refusedOf = new Map(
    (refused?.data ?? [])
      .filter((r) => r.refusal_withdrawal.length === 0)
      .map((r) => [r.comment_id, r.cause as RefusalCause]),
  );
  const exchange = (await readExchanges(supabase, [entryId], true)).get(entryId) ?? noExchange();
  const inForce = (links?.data ?? []).filter((l) => l.entry_link_withdrawal.length === 0);
  const others = inForce.map((l) =>
    l.from_entry_id === entryId ? l.to_entry_id : l.from_entry_id,
  );
  const named = others.length
    ? await supabase.from("register_entry").select("id, code, title").in("id", others)
    : { data: [], error: null };
  if (named.error) throw new Error(named.error.message);
  const nameOf = new Map((named.data ?? []).map((e) => [e.id, e]));
  // Latest decision per remark and link.
  const keptOf = new Map(
    (impacts?.data ?? []).map((i) => [`${i.comment_id}>${i.link_id}`, i.kept]),
  );
  // R37b: the checklist before sending, marked at verification for the current drafting round.
  const checklist = await readEntryChecklist(supabase, entryId, state.data.project_id);
  // Audit lot 4 (J7): the checks of the note read at the current index, by the state they show,
  // with those that hold its approval; and the checks of an earlier index that would hold theirs,
  // which the current index leaves behind (they are named, they hold nothing).
  const noteChecks: NoteChecks = { counts: {}, blocking: 0, earlier: [] };
  if (state.data.kind === "calculation_note" && state.data.index_label) {
    const states = await supabase.rpc("entry_check_states", { p_entry_id: entryId });
    if (states.error) throw new Error(states.error.message);
    const earlier = new Map<string, number>();
    for (const c of states.data ?? [])
      if (c.index_label === state.data.index_label) {
        noteChecks.counts[c.state] = (noteChecks.counts[c.state] ?? 0) + c.checks;
        noteChecks.blocking += c.blocking;
      } else if (c.blocking > 0)
        earlier.set(c.index_label, (earlier.get(c.index_label) ?? 0) + c.blocking);
    noteChecks.earlier = [...earlier]
      .map(([index, blocking]) => ({ index, blocking }))
      .sort((a, b) => a.index.length - b.index.length || a.index.localeCompare(b.index));
  }
  const base = toRow(state.data);
  const steering = await readSteering(supabase, state.data.project_id, base, calibrationRead);
  return {
    row: { ...base, ...steering.row },
    prerequisites: steering.prerequisites,
    durations: steering.durations,
    neededBy: steering.neededBy,
    events: events.data ?? [],
    checklist,
    noteChecks,
    exchange,
    otherRemarks,
    /** The files returned for the current index, in the order they came. */
    returns: files.map((f) => ({
      id: f.id,
      documentId: f.document_id,
      fileName: f.document?.file_name ?? "",
      returnedOn: f.returned_on,
      // The latest code a person entered for it, else the import's.
      code: [...f.review_return_code].sort((a, b) => b.seq - a.seq)[0]?.code ?? f.review_code,
      /** The file whose code decides for the index, or keeps it waiting for a code. */
      deciding: f.id === state.data?.return_id,
      /** R99: the file's reviewer (null: not recorded) and its code's meaning for that reviewer. */
      reviewerId: stateOf.get(f.id)?.reviewer_id ?? null,
      meaning: stateOf.get(f.id)?.meaning ?? null,
    })),
    remarks: own.map((r) => ({
      id: r.id,
      /** The file of the index that brought the remark. */
      returnId: routeOf.get(r.id)?.returnId ?? "",
      text: r.original_text,
      action: (sortOf.get(r.id)?.action ?? "to_sort") as "to_sort" | "reply_only" | "rework",
      proposed: sortOf.get(r.id)?.proposed_action ?? null,
      // The model's latest proposal, reported on through its own row (not validated until a
      // person's review validates its prompt version).
      // A legacy model row without a prompt version cannot be reported on: not shown as one.
      proposal:
        sortOf.get(r.id)?.proposal_id && sortOf.get(r.id)?.proposal_prompt_version
          ? {
              id: sortOf.get(r.id)?.proposal_id as string,
              indicative: featureIndicative(
                validated,
                "remark_sort",
                sortOf.get(r.id)?.proposal_prompt_version ?? null,
              ),
            }
          : null,
      notAccepted: refusedOf.get(r.id) ?? null,
      // The contract status of the remark's assessment in force, beside the sort (audit lot 4):
      // a remark read as possibly outside the contract is not sent for rework unseen. Its own
      // axis, never merged with the sort; `validated` says whether a person decided it.
      contract: contractOf(r.current_assessment[0]),
      // The document the remark names when it is not this entry's: the file is not the return
      // of that document, so the remark is held here, never sent to the design office.
      names: routeOf.get(r.id)?.about ? null : (r.reviewed_document?.trim() ?? ""),
      // Only a remark that can travel to the design office (send_rework_package's filter) has
      // possible impacts through this entry's links.
      impacts:
        !routeOf.get(r.id)?.about ||
        (r.work_package_id && r.work_package_id !== state.data?.work_package_id)
          ? []
          : inForce.map((l, i) => ({
              linkId: l.id,
              kind: l.kind,
              code: nameOf.get(others[i] ?? "")?.code ?? "",
              title: nameOf.get(others[i] ?? "")?.title ?? "",
              kept: keptOf.get(`${r.id}>${l.id}`) ?? null,
            })),
    })),
    /** Remarks of this return the model is still sorting, in this server process. */
    // Our sort is ours: an external party is never told that a model is sorting the return.
    sortPending:
      documentId && (await sortReader(supabase, state.data.project_id))
        ? documentId.reduce((sum, id) => sum + pendingSorts(id), 0)
        : 0,
  };
}

/** One end of a prerequisite, as the reader sees it. */
export type PrerequisiteEnd = {
  id: string;
  kind: "entry" | "item";
  targetId: string;
  label: string;
  origin: "entered" | "imported";
};

/**
 * R39: the needed-by date, the waiting counts and the prerequisites of one entry. `waitsOn` are
 * the documents this entry waits on, `waitedBy` what waits on it; only rows whose both ends the
 * reader reads (RLS), the counts covering the others.
 */
async function readSteering(
  supabase: Client,
  projectId: string,
  entry: { entryId: string; workPackageId: string | null; kind: string },
  calibrationRead?: Promise<Calibration>,
) {
  const { entryId } = entry;
  const [needed, waiting, calibration, rows] = await Promise.all([
    supabase
      .from("register_needed_by_current")
      .select("needed_on, need, source, note, decided_at")
      .eq("entry_id", entryId)
      .maybeSingle(),
    all((from, to) =>
      supabase
        .rpc("register_waiting", { p_project_id: projectId })
        .order("entry_id")
        .range(from, to),
    ),
    calibrationRead ?? readCalibration(supabase, projectId),
    all((from, to) =>
      supabase
        .from("register_prerequisite_in_force")
        .select("id, prerequisite_entry_id, waiting_entry_id, waiting_item_id, origin")
        .or(`prerequisite_entry_id.eq.${entryId},waiting_entry_id.eq.${entryId}`)
        .order("seq")
        .range(from, to),
    ),
  ]);
  if (needed.error) throw new Error(needed.error.message);
  const entryIds = [
    ...new Set(
      rows
        .flatMap((r) => [r.prerequisite_entry_id, r.waiting_entry_id])
        .filter((id): id is string => !!id && id !== entryId),
    ),
  ];
  const itemIds = [...new Set(rows.flatMap((r) => (r.waiting_item_id ? [r.waiting_item_id] : [])))];
  const [entries, items] = await Promise.all([
    entryIds.length
      ? supabase.from("register_entry").select("id, code, title").in("id", entryIds)
      : { data: [], error: null },
    itemIds.length
      ? supabase.from("interface_item_current").select("item_id, subject").in("item_id", itemIds)
      : { data: [], error: null },
  ]);
  if (entries.error) throw new Error(entries.error.message);
  if (items.error) throw new Error(items.error.message);
  const entryLabel = new Map((entries.data ?? []).map((e) => [e.id, `${e.code} ${e.title}`]));
  const itemLabel = new Map((items.data ?? []).map((i) => [i.item_id as string, i.subject ?? ""]));
  const w = waiting.find((x) => x.entry_id === entryId);
  const neededOn = needed.data?.needed_on ?? null;
  const applied = forEntry(
    new DurationTable(calibration.rows),
    entry.workPackageId,
    entry.kind,
    calibration.entryOverrides[entryId] ?? [],
  );
  const end = (
    r: (typeof rows)[number],
    kind: "entry" | "item",
    targetId: string,
    label: string | undefined,
  ): PrerequisiteEnd[] =>
    label === undefined
      ? []
      : [{ id: r.id as string, kind, targetId, label, origin: r.origin as "entered" | "imported" }];
  return {
    row: {
      neededOn,
      neededNeed: (needed.data?.need ?? null) as Need | null,
      waiting: w
        ? {
            recorded: w.recorded,
            openEntries: w.open_entries,
            openItems: w.open_items,
            hidden: w.hidden,
          }
        : NO_WAITING,
      latestSubmit: latestSubmission(neededOn, applied, calibration.validated),
    },
    durations: {
      applied,
      own: calibration.entryOverrides[entryId] ?? [],
      computedAt: calibration.computedAt,
      validated: calibration.validated,
    },
    neededBy: needed.data
      ? {
          source: needed.data.source as "entered" | "imported",
          note: needed.data.note,
          decidedAt: needed.data.decided_at as string,
        }
      : null,
    prerequisites: {
      waitsOn: rows
        .filter((r) => r.waiting_entry_id === entryId)
        .flatMap((r) =>
          end(
            r,
            "entry",
            r.prerequisite_entry_id as string,
            entryLabel.get(r.prerequisite_entry_id as string),
          ),
        ),
      waitedBy: rows
        .filter((r) => r.prerequisite_entry_id === entryId)
        .flatMap((r) =>
          r.waiting_item_id
            ? end(r, "item", r.waiting_item_id, itemLabel.get(r.waiting_item_id))
            : end(
                r,
                "entry",
                r.waiting_entry_id as string,
                entryLabel.get(r.waiting_entry_id as string),
              ),
        ),
    },
  };
}

export type IndexReturnResult =
  | CommentImportResult
  | { ok: false; error: "notAwaitingReturn" | "reviewerNotOffered" | "otherReviewer" };

/**
 * The project manager's return of the index awaiting its visa: imported as remarks and attached
 * to that index's revision in one transaction. The review code is typed, or read from the cell
 * the saved mapping names.
 */
export async function importIndexReturn(
  supabase: Client,
  projectId: string,
  entryId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  source: CommentSource,
  typedCode: string | null,
  returnedOn: string | null,
  /** R99: the reviewer a person chose for the file (null: not recorded). */
  reviewerId: string | null = null,
): Promise<IndexReturnResult> {
  const state = await supabase
    .from("register_entry_state")
    .select("code, index_label, step, return_id")
    .eq("entry_id", entryId)
    .eq("project_id", projectId)
    .maybeSingle();
  if (state.error) throw new Error(state.error.message);
  // The index awaits its return, or already has one: each reviewer returns its own file, and a
  // late one comes after the others (audit lot 4b, part 2).
  if (
    !(state.data?.step === "visa" || state.data?.return_id) ||
    !state.data.index_label ||
    !state.data.code
  )
    return { ok: false, error: "notAwaitingReturn" };
  if (source.type === "bcf") return { ok: false, error: "unsupportedFormat" };
  let reviewCode = typedCode;
  try {
    reviewCode ??=
      source.type === "review_sheet"
        ? await readCodeCell(file.bytes, source.sheet, source.codeCell ?? null)
        : null;
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }
  const chain = {
    documentCode: state.data.code,
    revision: state.data.index_label,
    reviewCode: reviewCode ? cleanText(reviewCode).trim().slice(0, 50) || null : null,
    returnedOn,
    reviewerId,
  };
  let imported: CommentImportResult;
  try {
    imported = await importCommentFile(supabase, projectId, file, source, chain);
  } catch (error) {
    if (error instanceof AlreadyInChainError || error instanceof IndexNotOpenError)
      return { ok: false, error: "notAwaitingReturn" };
    if (error instanceof ReviewerNotOfferedError) return { ok: false, error: "reviewerNotOffered" };
    throw error;
  }
  // A file imported earlier outside the register is attached as it is: nothing is duplicated.
  if (imported.ok && imported.duplicate) {
    const attached = await supabase.rpc("attach_review_return", {
      p_document_id: imported.documentId,
      p_document_code: chain.documentCode,
      p_revision: chain.revision,
      p_review_code: chain.reviewCode ?? undefined,
      p_returned_on: chain.returnedOn ?? undefined,
      p_reviewer_id: chain.reviewerId ?? undefined,
    });
    // R99: the file already names another reviewer, or the one chosen is no longer offered.
    if (attached.error?.code === "AR225") return { ok: false, error: "otherReviewer" };
    if (attached.error?.code === "AR224") return { ok: false, error: "reviewerNotOffered" };
    if (attached.error) return { ok: false, error: "notAwaitingReturn" };
  }
  return imported;
}

// --- The imported list of documents (step 41): .xlsx, columns mapped by the user. ---

export const listMappingSchema = z
  .object({
    sheet: z.string().min(1).max(31),
    code: z.string().regex(/^[A-Z]{1,3}$/),
    title: z.string().regex(/^[A-Z]{1,3}$/),
    workPackage: z
      .string()
      .regex(/^[A-Z]{1,3}$/)
      .nullish(),
    plannedOn: z
      .string()
      .regex(/^[A-Z]{1,3}$/)
      .nullish(),
    kind: z.enum(REGISTER_KINDS),
    /** When set, each row's kind is read from this column instead of `kind`. */
    kindColumn: z
      .string()
      .regex(/^[A-Z]{1,3}$/)
      .nullish(),
    /** R39: the date each document is needed by, and what needs it (one value for the list). */
    neededOn: z
      .string()
      .regex(/^[A-Z]{1,3}$/)
      .nullish(),
    need: z.enum(NEEDS).nullish(),
    /** R39: the codes of the documents each row waits on, separated by "," or ";". */
    prerequisites: z
      .string()
      .regex(/^[A-Z]{1,3}$/)
      .nullish(),
  })
  .refine((m) => !m.neededOn || m.need, { path: ["need"] });
export type ListMapping = z.infer<typeof listMappingSchema>;

export const LIST_SKIP_REASONS = [
  "noCode",
  "noTitle",
  "duplicate",
  "unknownWorkPackage",
  "invalidDate",
  "unknownKind",
  "invalidNeededDate",
  "tooManyPrerequisites",
] as const;
export type ListSkip = { row: number; reason: (typeof LIST_SKIP_REASONS)[number] };

/** At most this many prerequisite codes in one cell (import_register_list checks it too). */
export const MAX_PREREQUISITES_PER_ROW = 50;
export const PREREQUISITE_SKIP_REASONS = ["unknown", "self", "duplicate", "cycle"] as const;
export type PrerequisiteSkip = {
  row: number;
  code: string;
  reason: (typeof PREREQUISITE_SKIP_REASONS)[number];
};

/** The codes of a prerequisites cell: trimmed, NFC, distinct, in cell order. */
export const prerequisiteCodes = (text: string) => [
  ...new Set(
    text
      .split(/[,;\n]/)
      .map((c) => c.trim().normalize("NFC"))
      .filter(Boolean),
  ),
];

const foldKind = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\s_]+/g, " ")
    .trim();

/**
 * The register kind a list cell names: its identifier or its label in any interface language,
 * ignoring case, accents and spacing. Anything else, an empty cell included, names no kind: the
 * row is skipped and counted rather than given a guessed kind, since R19 inventories and guards a
 * calculation note by its kind.
 */
export function kindFromCell(text: string): ListMapping["kind"] | null {
  const folded = foldKind(text);
  if (!folded) return null;
  for (const kind of listMappingSchema.shape.kind.options) {
    if (foldKind(kind) === folded) return kind;
    for (const locale of locales)
      if (foldKind(translate(locale, `register.kinds.${kind}`)) === folded) return kind;
  }
  return null;
}

/** dd/mm/yyyy, yyyy-mm-dd or a date cell, as yyyy-mm-dd; null when it is not a date. */
function isoDate(text: string) {
  const fr = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const iso = fr ? `${fr[3]}-${fr[2]?.padStart(2, "0")}-${fr[1]?.padStart(2, "0")}` : text;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(iso)) ? iso : null;
}

/**
 * Every row after the header with a value is one source row: an entry, or a skipped row with its
 * reason (counted reconciliation, as for remarks). Nothing is written before every row is read.
 */
export async function importRegisterList(
  supabase: Client,
  projectId: string,
  bytes: Uint8Array,
  mapping: ListMapping,
) {
  // The mapped cells of every row with a value, read while the workbook is open (office-memory.ts).
  const mapped = [
    mapping.code,
    mapping.title,
    mapping.workPackage,
    mapping.plannedOn,
    mapping.kindColumn,
    mapping.neededOn,
    mapping.prerequisites,
  ].filter((column): column is string => Boolean(column));
  const rows = await withWorkbook(bytes, (workbook) => {
    const sheet = workbook.getWorksheet(mapping.sheet);
    if (!sheet) throw new ImportError("unknownSheet");
    const read = new Map<number, Map<string, string>>();
    for (let row = headerRowOf(sheet) + 1; row <= sheet.rowCount; row++) {
      if (!sheet.getRow(row).hasValues) continue;
      read.set(
        row,
        new Map(
          mapped.map((column) => [
            column,
            cleanText(cellText(sheet.getCell(`${column}${row}`)) ?? "").trim(),
          ]),
        ),
      );
    }
    return read;
  });
  const [existing, packages] = await Promise.all([
    all((from, to) =>
      supabase
        .from("register_entry")
        .select("code")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    supabase.from("work_package").select("id, code").eq("project_id", projectId),
  ]);
  if (packages.error) throw new Error(packages.error.message);
  const seen = new Set(existing.map((e) => e.code));
  const packageOf = new Map(packages.data.map((p) => [p.code, p.id]));
  const text = (column: string | null | undefined, row: number) =>
    column ? (rows.get(row)?.get(column) ?? "") : "";

  const entries = [];
  const skipped: ListSkip[] = [];
  let sourceRows = 0;
  for (const row of rows.keys()) {
    sourceRows++;
    const code = text(mapping.code, row).normalize("NFC").slice(0, 200);
    const title = text(mapping.title, row).slice(0, 500);
    const wp = text(mapping.workPackage, row);
    const planned = text(mapping.plannedOn, row);
    const plannedOn = planned ? isoDate(planned) : null;
    const kind = mapping.kindColumn ? kindFromCell(text(mapping.kindColumn, row)) : mapping.kind;
    const needed = text(mapping.neededOn, row);
    const neededOn = needed ? isoDate(needed) : null;
    const prerequisites = prerequisiteCodes(text(mapping.prerequisites, row));
    const reason = !code
      ? "noCode"
      : !title
        ? "noTitle"
        : seen.has(code)
          ? "duplicate"
          : wp && !packageOf.has(wp)
            ? "unknownWorkPackage"
            : planned && !plannedOn
              ? "invalidDate"
              : !kind
                ? "unknownKind"
                : needed && !neededOn
                  ? "invalidNeededDate"
                  : prerequisites.length > MAX_PREREQUISITES_PER_ROW
                    ? "tooManyPrerequisites"
                    : null;
    if (reason || !kind) {
      skipped.push({ row, reason: reason ?? "unknownKind" });
      continue;
    }
    seen.add(code);
    entries.push({
      row,
      code,
      title,
      kind,
      work_package_id: wp ? (packageOf.get(wp) ?? null) : null,
      planned_on: plannedOn,
      needed_on: neededOn,
      prerequisites,
    });
  }
  const empty = { references: 0, linked: 0, skipped: [] as PrerequisiteSkip[] };
  if (entries.length === 0)
    return { ok: true as const, sourceRows, created: 0, skipped, prerequisites: empty };
  // One transaction: the entries, their needed-by dates and their prerequisites.
  const imported = await supabase.rpc("import_register_list", {
    p_project_id: projectId,
    p_rows: entries,
    p_need: (mapping.need ?? null) as Need,
  });
  if (imported.error) {
    if (imported.error.code === "42501") return { ok: false as const, error: "forbidden" as const };
    throw new Error(imported.error.message);
  }
  const result = imported.data as {
    created: number;
    duplicates: ListSkip[];
    references: number;
    linked: number;
    skipped: PrerequisiteSkip[];
  };
  return {
    ok: true as const,
    sourceRows,
    created: result.created,
    skipped: [...skipped, ...result.duplicates].sort((a, b) => a.row - b.row),
    prerequisites: {
      references: result.references,
      linked: result.linked,
      skipped: result.skipped,
    },
  };
}

// --- Export: one sheet of the register, in ranked order. ---

export async function exportRegister(
  rows: RegisterRow[],
  packages: Map<string, string>,
  locale: Locale,
  today: string,
) {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("register.export.sheet"));
  sheet.addRow([
    t("register.columns.rank"),
    t("register.columns.code"),
    t("register.columns.title"),
    t("register.columns.workPackage"),
    t("register.columns.index"),
    t("register.columns.holder"),
    t("register.columns.step"),
    t("register.columns.due"),
    t("register.columns.status"),
    t("register.columns.reason"),
    t("register.columns.late"),
    t("register.columns.placedBy"),
  ]).font = { bold: true };
  for (const row of list(rows, {}, today)) {
    const status = statusOf(row);
    sheet.addRow([
      row.rank ?? "",
      row.code,
      row.title,
      row.workPackageId ? (packages.get(row.workPackageId) ?? "") : "",
      row.index ?? "",
      row.holder ? t(`register.holders.${row.holder}`) : "",
      t(`register.steps.${row.step}`),
      row.plannedOn ?? "",
      t(`register.statuses.${status}`),
      row.recordedStatus
        ? t("register.recorded", { reason: row.recordedReason ?? "" })
        : t(`register.reasons.${row.derivedReason}`, { code: row.latestCode ?? "" }),
      isLate(row, today) ? t("register.late") : "",
      row.placedBy ? placedLabel(t, row.placedBy) : "",
    ]);
  }
  sheet.columns.forEach((column, i) => {
    column.width = [6, 18, 40, 10, 8, 14, 18, 12, 14, 30, 8, 30][i];
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
