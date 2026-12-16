import { createFileRoute, Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { ExportButton } from "@/components/ExportButton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import {
  acceptDueProposalFn,
  assignRemarkFn,
  confirmRemarkDueFn,
  type DueOrigin,
  disagrees,
  FOLLOW_STATUSES,
  type FollowStatus,
  getFollowUp,
  isLate,
  nextFollowStatuses,
  recordRemarkStatusFn,
  STATUS_SOURCES,
  type StatusSource,
  setDueRuleFn,
  setRemarkDueFn,
  setRemarkWorkPackageFn,
} from "@/lib/follow-up/follow-up";
import { selectClass } from "@/lib/utils";

export const Route = createFileRoute("/_app/projects/$projectId_/follow-up")({
  loader: ({ params }) => getFollowUp({ data: { projectId: params.projectId } }),
  component: FollowUpPage,
});

type Data = Awaited<ReturnType<typeof getFollowUp>>;
type Remark = Data["remarks"][number];
type Refusal = "forbidden" | "refused" | "stale" | "invalid";

const refusalKey = (error: Refusal): MessageKey => `followUp.errors.${error}`;

function FollowUpPage() {
  const t = useT();
  const data = Route.useLoaderData();
  const { projectId } = Route.useParams();
  const id = useId();
  const [status, setStatus] = useState<FollowStatus | "all">("all");
  const [workPackage, setWorkPackage] = useState("all");
  const [assignee, setAssignee] = useState("all");
  const [lateOnly, setLateOnly] = useState(false);
  const shown = data.remarks.filter(
    (r) =>
      (status === "all" || r.status === status) &&
      (workPackage === "all" ||
        (workPackage === "none" ? r.workPackageId === null : r.workPackageId === workPackage)) &&
      (assignee === "all" ||
        (assignee === "none" ? r.assigneeId === null : r.assigneeId === assignee)) &&
      (!lateOnly || isLate(r.dueOn, r.status, data.today)),
  );
  return (
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex max-w-3xl flex-col gap-2">
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
            {t("followUp.title")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("followUp.intro")}</p>
        </div>
        <ExportButton projectId={projectId} />
      </div>
      {data.canSetRule && <DueRule projectId={projectId} rule={data.rule} />}
      {data.remarks.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("followUp.none")}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3 text-sm">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-status`}>{t("followUp.filters.status")}</Label>
              <select
                id={`${id}-status`}
                className={selectClass}
                value={status}
                onChange={(e) => setStatus(e.target.value as FollowStatus | "all")}
              >
                <option value="all">{t("followUp.filters.all")}</option>
                {FOLLOW_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`followUp.status.${s}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-wp`}>{t("followUp.filters.workPackage")}</Label>
              <select
                id={`${id}-wp`}
                className={selectClass}
                value={workPackage}
                onChange={(e) => setWorkPackage(e.target.value)}
              >
                <option value="all">{t("followUp.filters.all")}</option>
                <option value="none">{t("followUp.noWorkPackage")}</option>
                {data.workPackages.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-assignee`}>{t("followUp.filters.assignee")}</Label>
              <select
                id={`${id}-assignee`}
                className={selectClass}
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
              >
                <option value="all">{t("followUp.filters.all")}</option>
                <option value="none">{t("followUp.filters.unassigned")}</option>
                {data.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.email}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex h-9 items-center gap-2">
              <input
                type="checkbox"
                checked={lateOnly}
                onChange={(e) => setLateOnly(e.target.checked)}
              />
              {t("followUp.filters.lateOnly")}
            </label>
            <span className="h-9 content-center text-muted-foreground" data-testid="follow-count">
              {t("followUp.count", { shown: shown.length, total: data.remarks.length })}
            </span>
          </div>
          <ol className="flex flex-col gap-3">
            {shown.map((remark) => (
              <RemarkCard key={remark.id} remark={remark} data={data} />
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function DueRule({ projectId, rule }: { projectId: string; rule: Data["rule"] }) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction(refusalKey);
  const [basis, setBasis] = useState<"sheet" | "delay" | "calibrated">(rule.basis);
  const [days, setDays] = useState(String(rule.delayDays ?? 14));
  return (
    <section
      aria-label={t("followUp.rule.title")}
      className="flex flex-col gap-2 rounded-md border p-4 text-sm"
    >
      <h2 className="font-semibold">{t("followUp.rule.title")}</h2>
      <p className="text-muted-foreground">{t("followUp.rule.intro")}</p>
      <p data-testid="due-rule">
        {rule.basis === "delay"
          ? t("followUp.rule.current.delay", { days: rule.delayDays ?? 0 })
          : rule.basis === "calibrated"
            ? rule.delayDays
              ? t("followUp.rule.current.calibrated", { days: rule.delayDays })
              : t("followUp.rule.current.calibratedNoFallback")
            : t("followUp.rule.current.sheet")}
      </p>
      {errorAlert}
      <div className="flex flex-wrap items-end gap-3">
        {(["sheet", "delay", "calibrated"] as const).map((b) => (
          <label key={b} className="flex h-9 items-center gap-2">
            <input
              type="radio"
              name={`${id}-basis`}
              checked={basis === b}
              onChange={() => setBasis(b)}
            />
            {t(`followUp.rule.${b}`)}
          </label>
        ))}
        {basis !== "sheet" && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-days`}>
              {basis === "calibrated" ? t("followUp.rule.fallbackDays") : t("followUp.rule.days")}
            </Label>
            <Input
              id={`${id}-days`}
              type="number"
              min={1}
              max={365}
              className="w-24"
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </div>
        )}
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={() =>
            void act(() =>
              setDueRuleFn({
                data: {
                  projectId,
                  basis,
                  delayDays: basis !== "sheet" ? Number(days) || null : null,
                },
              }),
            )
          }
        >
          {t("followUp.rule.save")}
        </Button>
      </div>
    </section>
  );
}

