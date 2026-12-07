import { createFileRoute, Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";
import { z } from "zod";
import { ElectricalStatement } from "@/components/electrical/ElectricalStatement";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import type { SMOKE_LISTS } from "@/lib/feedback/values";
import { getLighting, recordLightingZone } from "@/lib/lighting/lighting";
import type { ZoneItem } from "@/lib/smoke/reconcile";

type LightingList = (typeof SMOKE_LISTS)[number];
type Kind = "unit";

export const Route = createFileRoute("/_app/projects/$projectId_/lighting")({
  // The zone drawings are off unless switched on for the view by `drawings=on` (never stored).
  validateSearch: z.object({ drawings: z.enum(["on"]).optional() }),
  loaderDeps: ({ search }) => ({ drawings: search.drawings === "on" }),
  loader: ({ params, deps }) =>
    getLighting({ data: { projectId: params.projectId, drawings: deps.drawings } }),
  component: LightingPage,
});

type Data = Awaited<ReturnType<typeof getLighting>>;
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
      <AlertDescription>{t(`lighting.errors.${error}`)}</AlertDescription>
    </Alert>
  );
  return { act, busy: pending || !hydrated, errorAlert };
}

function LightingPage() {
  const t = useT();
  const data = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-6 px-6 pt-2 pb-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("lighting.title")}</h1>
      <ElectricalStatement />
      <FireSafetyStatement />
      <p className="max-w-3xl text-sm text-muted-foreground">{t("lighting.intro")}</p>
      <p data-testid="lighting-indicative" className="text-sm font-medium">
        {t("lighting.indicative")}
      </p>
      {data.external ? (
        <p className="text-sm">{t("lighting.external")}</p>
      ) : data.notes.length === 0 ? (
        <p className="text-sm">{t("lighting.noNote")}</p>
      ) : (
        <>
          {data.earlierZones > 0 && (
            <p className="text-sm" role="note">
              {t("lighting.earlierZones", { count: data.earlierZones })}
            </p>
          )}
          <Zones data={data} />
          {data.canEnter && <ZoneForm data={data} />}
          <Reconciliation data={data} />
        </>
      )}
    </section>
  );
}

