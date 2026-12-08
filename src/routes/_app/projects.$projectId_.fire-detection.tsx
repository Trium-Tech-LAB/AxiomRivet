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
import type { FIRE_DETECTION_LISTS } from "@/lib/feedback/values";
import { getFireDetection, recordCorrespondenceRow } from "@/lib/fire-detection/fire-detection";
import type { ZoneItem } from "@/lib/smoke/reconcile";

type FireList = (typeof FIRE_DETECTION_LISTS)[number];
type Kind = "device";

export const Route = createFileRoute("/_app/projects/$projectId_/fire-detection")({
  // The zone drawings are off unless switched on for the view by `drawings=on` (never stored).
  validateSearch: z.object({ drawings: z.enum(["on"]).optional() }),
  loaderDeps: ({ search }) => ({ drawings: search.drawings === "on" }),
  loader: ({ params, deps }) =>
    getFireDetection({ data: { projectId: params.projectId, drawings: deps.drawings } }),
  component: FireDetectionPage,
});

type Data = Awaited<ReturnType<typeof getFireDetection>>;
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
      <AlertDescription>{t(`fireDetection.errors.${error}`)}</AlertDescription>
    </Alert>
  );
  return { act, busy: pending || !hydrated, errorAlert };
}

function FireDetectionPage() {
  const t = useT();
  const data = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-6 px-6 pt-2 pb-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("fireDetection.title")}</h1>
      <FireSafetyStatement />
      <p className="max-w-3xl text-sm text-muted-foreground">{t("fireDetection.intro")}</p>
      <p data-testid="fire-detection-indicative" className="text-sm font-medium">
        {t("fireDetection.indicative")}
      </p>
      {data.external ? (
        <p className="text-sm">{t("fireDetection.external")}</p>
      ) : data.tables.length === 0 ? (
        <p className="text-sm">{t("fireDetection.noTable")}</p>
      ) : (
        <>
          {data.earlierRows > 0 && (
            <p className="text-sm" role="note">
              {t("fireDetection.earlierRows", { count: data.earlierRows })}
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
    <section aria-label={t("fireDetection.rows.title")} className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{t("fireDetection.rows.title")}</h2>
      {errorAlert}
      {data.rows.length === 0 && <p className="text-sm">{t("fireDetection.rows.none")}</p>}
      <ul className="flex flex-col gap-2">
        {data.rows.map((r) => (
          <li
            key={r.id}
            aria-label={r.safetyZone}
            data-testid={`row-${r.safetyZone}`}
            className="rounded-md border p-3 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{r.safetyZone}</span>
              <span className="text-muted-foreground">{r.table}</span>
              <SourceButton source={{ fragmentId: r.fragmentId, passage: r.passage }} />
              {data.canEnter && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    act(() =>
                      recordCorrespondenceRow({
                        data: {
                          documentId: r.documentId,
                          safetyZone: r.safetyZone,
                          withdraw: true,
                        },
                      }),
                    )
                  }
                >
                  {t("fireDetection.rows.withdraw", { zone: r.safetyZone })}
                </Button>
              )}
            </div>
            <p className="text-muted-foreground">« {r.passage} »</p>
            {r.detectionZones.length > 0 && (
              <p>
                {t("fireDetection.rows.detection")}: {r.detectionZones.join(", ")}
              </p>
            )}
            <p>
              {t("fireDetection.rows.devices")}: {r.devices.join(", ")}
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
  const [tableId, setTableId] = useState(data.tables[0]?.id ?? "");
  const table = data.tables.find((n) => n.id === tableId);
  return (
    <form
      aria-label={t("fireDetection.form.title")}
      className="flex flex-col gap-3 rounded-md border p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const outcome = await act(() =>
          recordCorrespondenceRow({
            data: {
              documentId: tableId,
              safetyZone: String(f.get("zone") ?? ""),
              detectionZones: String(f.get("detection") ?? ""),
              devices: String(f.get("devices") ?? ""),
              fragmentId: String(f.get("fragment") ?? ""),
              passage: String(f.get("passage") ?? ""),
            },
          }),
        );
        if (outcome.ok) form.reset();
      }}
    >
      <h2 className="text-lg font-semibold">{t("fireDetection.form.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("fireDetection.form.intro")}</p>
      {errorAlert}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-table`}>{t("fireDetection.form.table")}</Label>
          <select
            id={`${id}-table`}
            className={selectClass}
            value={tableId}
            onChange={(e) => setTableId(e.target.value)}
          >
            {data.tables.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-zone`}>{t("fireDetection.form.zone")}</Label>
          <Input id={`${id}-zone`} name="zone" required maxLength={100} className="w-48" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-detection`}>{t("fireDetection.form.detection")}</Label>
          <Input id={`${id}-detection`} name="detection" className="w-64" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-devices`}>{t("fireDetection.form.devices")}</Label>
          <Input id={`${id}-devices`} name="devices" className="w-96" />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-fragment`}>{t("fireDetection.form.fragment")}</Label>
          <select id={`${id}-fragment`} name="fragment" className={`${selectClass} w-80`}>
            {(table?.fragments ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.text.slice(0, 80)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-passage`}>{t("fireDetection.form.passage")}</Label>
          <Input id={`${id}-passage`} name="passage" required className="w-80" />
        </div>
        <Button type="submit" disabled={busy || !table?.fragments.length}>
          {t("fireDetection.form.save")}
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
  const kind = (k: Kind | "fan") => t(`fireDetection.kinds.${k}`);
  const item = (i: { zone: string; kind: Kind | "fan"; tag: string }) =>
    t("fireDetection.item", { zone: i.zone, kind: kind(i.kind), tag: i.tag });
  const feedback = (
    anchorId: string,
    list: FireList,
    tag: string | null,
    zoneId: string | null,
  ) => (
    <FeedbackButton
      computed={{
        kind: "fire_detection_reconciliation_item",
        anchorId,
        locator: { list, tag, zone_id: zoneId },
      }}
    />
  );
  // Fire safety: a report is offered on each possible gap listed and on each list as a whole
  // (for what it missed), never on an item found, which is counted and not listed.
  const missing = (testId: string, title: string, list: FireList, items: ZoneItem<Kind>[]) => (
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
          {feedback(i.documentId, list, i.tag, i.id)}
        </li>
      ))}
    </List>
  );
  return (
    <>
      {!data.pattern && <p className="text-sm">{t("fireDetection.noPattern")}</p>}
      {c.smokeZones === 0 && <p className="text-sm">{t("fireDetection.noSmokeZone")}</p>}
      <section
        aria-label={t("fireDetection.counts.title")}
        data-testid="fire-detection-counts"
        className="flex flex-col gap-1 text-sm"
      >
        <h2 className="text-lg font-semibold">{t("fireDetection.counts.title")}</h2>
        <p>
          {t("fireDetection.counts.zones", {
            rows: c.rows,
            smokeZones: c.smokeZones,
            ...c.zones,
          })}
        </p>
        <p>{t("fireDetection.counts.devices", c.devices)}</p>
        <p>
          {t("fireDetection.counts.tags", { items: c.tags.items, notSought: c.tags.notSought })}
        </p>
        <p>{t("fireDetection.counts.schedules", c.tags.schedules)}</p>
        {c.tags.drawings.switchedOn && (
          <p>
            {t("fireDetection.counts.drawingsRead", {
              read: c.tags.drawings.read,
              drawings: c.tags.drawings.drawings,
              occurrences: c.tags.drawings.occurrences,
              unreadable: c.tags.drawings.pagesUnreadable,
            })}
          </p>
        )}
        {!c.tags.drawings.switchedOn ? (
          <p data-testid="fire-detection-drawings-off">{t("fireDetection.drawingsOff")}</p>
        ) : c.tags.drawings.on ? (
          <>
            <p>
              {t("fireDetection.counts.drawings", {
                sought: c.tags.drawings.sought,
                missing: c.tags.drawings.missing,
                extra: c.tags.drawings.extra,
                found: c.tags.drawings.found,
              })}
            </p>
            <p data-testid="fire-detection-drawings-gate">{t("fireDetection.drawingsGate")}</p>
          </>
        ) : (
          <p data-testid="fire-detection-drawings-none">{t("fireDetection.drawingsNone")}</p>
        )}
        <Link
          to="/projects/$projectId/fire-detection"
          params={{ projectId }}
          search={{ drawings: c.tags.drawings.switchedOn ? undefined : "on" }}
          data-testid="fire-detection-drawings-switch"
          className="underline"
        >
          {t(
            c.tags.drawings.switchedOn ? "fireDetection.drawingsBack" : "fireDetection.drawingsOn",
          )}
        </Link>
      </section>
      <List
        testId="fire-detection-smoke-zone-without-row"
        title={t("fireDetection.lists.smokeZoneWithoutRow")}
        count={r.smokeZoneWithoutRow.length}
        list="smoke_zone_without_row"
        projectId={projectId}
      >
        {r.smokeZoneWithoutRow.map((z) => (
          <li key={z.id} data-testid={`zone-${z.zone}`} className="flex flex-col gap-1">
            <span className="flex gap-2">
              <span>{z.zone}</span>
              <span className="text-muted-foreground">
                {t("fireDetection.smokeSource", { note: z.note, passage: z.passage })}
              </span>
              <SourceButton source={{ fragmentId: z.fragmentId, passage: z.passage }} />
            </span>
            {feedback(z.documentId, "smoke_zone_without_row", null, z.id)}
          </li>
        ))}
      </List>
      <List
        testId="fire-detection-row-zone-not-smoke"
        title={t("fireDetection.lists.rowZoneNotSmoke")}
        count={r.rowZoneNotSmoke.length}
        list="row_zone_not_smoke"
        projectId={projectId}
      >
        {r.rowZoneNotSmoke.map((x) => (
          <li key={x.id} data-testid={`zone-${x.safetyZone}`} className="flex flex-col gap-1">
            <span className="flex gap-2">
              <span>{x.safetyZone}</span>
              <span className="text-muted-foreground">
                {t("fireDetection.tableSource", { table: x.table, passage: x.passage })}
              </span>
              <SourceButton source={{ fragmentId: x.fragmentId, passage: x.passage }} />
            </span>
            {feedback(x.documentId, "row_zone_not_smoke", null, x.id)}
          </li>
        ))}
      </List>
      <List
        testId="fire-detection-smoke-item-not-operated"
        title={t("fireDetection.lists.smokeItemNotOperated")}
        count={r.smokeItemNotOperated.length}
        list="smoke_item_not_operated"
        projectId={projectId}
      >
        {r.smokeItemNotOperated.map((i) => (
          <li
            key={`${i.id}-${i.tag}`}
            data-testid={`item-${i.tag}`}
            className="flex flex-col gap-1"
          >
            <span>{item(i)}</span>
            <span className="flex gap-2 text-muted-foreground">
              {t("fireDetection.smokeSource", { note: i.note, passage: i.passage })}
              <SourceButton source={{ fragmentId: i.fragmentId, passage: i.passage }} />
            </span>
            {i.rows.map((x) => (
              <span key={x.id} className="flex gap-2 text-muted-foreground">
                {t("fireDetection.tableSource", { table: x.table, passage: x.passage })}
                <SourceButton source={{ fragmentId: x.fragmentId, passage: x.passage }} />
              </span>
            ))}
            {feedback(i.documentId, "smoke_item_not_operated", i.tag, i.id)}
          </li>
        ))}
      </List>
      <List
        testId="fire-detection-smoke-item-not-read"
        title={t("fireDetection.lists.smokeItemNotRead")}
        count={r.smokeItemNotRead.length}
        list="smoke_item_not_read"
        projectId={projectId}
      >
        {r.smokeItemNotRead.map((i) => (
          <li
            key={`${i.id}-${i.tag}`}
            data-testid={`item-${i.tag}`}
            className="flex flex-col gap-1"
          >
            <span>{item(i)}</span>
            <span className="flex gap-2 text-muted-foreground">
              {t("fireDetection.smokeSource", { note: i.note, passage: i.passage })}
              <SourceButton source={{ fragmentId: i.fragmentId, passage: i.passage }} />
            </span>
            {i.rows.map((x) => (
              <span key={x.id} className="flex gap-2 text-muted-foreground">
                {t("fireDetection.tableSource", { table: x.table, passage: x.passage })}
                <SourceButton source={{ fragmentId: x.fragmentId, passage: x.passage }} />
              </span>
            ))}
            {feedback(i.documentId, "smoke_item_not_read", i.tag, i.id)}
          </li>
        ))}
      </List>
      <List
        testId="fire-detection-operated-item-not-in-zone"
        title={t("fireDetection.lists.operatedItemNotInZone")}
        count={r.operatedItemNotInZone.length}
        list="operated_item_not_in_zone"
        projectId={projectId}
      >
        {r.operatedItemNotInZone.map((i) => (
          <li
            key={`${i.id}-${i.tag}`}
            data-testid={`item-${i.tag}`}
            className="flex flex-col gap-1"
          >
            <span>{item({ zone: i.safetyZone, kind: "device", tag: i.tag })}</span>
            <span className="flex gap-2 text-muted-foreground">
              {t("fireDetection.tableSource", { table: i.table, passage: i.passage })}
              <SourceButton source={{ fragmentId: i.fragmentId, passage: i.passage }} />
            </span>
            {i.smoke.map((z) => (
              <span key={z.id} className="flex gap-2 text-muted-foreground">
                {t("fireDetection.smokeSource", { note: z.note, passage: z.passage })}
                <SourceButton source={{ fragmentId: z.fragmentId, passage: z.passage }} />
              </span>
            ))}
            {feedback(i.documentId, "operated_item_not_in_zone", i.tag, i.id)}
          </li>
        ))}
      </List>
      {missing(
        "fire-detection-not-sought",
        t("fireDetection.lists.notSought"),
        "not_sought",
        r.tags.notSought,
      )}
      {missing(
        "fire-detection-schedules-missing",
        t("fireDetection.lists.schedulesMissing"),
        "schedules_missing",
        r.tags.schedules.missing,
      )}
      <List
        testId="fire-detection-schedules-extra"
        title={t("fireDetection.lists.schedulesExtra")}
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
                {l.page !== null && ` · ${t("fireDetection.page", { page: l.page })}`}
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
            "fire-detection-drawings-missing",
            t("fireDetection.lists.drawingsMissing"),
            "drawings_missing",
            r.tags.drawings.missing,
          )}
          <List
            testId="fire-detection-drawings-extra"
            title={t("fireDetection.lists.drawingsExtra")}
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
                    {o.drawing} · {t("fireDetection.page", { page: o.page })}
                  </span>
                  <SourceButton source={{ documentId: o.documentId, page: o.page, rect: o.rect }} />
                </span>
                {feedback(o.documentId, "drawings_extra", o.tag, null)}
              </li>
            ))}
          </List>
          <List
            testId="fire-detection-drawings-not-read"
            title={t("fireDetection.lists.notRead")}
            count={r.tags.drawings.notRead.length}
          >
            {r.tags.drawings.notRead.map((d) => (
              <li key={d.documentId}>{d.drawing}</li>
            ))}
          </List>
          <List
            testId="fire-detection-drawings-unreadable"
            title={t("fireDetection.lists.unreadable")}
            count={r.tags.drawings.unreadable.length}
          >
            {r.tags.drawings.unreadable.map((p) => (
              <li key={`${p.documentId}-${p.page}`} className="flex gap-2">
                <span>
                  {p.drawing} · {t("fireDetection.page", { page: p.page })}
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
  list?: FireList;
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
              kind: "fire_detection_reconciliation_item",
              anchorId: projectId,
              locator: { list, tag: null, zone_id: null },
            }}
          />
        </div>
      )}
      {count === 0 ? (
        <p className="text-muted-foreground">{t("fireDetection.lists.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-1">{children}</ul>
      )}
    </section>
  );
}
