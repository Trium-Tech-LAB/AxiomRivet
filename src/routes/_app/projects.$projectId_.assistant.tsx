import { createFileRoute, Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { FileSearch, Loader2 } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { VariantsNote } from "@/components/search/VariantsNote";
import { useOpenSource } from "@/components/source/SourceViewer";
import { OFFER_FIELD, OfferHistory, OfferSourceToggle } from "@/components/tender/OfferAssistant";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type MessageKey, useDateFormat, useLocale, useT } from "@/i18n";
import { type ExchangeMemory, MEMORY_KINDS } from "@/lib/assistant/memory";
import {
  ASSISTANT_PIECE_KINDS,
  type AskError,
  type AskEvent,
  askStreamFn,
  assistantScreen,
  type Exchange,
  type PresetGroup,
  presetFn,
} from "@/lib/assistant/screen";
import {
  ASSISTANT_PHASES,
  type CitationLabels,
  MAX_QUESTION_CHARS,
  type StoredCitation,
  type StoredSentence,
} from "@/lib/assistant/values";
import type { CallCapUsage } from "@/lib/llm";
import { askOfferFn, getOfferAssistant, type OfferAskError } from "@/lib/tender/offer-assistant";
import { selectClass } from "@/lib/utils";

export const Route = createFileRoute("/_app/projects/$projectId_/assistant")({
  // The question written in the simple interface's Documents box: put in the box, never asked
  // until the person presses Ask.
  validateSearch: z.object({ q: z.string().max(MAX_QUESTION_CHARS).optional() }),
  loader: async ({ params }) => {
    // R92b: the offer's source group, null for an account that does not read the tender file.
    const [screen, offer] = await Promise.all([
      assistantScreen({ data: { projectId: params.projectId } }),
      getOfferAssistant({ data: { projectId: params.projectId } }),
    ]);
    return { ...screen, offer };
  },
  component: AssistantScreen,
});

type Screen = Awaited<ReturnType<typeof assistantScreen>> & {
  offer: Awaited<ReturnType<typeof getOfferAssistant>>;
};

/** Today in Paris: the default date a question is asked at. */
const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

function AssistantScreen() {
  const t = useT();
  const data = Route.useLoaderData();
  const internal = data.level === "full" || data.level === "limited";
  return (
    <section className="flex max-w-4xl flex-col gap-8 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("assistant.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("assistant.intro")}</p>
      </div>
      {internal && <QuestionForm data={data} />}
      <PresetForm data={data} />
      <History data={data} />
      <OfferHistory offer={data.offer} />
    </section>
  );
}

