import { Check } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { PartyChip, partyColor } from "@/components/Party";
import { type MessageKey, useLocale, useT } from "@/i18n";
import { currentActs, type IndexEvent, lanes, track } from "@/lib/register/lifecycle";
import { type RegisterRow, STEPS, type Step } from "@/lib/register/rank";
import { cn } from "@/lib/utils";

const actLabel = (act: string) =>
  ((STEPS as readonly string[]).includes(act)
    ? `register.steps.${act}`
    : `register.events.${act}`) as MessageKey;

/** The holder and the step, as one chip: "Us · Sort". A finished cycle has no holder. */
export function HolderChip({ row }: { row: RegisterRow }) {
  const t = useT();
  const step = <span data-testid="step">{t(`register.steps.${row.step}`)}</span>;
  if (!row.holder)
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted py-0.5 pr-2.5 pl-2 text-[0.8125rem] font-semibold whitespace-nowrap text-[var(--status-validated)]">
        <Check aria-hidden className="size-3.5" />
        <span data-testid="holder" />
        {step}
      </span>
    );
  return (
    <PartyChip party={row.holder}>
      <span data-testid="holder">{t(`register.holders.${row.holder}`)}</span> · {step}
    </PartyChip>
  );
}

/** Six segments, one per step of the current index, in the colour of the party that holds it. */
export function Track({ step }: { step: Step }) {
  return (
    <span className="flex gap-[3px]" aria-hidden>
      {track(step).map((s) => (
        <i
          key={s.step}
          className="h-1.5 w-3.5 rounded-full bg-border"
          style={{
            ...(s.state && { background: partyColor(s.party) }),
            ...(s.state === "now" && {
              boxShadow: `0 0 0 2px var(--card), 0 0 0 3px ${partyColor(s.party)}`,
            }),
          }}
        />
      ))}
    </span>
  );
}

/** Three lanes, one per party, one dot per act and index; the step the entry is at is ringed. */
export function Lanes({ events, row }: { events: IndexEvent[]; row: RegisterRow }) {
  const t = useT();
  const dots = lanes(events, row);
  const indexOf = (i: string | null) => i ?? t("register.nextIndex");
  return (
    <div className="overflow-x-auto rounded-xl border px-4 pt-3 pb-2">
      <div
        className="grid items-center"
        style={{
          gridTemplateColumns: `7.5rem repeat(${dots.length}, minmax(2.5rem, 1fr))`,
          minWidth: `calc(7.5rem + ${dots.length} * 2.5rem)`,
        }}
      >
        <span />
        {dots.map((d, i) => {
          const first = i === 0 || dots[i - 1]?.index !== d.index;
          return (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: the dots are a fixed sequence
              key={i}
              className={cn(
                "pb-1.5 pl-1 text-[0.8125rem] font-semibold whitespace-nowrap",
                first && "border-l",
              )}
            >
              {first &&
                (d.index
                  ? `${t("register.columns.index")} ${d.index}`
                  : t("register.nextIndexHeading"))}
            </span>
          );
        })}
        {(["design_office", "us", "project_manager"] as const).map((party) => (
          <Fragment key={party}>
            <span>
              <PartyChip party={party} />
            </span>
            {dots.map((d, i) => {
              const first = i === 0 || dots[i - 1]?.index !== d.index;
              return (
                <span
                  // biome-ignore lint/suspicious/noArrayIndexKey: the dots are a fixed sequence
                  key={i}
                  className={cn(
                    "relative grid h-10 place-items-center before:absolute before:inset-x-0 before:top-1/2 before:border-t before:border-dashed",
                    first && "border-l",
                  )}
                >
                  {d.party === party && (
                    <span
                      role="img"
                      aria-label={[indexOf(d.index), t(actLabel(d.act)), d.date, d.reason]
                        .filter(Boolean)
                        .join(" · ")}
                      title={[t(actLabel(d.act)), d.date, d.reason].filter(Boolean).join(" · ")}
                      className={cn(
                        "relative rounded-full",
                        d.state === "now" ? "size-5" : "size-3.5",
                      )}
                      style={{
                        background: partyColor(party),
                        ...(d.state === "now" && {
                          boxShadow: `0 0 0 3px var(--card), 0 0 0 5px ${partyColor(party)}`,
                        }),
                      }}
                    />
                  )}
                </span>
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}

/** The steps of the current index, each with its party, its date, and the one action due. */
export function Timeline({
  events,
  row,
  action,
}: {
  events: IndexEvent[];
  row: RegisterRow;
  action: ReactNode;
}) {
  const t = useT();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short", timeZone: "UTC" });
  const index = row.nextIndex ? null : row.index;
  const acts = currentActs(events, index);
  return (
    <section className="rounded-xl border px-5 py-4">
      <h3 className="mb-2 font-semibold">
        {index ? `${t("register.columns.index")} ${index}` : t("register.nextIndex")}
      </h3>
      <ol>
        {track(row.step).map((s, i, all) => {
          const done = s.state === "done";
          const now = s.state === "now";
          const act = done ? acts.date[s.step] : undefined;
          const returned = now && s.step === "drafting" ? acts.returned : undefined;
          return (
            <li
              key={s.step}
              aria-current={now ? "step" : undefined}
              className="relative grid grid-cols-[1.375rem_minmax(0,1fr)_auto] items-center gap-3 py-2.5"
            >
              {i < all.length - 1 && (
                <span className="absolute top-9 -bottom-3 left-[10px] border-l-2" aria-hidden />
              )}
              <span
                className={cn(
                  "relative grid size-[1.375rem] place-items-center rounded-full text-white",
                  !s.state && "border-2 border-dashed bg-card",
                )}
                style={{
                  ...(s.state && { background: partyColor(s.party) }),
                  ...(!s.state && { borderColor: partyColor(s.party) }),
                  ...(now && {
                    boxShadow: `0 0 0 3px var(--card), 0 0 0 5px ${partyColor(s.party)}`,
                  }),
                }}
                aria-hidden
              >
                {done && <Check className="size-3.5" />}
              </span>
              <span className="flex flex-col gap-1">
                <b className={now ? "font-bold" : "font-semibold"}>
                  {t(`register.steps.${now && row.step === "code" ? "code" : s.step}`)}
                </b>
                <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <PartyChip party={s.party} />
                  {act && date.format(new Date(act.occurred_on ?? act.created_at))}
                  {returned &&
                    `${t(`register.events.${returned.kind}`)} · ${returned.reason ?? ""}`}
                </span>
              </span>
              {now && action}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
