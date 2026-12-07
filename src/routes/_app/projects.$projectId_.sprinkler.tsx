import { createFileRoute, Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";
import { z } from "zod";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import type { SPRINKLER_LISTS } from "@/lib/feedback/values";
import type { ZoneItem } from "@/lib/smoke/reconcile";
import { getSprinkler, recordSprinklerRow } from "@/lib/sprinkler/sprinkler";

type SprinklerList = (typeof SPRINKLER_LISTS)[number];
type Kind = "installation";

export const Route = createFileRoute("/_app/projects/$projectId_/sprinkler")({
  // The drawings are off unless switched on for the view by `drawings=on` (never stored).
  validateSearch: z.object({ drawings: z.enum(["on"]).optional() }),
  loaderDeps: ({ search }) => ({ drawings: search.drawings === "on" }),
  loader: ({ params, deps }) =>
    getSprinkler({ data: { projectId: params.projectId, drawings: deps.drawings } }),
  component: SprinklerPage,
});

type Data = Awaited<ReturnType<typeof getSprinkler>>;
type Refusal = "citation" | "forbidden" | "invalid";

const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";

/** Runs a server action, shows its refusal, reloads the page data on success. */
function useAction() {
  const router = useRouter();
  const t = useT();
  // A click before hydration would be lost.
  const hydrated = useHydrated();
  const [error, setError] = useState<Refusal | null>(null);
  const [pending, setPending] = useState(false);
  const act = async (call: () => Promise<{ ok: true } | { ok: false; error: Refusal }>) => {
    setPending(true);
    setError(null);
    try {
      const outcome = await call();
      if (!outcome.ok) setError(outcome.error);
      else await router.invalidate();
      return outcome;
    } finally {
      setPending(false);
    }
  };
  const errorAlert = error && (
    <Alert variant="destructive">
      <AlertDescription>{t(`sprinklerInstallations.errors.${error}`)}</AlertDescription>
    </Alert>
  );
  return { act, busy: pending || !hydrated, errorAlert };
}

function SprinklerPage() {
  const t = useT();
  const data = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-6 px-6 pt-2 pb-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("sprinklerInstallations.title")}</h1>
      <FireSafetyStatement />
      <p className="max-w-3xl text-sm text-muted-foreground">{t("sprinklerInstallations.intro")}</p>
      <p data-testid="sprinkler-indicative" className="text-sm font-medium">
        {t("sprinklerInstallations.indicative")}
      </p>
      <p data-testid="sprinkler-heads-limit" className="max-w-3xl text-sm">
        {t("sprinklerInstallations.headsLimit")}
      </p>
      {data.external ? (
        <p className="text-sm">{t("sprinklerInstallations.external")}</p>
      ) : data.documents.length === 0 ? (
        <p className="text-sm">{t("sprinklerInstallations.noDocument")}</p>
      ) : (
        <>
          {data.earlierRows > 0 && (
            <p className="text-sm" role="note">
              {t("sprinklerInstallations.earlierRows", { count: data.earlierRows })}
            </p>
          )}
          <Rows data={data} />
          {data.canEnter && <RowForm data={data} />}
          <Reconciliation data={data} />
        </>
      )}
    </section>
  );
}

