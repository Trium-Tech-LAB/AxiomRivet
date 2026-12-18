import { useHydrated } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useLocale, useT } from "@/i18n";
import type { Level } from "@/lib/register/calibration";
import { durationSource, SUPPLY_LISTS } from "@/lib/supplies/build";
import {
  recordSupply,
  type SuppliesRead,
  type Supply,
  type SupplyRefusal,
} from "@/lib/supplies/supplies";

// R98: long-lead supplies on the equipment list. Three dates and a number of weeks per piece of
// equipment; the two derived days and the two lists come from the server.

const refusalKey = (error: SupplyRefusal): MessageKey => `supplies.errors.${error}`;

function useDay() {
  const format = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short", timeZone: "UTC" });
  return (day: string) => format.format(new Date(`${day}T00:00:00Z`));
}

/** A duration of the latest day to send and where it comes from, or that none is set. */
function useDuration() {
  const t = useT();
  return (days: number, level: Level) => {
    const source = durationSource(level);
    return source
      ? `${t.plural("supplies.days", days)}, ${t(`lateReturns.sources.${source}`)}`
      : t("supplies.noDuration");
  };
}

/** The two derived days of a supply, with the durations used and their sources. */
export function SupplyDays({ supply: s }: { supply: Supply }) {
  const t = useT();
  const day = useDay();
  const duration = useDuration();
  const send = s.latestSend;
  return (
    <span className="flex flex-col text-muted-foreground" data-testid="supply-days">
      <span>
        {t("supplies.latestOrder", {
          date: day(s.latestOrderOn),
          needed: day(s.neededOn),
          weeks: t.plural("supplies.weeks", s.leadWeeks),
        })}
      </span>
      <span>
        {t("supplies.latestSend", {
          date: day(send.on),
          review: duration(send.reviewDays, send.reviewLevel),
          margin: duration(send.marginDays, send.marginLevel),
        })}
        {send.indicative && ` · ${t("lateReturns.indicative")}`}
      </span>
    </span>
  );
}

/** The two lists of the equipment screen. */
export function SupplyLists({
  read,
  packageCode,
}: {
  read: SuppliesRead;
  packageCode: (id: string) => string;
}) {
  const t = useT();
  return (
    <section aria-label={t("supplies.title")} className="flex flex-col gap-3 text-sm">
      <h2 className="text-lg font-semibold">{t("supplies.title")}</h2>
      <p className="max-w-3xl text-muted-foreground">{t("supplies.intro")}</p>
      {SUPPLY_LISTS.map((list) => (
        <section
          key={list}
          aria-label={t(`supplies.lists.${list}`)}
          className="flex flex-col gap-1"
          data-testid={`supplies-${list}`}
        >
          <h3 className="font-medium">
            {list === "to_order_soon"
              ? t.plural("supplies.lists.to_order_soon_days", read.dueSoonDays)
              : t(`supplies.lists.${list}`)}{" "}
            ({read.lists[list].length})
          </h3>
          {read.lists[list].length === 0 ? (
            <p className="text-muted-foreground">{t("supplies.none")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {read.lists[list].map((s) => (
                <li key={s.equipmentId} className="flex flex-col">
                  <a href={`#item-${s.equipmentId}`} className="text-link hover:underline">
                    {s.tag} {s.designation} &middot; {packageCode(s.workPackageId)}
                  </a>
                  <span className="text-muted-foreground">
                    {s.datasheet
                      ? t(s.datasheet.approved ? "supplies.approved" : "supplies.notApproved", {
                          code: s.datasheet.code,
                        })
                      : t(s.datasheetHidden ? "supplies.datasheetHidden" : "supplies.noDatasheet")}
                  </span>
                  <SupplyDays supply={s} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </section>
  );
}

/** The supply in force of one line, and the form that records a new one. */
export function SupplyCell({
  equipmentId,
  tag,
  supply,
  canWrite,
}: {
  equipmentId: string;
  tag: string;
  supply: Supply | undefined;
  canWrite: boolean;
}) {
  const t = useT();
  const day = useDay();
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-1" data-testid="supply-cell" data-tour="supplyCell">
      {supply ? (
        <>
          <span>
            {t("supplies.recorded", {
              needed: day(supply.neededOn),
              weeks: t.plural("supplies.weeks", supply.leadWeeks),
            })}
            {" · "}
            {supply.orderedOn
              ? t("supplies.orderedOn", { date: day(supply.orderedOn) })
              : t("supplies.notOrdered")}
          </span>
          <SupplyDays supply={supply} />
        </>
      ) : (
        <span className="text-muted-foreground">{t("supplies.noSupply")}</span>
      )}
      {canWrite && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={!hydrated}
          onClick={() => setOpen(!open)}
        >
          {t("supplies.form.open")}
        </Button>
      )}
      {open && (
        <SupplyForm
          equipmentId={equipmentId}
          tag={tag}
          supply={supply}
          onDone={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function SupplyForm({
  equipmentId,
  tag,
  supply,
  onDone,
}: {
  equipmentId: string;
  tag: string;
  supply: Supply | undefined;
  onDone: () => void;
}) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction(refusalKey);
  return (
    <form
      aria-label={t("supplies.form.title", { tag })}
      className="flex flex-wrap items-end gap-2 rounded-lg border p-2"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void act(() =>
          recordSupply({
            data: {
              equipmentId,
              neededOn: String(form.get("needed") ?? ""),
              leadWeeks: Number(form.get("weeks")),
              orderedOn: String(form.get("ordered") ?? "") || null,
            },
          }),
        ).then((done) => done.ok && onDone());
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-needed`}>{t("supplies.form.neededOn")}</Label>
        <Input
          id={`${id}-needed`}
          name="needed"
          type="date"
          required
          defaultValue={supply?.neededOn}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-weeks`}>{t("supplies.form.leadWeeks")}</Label>
        <Input
          id={`${id}-weeks`}
          name="weeks"
          type="number"
          min={1}
          max={260}
          step={1}
          required
          defaultValue={supply?.leadWeeks}
          className="w-24"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-ordered`}>{t("supplies.form.orderedOn")}</Label>
        <Input
          id={`${id}-ordered`}
          name="ordered"
          type="date"
          defaultValue={supply?.orderedOn ?? undefined}
        />
      </div>
      <Button type="submit" size="sm" disabled={busy}>
        {t("supplies.form.save")}
      </Button>
      {errorAlert}
    </form>
  );
}
