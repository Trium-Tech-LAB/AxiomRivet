import { Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { NewOrder } from "@/components/orders/NewOrder";
import { OrderCard } from "@/components/orders/OrderCard";
import { ScreenTour } from "@/components/tour/Tour";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { type MessageKey, useT } from "@/i18n";
import type { getOrders } from "@/lib/orders/orders";
import { assignEntry, type getRegister } from "@/lib/register/register";
import { selectClass } from "@/lib/utils";

// The simple interface's orders to the design offices (docs/UI-SIMPLE.md): the order form of the
// complete screen, open at once with its steps said first, then the orders sent with the office's
// answers. Recording a packaged piece's new revision stays on the complete screen.

type Loaded = Awaited<ReturnType<typeof getOrders>>;
type Register = Awaited<ReturnType<typeof getRegister>>;

const card = "flex flex-col gap-4 rounded-2xl border bg-card p-5 sm:p-6";

export function SimpleOrders({
  projectId,
  loaded,
  register,
}: {
  projectId: string;
  loaded: Loaded;
  register: Register;
}) {
  const t = useT();
  const titleId = useId();
  const { orders, canSend, choices } = loaded;
  // A new key empties the form after each order sent.
  const [sent, setSent] = useState(0);
  // The office comes first: the hand-over and the order are both for it.
  const [officeId, setOfficeId] = useState(choices[0]?.partyId ?? "");
  const office = choices.find((c) => c.partyId === officeId);
  const officeSelect = useId();
  return (
    <section
      className="flex flex-col gap-8 px-4 pt-8 pb-12 sm:px-6 md:pt-10"
      data-testid="simple-orders"
    >
      <ScreenTour screen="orders" />
      <div className="flex flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          {t("simple.orders.title")}
        </h1>
        <p className="text-[0.9375rem] text-muted-foreground">{t("simple.orders.intro")}</p>
      </div>
      {!canSend ? (
        <p className={card} data-testid="simple-orders-no-right">
          {t("simple.orders.noRight")}
        </p>
      ) : choices.length === 0 ? (
        <div className={card} data-testid="simple-orders-no-office">
          <p className="text-[0.9375rem]">{t("simple.orders.noOffice")}</p>
          <Link
            to="/projects/$projectId/parties"
            params={{ projectId }}
            className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
            data-tour="ordersTeam"
          >
            {t("simple.orders.toTeam")}
          </Link>
        </div>
      ) : (
        <div className={card} data-tour="ordersNew">
          <h2 className="text-xl font-semibold">{t("simple.orders.new")}</h2>
          <ol className="list-decimal pl-5 text-[0.9375rem] text-muted-foreground">
            <li>{t("simple.orders.steps.office")}</li>
            <li>{t("simple.orders.steps.documents")}</li>
            <li>{t("simple.orders.steps.pieces")}</li>
            <li>{t("simple.orders.steps.instructions")}</li>
          </ol>
          <div className="flex flex-col gap-2">
            <Label htmlFor={officeSelect}>{t("orders.party")}</Label>
            <select
              id={officeSelect}
              className={`${selectClass} w-full max-w-md`}
              value={officeId}
              onChange={(e) => setOfficeId(e.target.value)}
            >
              {choices.map((c) => (
                <option key={c.partyId} value={c.partyId}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {office && <Entrust office={office} register={register} />}
          {office && !office.joined ? (
            <p className="text-[0.9375rem]" data-testid="simple-orders-not-joined">
              {t("simple.orders.notJoined", { office: office.name })}
            </p>
          ) : (
            office && (
              <NewOrder
                key={`${office.partyId}-${sent}`}
                choices={choices}
                office={office.partyId}
                onDone={() => setSent((n) => n + 1)}
              />
            )
          )}
          {sent > 0 && (
            <p role="status" className="text-[0.9375rem] font-medium">
              {t("simple.orders.sent")}
            </p>
          )}
        </div>
      )}
      <section aria-labelledby={titleId} className="flex flex-col gap-4" data-tour="ordersSent">
        <h2 id={titleId} className="text-xl font-semibold">
          {t("simple.orders.list")}
        </h2>
        {orders.length === 0 ? (
          <p className="text-[0.9375rem] text-muted-foreground">{t("orders.empty")}</p>
        ) : (
          [...orders]
            .reverse()
            .map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                level={3}
                title={`${t("orders.number", { number: order.number })} · ${order.partyName}`}
              />
            ))
        )}
      </section>
      <Link
        to="/projects/$projectId/orders"
        params={{ projectId }}
        search={{ full: true }}
        className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
        data-tour="ordersFull"
      >
        {t("simple.orders.openFull")}
      </Link>
    </section>
  );
}

/**
 * A document of the register handed to a design office, so that an order can name it: the
 * register's own assignment, asked once since it opens the document to that office.
 */
function Entrust({ office, register }: { office: Loaded["choices"][number]; register: Register }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const assign = useServerFn(assignEntry);
  const [entryId, setEntryId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Not the office's already; and with a work package, which an office reads by.
  const candidates = [...register.rows]
    .filter(
      (r) => r.workPackageId !== null && register.offices[r.entryId]?.partyId !== office.partyId,
    )
    .sort((a, b) => a.code.localeCompare(b.code));
  if (register.rows.length === 0)
    return <p className="text-sm text-muted-foreground">{t("simple.orders.noEntry")}</p>;
  return (
    <details className="rounded-xl border p-4" data-tour="ordersEntrust">
      <summary className="cursor-pointer font-medium">{t("simple.orders.entrust.title")}</summary>
      <form
        className="mt-3 flex flex-col gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!entryId) return;
          if (!window.confirm(t("register.office.confirmAssign", { party: office.name }))) return;
          setPending(true);
          try {
            const done = await assign({ data: { entryId, partyId: office.partyId } });
            setError(done.ok ? null : done.error);
            if (done.ok) {
              setEntryId("");
              await router.invalidate();
            }
          } finally {
            setPending(false);
          }
        }}
      >
        <p className="text-sm text-muted-foreground">{t("simple.orders.entrust.intro")}</p>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-entry`}>{t("simple.orders.entrust.entry")}</Label>
          <select
            id={`${id}-entry`}
            className={`${selectClass} max-w-md`}
            required
            value={entryId}
            onChange={(e) => setEntryId(e.target.value)}
          >
            <option value="" />
            {candidates.map((r) => (
              <option key={r.entryId} value={r.entryId}>
                {`${r.code} ${r.title}`}
                {register.offices[r.entryId]
                  ? ` (${t("simple.orders.entrust.heldBy", { party: register.offices[r.entryId]?.name ?? "" })})`
                  : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Button type="submit" variant="outline" disabled={pending || !hydrated || !entryId}>
            {t("simple.orders.entrust.action")}
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(`workflow.errors.${error}` as MessageKey)}
          </p>
        )}
      </form>
    </details>
  );
}
