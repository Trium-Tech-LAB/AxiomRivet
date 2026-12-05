import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Refusal, useAction } from "@/components/register/RegisterParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { DURATIONS, type Durations, NEEDS, type RegisterRow } from "@/lib/register/rank";
import type { getRegister } from "@/lib/register/register";
import {
  addPrerequisite,
  setNeededBy,
  setProjectDuration,
  withdrawPrerequisite,
} from "@/lib/register/steering";

// R39: the needed-by date of a document, what waits on it, and the project's delays (decision
// D7, criteria 2 and 3).

type Register = Awaited<ReturnType<typeof getRegister>>;
type Entry = NonNullable<Register["entry"]>;
type End = Entry["prerequisites"]["waitsOn"][number];

const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";

export function SteeringPanel({
  entry,
  rows,
  canWrite,
  today,
}: {
  entry: Entry;
  rows: RegisterRow[];
  canWrite: boolean;
  today: string;
}) {
  const t = useT();
  const id = useId();
  const setDate = useServerFn(setNeededBy);
  const add = useServerFn(addPrerequisite);
  const { run, error, pending } = useAction();
  const { row, neededBy, prerequisites } = entry;
  const [date, setDateValue] = useState({ on: "", need: "site", note: "" });
  const [waitsOn, setWaitsOn] = useState("");
  const latest = row.latestSubmit;
  const open = row.waiting.openEntries + row.waiting.openItems;
  return (
    <section
      aria-label={t("register.steering.title")}
      className="flex flex-col gap-3 rounded-md border p-4 text-sm"
      data-testid="steering"
    >
      <h3 className="font-medium">{t("register.steering.title")}</h3>
      <p className="text-xs text-muted-foreground">{t("register.steering.intro")}</p>
      <div data-testid="needed-by">
        {row.neededOn ? (
          <>
            {t("register.steering.neededBy")} {row.neededOn}
            {row.neededNeed && ` · ${t(`register.steering.needs.${row.neededNeed}`)}`}
            {neededBy && (
              <span className="text-muted-foreground">
                {" "}
                · {t(`register.steering.sources.${neededBy.source}`)}
              </span>
            )}
            {neededBy?.note && <span className="text-muted-foreground"> · {neededBy.note}</span>}
          </>
        ) : (
          <span className="text-muted-foreground">{t("register.steering.none")}</span>
        )}
      </div>
      {latest && (
        <div data-testid="latest-submit">
          {t("register.steering.latest", { date: latest.on })}
          {latest.on < today && ` · ${t("register.steering.past")}`}
        </div>
      )}
      {canWrite && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() =>
              setDate({
                data: {
                  entryId: row.entryId,
                  neededOn: date.on || null,
                  need: date.on ? (date.need as (typeof NEEDS)[number]) : null,
                  note: date.note,
                },
              }),
            );
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-needed`}>{t("register.steering.neededBy")}</Label>
            <Input
              id={`${id}-needed`}
              type="date"
              value={date.on}
              onChange={(e) => setDateValue({ ...date, on: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-need`}>{t("register.steering.need")}</Label>
            <select
              id={`${id}-need`}
              className={selectClass}
              value={date.need}
              onChange={(e) => setDateValue({ ...date, need: e.target.value })}
            >
              {NEEDS.map((n) => (
                <option key={n} value={n}>
                  {t(`register.steering.needs.${n}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-note`}>{t("register.steering.note")}</Label>
            <Input
              id={`${id}-note`}
              maxLength={500}
              value={date.note}
              onChange={(e) => setDateValue({ ...date, note: e.target.value })}
            />
          </div>
          <Button variant="outline" size="sm" disabled={pending}>
            {date.on ? t("register.steering.save") : t("register.steering.clear")}
          </Button>
        </form>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <h4 className="font-medium">{t("register.steering.waitsOn")}</h4>
          {prerequisites.waitsOn.length === 0 ? (
            <p className="text-muted-foreground">{t("register.steering.noneWaitsOn")}</p>
          ) : (
            <ul className="flex flex-col gap-1" data-testid="waits-on">
              {prerequisites.waitsOn.map((p) => (
                <EndLine key={p.id} end={p} canWrite={canWrite} />
              ))}
            </ul>
          )}
          {canWrite && (
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (waitsOn)
                  void run(() =>
                    add({
                      data: {
                        prerequisiteEntryId: waitsOn,
                        waitingEntryId: row.entryId,
                        waitingItemId: null,
                      },
                    }),
                  ).then((ok) => ok && setWaitsOn(""));
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-waits`}>{t("register.steering.add")}</Label>
                <select
                  id={`${id}-waits`}
                  className={selectClass}
                  value={waitsOn}
                  onChange={(e) => setWaitsOn(e.target.value)}
                >
                  <option value="" />
                  {rows
                    .filter((r) => r.entryId !== row.entryId)
                    .map((r) => (
                      <option key={r.entryId} value={r.entryId}>
                        {r.code} {r.title}
                      </option>
                    ))}
                </select>
              </div>
              <Button variant="outline" size="sm" disabled={pending || !waitsOn}>
                {t("register.steering.addButton")}
              </Button>
            </form>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <h4 className="font-medium">{t("register.steering.waitedBy")}</h4>
          {row.waiting.recorded > 0 && (
            <p data-testid="waiting-counts">
              {t("register.steering.counts", { open, recorded: row.waiting.recorded })}
              {row.waiting.hidden > 0 &&
                ` ${t.plural("register.steering.hidden", row.waiting.hidden)}`}
            </p>
          )}
          {prerequisites.waitedBy.length === 0 ? (
            <p className="text-muted-foreground">{t("register.steering.noneWaitedBy")}</p>
          ) : (
            <ul className="flex flex-col gap-1" data-testid="waited-by">
              {prerequisites.waitedBy.map((p) => (
                <EndLine key={p.id} end={p} canWrite={canWrite} />
              ))}
            </ul>
          )}
        </div>
      </div>
      <Refusal error={error} />
    </section>
  );
}

function EndLine({ end, canWrite }: { end: End; canWrite: boolean }) {
  const t = useT();
  const id = useId();
  const withdraw = useServerFn(withdrawPrerequisite);
  const { run, error, pending } = useAction();
  const [reason, setReason] = useState("");
  return (
    <li className="flex flex-col gap-1">
      <span>
        {end.kind === "item" && (
          <span className="text-muted-foreground">{t("register.steering.item")}: </span>
        )}
        {end.label}
        <span className="text-muted-foreground">
          {" "}
          · {t(`register.steering.sources.${end.origin}`)}
        </span>
      </span>
      {canWrite && (
        <details className="text-xs">
          <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
            {t("register.steering.withdraw")}
          </summary>
          <form
            className="mt-1 flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => withdraw({ data: { prerequisiteId: end.id, reason } }));
            }}
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-reason`}>{t("register.steering.withdrawReason")}</Label>
              <Input
                id={`${id}-reason`}
                required
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <Button variant="outline" size="sm" disabled={pending}>
              {t("register.steering.withdraw")}
            </Button>
          </form>
          <Refusal error={error} />
        </details>
      )}
    </li>
  );
}

/** The project's review delay and resubmission margin: read by all, set by a full account. */
export function DurationsPanel({
  projectId,
  durations,
  canWrite,
}: {
  projectId: string;
  durations: Durations;
  canWrite: boolean;
}) {
  const t = useT();
  const id = useId();
  const save = useServerFn(setProjectDuration);
  const { run, error, pending } = useAction();
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(DURATIONS.map((d) => [d, durations[d]?.toString() ?? ""])),
  );
  return (
    <details className="rounded-md border p-3 text-sm" data-testid="durations">
      <summary className="w-fit cursor-pointer font-medium">
        {t("register.durations_.title")}
        <span className="ml-2 font-normal text-muted-foreground">
          {DURATIONS.map(
            (d) =>
              `${t(`register.durations.${d}`)}: ${durations[d] ?? t("register.durations_.notEntered")}`,
          ).join(" · ")}
        </span>
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">{t("register.durations_.intro")}</p>
      {canWrite && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            for (const d of DURATIONS) {
              const days = values[d] === "" ? null : Number(values[d]);
              if (days === (durations[d] ?? null)) continue;
              if (!(await run(() => save({ data: { projectId, duration: d, days } })))) return;
            }
          }}
        >
          {DURATIONS.map((d) => (
            <div key={d} className="flex flex-col gap-1">
              <Label htmlFor={`${id}-${d}`}>{t(`register.durations_.${d}`)}</Label>
              <Input
                id={`${id}-${d}`}
                type="number"
                min={0}
                max={365}
                className="w-28"
                value={values[d] ?? ""}
                onChange={(e) => setValues({ ...values, [d]: e.target.value })}
              />
            </div>
          ))}
          <Button variant="outline" size="sm" disabled={pending}>
            {t("register.durations_.save")}
          </Button>
        </form>
      )}
      <Refusal error={error} />
    </details>
  );
}
