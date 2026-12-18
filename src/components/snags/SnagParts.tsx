// R104: the parts of a snag the complete and the simple screens share (docs/UI-SIMPLE.md): a
// snag's card with its state and assignment, and the latest list with the write back of the states.
import { useHydrated } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useLocale, useT } from "@/i18n";
import {
  assignSnagFn,
  type getSnags,
  recordSnagStateFn,
  type SnagRefusal,
  writeBackSnagsFn,
} from "@/lib/snags/snags";
import type { SnagRow } from "@/lib/snags/snags.server";
import { overdue, SNAG_NEXT } from "@/lib/snags/state";
import { selectClass } from "@/lib/utils";

export type SnagsLoaded = Awaited<ReturnType<typeof getSnags>>;
type Loaded = SnagsLoaded;

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function download(fileName: string, base64: string) {
  const url = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: XLSX_TYPE }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/** A calendar day as written, or the Paris day of an instant, as every date of the view. */
export function useDay() {
  const locale = useLocale();
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" });
  const instant = new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeZone: "Europe/Paris",
  });
  return (iso: string) =>
    iso.length === 10 ? day.format(new Date(`${iso}T00:00:00Z`)) : instant.format(new Date(iso));
}

export const refusalKey = (e: SnagRefusal): MessageKey => `snags.errors.${e}`;

export function SnagCard({ snag, loaded }: { snag: SnagRow; loaded: Loaded }) {
  const t = useT();
  const day = useDay();
  const pkg = loaded.packages.find((w) => w.id === snag.workPackageId);
  const assignee = loaded.people.find((p) => p.id === snag.assigneeId);
  const late = overdue(snag, loaded.today);
  return (
    <article
      id={`item-${snag.id}`}
      className="flex flex-col gap-2 rounded-xl border px-5 py-4"
      data-testid="snag"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-semibold">{snag.reference}</span>
        <Badge variant="secondary" data-testid="snag-state">
          {snag.statedOn
            ? t("snags.stateOn", {
                state: t(`snags.states.${snag.state}`),
                date: day(snag.statedOn),
              })
            : t(`snags.states.${snag.state}`)}
        </Badge>
        {late && <Badge variant="destructive">{t("snags.overdue")}</Badge>}
        {!snag.inLatestList && <Badge variant="outline">{t("snags.absent")}</Badge>}
      </div>
      <p className="text-sm whitespace-pre-wrap">{snag.description}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        {snag.location && (
          <>
            <dt className="text-muted-foreground">{t("snags.location")}</dt>
            <dd>{snag.location}</dd>
          </>
        )}
        <dt className="text-muted-foreground">{t("snags.workPackage")}</dt>
        <dd>
          {pkg
            ? `${pkg.code} ${pkg.name}`
            : snag.importedWorkPackage && !snag.workPackageId
              ? t("snags.notMatched", { text: snag.importedWorkPackage })
              : t("snags.noPackage")}
        </dd>
        <dt className="text-muted-foreground">{t("snags.due")}</dt>
        <dd>
          {snag.dueOn ? day(snag.dueOn) : "—"}
          {snag.importedDue && snag.importedDue !== snag.dueOn && (
            <span className="ml-2 text-muted-foreground">
              {t("snags.asWritten", { text: snag.importedDue })}
            </span>
          )}
        </dd>
        <dt className="text-muted-foreground">{t("snags.assignee")}</dt>
        <dd>{assignee?.email ?? t("snags.nobody")}</dd>
      </dl>
      {loaded.canAct && (
        <>
          <StateActions snag={snag} today={loaded.today} />
          <AssignForm snag={snag} loaded={loaded} />
        </>
      )}
    </article>
  );
}

