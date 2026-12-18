import { Link } from "@tanstack/react-router";
import { ArrowRight, MessageSquareQuote, MessagesSquare, Plus, Send, Users } from "lucide-react";
import { useState } from "react";
import { PARTY_ICON, partyColor } from "@/components/Party";
import { Button, buttonVariants } from "@/components/ui/button";
import { useLocale, useT } from "@/i18n";
import type { PmFilter } from "@/lib/pm-questions/state";
import { HOLDERS, isLate, type RegisterRow } from "@/lib/register/rank";
import type { QueueCount, QueueKind } from "@/lib/simple/queues";
import { SIMPLE_DECISION_STEPS, type TodayCard, todayCards, todayCount } from "@/lib/simple/today";
import { cn } from "@/lib/utils";
import type { ProjectRole } from "@/lib/workflow/workflow";

// The simple interface's home (docs/UI-SIMPLE.md): one card per kind of action this person can
// take now, the most urgent first, then what waits on the others. The complete interface's
// "Today" reads the same lists.

/** A short list is read; a long one is skimmed: the rest of the cards wait behind a link. */
const SHOWN = 5;

const card =
  "flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl border bg-card px-5 py-4 sm:px-6 sm:py-5";

function Action({
  to,
  params,
  search,
  primary,
  children,
}: {
  to:
    | "/projects/$projectId/review"
    | "/projects/$projectId/checks"
    | "/projects/$projectId/register";
  params: { projectId: string };
  search?: { holder?: "us" | "design_office"; entry?: string };
  primary: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      params={params}
      search={search}
      className={cn(
        buttonVariants({ size: "lg", variant: primary ? "default" : "outline" }),
        "min-h-12 px-5 text-base",
      )}
    >
      {children}
      <ArrowRight aria-hidden />
    </Link>
  );
}

/** Where each kind of decision is taken: one at a time where the simple interface has it. */
function QueueAction({
  projectId,
  queue,
  primary,
  pmFilter,
}: {
  projectId: string;
  queue: QueueKind;
  primary: boolean;
  pmFilter?: PmFilter;
}) {
  const t = useT();
  const className = cn(
    buttonVariants({ size: "lg", variant: primary ? "default" : "outline" }),
    "min-h-12 px-5 text-base",
  );
  const params = { projectId };
  const label = t(`simple.today.queues.${queue}.action`);
  const body = (
    <>
      {label}
      <ArrowRight aria-hidden />
    </>
  );
  switch (queue) {
    case "team":
      return (
        <Link to="/projects/$projectId/parties" params={params} className={className}>
          {body}
        </Link>
      );
    case "findings":
      return (
        <Link to="/projects/$projectId/baseline-review" params={params} className={className}>
          {body}
        </Link>
      );
    case "requirements":
      return (
        <Link to="/projects/$projectId/requirements" params={params} className={className}>
          {body}
        </Link>
      );
    case "interfaces":
      return (
        <Link to="/projects/$projectId/interfaces" params={params} className={className}>
          {body}
        </Link>
      );
    case "siteDecisions":
      return (
        <Link to="/projects/$projectId/site-decisions" params={params} className={className}>
          {body}
        </Link>
      );
    case "additions":
      return (
        <Link
          to="/projects/$projectId/register"
          params={params}
          search={{ added: true }}
          className={className}
        >
          {body}
        </Link>
      );
    case "pmQuestions":
      return (
        <Link
          to="/projects/$projectId/pm-questions"
          params={params}
          search={{ state: pmFilter }}
          className={className}
        >
          {body}
        </Link>
      );
    case "supplies":
      return (
        <Link to="/projects/$projectId/equipment" params={params} className={className}>
          {body}
        </Link>
      );
    case "snags":
      return (
        <Link
          to="/projects/$projectId/snags"
          params={params}
          search={{ state: "toClear" }}
          className={className}
        >
          {body}
        </Link>
      );
  }
}

