import { createFileRoute, Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Hint } from "@/components/Hint";
import { ReviewerFilter } from "@/components/reviewers/ReviewerFilter";
import { ItemLink } from "@/components/steering/ItemLink";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale, useT } from "@/i18n";
import { revalidationReason } from "@/lib/checks/revalidation";
import { QUESTION_FILTERS } from "@/lib/questions/state";
import type { RefusalFilter } from "@/lib/refusals/list";
import { reviewerFilterSchema } from "@/lib/reviewers/reviewers";
import {
  ALERTS,
  type AlertKind,
  COVERAGE,
  type Column,
  type CoverageFigure,
  type CoverageLine,
  coverageKey,
  FIGURE_GROUPS,
  FIGURES,
  type Figure,
  itemsIn,
  NO_PACKAGE,
  type ReviewLine,
} from "@/lib/steering/build";
import { getSteering, setSteeringSettingFn } from "@/lib/steering/steering";
import { cn } from "@/lib/utils";

type Search = {
  figure?: Figure;
  wp?: string;
  coverage?: CoverageFigure;
  row?: string;
  alert?: AlertKind;
  awp?: string;
  reviewer?: string;
};
const TOTAL = "all";

export const Route = createFileRoute("/_app/projects/$projectId_/steering")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    ...(FIGURES.includes(search.figure as Figure) && typeof search.wp === "string"
      ? { figure: search.figure as Figure, wp: search.wp }
      : {}),
    ...(COVERAGE.includes(search.coverage as CoverageFigure) && typeof search.row === "string"
      ? { coverage: search.coverage as CoverageFigure, row: search.row }
      : {}),
    ...(ALERTS.includes(search.alert as AlertKind) && typeof search.awp === "string"
      ? { alert: search.alert as AlertKind, awp: search.awp }
      : {}),
    ...(reviewerFilterSchema.safeParse(search.reviewer).success
      ? { reviewer: search.reviewer as string }
      : {}),
  }),
  loaderDeps: ({ search }) => ({ reviewer: search.reviewer }),
  loader: ({ params, deps }) =>
    getSteering({ data: { projectId: params.projectId, reviewer: deps.reviewer } }),
  component: SteeringPage,
});

type Data = Extract<Awaited<ReturnType<typeof getSteering>>, { allowed: true }>;

/** The label of a figure; the due-soon window reads in days, singular or plural. */
function useFigureLabel() {
  const t = useT();
  return (f: Figure, days: number) =>
    f === "remarks_due_soon"
      ? t.plural("steering.dueSoon", days)
      : f === "supplies_to_order_soon"
        ? t.plural("supplies.lists.to_order_soon_days", days)
        : t(`steering.figures.${f}` as `steering.figures.${Exclude<Figure, "remarks_due_soon">}`);
}

function SteeringPage() {
  const t = useT();
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  return (
    <section className="flex max-w-6xl flex-col gap-8 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
            {t("steering.title")}
          </h1>
          {data.allowed && <Hint>{t("steering.intro")}</Hint>}
        </div>
        {data.allowed && data.reviewers.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <ReviewerFilter reviewers={data.reviewers} value={search.reviewer} />
            {search.reviewer && (
              <span className="text-xs text-muted-foreground">{t("reviewers.steeringScope")}</span>
            )}
          </div>
        )}
      </div>
      {!data.allowed ? (
        <p className="text-sm">{t("steering.forbidden")}</p>
      ) : (
        <>
          <Alerts data={data} />
          <Figures data={data} />
          {data.canSet && <Settings data={data} />}
          <Questions data={data} />
          <Coverage data={data} />
          <Refusals data={data} />
          <Hours data={data} />
        </>
      )}
    </section>
  );
}

/** The columns of a table per work package: each package, the lines of none, the total. */
function useColumns(data: Data) {
  const t = useT();
  return [
    ...data.packages.map((p) => ({
      key: p.id,
      column: p.id as Column | typeof TOTAL,
      label: p.code,
    })),
    { key: NO_PACKAGE, column: null as Column | typeof TOTAL, label: t("steering.noPackage") },
    { key: TOTAL, column: TOTAL as Column | typeof TOTAL, label: t("steering.total") },
  ];
}

/**
 * R44 (step 56): the alerts of every work package side by side, each count the length of the
 * list it opens; below, that list, or every alert when no cell is open.
 */
