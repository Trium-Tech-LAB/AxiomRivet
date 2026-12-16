import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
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
import { type MessageKey, useLocale, useT } from "@/i18n";
import {
  exportPmQuestionsFn,
  fillPmSheetFn,
  getPmQuestions,
  linkPmChangeOrderFn,
  markPmAnswerFn,
  type PmRefusal,
  type PmSourcePreview,
  pmQuestionsSearch,
  raisePmQuestionFn,
  recordPmStateFn,
  savePmSheetTemplateFn,
} from "@/lib/pm-questions/pm-questions";
import type { PmQuestion } from "@/lib/pm-questions/pm-questions.server";
import { PM_SHEET_FIELDS, type PmSheetField } from "@/lib/pm-questions/sheet";
import {
  changesContractWithoutOrder,
  inPmFilter,
  isWaiting,
  PM_FILTERS,
} from "@/lib/pm-questions/state";
import { getProject } from "@/lib/projects";
import { previewReplyTemplate } from "@/lib/reply-sheet/functions";
import type { TemplateSheet } from "@/lib/reply-sheet/template";
import { selectClass } from "@/lib/utils";

// R94: the questions to the project manager, raised by our side from their source, recorded as
// sent and answered by a person, exported for sending (the tool sends nothing).
export const Route = createFileRoute("/_app/projects/$projectId_/pm-questions")({
  validateSearch: pmQuestionsSearch,
  loaderDeps: ({ search }) => ({
    fragment: search.fragment,
    remark: search.remark,
    entry: search.entry,
    finding: search.finding,
    relay: search.relay,
  }),
  loader: async ({ params, deps }) => {
    const data = { projectId: params.projectId };
    const [project, loaded] = await Promise.all([
      getProject({ data }),
      getPmQuestions({ data: { ...data, source: deps } }),
    ]);
    return { project, ...loaded };
  },
  component: PmQuestionsPage,
});

type Loaded = Awaited<ReturnType<typeof getPmQuestions>> & {
  project: Awaited<ReturnType<typeof getProject>>;
};
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function download(fileName: string, base64: string) {
  const url = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: XLSX_TYPE }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function Refusal({ error }: { error: PmRefusal | null }) {
  const t = useT();
  if (!error) return null;
  return (
    <Alert variant="destructive" role="status">
      <AlertDescription>{t(`pmQuestions.errors.${error}`)}</AlertDescription>
    </Alert>
  );
}

function useDay() {
  const locale = useLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" });
  return (iso: string) => date.format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso));
}

function PmQuestionsPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  const { project, questions, counts, source, canRaise, internal } = loaded;
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const hydrated = useHydrated();
  const exportFn = useServerFn(exportPmQuestionsFn);
  const [exporting, setExporting] = useState(false);
  const shown = questions.filter(
    (q) => inPmFilter(q, search.state) && (!search.wp || q.workPackageIds.includes(search.wp)),
  );
  const set = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const clearSource = () =>
    set({
      fragment: undefined,
      remark: undefined,
      entry: undefined,
      finding: undefined,
      relay: undefined,
    });
  if (!internal)
    return (
      <section className="max-w-4xl px-5 pt-2 pb-10">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("pmQuestions.title")}
        </h1>
        <p className="mt-4 text-sm text-muted-foreground">{t("pmQuestions.empty")}</p>
      </section>
    );
  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("pmQuestions.title")}
        </h1>
        <Button
          variant="outline"
          disabled={!hydrated || exporting}
          onClick={async () => {
            setExporting(true);
            try {
              const file = await exportFn({ data: { projectId: project.id } });
              download(file.fileName, file.base64);
            } finally {
              setExporting(false);
            }
          }}
        >
          {t("pmQuestions.export.button")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("pmQuestions.intro")}</p>
      {canRaise && source && <RaiseForm loaded={loaded} source={source} onDone={clearSource} />}
      {canRaise && !source && (
        <p className="text-sm text-muted-foreground">{t("pmQuestions.howToRaise")}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          {t("pmQuestions.show")}
          <select
            className={selectClass}
            disabled={!hydrated}
            value={search.state ?? ""}
            onChange={(e) => set({ state: (e.target.value || undefined) as typeof search.state })}
          >
            <option value="">{t("pmQuestions.filters.all")}</option>
            {PM_FILTERS.map((f) => (
              <option key={f} value={f}>
                {`${t(`pmQuestions.filters.${f}`)} (${counts[f]})`}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("pmQuestions.workPackages")}
          <select
            className={selectClass}
            disabled={!hydrated}
            value={search.wp ?? ""}
            onChange={(e) => set({ wp: e.target.value || undefined })}
          >
            <option value="">{t("pmQuestions.filters.all")}</option>
            {loaded.packages.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
          </select>
        </label>
        <span className="text-muted-foreground" role="status" data-testid="pm-questions-shown">
          {t.plural("pmQuestions.count", shown.length)}
        </span>
      </div>
      {shown.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {questions.length === 0 ? t("pmQuestions.empty") : t("pmQuestions.none")}
        </p>
      )}
      {[...shown].reverse().map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          loaded={loaded}
          cited={source?.kind === "passage" ? source : null}
        />
      ))}
      <SheetPanel loaded={loaded} />
    </section>
  );
}

