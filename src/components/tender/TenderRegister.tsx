// R89: the tender register. The findings of the latest readings, each with its sources and the
// status a person gave it. No score and no colour on a finding: counts by status, each opening
// the list it counts.
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Side } from "@/components/tender/TenderComparison";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/components/use-action";
import { useDateFormat, useT } from "@/i18n";
import {
  COMMON,
  TENDER_CHANGES,
  TENDER_DISMISS_REASONS,
  TENDER_PASSES,
  TENDER_TRIAGE,
  type TenderDismissReason,
  type TenderTriage,
} from "@/lib/tender/register";
import type { RegisterFilter, TriageError } from "@/lib/tender/register.server";
import type { getTenderRegister } from "@/lib/tender/tender";
import { exportTenderQuestionsFn, triageTenderFindingFn } from "@/lib/tender/tender";
import { selectClass } from "@/lib/utils";

type Register = NonNullable<Awaited<ReturnType<typeof getTenderRegister>>>;
type Finding = Register["findings"][number];

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Hands a file the server built to the browser. */
export function saveFile(file: { fileName: string; base64: string }) {
  const url = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], { type: XLSX }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = file.fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function TriageForm({ finding }: { finding: Finding }) {
  const t = useT();
  const id = useId();
  const triage = useServerFn(triageTenderFindingFn);
  const action = useAction<TriageError>((error) => `tender.register.errors.${error}`);
  const [status, setStatus] = useState<TenderTriage>(
    finding.status === "to_triage" ? "dismissed" : finding.status,
  );
  // What the finding holds now is what the form starts from: recording it again changes nothing.
  const [reason, setReason] = useState<TenderDismissReason>(
    finding.reason ?? "legitimate_difference",
  );
  const [note, setNote] = useState(finding.note ?? "");
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">{t("tender.register.triage.title")}</summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(() =>
            triage({
              data: {
                findingId: finding.id,
                status,
                reason: status === "dismissed" ? reason : null,
                note: note.trim() || null,
              },
            }),
          );
        }}
      >
        {action.errorAlert}
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-status`}>{t("tender.register.triage.status")}</Label>
          <select
            id={`${id}-status`}
            className={selectClass}
            value={status}
            onChange={(event) => setStatus(event.target.value as TenderTriage)}
            data-testid="tender-triage-status"
          >
            {TENDER_TRIAGE.map((s) => (
              <option key={s} value={s} disabled={s === "question" && !finding.contractSided}>
                {t(`tender.register.statuses.${s}`)}
              </option>
            ))}
          </select>
        </div>
        {status === "dismissed" && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-reason`}>{t("tender.register.triage.reason")}</Label>
            <select
              id={`${id}-reason`}
              className={selectClass}
              value={reason}
              onChange={(event) => setReason(event.target.value as TenderDismissReason)}
              data-testid="tender-triage-reason"
            >
              {TENDER_DISMISS_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`tender.register.reasons.${r}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-note`}>
            {t(
              status === "watch_point"
                ? "tender.register.triage.noteWatchPoint"
                : "tender.register.triage.note",
            )}
          </Label>
          <Textarea
            id={`${id}-note`}
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
            data-testid="tender-triage-note"
          />
        </div>
        <div>
          <Button size="sm" type="submit" disabled={action.busy} data-testid="tender-triage-save">
            {t("tender.register.triage.save")}
          </Button>
        </div>
      </form>
    </details>
  );
}

