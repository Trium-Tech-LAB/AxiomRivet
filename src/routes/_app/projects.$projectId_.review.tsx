import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, CircleHelp, CircleSlash, CircleX } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExportButton } from "@/components/ExportButton";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Hint } from "@/components/Hint";
import { AnchorLabel } from "@/components/project/CommentsPanel";
import { FragmentLocation, PieceKind } from "@/components/project/piece";
import { PdfPage } from "@/components/review/PdfPage";
import { SourceViewer } from "@/components/source/SourceViewer";
import { OfferBeside } from "@/components/tender/OfferBeside";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { modelName, useLocale, useT } from "@/i18n";
import { runAssessment } from "@/lib/assessment/assess";
import { CONTRACT_STATUS, reasonLabel, TECHNICAL_MERIT } from "@/lib/assessment/values";
import { citesSeveralPieces } from "@/lib/contract/precedence";
import { getSimilarReplies, type LibraryReply } from "@/lib/library/library";
import {
  decide,
  getReview,
  type ReviewComment,
  reviewStatus,
  STATUS_FILTER_VALUES,
  type StatusFilter,
} from "@/lib/review";
import { keptByReviewer, NOT_RECORDED } from "@/lib/reviewers/reviewers";

export const Route = createFileRoute("/_app/projects/$projectId_/review")({
  loader: ({ params }) => getReview({ data: { projectId: params.projectId } }),
  component: ReviewScreen,
});

type Status = ReturnType<typeof reviewStatus>;
const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm";

function StatusMark({ status }: { status: Status }) {
  const t = useT();
  const Icon = {
    toReview: CircleHelp,
    undetermined: CircleSlash,
    validated: CircleCheck,
    rejected: CircleX,
    notAssessed: CircleHelp,
  }[status];
  return (
    <span className={`status status-${status} inline-flex items-center gap-1 text-xs font-medium`}>
      <Icon aria-hidden className="size-3.5" />
      {t(`review.status.${status}`)}
    </span>
  );
}

