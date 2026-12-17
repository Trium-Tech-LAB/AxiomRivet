import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { type MessageKey, useLocale, useT } from "@/i18n";
import type { Order } from "@/lib/orders/orders.server";

/** A refusal of an order's action, translated. */
export function OrderRefusal({ error }: { error: string | null }) {
  const t = useT();
  if (!error) return null;
  return (
    <Alert variant="destructive" role="status">
      <AlertDescription>{t(`orders.errors.${error}` as MessageKey)}</AlertDescription>
    </Alert>
  );
}

/**
 * One order as both sides see it: its alert first, then the deliverables with their due dates
 * and the source of each, the instructions, the formats and the frozen package. `pieceAction`
 * adds our control beside a piece; `children` the actions below.
 */
export function OrderCard({
  order,
  title,
  pieceAction,
  level = 2,
  children,
}: {
  order: Order;
  title: string;
  /** The heading level of its title: 3 inside a section that has its own heading. */
  level?: 2 | 3;
  pieceAction?: (piece: Order["pieces"][number]) => ReactNode;
  children?: ReactNode;
}) {
  const t = useT();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short" });
  const day = (iso: string) => date.format(new Date(`${iso}T12:00:00`));
  const Heading = level === 3 ? "h3" : "h2";
  return (
    <article
      aria-label={title}
      className="flex flex-col gap-3 rounded-xl border px-5 py-4"
      data-testid="order"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Heading className="text-lg font-semibold">{title}</Heading>
        <span className="text-sm text-muted-foreground">
          {t("orders.sentOn", { date: date.format(new Date(order.at)) })}
        </span>
        <span className="flex-1" />
        <Badge variant={order.acknowledgedAt ? "secondary" : "outline"} data-testid="ack">
          {order.acknowledgedAt
            ? t("orders.acknowledged", { date: date.format(new Date(order.acknowledgedAt)) })
            : t("orders.waiting")}
        </Badge>
      </div>
      {order.changed.map((piece) => (
        <Alert
          key={piece}
          role="status"
          className="border-late/40 bg-late-soft text-late"
          data-testid="order-changed"
        >
          <TriangleAlert aria-hidden />
          <AlertDescription>{t("orders.changed", { piece })}</AlertDescription>
        </Alert>
      ))}
      <ul className="flex flex-col gap-1 text-sm">
        {order.entries.map((e) => (
          <li key={e.entryId} data-testid="order-entry">
            <span className="font-mono text-xs">{e.code}</span> {e.title} ·{" "}
            {t("orders.dueOn", { date: day(e.dueOn) })}{" "}
            <span className="text-muted-foreground">({t("orders.entered")})</span>
          </li>
        ))}
      </ul>
      <p className="text-sm whitespace-pre-line">{order.instructions}</p>
      <div className="flex flex-wrap gap-1.5">
        {order.formats.map((f) => (
          <Badge key={f} variant="outline">
            {t(`orders.formatLabels.${f}`)}
          </Badge>
        ))}
      </div>
      <div className="text-sm">
        <h3 className="font-medium">{t("orders.pieces")}</h3>
        <ul className="mt-1 flex flex-col gap-1">
          {order.pieces.map((p) => (
            <li
              key={p.documentId}
              className="flex flex-wrap items-center gap-2"
              data-testid="order-piece"
            >
              {p.url ? (
                <a href={p.url} className="text-link underline">
                  {p.fileName}
                </a>
              ) : (
                p.fileName
              )}
              <span className="font-mono text-xs text-muted-foreground" title={p.sha256}>
                SHA-256 {p.sha256.slice(0, 12)}
              </span>
              {pieceAction?.(p)}
            </li>
          ))}
        </ul>
      </div>
      {order.hoursClause && (
        <p className="text-sm text-muted-foreground" data-testid="clause">
          {t(`orders.clauseStates.${order.clause ?? "pending"}`)}
        </p>
      )}
      {children}
    </article>
  );
}
