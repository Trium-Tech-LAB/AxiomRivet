import { useHydrated } from "@tanstack/react-router";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import { selectClass } from "@/lib/utils";
import {
  acknowledgeFireSafety,
  bundleOf,
  decideRevision,
  GRANTED_ROLES,
  type GrantedRole,
  type getWorkflow,
  grantDerogation,
  grantRole,
  type ProjectRole,
  revokeRole,
  submitRevision,
} from "@/lib/workflow/workflow";

type Workflow = Awaited<ReturnType<typeof getWorkflow>>;
type Refusal = Exclude<Awaited<ReturnType<typeof submitRevision>>, { ok: true }>["error"];

const refusalKey = (error: Refusal): MessageKey => `workflow.errors.${error}`;

const has = (workflow: Workflow, ...roles: ProjectRole[]) =>
  roles.some((role) => workflow.roles.includes(role));

/** Submission and decisions of one deliverable. Buttons follow the caller's roles; the database
 * refuses anything else. */
export function WorkflowPanel({
  deliverableId,
  workflow,
}: {
  deliverableId: string;
  workflow: Workflow;
}) {
  const t = useT();
  const { act, pending, errorAlert } = useAction(refusalKey);
  const revisions = workflow.revisions.filter((r) => r.deliverableId === deliverableId);
  return (
    <section
      aria-label={t("workflow.title")}
      className="flex flex-col gap-3 rounded-md border border-dashed p-3"
    >
      <h3 className="text-sm font-semibold">{t("workflow.title")}</h3>
      {has(workflow, "producer") && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const label = String(new FormData(event.currentTarget).get("label") ?? "");
            void act(() => submitRevision({ data: { deliverableId, label } }));
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`label-${deliverableId}`}>{t("workflow.revisionLabel")}</Label>
            <Input id={`label-${deliverableId}`} name="label" required className="w-24" />
          </div>
          <Button type="submit" size="sm" disabled={pending}>
            {t("workflow.submit")}
          </Button>
        </form>
      )}
      {errorAlert}
      <ul className="flex flex-col gap-3">
        {revisions.map((revision) => (
          <li
            key={revision.id}
            aria-label={`${t("workflow.revision")} ${revision.label}`}
            className="flex flex-col gap-2 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {t("workflow.revision")} {revision.label}
              </span>
              {revision.stage && (
                <Badge data-testid="revision-stage" variant="outline">
                  {t(`workflow.stages.${revision.stage}`)}
                </Badge>
              )}
              {revision.stale && <Badge variant="destructive">{t("workflow.stale")}</Badge>}
            </div>
            <ul className="pl-4 text-muted-foreground">
              {revision.checks.map((c) => (
                <li key={c.checkId}>
                  {c.object}:{" "}
                  {c.state ? t(`checks.states.${c.state as "satisfied"}`) : t("checks.noResult")}
                  {c.assurance && ` (${t(`checks.assurance.${c.assurance}`)})`}
                  {c.indicative && ` \u00b7 ${t("validation.ruleIndicative")}`}
                  {c.state === "not_applicable" &&
                    c.computedState &&
                    ` \u2014 ${t(`checks.states.${c.computedState as "satisfied"}`)}${c.computedAssurance ? ` (${t(`checks.assurance.${c.computedAssurance}`)})` : ""}${c.computedIndicative ? ` \u00b7 ${t("validation.ruleIndicative")}` : ""}`}
                  {c.derogation && ` — ${t("workflow.derogation")}: ${c.derogation}`}
                  {c.acknowledged && ` — ${t("workflow.acknowledged")}`}
                </li>
              ))}
            </ul>
            <Decision revision={revision} workflow={workflow} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Decision({
  revision,
  workflow,
}: {
  revision: Workflow["revisions"][number];
  workflow: Workflow;
}) {
  const t = useT();
  const { act, pending, errorAlert } = useAction(refusalKey);
  const [reason, setReason] = useState("");
  const checking = revision.stage === "checking" && has(workflow, "checker", "compliance_officer");
  const approving =
    revision.stage === "approval" && has(workflow, "approver", "compliance_officer");
  if (!checking && !approving) return null;
  const stage = checking ? ("checking" as const) : ("approval" as const);
  const decide = (action: "validate" | "approve" | "return") =>
    act(() =>
      decideRevision({
        data: { revisionId: revision.id, stage, action, reason, digest: revision.digest },
      }),
    );
  // One signature covers every fire safety check on which the tool states nothing; the other
  // results that block take a reasoned derogation each.
  const toAcknowledge = revision.checks.filter(
    (c) => c.unstated && !c.acknowledged && !c.derogation,
  );
  const blocking = revision.checks.filter(
    (c) =>
      !c.derogation &&
      !c.unstated &&
      c.state !== "satisfied" &&
      !(c.state === "not_applicable" && (c.computedState ?? "satisfied") === "satisfied"),
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <Input
          aria-label={t("workflow.reason")}
          placeholder={t("workflow.reason")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-72"
        />
        <Button
          size="sm"
          disabled={pending}
          onClick={() => void decide(checking ? "validate" : "approve")}
        >
          {checking ? t("workflow.validate") : t("workflow.approve")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => void decide("return")}
        >
          {t("workflow.return")}
        </Button>
      </div>
      {approving && toAcknowledge.length > 0 && (
        <div
          data-testid="fire-safety-acknowledgement"
          className="flex flex-col gap-2 rounded-md border p-3"
        >
          <p>{t.plural("workflow.acknowledgement.intro", toAcknowledge.length)}</p>
          <ul className="pl-4 text-muted-foreground">
            {toAcknowledge.map((c) => (
              <li key={c.checkId}>{c.object}</li>
            ))}
          </ul>
          <p className="text-muted-foreground">{t("workflow.acknowledgement.scope")}</p>
          <div>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() =>
                void act(() =>
                  acknowledgeFireSafety({
                    data: {
                      revisionId: revision.id,
                      resultIds: toAcknowledge.flatMap((c) => (c.resultId ? [c.resultId] : [])),
                    },
                  }),
                )
              }
            >
              {t("workflow.acknowledgement.sign")}
            </Button>
          </div>
        </div>
      )}
      {approving &&
        blocking.map((c) => (
          <Button
            key={c.checkId}
            size="sm"
            variant="outline"
            disabled={pending || !reason.trim()}
            onClick={() =>
              void act(() =>
                grantDerogation({ data: { revisionId: revision.id, checkId: c.checkId, reason } }),
              )
            }
          >
            {t("workflow.grantDerogation", { object: c.object })}
          </Button>
        ))}
      {errorAlert}
    </div>
  );
}

/**
 * One line per member and role bundle: the database writes a bundle's rows together, so a
 * member's rows show as the granted role of each bundle (a retired role shows as itself).
 */
function memberBundles(members: Workflow["members"]) {
  const seen = new Set<string>();
  const lines: (Workflow["members"][number] & { role: ProjectRole })[] = [];
  for (const m of members) {
    const role = bundleOf(m.role) ?? m.role;
    const key = `${m.user_id}-${role}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push({ ...m, role });
  }
  return lines;
}

/** Members and roles; project leads grant roles. */
export function MembersPanel({
  projectId,
  ownerId,
  workflow,
}: {
  projectId: string;
  /** The owner's administrator role cannot be removed: no button offers it. */
  ownerId: string;
  workflow: Workflow;
}) {
  const t = useT();
  const { act, pending, errorAlert } = useAction(refusalKey);
  // A click before hydration would be lost.
  const hydrated = useHydrated();
  return (
    <section aria-labelledby="members-title" className="flex flex-col gap-3">
      <h2 id="members-title" className="text-lg font-semibold">
        {t("workflow.members")}
      </h2>
      <ul className="text-sm">
        {memberBundles(workflow.members).map((m) => (
          <li
            key={`${m.user_id}-${m.role}`}
            className="flex flex-wrap items-center gap-2"
            data-testid="member-role"
          >
            {m.email} — {t(`workflow.roles.${m.role}`)}
            {m.user_id === ownerId && m.role === "administrator" && (
              <span className="text-muted-foreground" data-testid="member-owner">
                {t("workflow.owner")}
              </span>
            )}
            {has(workflow, "administrator") &&
              !(
                (m.user_id === workflow.userId || m.user_id === ownerId) &&
                m.role === "administrator"
              ) && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2"
                  disabled={pending || !hydrated}
                  onClick={() => {
                    const role = t(`workflow.roles.${m.role}`);
                    if (!window.confirm(t("workflow.confirmRevoke", { role, email: m.email })))
                      return;
                    void act(() =>
                      revokeRole({ data: { projectId, userId: m.user_id, role: m.role } }),
                    );
                  }}
                >
                  {t("workflow.revoke")}
                </Button>
              )}
          </li>
        ))}
      </ul>
      {has(workflow, "administrator") && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void act(() =>
              grantRole({
                data: {
                  projectId,
                  email: String(form.get("email")),
                  role: String(form.get("role")) as GrantedRole,
                },
              }),
            );
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="member-email">{t("workflow.email")}</Label>
            <Input id="member-email" name="email" type="email" required className="w-64" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="member-role">{t("workflow.role")}</Label>
            <select id="member-role" name="role" className={selectClass}>
              {GRANTED_ROLES.map((role) => (
                <option key={role} value={role}>
                  {t(`workflow.roles.${role}`)}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" size="sm" disabled={pending}>
            {t("workflow.grant")}
          </Button>
          <p className="basis-full text-xs text-muted-foreground" data-testid="no-self-grant">
            {t("workflow.noSelfGrant")}
          </p>
          <ul className="basis-full text-xs text-muted-foreground" data-testid="role-help">
            <li>{t("workflow.roleHelp.lead")}</li>
            <li>{t("workflow.roleHelp.contributor")}</li>
            <li>{t("workflow.roleHelp.approver")}</li>
            <li>{t("workflow.roleHelp.reader")}</li>
            <li>{t("workflow.ownerHasAll")}</li>
            <li>{t("workflow.revokeExpels")}</li>
          </ul>
        </form>
      )}
      {errorAlert}
    </section>
  );
}
