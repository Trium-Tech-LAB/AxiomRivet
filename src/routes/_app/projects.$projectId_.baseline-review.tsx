import { createFileRoute, Link, useHydrated, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { SimpleFindings } from "@/components/simple/SimpleFindings";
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
  advanceBaselineReview,
  cancelBaselineReview,
  createCheckFromFinding,
  decisionCandidates,
  exportReviewQuestions,
  extendBaselineReview,
  type FindingCheckError,
  findingCheckDeliverables,
  getBaselineReview,
  getPieceListSources,
  quoteBaselineReview,
  recordPieceList,
  startBaselineReview,
  triageBaselineFinding,
} from "@/lib/baseline-review/baseline-review";
import {
  DISMISS_REASONS,
  type DismissReason,
  PHASE_A,
  PHASE_B,
  PHASE_C,
  type PieceKind,
  type ReviewPass,
  TRIAGE_STATUSES,
  type TriageStatus,
} from "@/lib/baseline-review/review";
import { findingSummary } from "@/lib/baseline-review/summary";
import type { FindingView, RunView } from "@/lib/baseline-review/view.server";
import { selectClass } from "@/lib/utils";
import { getMyRoles } from "@/lib/workflow/workflow";

// R79 to R85: the contract baseline review, on its own page, apart from the studies.

const search = z.object({
  review: z.uuid().optional(),
  doc: z.uuid().optional(),
  status: z.enum(TRIAGE_STATUSES).optional(),
  // The complete screen, from the simple interface (docs/UI-SIMPLE.md).
  full: z.boolean().optional(),
});

export const Route = createFileRoute("/_app/projects/$projectId_/baseline-review")({
  validateSearch: search,
  loaderDeps: ({ search }) => ({ review: search.review }),
  loader: async ({ params, deps }) => {
    const [review, roles] = await Promise.all([
      getBaselineReview({ data: { projectId: params.projectId, reviewId: deps.review } }),
      getMyRoles({ data: { projectId: params.projectId } }),
    ]);
    // R83: an administrator or a change manager sorts the findings.
    return {
      ...review,
      sorts: roles.includes("administrator") || roles.includes("change_manager"),
    };
  },
  component: BaselineReviewScreen,
});

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const today = () => new Date().toISOString().slice(0, 10);

type Loaded = Extract<Awaited<ReturnType<typeof getBaselineReview>>, { readable: true }>;