function QuestionForm({ data }: { data: Screen }) {
  const t = useT();
  const router = useRouter();
  const askStream = useServerFn(askStreamFn);
  const askOffer = useServerFn(askOfferFn);
  const params = Route.useParams();
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AskError | OfferAskError | null>(null);
  const [usage, setUsage] = useState<CallCapUsage | null>(null);
  // The sentences of the answer being written, each shown once checked (PR 2 of the simple
  // interface); null when no streamed answer is open.
  const [live, setLive] = useState<StoredSentence[] | null>(null);
  const [indicative, setIndicative] = useState(true);
  // "failed": the server could not finish; "cut": the connection ended before the answer did.
  const [failed, setFailed] = useState<"failed" | "cut" | null>(null);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const element = event.currentTarget;
        const form = new FormData(element);
        const value = (key: string) => String(form.get(key) ?? "") || null;
        // The offer is a source of this question only: the box is cleared once it is asked.
        const withOffer = form.get(OFFER_FIELD) === "1";
        const box = element.elements.namedItem(OFFER_FIELD);
        if (box instanceof HTMLInputElement) box.checked = false;
        setPending(true);
        setError(null);
        setUsage(null);
        setFailed(null);
        const data = {
          projectId: params.projectId,
          question: String(form.get("question") ?? ""),
          asOf: value("asOf") ?? today(),
          phase: value("phase") as (typeof ASSISTANT_PHASES)[number] | null,
          pieceKind: value("kind") as (typeof ASSISTANT_PIECE_KINDS)[number] | null,
          workPackageId: value("wp"),
        };
        try {
          if (withOffer) {
            const result = await askOffer({ data });
            if (!result.ok) {
              setError(result.error);
              setUsage("usage" in result ? (result.usage ?? null) : null);
            } else await router.invalidate();
            return;
          }
          setLive([]);
          const reader = (await askStream({ data })).getReader();
          let end: AskEvent | null = null;
          for (;;) {
            const { value: event, done } = await reader.read();
            if (done) break;
            if (event.kind === "start") setIndicative(event.indicative);
            else if (event.kind === "sentence") {
              const sentence = event.sentence;
              setLive((shown) => [...(shown ?? []), sentence]);
            } else end = event;
          }
          if (end?.kind === "done") await router.invalidate();
          else if (end?.kind === "refused") {
            setError(end.error);
            setUsage(end.usage ?? null);
          } else if (end?.kind === "failed") setFailed("failed");
          else {
            setFailed("cut");
            await router.invalidate();
          }
        } catch {
          // The server may still finish and store the answer: the history shows it if it did.
          setFailed("cut");
          await router.invalidate();
        } finally {
          setLive(null);
          setPending(false);
        }
      }}
    >
      <Label htmlFor="assistant-question">{t("assistant.question")}</Label>
      <Textarea
        id="assistant-question"
        name="question"
        required
        maxLength={MAX_QUESTION_CHARS}
        placeholder={t("assistant.placeholder")}
        defaultValue={Route.useSearch().q}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="flex items-center gap-2">
          <label htmlFor="assistant-as-of">{t("assistant.asOf")}</label>
          <Input
            id="assistant-as-of"
            name="asOf"
            type="date"
            className="h-9 w-auto"
            defaultValue={today()}
          />
        </span>
        <label className="flex items-center gap-2">
          {t("assistant.phase")}
          <select name="phase" className={selectClass} disabled={!hydrated} defaultValue="">
            <option value="">{t("assistant.all")}</option>
            {ASSISTANT_PHASES.map((p) => (
              <option key={p} value={p}>
                {t(`search.phases.${p}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("assistant.kind")}
          <select name="kind" className={selectClass} disabled={!hydrated} defaultValue="">
            <option value="">{t("assistant.all")}</option>
            {ASSISTANT_PIECE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`pieceKinds.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("assistant.workPackage")}
          <select name="wp" className={selectClass} disabled={!hydrated} defaultValue="">
            <option value="">{t("assistant.all")}</option>
            {data.workPackages.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
          </select>
        </label>
      </div>
      <OfferSourceToggle offer={data.offer} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending || !hydrated} aria-busy={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
          {pending ? t("assistant.asking") : t("assistant.ask")}
        </Button>
        <span className="text-sm text-muted-foreground">
          {t.plural("assistant.modelCalls", data.modelCalls)}
        </span>
      </div>
      {/* A search and an answer take seconds: say that it runs, so it is not taken for a hang. */}
      <p
        role="status"
        className="flex min-h-5 items-center gap-2 text-sm text-muted-foreground"
        data-testid="assistant-pending"
      >
        {pending && t("assistant.askingStatus")}
      </p>
      {live && live.length > 0 && (
        <LiveAnswer sentences={live} indicative={indicative} data={data} />
      )}
      {failed && (
        <p role="alert" className="text-sm text-destructive" data-testid="assistant-live-failed">
          {t(failed === "cut" ? "assistant.live.cut" : "assistant.live.failed")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error === "settingOff" ? (
            t("tender.offerAssistant.errors.settingOff")
          ) : error === "callCap" ? (
            <CallCapMessage usage={usage} />
          ) : (
            t(`assistant.errors.${error}`)
          )}
        </p>
      )}
    </form>
  );
}

/**
 * The cap counts every call of the deployment, not the questions counted beside the button: the
 * message says so, with the count and the day it starts again when the database gave them.
 */
/** The checked sentences of the answer being written, replaced by the stored exchange. */
function LiveAnswer({
  sentences,
  indicative,
  data,
}: {
  sentences: StoredSentence[];
  indicative: boolean;
  data: Screen;
}) {
  const t = useT();
  return (
    <div
      className="flex flex-col gap-3 rounded-md border border-dashed p-4"
      aria-live="polite"
      data-testid="assistant-live"
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium">{t("assistant.live.title")}</p>
        <p className="text-xs text-muted-foreground">{t("assistant.live.note")}</p>
        {indicative && <p className="text-xs font-medium">{t("assistant.indicative")}</p>}
      </div>
      <ul className="flex flex-col gap-3">
        {sentences.map((s, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: sentences are only ever appended
          <li key={i} className="flex flex-col gap-1 text-sm" data-testid="assistant-live-sentence">
            {s.lead && <span>{s.lead}</span>}
            {s.citations.map((c) => (
              <Citation key={`${c.fragment_id}:${c.passage}`} citation={c} data={data} />
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CallCapMessage({ usage }: { usage: CallCapUsage | null }) {
  const t = useT();
  const day = useDateFormat({ dateStyle: "long" });
  if (!usage) return t("assistant.errors.callCap");
  return t("assistant.errors.callCapUsage", {
    used: usage.used,
    cap: usage.cap,
    date: day.format(new Date(`${usage.resetsOn}T00:00:00Z`)),
  });
}

function PresetForm({ data }: { data: Screen }) {
  const t = useT();
  const router = useRouter();
  const preset = useServerFn(presetFn);
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AskError | null>(null);
  if (data.entries.length === 0) return null;
  return (
    <form
      className="flex flex-col gap-3 rounded-md border p-4"
      aria-label={t("assistant.preset.title")}
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const entryId = String(form.get("entry") ?? "");
        if (!entryId) return;
        setPending(true);
        setError(null);
        try {
          const result = await preset({
            data: { entryId, asOf: String(form.get("asOf") || today()) },
          });
          if (!result.ok) setError(result.error);
          else await router.invalidate();
        } finally {
          setPending(false);
        }
      }}
    >
      <h2 className="font-semibold">{t("assistant.preset.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("assistant.preset.intro")}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          {t("assistant.preset.entry")}
          <select
            name="entry"
            required
            className={selectClass}
            disabled={!hydrated}
            defaultValue=""
          >
            <option value="" disabled>
              {t("assistant.preset.choose")}
            </option>
            {data.entries.map((e) => (
              <option key={e.id} value={e.id}>
                {e.code} · {e.title}
              </option>
            ))}
          </select>
        </label>
        <span className="flex items-center gap-2">
          <label htmlFor="preset-as-of">{t("assistant.asOf")}</label>
          <Input
            id="preset-as-of"
            name="asOf"
            type="date"
            className="h-9 w-auto"
            defaultValue={today()}
          />
        </span>
        <Button type="submit" variant="outline" disabled={pending || !hydrated}>
          {t("assistant.preset.ask")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(`assistant.errors.${error}`)}
        </p>
      )}
    </form>
  );
}

function History({ data }: { data: Screen }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-4">
      <h2 className="font-semibold">{t("assistant.history")}</h2>
      {data.exchanges.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("assistant.none")}</p>
      ) : (
        <ol className="flex flex-col gap-4" aria-label={t("assistant.history")}>
          {data.exchanges.map((e) => (
            <ExchangeItem key={e.id} exchange={e} data={data} />
          ))}
        </ol>
      )}
    </div>
  );
}

function useDate() {
  const locale = useLocale();
  return (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
      new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso),
    );
}

function ExchangeItem({ exchange: e, data }: { exchange: Exchange; data: Screen }) {
  const t = useT();
  const date = useDate();
  const entry = e.entryId ? data.entries.find((x) => x.id === e.entryId) : undefined;
  const memory = data.memory[e.id];
  return (
    <li className="flex flex-col gap-3 rounded-md border p-4" data-testid="assistant-exchange">
      <div className="flex flex-col gap-1">
        <p className="font-medium">
          {e.kind === "preset"
            ? `${t("assistant.preset.title")} ${entry ? `(${entry.code})` : ""}`
            : e.question}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("assistant.askedOn", { date: date(e.askedAt), asOf: date(e.asOf) })}
        </p>
        {e.indicative && (
          <p className="text-xs font-medium" data-testid="assistant-indicative">
            {t("assistant.indicative")}
          </p>
        )}
      </div>

      {e.fixed.includes("no_opinion") && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm" data-testid="assistant-no-opinion">
          {t("assistant.noOpinion")}
        </p>
      )}

      {e.status === "error" && <p className="text-sm text-destructive">{t("assistant.error")}</p>}
      {e.status === "not_found" && e.kind === "question" && <NotFound exchange={e} data={data} />}

      {e.sentences.length > 0 && (
        <ul className="flex flex-col gap-3">
          {e.sentences.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: stored sentences never move
            <li key={i} className="flex flex-col gap-1 text-sm">
              {s.lead && <span>{s.lead}</span>}
              {s.citations.map((c) => (
                <Citation key={`${c.fragment_id}:${c.passage}`} citation={c} data={data} />
              ))}
            </li>
          ))}
        </ul>
      )}

      {e.contradictions.map((c) => {
        const a = e.sentences[c.a[0]]?.citations[c.a[1]];
        const b = e.sentences[c.b[0]]?.citations[c.b[1]];
        if (!a || !b) return null;
        return (
          <div
            key={`${c.a}|${c.b}`}
            className="flex flex-col gap-2 rounded-md border border-dashed p-3 text-sm"
            data-testid="assistant-differing"
          >
            <p className="font-medium">
              {t(c.kind === "contradiction" ? "assistant.contradiction" : "assistant.differing")}
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <Citation citation={a} data={data} />
              <Citation citation={b} data={data} />
            </div>
            <p className="text-xs text-muted-foreground">
              {c.precedence
                ? t("assistant.precedence", {
                    order: c.precedence.map((k) => t(`pieceKinds.${k}` as MessageKey)).join(" > "),
                  })
                : t("assistant.noPrecedence")}
            </p>
          </div>
        );
      })}

      {e.removed.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="assistant-removed">
          {t.plural("assistant.removed", e.removed.length)}:{" "}
          {[...new Set(e.removed.map((r) => r.reason))]
            .map((r) => t(`assistant.reasons.${r}`))
            .join(", ")}
          {e.removed.some((r) => r.pointed) && ` ${t("assistant.pointedRemoved")}`}
        </p>
      )}

      {e.preset && <PresetResult exchange={e} data={data} />}

      {e.kind === "question" &&
        e.status !== "not_found" &&
        e.searched &&
        e.searched.undated_minutes > 0 && (
          <p className="text-xs text-muted-foreground">
            {t.plural("assistant.undatedMinutes", e.searched.undated_minutes)}
          </p>
        )}

      {e.kind === "question" && e.searched?.variants && (
        <VariantsNote variants={e.searched.variants} />
      )}

      {e.kind === "question" && memory && <MemoryBlock memory={memory} askedAt={e.askedAt} />}

      <FeedbackButton kind="assistant_exchange" subjectId={e.id} />
    </li>
  );
}