function FindingCard({
  finding,
  codeOf,
  canWrite,
}: {
  finding: Finding;
  codeOf: Map<string, string>;
  canWrite: boolean;
}) {
  const t = useT();
  const date = useDateFormat();
  const detail = finding.detail;
  const text = (value: unknown) =>
    typeof value === "string" && value !== "" ? value : t("tender.comparison.findings.noValue");
  const written = (side: "tender" | "baseline") =>
    [detail[`${side}_quantity`], detail[`${side}_unit`]]
      .filter((v) => typeof v === "string" && v !== "")
      .join(" ");
  const quantities = written("tender") !== "" || written("baseline") !== "";
  const reasoned = (reason: TenderDismissReason | null, note: string | null) =>
    `${reason ? ` · ${t(`tender.register.reasons.${reason}`)}` : ""}${note ? ` · ${note}` : ""}`;
  return (
    <li
      className="flex flex-col gap-3 rounded-xl border p-4"
      data-testid="tender-register-finding"
      data-kind={finding.kind}
      data-status={finding.status}
      data-change={finding.change ?? ""}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{t(`tender.findingKinds.${finding.kind}`)}</span>
        <Badge variant="outline">
          {finding.workPackageIds.length === 0
            ? t("tender.register.common")
            : finding.workPackageIds
                .map((wp) => t("tender.register.workPackage", { code: codeOf.get(wp) ?? "" }))
                .join(", ")}
        </Badge>
        <Badge variant="outline" data-testid="tender-register-status">
          {t(`tender.register.statuses.${finding.status}`)}
        </Badge>
        {finding.change && (
          <Badge variant="outline" data-testid="tender-register-change">
            {t(`tender.register.changes.${finding.change}`)}
          </Badge>
        )}
        {finding.informative && <Badge variant="outline">{t("tender.register.informative")}</Badge>}
      </div>
      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
        <span>{t(`tender.register.passes.${finding.pass}`)}</span>
        {typeof detail.article === "string" && (
          <span>{t("tender.comparison.findings.article", { article: detail.article })}</span>
        )}
        {typeof detail.mention === "string" && (
          <span>{t("tender.coverage.findings.mention", { mention: detail.mention })}</span>
        )}
        {finding.kind === "piece_differs" && (
          <span>
            {t("tender.comparison.findings.indices", {
              tender: text(detail.tender_index),
              baseline: text(detail.baseline_index),
            })}
          </span>
        )}
        {quantities && (
          <span>
            {t("tender.comparison.findings.quantities", {
              tender: text(written("tender")),
              baseline: text(written("baseline")),
            })}
          </span>
        )}
      </div>
      <div className="grid gap-4 text-sm md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium">
            {t("tender.comparison.findings.columns.tender")}
          </span>
          <Side finding={finding} side="tender" />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium">
            {t("tender.comparison.findings.columns.baseline")}
          </span>
          <Side finding={finding} side="baseline" />
        </div>
      </div>
      {finding.status !== "to_triage" && finding.decidedAt && (
        <p className="text-xs text-muted-foreground" data-testid="tender-register-decision">
          {t("tender.register.by", {
            status: t(`tender.register.statuses.${finding.status}`),
            date: date.format(new Date(finding.decidedAt)),
          })}
          {reasoned(finding.reason, finding.note)}
        </p>
      )}
      {finding.earlier && (
        <p className="text-xs text-muted-foreground" data-testid="tender-register-earlier">
          {t("tender.register.earlier", {
            status: t(`tender.register.statuses.${finding.earlier.status}`),
          })}
          {reasoned(finding.earlier.reason, finding.earlier.note)}
        </p>
      )}
      {!finding.contractSided && (
        <p className="text-xs text-muted-foreground">{t("tender.register.internalOnly")}</p>
      )}
      <div className="flex flex-wrap items-start gap-4">
        {canWrite && finding.change !== "lifted" && (
          // A recorded status gives a fresh form, closed, starting from that status.
          <TriageForm key={finding.decidedAt ?? "none"} finding={finding} />
        )}
        <FeedbackButton kind="tender_finding" subjectId={finding.id} />
      </div>
    </li>
  );
}

