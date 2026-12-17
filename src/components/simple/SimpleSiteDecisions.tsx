// Decisions and actions of site meetings proposed by the model from dated minutes (R141),
// validated or rejected one at a time beside the minutes' passage (docs/UI-SIMPLE.md, part 6).
// Validating keeps the proposal as it is; correcting it and following an action up stay on the
// complete screen.
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { QueueDone, Recorded, SimpleQueue, useQueue } from "@/components/simple/SimpleQueue";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { type MessageKey, useLocale, useT } from "@/i18n";
import { siteDecisionsToDecide } from "@/lib/simple/queues";
import { decideSiteDecisionFn } from "@/lib/site-decisions/decisions";
import type { SiteDecision } from "@/lib/site-decisions/decisions.server";

const card = "flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6";

function FullLink({ projectId }: { projectId: string }) {
  const t = useT();
  return (
    <Link
      to="/projects/$projectId/site-decisions"
      params={{ projectId }}
      search={{ full: true }}
      className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
    >
      {t("simple.queue.siteDecisions.full")}
    </Link>
  );
}

export function SimpleSiteDecisions({
  projectId,
  decisions,
  packages,
}: {
  projectId: string;
  decisions: SiteDecision[];
  packages: { id: string; code: string }[];
}) {
  const t = useT();
  const day = new Intl.DateTimeFormat(useLocale(), { dateStyle: "medium" });
  const waiting = siteDecisionsToDecide(decisions);
  const { index, item, move } = useQueue(waiting);
  const decide = useServerFn(decideSiteDecisionFn);
  const { run, busy, errorAlert } = useAction(
    (e: string) => `siteDecisions.errors.${e}` as MessageKey,
  );
  const [recorded, setRecorded] = useState(false);
  if (!item)
    return (
      <QueueDone
        projectId={projectId}
        message={t("simple.queue.siteDecisions.none")}
        full={<FullLink projectId={projectId} />}
      />
    );
  const act = (review: "validated" | "rejected") =>
    run(
      () =>
        decide({
          data: {
            versionId: item.versionId,
            review,
            kind: item.kind,
            text: item.text,
            workPackageId: item.workPackageId,
            citations: item.citations.map((c) => ({
              fragmentId: c.fragmentId,
              passage: c.passage,
            })),
          },
        }),
      () => setRecorded(true),
    );
  const meetingOn = day.format(new Date(`${item.minutes.meetingOn}T12:00:00`));
  const pkg = packages.find((p) => p.id === item.workPackageId)?.code;
  return (
    <SimpleQueue
      projectId={projectId}
      kind={t(`simple.queue.siteDecisions.kind.${item.kind}`)}
      title={item.text}
      index={index}
      total={waiting.length}
      onMove={(to) => {
        setRecorded(false);
        move(to);
      }}
      sources={
        item.citations.length > 0
          ? item.citations.map((c) => ({
              label: item.minutes.fileName,
              source: { fragmentId: c.fragmentId, passage: c.passage },
            }))
          : [{ label: item.minutes.fileName, source: { documentId: item.minutes.id } }]
      }
      full={<FullLink projectId={projectId} />}
      testId="simple-site-decisions"
    >
      <Recorded shown={recorded} />
      <div className={card}>
        {item.indicative && (
          <p className="text-sm font-medium text-muted-foreground" data-testid="simple-indicative">
            {t("validation.featureIndicative")}
          </p>
        )}
        <p className="text-[0.9375rem] text-muted-foreground">
          {item.minutes.meetingNumber
            ? t("siteDecisions.item.meetingNumber", {
                number: item.minutes.meetingNumber,
                date: meetingOn,
              })
            : t("siteDecisions.item.meeting", { date: meetingOn })}
          {" · "}
          {pkg ?? t("siteDecisions.item.noPackage")}
        </p>
        <ul className="flex flex-col gap-2 text-[0.9375rem]">
          {item.citations.map((c) => (
            <li key={c.id} className="border-l-2 pl-3 text-muted-foreground">
              {c.passage}
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">{t("simple.queue.siteDecisions.hint")}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11"
            size="lg"
            disabled={busy}
            onClick={() => void act("validated")}
            data-tour="queueValidate"
          >
            {t("siteDecisions.decide.validate")}
          </Button>
          <Button
            className="min-h-11"
            size="lg"
            variant="outline"
            disabled={busy}
            onClick={() => void act("rejected")}
            data-tour="queueReject"
          >
            {t("siteDecisions.decide.reject")}
          </Button>
        </div>
        {errorAlert}
        <div data-tour="feedback">
          <FeedbackButton
            key={item.versionId}
            kind="site_decision_version"
            subjectId={item.versionId}
          />
        </div>
      </div>
    </SimpleQueue>
  );
}