/**
 * R140: what people of the project already validated that shares words with the question, shown
 * apart from the answer: never sent to the model, never cited by it.
 */
function MemoryBlock({ memory, askedAt }: { memory: ExchangeMemory; askedAt: string }) {
  const t = useT();
  const date = useDate();
  const { projectId } = Route.useParams();
  return (
    <section
      className="flex flex-col gap-2 rounded-md bg-muted/50 p-3 text-sm"
      data-testid="assistant-memory"
    >
      <h3 className="font-medium">{t("assistant.memory.heading")}</h3>
      <p className="text-xs text-muted-foreground">{t("assistant.memory.explain")}</p>
      {MEMORY_KINDS.map((kind) => {
        const items = memory.items.filter((i) => i.kind === kind);
        if (items.length === 0) return null;
        const total = memory.totals[kind] ?? items.length;
        return (
          <div key={kind} className="flex flex-col gap-1" data-testid={`assistant-memory-${kind}`}>
            <h4 className="text-xs font-medium uppercase text-muted-foreground">
              {t(`assistant.memory.kinds.${kind}`)}
              {total > items.length &&
                ` · ${t("assistant.memory.more", { shown: items.length, total })}`}
            </h4>
            <ul className="flex flex-col gap-2">
              {items.map((i) => (
                <li key={i.itemId} className="flex flex-col gap-0.5">
                  {i.context && (
                    <span className="text-xs text-muted-foreground">
                      {t("assistant.memory.remark")}: <q>{i.context}</q>
                    </span>
                  )}
                  <span>{i.text}</span>
                  <span className="text-xs text-muted-foreground">
                    {i.meetingOn &&
                      `${t("assistant.memory.meeting", { date: date(i.meetingOn) })} · `}
                    {i.status === "done" && `${t("assistant.memory.done")} · `}
                    {t("assistant.memory.by", {
                      who: i.decidedBy ?? t("assistant.memory.formerMember"),
                      date: date(i.decidedAt),
                    })}
                    {i.decidedAt > askedAt && ` · ${t("assistant.memory.after")}`}
                  </span>
                </li>
              ))}
            </ul>
            {kind === "decision" && (
              <Link
                to="/projects/$projectId/site-decisions"
                params={{ projectId }}
                className="text-xs underline"
              >
                {t("assistant.memory.open")}
              </Link>
            )}
          </div>
        );
      })}
    </section>
  );
}

