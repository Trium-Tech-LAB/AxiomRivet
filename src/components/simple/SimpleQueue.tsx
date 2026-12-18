// The simple interface's frame for the decisions a person takes one at a time on what a model
// proposed or the server found (docs/UI-SIMPLE.md, part 6): the cited document on the left, open
// at its passage, a tab per source when there are several; the item and the decision on the
// right; where it stands in the list, and the complete screen one link away. The decision itself
// is each screen's own server function: the frame decides nothing.
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { SourceViewer } from "@/components/source/SourceViewer";
import { ScreenTour } from "@/components/tour/Tour";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

export type QueueSource = {
  /** What the tab says: the piece's name, or the side it belongs to. */
  label: string;
  source: Parameters<typeof SourceViewer>[0]["source"];
};

/** The document beside the decision: one source, or a tab per source. */
function Documents({ sources: cited }: { sources: QueueSource[] }) {
  const t = useT();
  // The same passage cited twice opens once.
  const keys = cited.map((s) => JSON.stringify(s.source));
  const sources = cited.filter((_, i) => keys.indexOf(keys[i] as string) === i);
  const id = useId();
  const [at, setAt] = useState(0);
  const shown = sources[Math.min(at, sources.length - 1)];
  return (
    <section
      className="flex h-[45vh] min-h-72 flex-col overflow-hidden rounded-2xl border bg-card lg:sticky lg:top-[calc(var(--preview-h)+4.5rem)] lg:h-[calc(100vh-var(--preview-h)-6rem)]"
      aria-label={t("simple.decision.document")}
      data-tour="queueDocument"
    >
      {sources.length > 1 && (
        <div
          role="tablist"
          aria-label={t("simple.queue.sources")}
          className="flex shrink-0 gap-1 overflow-x-auto border-b px-2 pt-2"
        >
          {sources.map((s, i) => (
            <button
              key={JSON.stringify(s.source)}
              type="button"
              role="tab"
              id={`${id}-tab-${i}`}
              aria-selected={i === at}
              aria-controls={`${id}-panel`}
              onClick={() => setAt(i)}
              className={cn(
                "min-h-11 max-w-56 truncate rounded-t-lg px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring",
                i === at ? "bg-selected text-foreground" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      {sources.length > 1 ? (
        <div
          id={`${id}-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${at}`}
          className="min-h-0 flex-1"
        >
          {shown && <SourceViewer key={JSON.stringify(shown.source)} source={shown.source} />}
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          {shown ? (
            <SourceViewer key={JSON.stringify(shown.source)} source={shown.source} />
          ) : (
            <p className="p-5 text-[0.9375rem] text-muted-foreground" data-testid="simple-no-file">
              {t("simple.queue.noSource")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export function SimpleQueue({
  projectId,
  kind,
  title,
  itemKey,
  index,
  total,
  onMove,
  sources,
  full,
  testId,
  children,
}: {
  projectId: string;
  /** What is decided here, above the title ("A requirement to validate"). */
  kind: string;
  title: string;
  /** The item's own id, when two items can share a title: the document opens afresh on each. */
  itemKey?: string;
  /** The item's place in the list of what waits, from 0. */
  index: number;
  total: number;
  onMove: (to: number) => void;
  sources: QueueSource[];
  /** The complete screen, for what this one does not offer. */
  full: ReactNode;
  testId: string;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <section className="flex flex-col gap-6 px-4 pt-6 pb-12 sm:px-6" data-testid={testId}>
      <ScreenTour screen="queue" />
      <div className="flex flex-col gap-2">
        <Link
          to="/projects/$projectId/today"
          params={{ projectId }}
          data-tour="decisionBack"
          className="inline-flex items-center gap-1 self-start text-[0.9375rem] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t("simple.nav.today")}
        </Link>
        <p className="text-[0.9375rem] text-muted-foreground">{kind}</p>
        <h1 className="line-clamp-3 text-[1.75rem] leading-tight font-bold tracking-tight">
          {title}
        </h1>
        <div className="flex flex-wrap items-center gap-2" data-tour="queueMove">
          <p className="text-[0.9375rem] text-muted-foreground" data-testid="simple-queue-position">
            {t("simple.queue.position", { index: index + 1, total })}
          </p>
          {total > 1 && (
            <div className="flex gap-1">
              <Button
                size="icon"
                variant="outline"
                className="size-11"
                aria-label={t("simple.queue.previous")}
                disabled={index === 0}
                onClick={() => onMove(index - 1)}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="outline"
                className="size-11"
                aria-label={t("simple.queue.next")}
                disabled={index >= total - 1}
                onClick={() => onMove(index + 1)}
              >
                <ChevronRight aria-hidden />
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Documents key={itemKey ?? title + index} sources={sources} />
        <div className="flex min-w-0 flex-col gap-5">
          {children}
          <div data-tour="decisionFull">{full}</div>
        </div>
      </div>
    </section>
  );
}

/** The end of a list: nothing waits any more. */
export function QueueDone({
  projectId,
  message,
  full,
}: {
  projectId: string;
  message: string;
  full: ReactNode;
}) {
  const t = useT();
  return (
    <section
      className="flex flex-col gap-4 px-4 pt-8 pb-12 sm:px-6"
      data-testid="simple-queue-done"
    >
      <h1 className="text-3xl font-bold tracking-tight">{message}</h1>
      <div data-tour="decisionFull">{full}</div>
      <Link
        to="/projects/$projectId/today"
        params={{ projectId }}
        className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
        data-tour="decisionBack"
      >
        {t("simple.decision.backToToday")}
      </Link>
    </section>
  );
}

/** The place in a list that shrinks as items are decided: the next one takes the decided one's. */
export function useQueue<T>(items: readonly T[]) {
  const [index, setIndex] = useState(0);
  const at = Math.max(0, Math.min(index, items.length - 1));
  return { index: at, item: items[at] as T | undefined, move: setIndex };
}

/** Said once a decision is recorded, until the next one: the list moved on by itself. */
export function Recorded({ shown }: { shown: boolean }) {
  const t = useT();
  return (
    <p
      role="status"
      className="text-[0.9375rem] font-medium text-link"
      data-testid="simple-recorded"
    >
      {shown ? t("simple.queue.recorded") : ""}
    </p>
  );
}
