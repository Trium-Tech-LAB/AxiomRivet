// The client's remarks sorted one at a time in the simple interface (docs/UI-SIMPLE.md): the cited
// passages and the remark on its own document on the left, the remark and the decision on the
// right. The two axes stay two answers (invariant 4), the reply is the person's to correct, and a
// decision is a new assessment row written by the review screen's own function (invariant 6).
// Nothing is decided in bulk. The response sheet is exported from here, and from the end of the
// list once every remark is sorted.
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { ExportButton } from "@/components/ExportButton";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { AnchorLabel } from "@/components/project/CommentsPanel";
import { Library } from "@/components/review/Library";
import {
  QueueDone,
  type QueueSource,
  Recorded,
  SimpleQueue,
  useQueue,
} from "@/components/simple/SimpleQueue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { modelName, useT } from "@/i18n";
import { runAssessment } from "@/lib/assessment/assess";
import { CONTRACT_STATUS, reasonLabel, TECHNICAL_MERIT } from "@/lib/assessment/values";
import { citesSeveralPieces } from "@/lib/contract/precedence";
import { decide, type getReview, type ReviewComment, reviewStatus } from "@/lib/review";

type Review = Awaited<ReturnType<typeof getReview>>;
type Assessment = NonNullable<ReviewComment["assessment"]>;
type Failure = "noProvider" | "callCap" | "actionFailed";

const card = "flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6";

/** The remarks no person decided yet, in the order of their files. */
export function remarksToSort(comments: readonly ReviewComment[]) {
  return comments.filter((c) => {
    const status = reviewStatus(c);
    return status !== "validated" && status !== "rejected";
  });
}

/** Remarks the model has not proposed anything for yet, or whose last try failed on the model. */
export function remarksToAssess(comments: readonly ReviewComment[]) {
  return comments.filter(
    (c) =>
      !c.assessment ||
      (c.assessment.origin === "llm" &&
        (c.assessment.undetermined_reason ?? "").split(",").includes("modelError")),
  ).length;
}

function FullLink({ projectId }: { projectId: string }) {
  const t = useT();
  return (
    <Link
      to="/projects/$projectId/review"
      params={{ projectId }}
      search={{ full: true }}
      className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
    >
      {t("simple.sort.full")}
    </Link>
  );
}

/** The response sheet: the replies validated so far, in the project manager's sheet. */
function Export({ projectId }: { projectId: string }) {
  const t = useT();
  return (
    <div
      className="flex flex-col items-start gap-2 [&>div]:items-start"
      data-tour="sortExport"
      data-testid="simple-sort-export"
    >
      <p className="text-[0.9375rem] text-muted-foreground">{t("simple.sort.export")}</p>
      <ExportButton projectId={projectId} />
    </div>
  );
}

/**
 * The model's proposals for the remarks that have none, in bounded runs as on the complete screen.
 * A proposal is never a decision: each one still waits for a person here.
 */