function Zones({ data }: { data: Data }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction();
  return (
    <section aria-label={t("lighting.zones.title")} className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{t("lighting.zones.title")}</h2>
      {errorAlert}
      {data.zones.length === 0 && <p className="text-sm">{t("lighting.zones.none")}</p>}
      <ul className="flex flex-col gap-2">
        {data.zones.map((z) => (
          <li
            key={z.id}
            aria-label={z.zone}
            data-testid={`zone-${z.zone}`}
            className="rounded-md border p-3 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{z.zone}</span>
              <span className="text-muted-foreground">{z.note}</span>
              <SourceButton source={{ fragmentId: z.fragmentId, passage: z.passage }} />
              {data.canEnter && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    act(() =>
                      recordLightingZone({
                        data: { documentId: z.documentId, zone: z.zone, withdraw: true },
                      }),
                    )
                  }
                >
                  {t("lighting.zones.withdraw", { zone: z.zone })}
                </Button>
              )}
            </div>
            <p className="text-muted-foreground">« {z.passage} »</p>
            <p>
              {t("lighting.zones.units")}: {z.units.join(", ")}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ZoneForm({ data }: { data: Data }) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction();
  const [noteId, setNoteId] = useState(data.notes[0]?.id ?? "");
  const note = data.notes.find((n) => n.id === noteId);
  return (
    <form
      aria-label={t("lighting.form.title")}
      className="flex flex-col gap-3 rounded-md border p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const outcome = await act(() =>
          recordLightingZone({
            data: {
              documentId: noteId,
              zone: String(f.get("zone") ?? ""),
              units: String(f.get("units") ?? ""),
              fragmentId: String(f.get("fragment") ?? ""),
              passage: String(f.get("passage") ?? ""),
            },
          }),
        );
        if (outcome.ok) form.reset();
      }}
    >
      <h2 className="text-lg font-semibold">{t("lighting.form.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("lighting.form.intro")}</p>
      {errorAlert}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-note`}>{t("lighting.form.note")}</Label>
          <select
            id={`${id}-note`}
            className={selectClass}
            value={noteId}
            onChange={(e) => setNoteId(e.target.value)}
          >
            {data.notes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-zone`}>{t("lighting.form.zone")}</Label>
          <Input id={`${id}-zone`} name="zone" required maxLength={100} className="w-48" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-units`}>{t("lighting.form.units")}</Label>
          <Input id={`${id}-units`} name="units" className="w-96" />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-fragment`}>{t("lighting.form.fragment")}</Label>
          <select id={`${id}-fragment`} name="fragment" className={`${selectClass} w-80`}>
            {(note?.fragments ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.text.slice(0, 80)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-passage`}>{t("lighting.form.passage")}</Label>
          <Input id={`${id}-passage`} name="passage" required className="w-80" />
        </div>
        <Button type="submit" disabled={busy || !note?.fragments.length}>
          {t("lighting.form.save")}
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
  const kind = (k: Kind) => t(`lighting.kinds.${k}`);
  const item = (i: ZoneItem<Kind>) =>
    t("lighting.item", { zone: i.zone, kind: kind(i.kind), tag: i.tag });
  // Fire safety: a report is offered on each possible gap listed and on each list as a whole
  // (for what it missed), never on an item found, which is counted and not listed.
  const missing = (testId: string, title: string, list: LightingList, items: ZoneItem<Kind>[]) => (
    <List testId={testId} title={title} count={items.length} list={list} projectId={projectId}>
      {items.map((i) => (
        <li key={`${i.id}-${i.tag}`} data-testid={`item-${i.tag}`} className="flex flex-col gap-1">
          <span className="flex gap-2">
            <span>{item(i)}</span>
            <span className="text-muted-foreground">
              {i.note} « {i.passage} »
            </span>
            <SourceButton source={{ fragmentId: i.fragmentId, passage: i.passage }} />
          </span>
          <FeedbackButton
            computed={{
              kind: "lighting_reconciliation_item",
              anchorId: i.documentId,
              locator: { list, tag: i.tag, zone_id: i.id },
            }}
          />
        </li>
      ))}
    </List>
  );
  return (
    <>
      {!data.pattern && <p className="text-sm">{t("lighting.noPattern")}</p>}
      <section
        aria-label={t("lighting.counts.title")}
        data-testid="lighting-counts"
        className="flex flex-col gap-1 text-sm"
      >
        <h2 className="text-lg font-semibold">{t("lighting.counts.title")}</h2>
        <p>
          {t("lighting.counts.items", { zones: c.zones, items: c.items, notSought: c.notSought })}
        </p>
        <p>{t("lighting.counts.schedules", c.schedules)}</p>
        {c.drawings.switchedOn && (
          <p>
            {t("lighting.counts.drawingsRead", {
              read: c.drawings.read,
              drawings: c.drawings.drawings,
              occurrences: c.drawings.occurrences,
              unreadable: c.drawings.pagesUnreadable,
            })}
          </p>
        )}
        {!c.drawings.switchedOn ? (
          <p data-testid="lighting-drawings-off">{t("lighting.drawingsOff")}</p>
        ) : c.drawings.on ? (
          <>
            <p>
              {t("lighting.counts.drawings", {
                sought: c.drawings.sought,
                missing: c.drawings.missing,
                extra: c.drawings.extra,
                found: c.drawings.found,
              })}
            </p>
            <p data-testid="lighting-drawings-gate">{t("lighting.drawingsGate")}</p>
          </>
        ) : (
          <p data-testid="lighting-drawings-none">{t("lighting.drawingsNone")}</p>
        )}
        <Link
          to="/projects/$projectId/lighting"
          params={{ projectId }}
          search={{ drawings: c.drawings.switchedOn ? undefined : "on" }}
          data-testid="lighting-drawings-switch"
          className="underline"
        >
          {t(c.drawings.switchedOn ? "lighting.drawingsBack" : "lighting.drawingsOn")}
        </Link>
      </section>
      {missing("lighting-not-sought", t("lighting.lists.notSought"), "not_sought", r.notSought)}
      {missing(
        "lighting-schedules-missing",
        t("lighting.lists.schedulesMissing"),
        "schedules_missing",
        r.schedules.missing,
      )}
      <List
        testId="lighting-schedules-extra"
        title={t("lighting.lists.schedulesExtra")}
        count={r.schedules.extra.length}
        list="schedules_extra"
        projectId={projectId}
      >
        {r.schedules.extra.map((l) => (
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
                {l.page !== null && ` · ${t("lighting.page", { page: l.page })}`}
              </span>
              <SourceButton source={{ fragmentId: l.fragmentId, passage: l.passage }} />
            </span>
            <FeedbackButton
              computed={{
                kind: "lighting_reconciliation_item",
                anchorId: l.documentId,
                locator: { list: "schedules_extra", tag: l.tag, zone_id: null },
              }}
            />
          </li>
        ))}
      </List>
      {c.drawings.on && (
        <>
          {missing(
            "lighting-drawings-missing",
            t("lighting.lists.drawingsMissing"),
            "drawings_missing",
            r.drawings.missing,
          )}
          <List
            testId="lighting-drawings-extra"
            title={t("lighting.lists.drawingsExtra")}
            count={r.drawings.extra.length}
            list="drawings_extra"
            projectId={projectId}
          >
            {r.drawings.extra.map((o) => (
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
                    {o.drawing} · {t("lighting.page", { page: o.page })}
                  </span>
                  <SourceButton source={{ documentId: o.documentId, page: o.page, rect: o.rect }} />
                </span>
                <FeedbackButton
                  computed={{
                    kind: "lighting_reconciliation_item",
                    anchorId: o.documentId,
                    locator: { list: "drawings_extra", tag: o.tag, zone_id: null },
                  }}
                />
              </li>
            ))}
          </List>
          <List
            testId="lighting-drawings-not-read"
            title={t("lighting.lists.notRead")}
            count={r.drawings.notRead.length}
          >
            {r.drawings.notRead.map((d) => (
              <li key={d.documentId}>{d.drawing}</li>
            ))}
          </List>
          <List
            testId="lighting-drawings-unreadable"
            title={t("lighting.lists.unreadable")}
            count={r.drawings.unreadable.length}
          >
            {r.drawings.unreadable.map((p) => (
              <li key={`${p.documentId}-${p.page}`} className="flex gap-2">
                <span>
                  {p.drawing} · {t("lighting.page", { page: p.page })}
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
  list?: LightingList;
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
              kind: "lighting_reconciliation_item",
              anchorId: projectId,
              locator: { list, tag: null, zone_id: null },
            }}
          />
        </div>
      )}
      {count === 0 ? (
        <p className="text-muted-foreground">{t("lighting.lists.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-1">{children}</ul>
      )}
    </section>
  );
}
