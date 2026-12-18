import { createFileRoute, Link } from "@tanstack/react-router";
import { FolderUp } from "lucide-react";
import { Hint } from "@/components/Hint";
import { PARTY_ICON, partyColor } from "@/components/Party";
import { HolderChip } from "@/components/register/Lifecycle";
import { SimpleToday } from "@/components/simple/SimpleToday";
import { buttonVariants } from "@/components/ui/button";
import { useLocale, useT } from "@/i18n";
import { countChecksToRevalidate } from "@/lib/checks/checks";
import { getDashboard } from "@/lib/dashboard/dashboard";
import { getProject } from "@/lib/projects";
import { HOLDERS, isLate, type RegisterRow, STEPS } from "@/lib/register/rank";
import { getRegister } from "@/lib/register/register";
import { countRemarksToDecide } from "@/lib/review";
import { getMyWork } from "@/lib/simple/people";
import { readQueues } from "@/lib/simple/queues";
import { cn } from "@/lib/utils";
import { getMyRoles } from "@/lib/workflow/workflow";

// The "Today" screen of the mockup (audit of 1.2): what waits on our side, with the design office
// and with the project manager, what is late, our work by step, and the first entries to act on.
// Every figure is the length of the register list it links to (R41's rule); nothing is computed
// that the register does not show.

export const Route = createFileRoute("/_app/projects/$projectId_/today")({
  loader: async ({ params, context }) => {
    const data = { projectId: params.projectId };
    const simple = context.preferences.uiMode === "simple";
    const [project, register, dashboard, toSort, roles, work, checksToReview] = await Promise.all([
      getProject({ data }),
      getRegister({ data }),
      // The counts of checks: an account without a role on them is not allowed and has none.
      getDashboard({ data }),
      // Remarks no person decided yet; an account that does not sort them has none.
      countRemarksToDecide({ data }),
      // The simple interface shows only the cards of the caller's own roles.
      getMyRoles({ data }),
      // The indices this person verified and the notes with values open (simple interface only).
      simple ? getMyWork({ data }) : null,
      // The simple screen lists the checks to review from `checks_as_of`: its card counts the same.
      simple ? countChecksToRevalidate({ data }) : null,
    ]);
    // The decisions outside the register, each read through its own screen's function.
    const queues = simple ? await readQueues(params.projectId, roles) : {};
    const count = (metric: string, key: string) =>
      dashboard.allowed
        ? dashboard.counts
            .filter((c) => c.metric === metric && c.key === key)
            .reduce((n, c) => n + c.count, 0)
        : 0;
    return {
      project,
      register,
      toSort,
      roles,
      work,
      queues,
      // Checks whose inputs changed since they were computed.
      toRevalidate: checksToReview ?? count("to_revalidate", "check"),
    };
  },
  component: TodayScreen,
});

/** The interface the person chose: the simple one's home, or the complete "Today". */
function TodayScreen() {
  const { uiMode } = Route.useRouteContext().preferences;
  const { project, register, toSort, toRevalidate, roles, work, queues } = Route.useLoaderData();
  if (uiMode === "simple")
    return (
      <SimpleToday
        project={project}
        rows={register.rows}
        external={register.offices}
        today={register.today}
        roles={roles}
        toSort={toSort}
        toRevalidate={toRevalidate}
        verifiedByMe={work?.verified ?? []}
        draftedByMe={work?.drafted ?? []}
        notesOpen={work?.notesOpen ?? []}
        queues={queues}
      />
    );
  return <TodayPage />;
}

/** Our steps, in the order the work goes. */
const OUR_STEPS = STEPS.filter((s) => s !== "done");
/** How many entries the list shows: the register holds the rest. */
const LIST = 8;