function sourceLabel(
  t: ReturnType<typeof useT>,
  s: PmQuestion["source"] | PmSourcePreview,
): string {
  if ("fragmentId" in s || s.kind === "passage")
    return t("pmQuestions.sources.passage", {
      file: "fileName" in s ? s.fileName : (s as PmSourcePreview).label,
    });
  if (s.kind === "remark")
    return "ordinal" in s
      ? t("pmQuestions.sources.remarkOf", { file: s.fileName, number: s.ordinal })
      : `${t("pmQuestions.sources.remark")} ${s.label}`;
  if (s.kind === "entry")
    return "code" in s
      ? `${t("pmQuestions.sources.entry")} ${s.code} ${s.title}`
      : `${t("pmQuestions.sources.entry")} ${s.label}`;
  if (s.kind === "finding") {
    const kind = "findingKind" in s ? s.findingKind : s.label;
    return `${t("pmQuestions.sources.finding")}: ${t(`baselineReview.findings.kinds.${kind}` as MessageKey)}`;
  }
  return t("pmQuestions.sources.relay", {
    party: "partyName" in s ? s.partyName : (s as PmSourcePreview).label,
  });
}

/** The longest start of a passage the server accepts as a citation (4000 code units), never
 * cutting a character in two: the person shortens it further if needed. */
function citable(text: string) {
  let out = "";
  for (const char of text) {
    if (out.length + char.length > 4000) break;
    out += char;
  }
  return out;
}