function Assess({ projectId, count }: { projectId: string; count: number }) {
  const t = useT();
  const router = useRouter();
  const assess = useServerFn(runAssessment);
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  async function run() {
    setPending(true);
    setError(null);
    setProgress(null);
    try {
      let done = 0;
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
        if (runs === 0) {
          total = done + result.remaining;
          // A remark that fails again is retried by the next run: bound the number of runs.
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
    <div className="flex flex-col items-start gap-2" data-tour="sortAssess">
      <p className="text-[0.9375rem]">{t.plural("simple.sort.toAssess", count)}</p>
      <Button
        className="min-h-11"
        variant="outline"
        disabled={pending}
        onClick={() => void run()}
        data-testid="simple-sort-assess"
      >
        {t("simple.sort.assess")}
      </Button>
      <p className="text-sm text-muted-foreground" role="status">
        {progress ? t("review.progress", progress) : ""}
      </p>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(`review.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

/** The remark as the client wrote it, where it points, and its BCF topic when it has one. */
function Remark({ comment }: { comment: ReviewComment }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-2" data-tour="sortRemark">
      <p className="text-sm text-muted-foreground">
        {comment.source?.file_name} · <AnchorLabel anchor={comment.anchor} />
        {comment.author ? ` · ${comment.author}` : ""}
      </p>
      <blockquote
        className="border-l-2 pl-3 text-[1.0625rem] whitespace-pre-line"
        data-testid="simple-sort-remark"
      >
        {comment.text}
      </blockquote>
      {comment.drawing && (
        <p className="text-sm">
          <span className="text-muted-foreground">{t("review.drawing.words")} </span>
          {comment.drawing.words || t("review.drawing.none")}
        </p>
      )}
      {comment.bcf && (
        <div className="flex flex-wrap gap-4">
          {comment.bcf.snapshotUrl && (
            <img
              src={comment.bcf.snapshotUrl}
              alt={t("review.snapshot")}
              className="h-32 rounded border object-contain"
            />
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("review.bcfStatus")}</dt>
            <dd>{comment.bcf.status ?? "–"}</dd>
            <dt className="text-muted-foreground">{t("review.bcfType")}</dt>
            <dd>{comment.bcf.type ?? "–"}</dd>
          </dl>
        </div>
      )}
    </div>
  );
}

/** One answer of the two axes, as a list of choices, each with its own name. */
function Axis<V extends string>({
  name,
  legend,
  help,
  values,
  label,
  value,
  onChange,
  tour,
}: {
  name: string;
  legend: string;
  help: string;
  values: readonly V[];
  label: (v: V) => string;
  value: string;
  onChange: (v: V) => void;
  tour: string;
}) {
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-help`} data-tour={tour}>
      <legend className="text-[0.9375rem] font-semibold">{legend}</legend>
      <p id={`${id}-help`} className="text-sm text-muted-foreground">
        {help}
      </p>
      <div className="flex flex-wrap gap-2">
        {values.map((v) => (
          <label
            key={v}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-[0.9375rem] has-[:checked]:border-ring has-[:checked]:bg-selected"
          >
            <input
              type="radio"
              name={name}
              value={v}
              checked={value === v}
              onChange={() => onChange(v)}
              className="size-4"
            />
            {label(v)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The decision on one proposal. Keyed by the assessment by its caller: a new proposal or the next
 * remark starts from its own values, never from the text typed for another one.
 */
function Decide({
  comment,
  assessment,
  projectId,
  review,
  onRecorded,
}: {
  comment: ReviewComment;
  assessment: Assessment;
  projectId: string;
  review: Review;
  onRecorded: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const record = useServerFn(decide);
  const [merit, setMerit] = useState<string>(assessment.technical_merit);
  const [status, setStatus] = useState<string>(assessment.contract_status);
  const [reply, setReply] = useState(assessment.proposed_reply ?? "");
  const [copied, setCopied] = useState<{
    from: string;
    citations: { fragmentId: string; passage: string }[];
    dropped: number;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const [verdictWords, setVerdictWords] = useState<string[]>([]);
  const replyId = useId();
  const edited =
    merit !== assessment.technical_merit ||
    status !== assessment.contract_status ||
    reply !== (assessment.proposed_reply ?? "") ||
    copied !== null;
  const documentOf = (id: string) => review.fragments.find((f) => f.id === id)?.document_id;

  async function act(action: "validate" | "reject") {
    if (pending) return;
    setPending(true);
    setError(null);
    setVerdictWords([]);
    try {
      const recorded = await record({
        data: {
          commentId: comment.id,
          revisesId: assessment.id,
          action: action === "reject" ? "reject" : edited ? "correct" : "validate",
          technicalMerit: merit as (typeof TECHNICAL_MERIT)[number],
          contractStatus: status as (typeof CONTRACT_STATUS)[number],
          proposedReply: reply,
          copiedFrom: copied?.from,
        },
      });
      // Nothing was recorded: the person rewords the reply, which stays as typed.
      if (!recorded.ok) return setVerdictWords(recorded.words);
      onRecorded();
      await router.invalidate();
    } catch {
      setError("actionFailed");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <form
        className={card}
        onSubmit={(event) => {
          event.preventDefault();
          void act("validate");
        }}
      >
        <p className="text-sm text-muted-foreground">
          {t(`review.origin.${assessment.origin}`, { model: modelName(t, assessment.model) })}
        </p>
        {assessment.indicative && (
          <p className="text-sm font-medium text-muted-foreground" data-testid="simple-indicative">
            {t("validation.featureIndicative")}
          </p>
        )}
        {assessment.undetermined_reason && (
          <p className="text-[0.9375rem]" data-testid="simple-sort-reason">
            {assessment.undetermined_reason
              .split(",")
              .map((reason) => reasonLabel(t, reason))
              .join(" ")}
          </p>
        )}
        <Axis
          name={`merit-${assessment.id}`}
          legend={t("review.technicalMerit")}
          help={t("review.technicalMeritHelp")}
          values={TECHNICAL_MERIT}
          label={(v) => t(`assessment.technicalMerit.${v}`)}
          value={merit}
          onChange={setMerit}
          tour="sortMerit"
        />
        <Axis
          name={`status-${assessment.id}`}
          legend={t("review.contractStatus")}
          help={t("review.contractStatusHelp")}
          values={CONTRACT_STATUS}
          label={(v) => t(`assessment.contractStatus.${v}`)}
          value={status}
          onChange={setStatus}
          tour="sortContract"
        />
        <div className="flex flex-col gap-2" data-tour="sortReply">
          <label htmlFor={replyId} className="text-[0.9375rem] font-semibold">
            {t("review.reply")}
          </label>
          <Textarea
            id={replyId}
            rows={6}
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            data-testid="simple-sort-reply"
          />
          {copied && (copied.citations.length > 0 || copied.dropped > 0) && (
            <div className="flex flex-col gap-1 text-sm">
              {copied.citations.map((c) => (
                <p
                  key={`${c.fragmentId}:${c.passage}`}
                  className="rounded border border-dashed px-3 py-2"
                >
                  “{c.passage}”
                </p>
              ))}
              {copied.dropped > 0 && (
                <p className="text-muted-foreground">
                  {t.plural("library.dropped", copied.dropped)}
                </p>
              )}
            </div>
          )}
        </div>
        {assessment.citation.length > 0 ? (
          <div className="flex flex-col gap-2" data-tour="sortCitations">
            <p className="text-[0.9375rem] font-semibold">{t("review.citations")}</p>
            {assessment.citation.map((c) => (
              <blockquote
                key={c.ordinal}
                className="border-l-2 pl-3 text-[0.9375rem] text-muted-foreground"
              >
                {c.passage}
              </blockquote>
            ))}
            {citesSeveralPieces(assessment.citation, documentOf) && (
              <p className="text-sm text-muted-foreground">
                {review.precedence
                  ? t("review.precedence", {
                      order: review.precedence.map((k) => t(`pieceKinds.${k}`)).join(" › "),
                    })
                  : t("review.precedenceNone")}
              </p>
            )}
          </div>
        ) : (
          <p className="text-[0.9375rem] text-muted-foreground">{t("review.noCitation")}</p>
        )}
        {assessment.missing_information && (
          <p className="text-[0.9375rem]">
            <span className="font-semibold">{t("review.missing")} </span>
            {assessment.missing_information}
          </p>
        )}
        <p className="text-sm text-muted-foreground">{t("simple.sort.hint")}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            className="min-h-11"
            size="lg"
            disabled={pending}
            data-tour="queueValidate"
            data-testid="simple-sort-validate"
          >
            {edited ? t("review.correctAndValidate") : t("review.validate")}
          </Button>
          <Button
            type="button"
            className="min-h-11"
            size="lg"
            variant="outline"
            disabled={pending}
            onClick={() => void act("reject")}
            data-tour="queueReject"
            data-testid="simple-sort-reject"
          >
            {t("review.reject")}
          </Button>
        </div>
        {verdictWords.length > 0 && (
          <Alert variant="destructive" data-testid="verdict-words">
            <AlertDescription>
              {t("review.errors.verdictWord", { words: verdictWords.join(", ") })}
            </AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{t(`review.errors.${error}`)}</AlertDescription>
          </Alert>
        )}
        <div data-tour="feedback">
          <FeedbackButton kind="assessment" subjectId={assessment.id} />
        </div>
      </form>
      <div data-tour="sortLibrary">
        <Library
          commentId={comment.id}
          projectId={projectId}
          onUse={(r) => {
            setReply(r.reply);
            setCopied({ from: r.assessmentId, citations: r.citations, dropped: r.otherProject });
          }}
        />
      </div>
    </>
  );
}

export function SimpleSort({ projectId, review }: { projectId: string; review: Review }) {
  const t = useT();
  const waiting = remarksToSort(review.comments);
  const toAssess = remarksToAssess(review.comments);
  const { index, item, move } = useQueue(waiting);
  const [recorded, setRecorded] = useState(false);
  if (!item)
    return (
      <QueueDone
        projectId={projectId}
        message={t("simple.sort.none")}
        full={
          <div className="flex flex-col gap-4">
            <Export projectId={projectId} />
            <FullLink projectId={projectId} />
          </div>
        }
      />
    );
  const assessment = item.assessment;
  const piece = (documentId: string) => review.pieces[documentId]?.fileName;
  const sources: QueueSource[] = [];
  for (const c of assessment?.citation ?? []) {
    const fragment = review.fragments.find((f) => f.id === c.fragment_id);
    sources.push({
      label: (fragment && piece(fragment.document_id)) || t("simple.queue.passage"),
      source: { fragmentId: c.fragment_id, passage: c.passage },
    });
  }
  // The remark on its own drawing, framed where it points.
  if (item.source && item.anchor.kind === "pdf")
    sources.push({
      label: t("simple.sort.onDocument"),
      source: {
        documentId: item.source.id,
        page: item.anchor.page,
        ...(item.drawing?.zone?.length === 4 ? { rect: item.drawing.zone } : {}),
      },
    });
  return (
    <SimpleQueue
      projectId={projectId}
      kind={t("simple.sort.kind")}
      title={item.text}
      index={index}
      total={waiting.length}
      onMove={(to) => {
        setRecorded(false);
        move(to);
      }}
      sources={sources}
      full={
        <div className="flex flex-col gap-4">
          <Export projectId={projectId} />
          <FullLink projectId={projectId} />
        </div>
      }
      testId="simple-sort"
    >
      <Recorded shown={recorded} />
      <div className={card}>
        <Remark comment={item} />
        {!assessment && <p className="text-[0.9375rem]">{t("simple.sort.noProposal")}</p>}
        {toAssess > 0 && <Assess projectId={projectId} count={toAssess} />}
      </div>
      {assessment && (
        <Decide
          key={assessment.id}
          comment={item}
          assessment={assessment}
          projectId={projectId}
          review={review}
          onRecorded={() => setRecorded(true)}
        />
      )}
    </SimpleQueue>
  );
}
