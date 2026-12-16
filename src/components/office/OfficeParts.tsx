// The design office's own parts (R12, R13, R138, R143): an order to acknowledge, and one entry
// with its deposit, the remarks we returned, its readings and analyses. Shared by the complete
// office screen and the simple interface's home of a design office.
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { ReadingStatus } from "@/components/office/Additions";
import { OfficeAnalyses } from "@/components/office/Analyses";
import { OrderCard, OrderRefusal } from "@/components/orders/OrderCard";
import { PartyChip } from "@/components/Party";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/components/use-action";
import { type MessageKey, useLocale, useT } from "@/i18n";
import {
  depositIndex,
  depositSentFile,
  type getOfficeWork,
  replyRemark,
} from "@/lib/office/office";
import {
  acknowledgeOrderFn,
  decideClauseFn,
  type OrderRefusal as OrderError,
} from "@/lib/orders/orders";
import type { Order } from "@/lib/orders/orders.server";

export type OfficeWork = Awaited<ReturnType<typeof getOfficeWork>>["entries"][number];
type Work = OfficeWork;

function Refusal({ error }: { error: string | null }) {
  const t = useT();
  if (!error) return null;
  const key = `register.errors.${error}` as MessageKey;
  return (
    <Alert variant="destructive" role="status">
      <AlertDescription>
        {t(key) === key ? t(`import.errors.${error}` as MessageKey) : t(key)}
      </AlertDescription>
    </Alert>
  );
}

/** An order to the office: acknowledge it, and answer its declared-hours clause if it has one. */
export function OfficeOrder({ order, level }: { order: Order; level?: 2 | 3 }) {
  const t = useT();
  const router = useRouter();
  const acknowledge = useServerFn(acknowledgeOrderFn);
  const decide = useServerFn(decideClauseFn);
  const [error, setError] = useState<OrderError | null>(null);
  const [pending, setPending] = useState(false);
  const act = async (action: () => Promise<{ ok: true } | { ok: false; error: OrderError }>) => {
    setPending(true);
    const done = await action();
    setPending(false);
    setError(done.ok ? null : done.error);
    if (done.ok) await router.invalidate();
  };
  const data = { orderId: order.id };
  return (
    <OrderCard order={order} level={level} title={t("orders.number", { number: order.number })}>
      {order.hoursClause && !order.clause && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p className="basis-full">{t("office.clause")}</p>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => void act(() => decide({ data: { ...data, decision: "accepted" } }))}
          >
            {t("office.accept")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => void act(() => decide({ data: { ...data, decision: "refused" } }))}
          >
            {t("office.refuse")}
          </Button>
        </div>
      )}
      {!order.acknowledgedAt && (
        <div>
          <Button
            size="sm"
            disabled={pending}
            onClick={() => void act(() => acknowledge({ data }))}
          >
            {t("office.acknowledge")}
          </Button>
        </div>
      )}
      <OrderRefusal error={error} />
    </OrderCard>
  );
}

