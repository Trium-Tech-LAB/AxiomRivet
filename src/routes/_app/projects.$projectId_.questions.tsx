import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/components/use-action";
import { useLocale, useT } from "@/i18n";
import { getProject } from "@/lib/projects";
import {
  answerQuestionFn,
  askQuestionFn,
  closeQuestionFn,
  getQuestions,
  type QuestionRefusal,
  questionsSearch,
} from "@/lib/questions/questions";
import type { Question } from "@/lib/questions/questions.server";
import { filterQuestions, QUESTION_FILTERS, type QuestionSide } from "@/lib/questions/state";
import { selectClass } from "@/lib/utils";

// R14: the question register between us and the design offices, the same screen on both sides.
// Its filters are the lists the counts of each party link to.
export const Route = createFileRoute("/_app/projects/$projectId_/questions")({
  validateSearch: questionsSearch,
  loaderDeps: ({ search }) => ({ fragment: search.fragment }),
  loader: async ({ params, deps }) => {
    const data = { projectId: params.projectId };
    const [project, loaded] = await Promise.all([
      getProject({ data }),
      getQuestions({ data: { ...data, fragment: deps.fragment } }),
    ]);
    return { project, ...loaded };
  },
  component: QuestionsPage,
});

type Loaded = Awaited<ReturnType<typeof getQuestions>>;

function Refusal({ error }: { error: QuestionRefusal | null }) {
  const t = useT();
  if (!error) return null;
  return (
    <Alert variant="destructive" role="status">
      <AlertDescription>{t(`questions.errors.${error}`)}</AlertDescription>
    </Alert>
  );
}

function QuestionsPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  const { side, parties, questions, fragment } = loaded;
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const hydrated = useHydrated();
  const [composing, setComposing] = useState(fragment !== null);
  const shown = filterQuestions(questions, search.party, search.state);
  const set = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("questions.title")}
        </h1>
        {side && !composing && parties.length > 0 && (
          <Button disabled={!hydrated} onClick={() => setComposing(true)}>
            {t("questions.new")}
          </Button>
        )}
      </div>
      {side && composing && (
        <NewQuestion
          loaded={loaded}
          onDone={() => {
            setComposing(false);
            if (search.fragment) set({ fragment: undefined });
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {side === "contractor" && (
          <label className="flex items-center gap-2">
            {t("questions.party")}
            <select
              className={selectClass}
              disabled={!hydrated}
              value={search.party ?? ""}
              onChange={(e) => set({ party: e.target.value || undefined })}
            >
              <option value="">{t("questions.filters.all")}</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex items-center gap-2">
          {t("questions.show")}
          <select
            className={selectClass}
            disabled={!hydrated}
            value={search.state ?? ""}
            onChange={(e) => set({ state: (e.target.value || undefined) as typeof search.state })}
          >
            <option value="">{t("questions.filters.all")}</option>
            {QUESTION_FILTERS.map((f) => (
              <option key={f} value={f}>
                {t(`questions.filters.${f}`)}
              </option>
            ))}
          </select>
        </label>
        <span className="text-muted-foreground" role="status" data-testid="questions-shown">
          {t.plural("questions.count", shown.length)}
        </span>
      </div>
      {shown.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {questions.length === 0 ? t("questions.empty") : t("questions.none")}
        </p>
      )}
      {[...shown].reverse().map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          side={side}
          relay={loaded.relays[q.id] ?? null}
          canRelay={loaded.canRelay}
          projectId={loaded.project.id}
        />
      ))}
    </section>
  );
}

/** A question: to a design office from our side, or to us from the office's side. */
function NewQuestion({ loaded, onDone }: { loaded: Loaded; onDone: () => void }) {
  const t = useT();
  const id = useId();
  const ask = useServerFn(askQuestionFn);
  const { run, error, busy } = useAction<QuestionRefusal>();
  const { parties, orders, entries, fragment } = loaded;
  const [partyId, setPartyId] = useState(parties[0]?.id ?? "");
  const [kind, setKind] = useState<"order" | "entry" | "passage">(fragment ? "passage" : "order");
  const [target, setTarget] = useState("");
  const [passage, setPassage] = useState(fragment?.text ?? "");
  const [body, setBody] = useState("");
  const [due, setDue] = useState("");
  const targets =
    kind === "order"
      ? orders
          .filter((o) => o.partyId === partyId)
          .map((o) => ({ id: o.id, label: t("questions.order", { number: o.number }) }))
      : entries.filter((e) => e.partyId === partyId);
  const kinds = fragment ? (["passage"] as const) : (["order", "entry"] as const);
  return (
    <form
      className="flex flex-col gap-4 rounded-xl border bg-muted/40 px-5 py-4"
      aria-label={t("questions.new")}
      onSubmit={async (e) => {
        e.preventDefault();
        const link =
          kind === "passage" && fragment
            ? { kind, id: fragment.id, passage }
            : { kind: kind as "order" | "entry", id: target };
        if (await run(() => ask({ data: { partyId, body, dueOn: due, link } }))) onDone();
      }}
    >
      {loaded.side === "contractor" && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-party`}>{t("questions.party")}</Label>
          <select
            id={`${id}-party`}
            className={`${selectClass} w-72`}
            value={partyId}
            onChange={(e) => {
              setPartyId(e.target.value);
              setTarget("");
            }}
          >
            {parties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
        <legend className="mb-1 font-medium">{t("questions.about")}</legend>
        {kinds.map((k) => (
          <label key={k} className="flex items-center gap-1.5">
            <input
              type="radio"
              name={`${id}-kind`}
              checked={kind === k}
              onChange={() => {
                setKind(k);
                setTarget("");
              }}
            />
            {t(`questions.kinds.${k}`)}
          </label>
        ))}
        {kind !== "passage" && (
          <select
            aria-label={t(`questions.kinds.${kind}`)}
            required
            className={selectClass}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value="" />
            {targets.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        )}
      </fieldset>
      {kind === "passage" && fragment && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-passage`}>{t("questions.passage")}</Label>
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            {t("questions.passageOf", { file: fragment.fileName })}
            <SourceButton source={{ fragmentId: fragment.id, passage }} />
          </p>
          <Textarea
            id={`${id}-passage`}
            required
            rows={4}
            value={passage}
            onChange={(e) => setPassage(e.target.value)}
          />
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-body`}>{t("questions.body")}</Label>
        <Textarea
          id={`${id}-body`}
          required
          maxLength={8000}
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-due`}>{t("questions.due")}</Label>
        <Input
          id={`${id}-due`}
          type="date"
          required
          className="w-44"
          value={due}
          onChange={(e) => setDue(e.target.value)}
        />
      </div>
      <Refusal error={error} />
      <div>
        <Button type="submit" disabled={busy || !partyId}>
          {t("questions.ask")}
        </Button>
      </div>
    </form>
  );
}

