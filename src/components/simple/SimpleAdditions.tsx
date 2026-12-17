// The documents a design office added to the register (R143), confirmed or refused one at a
// time beside the file it deposited, with what the server found on its arrival (docs/UI-SIMPLE.md,
// part 6). A refusal says why; only a confirmed entry goes on a submission to the project manager.
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useId, useState } from "react";
import { ArrivalAnalysesPanel } from "@/components/office/Analyses";
import { QueueDone, Recorded, SimpleQueue, useQueue } from "@/components/simple/SimpleQueue";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/components/use-action";
import { type MessageKey, useLocale, useT } from "@/i18n";
import { decideAddedEntryFn, type getAddedEntries } from "@/lib/office/additions";
import type { getArrivalAnalyses } from "@/lib/office/analyses-ours";
import { getAdditionFile } from "@/lib/simple/people";

type Added = Awaited<ReturnType<typeof getAddedEntries>>;
type Analyses = Awaited<ReturnType<typeof getArrivalAnalyses>>;
type File = Awaited<ReturnType<typeof getAdditionFile>>;

const card = "flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6";

/** The additions no one decided yet; a refused one stays on the register's list. */
export const additionsToDecide = (added: Added) =>
  added.canDecide ? added.entries.filter((e) => e.decision === null) : [];

function FullLink({ projectId }: { projectId: string }) {
  const t = useT();
  return (
    <Link
      to="/projects/$projectId/register"
      params={{ projectId }}
      search={{ full: true }}
      className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
    >
      {t("simple.queue.additions.full")}
    </Link>
  );
}

export function SimpleAdditions({
  projectId,
  added,
  analyses,
}: {
  projectId: string;
  added: Added;
  analyses: Analyses;
}) {
  const t = useT();
  const id = useId();
  const day = new Intl.DateTimeFormat(useLocale(), { dateStyle: "medium" });
  const waiting = additionsToDecide(added);
  const { index, item, move } = useQueue(waiting);
  const decide = useServerFn(decideAddedEntryFn);
  const { run, busy, errorAlert } = useAction((e: string) => `register.errors.${e}` as MessageKey);
  const [recorded, setRecorded] = useState(false);
  // The file of the addition shown, read when it comes up: the deposited file at once, read or not.
  const readFile = useServerFn(getAdditionFile);
  const [file, setFile] = useState<{ entryId: string; file: File } | null>(null);
  const shownId = item?.entryId;
  useEffect(() => {
    if (!shownId) return;
    let live = true;
    readFile({ data: { entryId: shownId } })
      .then((f) => live && setFile({ entryId: shownId, file: f }))
      .catch(() => live && setFile({ entryId: shownId, file: null }));
    return () => {
      live = false;
    };
  }, [shownId, readFile]);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  if (!item)
    return (
      <QueueDone
        projectId={projectId}
        message={t("simple.queue.additions.none")}
        full={<FullLink projectId={projectId} />}
      />
    );
  const done = () => {
    setRecorded(true);
    setRefusing(false);
    setReason("");
  };
  const shown = file?.entryId === item.entryId ? file.file : null;
  return (
    <SimpleQueue
      projectId={projectId}
      kind={t("simple.queue.additions.kind", { party: item.party })}
      title={item.title}
      index={index}
      total={waiting.length}
      onMove={(to) => {
        setRecorded(false);
        setRefusing(false);
        move(to);
      }}
      sources={
        shown
          ? [
              {
                label: shown.label ?? item.code,
                source:
                  shown.kind === "file" ? { indexFileId: shown.id } : { documentId: shown.id },
              },
            ]
          : []
      }
      full={<FullLink projectId={projectId} />}
      testId="simple-additions"
    >
      <Recorded shown={recorded} />
      <div className={card}>
        <p className="text-[0.9375rem]">
          {item.code} · {t(`register.kinds.${item.kind}`)}
        </p>
        <p className="text-[0.9375rem] text-muted-foreground">
          {t("simple.queue.additions.addedOn", {
            party: item.party,
            date: day.format(new Date(item.addedAt)),
          })}
        </p>
        <p className="text-sm text-muted-foreground">{t("simple.queue.additions.hint")}</p>
        {refusing ? (
          <form
            className="flex flex-col gap-3"
            data-tour="additionRefuse"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () =>
                  decide({
                    data: { entryId: item.entryId, decision: "refused", reason: reason.trim() },
                  }),
                done,
              );
            }}
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-reason`}>{t("register.additions.reason")}</Label>
              <Textarea
                id={`${id}-reason`}
                required
                maxLength={2000}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                className="min-h-11"
                size="lg"
                variant="destructive"
                disabled={busy || !reason.trim()}
              >
                {t("register.additions.refuse")}
              </Button>
              <Button
                type="button"
                className="min-h-11"
                size="lg"
                variant="outline"
                onClick={() => setRefusing(false)}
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
              onClick={() =>
                void run(
                  () => decide({ data: { entryId: item.entryId, decision: "confirmed" } }),
                  done,
                )
              }
              data-tour="additionConfirm"
            >
              {t("register.additions.confirm")}
            </Button>
            <Button
              className="min-h-11"
              size="lg"
              variant="outline"
              disabled={busy}
              onClick={() => setRefusing(true)}
              data-tour="additionRefuse"
            >
              {t("register.additions.refuse")}
            </Button>
          </div>
        )}
        {errorAlert}
      </div>
      <div className="empty:hidden" data-tour="documentsAnalyses">
        <ArrivalAnalysesPanel analyses={analyses.filter((a) => a.code === item.code)} />
      </div>
    </SimpleQueue>
  );
}
