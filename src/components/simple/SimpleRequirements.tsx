// Requirements proposed by the model (step 20, R81), validated or rejected one at a time beside
// the passage they come from (docs/UI-SIMPLE.md, part 6). Validating keeps the proposal as it is;
// correcting the text, the passage or the value, and a class requirement, stay on the complete
// screen. Each requirement is decided on its own: there is no "validate all".
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { QueueDone, Recorded, SimpleQueue, useQueue } from "@/components/simple/SimpleQueue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import { decideRequirement, type RequirementRow } from "@/lib/requirements/requirements";
import { requirementsToDecide } from "@/lib/simple/queues";

const card = "flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6";

function FullLink({ projectId }: { projectId: string }) {
  const t = useT();
  return (
    <Link
      to="/projects/$projectId/requirements"
      params={{ projectId }}
      search={{ full: true }}
      className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
    >
      {t("simple.queue.requirements.full")}
    </Link>
  );
}

export function SimpleRequirements({
  projectId,
  requirements,
}: {
  projectId: string;
  requirements: RequirementRow[];
}) {
  const t = useT();
  const waiting = requirementsToDecide(requirements);
  const { index, item, move } = useQueue(waiting);
  const decide = useServerFn(decideRequirement);
  const { run, busy, errorAlert } = useAction(
    (e: string) => `requirements.errors.${e}` as MessageKey,
  );
  const [recorded, setRecorded] = useState(false);
  // The tolerance is the validating person's own entry, zero by default, never the model's.
  const [tolerance, setTolerance] = useState<{ versionId: string; value: string } | null>(null);
  const toleranceId = useId();
  if (!item)
    return (
      <QueueDone
        projectId={projectId}
        message={t("simple.queue.requirements.none")}
        full={<FullLink projectId={projectId} />}
      />
    );
  const act = (status: "validated" | "rejected") =>
    run(
      () =>
        decide({
          data: {
            versionId: item.versionId,
            status,
            text: item.text,
            passage: item.passage,
            quantity:
              item.quantityKind && item.comparator && item.threshold && item.unit
                ? {
                    kind: item.quantityKind,
                    comparator: item.comparator,
                    threshold: item.threshold,
                    tolerance:
                      tolerance?.versionId === item.versionId
                        ? tolerance.value.trim() || "0"
                        : (item.tolerance ?? "0"),
                    unit: item.unit,
                  }
                : null,
          },
        }),
      () => setRecorded(true),
    );
  const value =
    item.quantityKind && item.comparator && item.threshold
      ? `${t(`requirements.kinds.${item.quantityKind}`)} ${t(`requirements.comparators.${item.comparator}`)} ${item.threshold} ${item.unit ?? ""}`.trim()
      : null;
  return (
    <SimpleQueue
      projectId={projectId}
      kind={t("simple.queue.requirements.kind")}
      title={item.text}
      index={index}
      total={waiting.length}
      onMove={(to) => {
        setRecorded(false);
        move(to);
      }}
      sources={
        item.fragmentId
          ? [
              {
                label: t("simple.queue.passage"),
                source: { fragmentId: item.fragmentId, passage: item.passage ?? undefined },
              },
            ]
          : []
      }
      full={<FullLink projectId={projectId} />}
      testId="simple-requirements"
    >
      <Recorded shown={recorded} />
      <div className={card}>
        {item.indicative && (
          <p className="text-sm font-medium text-muted-foreground" data-testid="simple-indicative">
            {t("validation.featureIndicative")}
          </p>
        )}
        <p className="text-[1.0625rem]" data-testid="simple-requirement-text">
          {item.text}
        </p>
        {value && (
          <p className="text-[0.9375rem]" data-testid="simple-requirement-value">
            {value}
          </p>
        )}
        {value && item.unit && (
          <div className="flex flex-col gap-1" data-tour="reqTolerance">
            <Label htmlFor={toleranceId}>
              {t("requirements.fields.tolerance")} ({item.unit})
            </Label>
            <Input
              id={toleranceId}
              inputMode="decimal"
              className="max-w-40"
              value={
                tolerance?.versionId === item.versionId ? tolerance.value : (item.tolerance ?? "0")
              }
              aria-describedby={`${toleranceId}-hint`}
              onChange={(e) => setTolerance({ versionId: item.versionId, value: e.target.value })}
            />
            <p id={`${toleranceId}-hint`} className="text-xs text-muted-foreground">
              {t("requirements.fields.toleranceHint")}
            </p>
          </div>
        )}
        {item.passage ? (
          <blockquote className="border-l-2 pl-3 text-[0.9375rem] text-muted-foreground">
            {item.passage}
          </blockquote>
        ) : (
          item.clause && (
            <p className="text-[0.9375rem] text-muted-foreground">
              {item.clause.reference} · {item.clause.clause}
            </p>
          )
        )}
        {item.requiredClass ? (
          <p className="text-[0.9375rem]">{t("simple.queue.requirements.classOnFull")}</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t("simple.queue.requirements.hint")}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                className="min-h-11"
                size="lg"
                disabled={busy}
                onClick={() => void act("validated")}
                data-tour="queueValidate"
              >
                {t("requirements.validate")}
              </Button>
              <Button
                className="min-h-11"
                size="lg"
                variant="outline"
                disabled={busy}
                onClick={() => void act("rejected")}
                data-tour="queueReject"
              >
                {t("requirements.reject")}
              </Button>
            </div>
          </>
        )}
        {errorAlert}
        <div data-tour="feedback">
          <FeedbackButton
            key={item.versionId}
            kind="requirement_version"
            subjectId={item.versionId}
          />
        </div>
      </div>
    </SimpleQueue>
  );
}
