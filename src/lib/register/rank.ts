// The register as read from `register_entry_state`, its counts and its ranking (decision D7,
// criteria 1, 4 and 5; criteria 2 and 3 come with R39). A deterministic sort, never a score: each
// row says which criterion placed it and with what value. The model never ranks.

export const STEPS = [
  "drafting",
  "verification",
  "approval",
  "deposit",
  "visa",
  "sort",
  "code",
  "done",
] as const;
export type Step = (typeof STEPS)[number];
export const HOLDERS = ["us", "design_office", "project_manager"] as const;
export type Holder = (typeof HOLDERS)[number];
export const STATUSES = ["to_do", "in_progress", "validated"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_REASONS = [
  "no_submission",
  "awaiting_return",
  "no_code",
  "code_not_mapped",
  "accepted",
  "resubmit",
  "refused",
] as const;
export type StatusReason = (typeof STATUS_REASONS)[number];

export type RegisterRow = {
  entryId: string;
  code: string;
  title: string;
  kind: string;
  workPackageId: string | null;
  plannedOn: string | null;
  plannedSource: string | null;
  index: string | null;
  step: Step;
  holder: Holder | null;
  nextIndex: boolean;
  depositedOn: string | null;
  toSort: number;
  derivedStatus: Status;
  derivedReason: StatusReason;
  latestCode: string | null;
  recordedStatus: Status | null;
  recordedReason: string | null;
  pinnedPosition: number | null;
  pinReason: string | null;
  openRework: number;
  /** The client's return of the current index, when it came back. */
  returnDocumentId?: string | null;
};

/** A recorded status wins over the derived one, which stays shown beside it. */
export const statusOf = (row: RegisterRow): Status => row.recordedStatus ?? row.derivedStatus;

/** Today in Paris, as the database bounds a deposit date (register_deposit_dates), never UTC. */
export const parisToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);

/** `today` as yyyy-mm-dd: a planned date before it, on an entry not validated, is late. */
export const isLate = (row: RegisterRow, today: string) =>
  row.plannedOn !== null && row.plannedOn < today && statusOf(row) !== "validated";

export type Placed =
  | { criterion: 1; value: number }
  | { criterion: 4; value: number }
  | { criterion: 5; value: string };

export type Ranked = RegisterRow & { rank: number; placedBy: Placed };

const byCode = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }) || (a < b ? -1 : a > b ? 1 : 0);

function compare(a: RegisterRow, b: RegisterRow) {
  const pa = a.pinnedPosition ?? Number.POSITIVE_INFINITY;
  const pb = b.pinnedPosition ?? Number.POSITIVE_INFINITY;
  if (pa !== pb) return pa - pb;
  if (a.openRework !== b.openRework) return b.openRework - a.openRework;
  if (a.plannedOn !== b.plannedOn) {
    if (a.plannedOn === null) return 1;
    if (b.plannedOn === null) return -1;
    return a.plannedOn < b.plannedOn ? -1 : 1;
  }
  return byCode(a.code, b.code);
}

/** The documents not validated, in the order of decision D7, each with what placed it. */
export function rank(rows: RegisterRow[]): Ranked[] {
  return rows
    .filter((row) => statusOf(row) !== "validated")
    .sort(compare)
    .map((row, i) => ({
      ...row,
      rank: i + 1,
      placedBy:
        row.pinnedPosition !== null
          ? { criterion: 1, value: row.pinnedPosition }
          : row.openRework > 0
            ? { criterion: 4, value: row.openRework }
            : { criterion: 5, value: row.plannedOn ?? row.code },
    }));
}

export type Filter = {
  workPackage?: string;
  status?: Status | "late";
  holder?: Holder;
};

/** The work package key of a row; entries common to all have their own. */
export const NO_WORK_PACKAGE = "none";
const packageOf = (row: RegisterRow) => row.workPackageId ?? NO_WORK_PACKAGE;

export function matches(row: RegisterRow, filter: Filter, today: string) {
  if (filter.workPackage && packageOf(row) !== filter.workPackage) return false;
  if (filter.holder && row.holder !== filter.holder) return false;
  if (filter.status === "late") return isLate(row, today);
  return !filter.status || statusOf(row) === filter.status;
}

/** Per work package, the counts to do, in progress, validated and late: each opens its list. */
export function counts(rows: RegisterRow[], today: string) {
  const packages = [...new Set(rows.map(packageOf))];
  return packages.map((workPackage) => ({
    workPackage,
    ...Object.fromEntries(
      (["to_do", "in_progress", "validated", "late"] as const).map((status) => [
        status,
        rows.filter((row) => matches(row, { workPackage, status }, today)).length,
      ]),
    ),
  })) as {
    workPackage: string;
    to_do: number;
    in_progress: number;
    validated: number;
    late: number;
  }[];
}

/** The list a filter opens: ranked when it holds documents to do, by code when validated. */
export function list(rows: RegisterRow[], filter: Filter, today: string) {
  const selected = rows.filter((row) => matches(row, filter, today));
  const ranked = rank(selected);
  const validated = selected
    .filter((row) => statusOf(row) === "validated")
    .sort((a, b) => byCode(a.code, b.code))
    .map((row) => ({ ...row, rank: null, placedBy: null }));
  return [...ranked, ...validated];
}

/** The name proposed for the next index: B after A, 2 after 1, nothing otherwise. */
export function nextIndexName(current: string | null) {
  if (!current) return "A";
  if (/^\d+$/.test(current)) return String(Number(current) + 1).padStart(current.length, "0");
  if (/^[A-Y]$/.test(current)) return String.fromCharCode(current.charCodeAt(0) + 1);
  return "";
}