function NotFound({ exchange: e, data }: { exchange: Exchange; data: Screen }) {
  const t = useT();
  const s = e.searched;
  const filters = s
    ? [
        ...s.filters.phase.map((p) => t(`search.phases.${p}` as MessageKey)),
        ...s.filters.piece_kind.map((k) => t(`pieceKinds.${k}` as MessageKey)),
        ...(s.filters.work_package_id
          ? [data.workPackages.find((w) => w.id === s.filters.work_package_id)?.code ?? ""]
          : []),
      ]
    : [];
  return (
    <div className="flex flex-col gap-1 text-sm" data-testid="assistant-not-found">
      <p>{t("assistant.notFound")}</p>
      {/* A verdict question keeps only passages holding two of its words: no reason is given. */}
      {e.kind === "question" &&
        !e.fixed.includes("no_opinion") &&
        (e.passagesSent === 0 || e.modelCalled) && (
          <p className="text-xs text-muted-foreground" data-testid="assistant-not-found-why">
            {e.passagesSent === 0
              ? t("assistant.noPassage")
              : t.plural("assistant.passagesRead", e.passagesSent)}
          </p>
        )}
      {s && (
        <p className="text-xs text-muted-foreground">
          {t.plural("assistant.searchedPieces", s.pieces.length)}
          {filters.length > 0 && ` · ${t("assistant.filters", { filters: filters.join(", ") })}`}
        </p>
      )}
      {s && s.undated_minutes > 0 && (
        <p className="text-xs text-muted-foreground">
          {t.plural("assistant.undatedMinutes", s.undated_minutes)}
        </p>
      )}
    </div>
  );
}

