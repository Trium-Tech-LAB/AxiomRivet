import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod";
import { NewOrder } from "@/components/orders/NewOrder";
import { OrderCard, OrderRefusal } from "@/components/orders/OrderCard";
import { SimpleOrders } from "@/components/simple/SimpleOrders";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { useT } from "@/i18n";
import { getOrders, type OrderRefusal as Refusal, recordRevisionFn } from "@/lib/orders/orders";
import type { Order } from "@/lib/orders/orders.server";
import { getProject } from "@/lib/projects";
import { getRegister } from "@/lib/register/register";

// R13: our orders to the design offices, their packages, the office's answers, and the alert when
// a packaged piece gets a new revision.
export const Route = createFileRoute("/_app/projects/$projectId_/orders")({
  // `full` opens this complete screen from the simple interface (docs/UI-SIMPLE.md).
  validateSearch: z.object({ full: z.boolean().optional() }),
  loaderDeps: ({ search }) => ({ full: search.full }),
  loader: async ({ params, context, deps }) => {
    const data = { projectId: params.projectId };
    const simple = context.preferences.uiMode === "simple" && !deps.full;
    const [project, orders, register] = await Promise.all([
      getProject({ data }),
      getOrders({ data }),
      // The simple interface entrusts a register entry to an office before ordering it.
      simple ? getRegister({ data }) : null,
    ]);
    return { project, ...orders, register };
  },
  component: Page,
});

/** The simple interface's orders, or the complete screen. */
function Page() {
  const { uiMode } = Route.useRouteContext().preferences;
  const search = Route.useSearch();
  const { project, register, ...loaded } = Route.useLoaderData();
  if (uiMode === "simple" && !search.full && register)
    return <SimpleOrders projectId={project.id} loaded={loaded} register={register} />;
  return <OrdersPage />;
}

type Loaded = Awaited<ReturnType<typeof getOrders>>;

function OrdersPage() {
  const t = useT();
  const { orders, canSend, choices, latestPieces } = Route.useLoaderData();
  const [composing, setComposing] = useState(false);
  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("orders.title")}
        </h1>
        {canSend && !composing && choices.length > 0 && (
          <Button onClick={() => setComposing(true)}>{t("orders.new")}</Button>
        )}
      </div>
      {composing && <NewOrder choices={choices} onDone={() => setComposing(false)} />}
      {orders.length === 0 && !composing && (
        <p className="text-sm text-muted-foreground">{t("orders.empty")}</p>
      )}
      {[...orders].reverse().map((order) => (
        <OrderCard
          key={order.id}
          order={order}
          title={`${t("orders.number", { number: order.number })} · ${order.partyName}`}
          pieceAction={
            canSend
              ? (piece) =>
                  !order.changed.includes(piece.fileName) && (
                    <NewRevision piece={piece} latestPieces={latestPieces} />
                  )
              : undefined
          }
        />
      ))}
    </section>
  );
}

/** Records that a packaged piece has a later revision, already imported, of the same kind. */
function NewRevision({
  piece,
  latestPieces,
}: {
  piece: Order["pieces"][number];
  latestPieces: Loaded["latestPieces"];
}) {
  const t = useT();
  const record = useServerFn(recordRevisionFn);
  const { run, error, pending } = useAction<Refusal>();
  const [chosen, setChosen] = useState("");
  const candidates = latestPieces.filter((d) => d.kind === piece.kind && d.id !== piece.documentId);
  // Still the latest revision of its kind, or nothing to choose: no control.
  if (candidates.length === 0 || !latestPieces.some((d) => d.id === piece.documentId)) return null;
  const label = t("orders.newRevision", { piece: piece.fileName });
  return (
    <span className="flex items-center gap-1.5">
      <select
        aria-label={label}
        className="h-8 rounded-md border bg-background px-2 text-sm"
        value={chosen}
        onChange={(e) => setChosen(e.target.value)}
      >
        <option value="">{label}</option>
        {candidates.map((d) => (
          <option key={d.id} value={d.id}>
            {d.fileName}
          </option>
        ))}
      </select>
      <Button
        size="sm"
        variant="outline"
        disabled={!chosen || pending}
        onClick={() =>
          void run(() => record({ data: { documentId: piece.documentId, revisedById: chosen } }))
        }
      >
        {t("orders.record")}
      </Button>
      <OrderRefusal error={error} />
    </span>
  );
}
