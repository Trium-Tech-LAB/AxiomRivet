// Interface items proposed by the model (R38), validated or rejected one at a time beside the
// passages of each side's piece (docs/UI-SIMPLE.md, part 6). Validating keeps the proposal as it
// is; correcting it, joining two items and the status of a validated item stay on the complete
// screen.
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { QueueDone, Recorded, SimpleQueue, useQueue } from "@/components/simple/SimpleQueue";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import { decideInterfaceFn } from "@/lib/interfaces/interfaces";
import type { InterfaceItem } from "@/lib/interfaces/interfaces.server";
import { interfacesToDecide } from "@/lib/simple/queues";

const card = "flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6";

function FullLink({ projectId }: { projectId: string }) {
  const t = useT();
  return (
    <Link
      to="/projects/$projectId/interfaces"
      params={{ projectId }}
      search={{ full: true }}
      className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
    >
      {t("simple.queue.interfaces.full")}
    </Link>
  );
}

export function SimpleInterfaces({
  projectId,
  items,
  packages,
}: {
  projectId: string;
  items: InterfaceItem[];
  packages: { id: string; code: string }[];
}) {
  const t = useT();
  const waiting = interfacesToDecide(items);
  const { index, item, move } = useQueue(waiting);
  const decide = useServerFn(decideInterfaceFn);
  const { run, busy, errorAlert } = useAction(
    (e: string) => `interfaces.errors.${e}` as MessageKey,
  );
  const [recorded, setRecorded] = useState(false);
  const code = (id: string) => packages.find((p) => p.id === id)?.code ?? "";
  if (!item)
    return (
      <QueueDone
        projectId={projectId}
        message={t("simple.queue.interfaces.none")}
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
            subject: item.subject,
            location: item.location ?? "",
            sideA: item.sideA,
            sideB: item.sideB,
            providesA: item.providesA ?? "",
            providesB: item.providesB ?? "",
            citations: item.citations.map((c) => ({
              fragmentId: c.fragmentId,
              passage: c.passage,
              assigns: c.assigns,
            })),
          },
        }),
      () => setRecorded(true),
    );
  return (
    <SimpleQueue
      projectId={projectId}
      kind={t("simple.queue.interfaces.kind", { a: code(item.sideA), b: code(item.sideB) })}
      title={item.subject}
      index={index}
      total={waiting.length}
      onMove={(to) => {
        setRecorded(false);
        move(to);
      }}
      sources={item.citations.map((c) => ({
        label: c.documentName ?? t("simple.queue.passage"),
        source: { fragmentId: c.fragmentId, passage: c.passage },
      }))}
      full={<FullLink projectId={projectId} />}
      testId="simple-interfaces"
    >
      <Recorded shown={recorded} />
      <div className={card}>
        {item.indicative && (
          <p className="text-sm font-medium text-muted-foreground" data-testid="simple-indicative">
            {t("validation.featureIndicative")}
          </p>
        )}
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-[0.9375rem]">
          <dt className="font-semibold">{code(item.sideA)}</dt>
          <dd>{item.providesA ?? t("interfaces.item.notStated")}</dd>
          <dt className="font-semibold">{code(item.sideB)}</dt>
          <dd>{item.providesB ?? t("interfaces.item.notStated")}</dd>
          {item.location && (
            <>
              <dt className="text-muted-foreground">{t("interfaces.item.location")}</dt>
              <dd>{item.location}</dd>
            </>
          )}
        </dl>
        <ul className="flex flex-col gap-2 text-[0.9375rem]">
          {item.citations.map((c) => (
            <li key={c.id} className="border-l-2 pl-3 text-muted-foreground">
              {c.passage}
              {c.assigns && (
                <span className="block text-sm">
                  {t("interfaces.item.assigns", { code: code(c.assigns) })}
                </span>
              )}
              {!c.inForce && (
                <span className="block text-sm font-medium">{t("interfaces.item.notInForce")}</span>
              )}
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">{t("simple.queue.interfaces.hint")}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11"
            size="lg"
            disabled={busy}
            onClick={() => void act("validated")}
            data-tour="queueValidate"
          >
            {t("interfaces.decide.validate")}
          </Button>
          <Button
            className="min-h-11"
            size="lg"
            variant="outline"
            disabled={busy}
            onClick={() => void act("rejected")}
            data-tour="queueReject"
          >
            {t("interfaces.decide.reject")}
          </Button>
        </div>
        {errorAlert}
        <div data-tour="feedback">
          <FeedbackButton
            key={item.versionId}
            kind="interface_item_version"
            subjectId={item.versionId}
          />
        </div>
      </div>
    </SimpleQueue>
  );
}
