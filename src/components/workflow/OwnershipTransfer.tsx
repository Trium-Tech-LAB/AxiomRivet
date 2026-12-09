import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useDateFormat, useT } from "@/i18n";
import { selectClass } from "@/lib/utils";
import { type OwnerChange, type Transferable, transferOwnership } from "@/lib/workflow/ownership";

type Refusal = "forbidden" | "notEligible" | "invalid";
const refusalKey = (error: Refusal): MessageKey => `ownership.errors.${error}`;

/**
 * Audit lot 2b: the owner of a project, or a deployment administrator, passes it to another
 * account of the organisation, with a reason. The database decides who may receive it.
 */
export function OwnershipTransfer({ project }: { project: Transferable }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction(refusalKey);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const chosen = project.candidates.find((c) => c.userId === to);
  return (
    <form
      aria-label={t("ownership.formLabel", { name: project.name })}
      className="flex flex-col gap-2 text-sm"
      data-testid="ownership-transfer"
      onSubmit={(event) => {
        event.preventDefault();
        if (!chosen) return;
        if (!window.confirm(t("ownership.confirm", { name: project.name, email: chosen.email })))
          return;
        void act(() =>
          transferOwnership({ data: { projectId: project.projectId, to, reason } }),
        ).then((outcome) => {
          if (outcome.ok) {
            setTo("");
            setReason("");
          }
        });
      }}
    >
      <p data-testid="ownership-owner">{t("ownership.owner", { email: project.ownerEmail })}</p>
      {project.candidates.length === 0 ? (
        <p className="text-muted-foreground">{t("ownership.none")}</p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`owner-${project.projectId}`}>{t("ownership.newOwner")}</Label>
            <select
              id={`owner-${project.projectId}`}
              className={selectClass}
              value={to}
              onChange={(event) => setTo(event.target.value)}
              required
            >
              <option value="">{t("ownership.choose")}</option>
              {project.candidates.map((c) => (
                <option key={c.userId} value={c.userId}>
                  {c.email}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`owner-reason-${project.projectId}`}>{t("ownership.reason")}</Label>
            <Input
              id={`owner-reason-${project.projectId}`}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={2000}
              required
              className="w-72"
            />
          </div>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={busy || !to || !reason.trim()}
          >
            {t("ownership.transfer")}
          </Button>
        </div>
      )}
      {errorAlert}
    </form>
  );
}

/**
 * For a deployment administrator: every project of the deployment in one list, by name and
 * owner, then the transfer of the chosen one.
 */
export function OwnershipTransferChoice({ projects }: { projects: Transferable[] }) {
  const t = useT();
  const [projectId, setProjectId] = useState("");
  const chosen = projects.find((p) => p.projectId === projectId);
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-col gap-1">
        <Label htmlFor="owner-project">{t("ownership.project")}</Label>
        <select
          id="owner-project"
          className={`${selectClass} max-w-xl`}
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
        >
          <option value="">{t("ownership.chooseProject")}</option>
          {projects.map((p) => (
            <option key={p.projectId} value={p.projectId}>
              {t("ownership.projectOption", { name: p.name, email: p.ownerEmail })}
            </option>
          ))}
        </select>
      </div>
      {chosen && <OwnershipTransfer key={chosen.projectId} project={chosen} />}
    </div>
  );
}

/** The changes of owner of a project, with their reason, as the audit trail keeps them. */
export function OwnerChanges({ changes }: { changes: OwnerChange[] }) {
  const t = useT();
  const date = useDateFormat({ dateStyle: "short", timeStyle: "short" });
  return (
    <ul className="flex flex-col gap-1 text-sm" aria-label={t("ownership.history")}>
      {changes.map((c) => (
        <li key={c.id} data-testid="owner-change">
          {t(c.byDeploymentAdmin ? "ownership.changeByAdmin" : "ownership.change", {
            date: date.format(new Date(c.createdAt)),
            from: c.fromEmail,
            to: c.toEmail,
            author: c.authorEmail,
            reason: c.reason,
          })}
        </li>
      ))}
    </ul>
  );
}
