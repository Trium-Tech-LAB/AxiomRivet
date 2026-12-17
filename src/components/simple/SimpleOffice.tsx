// The simple interface's home of a design office (docs/UI-SIMPLE.md, part 5): what it has to do
// now first (orders to answer, indices to deposit, remarks to answer, files sent through the API
// to deposit, questions of the contractor to answer), then what the server found on its own
// deposits, then its documents, one at a time. The same parts and server functions as the
// complete office screen; a design office never sends anything to the project manager.
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import { AddDocumentForm, RefusedAdditions } from "@/components/office/Additions";
import { OfficeEntry, OfficeOrder, type OfficeWork } from "@/components/office/OfficeParts";
import { PartyChip } from "@/components/Party";
import { QuestionCounts } from "@/components/questions/QuestionCounts";
import { ScreenTour } from "@/components/tour/Tour";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { useLocale, useT } from "@/i18n";
import type { getOfficeWork } from "@/lib/office/office";
import { cn } from "@/lib/utils";

type Work = Awaited<ReturnType<typeof getOfficeWork>>;

/**
 * An entry waits on the office: an index to deposit, a file sent to deposit, or a remark of our
 * return on its current index left unanswered while the entry is back with the office. An older
 * index's remark never keeps it waiting.
 */
export function officeDue(w: OfficeWork) {
  return (
    w.due ||
    w.sent.length > 0 ||
    (w.holder === "design_office" &&
      w.exchange.returns.some(
        (r) => r.index === w.index && r.remarks.some((m) => m.replies.length === 0),
      ))
  );
}

/**
 * What the server found on arrival of the latest deposit deserves a look: a file it could not
 * read, a reading still waiting, a gap of form, or an analysis with findings, unrun checks or a
 * failure. Never a statement that nothing was found.
 */
export function officeLook(w: OfficeWork) {
  const latest = [...w.readings].sort((a, b) => b.order - a.order || b.at.localeCompare(a.at))[0];
  if (!latest) return false;
  if (latest.outcome !== "read" || (latest.notRead ?? 0) > 0) return true;
  if ((latest.formCheck?.findings.length ?? 0) > 0) return true;
  return w.analyses.some(
    (a) =>
      a.index === latest.index &&
      (a.state === "failed" || a.notRun > 0 || a.gaps.length > 0 || a.differences.length > 0),
  );
}

/** An order waits on the office: not acknowledged, its hours clause unanswered, or inputs changed. */
export function orderDue(o: Work["orders"][number]) {
  return !o.acknowledgedAt || (o.hoursClause && !o.clause) || o.changed.length > 0;
}

/** The deposit date of each entry, from the latest order that names it. */
function dueDates(orders: Work["orders"]) {
  const due = new Map<string, string>();
  for (const o of orders) for (const e of o.entries) due.set(e.entryId, e.dueOn);
  return due;
}

const card = "flex flex-col gap-3 rounded-2xl border bg-card p-5 sm:p-6";
const link = "self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4";

/** Entries with a deposit date first, the earliest first, then by code. */
function byDue(due: Map<string, string>) {
  return (a: OfficeWork, b: OfficeWork) => {
    const x = due.get(a.entryId);
    const y = due.get(b.entryId);
    if (x && y && x !== y) return x.localeCompare(y);
    if (x && !y) return -1;
    if (y && !x) return 1;
    return a.code.localeCompare(b.code);
  };
}

/** One entry the office has to act on, with its deposit date above it. */
function DueEntry({
  projectId,
  work,
  dueOn,
  today,
}: {
  projectId: string;
  work: OfficeWork;
  dueOn: string | undefined;
  today: string;
}) {
  const t = useT();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "medium" });
  const late = dueOn !== undefined && dueOn < today && work.due;
  return (
    <div className="flex flex-col gap-2" data-testid="simple-office-due-entry">
      {dueOn && (
        <p
          className={cn(
            "text-sm font-medium",
            late ? "font-semibold text-destructive" : "text-muted-foreground",
          )}
          data-testid="simple-office-due-on"
          data-late={late ? "true" : undefined}
        >
          {t(late ? "simple.office.lateSince" : "simple.office.dueOn", {
            date: date.format(new Date(`${dueOn}T12:00:00`)),
          })}
        </p>
      )}
      <OfficeEntry projectId={projectId} work={work} level={3} />
    </div>
  );
}