function StateActions({ snag, today }: { snag: SnagRow; today: string }) {
  const t = useT();
  const id = useId();
  const record = useServerFn(recordSnagStateFn);
  const action = useAction<SnagRefusal>(refusalKey);
  const [state, setState] = useState<(typeof SNAG_NEXT)[keyof typeof SNAG_NEXT][number] | null>(
    null,
  );
  const [on, setOn] = useState(today);
  const [note, setNote] = useState("");
  return (
    <div className="flex flex-col gap-2" data-tour="snagState">
      <div className="flex flex-wrap gap-2">
        {SNAG_NEXT[snag.state].map((next) => (
          <Button
            key={next}
            size="sm"
            variant={state === next ? "default" : "outline"}
            disabled={action.busy}
            onClick={() => setState(next)}
          >
            {t(`snags.actions.${next}`)}
          </Button>
        ))}
      </div>
      {state && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await action.run(() =>
              record({
                data: { snagId: snag.id, state, statedOn: on, note: note || undefined },
              }),
            );
            if (ok) {
              setState(null);
              setNote("");
            }
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-on`}>{t("snags.statedOn")}</Label>
            <Input
              id={`${id}-on`}
              type="date"
              required
              max={today}
              value={on}
              onChange={(e) => setOn(e.target.value)}
            />
          </div>
          <div className="flex min-w-60 flex-1 flex-col gap-1">
            <Label htmlFor={`${id}-note`}>{t("snags.note")}</Label>
            <Input
              id={`${id}-note`}
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <Button size="sm" disabled={action.busy}>
            {t("snags.record")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setState(null)}>
            {t("snags.cancel")}
          </Button>
        </form>
      )}
      {action.errorAlert}
    </div>
  );
}

function AssignForm({ snag, loaded }: { snag: SnagRow; loaded: Loaded }) {
  const t = useT();
  const id = useId();
  const assign = useServerFn(assignSnagFn);
  const action = useAction<SnagRefusal>(refusalKey);
  const [wp, setWp] = useState(snag.workPackageId ?? "");
  const [who, setWho] = useState(snag.assigneeId ?? "");
  const [due, setDue] = useState(snag.dueOn ?? "");
  return (
    <details className="text-sm" data-tour="snagAssign">
      <summary className="cursor-pointer text-link">{t("snags.assignee")}</summary>
      <form
        className="mt-2 flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          await action.run(() =>
            assign({
              data: {
                snagId: snag.id,
                workPackageId: wp || null,
                assigneeId: who || null,
                dueOn: due || null,
              },
            }),
          );
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-wp`}>{t("snags.workPackage")}</Label>
          <select
            id={`${id}-wp`}
            className={selectClass}
            value={wp}
            onChange={(e) => setWp(e.target.value)}
          >
            {loaded.full && <option value="">{t("snags.noPackage")}</option>}
            {loaded.choosable.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-who`}>{t("snags.assignee")}</Label>
          <select
            id={`${id}-who`}
            className={selectClass}
            value={who}
            onChange={(e) => setWho(e.target.value)}
          >
            <option value="">{t("snags.nobody")}</option>
            {loaded.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.email}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-due`}>{t("snags.due")}</Label>
          <Input
            id={`${id}-due`}
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
        </div>
        <Button size="sm" disabled={action.busy}>
          {t("snags.assign")}
        </Button>
      </form>
      {action.errorAlert}
    </details>
  );
}

/** The latest list: its counts, its rows not read, and the write back of the states. */
export function ListPanel({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const day = useDay();
  const hydrated = useHydrated();
  const writeBack = useServerFn(writeBackSnagsFn);
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const list = loaded.list;
  if (!list) return null;
  return (
    <section
      aria-label={t("snags.list.title")}
      className="flex flex-col gap-2 rounded-xl border px-5 py-4 text-sm"
      data-tour="snagList"
    >
      <h2 className="font-semibold">{t("snags.list.title")}</h2>
      <p data-testid="snag-list-summary">
        {t("snags.list.summary", {
          file: list.fileName,
          date: day(list.at),
          source: list.sourceRows,
          read: list.readRows,
          unread: list.unread.length,
        })}
      </p>
      {list.unread.length > 0 && (
        <div>
          <h3 className="font-medium">{t("snags.list.unreadTitle")}</h3>
          <ul className="list-disc pl-5" data-testid="snag-unread">
            {list.unread.map((u) => (
              <li key={`${u.row}-${u.reason}`}>
                {t("snags.list.unreadRow", { row: u.row, reason: t(`snags.unread.${u.reason}`) })}
              </li>
            ))}
          </ul>
        </div>
      )}
      {loaded.canImport &&
        (list.writesBack ? (
          <div className="flex flex-col gap-1">
            <p className="text-muted-foreground">{t("snags.writeBack.intro")}</p>
            <div>
              <Button
                size="sm"
                variant="outline"
                disabled={!hydrated}
                onClick={async () => {
                  setMessage(null);
                  setFailure(null);
                  let done: Awaited<ReturnType<typeof writeBack>>;
                  try {
                    done = await writeBack({ data: { listId: list.id } });
                  } catch {
                    return setFailure(t("snags.errors.failed"));
                  }
                  if (!done.ok) return setFailure(t(`snags.errors.${done.error}`));
                  download(done.fileName, done.base64);
                  setMessage(
                    [
                      t("snags.writeBack.done", {
                        written: done.written,
                        untouched: done.untouched,
                      }),
                      done.notWritten.length > 0
                        ? t("snags.writeBack.notWritten", { cells: done.notWritten.join(", ") })
                        : "",
                      done.replaced.length > 0
                        ? t("snags.writeBack.replaced", {
                            cells: done.replaced
                              .map((c) => t("snags.writeBack.replacedCell", c))
                              .join(", "),
                          })
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" "),
                  );
                }}
              >
                {t("snags.writeBack.button")}
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground">{t("snags.writeBack.noStatus")}</p>
        ))}
      {message && <p role="status">{message}</p>}
      {failure && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{failure}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