/** A new question, raised from the source the screen was opened from. */
function RaiseForm({
  loaded,
  source,
  onDone,
}: {
  loaded: Loaded;
  source: PmSourcePreview;
  onDone: () => void;
}) {
  const t = useT();
  const id = useId();
  const raise = useServerFn(raisePmQuestionFn);
  const { run, error, busy } = useAction<PmRefusal>();
  const [passage, setPassage] = useState(
    source.kind === "passage" ? citable(source.text ?? "") : "",
  );
  // A relay starts empty: what goes up is our own question, the office's text is shown above only.
  const [body, setBody] = useState("");
  const [due, setDue] = useState("");
  const [packages, setPackages] = useState<string[]>(
    source.workPackageIds.filter((w) => loaded.packages.some((p) => p.id === w)),
  );
  return (
    <form
      className="flex flex-col gap-4 rounded-xl border bg-muted/40 px-5 py-4"
      aria-label={t("pmQuestions.raiseTitle")}
      onSubmit={async (e) => {
        e.preventDefault();
        const ref =
          source.kind === "passage"
            ? { kind: source.kind, id: source.id, passage }
            : { kind: source.kind, id: source.id };
        if (
          await run(() =>
            raise({
              data: {
                projectId: loaded.project.id,
                body,
                dueOn: due,
                workPackageIds: packages,
                source: ref,
              },
            }),
          )
        )
          onDone();
      }}
    >
      <h2 className="font-semibold">{t("pmQuestions.raiseTitle")}</h2>
      <p className="text-sm">
        <span className="font-medium">{t("pmQuestions.about")}</span> · {sourceLabel(t, source)}
      </p>
      {source.kind === "passage" ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-passage`}>{t("pmQuestions.passage")}</Label>
          <Textarea
            id={`${id}-passage`}
            required
            maxLength={4000}
            rows={4}
            value={passage}
            onChange={(e) => setPassage(e.target.value)}
          />
          <div>
            <SourceButton source={{ fragmentId: source.id, passage }} />
          </div>
        </div>
      ) : (
        source.text && (
          <blockquote className="border-l-2 pl-3 text-sm whitespace-pre-line text-muted-foreground">
            {source.text}
          </blockquote>
        )
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-body`}>{t("pmQuestions.body")}</Label>
        <Textarea
          id={`${id}-body`}
          required
          maxLength={8000}
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      {loaded.packages.length > 0 && (
        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
          <legend className="mb-1 font-medium">{t("pmQuestions.workPackages")}</legend>
          {loaded.packages.map((w) => (
            <label key={w.id} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={packages.includes(w.id)}
                onChange={(e) =>
                  setPackages((current) =>
                    e.target.checked ? [...current, w.id] : current.filter((x) => x !== w.id),
                  )
                }
              />
              {w.code}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-due`}>{t("pmQuestions.due")}</Label>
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
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {t("pmQuestions.raise")}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t("pmQuestions.cancel")}
        </Button>
      </div>
    </form>
  );
}

function QuestionCard({
  question: q,
  loaded,
  cited,
}: {
  question: PmQuestion;
  loaded: Loaded;
  cited: PmSourcePreview | null;
}) {
  const t = useT();
  const id = useId();
  const day = useDay();
  const record = useServerFn(recordPmStateFn);
  const mark = useServerFn(markPmAnswerFn);
  const link = useServerFn(linkPmChangeOrderFn);
  const { run, error, busy } = useAction<PmRefusal>();
  const [sentOn, setSentOn] = useState("");
  const [answer, setAnswer] = useState({ body: "", on: "", cite: false, passage: "" });
  const [newDue, setNewDue] = useState("");
  const [order, setOrder] = useState("");
  const title = `${t("pmQuestions.reference", { number: q.number })} · ${sourceLabel(t, q.source)}`;
  const canWrite = loaded.canRaise;
  return (
    <article
      aria-label={t("pmQuestions.reference", { number: q.number })}
      className="flex flex-col gap-3 rounded-xl border px-5 py-4"
      id={`item-${q.id}`}
      data-testid="pm-question"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <span className="text-sm text-muted-foreground">{q.workPackages.join(", ")}</span>
        <span className="flex-1" />
        {q.overdue && (
          <Badge className="bg-late-soft text-late" data-testid="pm-question-overdue">
            {t("pmQuestions.overdue")}
          </Badge>
        )}
        <Badge
          variant={isWaiting(q.status) ? "outline" : "secondary"}
          data-testid="pm-question-status"
        >
          {t(`pmQuestions.statuses.${q.status}`)}
        </Badge>
      </div>
      {q.dueOn && (
        <p className="text-sm">
          {t("pmQuestions.dueOn", { date: day(q.dueOn) })}{" "}
          <span className="text-muted-foreground">({t("pmQuestions.entered")})</span>
          {q.sentOn && ` · ${t("pmQuestions.sentOn", { date: day(q.sentOn) })}`}
        </p>
      )}
      {q.source.kind === "passage" && (
        <div className="flex items-start gap-2">
          <blockquote className="border-l-2 pl-3 text-sm whitespace-pre-line text-muted-foreground">
            {q.source.passage}
          </blockquote>
          <SourceButton source={{ fragmentId: q.source.fragmentId, passage: q.source.passage }} />
        </div>
      )}
      {(q.source.kind === "remark" || q.source.kind === "relay") && (
        <blockquote className="border-l-2 pl-3 text-sm whitespace-pre-line text-muted-foreground">
          {q.source.kind === "remark" ? q.source.text : q.source.body}
        </blockquote>
      )}
      <p className="text-sm whitespace-pre-line" data-testid="pm-question-body">
        {q.body}
      </p>
      {q.answer && (
        <div className="rounded-lg bg-muted/50 px-4 py-3 text-sm" data-testid="pm-question-answer">
          <div className="font-medium">
            {t("pmQuestions.answeredOn", { date: day(q.answer.on) })}
          </div>
          <p className="whitespace-pre-line">{q.answer.body}</p>
          {q.answer.passage && (
            <div className="mt-2 flex items-start gap-2">
              <blockquote className="border-l-2 pl-3 whitespace-pre-line text-muted-foreground">
                {q.answer.passage.passage}
              </blockquote>
              <SourceButton
                source={{
                  fragmentId: q.answer.passage.fragmentId,
                  passage: q.answer.passage.passage,
                }}
              />
            </div>
          )}
          <p className="mt-2 text-xs text-muted-foreground">{t("pmQuestions.notSource")}</p>
          <ContractMark q={q} />
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">
          {t("pmQuestions.history")}
        </summary>
        <ul className="mt-1 list-disc pl-5">
          {q.events.map((e) => (
            <li key={e.at}>
              {t("pmQuestions.event", {
                status: t(`pmQuestions.statuses.${e.status}`),
                date: day(e.at),
              })}
              {e.statedOn && ` (${day(e.statedOn)})`}
              {e.dueOn && ` · ${t("pmQuestions.dueOn", { date: day(e.dueOn) })}`}
            </li>
          ))}
        </ul>
      </details>
      {canWrite && q.status === "open" && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            await run(() => record({ data: { questionId: q.id, status: "sent", on: sentOn } }));
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-sent`}>{t("pmQuestions.sentDay")}</Label>
            <Input
              id={`${id}-sent`}
              type="date"
              required
              className="w-44"
              value={sentOn}
              onChange={(e) => setSentOn(e.target.value)}
            />
          </div>
          <Button size="sm" variant="outline" disabled={busy}>
            {t("pmQuestions.markSent")}
          </Button>
        </form>
      )}
      {canWrite && isWaiting(q.status) && (
        <form
          className="flex flex-col gap-2"
          aria-label={t("pmQuestions.recordAnswer")}
          onSubmit={async (e) => {
            e.preventDefault();
            await run(() =>
              record({
                data: {
                  questionId: q.id,
                  status: "answered",
                  on: answer.on,
                  body: answer.body,
                  cited:
                    answer.cite && cited && answer.passage
                      ? { fragmentId: cited.id, passage: answer.passage }
                      : undefined,
                },
              }),
            );
          }}
        >
          <Label htmlFor={`${id}-answer`}>{t("pmQuestions.answerText")}</Label>
          <Textarea
            id={`${id}-answer`}
            required
            maxLength={8000}
            rows={2}
            value={answer.body}
            onChange={(e) => setAnswer({ ...answer, body: e.target.value })}
          />
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-answered`}>{t("pmQuestions.answerDay")}</Label>
              <Input
                id={`${id}-answered`}
                type="date"
                required
                className="w-44"
                value={answer.on}
                onChange={(e) => setAnswer({ ...answer, on: e.target.value })}
              />
            </div>
            {cited && (
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={answer.cite}
                  onChange={(e) =>
                    setAnswer({
                      ...answer,
                      cite: e.target.checked,
                      // The whole passage opened from search, for the person to shorten.
                      passage: answer.passage || citable(cited.text ?? ""),
                    })
                  }
                />
                {t("pmQuestions.citeAnswer", { file: cited.label })}
              </label>
            )}
            <Button size="sm" disabled={busy}>
              {t("pmQuestions.recordAnswer")}
            </Button>
          </div>
          {cited && answer.cite && (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-answer-passage`}>{t("pmQuestions.passage")}</Label>
              <Textarea
                id={`${id}-answer-passage`}
                required
                maxLength={4000}
                rows={4}
                value={answer.passage}
                onChange={(e) => setAnswer({ ...answer, passage: e.target.value })}
              />
            </div>
          )}
        </form>
      )}
      {canWrite && (
        <div className="flex flex-wrap items-end gap-2">
          {q.status !== "closed" && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run(() => record({ data: { questionId: q.id, status: "closed" } }))
              }
            >
              {t("pmQuestions.close")}
            </Button>
          )}
          {(q.status === "answered" || q.status === "closed") && (
            <form
              className="flex items-end gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                await run(() =>
                  record({ data: { questionId: q.id, status: "open", dueOn: newDue } }),
                );
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-due`}>{t("pmQuestions.newDue")}</Label>
                <Input
                  id={`${id}-due`}
                  type="date"
                  required
                  className="w-44"
                  value={newDue}
                  onChange={(e) => setNewDue(e.target.value)}
                />
              </div>
              <Button size="sm" variant="outline" disabled={busy}>
                {t("pmQuestions.reopen")}
              </Button>
            </form>
          )}
        </div>
      )}
      {loaded.canLink && q.changesContract === true && (
        <div className="flex flex-wrap items-end gap-2 text-sm">
          {q.changeOrders.map((o) => (
            <Button
              key={o.id}
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  link({ data: { questionId: q.id, documentId: o.id, linked: false } }),
                )
              }
            >
              {t("pmQuestions.contract.detach", { number: o.number })}
            </Button>
          ))}
          <select
            aria-label={t("pmQuestions.contract.choose")}
            className={selectClass}
            value={order}
            onChange={(e) => setOrder(e.target.value)}
          >
            <option value="" />
            {loaded.changeOrders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.number}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !order}
            onClick={() =>
              void run(() => link({ data: { questionId: q.id, documentId: order, linked: true } }))
            }
          >
            {t("pmQuestions.contract.attach")}
          </Button>
        </div>
      )}
      <Refusal error={error} />
      {canWrite && q.answer && (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy || q.changesContract === true}
            onClick={() =>
              void run(() => mark({ data: { questionId: q.id, changesContract: true } }))
            }
          >
            {t("pmQuestions.contract.yes")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || q.changesContract === false}
            onClick={() =>
              void run(() => mark({ data: { questionId: q.id, changesContract: false } }))
            }
          >
            {t("pmQuestions.contract.no")}
          </Button>
        </div>
      )}
    </article>
  );
}

function ContractMark({ q }: { q: PmQuestion }) {
  const t = useT();
  return (
    <p className="mt-1 text-sm" data-testid="pm-contract-mark">
      {q.changesContract === null
        ? t("pmQuestions.contract.none")
        : t(`pmQuestions.contract.marked.${q.changesContract ? "yes" : "no"}`)}
      {q.changesContract === true &&
        ` · ${
          q.changeOrders.length > 0
            ? t("pmQuestions.contract.orders", {
                numbers: q.changeOrders.map((o) => o.number).join(", "),
              })
            : changesContractWithoutOrder(q)
              ? t("pmQuestions.contract.noOrder")
              : ""
        }`}
    </p>
  );
}

const SHEET_ERRORS = new Set([
  "forbidden",
  "sameHeader",
  "noTemplate",
  "layoutChanged",
  "unreadable",
  "missingFile",
  "fileTooLarge",
  "unsupportedFormat",
]);

/** The project's own question sheet: its columns mapped once, then a copy filled on demand. */
function SheetPanel({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const id = useId();
  const preview = useServerFn(previewReplyTemplate);
  const save = useServerFn(savePmSheetTemplateFn);
  const fill = useServerFn(fillPmSheetFn);
  const router = useRouter();
  const hydrated = useHydrated();
  const [sheets, setSheets] = useState<TemplateSheet[] | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [columns, setColumns] = useState<Partial<Record<PmSheetField, string>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const projectId = loaded.project.id;
  const sheet = sheets?.[sheetIndex];
  const form = (file: File) => {
    const body = new FormData();
    body.set("projectId", projectId);
    body.set("file", file);
    return body;
  };
  // The reader's refusals this panel names; any other one (an archive refused, an old format)
  // reads as a file that could not be read, never as a raw key.
  const error = (code: string) =>
    setFailure(
      t(`pmQuestions.sheet.errors.${SHEET_ERRORS.has(code) ? code : "unreadable"}` as MessageKey),
    );
  return (
    <section
      aria-label={t("pmQuestions.sheet.title")}
      className="flex flex-col gap-3 rounded-xl border px-5 py-4"
    >
      <h2 className="font-semibold">{t("pmQuestions.sheet.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("pmQuestions.sheet.intro")}</p>
      {loaded.sheetColumns && (
        <p className="text-sm" data-testid="pm-sheet-mapped">
          {t("pmQuestions.sheet.mapped")}
        </p>
      )}
      {loaded.canMap && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-template`}>{t("pmQuestions.sheet.file")}</Label>
          <Input
            id={`${id}-template`}
            type="file"
            accept=".xlsx"
            disabled={!hydrated}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              setFailure(null);
              setMessage(null);
              if (!file) return;
              const read = await preview({ data: form(file) });
              if (!read.ok) return error(read.error);
              setSheets(read.sheets);
              setSheetIndex(0);
              setColumns({});
            }}
          />
          {sheets && sheet && (
            <form
              className="flex flex-col gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const mapped = Object.fromEntries(
                  PM_SHEET_FIELDS.flatMap((f) => {
                    const letter = columns[f];
                    const header = sheet.columns.find((c) => c.letter === letter)?.header;
                    return letter && header ? [[f, { column: letter, header }]] : [];
                  }),
                );
                const saved = await save({
                  data: { projectId, columns: mapped as never },
                });
                if (!saved.ok) return error(saved.error);
                setMessage(t("pmQuestions.sheet.saved"));
                // The fill control appears once the mapping is part of the page data.
                await router.invalidate();
              }}
            >
              {sheets.length > 1 && (
                <label className="flex items-center gap-2 text-sm">
                  {t("pmQuestions.sheet.sheetName")}
                  <select
                    className={selectClass}
                    value={sheetIndex}
                    onChange={(e) => setSheetIndex(Number(e.target.value))}
                  >
                    {sheets.map((s, i) => (
                      <option key={s.name} value={i}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {PM_SHEET_FIELDS.map((f) => (
                <label key={f} className="flex items-center gap-2 text-sm">
                  <span className="w-56">{t(`pmQuestions.sheet.fields.${f}`)}</span>
                  <select
                    className={selectClass}
                    required={f === "reference" || f === "body"}
                    value={columns[f] ?? ""}
                    onChange={(e) => setColumns({ ...columns, [f]: e.target.value || undefined })}
                  >
                    <option value="">{t("pmQuestions.sheet.notMapped")}</option>
                    {sheet.columns.map((c) => (
                      <option key={c.letter} value={c.letter}>
                        {`${c.letter} · ${c.header}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <div>
                <Button size="sm">{t("pmQuestions.sheet.save")}</Button>
              </div>
            </form>
          )}
        </div>
      )}
      {loaded.sheetColumns && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-fill`}>{t("pmQuestions.sheet.fill")}</Label>
          <Input
            id={`${id}-fill`}
            type="file"
            accept=".xlsx"
            disabled={!hydrated}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              setFailure(null);
              setMessage(null);
              if (!file) return;
              const filled = await fill({ data: form(file) });
              if (!filled.ok) return error(filled.error);
              download(filled.fileName, filled.base64);
              setMessage(
                [
                  t("pmQuestions.sheet.filled", { added: filled.added, updated: filled.updated }),
                  filled.notWritten.length > 0
                    ? t("pmQuestions.sheet.notWritten", { cells: filled.notWritten.join(", ") })
                    : "",
                ]
                  .filter(Boolean)
                  .join(" "),
              );
            }}
          />
        </div>
      )}
      {message && (
        <p className="text-sm" role="status">
          {message}
        </p>
      )}
      {failure && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{failure}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