function RemarkCard({ remark, data }: { remark: Remark; data: Data }) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction(refusalKey);
  const [due, setDue] = useState(remark.dueSource === "manual" ? (remark.dueOn ?? "") : "");
  // The fields that change a remark stay folded: the list reads as one line per remark.
  const [editing, setEditing] = useState(false);
  const editPanel = `${id}-edit`;
  const late = isLate(remark.dueOn, remark.status, data.today);
  const minutesLabel = (documentId: string | null) => {
    const m = data.minutes.find((x) => x.id === documentId);
    if (!m) return "";
    return m.number && m.on
      ? t("followUp.minutesLabel", { number: m.number, date: m.on })
      : m.fileName;
  };
  const sourceText = () => {
    if (!remark.statusSource) return "";
    const kind = t(`followUp.sources.${remark.statusSource}`);
    const detail =
      remark.statusSource === "review_code"
        ? t("followUp.sourceDetail.review_code", { code: remark.statusReviewCode ?? "" })
        : remark.statusSource === "meeting_minutes"
          ? t("followUp.sourceDetail.meeting_minutes", {
              minutes: minutesLabel(remark.statusDocumentId),
            })
          : "";
    const note = remark.statusNote
      ? t("followUp.sourceDetail.written", { note: remark.statusNote })
      : "";
    return [kind, detail, note].filter(Boolean).join(", ");
  };
  const remarkProjectId = Route.useParams().projectId;
  return (
    <li
      id={`item-${remark.id}`}
      aria-label={remark.text.slice(0, 80)}
      data-testid="follow-remark"
      className="flex flex-col gap-3 rounded-md border p-4 text-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="max-w-3xl whitespace-pre-wrap">{remark.text}</p>
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline" data-testid="follow-status">
            {t(`followUp.status.${remark.status}`)}
          </Badge>
          {late && (
            <Badge variant="destructive" data-testid="follow-late">
              {t("followUp.late")}
            </Badge>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {remark.source}
        {remark.itemMark ? ` · ${remark.itemMark}` : ""}
        {" · "}
        <Link
          to="/projects/$projectId/pm-questions"
          params={{ projectId: remarkProjectId }}
          search={{ remark: remark.id }}
          className="text-link hover:underline"
        >
          {t("pmQuestions.fromRemark")}
        </Link>
      </p>
      {disagrees(remark.status, remark.thread) && (
        <Alert variant="destructive" data-testid="follow-disagreement">
          <AlertDescription>{t("followUp.disagreement")}</AlertDescription>
        </Alert>
      )}
      {errorAlert}
      <div className="flex flex-wrap items-start gap-x-6 gap-y-1">
        <span>
          <span className="text-muted-foreground">{t("followUp.workPackage")} </span>
          {data.workPackages.find((w) => w.id === remark.workPackageId)?.code ??
            t("followUp.noWorkPackage")}
        </span>
        <span>
          <span className="text-muted-foreground">{t("followUp.assignee")} </span>
          {remark.assignee ?? t("followUp.nobody")}
        </span>
        <div className="flex gap-1">
          <span className="text-muted-foreground">{t("followUp.dueOn")}</span>
          <p data-testid="follow-due">
            {remark.dueOn ?? t("followUp.noDue")}
            {remark.dueSource && (
              <span className="text-muted-foreground">
                {" · "}
                {dueSourceText(t, remark)}
                {data.calibrationIndicative &&
                  (remark.dueSource === "calibrated" || remark.proposedOn) &&
                  ` · ${t("register.calibration.indicative")}`}
              </span>
            )}
          </p>
        </div>
        {(data.canSetWorkPackage || data.canFollow) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="ml-auto"
            aria-expanded={editing}
            aria-controls={editPanel}
            onClick={() => setEditing((open) => !open)}
          >
            {t(editing ? "followUp.editClose" : "followUp.edit")}
          </Button>
        )}
      </div>
      {editing && (
        <div id={editPanel} className="flex flex-col gap-3 rounded-md bg-muted/40 p-3">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-wp`}>{t("followUp.workPackage")}</Label>
              {data.canSetWorkPackage ? (
                <select
                  id={`${id}-wp`}
                  className={selectClass}
                  value={remark.workPackageId ?? ""}
                  disabled={busy}
                  onChange={(e) =>
                    e.target.value &&
                    void act(() =>
                      setRemarkWorkPackageFn({
                        data: { commentId: remark.id, workPackageId: e.target.value },
                      }),
                    )
                  }
                >
                  <option value="" disabled>
                    {t("followUp.noWorkPackage")}
                  </option>
                  {data.workPackages.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} · {w.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span id={`${id}-wp`}>
                  {data.workPackages.find((w) => w.id === remark.workPackageId)?.code ??
                    t("followUp.noWorkPackage")}
                </span>
              )}
              {!remark.workPackageId && remark.mappedWorkPackage && (
                <span className="text-xs text-muted-foreground">
                  {t("followUp.sheetSaid", { text: remark.mappedWorkPackage })}
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-assignee`}>{t("followUp.assignee")}</Label>
              {data.canFollow ? (
                <select
                  id={`${id}-assignee`}
                  className={selectClass}
                  value={remark.assigneeId ?? ""}
                  disabled={busy}
                  onChange={(e) =>
                    void act(() =>
                      assignRemarkFn({
                        data: { commentId: remark.id, assigneeId: e.target.value || null },
                      }),
                    )
                  }
                >
                  <option value="">{t("followUp.nobody")}</option>
                  {data.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.email}
                    </option>
                  ))}
                </select>
              ) : (
                <span id={`${id}-assignee`}>{remark.assignee ?? t("followUp.nobody")}</span>
              )}
            </div>
            <div className="flex flex-col gap-1">
              {remark.proposedOn && (
                <div className="flex flex-wrap items-center gap-2" data-testid="due-proposal">
                  <span>
                    {t("followUp.proposal", {
                      date: remark.proposedOn,
                      days: remark.proposedDays ?? 0,
                      from: remark.proposedFrom ?? "",
                    })}
                  </span>
                  {data.canFollow && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void act(() =>
                          acceptDueProposalFn({
                            data: { commentId: remark.id, expectedOn: remark.proposedOn as string },
                          }),
                        )
                      }
                    >
                      {t("followUp.acceptProposal")}
                    </Button>
                  )}
                </div>
              )}
              {data.canFollow &&
                remark.dueOn &&
                (remark.dueSource === "delay" || remark.dueSource === "calibrated") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="w-fit"
                    disabled={busy}
                    onClick={() =>
                      void act(() => confirmRemarkDueFn({ data: { commentId: remark.id } }))
                    }
                  >
                    {t("followUp.confirmDue")}
                  </Button>
                )}
              {/* What the sheet wrote, whenever it is not the date shown as written (31/01 or 01/31). */}
              {remark.mappedDueText && remark.mappedDueText !== remark.dueOn && (
                <span className="text-xs text-muted-foreground">
                  {t("followUp.sheetSaid", { text: remark.mappedDueText })}
                </span>
              )}
              {data.canFollow && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="date"
                    aria-label={t("followUp.dueOn")}
                    className="w-40"
                    value={due}
                    onChange={(e) => setDue(e.target.value)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || !due}
                    onClick={() =>
                      void act(() => setRemarkDueFn({ data: { commentId: remark.id, dueOn: due } }))
                    }
                  >
                    {t("followUp.saveDue")}
                  </Button>
                  {remark.dueSource === "manual" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setDue("");
                        void act(() =>
                          setRemarkDueFn({ data: { commentId: remark.id, dueOn: null } }),
                        );
                      }}
                    >
                      {t("followUp.clearDue")}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
          {data.canFollow && <StatusForm remark={remark} data={data} act={act} busy={busy} />}
        </div>
      )}
      <p data-testid="follow-recorded">
        {remark.recorded
          ? t("followUp.recorded", {
              who: remark.statusBy ?? "",
              date: (remark.statusAt ?? "").slice(0, 10),
              source: sourceText(),
            })
          : t("followUp.notRecorded")}
      </p>
      {(remark.thread || remark.reply) && (
        <p className="text-muted-foreground" data-testid="follow-signals">
          {t("followUp.signals")}:{" "}
          {[remark.thread, remark.reply]
            .filter((s) => s !== null)
            .map((s) => t(`chains.signals.${s}`))
            .join(" · ")}
        </p>
      )}
    </li>
  );
}