function Alerts({ data }: { data: Data }) {
  const t = useT();
  const { projectId } = Route.useParams();
  const { alert, awp } = Route.useSearch();
  const columns = useColumns(data);
  const codeOf = (ids: string[]) =>
    ids.map((id) => data.packages.find((p) => p.id === id)?.code ?? "").filter(Boolean);
  const listOf = (kind: AlertKind, column: Column | typeof TOTAL) => {
    const ofKind = data.alerts.filter((a) => a.alert === kind);
    return column === TOTAL ? ofKind : itemsIn(ofKind, column);
  };
  const open = columns.find((c) => c.key === awp);
  const shown = alert && open ? listOf(alert, open.column) : data.alerts;
  return (
    <section aria-labelledby="steering-alerts" className="flex flex-col gap-2">
      <h2 id="steering-alerts" className="text-lg font-semibold">
        {t("steering.alerts.title")}
      </h2>
      {data.alerts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("steering.alerts.none")}</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm" aria-label={t("steering.alerts.perPackage")}>
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">{t("steering.alerts.kind")}</th>
                  {columns.map((c) => (
                    <th key={c.key} className="px-3 py-2.5 text-right font-semibold">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ALERTS.filter((kind) => data.alerts.some((a) => a.alert === kind)).map((kind) => (
                  <tr key={kind} className="border-t">
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      {t(`steering.alerts.kinds.${kind}`)}
                    </th>
                    {columns.map((c) => (
                      <td key={c.key} className="px-3 py-2 text-right tabular-nums">
                        <Link
                          to="/projects/$projectId/steering"
                          params={{ projectId }}
                          search={{ alert: kind, awp: c.key }}
                          className={cn(
                            "hover:underline",
                            alert === kind && awp === c.key && "font-semibold",
                          )}
                          data-testid={`alert-count-${kind}-${c.key}`}
                        >
                          {listOf(kind, c.column).length}
                        </Link>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {alert && open && (
            <h3 className="font-semibold">
              {t(`steering.alerts.kinds.${alert}`)} · {open.label}
            </h3>
          )}
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("steering.empty")}</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-xl border text-sm">
              {ALERTS.flatMap((kind) =>
                shown
                  .filter((a) => a.alert === kind)
                  .map((a) => (
                    <li
                      key={`${kind}-${a.id}`}
                      className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2"
                      data-testid="alert"
                      data-alert={kind}
                    >
                      <span className="font-semibold">{t(`steering.alerts.kinds.${kind}`)}</span>
                      <ItemLink item={a} projectId={projectId}>
                        {a.label}
                      </ItemLink>
                      {a.on && <span className="text-muted-foreground tabular-nums">{a.on}</span>}
                      {codeOf(a.workPackageIds).map((c) => (
                        <Badge key={c} variant="outline">
                          {c}
                        </Badge>
                      ))}
                      {a.detail && (
                        <span className="text-muted-foreground">
                          {revalidationReason(t, a.detail)}
                        </span>
                      )}
                      {a.review && <ReviewDetail review={a.review} />}
                    </li>
                  )),
              )}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function Figures({ data }: { data: Data }) {
  const t = useT();
  const figureLabel = useFigureLabel();
  const { projectId } = Route.useParams();
  const { figure, wp } = Route.useSearch();
  const columns = useColumns(data);
  const listOf = (f: Figure, column: Column | typeof TOTAL) =>
    column === TOTAL ? data.lists[f] : itemsIn(data.lists[f], column);
  const open = columns.find((c) => c.key === wp);
  const opened = figure && open ? listOf(figure, open.column) : null;
  // A line that counts nothing anywhere is left out: the table shows what needs looking at.
  const shownGroups = FIGURE_GROUPS.map(({ group, figures }) => ({
    group,
    figures: figures.filter((f) => data.lists[f].length > 0),
  })).filter((g) => g.figures.length > 0);
  return (
    <section aria-labelledby="steering-figures" className="flex flex-col gap-3">
      <h2 id="steering-figures" className="text-lg font-semibold">
        {t("steering.figures.title")}
      </h2>
      {shownGroups.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="figures-none">
          {t("steering.figures.none")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm" aria-label={t("steering.figures.title")}>
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 font-semibold">{t("steering.figures.figure")}</th>
                {columns.map((c) => (
                  <th key={c.key} className="px-3 py-2.5 text-right font-semibold">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            {shownGroups.map(({ group, figures }) => (
              <tbody key={group} className="border-t">
                <tr>
                  <th
                    colSpan={columns.length + 1}
                    scope="colgroup"
                    className="bg-muted/40 px-3 py-1.5 text-left text-xs font-semibold"
                  >
                    {t(`steering.groups.${group as "documents"}`)}
                  </th>
                </tr>
                {figures.map((f) => (
                  <tr key={f} className="border-t">
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      {figureLabel(f, data.dueSoonDays)}
                    </th>
                    {columns.map((c) => (
                      <td key={c.key} className="px-3 py-2 text-right tabular-nums">
                        <Link
                          to="/projects/$projectId/steering"
                          params={{ projectId }}
                          search={{ figure: f, wp: c.key }}
                          className={cn(
                            "hover:underline",
                            figure === f && wp === c.key && "font-semibold",
                          )}
                          data-testid={`figure-${f}-${c.key}`}
                        >
                          {listOf(f, c.column).length}
                        </Link>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t("steering.figures.shared")}</p>
      {figure && open && opened && (
        <section aria-label={t("steering.list")} className="rounded-xl border p-4 text-sm">
          <h3 className="mb-2 font-semibold">
            {figureLabel(figure, data.dueSoonDays)} · {open.label}
          </h3>
          {opened.length === 0 ? (
            <p className="text-muted-foreground">{t("steering.empty")}</p>
          ) : (
            <ul data-testid="steering-list" className="flex flex-col gap-1">
              {opened.map((i) => (
                <li key={`${i.kind}-${i.id}`} className="flex flex-wrap gap-x-3">
                  <ItemLink item={i} projectId={projectId}>
                    {i.label}
                  </ItemLink>
                  {i.on && <span className="text-muted-foreground tabular-nums">{i.on}</span>}
                  {i.detail && (
                    <span className="text-muted-foreground">{revalidationReason(t, i.detail)}</span>
                  )}
                  {i.review && <ReviewDetail review={i.review} />}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}

/** R95: the days of a late review return, and where its review duration comes from. */
function ReviewDetail({ review: r }: { review: ReviewLine }) {
  const t = useT();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short", timeZone: "UTC" });
  return (
    <span className="text-muted-foreground" data-testid="review-detail">
      {[
        t("lateReturns.short", {
          index: r.index ?? t("lateReturns.noIndex"),
          deposited: r.depositedOn ? date.format(new Date(`${r.depositedOn}T00:00:00Z`)) : "",
          duration: t.plural("lateReturns.duration", r.reviewDays),
          source: t(`lateReturns.sources.${r.source}`),
        }),
        t.plural("lateReturns.daysOver", r.daysOver),
        r.indicative ? t("lateReturns.indicative") : null,
      ]
        .filter(Boolean)
        .join(" · ")}
    </span>
  );
}

function Settings({ data }: { data: Data }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const { projectId } = Route.useParams();
  const save = useServerFn(setSteeringSettingFn);
  const [dueSoon, setDueSoon] = useState(String(data.dueSoonDays));
  const [outOfScope, setOutOfScope] = useState(String(data.outOfScopeDays));
  const [error, setError] = useState<"forbidden" | "invalid" | null>(null);
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-xl border p-4"
      aria-label={t("steering.settings.title")}
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        try {
          const outcome = await save({
            data: {
              projectId,
              dueSoonDays: Number(dueSoon),
              outOfScopeDays: Number(outOfScope),
            },
          });
          if (outcome.ok) await router.invalidate();
          else setError(outcome.error);
        } catch {
          // The validator refused a value outside its range.
          setError("invalid");
        }
      }}
    >
      <h2 className="w-full font-semibold">{t("steering.settings.title")}</h2>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-soon`}>{t("steering.settings.dueSoonDays")}</Label>
        <Input
          id={`${id}-soon`}
          type="number"
          min={1}
          max={90}
          required
          className="w-28"
          value={dueSoon}
          onChange={(e) => setDueSoon(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-scope`}>{t("steering.settings.outOfScopeDays")}</Label>
        <Input
          id={`${id}-scope`}
          type="number"
          min={1}
          max={365}
          required
          className="w-28"
          value={outOfScope}
          onChange={(e) => setOutOfScope(e.target.value)}
        />
      </div>
      <Button type="submit" variant="outline" disabled={!hydrated}>
        {t("steering.settings.save")}
      </Button>
      {error && (
        <Alert variant="destructive" className="w-full">
          <AlertDescription>{t(`steering.settings.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}

function Questions({ data }: { data: Data }) {
  const t = useT();
  const { projectId } = Route.useParams();
  if (!data.questions) return null;
  const offices = data.parties.filter((p) => p.name !== null);
  return (
    <section aria-labelledby="steering-questions" className="flex flex-col gap-3">
      <h2 id="steering-questions" className="text-lg font-semibold">
        {t("steering.questions.title")}
      </h2>
      {offices.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("steering.questions.none")}</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border text-sm">
          {offices.map((office) => (
            <li key={office.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-3 py-2">
              <span className="font-semibold">{office.name}</span>
              {QUESTION_FILTERS.map((state) => (
                <Link
                  key={state}
                  to="/projects/$projectId/questions"
                  params={{ projectId }}
                  search={{ party: office.id, state }}
                  className="hover:underline"
                  data-testid={`questions-${state}-${office.id}`}
                >
                  {t(`steering.questions.${state}`)}{" "}
                  <span className="tabular-nums">{data.questions?.[office.id]?.[state] ?? 0}</span>
                </Link>
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Coverage({ data }: { data: Data }) {
  const t = useT();
  const { projectId } = Route.useParams();
  const { coverage, row } = Route.useSearch();
  const keyOf = coverageKey;
  const codeOf = (wp: string | null) =>
    wp === null
      ? t("steering.noPackage")
      : (data.packages.find((p) => p.id === wp)?.code ?? t("steering.otherPackage"));
  const openRow = data.coverage.find((r) => keyOf(r) === row);
  const opened: CoverageLine[] | null = coverage && openRow ? openRow.lists[coverage] : null;
  return (
    <section aria-labelledby="steering-coverage" className="flex flex-col gap-3">
      <h2 id="steering-coverage" className="text-lg font-semibold">
        {t("steering.coverage.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("steering.coverage.intro")}</p>
      {data.coverage.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("steering.coverage.none")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm" aria-label={t("steering.coverage.title")}>
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 font-semibold">{t("steering.coverage.party")}</th>
                <th className="px-3 py-2.5 font-semibold">{t("steering.coverage.workPackage")}</th>
                {COVERAGE.map((f) => (
                  <th key={f} className="px-3 py-2.5 text-right font-semibold">
                    {t(`steering.coverage.figures.${f}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.coverage.map((r) => (
                <tr key={keyOf(r)} className="border-t">
                  <td className="px-3 py-2">{r.party ?? t("steering.coverage.ours")}</td>
                  <td className="px-3 py-2">{codeOf(r.workPackageId)}</td>
                  {COVERAGE.map((f) => (
                    <td key={f} className="px-3 py-2 text-right tabular-nums">
                      <Link
                        to="/projects/$projectId/steering"
                        params={{ projectId }}
                        search={(s) => ({ ...s, coverage: f, row: keyOf(r) })}
                        className={cn(
                          "hover:underline",
                          coverage === f && row === keyOf(r) && "font-semibold",
                        )}
                        data-testid={`coverage-${f}-${r.party ?? "ours"}-${codeOf(r.workPackageId)}`}
                      >
                        {r.lists[f].length}
                      </Link>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {coverage && openRow && opened && (
        <section aria-label={t("steering.list")} className="rounded-xl border p-4 text-sm">
          <h3 className="mb-2 font-semibold">
            {t(`steering.coverage.figures.${coverage}`)} ·{" "}
            {openRow.party ?? t("steering.coverage.ours")} · {codeOf(openRow.workPackageId)}
          </h3>
          {opened.length === 0 ? (
            <p className="text-muted-foreground">{t("steering.empty")}</p>
          ) : (
            <ul data-testid="coverage-list" className="flex flex-col gap-1">
              {opened.map((l) => (
                <li key={`${l.kind}-${l.id}`}>
                  <Link
                    to="/projects/$projectId/notes"
                    params={{ projectId }}
                    hash={`item-${l.documentId}`}
                    className="text-link hover:underline"
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}

function Refusals({ data }: { data: Data }) {
  const t = useT();
  const locale = useLocale();
  const { projectId } = Route.useParams();
  const month = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const partyName = (id: string | undefined) => {
    const party = data.parties.find((p) => p.id === id);
    return party ? (party.name ?? t("parties.kinds.internal")) : "";
  };
  const label = (dimension: "cause" | "party" | "type" | "month", f: RefusalFilter) => {
    if (dimension === "cause" && f.cause) return t(`refusals.causes.${f.cause}`);
    if (dimension === "party") return partyName(f.party);
    if (dimension === "type" && f.type) return t(`register.kinds.${f.type}`);
    return f.from ? month.format(new Date(`${f.from}T00:00:00Z`)) : "";
  };
  return (
    <section aria-labelledby="steering-refusals" className="flex flex-col gap-3">
      <h2 id="steering-refusals" className="text-lg font-semibold">
        {t("steering.refusals.title")}
      </h2>
      <div className="grid gap-4 md:grid-cols-2">
        {(["index_returned", "remark_not_accepted"] as const).map((kind) => (
          <section
            key={kind}
            className="rounded-xl border p-4 text-sm"
            data-testid={`refusals-${kind}`}
          >
            <h3 className="mb-2 font-semibold">{t(`refusals.kinds.${kind}`)}</h3>
            {(["cause", "party", "type", "month"] as const).map((dimension) =>
              data.refusals[kind][dimension].length === 0 ? null : (
                <div key={dimension} className="mb-2">
                  <h4 className="text-xs font-semibold text-muted-foreground">
                    {t(`steering.refusals.per.${dimension}`)}
                  </h4>
                  <ul className="flex flex-col">
                    {data.refusals[kind][dimension].map((c) => (
                      <li key={JSON.stringify(c.filter)}>
                        <Link
                          to="/projects/$projectId/refusals"
                          params={{ projectId }}
                          search={c.filter}
                          className="flex justify-between gap-4 hover:underline"
                          data-testid={`refusal-count-${dimension}`}
                        >
                          <span>{label(dimension, c.filter)}</span>
                          <span className="tabular-nums">{c.count}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ),
            )}
            {data.refusals[kind].cause.length === 0 && (
              <p className="text-muted-foreground">{t("steering.empty")}</p>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}

function Hours({ data }: { data: Data }) {
  const t = useT();
  const hours = (h: number | null) => (h === null ? "–" : t("steering.hours.value", { hours: h }));
  return (
    <section aria-labelledby="steering-hours" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="steering-hours" className="text-lg font-semibold">
          {t("steering.hours.title")}
        </h2>
        <Badge variant="outline">{t("steering.hours.declared")}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">{t("steering.hours.intro")}</p>
      {data.hours.entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("steering.hours.none")}</p>
      ) : (
        <>
          {data.hours.kinds.map(({ kind, ranks }) => (
            <div key={kind} className="overflow-x-auto rounded-xl border">
              <table className="w-full text-sm" data-testid={`hours-${kind}`}>
                <caption className="px-3 py-2 text-left font-semibold">
                  {t(`register.kinds.${kind as "drawing"}`)}
                </caption>
                <thead className="bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">{t("steering.hours.rank")}</th>
                    <th className="px-3 py-2 text-right">{t("steering.hours.indices")}</th>
                    <th className="px-3 py-2 text-right">{t("steering.hours.remarks")}</th>
                    <th className="px-3 py-2 text-right">{t("steering.hours.declaredHours")}</th>
                  </tr>
                </thead>
                <tbody>
                  {ranks.map((r) => (
                    <tr key={r.rank} className="border-t">
                      <td className="px-3 py-2">{t("steering.hours.nth", { rank: r.rank })}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.indices}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.remarks}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {hours(r.hours)}{" "}
                        <span className="text-muted-foreground">
                          {t.plural("steering.hours.declaring", r.declaring)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm" data-testid="hours-entries">
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">{t("steering.hours.entry")}</th>
                  <th className="px-3 py-2 text-right">{t("steering.hours.indices")}</th>
                  <th className="px-3 py-2 text-right">{t("steering.hours.remarks")}</th>
                  <th className="px-3 py-2 text-right">{t("steering.hours.declaredHours")}</th>
                </tr>
              </thead>
              <tbody>
                {data.hours.entries.map((e) => (
                  <tr key={e.entryId} className="border-t">
                    <td className="px-3 py-2">
                      <div className="font-semibold">{e.title}</div>
                      <div className="font-mono text-xs text-muted-foreground">{e.code}</div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{e.indices.length}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {e.indices.reduce((n, i) => n + i.remarks, 0)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {e.indices.map((i) => `${i.index}: ${hours(i.hours)}`).join(" · ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