function ReviewScreen() {
  const t = useT();
  const router = useRouter();
  const { projectId } = Route.useParams();
  const review = Route.useLoaderData();
  const assess = useServerFn(runAssessment);
  const record = useServerFn(decide);
  const [filter, setFilter] = useState<StatusFilter>("all");
  // R99: the remarks of one reviewer's files, or of returned files whose reviewer is not recorded.
  const [reviewer, setReviewer] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [citationIndex, setCitationIndex] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<"noProvider" | "callCap" | "actionFailed" | null>(null);
  // The verdict words that stopped the validation of the reply being written (invariant 1).
  const [verdictWords, setVerdictWords] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // Comments of the last run whose hybrid search answered with full text alone.
  const [searchFallback, setSearchFallback] = useState(0);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLOListElement>(null);

  const visible = useMemo(
    () =>
      review.comments.filter((c) => {
        const status = reviewStatus(c);
        return (
          (filter === "all" || status === filter) &&
          keptByReviewer(c.source ? review.fileReviewers[c.source.id] : null, reviewer || undefined)
        );
      }),
    [review.comments, review.fileReviewers, filter, reviewer],
  );
  const index = Math.max(
    0,
    visible.findIndex((c) => c.id === selectedId),
  );
  const current: ReviewComment | undefined = visible[index];
  const assessment = current?.assessment ?? null;

  // The draft remembers which assessment it was built from: a decision is never sent with the
  // text of another comment (the draft lags one render behind a change of selection).
  const [draft, setDraft] = useState<Draft>({
    assessmentId: "",
    merit: "",
    status: "",
    reply: "",
    copied: [],
    dropped: 0,
    copiedFrom: undefined,
  });
  // Rebuilt when the assessment changes, never when the same one is read again: a reload of the
  // screen (after an action, or the model's batch still running) must not wipe what the person is
  // typing. An assessment is never updated (a decision inserts a new row), so its id names its
  // content.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the id stands for the assessment's value
  useEffect(() => {
    setDraft({
      assessmentId: assessment?.id ?? "",
      merit: assessment?.technical_merit ?? "undetermined",
      status: assessment?.contract_status ?? "undetermined",
      reply: assessment?.proposed_reply ?? "",
      copied: [],
      dropped: 0,
      copiedFrom: undefined,
    });
    setCitationIndex(0);
  }, [assessment?.id]);
  const edited =
    !!assessment &&
    (draft.merit !== assessment.technical_merit ||
      draft.status !== assessment.contract_status ||
      draft.reply !== assessment.proposed_reply ||
      draft.copiedFrom !== undefined);

  const move = useCallback(
    (step: number) => {
      const next = visible[Math.min(Math.max(index + step, 0), visible.length - 1)];
      if (next) setSelectedId(next.id);
    },
    [visible, index],
  );

  const act = useCallback(
    async (action: "validate" | "reject") => {
      if (!current || !assessment || pending) return;
      // Right after a move the draft still belongs to the previous comment for one render: decide
      // on the displayed proposal as it stands, never on another comment's draft.
      const own = draft.assessmentId === assessment.id;
      const decision = own
        ? {
            merit: draft.merit,
            status: draft.status,
            reply: draft.reply,
            edited,
            copiedFrom: draft.copiedFrom,
          }
        : {
            merit: assessment.technical_merit,
            status: assessment.contract_status,
            reply: assessment.proposed_reply,
            edited: false,
            copiedFrom: undefined,
          };
      setPending(true);
      setError(null);
      setVerdictWords([]);
      try {
        const recorded = await record({
          data: {
            commentId: current.id,
            revisesId: assessment.id,
            action: action === "reject" ? "reject" : decision.edited ? "correct" : "validate",
            technicalMerit: decision.merit as (typeof TECHNICAL_MERIT)[number],
            contractStatus: decision.status as (typeof CONTRACT_STATUS)[number],
            proposedReply: decision.reply,
            copiedFrom: decision.copiedFrom,
          },
        });
        // Nothing was recorded: the person rewords the reply, which stays as typed.
        if (!recorded.ok) return setVerdictWords(recorded.words);
        await router.invalidate();
        move(1);
      } catch {
        setError("actionFailed");
      } finally {
        setPending(false);
      }
    },
    [current, assessment, pending, record, edited, draft, router, move],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A held key must not repeat a decision.
      if (event.repeat) return;
      const typing =
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement;
      if (typing) {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          void act("validate");
        } else if (event.key === "Escape") (event.target as HTMLElement).blur();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      let handled = true;
      switch (event.key) {
        case "j":
        case "ArrowDown":
          move(1);
          break;
        case "k":
        case "ArrowUp":
          move(-1);
          break;
        case "v":
          void act("validate");
          break;
        case "x":
          void act("reject");
          break;
        case "e":
          replyRef.current?.focus();
          break;
        default:
          handled = false;
      }
      if (handled) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move, act]);

  useEffect(() => {
    listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  });

  const citation = assessment?.citation[citationIndex];
  const fragment = review.fragments.find((f) => f.id === citation?.fragment_id);
  const documentOf = (id: string) => review.fragments.find((f) => f.id === id)?.document_id;
  const status = current ? reviewStatus(current) : "notAssessed";
  // Comments without assessment, and those whose last attempt failed on the model: a run takes both.
  const unassessed = review.comments.filter(
    (c) =>
      !c.assessment ||
      (c.assessment.origin === "llm" &&
        (c.assessment.undetermined_reason ?? "").split(",").includes("modelError")),
  ).length;

  async function assessAll() {
    setPending(true);
    setError(null);
    setProgress(null);
    setSearchFallback(0);
    try {
      let done = 0;
      let fallback = 0;
      let total = 0;
      let runs = 0;
      let maxRuns = 1;
      for (;;) {
        const result = await assess({ data: { projectId } });
        if (!result.ok) {
          setError(result.error);
          break;
        }
        done += result.assessed + result.undetermined + result.skippedHuman;
        fallback += result.searchFallback;
        setSearchFallback(fallback);
        if (runs === 0) {
          total = done + result.remaining;
          // A comment that fails again is retried by the next run: bound the number of runs.
          maxRuns = Math.ceil(total / Math.max(done, 1));
        }
        runs++;
        setProgress({ done, total });
        await router.invalidate();
        if (result.remaining === 0 || runs >= maxRuns) break;
      }
    } catch {
      setError("actionFailed");
    } finally {
      setPending(false);
      setProgress(null);
    }
  }

  return (
    <div className="review flex flex-col lg:h-[calc(100vh-6.75rem-var(--preview-h))]">
      <div className="flex flex-wrap items-center gap-4 border-b px-5 pb-3">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("review.title")}
        </h1>
        <label className="flex items-center gap-2 text-sm">
          <span>{t("review.filter")}</span>
          <select
            className="h-8 rounded-md border bg-background px-2"
            value={filter}
            onChange={(event) => setFilter(event.target.value as StatusFilter)}
          >
            {STATUS_FILTER_VALUES.map((value) => (
              <option key={value} value={value}>
                {t(`review.filters.${value}`)}
              </option>
            ))}
          </select>
        </label>
        {review.reviewers.length > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <span>{t("reviewers.filter")}</span>
            <select
              className="h-8 rounded-md border bg-background px-2"
              value={reviewer}
              onChange={(event) => setReviewer(event.target.value)}
            >
              <option value="">{t("reviewers.all")}</option>
              {review.reviewers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
              <option value={NOT_RECORDED}>{t("reviewers.notRecorded")}</option>
            </select>
          </label>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <ExportButton projectId={projectId} />
          {unassessed > 0 && (
            <Button variant="outline" disabled={pending} onClick={() => void assessAll()}>
              {t.plural("review.assess", unassessed)}
            </Button>
          )}
          {progress && (
            <p className="text-xs text-muted-foreground" role="status">
              {t("review.progress", progress)}
            </p>
          )}
          <Hint id="shortcuts" align="right">
            {t("review.shortcuts")}
          </Hint>
        </div>
      </div>

      {error && (
        <Alert variant="destructive" className="mx-5 my-2 w-auto">
          <AlertDescription>{t(`review.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
      {verdictWords.length > 0 && (
        <Alert variant="destructive" className="mx-5 my-2 w-auto" data-testid="verdict-words">
          <AlertDescription>
            {t("review.errors.verdictWord", { words: verdictWords.join(", ") })}
          </AlertDescription>
        </Alert>
      )}

      {searchFallback > 0 && (
        <Alert className="mx-5 my-2 w-auto" role="status">
          <AlertDescription>{t.plural("review.searchFallback", searchFallback)}</AlertDescription>
        </Alert>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(240px,300px)_1fr_minmax(320px,400px)]">
        <nav
          aria-label={t("review.listLabel")}
          className="max-h-72 min-h-0 overflow-y-auto border-b lg:max-h-none lg:border-r lg:border-b-0"
        >
          {visible.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t("review.empty")}</p>
          ) : (
            <ol ref={listRef}>
              {visible.map((comment, i) => (
                <li key={comment.id}>
                  <button
                    type="button"
                    aria-current={i === index}
                    onClick={() => setSelectedId(comment.id)}
                    className="flex w-full flex-col gap-1 border-b px-4 py-3 text-left text-sm hover:bg-muted aria-[current=true]:bg-[var(--selected)]"
                  >
                    <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <AnchorLabel anchor={comment.anchor} short />
                      <StatusMark status={reviewStatus(comment)} />
                    </span>
                    <span className="line-clamp-2">{comment.text}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </nav>

        <section
          aria-label={t("review.sourceLabel")}
          className="min-h-0 min-w-0 overflow-y-auto p-4 lg:p-6"
        >
          {current && (
            <div className="flex flex-col gap-6">
              <div>
                <p className="text-xs text-muted-foreground">
                  {current.source?.file_name} — <AnchorLabel anchor={current.anchor} />
                  {current.author ? ` — ${current.author}` : ""}
                </p>
                <blockquote className="mt-2 max-w-[70ch] whitespace-pre-line border-l-2 pl-4 leading-relaxed">
                  {current.text}
                </blockquote>
                {current.drawing?.url && current.anchor.kind === "pdf" && (
                  <figure className="mt-4 flex flex-col gap-2" data-testid="drawing-zone">
                    <figcaption className="text-sm text-muted-foreground">
                      {t("review.drawing.caption")}
                    </figcaption>
                    <PdfPage
                      url={current.drawing.url}
                      page={current.anchor.page}
                      rect={current.drawing.zone}
                      crop
                    />
                    <p className="text-sm">
                      <span className="text-muted-foreground">{t("review.drawing.words")} </span>
                      <span data-testid="drawing-words">
                        {current.drawing.words || t("review.drawing.none")}
                      </span>
                    </p>
                  </figure>
                )}
                {current.bcf && (
                  <div className="mt-4 flex gap-4">
                    {current.bcf.snapshotUrl && (
                      <img
                        src={current.bcf.snapshotUrl}
                        alt={t("review.snapshot")}
                        className="h-32 rounded border object-contain"
                      />
                    )}
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                      <dt className="text-muted-foreground">{t("review.bcfStatus")}</dt>
                      <dd data-testid="bcf-status">{current.bcf.status ?? "–"}</dd>
                      <dt className="text-muted-foreground">{t("review.bcfType")}</dt>
                      <dd>{current.bcf.type ?? "–"}</dd>
                      <dt className="text-muted-foreground">{t("review.bcfModel")}</dt>
                      <dd>{current.bcf.modelFile ?? "–"}</dd>
                    </dl>
                  </div>
                )}
              </div>
              {fragment && citation ? (
                <div>
                  <p className="text-xs text-muted-foreground" data-testid="cited-piece">
                    <PieceKind
                      kind={review.pieces[fragment.document_id]?.kind ?? null}
                      label={review.pieces[fragment.document_id]?.kindLabel}
                    />{" "}
                    · {review.pieces[fragment.document_id]?.fileName}
                  </p>
                  <p className="text-sm font-medium">
                    {fragment.sheet ? (
                      <FragmentLocation fragment={fragment} />
                    ) : (
                      <>
                        {fragment.section_path.join(" › ") || t("specification.noSection")}
                        {fragment.page ? ` — ${t("review.page", { page: fragment.page })}` : ""}
                      </>
                    )}
                  </p>
                  <div className="mt-3 flex h-[70vh] max-w-[860px] flex-col overflow-hidden rounded-md border">
                    <SourceViewer source={{ fragmentId: fragment.id, passage: citation.passage }} />
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{t("review.noCitation")}</p>
              )}
            </div>
          )}
        </section>

        <aside
          aria-label={t("review.proposalLabel")}
          className="min-h-0 overflow-y-auto border-t p-6 lg:border-t-0 lg:border-l"
          data-status={status}
        >
          {current && !assessment && (
            <p className="text-sm text-muted-foreground">{t("review.notAssessed")}</p>
          )}
          {current && assessment && (
            <form
              className={`flex flex-col gap-4 ${status === "undetermined" ? "undetermined" : ""}`}
              onSubmit={(event) => {
                event.preventDefault();
                void act("validate");
              }}
            >
              <div className="flex items-center justify-between">
                <StatusMark status={status} />
                <span className="text-xs text-muted-foreground">
                  {t(`review.origin.${assessment.origin}`, {
                    model: modelName(t, assessment.model),
                  })}
                </span>
              </div>
              {assessment.indicative && (
                <p className="text-xs text-muted-foreground" data-testid="assessment-indicative">
                  {t("validation.featureIndicative")}
                </p>
              )}
              {assessment.undetermined_reason && (
                <p className="text-sm" data-testid="undetermined-reason">
                  {assessment.undetermined_reason
                    .split(",")
                    .map((reason) => reasonLabel(t, reason))
                    .join(" ")}
                </p>
              )}
              <div className="flex flex-col gap-1 text-sm">
                <label htmlFor="review-merit" className="font-medium">
                  {t("review.technicalMerit")}
                </label>
                <select
                  id="review-merit"
                  aria-describedby="review-merit-help"
                  className={selectClass}
                  value={draft.merit}
                  onChange={(event) => setDraft({ ...draft, merit: event.target.value })}
                >
                  {TECHNICAL_MERIT.map((value) => (
                    <option key={value} value={value}>
                      {t(`assessment.technicalMerit.${value}`)}
                    </option>
                  ))}
                </select>
                <p id="review-merit-help" className="text-xs text-muted-foreground">
                  {t("review.technicalMeritHelp")}
                </p>
              </div>
              <div className="flex flex-col gap-1 text-sm">
                <label htmlFor="review-status" className="font-medium">
                  {t("review.contractStatus")}
                </label>
                <select
                  id="review-status"
                  aria-describedby="review-status-help"
                  className={selectClass}
                  value={draft.status}
                  onChange={(event) => setDraft({ ...draft, status: event.target.value })}
                >
                  {CONTRACT_STATUS.map((value) => (
                    <option key={value} value={value}>
                      {t(`assessment.contractStatus.${value}`)}
                    </option>
                  ))}
                </select>
                <p id="review-status-help" className="text-xs text-muted-foreground">
                  {t("review.contractStatusHelp")}
                </p>
              </div>
              <div className="flex flex-col gap-1 text-sm">
                <label htmlFor="review-reply" className="font-medium">
                  {t("review.reply")}
                </label>
                <Textarea
                  id="review-reply"
                  ref={replyRef}
                  rows={7}
                  value={draft.reply}
                  // Whether the draft was rebuilt for the assessment shown: it lags one render
                  // behind a change of selection, so a test types only once it holds.
                  data-draft-ready={draft.assessmentId === (assessment?.id ?? "")}
                  onChange={(event) => setDraft({ ...draft, reply: event.target.value })}
                />
              </div>
              {draft.copied.length + draft.dropped > 0 && (
                <div className="flex flex-col gap-1 text-sm" data-testid="library-copied">
                  {draft.copied.map((c) => (
                    <p
                      key={`${c.fragmentId}:${c.passage}`}
                      className="rounded border border-dashed px-3 py-2"
                    >
                      “{c.passage}”
                    </p>
                  ))}
                  {draft.dropped > 0 && (
                    <p className="text-muted-foreground" data-testid="library-dropped">
                      {t.plural("library.dropped", draft.dropped)}
                    </p>
                  )}
                </div>
              )}
              {assessment.citation.length > 0 && (
                <fieldset className="flex flex-col gap-2 text-sm">
                  <legend className="mb-1 font-medium">{t("review.citations")}</legend>
                  {assessment.citation.map((c, i) => (
                    <button
                      key={c.ordinal}
                      type="button"
                      aria-pressed={i === citationIndex}
                      onClick={() => setCitationIndex(i)}
                      className="rounded border px-3 py-2 text-left aria-[pressed=true]:border-ring"
                    >
                      “{c.passage}”
                    </button>
                  ))}
                  {citesSeveralPieces(assessment.citation, documentOf) && (
                    <p className="text-muted-foreground" data-testid="precedence">
                      {review.precedence
                        ? t("review.precedence", {
                            order: review.precedence.map((k) => t(`pieceKinds.${k}`)).join(" › "),
                          })
                        : t("review.precedenceNone")}
                    </p>
                  )}
                </fieldset>
              )}
              {/* R92: for a reader of the tender file only; nothing of it enters the reply. */}
              <OfferBeside projectId={projectId} target={{ assessmentId: assessment.id }} />
              {assessment.missing_information && (
                <p className="text-sm">
                  <span className="font-medium">{t("review.missing")} </span>
                  {assessment.missing_information}
                </p>
              )}
              <div className="flex flex-wrap gap-2 pt-2">
                <Button type="submit" disabled={pending} aria-keyshortcuts="v">
                  {edited ? t("review.correctAndValidate") : t("review.validate")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  aria-keyshortcuts="x"
                  onClick={() => void act("reject")}
                >
                  {t("review.reject")}
                </Button>
              </div>
            </form>
          )}
          {current && assessment && (
            <div className="mt-4">
              <FeedbackButton key={assessment.id} kind="assessment" subjectId={assessment.id} />
            </div>
          )}
          {current && assessment && (
            <Library
              key={current.id}
              commentId={current.id}
              projectId={projectId}
              onUse={(r) =>
                setDraft((d) => ({
                  ...d,
                  assessmentId: assessment.id,
                  reply: r.reply,
                  copied: r.citations,
                  dropped: r.otherProject,
                  copiedFrom: r.assessmentId,
                }))
              }
            />
          )}
        </aside>
      </div>
    </div>
  );
}

type Draft = {
  assessmentId: string;
  merit: string;
  status: string;
  reply: string;
  /** Citations of a reply copied from the library, of this project only (R47). */
  copied: { fragmentId: string; passage: string }[];
  /** Citations of the copied reply left out: of another project. */
  dropped: number;
  /** The validated reply copied; the server reads its citations again. */
  copiedFrom: string | undefined;
};

/**
 * R47: validated replies to similar remarks, from this project and the others the caller reads,
 * found without a model. A reply is copied as the starting point of this one, then edited and
 * validated as usual.
 */
function Library({
  commentId,
  projectId,
  onUse,
}: {
  commentId: string;
  projectId: string;
  onUse: (reply: LibraryReply) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));
  const load = useServerFn(getSimilarReplies);
  const [replies, setReplies] = useState<LibraryReply[] | null>(null);
  useEffect(() => {
    let live = true;
    load({ data: { commentId } })
      .then((r) => live && setReplies(r))
      .catch(() => live && setReplies([]));
    return () => {
      live = false;
    };
  }, [commentId, load]);
  if (!replies || replies.length === 0) return null;
  return (
    <section aria-labelledby="library-title" className="mt-6 flex flex-col gap-2 text-sm">
      <h3 id="library-title" className="font-medium">
        {t("library.title")}
      </h3>
      <p className="text-xs text-muted-foreground">{t("library.explain")}</p>
      <ul className="flex flex-col gap-2">
        {replies.map((r) => (
          <li
            key={r.commentId}
            className="flex flex-col gap-1 rounded border px-3 py-2"
            data-testid="library-reply"
          >
            <p className="text-xs text-muted-foreground">
              {r.projectId === projectId ? t("library.thisProject") : r.projectName} ·{" "}
              {date(r.decidedAt)}
              {r.theme && ` · ${t("library.theme", { name: r.theme })}`}
            </p>
            <p className="italic">{r.remark}</p>
            <p>{r.reply}</p>
            <div>
              <Button type="button" size="sm" variant="outline" onClick={() => onUse(r)}>
                {t("library.use")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