export function SimpleToday({
  project,
  rows,
  today,
  roles,
  toSort,
  toRevalidate,
  external,
  verifiedByMe,
  draftedByMe,
  notesOpen,
  queues,
}: {
  project: { id: string; name: string };
  rows: RegisterRow[];
  external: Readonly<Record<string, unknown>>;
  today: string;
  roles: ProjectRole[];
  toSort: number;
  toRevalidate: number;
  verifiedByMe: string[];
  draftedByMe: string[];
  notesOpen: string[];
  queues: Partial<Record<QueueKind, QueueCount>>;
}) {
  const t = useT();
  const locale = useLocale();
  const params = { projectId: project.id };
  const [showAll, setShowAll] = useState(false);
  const cards = todayCards({
    rows,
    today,
    roles,
    toSort,
    toRevalidate,
    external,
    verifiedByMe: new Set(verifiedByMe),
    draftedByMe: new Set(draftedByMe),
    notesOpen: new Set(notesOpen),
    queues,
  });
  const open = rows.filter((r) => r.step !== "done");
  const late = rows.filter((r) => isLate(r, today));
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "Europe/Paris" });

  const describe = (c: TodayCard, i: number) => {
    const primary = i === 0;
    if (c.kind === "sort")
      return (
        <li key="sort" className={card} data-testid="simple-card-sort" data-tour="todoCard">
          <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
            <h2 className="text-lg font-semibold sm:text-xl">
              {t.plural("simple.today.sort.title", c.count)}
            </h2>
            <p className="text-[0.9375rem] text-muted-foreground">
              {t("simple.today.sort.detail")}
            </p>
          </div>
          <Action to="/projects/$projectId/review" params={params} primary={primary}>
            {t("simple.today.sort.action")}
          </Action>
        </li>
      );
    if (c.kind === "revalidate")
      return (
        <li
          key="revalidate"
          className={card}
          data-testid="simple-card-revalidate"
          data-tour="todoCard"
        >
          <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
            <h2 className="text-lg font-semibold sm:text-xl">
              {t.plural("simple.today.revalidate.title", c.count)}
            </h2>
            <p className="text-[0.9375rem] text-muted-foreground">
              {t("simple.today.revalidate.detail")}
            </p>
          </div>
          <Action to="/projects/$projectId/checks" params={params} primary={primary}>
            {t("simple.today.revalidate.action")}
          </Action>
        </li>
      );
    if (c.kind === "queue")
      return (
        <li
          key={c.queue}
          className={card}
          data-testid={`simple-card-${c.queue}`}
          data-tour="todoCard"
        >
          <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
            <h2 className="text-lg font-semibold sm:text-xl">
              {t.plural(`simple.today.queues.${c.queue}.title`, c.count)}
            </h2>
            <p className="text-[0.9375rem] text-muted-foreground">
              {t(`simple.today.queues.${c.queue}.detail`)}
              {c.late > 0 && (
                <span className="font-semibold text-destructive">
                  {" · "}
                  {t.plural("simple.today.late", c.late)}
                </span>
              )}
            </p>
          </div>
          <QueueAction
            projectId={project.id}
            queue={c.queue}
            primary={primary}
            pmFilter={c.pmFilter}
          />
        </li>
      );
    const [firstRow] = c.rows;
    const one = c.rows.length === 1 && firstRow;
    const step = c.kind === "compute" ? "verification" : c.step;
    const decidedOneByOne = (SIMPLE_DECISION_STEPS as readonly string[]).includes(step);
    const id = c.kind === "compute" ? "compute" : `step-${c.step}`;
    return (
      <li key={id} className={card} data-testid={`simple-card-${id}`} data-tour="todoCard">
        <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
          <h2 className="text-lg font-semibold sm:text-xl">
            {c.kind === "compute"
              ? t.plural("simple.today.compute", c.rows.length)
              : t.plural(`simple.today.steps.${c.step}`, c.rows.length)}
          </h2>
          <p className="text-[0.9375rem] text-muted-foreground">
            {firstRow && (
              <>
                {firstRow.title}
                {firstRow.index && ` · ${t("today.index", { index: firstRow.index })}`}
              </>
            )}
            {c.late > 0 && (
              <span className="font-semibold text-destructive">
                {" · "}
                {t.plural("simple.today.late", c.late)}
              </span>
            )}
          </p>
        </div>
        <Action
          to="/projects/$projectId/register"
          params={params}
          search={
            // Checking and approving go one entry at a time, beside the document.
            one || (decidedOneByOne && firstRow)
              ? { entry: (one || firstRow)?.entryId }
              : { holder: step === "drafting" ? "design_office" : "us" }
          }
          primary={primary}
        >
          {one
            ? t("simple.today.open")
            : decidedOneByOne
              ? t("simple.today.start")
              : t("simple.today.openList")}
        </Action>
      </li>
    );
  };

  return (
    <section className="flex flex-col gap-8 px-4 pt-8 pb-12 sm:px-6 md:pt-10">
      <div className="flex flex-col gap-1.5">
        <p className="text-[0.9375rem] text-muted-foreground">
          {project.name} · {date.format(new Date(`${today}T12:00:00Z`))}
        </p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl" data-testid="simple-count">
          {cards.length === 0
            ? t("simple.today.nothing")
            : t.plural("simple.today.count", todayCount(cards))}
        </h1>
      </div>

      {rows.length === 0 && (
        <div className={cn(card, "border-dashed border-link/40")} data-testid="simple-empty">
          <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
            <h2 className="text-lg font-semibold sm:text-xl">{t("simple.today.empty.title")}</h2>
            <p className="text-[0.9375rem] text-muted-foreground">
              {t("simple.today.empty.detail")}
            </p>
          </div>
          <Link
            to="/projects/$projectId"
            params={params}
            className={cn(buttonVariants({ size: "lg" }), "min-h-12 px-5 text-base")}
            data-tour="add"
          >
            <Plus aria-hidden />
            {t("simple.nav.add")}
          </Link>
        </div>
      )}

      {roles.length === 0 && (
        <p
          className="rounded-2xl border bg-card px-5 py-4 text-[0.9375rem]"
          data-testid="simple-no-role"
          data-tour="noRole"
        >
          {t("simple.today.noRole")}
        </p>
      )}

      {cards.length > 0 && (
        <ul className="flex flex-col gap-3">
          {(showAll ? cards : cards.slice(0, SHOWN)).map(describe)}
        </ul>
      )}
      {!showAll && cards.length > SHOWN && (
        <Button
          variant="link"
          className="-mt-4 self-start px-0 text-base"
          onClick={() => setShowAll(true)}
          data-testid="simple-more"
          data-tour="todoMore"
        >
          {t.plural("simple.today.more", cards.length - SHOWN)}
        </Button>
      )}

      {open.length > 0 && (
        <section aria-labelledby="simple-others" className="flex flex-col gap-3" data-tour="site">
          <div className="flex flex-col gap-0.5">
            <h2 id="simple-others" className="text-xl font-semibold">
              {t("simple.today.others")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("simple.today.othersHint")}</p>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {HOLDERS.filter((h) => h !== "us").map((holder) => {
              const Icon = PARTY_ICON[holder];
              return (
                <li key={holder}>
                  <Link
                    to="/projects/$projectId/register"
                    params={params}
                    search={{ holder }}
                    className="flex min-h-11 flex-col gap-1 rounded-2xl border bg-card p-4 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="text-3xl font-semibold tabular-nums">
                      {open.filter((r) => r.holder === holder).length}
                    </span>
                    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                      <Icon aria-hidden className="size-4" style={{ color: partyColor(holder) }} />
                      {t(`today.holders.${holder}`)}
                    </span>
                  </Link>
                </li>
              );
            })}
            <li>
              <Link
                to="/projects/$projectId/register"
                params={params}
                search={{ status: "late" }}
                className={cn(
                  "flex min-h-11 flex-col gap-1 rounded-2xl border bg-card p-4 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                  late.length > 0 && "border-destructive",
                )}
              >
                <span className="text-3xl font-semibold tabular-nums">{late.length}</span>
                <span className="text-sm text-muted-foreground">{t("today.late")}</span>
              </Link>
            </li>
          </ul>
          <Link
            to="/projects/$projectId/steering"
            params={params}
            className="self-start text-[0.9375rem] font-semibold text-link underline-offset-4 hover:underline"
          >
            {t("simple.today.site")}
          </Link>
        </section>
      )}

      {roles.length > 0 && (
        <nav
          aria-labelledby="simple-project"
          className="flex flex-col gap-3"
          data-tour="projectLinks"
          data-testid="simple-project-links"
        >
          <h2 id="simple-project" className="text-xl font-semibold">
            {t("simple.today.project.title")}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ["/projects/$projectId/review", "remarks", MessagesSquare],
                ["/projects/$projectId/parties", "team", Users],
                ["/projects/$projectId/orders", "orders", Send],
                ["/projects/$projectId/pm-questions", "pmQuestions", MessageSquareQuote],
              ] as const
            ).map(([to, key, Icon]) => (
              <li key={key}>
                <Link
                  to={to}
                  params={params}
                  className="flex min-h-11 items-center gap-3 rounded-2xl border bg-card p-4 text-[0.9375rem] font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Icon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                  {t(`simple.today.project.${key}`)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </section>
  );
}
