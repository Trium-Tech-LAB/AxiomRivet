// The simple interface's "To do" cards for the decisions outside the register (docs/UI-SIMPLE.md,
// part 6). Each count is the length of a list a complete screen shows, read through that screen's
// own server function and filtered by the same predicate; an account the screen would refuse, or
// that may not decide there, gets no card. The database still refuses an act a role does not allow.

import { getBaselineReview } from "../baseline-review/baseline-review";
import type { RunView } from "../baseline-review/view.server";
import { getInterfaces } from "../interfaces/interfaces";
import type { InterfaceItem } from "../interfaces/interfaces.server";
import { getAddedEntries } from "../office/additions";
import { getParties } from "../parties/parties";
import { getPmQuestions } from "../pm-questions/pm-questions";
import { changesContractWithoutOrder, isWaiting, type PmFilter } from "../pm-questions/state";
import type { RequirementRow } from "../requirements/requirements";
import { listRequirements } from "../requirements/requirements";
import { getSiteDecisions } from "../site-decisions/decisions";
import type { SiteDecision } from "../site-decisions/decisions.server";
import { getSnags } from "../snags/snags";
import { overdue, toClear } from "../snags/state";
import { getSupplies } from "../supplies/supplies";
import type { ProjectRole } from "../workflow/workflow";

/** In the order the work goes: the baseline first, the handover last. */
export const QUEUES = [
  // A project whose lead is still alone: inviting the team comes first.
  "team",
  "findings",
  "requirements",
  "interfaces",
  "siteDecisions",
  "additions",
  "pmQuestions",
  "supplies",
  "snags",
] as const;
export type QueueKind = (typeof QUEUES)[number];
export type QueueCount = {
  count: number;
  late: number;
  /** The project manager's questions: the complete screen's filter showing exactly these. */
  pmFilter?: PmFilter;
};

/** The model's requirement proposals a person decides. */
export const requirementsToDecide = (rows: readonly RequirementRow[]) =>
  rows.filter((r) => r.status === "proposed");

/** The interface items a person decides. */
export const interfacesToDecide = (items: readonly InterfaceItem[]) =>
  items.filter((i) => i.review === "proposed");

/** The site decisions and actions a person decides. */
export const siteDecisionsToDecide = (items: readonly SiteDecision[]) =>
  items.filter((d) => d.review === "proposed");

/** The findings of a run no person sorted yet; a stopped run is sorted no further. */
export const findingsToTriage = (run: RunView | null) =>
  run && run.state !== "cancelled"
    ? run.findings.filter((f) => (f.triage?.status ?? "to_triage") === "to_triage")
    : [];

type PartyLike = {
  kind: string;
  members: readonly { revoked: boolean }[];
  invitations: readonly unknown[];
};

/** A project with nobody but its lead: no other account, no invitation, no design office's. */
export const teamAlone = (parties: readonly PartyLike[]) => {
  const internal = parties.find((p) => p.kind === "internal");
  return (
    internal !== undefined &&
    internal.members.filter((m) => !m.revoked).length <= 1 &&
    parties.every((p) => p.invitations.length === 0) &&
    parties.every((p) => p.kind === "internal" || p.members.every((m) => m.revoked))
  );
};

const has = (roles: readonly ProjectRole[], ...wanted: ProjectRole[]) =>
  wanted.some((r) => roles.includes(r));

/** A card's list could not be read (a screen refusing the account): no card, never a zero. */
const quietly = <T>(read: Promise<T>) => read.catch(() => null);

/** The counts of the cards this person may act on, read in parallel. */
export async function readQueues(
  projectId: string,
  roles: readonly ProjectRole[],
): Promise<Partial<Record<QueueKind, QueueCount>>> {
  const data = { projectId };
  const [parties, review, requirements, interfaces, decisions, added, pm, supplies, snags] =
    await Promise.all([
      // A project lead invites the team (grant and invitations: administrators).
      has(roles, "administrator") ? quietly(getParties({ data })) : null,
      // R83: the project owner, an administrator or a change manager sorts the findings.
      has(roles, "administrator", "change_manager") ? quietly(getBaselineReview({ data })) : null,
      // decide_requirement: a change manager, an approver or a compliance officer.
      has(roles, "change_manager", "approver", "compliance_officer")
        ? quietly(listRequirements({ data }))
        : null,
      quietly(getInterfaces({ data })),
      quietly(getSiteDecisions({ data })),
      quietly(getAddedEntries({ data })),
      quietly(getPmQuestions({ data: { projectId, source: {} } })),
      // require_equipment_writer: a producer, a change manager, a checker or an approver.
      has(roles, "producer", "change_manager", "checker", "approver")
        ? quietly(getSupplies({ data }))
        : null,
      quietly(getSnags({ data })),
    ]);
  const out: Partial<Record<QueueKind, QueueCount>> = {};
  const put = (kind: QueueKind, count: number, late = 0, pmFilter?: PmFilter) => {
    if (count > 0) out[kind] = { count, late, ...(pmFilter ? { pmFilter } : {}) };
  };
  if (parties?.canManage) put("team", teamAlone(parties.parties) ? 1 : 0);
  if (review?.readable) put("findings", findingsToTriage(review.run).length);
  if (requirements) put("requirements", requirementsToDecide(requirements.requirements).length);
  if (interfaces?.readable && interfaces.canWrite)
    put("interfaces", interfacesToDecide(interfaces.items).length);
  if (decisions?.readable && decisions.canWrite)
    put("siteDecisions", siteDecisionsToDecide(decisions.decisions).length);
  if (added?.canDecide) put("additions", added.entries.filter((e) => e.decision === null).length);
  if (pm?.internal && pm.canRaise) {
    // Ours to act on: a question not sent yet, one past its answer date, an answer that changes
    // the contract with no change order linked.
    const ours = pm.questions.filter(
      (q) => q.status === "open" || q.overdue || changesContractWithoutOrder(q),
    );
    // The card opens the filter that shows exactly these when there is one, every question else.
    const contract = ours.filter((q) => changesContractWithoutOrder(q));
    const pmFilter = ours.every((q) => isWaiting(q.status))
      ? "waiting"
      : contract.length === ours.length
        ? "contract"
        : undefined;
    put("pmQuestions", ours.length, pm.questions.filter((q) => q.overdue).length, pmFilter);
  }
  if (supplies)
    put(
      "supplies",
      supplies.lists.order_late.length + supplies.lists.to_order_soon.length,
      supplies.lists.order_late.length,
    );
  if (snags?.canAct)
    put(
      "snags",
      snags.rows.filter(toClear).length,
      snags.rows.filter((s) => overdue(s, snags.today)).length,
    );
  return out;
}
