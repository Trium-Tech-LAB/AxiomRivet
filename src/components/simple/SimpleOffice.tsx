// The simple interface's home of a design office (docs/UI-SIMPLE.md, part 5): what it has to do
// now first (orders to answer, indices to deposit, remarks to answer, files sent through the API
// to deposit), then its documents, one at a time. The same parts and server functions as the
// complete office screen; a design office never sends anything to the project manager.
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import { AddDocumentForm, RefusedAdditions } from "@/components/office/Additions";
import { OfficeEntry, OfficeOrder, type OfficeWork } from "@/components/office/OfficeParts";
import { PartyChip } from "@/components/Party";
import { QuestionCounts } from "@/components/questions/QuestionCounts";
import { buttonVariants } from "@/components/ui/button";
import { useT } from "@/i18n";
import type { getOfficeWork } from "@/lib/office/office";
import { cn } from "@/lib/utils";

type Work = Awaited<ReturnType<typeof getOfficeWork>>;

/** An entry waits on the office: an index to deposit, a file sent to deposit, a remark unanswered. */
export function officeDue(w: OfficeWork) {
  return (
    w.due ||
    w.sent.length > 0 ||
    w.exchange.returns.some((r) => r.remarks.some((m) => m.replies.length === 0))
  );
}

/** An order waits on the office: not acknowledged yet, or its hours clause unanswered. */
export function orderDue(o: Work["orders"][number]) {
  return !o.acknowledgedAt || (o.hoursClause && !o.clause);
}

const card = "flex flex-col gap-3 rounded-2xl border bg-card p-5 sm:p-6";
const link = "self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4";

export function SimpleOffice({
  projectId,
  work,
  questions,
  adding,
}: {
  projectId: string;
  work: Work;
  questions: ComponentProps<typeof QuestionCounts>["counts"];
  adding: boolean;
}) {
  const t = useT();
  if (adding)
    return (
      <section
        className="flex flex-col gap-6 px-4 pt-8 pb-12 sm:px-6 md:pt-10"
        data-testid="simple-office-add"
      >
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          {t("simple.office.add.title")}
        </h1>
        <p className="text-[0.9375rem] text-muted-foreground">{t("simple.office.add.intro")}</p>
        <div className={card}>
          <AddDocumentForm projectId={projectId} packages={work.packages} />
        </div>
        <RefusedAdditions refused={work.refused} />
        <Link to="/projects/$projectId/office" params={{ projectId }} className={link}>
          {t("simple.office.add.back")}
        </Link>
      </section>
    );

  const orders = [...work.orders].reverse();
  const ordersDue = orders.filter(orderDue);
  const entriesDue = work.entries.filter(officeDue);
  const others = work.entries.filter((w) => !officeDue(w));
  const count = ordersDue.length + entriesDue.length;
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
          >
            {t("simple.office.add.open")}
          </Link>
        </div>
      )}

      {ordersDue.length > 0 && (
        <section aria-labelledby="simple-office-orders" className="flex flex-col gap-4">
          <h2 id="simple-office-orders" className="text-xl font-semibold">
            {t("simple.office.orders")}
          </h2>
          {ordersDue.map((order) => (
            <OfficeOrder key={order.id} order={order} />
          ))}
        </section>
      )}

      {entriesDue.length > 0 && (
        <section aria-labelledby="simple-office-due" className="flex flex-col gap-4">
          <h2 id="simple-office-due" className="text-xl font-semibold">
            {t("simple.office.due")}
          </h2>
          {entriesDue.map((w) => (
            <OfficeEntry key={w.entryId} projectId={projectId} work={w} />
          ))}
        </section>
      )}

      {questions && (
        <div className={card}>
          <QuestionCounts projectId={projectId} counts={questions} />
        </div>
      )}

      {(others.length > 0 || work.refused.length > 0) && (
        <section aria-labelledby="simple-office-mine" className="flex flex-col gap-3">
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
                    <PartyChip party={w.holder ?? "us"}>
                      {t(`office.holders.${w.holder ?? "done"}`)}
                    </PartyChip>
                    <ChevronDown
                      aria-hidden
                      className="size-5 text-muted-foreground transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <div className="px-2 pb-2">
                    <OfficeEntry projectId={projectId} work={w} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
          <RefusedAdditions refused={work.refused} />
        </section>
      )}

      {orders.length > ordersDue.length && (
        <section aria-labelledby="simple-office-all-orders" className="flex flex-col gap-3">
          <details className="rounded-2xl border bg-card px-5 py-3">
            <summary
              id="simple-office-all-orders"
              className="min-h-11 cursor-pointer content-center font-semibold"
            >
              {t("simple.office.allOrders")}
            </summary>
            <div className="flex flex-col gap-4 pt-3">
              {orders
                .filter((o) => !orderDue(o))
                .map((order) => (
                  <OfficeOrder key={order.id} order={order} />
                ))}
            </div>
          </details>
        </section>
      )}

      <Link
        to="/projects/$projectId/office"
        params={{ projectId }}
        search={{ full: true }}
        className={link}
      >
        {t("simple.office.openFull")}
      </Link>
    </section>
  );
}
