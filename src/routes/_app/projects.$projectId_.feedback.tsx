import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { subjectLabel } from "@/components/validation/subject";
import { type MessageKey, useLocale, useT } from "@/i18n";
import {
  exportFeedbackFn,
  getFeedback,
  sendBugReportFn,
  triageFeedbackFn,
} from "@/lib/feedback/feedback";
import { TRIAGE_DECISIONS } from "@/lib/feedback/values";
import { getProject } from "@/lib/projects";
import { selectClass } from "@/lib/utils";

export const Route = createFileRoute("/_app/projects/$projectId_/feedback")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, feedback] = await Promise.all([getProject({ data }), getFeedback({ data })]);
    return { project, feedback };
  },
  component: FeedbackPage,
});

type Loaded = Extract<Awaited<ReturnType<typeof getFeedback>>, { allowed: true }>;
type Report = Loaded["reports"][number];
type BugReport = Loaded["bugs"][number];
type SendResult = Awaited<ReturnType<typeof sendBugReportFn>>;

const LIMITS = [
  "silentMisses",
  "automationBias",
  "unevenReporting",
  "noSilence",
  "fireSafety",
] as const;

function FeedbackPage() {
  const t = useT();
  const { project, feedback } = Route.useLoaderData();
  const runExport = useServerFn(exportFeedbackFn);
  const download = async (reviewedComments: boolean) => {
    const result = await runExport({ data: { projectId: project.id, reviewedComments } });
    if (!result.ok) return;
    const url = URL.createObjectURL(new Blob([result.json], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${t("feedbackAdmin.exportFileStem")}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("feedbackAdmin.title")}
        </h1>
      </div>
      {!feedback.allowed ? (
        <p className="text-sm">{t("feedbackAdmin.forbidden")}</p>
      ) : (
        <>
          <p className="max-w-3xl text-sm text-muted-foreground">{t("feedbackAdmin.intro")}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void download(false)}>
              {t("feedbackAdmin.exportCounts")}
            </Button>
            <Button variant="outline" onClick={() => void download(true)}>
              {t("feedbackAdmin.exportComments")}
            </Button>
          </div>
          <section aria-label={t("feedbackAdmin.counts")} className="rounded-md border p-4 text-sm">
            <h2 className="mb-2 font-semibold">{t("feedbackAdmin.counts")}</h2>
            {feedback.counts.length === 0 ? (
              <p className="text-muted-foreground">{t("feedbackAdmin.empty")}</p>
            ) : (
              <ul data-testid="feedback-counts">
                {feedback.counts.map((c) => (
                  <li
                    key={`${c.subject_kind}/${c.subject_key}/${c.subject_version}/${c.category}/${c.triage}`}
                  >
                    {t("feedbackAdmin.countLine", {
                      kind: t(`feedbackAdmin.kinds.${c.subject_kind}`),
                      subject: subjectLabel(t, c.subject_kind, c.subject_key, c.subject_version),
                      category: t(`feedback.categories.${c.category}`),
                      triage:
                        c.triage === "untriaged"
                          ? t("feedbackAdmin.untriaged")
                          : t(`feedbackAdmin.decisions.${c.triage}`),
                      count: c.count,
                    })}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-label={t("feedbackAdmin.reports")} className="flex flex-col gap-3">
            <h2 className="font-semibold">{t("feedbackAdmin.reports")}</h2>
            {feedback.reports.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("feedbackAdmin.empty")}</p>
            )}
            {feedback.reports.map((report) => (
              <ReportCard key={report.id} report={report} />
            ))}
          </section>
          <section aria-label={t("feedbackAdmin.bugs")} className="flex flex-col gap-2 text-sm">
            <h2 className="font-semibold">{t("feedbackAdmin.bugs")}</h2>
            {feedback.bugs.length === 0 && (
              <p className="text-muted-foreground">{t("feedbackAdmin.empty")}</p>
            )}
            <ul className="flex flex-col gap-2">
              {feedback.bugs.map((bug) => (
                <BugCard key={bug.id} bug={bug} canSend={feedback.canSend} />
              ))}
            </ul>
          </section>
          <section aria-label={t("feedbackAdmin.limits.title")} className="text-sm">
            <h2 className="mb-2 font-semibold">{t("feedbackAdmin.limits.title")}</h2>
            <ul className="list-disc pl-5 text-muted-foreground">
              {LIMITS.map((key) => (
                <li key={key}>{t(`feedbackAdmin.limits.${key}`)}</li>
              ))}
            </ul>
          </section>
        </>
      )}
    </section>
  );
}

/** One report, its latest triage and the form recording a new one (an inserted row). */
function ReportCard({ report }: { report: Report }) {
  const t = useT();
  const router = useRouter();
  const triage = useServerFn(triageFeedbackFn);
  const id = useId();
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, setPending] = useState(false);
  const label = `${t(`feedbackAdmin.kinds.${report.kind}`)} · ${t(`feedback.categories.${report.category}`)}`;
  return (
    <article aria-label={label} className="flex flex-col gap-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">
          {report.subjectKey} {report.subjectVersion ?? ""} ·{" "}
          {new Date(report.createdAt).toISOString().slice(0, 16)}
        </span>
        <Badge variant="outline" data-testid="triage-decision">
          {report.triage
            ? t(`feedbackAdmin.decisions.${report.triage.decision}`)
            : t("feedbackAdmin.untriaged")}
        </Badge>
        {report.triage?.commentReviewed && (
          <Badge variant="outline">{t("feedbackAdmin.reviewed")}</Badge>
        )}
      </div>
      <p className="text-xs text-muted-foreground" data-testid="feedback-subject">
        {t("feedbackAdmin.subject")}: <code>{report.subjectId}</code>
      </p>
      {report.detail && (
        <p className="text-xs text-muted-foreground" data-testid="feedback-detail">
          {t("feedbackAdmin.detail")}:{" "}
          <code>
            {Object.entries(report.detail)
              .map(([key, value]) => `${key}=${value === null ? "-" : String(value)}`)
              .join(" · ")}
          </code>
        </p>
      )}
      {report.comment && <p>{report.comment}</p>}
      {report.triage?.regressionTest && (
        <p data-testid="regression-test">
          {t("feedbackAdmin.regressionTest")}: <code>{report.triage.regressionTest}</code>
        </p>
      )}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setPending(true);
          setError(null);
          try {
            const result = await triage({
              data: {
                feedbackId: report.id,
                decision: String(form.get("decision")) as (typeof TRIAGE_DECISIONS)[number],
                commentReviewed: form.get("reviewed") === "on",
                regressionTest: String(form.get("regressionTest") ?? ""),
              },
            });
            if (!result.ok) setError(`feedbackAdmin.errors.${result.error}`);
            else await router.invalidate();
          } finally {
            setPending(false);
          }
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-decision`}>{t("feedbackAdmin.decision")}</Label>
          <select
            id={`${id}-decision`}
            name="decision"
            defaultValue={report.triage?.decision ?? "confirmed"}
            className={selectClass}
          >
            {TRIAGE_DECISIONS.map((d) => (
              <option key={d} value={d}>
                {t(`feedbackAdmin.decisions.${d}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-test`}>{t("feedbackAdmin.regressionTest")}</Label>
          <Input
            id={`${id}-test`}
            name="regressionTest"
            className="w-80"
            defaultValue={report.triage?.regressionTest ?? ""}
            placeholder={t("feedbackAdmin.regressionHint")}
          />
        </div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="reviewed"
            defaultChecked={report.triage?.commentReviewed ?? false}
          />
          {t("feedbackAdmin.commentReviewed")}
        </label>
        <Button type="submit" size="sm" disabled={pending}>
          {t("feedbackAdmin.record")}
        </Button>
      </form>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(error)}</AlertDescription>
        </Alert>
      )}
    </article>
  );
}

/**
 * One bug report, and the form that sends a reviewed copy of it to the project (docs/DEPLOY.md,
 * "Bug reports sent to the project"): shown only where the operator set the project's address,
 * once per report.
 */
function BugCard({ bug, canSend }: { bug: BugReport; canSend: boolean }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const send = useServerFn(sendBugReportFn);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Extract<SendResult, { ok: false }> | null>(null);
  const time = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(
      new Date(iso),
    );
  const failureText = (f: Extract<SendResult, { ok: false }>) =>
    f.error === "invalid"
      ? t(`feedbackAdmin.send.errors.invalid.${f.field}`)
      : t(`feedbackAdmin.send.errors.${f.error}`);
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3">
      <p className="text-xs text-muted-foreground">
        {t("feedbackAdmin.screen")}: {bug.screen} ·{" "}
        {t("feedbackAdmin.version", { version: bug.appVersion })} · {time(bug.createdAt)}
      </p>
      {bug.action && <p>{bug.action}</p>}
      <p>{bug.comment}</p>
      {bug.sent && (
        <div className="rounded-md bg-muted p-2 text-xs" data-testid="bug-sent">
          <p className="font-medium">
            {t(
              `feedbackAdmin.send.state.${bug.sent.state === "pending" ? "unknown" : bug.sent.state}`,
              {
                time: time(bug.sent.sentAt),
              },
            )}
          </p>
          {bug.sent.action && <p>{bug.sent.action}</p>}
          <p className="whitespace-pre-wrap">{bug.sent.comment}</p>
        </div>
      )}
      {bug.sent?.state === "received"
        ? null
        : canSend &&
          (open ? (
            <form
              className="flex flex-col gap-2"
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                setPending(true);
                setFailure(null);
                try {
                  const result = await send({
                    data: {
                      bugReportId: bug.id,
                      action: String(form.get("action") ?? ""),
                      comment: String(form.get("comment") ?? ""),
                      locale,
                    },
                  });
                  if (result.ok) setOpen(false);
                  else setFailure(result);
                  await router.invalidate();
                } finally {
                  setPending(false);
                }
              }}
            >
              <p className="text-xs text-muted-foreground">{t("feedbackAdmin.send.intro")}</p>
              <Label htmlFor={`${id}-action`}>{t("feedbackAdmin.send.action")}</Label>
              <Input
                id={`${id}-action`}
                name="action"
                maxLength={200}
                defaultValue={(bug.action ?? "").slice(0, 200)}
              />
              <Label htmlFor={`${id}-comment`}>{t("feedbackAdmin.send.comment")}</Label>
              <Textarea
                id={`${id}-comment`}
                name="comment"
                required
                maxLength={2000}
                rows={4}
                defaultValue={bug.comment}
              />
              <div className="flex gap-2">
                <Button type="submit" disabled={pending}>
                  {t("feedbackAdmin.send.submit")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => setOpen(false)}
                >
                  {t("feedbackAdmin.send.cancel")}
                </Button>
              </div>
              {failure && (
                <p className="text-destructive" role="alert">
                  {failureText(failure)}
                </p>
              )}
            </form>
          ) : (
            <div>
              <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
                {t("feedbackAdmin.send.button")}
              </Button>
            </div>
          ))}
    </li>
  );
}