export function OfficeEntry({
  projectId,
  work,
  level = 2,
  compact = false,
}: {
  projectId: string;
  work: Work;
  /** The heading level of its title: 3 inside a section that has its own heading. */
  level?: 2 | 3;
  /** Inside a folded line that already shows its title, code and holder: those are not repeated. */
  compact?: boolean;
}) {
  const t = useT();
  const id = useId();
  const locale = useLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short" });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const deposit = useServerFn(depositIndex);
  const depositSent = useServerFn(depositSentFile);
  const until = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  const reply = useServerFn(replyRemark);
  const { run, error, pending } = useAction();
  const [index, setIndex] = useState(work.suggested);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const { files, returns, rework } = work.exchange;
  const Heading = level === 3 ? "h3" : "h2";
  const Sub = level === 3 ? "h4" : "h3";
  return (
    <article
      aria-label={work.title}
      className="flex flex-col gap-4 rounded-xl border px-5 py-4"
      data-testid="office-entry"
    >
      {compact ? (
        work.added &&
        work.added !== "refused" && (
          <p className="text-xs text-muted-foreground" data-testid="office-added">
            {t(`office.added.${work.added}`)}
          </p>
        )
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Heading className="text-lg font-semibold">{work.title}</Heading>
            <div className="font-mono text-xs text-muted-foreground">
              {work.code}
              {work.index && ` · ${t("office.index")} ${work.index}`}
            </div>
            {work.added && work.added !== "refused" && (
              <p className="text-xs text-muted-foreground" data-testid="office-added">
                {t(`office.added.${work.added}`)}
              </p>
            )}
          </div>
          <PartyChip party={work.holder ?? "us"}>
            <span data-testid="office-holder">{t(`office.holders.${work.holder ?? "done"}`)}</span>
          </PartyChip>
        </div>
      )}

      {rework && (
        <div>
          <p className="text-sm font-medium">
            {t.plural("office.rework", rework.remarks.length, {
              date: date.format(new Date(rework.at)),
            })}
          </p>
          <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5 text-sm">
            {rework.remarks.map((r) => (
              <li key={r.id} data-testid="rework-remark">
                {r.text}
                {r.impacts.map((i) => (
                  <p key={i.entryId} className="text-muted-foreground" data-testid="rework-impact">
                    {t("office.impact", {
                      code: i.code,
                      title: i.title,
                      kind: t(`links.kinds.${i.kind}`),
                    })}
                  </p>
                ))}
              </li>
            ))}
          </ol>
        </div>
      )}

      <ReadingStatus readings={work.readings} />
      <OfficeAnalyses analyses={work.analyses} />

      {work.due && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            form.set("projectId", projectId);
            form.set("entryId", work.entryId);
            await run(() => deposit({ data: form }));
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-index`}>{t("office.index")}</Label>
            <Input
              id={`${id}-index`}
              name="index"
              className="w-20"
              required
              value={index}
              onChange={(e) => setIndex(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-file`}>{t("office.file")}</Label>
            <Input id={`${id}-file`} name="file" type="file" required />
          </div>
          {/* R12: only when the entry's order carries the declared-hours clause, accepted. */}
          {work.hours && (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-hours`}>{t("office.hours")}</Label>
              <Input
                id={`${id}-hours`}
                name="hours"
                type="number"
                min={0}
                max={10000}
                step={0.5}
                inputMode="decimal"
                className="w-28"
              />
            </div>
          )}
          <Button disabled={pending}>
            {/* After our return the same index is drafted again: say so, not a first deposit. */}
            {t(index === work.index ? "office.depositAgain" : "office.deposit", { index })}
          </Button>
        </form>
      )}
      {/* R138: files sent through the API for this entry wait for the person's own deposit. */}
      {work.sent.length > 0 && (
        <div className="flex flex-col gap-2" data-testid="office-sent">
          <Sub className="text-sm font-medium">{t("office.sent.title")}</Sub>
          <p className="text-sm text-muted-foreground">{t("office.sent.intro")}</p>
          <ul className="flex flex-col gap-2 text-sm">
            {work.sent.map((f) => (
              <li
                key={`${f.batchId}-${f.ordinal}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
                data-testid="office-sent-file"
              >
                <div>
                  <div className="break-all">
                    {t("office.sent.file", { path: f.path, index: f.index })}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {f.hours !== null &&
                      `${t("office.sent.hours", { hours: number.format(f.hours) })} · `}
                    {t("office.sent.kept", {
                      token: f.tokenName,
                      date: until.format(new Date(f.expiresAt)),
                    })}
                  </div>
                </div>
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    run(() =>
                      depositSent({
                        data: { projectId, batchId: f.batchId, ordinal: f.ordinal },
                      }),
                    )
                  }
                >
                  {t("office.sent.deposit", { index: f.index })}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Refusal error={error} />

      {returns.map((r) => (
        <div key={r.eventId} className="rounded-lg border px-4 py-3 text-sm" data-testid="return">
          <div className="font-medium">
            {t(`register.events.${r.kind}`)} · {t("office.index")} {r.index} ·{" "}
            {date.format(new Date(r.at))}
          </div>
          {r.cause && <p data-testid="cause">{t(`refusals.causes.${r.cause}`)}</p>}
          {r.reason && <p className="text-muted-foreground">{r.reason}</p>}
          <ol className="mt-2 flex list-decimal flex-col gap-3 pl-5">
            {r.remarks.map((m) => (
              <li key={m.id} data-testid="remark">
                {m.body}
                {m.replies.map((x) => (
                  <p key={x.id} className="mt-1 border-l-2 pl-3" data-testid="reply">
                    {x.body}
                  </p>
                ))}
                <form
                  className="mt-1 flex gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const body = replies[m.id]?.trim();
                    if (body && (await run(() => reply({ data: { remarkId: m.id, body } }))))
                      setReplies({ ...replies, [m.id]: "" });
                  }}
                >
                  <Textarea
                    aria-label={t("office.reply")}
                    rows={1}
                    className="min-h-9"
                    value={replies[m.id] ?? ""}
                    onChange={(e) => setReplies({ ...replies, [m.id]: e.target.value })}
                  />
                  <Button size="sm" variant="outline" disabled={pending}>
                    {t("office.send")}
                  </Button>
                </form>
              </li>
            ))}
          </ol>
        </div>
      ))}

      {files.length > 0 && (
        <div className="text-sm">
          <Sub className="font-medium">{t("office.files")}</Sub>
          <ul className="mt-1 flex flex-col gap-1">
            {files.map((f) => (
              <li key={f.id} data-testid="file">
                {t("office.index")} {f.index} ·{" "}
                {f.url ? (
                  <a href={f.url} className="text-link underline">
                    {f.fileName}
                  </a>
                ) : (
                  f.fileName
                )}{" "}
                <span className="text-muted-foreground">{date.format(new Date(f.at))}</span>
                {f.hours !== null && (
                  <span className="text-muted-foreground" data-testid="declared-hours">
                    {" "}
                    · {t("register.office.hours", { hours: number.format(f.hours) })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