export function TenderRegister({
  projectId,
  register,
  filter,
  show,
}: {
  projectId: string;
  register: Register;
  filter: RegisterFilter;
  /** Lists other findings: the page's address carries the filter and the page. */
  show: (filter: RegisterFilter, page?: number) => void;
}) {
  const t = useT();
  const date = useDateFormat();
  const exportQuestions = useServerFn(exportTenderQuestionsFn);
  const [exporting, setExporting] = useState(false);
  const codeOf = new Map(register.workPackages.map((wp) => [wp.id, wp.code]));
  const choose = <K extends keyof RegisterFilter>(name: K, value: string) =>
    show({ ...filter, [name]: value === "" ? undefined : (value as RegisterFilter[K]) });
  const select = (
    name: keyof RegisterFilter,
    label: string,
    options: { value: string; label: string }[],
  ) => (
    <label className="flex flex-col gap-1 text-sm">
      <span>{label}</span>
      <select
        className={selectClass}
        value={filter[name] ?? ""}
        onChange={(event) => choose(name, event.target.value)}
        data-testid={`tender-register-filter-${name}`}
      >
        <option value="">{t("tender.register.filters.all")}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("tender.register.title")}
        </h1>
        <p className="font-medium">{t("tender.statement")}</p>
        <p className="text-sm text-muted-foreground">{t("tender.register.intro")}</p>
        <p className="flex flex-wrap gap-4 text-sm">
          <Link
            to="/projects/$projectId/tender"
            params={{ projectId }}
            className="text-link hover:underline"
          >
            {t("tender.register.back")}
          </Link>
          <Link
            to="/projects/$projectId/tender-handover"
            params={{ projectId }}
            className="text-link hover:underline"
          >
            {t("tender.register.handover")}
          </Link>
        </p>
      </div>
      {register.readings.some((r) => r.indicative) && (
        <Alert>
          <AlertDescription>{t("tender.register.notValidated")}</AlertDescription>
        </Alert>
      )}
      {register.readings.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("tender.register.noReading")}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
          {register.readings.map((r) => (
            <li key={r.pass}>
              {t("tender.register.readingOf", {
                pass: t(`tender.register.passes.${r.pass}`),
                date: date.format(new Date(r.recordedAt)),
              })}
            </li>
          ))}
        </ul>
      )}

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm" aria-label={t("tender.register.countsTable")}>
          <tbody>
            {TENDER_TRIAGE.map((status) => (
              <tr key={status} className="border-t first:border-t-0" data-count={status}>
                <th scope="row" className="px-3 py-1.5 text-left font-normal">
                  <Link
                    to="/projects/$projectId/tender-register"
                    params={{ projectId }}
                    search={{ status }}
                    className="text-link hover:underline"
                  >
                    {t(`tender.register.statuses.${status}`)}
                  </Link>
                </th>
                <td className="px-3 py-1.5 text-right tabular-nums">{register.counts[status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {register.counts.lifted > 0 && (
        <p className="text-sm">
          <Link
            to="/projects/$projectId/tender-register"
            params={{ projectId }}
            search={{ change: "lifted" }}
            className="text-link hover:underline"
            data-testid="tender-register-lifted"
          >
            {t.plural("tender.register.lifted", register.counts.lifted)}
          </Link>
        </p>
      )}
      {register.questionsWithheld > 0 && (
        <Alert data-testid="tender-register-withheld">
          <AlertDescription>
            {t.plural("tender.register.questionsWithheld", register.questionsWithheld)}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <div>
          <Button
            variant="outline"
            disabled={exporting}
            onClick={async () => {
              setExporting(true);
              try {
                const file = await exportQuestions({ data: { projectId } });
                if (file.ok) saveFile(file);
              } finally {
                setExporting(false);
              }
            }}
          >
            {t("tender.register.export.button")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("tender.register.export.hint")}</p>
      </div>
      {!register.canWrite && (
        <p className="text-sm text-muted-foreground">{t("tender.register.triage.forbidden")}</p>
      )}

      <section className="flex flex-col gap-4" aria-labelledby="tender-register-list">
        <h2 id="tender-register-list" className="text-lg font-semibold">
          {t("tender.register.filters.title")}
        </h2>
        <div className="flex flex-wrap items-end gap-3">
          {select(
            "status",
            t("tender.register.filters.status"),
            TENDER_TRIAGE.map((s) => ({ value: s, label: t(`tender.register.statuses.${s}`) })),
          )}
          {select(
            "pass",
            t("tender.register.filters.pass"),
            TENDER_PASSES.map((p) => ({ value: p, label: t(`tender.register.passes.${p}`) })),
          )}
          {select(
            "change",
            t("tender.register.filters.change"),
            TENDER_CHANGES.map((c) => ({ value: c, label: t(`tender.register.changes.${c}`) })),
          )}
          {select("workPackage", t("tender.register.filters.workPackage"), [
            ...register.workPackages.map((wp) => ({ value: wp.id, label: wp.code })),
            { value: COMMON, label: t("tender.register.common") },
          ])}
          {select("listed", t("tender.register.filters.listed"), [
            { value: "gaps", label: t("tender.register.filters.gaps") },
            { value: "information", label: t("tender.register.filters.information") },
          ])}
          <Button variant="ghost" onClick={() => show({})}>
            {t("tender.register.filters.reset")}
          </Button>
        </div>
        <p className="text-sm" data-testid="tender-register-total" data-total={register.total}>
          {t.plural("tender.register.total", register.total)}
          {register.pages > 1 &&
            ` · ${t("tender.register.page", { page: register.page + 1, pages: register.pages })}`}
        </p>
        {register.findings.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("tender.register.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-3" aria-label={t("tender.register.table")}>
            {register.findings.map((finding) => (
              <FindingCard
                key={finding.id}
                finding={finding}
                codeOf={codeOf}
                canWrite={register.canWrite}
              />
            ))}
          </ul>
        )}
        {register.pages > 1 && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={register.page === 0}
              onClick={() => show(filter, register.page - 1)}
            >
              {t("tender.register.previous")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={register.page >= register.pages - 1}
              onClick={() => show(filter, register.page + 1)}
            >
              {t("tender.register.next")}
            </Button>
          </div>
        )}
      </section>
    </section>
  );
}
