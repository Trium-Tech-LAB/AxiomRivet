import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Refusal } from "@/components/register/RegisterParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import {
  type Applied,
  basisOf,
  CALIBRATED,
  type Calibrated,
  DurationTable,
  KINDS,
  type Kind,
  RESOLVED,
  type Resolved,
  type ResolvedValue,
} from "@/lib/register/calibration";
import { DURATIONS } from "@/lib/register/rank";
import type { getRegister } from "@/lib/register/register";
import {
  getObservations,
  setCalibrationSetting,
  setDurationOverride,
  setProjectDuration,
} from "@/lib/register/steering";
import { selectClass } from "@/lib/utils";

// R40: the durations calibrated from the project's history (decision D8), with their basis, the
// observations behind them, the values people entered or overrode, and the window K and minimum M.

type Register = Awaited<ReturnType<typeof getRegister>>;
type Entry = NonNullable<Register["entry"]>;
type Translate = ReturnType<typeof useT>;

const NO_PACKAGE = "none";

/** "14 d" or "2 cycles", or "none". */
export function durationValue(t: Translate, duration: Resolved, value: number | null) {
  if (value === null) return t("register.calibration.noValue");
  return duration === "review_cycles"
    ? t.plural("register.calibration.cycles", value)
    : t("register.calibration.days", { value });
}

export function appliedLabel(t: Translate, duration: Resolved, applied: Applied) {
  if (applied.value === null) return t("register.calibration.noValue");
  return `${durationValue(t, duration, applied.value)} (${t(`register.calibration.levels.${applied.level}`)})`;
}

/** The basis of one value, in words: "median of 6 of 8 completed...". */
export function basisText(t: Translate, row: ResolvedValue) {
  const b = basisOf(row);
  const extra = (open: number, excluded: number) =>
    [
      open > 0 ? t.plural("register.calibration.basis.open", open) : "",
      excluded > 0 ? t.plural("register.calibration.basis.excluded", excluded) : "",
    ]
      .filter(Boolean)
      .map((s) => ` ${s}`)
      .join("");
  switch (b.kind) {
    case "override":
      return t("register.calibration.basis.override", {
        reason: b.reason,
        calibrated:
          b.calibrated === null
            ? t("register.calibration.noValue")
            : durationValue(t, row.duration, b.calibrated),
      });
    case "scope":
      return (
        t("register.calibration.basis.scope", { n: b.n, total: b.total, k: row.windowK }) +
        extra(b.open, b.excluded)
      );
    case "kind":
      return (
        t("register.calibration.basis.kind", {
          n: b.n,
          total: b.total,
          m: row.minimumM,
          scope: row.total ?? 0,
        }) + extra(b.open, b.excluded)
      );
    case "computed":
      return t("register.calibration.basis.computed", {
        cycles: b.cycles,
        review: b.review,
        reply: b.reply,
      });
    case "entered":
      return t("register.calibration.basis.entered", { m: b.m, scope: b.kindTotal });
    case "contract":
      return t("register.calibration.basis.contract", {
        m: b.m,
        scope: b.kindTotal,
        passage: b.passage ?? "",
      });
    case "none":
      return t("register.calibration.basis.none", { m: b.m, scope: b.kindTotal });
  }
}

