// The findings of the contract baseline review (R79 to R83) sorted one at a time beside the
// pieces they cite (docs/UI-SIMPLE.md, part 6): dismissed with a reason, or turned into a
// question to the project manager. A finding reaches the studies only through a requirement a
// person validated: that choice, and the review itself, stay on the complete screen.
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { QueueDone, Recorded, SimpleQueue, useQueue } from "@/components/simple/SimpleQueue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/components/use-action";
import { useT } from "@/i18n";
import { triageBaselineFinding } from "@/lib/baseline-review/baseline-review";
import { DISMISS_REASONS, type DismissReason } from "@/lib/baseline-review/review";
import { findingSummary } from "@/lib/baseline-review/summary";
import type { FindingView, RunView } from "@/lib/baseline-review/view.server";
import { findingsToTriage } from "@/lib/simple/queues";
import { selectClass } from "@/lib/utils";

const card = "flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6";

function FullLink({ projectId }: { projectId: string }) {
  const t = useT();
  return (
    <Link
      to="/projects/$projectId/baseline-review"
      params={{ projectId }}
      search={{ full: true }}
      className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
    >
      {t("simple.queue.findings.full")}
    </Link>
  );
}

function Triage({
  finding,
  onDone,
}: {
  finding: FindingView;
  onDone: (status: "dismissed" | "question") => void;
}) {
  const t = useT();
  const id = useId();
  const triage = useServerFn(triageBaselineFinding);
  const { run, busy, error } = useAction();
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState<DismissReason>("legitimate_difference");
  const [comment, setComment] = useState("");
  const record = (status: "dismissed" | "question") =>
    run(
      () =>
        triage({
          data: {
            findingId: finding.id,
            status,
            reason: status === "dismissed" ? reason : null,
            comment: comment.trim() || null,
            requirementVersionId: null,
          },
        }),
      () => onDone(status),
    );
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{t("simple.queue.findings.hint")}</p>
      {dismissing ? (
        <form
          className="flex flex-col gap-3"
          data-tour="findingDismiss"
          onSubmit={(e) => {
            e.preventDefault();
            void record("dismissed");
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-reason`}>{t("baselineReview.triage.reason")}</Label>
            <select
              id={`${id}-reason`}
              className={selectClass}
              value={reason}
              onChange={(e) => setReason(e.target.value as DismissReason)}
            >
              {DISMISS_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`baselineReview.triage.reasons.${r}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-comment`}>{t("baselineReview.triage.comment")}</Label>
            <Textarea
              id={`${id}-comment`}
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" size="lg" disabled={busy}>
              {t("simple.queue.findings.dismiss")}
            </Button>
            <Button
              type="button"
              className="min-h-11"
              size="lg"
              variant="outline"
              onClick={() => setDismissing(false)}
              data-tour="queueCancel"
            >
              {t("simple.queue.cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11"
            size="lg"
            disabled={busy}
            onClick={() => void record("question")}
            data-tour="findingQuestion"
          >
            {t("simple.queue.findings.question")}
          </Button>
          <Button
            className="min-h-11"
            size="lg"
            variant="outline"
            disabled={busy}
            onClick={() => setDismissing(true)}
            data-tour="findingDismiss"
          >
            {t("simple.queue.findings.dismissOpen")}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-[0.9375rem] font-medium text-destructive">
          {t("baselineReview.triage.failed")}
        </p>
      )}
    </div>
  );
}

export function SimpleFindings({ projectId, run }: { projectId: string; run: RunView | null }) {
  const t = useT();
  const waiting = findingsToTriage(run);
  const { index, item, move } = useQueue(waiting);
  const navigate = useNavigate();
  // The finding just dismissed: said so until the person moves on.
  const [recorded, setRecorded] = useState(false);
  if (!item)
    return (
      <QueueDone
        projectId={projectId}
        message={t("simple.queue.findings.none")}
        full={<FullLink projectId={projectId} />}
      />
    );
  const table = item.pass === "tables";
  return (
    <SimpleQueue
      projectId={projectId}
      kind={t("simple.queue.findings.kind")}
      title={t(`baselineReview.findings.kinds.${item.kind}`)}
      index={index}
      total={waiting.length}
      onMove={(to) => {
        setRecorded(false);
        move(to);
      }}
      sources={item.sources.map((s) => ({
        label: s.fileName,
        source: s.fragmentId
          ? { fragmentId: s.fragmentId, passage: s.passage ?? undefined }
          : { documentId: s.documentId },
      }))}
      full={<FullLink projectId={projectId} />}
      testId="simple-findings"
    >
      <Recorded shown={recorded} />
      {item.fireSafety && <FireSafetyStatement />}
      <div className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{item.workPackage ?? t("baselineReview.findings.common")}</Badge>
          {item.change !== "new" && (
            <Badge variant="secondary">{t(`baselineReview.findings.change.${item.change}`)}</Badge>
          )}
          {item.fireSafety && (
            <Badge variant="destructive">{t("baselineReview.findings.fireSafety")}</Badge>
          )}
        </div>
        {item.indicative && (
          <p className="text-sm font-medium text-muted-foreground" data-testid="simple-indicative">
            {t("validation.featureIndicative")}
          </p>
        )}
        <p className="text-[1.0625rem]" data-testid="simple-finding-summary">
          {findingSummary(item, (key, vars) => t(key, vars))}
        </p>
        {table && <p className="text-sm font-medium">{t("baselineReview.findings.possibleGap")}</p>}
        <ul className="flex flex-col gap-2 text-[0.9375rem]">
          {item.sources.map((s) => (
            <li key={s.ordinal} className="border-l-2 pl-3">
              <span className="font-medium">{s.fileName}</span>
              <span className="block text-muted-foreground">
                {s.passage ? s.passage : t("baselineReview.findings.wholePiece")}
              </span>
            </li>
          ))}
        </ul>
        <Triage
          key={item.id}
          finding={item}
          onDone={(status) =>
            // A question is written at once, on the questions screen, from this finding: a
            // finding sorted as a question never waits without its question.
            status === "question"
              ? void navigate({
                  to: "/projects/$projectId/pm-questions",
                  params: { projectId },
                  search: { finding: item.id },
                })
              : setRecorded(true)
          }
        />
        <div data-tour="feedback">
          <FeedbackButton key={`fb-${item.id}`} kind="baseline_finding" subjectId={item.id} />
        </div>
      </div>
    </SimpleQueue>
  );
}