function QuestionCard({
  question: q,
  side,
  relay,
  canRelay,
  projectId,
}: {
  question: Question;
  side: QuestionSide | null;
  relay: { relayedOn: string; answerReceivedOn: string | null } | null;
  canRelay: boolean;
  projectId: string;
}) {
  const t = useT();
  const locale = useLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short" });
  const day = (iso: string) => date.format(new Date(`${iso}T12:00:00`));
  const answer = useServerFn(answerQuestionFn);
  const close = useServerFn(closeQuestionFn);
  const { run, error, busy } = useAction<QuestionRefusal>();
  const [reply, setReply] = useState("");
  const title = `${t("questions.number", { number: q.number })} · ${q.partyName}`;
  const about =
    q.link.kind === "order"
      ? t("questions.order", { number: q.link.number ?? "" })
      : q.link.kind === "entry"
        ? `${q.link.code} ${q.link.title}`
        : t("questions.passageOf", { file: q.link.fileName });
  return (
    <article
      aria-label={title}
      className="flex flex-col gap-3 rounded-xl border px-5 py-4"
      id={`item-${q.id}`}
      data-testid="question"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <span className="text-sm text-muted-foreground">
          {q.askedBy === "contractor"
            ? t("questions.asked.contractor")
            : t("questions.asked.party", { party: q.partyName })}
        </span>
        <span className="flex-1" />
        {q.overdue && (
          <Badge className="bg-late-soft text-late" data-testid="question-overdue">
            {t("questions.overdue")}
          </Badge>
        )}
        <Badge
          variant={q.status === "open" ? "outline" : "secondary"}
          data-testid="question-status"
        >
          {t(`questions.statuses.${q.status}`)}
        </Badge>
      </div>
      <p className="text-sm">
        <span className="font-medium">{about}</span> ·{" "}
        {t("questions.dueOn", { date: day(q.dueOn) })}{" "}
        <span className="text-muted-foreground">({t("questions.entered")})</span>
      </p>
      {q.link.kind === "passage" && (
        <div className="flex items-start gap-2">
          <blockquote className="border-l-2 pl-3 text-sm whitespace-pre-line text-muted-foreground">
            {q.link.passage}
          </blockquote>
          {q.link.fragmentId && (
            <SourceButton source={{ fragmentId: q.link.fragmentId, passage: q.link.passage }} />
          )}
        </div>
      )}
      <p className="text-sm whitespace-pre-line" data-testid="question-body">
        {q.body}
      </p>
      {q.answer && (
        <div className="rounded-lg bg-muted/50 px-4 py-3 text-sm" data-testid="question-answer">
          <div className="font-medium">
            {t("questions.answered", { date: date.format(new Date(q.answer.at)) })}
          </div>
          <p className="whitespace-pre-line">{q.answer.body}</p>
        </div>
      )}
      {q.closedAt && (
        <p className="text-sm text-muted-foreground">
          {t("questions.closed", { date: date.format(new Date(q.closedAt)) })}
        </p>
      )}
      {relay && (
        <p className="text-sm text-muted-foreground" data-testid="question-relay">
          {t("pmQuestions.relayed", { date: day(relay.relayedOn) })}
          {relay.answerReceivedOn &&
            ` · ${t("pmQuestions.answerReceived", { date: day(relay.answerReceivedOn) })}`}
        </p>
      )}
      {canRelay && q.askedBy === "party" && !relay && (
        <div>
          <Link
            to="/projects/$projectId/pm-questions"
            params={{ projectId }}
            search={{ relay: q.id }}
            className="text-sm text-link hover:underline"
          >
            {t("pmQuestions.relay")}
          </Link>
        </div>
      )}
      {side && side !== q.askedBy && q.status === "open" && (
        <form
          className="flex flex-col gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => answer({ data: { questionId: q.id, body: reply } }))) setReply("");
          }}
        >
          <Textarea
            aria-label={t("questions.answerLabel")}
            required
            maxLength={8000}
            rows={2}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
          />
          <div>
            <Button size="sm" disabled={busy}>
              {t("questions.answer")}
            </Button>
          </div>
        </form>
      )}
      {side === q.askedBy && q.status !== "closed" && (
        <div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => close({ data: { questionId: q.id } }))}
          >
            {t("questions.close")}
          </Button>
        </div>
      )}
      <Refusal error={error} />
    </article>
  );
}