export function CalibrationPanel({
  projectId,
  calibration,
  workPackages,
  canManage,
}: {
  projectId: string;
  calibration: Register["calibration"];
  workPackages: Register["workPackages"];
  canManage: boolean;
}) {
  const t = useT();
  const id = useId();
  const [scope, setScope] = useState<string>(workPackages[0]?.id ?? NO_PACKAGE);
  const [open, setOpen] = useState<{ kind: Kind; duration: Resolved } | null>(null);
  const table = new DurationTable(calibration.rows);
  const wp = scope === NO_PACKAGE ? null : scope;
  const first = calibration.rows[0];
  return (
    <details className="rounded-md border p-3 text-sm" data-testid="calibration">
      <summary className="w-fit cursor-pointer font-medium">
        {t("register.calibration.title")}
        <span className="ml-2 font-normal text-muted-foreground">
          {calibration.validated
            ? t("register.calibration.computedAt", { at: calibration.computedAt.slice(0, 10) })
            : t("register.calibration.indicative")}
        </span>
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        {t("register.calibration.intro", {
          k: first?.windowK ?? 10,
          m: first?.minimumM ?? 5,
        })}
      </p>
      <div className="mt-3 flex flex-col gap-1">
        <Label htmlFor={`${id}-scope`}>{t("register.calibration.workPackage")}</Label>
        <select
          id={`${id}-scope`}
          className={`${selectClass} w-fit`}
          value={scope}
          onChange={(e) => {
            setScope(e.target.value);
            setOpen(null);
          }}
        >
          {workPackages.map((w) => (
            <option key={w.id} value={w.id}>
              {w.code}
            </option>
          ))}
          <option value={NO_PACKAGE}>{t("register.calibration.common")}</option>
        </select>
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-sm" data-testid="calibration-table">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="py-1 pr-3 font-medium">{t("register.calibration.kind")}</th>
              {RESOLVED.map((d) => (
                <th key={d} className="py-1 pr-3 font-medium">
                  {t(`register.durations.${d}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {KINDS.map((kind) => (
              <tr key={kind} className="border-b align-top">
                <th className="py-1 pr-3 font-normal">{t(`register.kinds.${kind}`)}</th>
                {RESOLVED.map((d) => {
                  const row = table.get(wp, kind, d);
                  const selected = open?.kind === kind && open.duration === d;
                  return (
                    <td key={d} className="py-1 pr-3">
                      <button
                        type="button"
                        className="text-left underline-offset-2 hover:underline"
                        aria-expanded={selected}
                        aria-label={`${t(`register.kinds.${kind}`)}, ${t(`register.durations.${d}`)}`}
                        onClick={() => setOpen(selected ? null : { kind, duration: d })}
                      >
                        {row ? durationValue(t, d, row.value) : t("register.calibration.noValue")}
                        <span className="block text-xs text-muted-foreground">
                          {t(`register.calibration.levels.${row?.level ?? "none"}`)}
                        </span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && (
        <ScopeDetail
          key={`${scope}|${open.kind}|${open.duration}`}
          projectId={projectId}
          row={table.get(wp, open.kind, open.duration)}
          workPackageId={wp}
          kind={open.kind}
          duration={open.duration}
          canManage={canManage}
        />
      )}
      <EnteredValues projectId={projectId} rows={calibration.rows} canManage={canManage} />
      {canManage && (
        <WindowForm projectId={projectId} k={first?.windowK ?? 10} m={first?.minimumM ?? 5} />
      )}
    </details>
  );
}

function ScopeDetail({
  projectId,
  row,
  workPackageId,
  kind,
  duration,
  canManage,
}: {
  projectId: string;
  row: ResolvedValue | null;
  workPackageId: string | null;
  kind: Kind;
  duration: Resolved;
  canManage: boolean;
}) {
  const t = useT();
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-md bg-muted/40 p-3" data-testid="basis">
      <p>
        <span className="font-medium">
          {t(`register.kinds.${kind}`)} · {t(`register.durations.${duration}`)}:{" "}
          {row ? durationValue(t, duration, row.value) : t("register.calibration.noValue")}
        </span>{" "}
        {row && basisText(t, row)}
      </p>
      {row && ["scope", "kind", "computed"].includes(row.level) && (
        <FeedbackButton
          computed={{
            kind: "duration_value",
            anchorId: projectId,
            locator: { duration, kind, work_package_id: workPackageId },
          }}
        />
      )}
      {(CALIBRATED as readonly string[]).includes(duration) && row && (
        <Observations
          projectId={projectId}
          duration={duration as Calibrated}
          kind={kind}
          workPackageId={workPackageId}
          allPackages={row.level === "kind" || row.calibratedLevel === "kind"}
          visibleOf={row.calibratedLevel === "kind" ? row.kindTotal : row.total}
        />
      )}
      {canManage && (
        <OverrideForm
          projectId={projectId}
          duration={duration}
          scope={{ workPackageId, kind, entryId: null }}
          current={row?.level === "override"}
        />
      )}
    </div>
  );
}

function Observations({
  projectId,
  duration,
  kind,
  workPackageId,
  allPackages,
  visibleOf,
}: {
  projectId: string;
  duration: Calibrated;
  kind: Kind;
  workPackageId: string | null;
  allPackages: boolean;
  visibleOf: number | null;
}) {
  const t = useT();
  const read = useServerFn(getObservations);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof read>> | null>(null);
  if (rows === null)
    return (
      <Button
        variant="outline"
        size="sm"
        className="w-fit"
        onClick={async () =>
          setRows(await read({ data: { projectId, duration, kind, workPackageId, allPackages } }))
        }
      >
        {t("register.calibration.showObservations")}
      </Button>
    );
  const completed = rows.filter((o) => o.completed).length;
  return (
    <div className="flex flex-col gap-1" data-testid="observations">
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t("register.calibration.noObservations")}</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {rows.map((o) => (
            <li key={`${o.entryId}|${o.startOn}|${o.completed}`}>
              <Link
                to="/projects/$projectId/register"
                params={{ projectId }}
                search={{ entry: o.entryId }}
                className="underline-offset-2 hover:underline"
              >
                {o.code}
              </Link>{" "}
              {t(
                o.completed
                  ? "register.calibration.observation"
                  : "register.calibration.openObservation",
                {
                  start: o.startOn,
                  end: o.endOn ?? "",
                  value: durationValue(t, duration, o.value),
                },
              )}
              {o.excluded && ` · ${t("register.calibration.excludedOne")}`}
            </li>
          ))}
        </ul>
      )}
      {visibleOf !== null && visibleOf > completed && (
        <p className="text-xs text-muted-foreground">
          {t.plural("register.calibration.hiddenObservations", visibleOf - completed)}
        </p>
      )}
    </div>
  );
}

function OverrideForm({
  projectId,
  duration,
  scope,
  current,
}: {
  projectId: string;
  duration: Resolved;
  scope: { workPackageId: string | null; kind: Kind | null; entryId: string | null };
  current: boolean;
}) {
  const t = useT();
  const id = useId();
  const save = useServerFn(setDurationOverride);
  const { run, error, pending } = useAction();
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const submit = (v: number | null) =>
    run(() => save({ data: { projectId, duration, value: v, reason, ...scope } })).then((ok) => {
      if (!ok) return;
      setValue("");
      setReason("");
    });
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (value !== "") void submit(Number(value));
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-value`}>
          {duration === "review_cycles"
            ? t("register.calibration.overrideCycles")
            : t("register.calibration.overrideDays")}
        </Label>
        <Input
          id={`${id}-value`}
          type="number"
          min={0}
          max={365}
          className="w-28"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-reason`}>{t("register.calibration.reason")}</Label>
        <Input
          id={`${id}-reason`}
          required
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <Button variant="outline" size="sm" disabled={pending || value === ""}>
        {t("register.calibration.override")}
      </Button>
      {current && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending || reason.trim() === ""}
          onClick={() => void submit(null)}
        >
          {t("register.calibration.withdrawOverride")}
        </Button>
      )}
      <Refusal error={error} />
    </form>
  );
}

/** R39's entered values, with R40's citation of the contract. */
function EnteredValues({
  projectId,
  rows,
  canManage,
}: {
  projectId: string;
  rows: ResolvedValue[];
  canManage: boolean;
}) {
  const t = useT();
  const id = useId();
  const save = useServerFn(setProjectDuration);
  const { run, error, pending } = useAction();
  const entered = (d: (typeof DURATIONS)[number]) => rows.find((r) => r.duration === d) ?? null;
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(DURATIONS.map((d) => [d, entered(d)?.enteredDays?.toString() ?? ""])),
  );
  const [passages, setPassages] = useState<Record<string, string>>(
    Object.fromEntries(DURATIONS.map((d) => [d, entered(d)?.enteredPassage ?? ""])),
  );
  return (
    <div className="mt-4 flex flex-col gap-2" data-testid="durations">
      <h4 className="font-medium">{t("register.durations_.title")}</h4>
      <p className="text-xs text-muted-foreground">{t("register.durations_.intro")}</p>
      <ul className="flex flex-col gap-1" data-testid="entered">
        {DURATIONS.map((d) => {
          const e = entered(d);
          return (
            <li key={d}>
              {t(`register.durations.${d}`)}:{" "}
              {e?.enteredDays == null
                ? t("register.durations_.notEntered")
                : durationValue(t, d, e.enteredDays)}
              {e?.enteredSource === "contract" && e.enteredPassage && (
                <span className="text-muted-foreground">
                  {" "}
                  · {t("register.durations_.cited", { passage: e.enteredPassage })}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {canManage && (
        <form
          className="flex flex-col gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            for (const d of DURATIONS) {
              const days = values[d] === "" ? null : Number(values[d]);
              const passage = passages[d]?.trim() ?? "";
              const was = entered(d);
              if (days === (was?.enteredDays ?? null) && passage === (was?.enteredPassage ?? ""))
                continue;
              if (
                !(await run(() =>
                  save({
                    data: { projectId, duration: d, days, ...(passage && { passage }) },
                  }),
                ))
              )
                return;
            }
          }}
        >
          {DURATIONS.map((d) => (
            <div key={d} className="flex flex-wrap items-end gap-2">
              <div className="flex flex-col gap-1">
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
              <div className="flex min-w-64 flex-1 flex-col gap-1">
                <Label htmlFor={`${id}-${d}-passage`}>{t("register.durations_.passage")}</Label>
                <Input
                  id={`${id}-${d}-passage`}
                  maxLength={2000}
                  value={passages[d] ?? ""}
                  onChange={(e) => setPassages({ ...passages, [d]: e.target.value })}
                />
              </div>
            </div>
          ))}
          <Button variant="outline" size="sm" className="w-fit" disabled={pending}>
            {t("register.durations_.save")}
          </Button>
        </form>
      )}
      <Refusal error={error} />
    </div>
  );
}

function WindowForm({ projectId, k, m }: { projectId: string; k: number; m: number }) {
  const t = useT();
  const id = useId();
  const save = useServerFn(setCalibrationSetting);
  const { run, error, pending } = useAction();
  const [window, setWindow] = useState({ k: String(k), m: String(m) });
  return (
    <form
      className="mt-4 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() =>
          save({
            data: { projectId, windowK: Number(window.k), minimumM: Number(window.m) },
          }),
        );
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-k`}>{t("register.calibration.windowK")}</Label>
        <Input
          id={`${id}-k`}
          type="number"
          min={3}
          max={50}
          className="w-24"
          value={window.k}
          onChange={(e) => setWindow({ ...window, k: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-m`}>{t("register.calibration.minimumM")}</Label>
        <Input
          id={`${id}-m`}
          type="number"
          min={1}
          max={50}
          className="w-24"
          value={window.m}
          onChange={(e) => setWindow({ ...window, m: e.target.value })}
        />
      </div>
      <Button variant="outline" size="sm" disabled={pending}>
        {t("register.calibration.saveWindow")}
      </Button>
      <Refusal error={error} />
    </form>
  );
}

/** One document's values, and its own overrides (whoever may set its needed-by date). */
export function EntryDurations({
  projectId,
  entry,
  canWrite,
}: {
  projectId: string;
  entry: Entry;
  canWrite: boolean;
}) {
  const t = useT();
  const id = useId();
  const [duration, setDuration] = useState<Resolved>("client_review");
  const { applied, own } = entry.durations;
  return (
    <div className="flex flex-col gap-1" data-testid="entry-durations">
      <h4 className="font-medium">
        {t("register.calibration.entryTitle")}
        {!entry.durations.validated && (
          <span className="ml-2 font-normal text-muted-foreground">
            {t("register.calibration.indicative")}
          </span>
        )}
      </h4>
      <ul className="flex flex-col gap-0.5">
        {RESOLVED.map((d) => {
          const mine = own.find((o) => o.duration === d && o.value !== null);
          return (
            <li key={d}>
              {t(`register.durations.${d}`)}: {appliedLabel(t, d, applied[d])}
              {mine && <span className="text-muted-foreground"> · {mine.reason}</span>}
            </li>
          );
        })}
      </ul>
      {canWrite && (
        <details className="text-xs">
          <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
            {t("register.calibration.entryOverride")}
          </summary>
          <div className="mt-1 flex flex-col gap-1">
            <Label htmlFor={`${id}-duration`}>{t("register.calibration.duration")}</Label>
            <select
              id={`${id}-duration`}
              className={`${selectClass} w-fit`}
              value={duration}
              onChange={(e) => setDuration(e.target.value as Resolved)}
            >
              {RESOLVED.map((d) => (
                <option key={d} value={d}>
                  {t(`register.durations.${d}` as MessageKey)}
                </option>
              ))}
            </select>
            <OverrideForm
              key={duration}
              projectId={projectId}
              duration={duration}
              scope={{ workPackageId: null, kind: null, entryId: entry.row.entryId }}
              current={own.some((o) => o.duration === duration && o.value !== null)}
            />
          </div>
        </details>
      )}
    </div>
  );
}