function StatusForm({
  remark,
  data,
  act,
  busy,
}: {
  remark: Remark;
  data: Data;
  act: ReturnType<typeof useAction>["act"];
  busy: boolean;
}) {
  const t = useT();
  const id = useId();
  const next = nextFollowStatuses(remark.status, remark.recorded);
  const [status, setStatus] = useState<FollowStatus>(next[0] ?? "answered");
  const [source, setSource] = useState<StatusSource>("note");
  const [code, setCode] = useState("");
  const [minutes, setMinutes] = useState("");
  const [note, setNote] = useState("");
  const chosen = next.includes(status) ? status : (next[0] ?? status);
  const ready =
    source === "review_code"
      ? code.trim() !== ""
      : source === "meeting_minutes"
        ? minutes !== ""
        : note.trim() !== "";
  return (
    <fieldset className="flex flex-wrap items-end gap-2 border-t pt-3">
      <legend className="sr-only">{t("followUp.record")}</legend>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-status`}>{t("followUp.newStatus")}</Label>
        <select
          id={`${id}-status`}
          className={selectClass}
          value={chosen}
          onChange={(e) => setStatus(e.target.value as FollowStatus)}
        >
          {next.map((s) => (
            <option key={s} value={s}>
              {t(`followUp.status.${s}`)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-source`}>{t("followUp.source")}</Label>
        <select
          id={`${id}-source`}
          className={selectClass}
          value={source}
          onChange={(e) => setSource(e.target.value as StatusSource)}
        >
          {STATUS_SOURCES.map((s) => (
            <option key={s} value={s}>
              {t(`followUp.sources.${s}`)}
            </option>
          ))}
        </select>
      </div>
      {source === "review_code" && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-code`}>{t("followUp.reviewCode")}</Label>
          <Input
            id={`${id}-code`}
            className="w-28"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
      )}
      {source === "meeting_minutes" && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-minutes`}>{t("followUp.minutes")}</Label>
          <select
            id={`${id}-minutes`}
            className={selectClass}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
          >
            <option value="">{t("followUp.chooseMinutes")}</option>
            {data.minutes.map((m) => (
              <option key={m.id} value={m.id}>
                {m.number && m.on
                  ? t("followUp.minutesLabel", { number: m.number, date: m.on })
                  : m.fileName}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex min-w-64 flex-1 flex-col gap-1">
        <Label htmlFor={`${id}-note`}>{t("followUp.note")}</Label>
        <Input id={`${id}-note`} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <Button
        type="button"
        size="sm"
        disabled={busy || !ready}
        onClick={async () => {
          const { ok } = await act(() =>
            recordRemarkStatusFn({
              data: {
                commentId: remark.id,
                status: chosen,
                source,
                reviewCode: source === "review_code" ? code.trim() : null,
                documentId: source === "meeting_minutes" ? minutes : null,
                note: note.trim() || null,
              },
            }),
          );
          if (ok) {
            setCode("");
            setNote("");
          }
        }}
      >
        {t("followUp.record")}
      </Button>
    </fieldset>
  );
}

/** Where a due date comes from, in words; a frozen date names how it was communicated. */
function dueSourceText(t: ReturnType<typeof useT>, remark: Remark) {
  if ((remark.dueSource === "delay" || remark.dueSource === "calibrated") && !remark.dueFrom)
    return t("followUp.delayNoReturn");
  if (remark.dueSource === "frozen")
    return t("followUp.dueSource.frozen", {
      origin: t(`followUp.dueOrigin.${(remark.dueOrigin ?? "exported") as DueOrigin}`),
      from: remark.dueFrom ?? "",
      days: remark.dueDays ?? 0,
    });
  return t(
    `followUp.dueSource.${remark.dueSource as "manual" | "sheet" | "delay" | "calibrated"}`,
    {
      from: remark.dueFrom ?? "",
      days: remark.dueDays ?? 0,
    },
  );
}