function TodayPage() {
  const t = useT();
  const locale = useLocale();
  const { project, register, toSort, toRevalidate } = Route.useLoaderData();
  const { rows, today } = register;
  const open = rows.filter((r) => r.step !== "done");
  const late = rows.filter((r) => isLate(r, today));
  const ours = open.filter((r) => r.holder === "us");
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "Europe/Paris" });
  const due = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" });
  const params = { projectId: project.id };
  // Late first, then the register's own order (its ranking, D7).
  const first = [
    ...ours.filter((r) => isLate(r, today)),
    ...ours.filter((r) => !isLate(r, today)),
  ].slice(0, LIST);

  return (
    <section className="flex max-w-5xl flex-col gap-8 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
            {t("today.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {date.format(new Date(`${today}T12:00:00Z`))} · {project.name}
          </p>
        </div>
        <Link
          to="/projects/$projectId"
          params={params}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <FolderUp aria-hidden />
          {t("today.imports")}
        </Link>
      </div>

      <ul className="grid gap-3 sm:grid-cols-4" aria-label={t("today.figures")}>
        {HOLDERS.map((holder) => {
          const Icon = PARTY_ICON[holder];
          return (
            <li key={holder}>
              <Link
                to="/projects/$projectId/register"
                params={params}
                search={{ holder }}
                className="flex flex-col gap-1 rounded-xl border bg-card p-4 hover:bg-muted"
                data-testid={`today-${holder}`}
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
              "flex flex-col gap-1 rounded-xl border bg-card p-4 hover:bg-muted",
              late.length > 0 && "border-destructive",
            )}
            data-testid="today-late"
          >
            <span className="text-3xl font-semibold tabular-nums">{late.length}</span>
            <span className="text-sm text-muted-foreground">{t("today.late")}</span>
          </Link>
        </li>
      </ul>
      <div className="-mt-5 flex justify-end">
        <Hint align="right">
          <span data-testid="today-office-hint">{t("today.designOfficeHint")}</span>
        </Hint>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <section aria-labelledby="today-steps" className="flex flex-col gap-2">
          <h2 id="today-steps" className="text-lg font-semibold">
            {t.plural("today.byStep", ours.length)}
          </h2>
          {ours.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("today.nothingOurs")}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {OUR_STEPS.map((step) => {
                const n = ours.filter((r) => r.step === step).length;
                if (n === 0) return null;
                return (
                  <li
                    key={step}
                    className="flex justify-between gap-4"
                    data-testid={`step-${step}`}
                  >
                    <span>{t(`register.steps.${step}`)}</span>
                    <span className="font-semibold tabular-nums">{n}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section aria-labelledby="today-progress" className="flex flex-col gap-2">
          <h2 id="today-progress" className="text-lg font-semibold">
            {t.plural("today.inProgress", open.length)}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("today.validated", {
              done: rows.length - open.length,
              total: rows.length,
            })}
          </p>
          {rows.length === 0 && (
            <p className="text-sm">
              <Link to="/projects/$projectId/register" params={params} className="underline">
                {t("today.emptyRegister")}
              </Link>
            </p>
          )}
        </section>
      </div>

      <section aria-labelledby="today-list" className="flex flex-col gap-2">
        <h2 id="today-list" className="text-lg font-semibold">
          {t("today.todo")}
        </h2>
        {first.length === 0 && toSort === 0 && toRevalidate === 0 ? (
          <p className="text-sm text-muted-foreground">{t("today.nothingOurs")}</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-xl border">
            {toSort > 0 && (
              <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1 font-medium" data-testid="today-to-sort">
                  {t.plural("today.toSort", toSort)}
                </span>
                <Link
                  to="/projects/$projectId/review"
                  params={params}
                  className={buttonVariants({ size: "sm" })}
                >
                  {t("today.actions.sort")}
                </Link>
              </li>
            )}
            {toRevalidate > 0 && (
              <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1 font-medium" data-testid="today-to-revalidate">
                  {t.plural("today.toRevalidate", toRevalidate)}
                </span>
                <Link
                  to="/projects/$projectId/checks"
                  params={params}
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                >
                  {t("today.actions.revalidate")}
                </Link>
              </li>
            )}
            {first.map((row: RegisterRow) => (
              <li key={row.entryId} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">
                    {row.title}
                    {row.index && ` · ${t("today.index", { index: row.index })}`}
                  </span>
                  <span className="text-muted-foreground">
                    {row.code} · {t(`register.steps.${row.step}`)}
                    {row.plannedOn &&
                      ` · ${t("today.due", { date: due.format(new Date(row.plannedOn)) })}`}
                  </span>
                </span>
                {isLate(row, today) && (
                  <span className="text-xs font-semibold text-destructive">
                    {t("today.lateOne")}
                  </span>
                )}
                <HolderChip row={row} />
                <Link
                  to="/projects/$projectId/register"
                  params={params}
                  search={{ entry: row.entryId }}
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                >
                  {t(`today.actions.${row.step}`)}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {ours.length > first.length && (
          <Link
            to="/projects/$projectId/register"
            params={params}
            search={{ holder: "us" }}
            className="text-sm underline"
          >
            {t.plural("today.more", ours.length - first.length)}
          </Link>
        )}
      </section>
    </section>
  );
}