/** What is shown beside a citation: phase, file, number, index and the date that places it. */
function labelText(
  t: ReturnType<typeof useT>,
  date: (iso: string) => string,
  labels: CitationLabels,
  file: string | null,
) {
  const dated = labels.date
    ? t(
        (
          {
            contract: "assistant.label.effective",
            change_order: "assistant.label.effective",
            site_meeting: "assistant.label.meeting",
            execution: "assistant.label.deposited",
            review: "assistant.label.returned",
          } as Record<string, MessageKey>
        )[labels.phase] ?? "assistant.label.date",
        { date: date(labels.date) },
      )
    : null;
  return [
    t(`search.phases.${labels.phase}` as MessageKey),
    file,
    labels.number,
    labels.revision ? t("assistant.label.index", { index: labels.revision }) : null,
    dated,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Citation({ citation: c, data }: { citation: StoredCitation; data: Screen }) {
  const t = useT();
  const date = useDate();
  const open = useOpenSource();
  return (
    // A pastel background sets the quoted source apart from the answer's own sentences.
    <button
      type="button"
      className="flex items-start gap-2 rounded-md border-l-4 border-sky-400 bg-sky-50 px-3 py-2 text-left hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-ring dark:border-sky-600 dark:bg-sky-950/40 dark:hover:bg-sky-950/70"
      onClick={() => open({ fragmentId: c.fragment_id, passage: c.passage })}
      aria-label={t("assistant.openSource")}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        {c.passage ? (
          <q className="text-sm">{c.passage}</q>
        ) : (
          <span className="text-sm italic text-muted-foreground">
            {t("assistant.passageWithheld")}
          </span>
        )}
        <span className="text-xs text-muted-foreground" data-testid="assistant-citation-label">
          {labelText(t, date, c.labels, data.fileOfFragment[c.fragment_id] ?? null)}
        </span>
      </span>
      <FileSearch aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

function PresetResult({ exchange: e, data }: { exchange: Exchange; data: Screen }) {
  const t = useT();
  const preset = e.preset;
  if (!preset) return null;
  const counts = [
    ["assistant.preset.withheld", preset.withheld],
    ["assistant.preset.noKind", preset.excluded.no_kind],
    ["assistant.preset.clauseOnly", preset.excluded.clause_only],
    ["assistant.preset.outOfBaseline", preset.excluded.out_of_baseline],
  ] as const;
  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="assistant-preset">
      {preset.groups.length === 0 && preset.withheld === 0 && <p>{t("assistant.preset.empty")}</p>}
      {preset.groups.map((g) => (
        <PresetGroupItem key={`${g.document_id}:${g.date}`} group={g} data={data} />
      ))}
      {counts.map(([key, n]) =>
        n > 0 ? (
          <p key={key} className="text-xs text-muted-foreground">
            {t.plural(key, n)}
          </p>
        ) : null,
      )}
    </div>
  );
}

function PresetGroupItem({ group: g, data }: { group: PresetGroup; data: Screen }) {
  const t = useT();
  const date = useDate();
  const file = data.fileOfDocument[g.document_id] ?? null;
  return (
    <div className="flex flex-col gap-2">
      <p className="font-medium">
        {g.change_order
          ? [
              t("assistant.preset.changeOrder", { number: g.number ?? "" }),
              g.date
                ? t("assistant.preset.effective", { date: date(g.date) })
                : t("assistant.preset.effectiveWithheld"),
            ].join(" · ")
          : labelText(
              t,
              date,
              { phase: g.phase, piece: "", number: g.number, revision: g.revision, date: g.date },
              file,
            )}
      </p>
      <ul className="flex flex-col gap-2">
        {g.lines.map((l) => (
          <li key={l.requirement_id} className="flex flex-col gap-1">
            <span>
              {l.text}
              {l.common && (
                <span className="ml-2 text-xs text-muted-foreground">
                  ({t("assistant.preset.common")})
                </span>
              )}
            </span>
            <Citation
              citation={{
                fragment_id: l.fragment_id,
                passage: l.passage,
                labels: {
                  phase: g.phase,
                  piece: "",
                  number: g.number,
                  revision: g.revision,
                  date: g.date,
                },
              }}
              data={{ ...data, fileOfFragment: { ...data.fileOfFragment, [l.fragment_id]: file } }}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