export function SimpleOffice({
  projectId,
  work,
  questions,
  awaiting,
  today,
  adding,
}: {
  projectId: string;
  work: Work;
  questions: ComponentProps<typeof QuestionCounts>["counts"];
  /** Open questions the contractor asked the office: they wait for its answer. */
  awaiting: number;
  today: string;
  adding: boolean;
}) {
  const t = useT();
  const due = dueDates(work.orders);
  const entriesDue = work.entries.filter(officeDue).sort(byDue(due));
  if (adding)
    return (
      <section
        className="flex flex-col gap-8 px-4 pt-8 pb-12 sm:px-6 md:pt-10"
        data-testid="simple-office-add"
      >
        <ScreenTour screen="officeAdd" />
        <div className="flex flex-col gap-1.5">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            {t("simple.office.add.title")}
          </h1>
          <p className="text-[0.9375rem] text-muted-foreground">{t("simple.office.add.intro")}</p>
        </div>
        {entriesDue.length > 0 && (
          <section
            aria-labelledby="simple-office-expected"
            className="flex flex-col gap-4"
            data-tour="officeExpected"
          >
            <h2 id="simple-office-expected" className="text-xl font-semibold">
              {t("simple.office.add.expected")}
            </h2>
            {entriesDue.map((w) => (
              <DueEntry
                key={w.entryId}
                projectId={projectId}
                work={w}
                dueOn={due.get(w.entryId)}
                today={today}
              />
            ))}
          </section>
        )}
        <section
          aria-labelledby="simple-office-new"
          className="flex flex-col gap-4"
          data-tour="officeNew"
        >
          <h2 id="simple-office-new" className="text-xl font-semibold">
            {t("simple.office.add.new")}
          </h2>
          <div className={card}>
            <AddDocumentForm projectId={projectId} packages={work.packages} heading={false} />
          </div>
          <RefusedAdditions refused={work.refused} level={3} />
        </section>
        <Link
          to="/projects/$projectId/office"
          params={{ projectId }}
          className={link}
          data-tour="officeBack"
        >
          {t("simple.office.add.back")}
        </Link>
      </section>
    );

  const orders = [...work.orders].reverse();
  const ordersDue = orders.filter(orderDue);
  const toLook = work.entries.filter((w) => !officeDue(w) && officeLook(w));
  const others = work.entries.filter((w) => !officeDue(w) && !officeLook(w));
  const count = ordersDue.length + entriesDue.length + (awaiting > 0 ? 1 : 0);
  return (
    <section
      className="flex flex-col gap-8 px-4 pt-8 pb-12 sm:px-6 md:pt-10"
      data-testid="simple-office"
    >
      <div className="flex flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl" data-testid="simple-count">
          {count === 0
            ? t("simple.office.nothing")
            : t.plural("simple.office.count", count, { count })}
        </h1>
        <p className="text-[0.9375rem] text-muted-foreground">{t("simple.office.intro")}</p>
      </div>

      {count === 0 && (
        <div className={cn(card, "border-dashed")} data-testid="simple-office-empty">
          <p className="text-[0.9375rem]">{t("simple.office.empty")}</p>
          <Link
            to="/projects/$projectId/office"
            params={{ projectId }}
            search={{ add: true }}
            className={cn(buttonVariants({ size: "lg" }), "self-start")}
            data-tour="officeEmptyAdd"
          >
            {t("simple.office.add.open")}
          </Link>
        </div>
      )}

      {ordersDue.length > 0 && (
        <section
          aria-labelledby="simple-office-orders"
          className="flex flex-col gap-4"
          data-tour="officeOrders"
        >
          <h2 id="simple-office-orders" className="text-xl font-semibold">
            {t("simple.office.orders")}
          </h2>
          {ordersDue.map((order) => (
            <OfficeOrder key={order.id} order={order} level={3} />
          ))}
        </section>
      )}

      {awaiting > 0 && (
        <div
          className={card}
          data-testid="simple-office-questions-due"
          data-tour="officeQuestionsDue"
        >
          <p className="text-[0.9375rem] font-semibold">
            {t.plural("simple.office.questionsDue", awaiting)}
          </p>
          <Link
            to="/projects/$projectId/questions"
            params={{ projectId }}
            search={{ state: "open" }}
            className={cn(buttonVariants({ size: "lg" }), "self-start")}
          >
            {t("simple.office.answer")}
          </Link>
        </div>
      )}

      {entriesDue.length > 0 && (
        <section
          aria-labelledby="simple-office-due"
          className="flex flex-col gap-4"
          data-tour="officeDue"
        >
          <h2 id="simple-office-due" className="text-xl font-semibold">
            {t("simple.office.due")}
          </h2>
          {entriesDue.map((w) => (
            <DueEntry
              key={w.entryId}
              projectId={projectId}
              work={w}
              dueOn={due.get(w.entryId)}
              today={today}
            />
          ))}
        </section>
      )}

      {toLook.length > 0 && (
        <section
          aria-labelledby="simple-office-look"
          className="flex flex-col gap-4"
          data-tour="officeLook"
        >
          <div className="flex flex-col gap-1">
            <h2 id="simple-office-look" className="text-xl font-semibold">
              {t("simple.office.look.title")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("simple.office.look.intro")}</p>
          </div>
          {toLook.map((w) => (
            <div key={w.entryId} data-testid="simple-office-look-entry">
              <OfficeEntry projectId={projectId} work={w} level={3} />
            </div>
          ))}
        </section>
      )}

      <nav
        aria-label={t("simple.office.more")}
        className={cn(card, "gap-2")}
        data-tour="officeMore"
      >
        {questions && <QuestionCounts projectId={projectId} counts={questions} />}
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <Link
            to="/projects/$projectId/questions"
            params={{ projectId }}
            className={link}
            data-testid="simple-office-ask"
          >
            {t("simple.office.ask")}
          </Link>
          <Link
            to="/projects/$projectId/notes"
            params={{ projectId }}
            className={link}
            data-testid="simple-office-notes"
          >
            {t("simple.office.notes")}
          </Link>
        </div>
      </nav>

      {(others.length > 0 || work.refused.length > 0) && (
        <section
          aria-labelledby="simple-office-mine"
          className="flex flex-col gap-3"
          data-tour="officeMine"
        >
          <h2 id="simple-office-mine" className="text-xl font-semibold">
            {t("simple.office.mine")}
          </h2>
          <ul className="flex flex-col gap-3">
            {others.map((w) => (
              <li key={w.entryId}>
                <details
                  className="group rounded-2xl border bg-card"
                  data-testid="simple-office-doc"
                >
                  <summary className="flex min-h-14 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 focus-visible:outline-2 focus-visible:outline-ring">
                    <span className="min-w-0 flex-1 font-semibold">{w.title}</span>
                    <span className="font-mono text-sm text-muted-foreground">
                      {w.code}
                      {w.index && ` · ${t("office.index")} ${w.index}`}
                    </span>
                    {w.added === "pending" && (
                      <Badge variant="outline">{t("simple.office.pending")}</Badge>
                    )}
                    <PartyChip party={w.holder ?? "us"}>
                      {t(`office.holders.${w.holder ?? "done"}`)}
                    </PartyChip>
                    <ChevronDown
                      aria-hidden
                      className="size-5 text-muted-foreground transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <div className="px-2 pb-2">
                    <OfficeEntry projectId={projectId} work={w} level={3} compact />
                  </div>
                </details>
              </li>
            ))}
          </ul>
          <RefusedAdditions refused={work.refused} level={3} />
        </section>
      )}

      {orders.length > ordersDue.length && (
        <details className="rounded-2xl border bg-card px-5 py-3" data-tour="officeAllOrders">
          <summary className="min-h-11 cursor-pointer content-center">
            <h2 className="inline text-base font-semibold">{t("simple.office.allOrders")}</h2>
          </summary>
          <div className="flex flex-col gap-4 pt-3">
            {orders
              .filter((o) => !orderDue(o))
              .map((order) => (
                <OfficeOrder key={order.id} order={order} level={3} />
              ))}
          </div>
        </details>
      )}

      <Link
        to="/projects/$projectId/office"
        params={{ projectId }}
        search={{ full: true }}
        className={link}
        data-tour="officeFull"
      >
        {t("simple.office.openFull")}
      </Link>
    </section>
  );
}
