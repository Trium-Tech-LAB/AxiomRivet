import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { OrderCard, OrderRefusal } from "@/components/orders/OrderCard";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import {
  getOrders,
  ORDER_FORMATS,
  type OrderFormat,
  type OrderRefusal as Refusal,
  recordRevisionFn,
  sendOrderFn,
} from "@/lib/orders/orders";
import type { Order } from "@/lib/orders/orders.server";
import { getProject } from "@/lib/projects";

// R13: our orders to the design offices, their packages, the office's answers, and the alert when
// a packaged piece gets a new revision.
export const Route = createFileRoute("/_app/projects/$projectId_/orders")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, orders] = await Promise.all([getProject({ data }), getOrders({ data })]);
    return { project, ...orders };
  },
  component: OrdersPage,
});

type Loaded = Awaited<ReturnType<typeof getOrders>>;

function useAction() {
  const router = useRouter();
  const [error, setError] = useState<Refusal | null>(null);
  const [pending, setPending] = useState(false);
  const run = async (action: () => Promise<{ ok: true } | { ok: false; error: Refusal }>) => {
    setPending(true);
    setError(null);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      await router.invalidate();
      return true;
    } finally {
      setPending(false);
    }
  };
  return { run, error, pending };
}

function OrdersPage() {
  const t = useT();
  const { orders, canSend, choices, latestPieces } = Route.useLoaderData();
  const [composing, setComposing] = useState(false);
  return (
    <section className="mx-auto flex max-w-4xl flex-col gap-6 px-6 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("orders.title")}</h1>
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
  const { run, error, pending } = useAction();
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

/** A new order: the office, its deliverables with their due dates, instructions, formats, package. */
function NewOrder({ choices, onDone }: { choices: Loaded["choices"]; onDone: () => void }) {
  const t = useT();
  const id = useId();
  const send = useServerFn(sendOrderFn);
  const { run, error, pending } = useAction();
  const [partyId, setPartyId] = useState(choices[0]?.partyId ?? "");
  const [due, setDue] = useState<Record<string, string>>({});
  const [entries, setEntries] = useState<string[]>([]);
  const [pieces, setPieces] = useState<string[]>([]);
  const [formats, setFormats] = useState<OrderFormat[]>(["pdf_text_layer"]);
  const [instructions, setInstructions] = useState("");
  const [clause, setClause] = useState(false);
  const choice = choices.find((c) => c.partyId === partyId);
  const toggle = <T,>(list: T[], value: T, on: boolean) =>
    on ? [...list, value] : list.filter((v) => v !== value);
  return (
    <form
      className="flex flex-col gap-4 rounded-xl border bg-muted/40 px-5 py-4"
      aria-label={t("orders.new")}
      onSubmit={async (e) => {
        e.preventDefault();
        const done = await run(() =>
          send({
            data: {
              partyId,
              entries: entries.map((entryId) => ({ entryId, dueOn: due[entryId] ?? "" })),
              instructions,
              formats,
              documentIds: pieces,
              hoursClause: clause,
            },
          }),
        );
        if (done) onDone();
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-party`}>{t("orders.party")}</Label>
        <select
          id={`${id}-party`}
          className="h-9 w-72 rounded-md border bg-background px-2 text-sm"
          value={partyId}
          onChange={(e) => {
            setPartyId(e.target.value);
            setEntries([]);
            setPieces([]);
          }}
        >
          {choices.map((c) => (
            <option key={c.partyId} value={c.partyId}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      {choice && choice.entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("orders.nothing")}</p>
      ) : (
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-1 font-medium">{t("orders.entries")}</legend>
          {choice?.entries.map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={entries.includes(entry.id)}
                  onChange={(e) => setEntries(toggle(entries, entry.id, e.target.checked))}
                />
                {entry.label}
              </label>
              {entries.includes(entry.id) && (
                <input
                  type="date"
                  required
                  aria-label={t("orders.due", { code: entry.label })}
                  className="h-8 rounded-md border bg-background px-2"
                  value={due[entry.id] ?? ""}
                  onChange={(e) => setDue({ ...due, [entry.id]: e.target.value })}
                />
              )}
            </div>
          ))}
        </fieldset>
      )}
      <fieldset className="flex flex-col gap-1.5 text-sm">
        <legend className="mb-1 font-medium">{t("orders.pieces")}</legend>
        {choice?.pieces.map((piece) => (
          <label key={piece.id} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={pieces.includes(piece.id)}
              onChange={(e) => setPieces(toggle(pieces, piece.id, e.target.checked))}
            />
            {piece.label}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-instructions`}>{t("orders.instructions")}</Label>
        <Textarea
          id={`${id}-instructions`}
          required
          maxLength={8000}
          rows={3}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </div>
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
        <legend className="mb-1 font-medium">{t("orders.formats")}</legend>
        {ORDER_FORMATS.map((f) => (
          <label key={f} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={formats.includes(f)}
              onChange={(e) => {
                const next = toggle(formats, f, e.target.checked);
                // DWG goes with its PDF export, never alone.
                setFormats(
                  f === "dwg" && e.target.checked && !next.includes("pdf_text_layer")
                    ? [...next, "pdf_text_layer"]
                    : f === "pdf_text_layer" && !e.target.checked
                      ? next.filter((x) => x !== "dwg")
                      : next,
                );
              }}
            />
            {t(`orders.formatLabels.${f}`)}
          </label>
        ))}
      </fieldset>
      <label className="flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={clause} onChange={(e) => setClause(e.target.checked)} />
        {t("orders.clause")}
      </label>
      <OrderRefusal error={error} />
      <div>
        <Button
          type="submit"
          disabled={pending || entries.length === 0 || pieces.length === 0 || formats.length === 0}
        >
          {t("orders.send")}
        </Button>
      </div>
    </form>
  );
}