function Rows({ data }: { data: Data }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction();
  return (
    <section aria-label={t("sprinklerInstallations.rows.title")} className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{t("sprinklerInstallations.rows.title")}</h2>
      {errorAlert}
      {data.rows.length === 0 && <p className="text-sm">{t("sprinklerInstallations.rows.none")}</p>}
      <ul className="flex flex-col gap-2">
        {data.rows.map((r) => (
          <li
            key={r.id}
            aria-label={`${r.installation} ${r.document}`}
            data-testid={`row-${r.installation}-${r.source}`}
            className="rounded-md border p-3 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{r.installation}</span>
              <span className="text-muted-foreground">
                {t(`sprinklerInstallations.sources.${r.source}`)} · {r.document}
              </span>
              <SourceButton source={{ fragmentId: r.fragmentId, passage: r.passage }} />
              {data.canEnter && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    act(() =>
                      recordSprinklerRow({
                        data: {
                          documentId: r.documentId,
                          installation: r.installation,
                          withdraw: true,
                        },
                      }),
                    )
                  }
                >
                  {t("sprinklerInstallations.rows.withdraw", {
                    installation: r.installation,
                    document: r.document,
                  })}
                </Button>
              )}
            </div>
            <p className="text-muted-foreground">« {r.passage} »</p>
            <p>
              {r.heads === null
                ? t("sprinklerInstallations.rows.noHeads")
                : `${t("sprinklerInstallations.rows.heads")}: ${r.heads}`}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RowForm({ data }: { data: Data }) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction();
  const [documentId, setDocumentId] = useState(data.documents[0]?.id ?? "");
  const document = data.documents.find((n) => n.id === documentId);
  return (
    <form
      aria-label={t("sprinklerInstallations.form.title")}
      className="flex flex-col gap-3 rounded-md border p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const outcome = await act(() =>
          recordSprinklerRow({
            data: {
              documentId,
              installation: String(f.get("installation") ?? ""),
              heads: String(f.get("heads") ?? ""),
              fragmentId: String(f.get("fragment") ?? ""),
              passage: String(f.get("passage") ?? ""),
            },
          }),
        );
        if (outcome.ok) form.reset();
      }}
    >
      <h2 className="text-lg font-semibold">{t("sprinklerInstallations.form.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("sprinklerInstallations.form.intro")}</p>
      {errorAlert}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-document`}>{t("sprinklerInstallations.form.document")}</Label>
          <select
            id={`${id}-document`}
            className={selectClass}
            value={documentId}
            onChange={(e) => setDocumentId(e.target.value)}
          >
            {data.documents.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label} ({t(`sprinklerInstallations.sources.${n.source}`)})
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-installation`}>
            {t("sprinklerInstallations.form.installation")}
          </Label>
          <Input
            id={`${id}-installation`}
            name="installation"
            required
            maxLength={40}
            className="w-48"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-heads`}>{t("sprinklerInstallations.form.heads")}</Label>
          <Input
            id={`${id}-heads`}
            name="heads"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={7}
            className="w-32"
          />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-fragment`}>{t("sprinklerInstallations.form.fragment")}</Label>
          <select id={`${id}-fragment`} name="fragment" className={`${selectClass} w-80`}>
            {(document?.fragments ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.text.slice(0, 80)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-passage`}>{t("sprinklerInstallations.form.passage")}</Label>
          <Input id={`${id}-passage`} name="passage" required className="w-80" />
        </div>
        <Button type="submit" disabled={busy || !document?.fragments.length}>
          {t("sprinklerInstallations.form.save")}
        </Button>
      </div>
    </form>
  );
}

function Reconciliation({ data }: { data: Data }) {
  const t = useT();
  const { projectId } = Route.useParams();
  const r = data.reconciliation;
  if (!r) return null;
  const c = r.counts;
  const kind = (k: Kind) => t(`sprinklerInstallations.kinds.${k}`);
  const sourceOfRow = new Map(data.rows.map((x) => [x.id, x.source]));
  const item = (i: { zone: string; kind: Kind; tag: string }) =>
    t("sprinklerInstallations.item", { zone: i.zone, kind: kind(i.kind), tag: i.tag });
  const cited = (source: "note" | "schedule", document: string, passage: string) =>
    t("sprinklerInstallations.source", {
      source: t(`sprinklerInstallations.sources.${source}`),
      document,
      passage,
    });
  const feedback = (
    anchorId: string,
    list: SprinklerList,
    tag: string | null,
    zoneId: string | null,
  ) => (
    <FeedbackButton
      computed={{
        kind: "sprinkler_reconciliation_item",
        anchorId,
        locator: { list, tag, zone_id: zoneId },
      }}
    />
  );
  // Fire safety: a report is offered on each possible gap listed and on each list as a whole
  // (for what it missed), never on an item found, which is counted and not listed.
  const missing = (testId: string, title: string, list: SprinklerList, items: ZoneItem<Kind>[]) => (
    <List testId={testId} title={title} count={items.length} list={list} projectId={projectId}>
      {items.map((i) => {
        const source = sourceOfRow.get(i.id) ?? "note";
        return (
          <li
            key={`${i.id}-${i.tag}`}
            data-testid={`item-${i.tag}-${source}`}
            className="flex flex-col gap-1"
          >
            <span className="flex gap-2">
              <span>{item(i)}</span>
              <span className="text-muted-foreground">{cited(source, i.note, i.passage)}</span>
              <SourceButton source={{ fragmentId: i.fragmentId, passage: i.passage }} />
            </span>
            {feedback(i.documentId, list, i.tag, i.id)}
          </li>
        );
      })}
    </List>
  );
  const rowList = (testId: string, title: string, list: SprinklerList, items: Data["rows"]) => (
    <List testId={testId} title={title} count={items.length} list={list} projectId={projectId}>
      {items.map((x) => (
        <li
          key={x.id}
          data-testid={`item-${x.installation}-${x.source}`}
          className="flex flex-col gap-1"
        >
          <span className="flex gap-2">
            <span>{x.installation}</span>
            <span className="text-muted-foreground">{cited(x.source, x.document, x.passage)}</span>
            <SourceButton source={{ fragmentId: x.fragmentId, passage: x.passage }} />
          </span>
          {feedback(x.documentId, list, x.installation, x.id)}
        </li>
      ))}
    </List>
  );
  return (
    <>
      {!data.pattern && <p className="text-sm">{t("sprinklerInstallations.noPattern")}</p>}
      <section
        aria-label={t("sprinklerInstallations.counts.title")}
        data-testid="sprinkler-counts"
        className="flex flex-col gap-1 text-sm"
      >
        <h2 className="text-lg font-semibold">{t("sprinklerInstallations.counts.title")}</h2>
        <p>
          {t("sprinklerInstallations.counts.rows", {
            rows: c.rows,
            noteRows: c.noteRows,
            scheduleRows: c.scheduleRows,
          })}
        </p>
        {r.notCompared ? (
          <p data-testid="sprinkler-not-compared">
            {t(`sprinklerInstallations.notCompared.${r.notCompared}`)}
          </p>
        ) : (
          <>
            <p>{t("sprinklerInstallations.counts.installations", c.installations)}</p>
            <p>{t("sprinklerInstallations.counts.heads", c.heads)}</p>
          </>
        )}
        <p>
          {t("sprinklerInstallations.counts.tags", {
            items: c.tags.items,
            notSought: c.tags.notSought,
          })}
        </p>
        <p>{t("sprinklerInstallations.counts.schedules", c.tags.schedules)}</p>
        {c.tags.drawings.switchedOn && (
          <p>
            {t("sprinklerInstallations.counts.drawingsRead", {
              read: c.tags.drawings.read,
              drawings: c.tags.drawings.drawings,
              occurrences: c.tags.drawings.occurrences,
              unreadable: c.tags.drawings.pagesUnreadable,
            })}
          </p>
        )}
        {!c.tags.drawings.switchedOn ? (
          <p data-testid="sprinkler-drawings-off">{t("sprinklerInstallations.drawingsOff")}</p>
        ) : c.tags.drawings.on ? (
          <>
            <p>
              {t("sprinklerInstallations.counts.drawings", {
                sought: c.tags.drawings.sought,
                missing: c.tags.drawings.missing,
                extra: c.tags.drawings.extra,
                found: c.tags.drawings.found,
              })}
            </p>
            <p data-testid="sprinkler-drawings-gate">{t("sprinklerInstallations.drawingsGate")}</p>
          </>
        ) : (
          <p data-testid="sprinkler-drawings-none">{t("sprinklerInstallations.drawingsNone")}</p>
        )}
        <Link
          to="/projects/$projectId/sprinkler"
          params={{ projectId }}
          search={{ drawings: c.tags.drawings.switchedOn ? undefined : "on" }}
          data-testid="sprinkler-drawings-switch"
          className="underline"
        >
          {t(
            c.tags.drawings.switchedOn
              ? "sprinklerInstallations.drawingsBack"
              : "sprinklerInstallations.drawingsOn",
          )}
        </Link>
      </section>
      {/* Compared only when each source has a row: otherwise the lists would read as empty. */}
      {!r.notCompared && (
        <>
          {rowList(
            "sprinkler-in-note-not-in-schedule",
            t("sprinklerInstallations.lists.inNoteNotInSchedule"),
            "installation_in_note_not_in_schedule",
            r.inNoteNotInSchedule,
          )}
          {rowList(
            "sprinkler-in-schedule-not-in-note",
            t("sprinklerInstallations.lists.inScheduleNotInNote"),
            "installation_in_schedule_not_in_note",
            r.inScheduleNotInNote,
          )}
          <List
            testId="sprinkler-heads-differ"
            title={t("sprinklerInstallations.lists.headsDiffer")}
            count={r.headsDiffer.length}
            list="heads_differ"
            projectId={projectId}
          >
            {r.headsDiffer.map((p) => (
              <li
                key={`${p.note.id}-${p.schedule.id}`}
                data-testid={`item-${p.tag}`}
                className="flex flex-col gap-1"
              >
                <span>
                  {t("sprinklerInstallations.headsDifferItem", {
                    tag: p.tag,
                    noteHeads: p.note.heads ?? 0,
                    scheduleHeads: p.schedule.heads ?? 0,
                  })}
                </span>
                {[p.note, p.schedule].map((x) => (
                  <span key={x.id} className="flex gap-2 text-muted-foreground">
                    {cited(x.source, x.document, x.passage)}
                    <SourceButton source={{ fragmentId: x.fragmentId, passage: x.passage }} />
                  </span>
                ))}
                {feedback(p.note.documentId, "heads_differ", p.tag, p.note.id)}
              </li>
            ))}
          </List>
        </>
      )}
      {rowList(
        "sprinkler-heads-not-stated",
        t("sprinklerInstallations.lists.headsNotStated"),
        "heads_not_stated",
        r.headsNotStated,
      )}
      {missing(
        "sprinkler-not-sought",
        t("sprinklerInstallations.lists.notSought"),
        "not_sought",
        r.tags.notSought,
      )}
      {missing(
        "sprinkler-schedules-missing",
        t("sprinklerInstallations.lists.schedulesMissing"),
        "schedules_missing",
        r.tags.schedules.missing,
      )}
      <List
        testId="sprinkler-schedules-extra"
        title={t("sprinklerInstallations.lists.schedulesExtra")}
        count={r.tags.schedules.extra.length}
        list="schedules_extra"
        projectId={projectId}
      >
        {r.tags.schedules.extra.map((l) => (
          <li
            key={`${l.fragmentId}-${l.tag}`}
            data-testid={`item-${l.tag}`}
            className="flex flex-col gap-1"
          >
            <span className="flex gap-2">
              <span>
                {l.kinds.map(kind).join(" / ")} {l.tag}
              </span>
              <span className="text-muted-foreground">
                {l.label}
                {l.page !== null && ` · ${t("sprinklerInstallations.page", { page: l.page })}`}
              </span>
              <SourceButton source={{ fragmentId: l.fragmentId, passage: l.passage }} />
            </span>
            {feedback(l.documentId, "schedules_extra", l.tag, null)}
          </li>
        ))}
      </List>
      {c.tags.drawings.on && (
        <>
          {missing(
            "sprinkler-drawings-missing",
            t("sprinklerInstallations.lists.drawingsMissing"),
            "drawings_missing",
            r.tags.drawings.missing,
          )}
          <List
            testId="sprinkler-drawings-extra"
            title={t("sprinklerInstallations.lists.drawingsExtra")}
            count={r.tags.drawings.extra.length}
            list="drawings_extra"
            projectId={projectId}
          >
            {r.tags.drawings.extra.map((o) => (
              <li
                key={`${o.documentId}-${o.page}-${o.rect.join(",")}`}
                data-testid={`item-${o.tag}`}
                className="flex flex-col gap-1"
              >
                <span className="flex gap-2">
                  <span>
                    {o.kinds.map(kind).join(" / ")} {o.tag}
                  </span>
                  <span className="text-muted-foreground">
                    {o.drawing} · {t("sprinklerInstallations.page", { page: o.page })}
                  </span>
                  <SourceButton source={{ documentId: o.documentId, page: o.page, rect: o.rect }} />
                </span>
                {feedback(o.documentId, "drawings_extra", o.tag, null)}
              </li>
            ))}
          </List>
          <List
            testId="sprinkler-drawings-not-read"
            title={t("sprinklerInstallations.lists.notRead")}
            count={r.tags.drawings.notRead.length}
          >
            {r.tags.drawings.notRead.map((d) => (
              <li key={d.documentId}>{d.drawing}</li>
            ))}
          </List>
          <List
            testId="sprinkler-drawings-unreadable"
            title={t("sprinklerInstallations.lists.unreadable")}
            count={r.tags.drawings.unreadable.length}
          >
            {r.tags.drawings.unreadable.map((p) => (
              <li key={`${p.documentId}-${p.page}`} className="flex gap-2">
                <span>
                  {p.drawing} · {t("sprinklerInstallations.page", { page: p.page })}
                </span>
                {p.reason && (
                  <span className="text-muted-foreground">
                    {t(`tags.unreadable.reasons.${p.reason as "no_text"}`)}
                  </span>
                )}
                <SourceButton source={{ documentId: p.documentId, page: p.page }} />
              </li>
            ))}
          </List>
        </>
      )}
    </>
  );
}

function List({
  testId,
  title,
  count,
  list,
  projectId,
  children,
}: {
  testId: string;
  title: string;
  count: number;
  /** A list of possible gaps: reported as a whole (what it missed) on the project. */
  list?: SprinklerList;
  projectId?: string;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <section aria-label={title} data-testid={testId} className="flex flex-col gap-1 text-sm">
      <h3 className="font-medium">
        {title} ({count})
      </h3>
      {list && projectId && (
        <div data-testid={`${testId}-feedback`}>
          <FeedbackButton
            computed={{
              kind: "sprinkler_reconciliation_item",
              anchorId: projectId,
              locator: { list, tag: null, zone_id: null },
            }}
          />
        </div>
      )}
      {count === 0 ? (
        <p className="text-muted-foreground">{t("sprinklerInstallations.lists.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-1">{children}</ul>
      )}
    </section>
  );
}