function BaselineReviewScreen() {
  const t = useT();
  const data = Route.useLoaderData();
  const { full, review } = Route.useSearch();
  const { projectId } = Route.useParams();
  const { uiMode } = Route.useRouteContext().preferences;
  // The simple interface sorts the findings one at a time; the review itself runs here.
  if (uiMode === "simple" && !full && !review && data.readable && data.sorts)
    return <SimpleFindings projectId={projectId} run={data.run} />;
  return (
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("baselineReview.title")}
        </h1>
        <p className="font-medium" data-testid="review-statement">
          {t("baselineReview.statement")}
        </p>
        <p className="text-sm text-muted-foreground">{t("baselineReview.intro")}</p>
      </header>
      {data.readable ? (
        <Review data={data} />
      ) : (
        <Alert>
          <AlertDescription>{t("baselineReview.notReadable")}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}

function Review({ data }: { data: Loaded }) {
  const t = useT();
  const id = useId();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short", timeStyle: "short" });
  const navigate = useNavigate({ from: Route.fullPath });
  const { run, runs } = data;
  const open = runs.find((r) => r.state === "open");
  return (
    <>
      {runs.length > 0 && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-run`}>{t("baselineReview.runs.label")}</Label>
          <select
            id={`${id}-run`}
            className={`${selectClass} max-w-xl`}
            value={run?.id ?? ""}
            onChange={(e) => navigate({ search: { review: e.target.value } })}
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {t("baselineReview.runs.item", {
                  startedAt: date.format(new Date(r.startedAt)),
                  effectiveOn: r.effectiveOn,
                  state: t(`baselineReview.runs.states.${r.state}`),
                })}
              </option>
            ))}
          </select>
        </div>
      )}
      {!open && <StartPanel data={data} />}
      <PieceListPanel data={data} />
      {run ? (
        <RunPanel run={run} />
      ) : (
        <p className="text-sm text-muted-foreground">{t("baselineReview.runs.none")}</p>
      )}
    </>
  );
}

function StartPanel({ data }: { data: Loaded }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const navigate = useNavigate({ from: Route.fullPath });
  const { projectId } = Route.useParams();
  const runQuote = useServerFn(quoteBaselineReview);
  const start = useServerFn(startBaselineReview);
  const [effectiveOn, setEffectiveOn] = useState(today());
  const [passes, setPasses] = useState<ReviewPass[]>([...PHASE_A]);
  const [packages, setPackages] = useState<string[]>([]);
  const [quote, setQuote] = useState<Awaited<ReturnType<typeof runQuote>> | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [callCap, setCallCap] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const usesModel = passes.includes("requirements") || passes.includes("interfaces");
  const toggle = (p: ReviewPass) => {
    setQuote(null);
    setPasses((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]));
  };
  const allowed = (p: ReviewPass) =>
    p === "requirements"
      ? data.access.proposesRequirements
      : p === "interfaces"
        ? data.access.proposesInterfaces
        : true;
  return (
    <details className="rounded-xl border p-4" open={data.runs.length === 0}>
      <summary className="cursor-pointer font-semibold">{t("baselineReview.start.title")}</summary>
      <form
        className="mt-4 flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          const outcome = await start({
            data: {
              projectId,
              effectiveOn,
              passes: ["reading", ...passes],
              workPackageIds: packages,
              callCap,
            },
          });
          if (!outcome.ok) {
            setError(
              t(
                `baselineReview.start.errors.${outcome.error === "open" || outcome.error === "forbidden" || outcome.error === "over_quote" ? outcome.error : "invalid"}`,
              ),
            );
            return;
          }
          await navigate({ search: { review: outcome.reviewId } });
          await router.invalidate();
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-date`}>{t("baselineReview.start.effectiveOn")}</Label>
          <Input
            id={`${id}-date`}
            type="date"
            className="w-44"
            value={effectiveOn}
            onChange={(e) => {
              setQuote(null);
              setEffectiveOn(e.target.value);
            }}
            required
          />
        </div>
        <fieldset className="flex flex-col gap-3">
          <legend className="font-medium">{t("baselineReview.start.passes")}</legend>
          {(
            [
              ["a", PHASE_A],
              ["b", PHASE_B],
              ["c", PHASE_C],
            ] as const
          ).map(([phase, list]) => (
            <div key={phase} className="flex flex-col gap-1">
              <span className="text-sm text-muted-foreground">
                {t(`baselineReview.phases.${phase}`)}
              </span>
              {list.map((p) => (
                <label key={p} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={passes.includes(p)}
                    disabled={!allowed(p)}
                    onChange={() => toggle(p)}
                    data-testid={`pass-${p}`}
                  />
                  {t(`baselineReview.passes.${p}`)}
                  {!allowed(p) && (
                    <span className="text-xs text-muted-foreground">
                      {t("baselineReview.start.notAllowed")}
                    </span>
                  )}
                </label>
              ))}
            </div>
          ))}
        </fieldset>
        {usesModel && (
          <fieldset className="flex flex-col gap-1">
            <legend className="font-medium">{t("baselineReview.start.workPackages")}</legend>
            <span className="text-xs text-muted-foreground">
              {t("baselineReview.start.workPackagesHint")}
            </span>
            <div className="flex flex-wrap gap-3">
              {data.workPackages.map((w) => (
                <label key={w.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={packages.includes(w.id)}
                    onChange={() => {
                      setQuote(null);
                      setPackages((list) =>
                        list.includes(w.id) ? list.filter((x) => x !== w.id) : [...list, w.id],
                      );
                    }}
                  />
                  {w.code} {w.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="flex flex-col gap-2">
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={quoting}
              onClick={async () => {
                setQuoting(true);
                try {
                  const q = await runQuote({
                    data: { projectId, effectiveOn, passes, workPackageIds: packages },
                  });
                  setQuote(q);
                  if (q.ok) setCallCap(q.lines.reduce((n, l) => n + (l.allowed ? l.calls : 0), 0));
                } finally {
                  setQuoting(false);
                }
              }}
            >
              {quoting ? t("baselineReview.start.quoting") : t("baselineReview.start.quote")}
            </Button>
          </div>
          {quote?.ok && <QuoteView quote={quote} />}
        </div>
        {usesModel && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-cap`}>{t("baselineReview.start.callCap")}</Label>
            <Input
              id={`${id}-cap`}
              type="number"
              min={0}
              max={100000}
              className="w-36"
              value={callCap}
              onChange={(e) => setCallCap(Math.max(0, Number(e.target.value) || 0))}
            />
            <span className="text-xs text-muted-foreground">
              {t("baselineReview.start.callCapHint")}
            </span>
          </div>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div>
          <Button type="submit" disabled={usesModel && packages.length === 0}>
            {t("baselineReview.start.submit")}
          </Button>
        </div>
      </form>
    </details>
  );
}

type QuoteOk = Extract<Awaited<ReturnType<typeof quoteBaselineReview>>, { ok: true }>;

function QuoteView({ quote }: { quote: QuoteOk }) {
  const t = useT();
  const money = (n: number) => n.toFixed(n < 1 ? 3 : 2);
  return (
    <div className="flex flex-col gap-1 rounded-md bg-muted p-3 text-sm" data-testid="review-quote">
      <span>
        {t.plural("baselineReview.start.inForce", quote.pieces)} ·{" "}
        {t.plural("baselineReview.start.fragments", quote.fragments)}
      </span>
      {quote.lines.map((l) => (
        <div key={l.pass} className="flex flex-col">
          <span className="font-medium">{t(`baselineReview.passes.${l.pass}`)}</span>
          {!l.allowed ? (
            <span>{t("baselineReview.start.notAllowed")}</span>
          ) : (
            <>
              <span data-testid={`quote-calls-${l.pass}`}>
                {t.plural("baselineReview.start.calls", l.calls)}
              </span>
              <span>
                {t("baselineReview.start.tokens", {
                  inLow: l.inputTokens.low,
                  inHigh: l.inputTokens.high,
                  outLow: l.outputTokens.low,
                  outHigh: l.outputTokens.high,
                })}
              </span>
              {!l.model ? (
                <span>{t("baselineReview.start.noProvider")}</span>
              ) : l.cost ? (
                <span>
                  {t("baselineReview.start.cost", {
                    low: money(l.cost.low),
                    high: money(l.cost.high),
                    currency: l.cost.currency,
                    model: l.model,
                  })}
                </span>
              ) : (
                <span>{t("baselineReview.start.noPrice", { model: l.model })}</span>
              )}
            </>
          )}
        </div>
      ))}
      <span className="text-xs text-muted-foreground">{t("baselineReview.start.estimate")}</span>
    </div>
  );
}

/**
 * Advances an open run one bounded unit at a time while the screen stays open. One advance at a
 * time from this screen: a loop started again (a refreshed function, a new render) first waits
 * for the advance still in flight, else the second claim would find the lease held.
 */
function useDriver(run: RunView) {
  const router = useRouter();
  const hydrated = useHydrated();
  const advanceFn = useServerFn(advanceBaselineReview);
  const advance = useRef(advanceFn);
  advance.current = advanceFn;
  const inFlight = useRef<Promise<unknown> | null>(null);
  const [running, setRunning] = useState(true);
  const [notice, setNotice] = useState<"busy" | "failed" | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!hydrated || !running || run.state !== "open") return;
    let stop = false;
    (async () => {
      while (!stop && alive.current) {
        if (inFlight.current) await inFlight.current.catch(() => {});
        if (stop || !alive.current) return;
        let outcome: Awaited<ReturnType<typeof advanceFn>>;
        const call = advance.current({ data: { reviewId: run.id } });
        inFlight.current = call;
        try {
          outcome = await call;
        } catch {
          setNotice("failed");
          setRunning(false);
          return;
        } finally {
          if (inFlight.current === call) inFlight.current = null;
        }
        if (!outcome.ok) {
          setNotice(outcome.error === "busy" ? "busy" : null);
          setRunning(false);
          await router.invalidate();
          return;
        }
        setNotice(null);
        await router.invalidate();
        if (outcome.finished) return;
        if (outcome.waiting) {
          setRunning(false);
          return;
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [hydrated, running, run.id, run.state, router]);
  return { running, setRunning, notice };
}

function RunPanel({ run }: { run: RunView }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const cancel = useServerFn(cancelBaselineReview);
  const extend = useServerFn(extendBaselineReview);
  const leave = useServerFn(advanceBaselineReview);
  const runExport = useServerFn(exportReviewQuestions);
  const { running, setRunning, notice } = useDriver(run);
  const [extra, setExtra] = useState(20);
  const passName = (p: ReviewPass | null) => (p ? t(`baselineReview.passes.${p}`) : "");
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 rounded-xl border p-4" data-testid="review-run">
        <div className="flex flex-wrap items-center gap-3">
          {run.state === "open" ? (
            <span data-testid="review-state">
              {running
                ? t("baselineReview.progress.at", { pass: passName(run.currentPass) })
                : t("baselineReview.progress.paused")}
            </span>
          ) : (
            <span data-testid="review-state">
              {t(
                run.state === "finished"
                  ? "baselineReview.progress.finished"
                  : "baselineReview.progress.cancelled",
              )}
            </span>
          )}
          {run.state === "open" && (
            <>
              <Button size="sm" variant="outline" onClick={() => setRunning(!running)}>
                {running ? t("baselineReview.progress.pause") : t("baselineReview.progress.resume")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  setRunning(false);
                  await cancel({ data: { reviewId: run.id } });
                  await router.invalidate();
                }}
              >
                {t("baselineReview.progress.cancel")}
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const file = await runExport({ data: { reviewId: run.id } });
              if (!file.ok) return;
              const url = URL.createObjectURL(
                new Blob([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], {
                  type: XLSX,
                }),
              );
              const link = document.createElement("a");
              link.href = url;
              link.download = file.fileName;
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            {t("baselineReview.export.button")}
          </Button>
        </div>
        {notice && (
          <p className="text-sm text-muted-foreground">
            {t(
              notice === "busy" ? "baselineReview.progress.busy" : "baselineReview.progress.failed",
            )}
          </p>
        )}
        {(run.passes.includes("requirements") || run.passes.includes("interfaces")) && (
          <div className="flex flex-wrap items-end gap-3 text-sm">
            <span>
              {t("baselineReview.progress.calls", { used: run.calls.used, cap: run.calls.cap })}
            </span>
            {run.state === "open" && (
              <form
                className="flex items-end gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  await extend({ data: { reviewId: run.id, calls: extra } });
                  await router.invalidate();
                  if (run.waiting) setRunning(true);
                }}
              >
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`${id}-extra`}>{t("baselineReview.progress.extendCalls")}</Label>
                  <Input
                    id={`${id}-extra`}
                    type="number"
                    min={1}
                    className="w-28"
                    value={extra}
                    onChange={(e) => setExtra(Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>
                <Button size="sm" variant="outline" type="submit">
                  {t("baselineReview.progress.extend")}
                </Button>
              </form>
            )}
          </div>
        )}
        {run.waiting && (
          <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="review-waiting">
            <span>{t("baselineReview.progress.waitingCap")}</span>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                await leave({ data: { reviewId: run.id, skip: true } });
                await router.invalidate();
                setRunning(true);
              }}
            >
              {t("baselineReview.progress.leave")}
            </Button>
          </div>
        )}
        {run.stops.map((s) => (
          <p key={`${s.at}-${s.pass}-${s.reason}`} className="text-sm" data-testid="review-stop">
            {t(`baselineReview.progress.stops.${s.reason ?? "model_error"}` as MessageKey, {
              pass: passName(s.pass),
            })}{" "}
            {typeof (s.counts as { remaining?: number }).remaining === "number" &&
              t.plural(
                "baselineReview.progress.remaining",
                (s.counts as { remaining: number }).remaining,
              )}
          </p>
        ))}
        <Counts run={run} />
      </div>
      <ReadingSheet run={run} />
      <Findings run={run} />
    </div>
  );
}

const COUNT_KEYS = [
  "lines",
  "ambiguousLines",
  "uncited",
  "leafArticles",
  "generalArticles",
  "articlesWithoutNumber",
  "rows",
  "rowsWithoutNumber",
  "listed",
  "onDrawings",
  "drawingsRead",
  "citations",
  "requirements",
  "pairs",
  "flags",
  "documents",
  "checks",
  "gaps",
  "noGap",
  "notVerifiable",
  "engineUnavailable",
  "unread",
  "roomRows",
] as const;

function Counts({ run }: { run: RunView }) {
  const t = useT();
  if (run.ended.length === 0) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">{t("baselineReview.counts.title")}</summary>
      <dl className="mt-2 flex flex-col gap-2">
        {run.ended.map((s) => {
          const counts = s.counts as Record<string, unknown>;
          return (
            <div key={s.pass} data-testid={`counts-${s.pass}`}>
              <dt className="font-medium">
                {s.pass && t(`baselineReview.passes.${s.pass}`)}
                {s.reason &&
                  ` · ${t(`baselineReview.progress.stops.${s.reason}` as MessageKey, { pass: "" })}`}
              </dt>
              {COUNT_KEYS.filter((k) => typeof counts[k] === "number").map((k) => (
                <dd key={k} className="text-muted-foreground" data-testid={`count-${s.pass}-${k}`}>
                  {t(`baselineReview.counts.${k}`, { count: counts[k] as number })}
                </dd>
              ))}
            </div>
          );
        })}
      </dl>
    </details>
  );
}

function ReadingSheet({ run }: { run: RunView }) {
  const t = useT();
  const navigate = useNavigate({ from: Route.fullPath });
  const names = (list: ReviewPass[]) => list.map((p) => t(`baselineReview.passes.${p}`)).join(", ");
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{t("baselineReview.sheet.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("baselineReview.sheet.hint")}</p>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm" aria-label={t("baselineReview.sheet.title")}>
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2.5">{t("baselineReview.sheet.document")}</th>
              <th className="px-3 py-2.5">{t("baselineReview.sheet.read")}</th>
              <th className="px-3 py-2.5">{t("baselineReview.sheet.checks")}</th>
              <th className="px-3 py-2.5">{t("baselineReview.sheet.findings")}</th>
            </tr>
          </thead>
          <tbody>
            {run.documents.map((d) => (
              <tr key={d.documentId} className="border-t align-top" data-testid="sheet-row">
                <td className="px-3 py-3">
                  <div className="font-semibold">{d.fileName}</div>
                  <div className="text-xs text-muted-foreground">
                    {t(`pieceKinds.${d.pieceKind}`)}
                    {d.indexLabel && ` · ${d.indexLabel}`}
                  </div>
                </td>
                <td className="px-3 py-3" data-testid="sheet-read">
                  {!d.read ? (
                    <span className="text-muted-foreground">
                      {t("baselineReview.sheet.notReadYet")}
                    </span>
                  ) : d.read.unreadable ? (
                    <span>
                      {t(`baselineReview.sheet.unreadable.${d.read.unreadable}` as MessageKey)}
                    </span>
                  ) : (
                    <div className="flex flex-col">
                      {d.read.pages !== null && (
                        <span>{t.plural("baselineReview.sheet.pages", d.read.pages)}</span>
                      )}
                      {d.read.pagesWithoutText.length > 0 && (
                        <details>
                          <summary className="cursor-pointer" data-testid="sheet-without-text">
                            {t.plural(
                              "baselineReview.sheet.withoutText",
                              d.read.pagesWithoutText.length,
                            )}
                          </summary>
                          <span className="text-xs">
                            {t("baselineReview.sheet.pagesList", {
                              pages: d.read.pagesWithoutText.join(", "),
                            })}
                          </span>
                        </details>
                      )}
                      <span>{t.plural("baselineReview.sheet.fragments", d.read.fragments)}</span>
                      {d.read.rowsRead !== null && (
                        <span>
                          {t("baselineReview.sheet.rows", {
                            read: d.read.rowsRead,
                            skipped: d.read.rowsSkipped ?? 0,
                          })}
                        </span>
                      )}
                    </div>
                  )}
                </td>
                <td className="px-3 py-3 text-xs" data-testid="sheet-checks">
                  {(
                    [
                      ["done", "baselineReview.sheet.checked", ""],
                      ["stopped", "baselineReview.sheet.stoppedAt", ""],
                      ["unread", "baselineReview.sheet.unreadChecks", ""],
                      ["out_of_scope", "baselineReview.sheet.outOfScope", ""],
                      ["waiting", "baselineReview.sheet.waiting", "text-muted-foreground"],
                    ] as const
                  ).map(([state, key, tone]) => {
                    const list = d.checks.filter(
                      (c) => c.state === state || (state === "done" && c.state === "partial"),
                    );
                    return list.length > 0 ? (
                      <div key={state} className={tone} data-testid={`sheet-checks-${state}`}>
                        {t(key, { passes: names(list.map((c) => c.pass)) })}
                      </div>
                    ) : null;
                  })}
                  {d.checks
                    .filter((c) => c.state === "partial")
                    .map((c) => (
                      <div key={`partial-${c.pass}`} data-testid="sheet-checks-partial">
                        {t("baselineReview.sheet.engineUnavailable", {
                          pass: t(`baselineReview.passes.${c.pass}`),
                          count: c.count ?? 0,
                        })}
                      </div>
                    ))}
                  {d.notChecked.length > 0 && (
                    <div className="text-muted-foreground">
                      {t("baselineReview.sheet.notChecked", { passes: names(d.notChecked) })}
                    </div>
                  )}
                </td>
                <td className="px-3 py-3">
                  {d.findings > 0 ? (
                    <button
                      type="button"
                      className="text-link hover:underline"
                      onClick={() => navigate({ search: (s) => ({ ...s, doc: d.documentId }) })}
                      data-testid="sheet-findings"
                    >
                      {t("baselineReview.sheet.triaged", { triaged: d.triaged, count: d.findings })}
                    </button>
                  ) : (
                    <span className="text-muted-foreground">0</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Findings({ run }: { run: RunView }) {
  const t = useT();
  const { doc, status } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const shown = run.findings.filter(
    (f) =>
      (!doc || f.sources.some((s) => s.documentId === doc)) &&
      (!status || (f.triage?.status ?? "to_triage") === status),
  );
  const docName = run.documents.find((d) => d.documentId === doc)?.fileName;
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("baselineReview.findings.title")}</h2>
      {run.findings.some((f) => f.fireSafety) && <FireSafetyStatement />}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {(["all", ...TRIAGE_STATUSES] as const).map((s) => (
          <Button
            key={s}
            size="sm"
            variant={(status ?? "all") === s ? "default" : "outline"}
            onClick={() =>
              navigate({ search: (x) => ({ ...x, status: s === "all" ? undefined : s }) })
            }
          >
            {t(`baselineReview.findings.filter.${s}`)}
          </Button>
        ))}
        {doc && (
          <Link
            to="."
            search={(x) => ({ ...x, doc: undefined })}
            className="text-link hover:underline"
          >
            {docName} ✕
          </Link>
        )}
        <span className="text-muted-foreground">
          {t.plural("baselineReview.findings.showing", shown.length)}
        </span>
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("baselineReview.findings.none")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {shown.map((f) => (
            <FindingCard key={f.id} finding={f} open={run.state !== "cancelled"} />
          ))}
        </ul>
      )}
      {run.lifted.length > 0 && (
        <details className="text-sm" data-testid="review-lifted">
          <summary className="cursor-pointer">
            {t("baselineReview.findings.lifted")} ({run.lifted.length})
          </summary>
          <ul className="mt-2 list-disc pl-6">
            {run.lifted.map((l) => (
              <li key={`${l.kind}|${l.objectKey}`}>
                {t(`baselineReview.findings.kinds.${l.kind}`)} · {l.objectKey}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function FindingCard({ finding: f, open }: { finding: FindingView; open: boolean }) {
  const { projectId } = Route.useParams();
  const t = useT();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short" });
  const status: TriageStatus = f.triage?.status ?? "to_triage";
  const table = f.pass === "tables";
  return (
    <li className="flex flex-col gap-2 rounded-xl border p-4" data-testid="finding">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold" data-testid="finding-kind">
          {t(`baselineReview.findings.kinds.${f.kind}`)}
        </span>
        <Badge variant="outline">{f.workPackage ?? t("baselineReview.findings.common")}</Badge>
        {f.change !== "new" && (
          <Badge variant="secondary">{t(`baselineReview.findings.change.${f.change}`)}</Badge>
        )}
        {f.fireSafety && (
          <Badge variant="destructive">{t("baselineReview.findings.fireSafety")}</Badge>
        )}
        <Badge
          variant={status === "to_triage" ? "secondary" : "default"}
          data-testid="finding-triage"
        >
          {t(`baselineReview.triage.statuses.${status}`)}
        </Badge>
      </div>
      <p data-testid="finding-summary">{findingSummary(f, (key, vars) => t(key, vars))}</p>
      {table && <p className="text-xs font-medium">{t("baselineReview.findings.possibleGap")}</p>}
      {f.indicative && (
        <p className="text-xs text-muted-foreground" data-testid="finding-indicative">
          {t("validation.featureIndicative")}
        </p>
      )}
      <div className="flex flex-col gap-1 text-sm">
        <span className="text-xs text-muted-foreground">
          {t("baselineReview.findings.sources")}
        </span>
        {f.sources.map((s) => (
          <div key={s.ordinal} className="flex items-start gap-2" data-testid="finding-source">
            <SourceButton
              source={
                s.fragmentId
                  ? { fragmentId: s.fragmentId, passage: s.passage ?? undefined }
                  : { documentId: s.documentId }
              }
            />
            <div>
              <div className="font-medium">{s.fileName}</div>
              <div className="text-muted-foreground">
                {s.passage ? `«${s.passage}»` : t("baselineReview.findings.wholePiece")}
              </div>
            </div>
          </div>
        ))}
      </div>
      {f.triage && f.triage.status !== "to_triage" && (
        <p className="text-xs text-muted-foreground">
          {t("baselineReview.triage.by", {
            status: t(`baselineReview.triage.statuses.${f.triage.status}`),
            date: date.format(new Date(f.triage.decidedAt)),
          })}
          {f.triage.reason && ` · ${t(`baselineReview.triage.reasons.${f.triage.reason}`)}`}
          {f.triage.comment && ` · ${f.triage.comment}`}
        </p>
      )}
      {!f.triage && f.earlier && (
        <p className="text-xs text-muted-foreground">
          {t("baselineReview.findings.earlier", {
            status: t(`baselineReview.triage.statuses.${f.earlier.status}`),
          })}
        </p>
      )}
      {table && <FindingChecks finding={f} open={open} />}
      <div className="flex flex-wrap items-start gap-2">
        {open && <TriageForm finding={f} />}
        <FeedbackButton kind="baseline_finding" subjectId={f.id} />
        {status === "question" && (
          <Link
            to="/projects/$projectId/pm-questions"
            params={{ projectId }}
            search={{ finding: f.id }}
            className="text-sm text-link hover:underline"
          >
            {t("pmQuestions.fromFinding")}
          </Link>
        )}
      </div>
    </li>
  );
}

/**
 * The last link of R82: a table finding a person decided through a requirement that person
 * validated offers to create the check, through the existing path. The values become proposed
 * inputs citing their passages; nothing here is a result.
 */
function FindingChecks({ finding, open }: { finding: FindingView; open: boolean }) {
  const t = useT();
  const id = useId();
  const { projectId } = Route.useParams();
  const deliverablesOf = useServerFn(findingCheckDeliverables);
  const create = useServerFn(createCheckFromFinding);
  const { run, busy, errorAlert } = useAction<FindingCheckError>(
    (error) => `baselineReview.findingCheck.errors.${error}`,
  );
  const [deliverables, setDeliverables] = useState<{ id: string; title: string }[] | null>(null);
  const [deliverable, setDeliverable] = useState("");
  const decided = finding.triage?.status === "decided" && finding.triage.requirementVersionId;
  const checksLink = (
    <Link
      to="/projects/$projectId/checks"
      params={{ projectId }}
      search={{ full: true }}
      className="text-link hover:underline"
    >
      {t("baselineReview.findingCheck.openChecks")}
    </Link>
  );
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="finding-checks">
      {finding.checks.length > 0 && (
        <p data-testid="finding-check-created">
          {t("baselineReview.findingCheck.created", { count: finding.checks.length })} {checksLink}
        </p>
      )}
      {open && !decided && finding.checks.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {t("baselineReview.findingCheck.needsDecision")}
        </p>
      )}
      {open && decided && (
        <details
          onToggle={(e) => {
            if (!e.currentTarget.open || deliverables) return;
            void deliverablesOf({ data: { projectId } }).then((list) => {
              setDeliverables(list);
              setDeliverable(list[0]?.id ?? "");
            });
          }}
        >
          <summary className="cursor-pointer">{t("baselineReview.findingCheck.title")}</summary>
          <form
            className="mt-2 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (deliverable)
                void run(() =>
                  create({ data: { findingId: finding.id, deliverableId: deliverable } }),
                );
            }}
          >
            <p className="text-muted-foreground">{t("baselineReview.findingCheck.hint")}</p>
            {errorAlert}
            {deliverables && deliverables.length === 0 ? (
              <p className="text-muted-foreground">
                {t("baselineReview.findingCheck.noDeliverable")} {checksLink}
              </p>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`${id}-deliverable`}>
                    {t("baselineReview.findingCheck.deliverable")}
                  </Label>
                  <select
                    id={`${id}-deliverable`}
                    className={selectClass}
                    value={deliverable}
                    onChange={(e) => setDeliverable(e.target.value)}
                  >
                    {(deliverables ?? []).map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))}
                  </select>
                </div>
                <Button size="sm" type="submit" disabled={busy || !deliverable}>
                  {t("baselineReview.findingCheck.submit")}
                </Button>
              </div>
            )}
          </form>
        </details>
      )}
    </div>
  );
}

function TriageForm({ finding }: { finding: FindingView }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const { projectId } = Route.useParams();
  const triage = useServerFn(triageBaselineFinding);
  const candidatesOf = useServerFn(decisionCandidates);
  const [status, setStatus] = useState<TriageStatus>(finding.triage?.status ?? "question");
  const [reason, setReason] = useState<DismissReason>("legitimate_difference");
  const [comment, setComment] = useState("");
  const [candidates, setCandidates] = useState<{ versionId: string; text: string }[] | null>(null);
  const [version, setVersion] = useState("");
  const [outcome, setOutcome] = useState<"saved" | "failed" | null>(null);
  useEffect(() => {
    if (status !== "decided" || candidates) return;
    candidatesOf({ data: { findingId: finding.id } }).then((r) => {
      setCandidates(r.candidates);
      setVersion(r.candidates[0]?.versionId ?? "");
    });
  }, [status, candidates, candidatesOf, finding.id]);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">{t("baselineReview.triage.title")}</summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await triage({
            data: {
              findingId: finding.id,
              status,
              reason: status === "dismissed" ? reason : null,
              comment: comment.trim() || null,
              requirementVersionId: status === "decided" && version ? version : null,
            },
          });
          setOutcome(r.ok ? "saved" : "failed");
          if (r.ok) await router.invalidate();
        }}
      >
        <select
          aria-label={t("baselineReview.triage.title")}
          className={selectClass}
          value={status}
          onChange={(e) => setStatus(e.target.value as TriageStatus)}
          data-testid="triage-status"
        >
          {TRIAGE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`baselineReview.triage.statuses.${s}`)}
            </option>
          ))}
        </select>
        {status === "dismissed" && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-reason`}>{t("baselineReview.triage.reason")}</Label>
            <select
              id={`${id}-reason`}
              className={selectClass}
              value={reason}
              onChange={(e) => setReason(e.target.value as DismissReason)}
            >
              {DISMISS_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`baselineReview.triage.reasons.${r}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        {status === "decided" &&
          (candidates && candidates.length === 0 ? (
            <p className="text-muted-foreground">
              {t("baselineReview.triage.noCandidate")}{" "}
              <Link
                to="/projects/$projectId/requirements"
                params={{ projectId }}
                className="text-link hover:underline"
              >
                {t("baselineReview.triage.requirementsLink")}
              </Link>
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-version`}>{t("baselineReview.triage.requirement")}</Label>
              <select
                id={`${id}-version`}
                className={selectClass}
                value={version}
                onChange={(e) => setVersion(e.target.value)}
              >
                {(candidates ?? []).map((c) => (
                  <option key={c.versionId} value={c.versionId}>
                    {c.text.slice(0, 120)}
                  </option>
                ))}
              </select>
            </div>
          ))}
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-comment`}>{t("baselineReview.triage.comment")}</Label>
          <Textarea
            id={`${id}-comment`}
            value={comment}
            maxLength={2000}
            onChange={(e) => setComment(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" type="submit" data-testid="triage-save">
            {t("baselineReview.triage.save")}
          </Button>
          {outcome && <span role="status">{t(`baselineReview.triage.${outcome}`)}</span>}
        </div>
      </form>
    </details>
  );
}

type LineKind = Exclude<PieceKind, "regulation" | "mandatory_standard" | "voluntary_standard">;

type DraftLine = {
  title: string;
  pieceKind: LineKind;
  indexLabel: string | null;
  datedOn: string | null;
  /** A document, null for "not received", undefined for "not matched". */
  match: string | null | undefined;
};

const LINE_KINDS: LineKind[] = [
  "cctp",
  "ccap",
  "dpgf",
  "drawing",
  "schedule",
  "equipment_schedule",
  "technical_note",
  "meeting_minutes",
  "document_list",
  "other",
];

function PieceListPanel({ data }: { data: Loaded }) {
  const t = useT();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short" });
  const list = data.pieceList;
  const [editing, setEditing] = useState(false);
  return (
    <details className="rounded-xl border p-4" data-testid="piece-list">
      <summary className="cursor-pointer font-semibold">
        {t("baselineReview.pieceList.title")}
      </summary>
      <div className="mt-3 flex flex-col gap-3 text-sm">
        <p className="text-muted-foreground">{t("baselineReview.pieceList.hint")}</p>
        {list ? (
          <div className="flex flex-col gap-1">
            <span>
              {t("baselineReview.pieceList.recorded", {
                date: date.format(new Date(list.recordedAt)),
              })}
            </span>
            <ol className="list-decimal pl-6">
              {list.lines.map((l) => (
                <li key={l.rank}>
                  {l.title} · {t(`pieceKinds.${l.pieceKind}`)}
                  {l.indexLabel && ` · ${l.indexLabel}`}
                  {" · "}
                  {l.match === undefined
                    ? t("baselineReview.pieceList.notMatched")
                    : l.match === null
                      ? t("baselineReview.pieceList.notReceived")
                      : t("baselineReview.pieceList.match")}
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p>{t("baselineReview.pieceList.none")}</p>
        )}
        {editing ? (
          <PieceListEditor onDone={() => setEditing(false)} />
        ) : (
          <div>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              {t("baselineReview.pieceList.edit")}
            </Button>
          </div>
        )}
      </div>
    </details>
  );
}

function PieceListEditor({ onDone }: { onDone: () => void }) {
  const t = useT();
  const router = useRouter();
  const { projectId } = Route.useParams();
  const sourcesOf = useServerFn(getPieceListSources);
  const record = useServerFn(recordPieceList);
  const [sources, setSources] = useState<Extract<
    Awaited<ReturnType<typeof sourcesOf>>,
    { readable: true }
  > | null>(null);
  const [citation, setCitation] = useState<{ fragmentId: string; passage: string } | null>(null);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    sourcesOf({ data: { projectId, effectiveOn: today() } }).then((r) => {
      if (r.readable) setSources(r);
    });
  }, [sourcesOf, projectId]);
  const pieces = sources?.pieces ?? [];
  const set = (i: number, patch: Partial<DraftLine>) =>
    setLines((all) => all.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="flex flex-col gap-3">
      {sources && sources.clauses.length === 0 && <p>{t("baselineReview.pieceList.noClause")}</p>}
      {sources?.clauses.map((c) => (
        <div key={c.fragmentId} className="flex flex-col gap-1 rounded-md bg-muted p-2">
          <span className="text-xs text-muted-foreground">
            {c.fileName}
            {c.article && ` · ${c.article}`}
          </span>
          <span className="line-clamp-3 whitespace-pre-line">{c.text}</span>
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCitation({ fragmentId: c.fragmentId, passage: c.text.slice(0, 4000) });
                setLines(
                  c.lines.map((l) => ({
                    ...l,
                    pieceKind: (LINE_KINDS as string[]).includes(l.pieceKind)
                      ? (l.pieceKind as LineKind)
                      : "other",
                    match: l.match ?? undefined,
                  })),
                );
              }}
            >
              {t("baselineReview.pieceList.pick")}
            </Button>
          </div>
        </div>
      ))}
      {citation && (
        <p className="text-xs text-muted-foreground">{t("baselineReview.pieceList.proposed")}</p>
      )}
      {lines.length > 0 && (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th>{t("baselineReview.pieceList.lineTitle")}</th>
              <th>{t("baselineReview.pieceList.kind")}</th>
              <th>{t("baselineReview.pieceList.index")}</th>
              <th>{t("baselineReview.pieceList.match")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines are edited in place, in order
              <tr key={i} data-testid="piece-list-line">
                <td>
                  <Input
                    aria-label={t("baselineReview.pieceList.lineTitle")}
                    value={l.title}
                    onChange={(e) => set(i, { title: e.target.value })}
                  />
                </td>
                <td>
                  <select
                    aria-label={t("baselineReview.pieceList.kind")}
                    className={selectClass}
                    value={l.pieceKind}
                    onChange={(e) => set(i, { pieceKind: e.target.value as LineKind })}
                  >
                    {LINE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {t(`pieceKinds.${k}`)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <Input
                    aria-label={t("baselineReview.pieceList.index")}
                    className="w-20"
                    value={l.indexLabel ?? ""}
                    onChange={(e) => set(i, { indexLabel: e.target.value || null })}
                  />
                </td>
                <td>
                  <select
                    aria-label={t("baselineReview.pieceList.match")}
                    className={`${selectClass} max-w-xs`}
                    value={l.match === undefined ? "" : l.match === null ? "none" : l.match}
                    onChange={(e) =>
                      set(i, {
                        match:
                          e.target.value === ""
                            ? undefined
                            : e.target.value === "none"
                              ? null
                              : e.target.value,
                      })
                    }
                  >
                    <option value="">{t("baselineReview.pieceList.notMatched")}</option>
                    <option value="none">{t("baselineReview.pieceList.notReceived")}</option>
                    {pieces.map((p) => (
                      <option key={p.documentId} value={p.documentId}>
                        {p.fileName}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setLines((all) => all.filter((_, j) => j !== i))}
                  >
                    {t("baselineReview.pieceList.remove")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            setLines((all) => [
              ...all,
              { title: "", pieceKind: "other", indexLabel: null, datedOn: null, match: undefined },
            ])
          }
        >
          {t("baselineReview.pieceList.add")}
        </Button>
        <Button
          size="sm"
          disabled={lines.length === 0 || lines.some((l) => l.title.trim() === "")}
          onClick={async () => {
            const r = await record({ data: { projectId, citation, lines } });
            if (!r.ok) {
              setError(true);
              return;
            }
            await router.invalidate();
            onDone();
          }}
          data-testid="piece-list-save"
        >
          {t("baselineReview.pieceList.save")}
        </Button>
      </div>
      {error && <p role="alert">{t("baselineReview.pieceList.failed")}</p>}
    </div>
  );
}
