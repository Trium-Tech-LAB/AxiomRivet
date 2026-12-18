import { createFileRoute, useHydrated } from "@tanstack/react-router";
import { useId, useState } from "react";
import { SupplyCell, SupplyLists } from "@/components/equipment/Supplies";
import type { PageTarget } from "@/components/review/PdfPage";
import { SimpleSupplies } from "@/components/simple/SimpleSupplies";
import { SourceButton, SourceViewer } from "@/components/source/SourceViewer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useDateFormat, useT } from "@/i18n";
import {
  clearEquipmentFlag,
  type EquipmentDrawing,
  type EquipmentLine,
  getEquipment,
  placeTag,
  type Refusal,
  recordLine,
} from "@/lib/equipment/equipment";
import { linesForTag } from "@/lib/equipment/lines";
import { getSupplies, type SuppliesRead } from "@/lib/supplies/supplies";
import { selectClass } from "@/lib/utils";

export const Route = createFileRoute("/_app/projects/$projectId_/equipment")({
  // `full` opens the complete screen from the simple interface (docs/UI-SIMPLE.md).
  validateSearch: (search: Record<string, unknown>): { full?: boolean } =>
    search.full === true || search.full === "true" ? { full: true } : {},
  loader: async ({ params }) => {
    const [equipment, supplies] = await Promise.all([
      getEquipment({ data: { projectId: params.projectId } }),
      getSupplies({ data: { projectId: params.projectId } }),
    ]);
    return { equipment, supplies };
  },
  component: Page,
});

/** The simple interface shows the long-lead supplies; `full` opens the complete equipment screen. */
function Page() {
  const { uiMode } = Route.useRouteContext().preferences;
  const { full } = Route.useSearch();
  const { equipment, supplies } = Route.useLoaderData();
  const { projectId } = Route.useParams();
  if (uiMode === "simple" && !full)
    return <SimpleSupplies projectId={projectId} equipment={equipment} supplies={supplies} />;
  return <EquipmentPage />;
}

type Data = Awaited<ReturnType<typeof getEquipment>>;

const refusalKey = (error: Refusal): MessageKey => `equipment.errors.${error}`;

function EquipmentPage() {
  const t = useT();
  const { equipment: data, supplies } = Route.useLoaderData();
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <section className="flex max-w-7xl flex-col gap-6 px-5 pt-2 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
        {t("equipment.title")}
      </h1>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("equipment.intro")}</p>
      {data.external ? (
        <p className="text-sm">{t("equipment.external")}</p>
      ) : (
        <>
          <LinesTable data={data} supplies={supplies} onOpen={setSelected} />
          {supplies && <SupplyLists read={supplies} packageCode={(id) => packageCode(data, id)} />}
          {data.canWrite && <LineForm data={data} />}
          {data.canWrite && <Proposals data={data} />}
          <Drawings data={data} selected={selected} setSelected={setSelected} />
        </>
      )}
    </section>
  );
}

const packageCode = (data: Data, id: string | null) =>
  data.workPackages.find((w) => w.id === id)?.code ?? "";

function Datasheet({ line }: { line: EquipmentLine }) {
  const t = useT();
  const d = line.datasheet;
  if (!d) return <span className="text-muted-foreground">{t("equipment.noDatasheet")}</span>;
  return (
    <span data-testid="equipment-datasheet">
      {d.code} &middot; {t("equipment.index", { index: d.index ?? "–" })} &middot;{" "}
      {d.visaCode ? t("equipment.visa", { code: d.visaCode }) : t("equipment.noVisa")} &middot;{" "}
      {d.status ? t(`register.statuses.${d.status}`) : ""}
    </span>
  );
}

function Flags({ line, canWrite }: { line: EquipmentLine; canWrite: boolean }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction(refusalKey);
  if (line.flags.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1" data-testid="equipment-flags">
      {line.flags.map((f) => (
        <li key={f.id} className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{t("equipment.toUpdate")}</span>
          <span>
            {f.cause === "new_index"
              ? t("equipment.reasons.new_index", { entry: f.source, index: f.index ?? "" })
              : t("equipment.reasons.remark", { entry: f.source })}{" "}
            ({t(`equipment.via.${f.via}`)})
            {f.remark && <q className="ml-1 text-muted-foreground">{f.remark.slice(0, 200)}</q>}
          </span>
          {canWrite &&
            (["updated", "no_change"] as const).map((outcome) => (
              <Button
                key={outcome}
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void act(() => clearEquipmentFlag({ data: { flagId: f.id, outcome } }))
                }
              >
                {t(`equipment.clear.${outcome}`)}
              </Button>
            ))}
        </li>
      ))}
      {errorAlert}
    </ul>
  );
}

function LinesTable({
  data,
  supplies,
  onOpen,
}: {
  data: Data;
  supplies: SuppliesRead | null;
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const dateTime = useDateFormat({ dateStyle: "short", timeStyle: "short" });
  const hydrated = useHydrated();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section aria-label={t("equipment.lines.title")} className="flex flex-col gap-2 text-sm">
      <h2 className="text-lg font-semibold">
        {t("equipment.lines.title")} ({data.lines.length})
      </h2>
      {data.lines.length === 0 ? (
        <p>{t("equipment.lines.none")}</p>
      ) : (
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b">
              <th className="py-1 pr-3">{t("equipment.columns.tag")}</th>
              <th className="py-1 pr-3">{t("equipment.columns.designation")}</th>
              <th className="py-1 pr-3">{t("equipment.columns.workPackage")}</th>
              <th className="py-1 pr-3">{t("equipment.columns.datasheet")}</th>
              <th className="py-1 pr-3">{t("equipment.columns.remarks")}</th>
              <th className="py-1 pr-3">{t("supplies.column")}</th>
              <th className="py-1" />
            </tr>
          </thead>
          <tbody>
            {data.lines.map((l) => (
              <tr
                key={l.id}
                id={`item-${l.id}`}
                aria-label={`${l.tag} ${packageCode(data, l.workPackageId)}`}
                data-testid="equipment-row"
                className="border-b align-top"
              >
                <td className="py-1 pr-3 font-medium">{l.tag}</td>
                <td className="py-1 pr-3">
                  {l.designation}
                  <Flags line={l} canWrite={data.canWrite} />
                  {editing === l.id && (
                    <LineForm data={data} line={l} onDone={() => setEditing(null)} />
                  )}
                  {l.versions.length > 1 && (
                    <details className="text-muted-foreground">
                      <summary>{t("equipment.versions", { count: l.versions.length })}</summary>
                      <ul>
                        {l.versions.map((v) => (
                          <li key={v.id}>
                            {dateTime.format(new Date(v.createdAt))} &middot; {v.designation}
                            {v.datasheet && <> &middot; {v.datasheet}</>} &middot;{" "}
                            {t(`equipment.origins.${v.origin}`)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </td>
                <td className="py-1 pr-3">{packageCode(data, l.workPackageId)}</td>
                <td className="py-1 pr-3">
                  <Datasheet line={l} />
                </td>
                <td className="py-1 pr-3 tabular-nums">{l.datasheet?.openRemarks ?? 0}</td>
                <td className="py-1 pr-3">
                  <SupplyCell
                    equipmentId={l.id}
                    tag={l.tag}
                    supply={supplies?.supplies.find((s) => s.equipmentId === l.id)}
                    canWrite={data.canWrite}
                  />
                </td>
                <td className="flex gap-1 py-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!hydrated}
                    onClick={() => onOpen(l.id)}
                  >
                    {t("equipment.lines.open")}
                  </Button>
                  {data.canWrite && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!hydrated}
                      onClick={() => setEditing(editing === l.id ? null : l.id)}
                    >
                      {t("equipment.lines.update")}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** A new line by hand, or a new version of `line`. */
function LineForm({
  data,
  line,
  onDone,
}: {
  data: Data;
  line?: EquipmentLine;
  onDone?: () => void;
}) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction(refusalKey);
  const [workPackageId, setWorkPackageId] = useState(
    line?.workPackageId ?? data.workPackages[0]?.id ?? "",
  );
  return (
    <form
      aria-label={line ? t("equipment.form.update", { tag: line.tag }) : t("equipment.form.title")}
      className="flex flex-wrap items-end gap-3 rounded-lg border p-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void act(() =>
          recordLine({
            data: {
              workPackageId,
              tag: line?.tag ?? String(form.get("tag") ?? ""),
              designation: String(form.get("designation") ?? ""),
              datasheetEntryId: String(form.get("datasheet") ?? "") || null,
              origin: "manual",
              sourceId: null,
            },
          }),
        ).then((done) => done.ok && onDone?.());
      }}
    >
      {!line && (
        <>
          <h2 className="w-full text-lg font-semibold">{t("equipment.form.title")}</h2>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-wp`}>{t("equipment.columns.workPackage")}</Label>
            <select
              id={`${id}-wp`}
              className={selectClass}
              value={workPackageId}
              onChange={(e) => setWorkPackageId(e.target.value)}
            >
              {data.workPackages.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-tag`}>{t("equipment.columns.tag")}</Label>
            <Input id={`${id}-tag`} name="tag" required className="w-32" />
          </div>
        </>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-designation`}>{t("equipment.columns.designation")}</Label>
        <Input
          id={`${id}-designation`}
          name="designation"
          required
          defaultValue={line?.designation}
          className="w-72"
        />
      </div>
      <DatasheetSelect
        data={data}
        id={`${id}-datasheet`}
        workPackageId={workPackageId}
        defaultValue={line?.datasheet?.entryId}
      />
      <Button type="submit" disabled={busy || !workPackageId}>
        {t("equipment.form.save")}
      </Button>
      {errorAlert}
    </form>
  );
}

function DatasheetSelect({
  data,
  id,
  workPackageId,
  defaultValue,
}: {
  data: Data;
  id: string;
  workPackageId: string | null;
  defaultValue?: string;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{t("equipment.columns.datasheet")}</Label>
      <select id={id} name="datasheet" className={selectClass} defaultValue={defaultValue ?? ""}>
        <option value="">{t("equipment.noDatasheet")}</option>
        {data.datasheets
          .filter((d) => d.workPackageId === null || d.workPackageId === workPackageId)
          .map((d) => (
            <option key={d.entryId} value={d.entryId}>
              {d.code}
            </option>
          ))}
      </select>
    </div>
  );
}

function Proposals({ data }: { data: Data }) {
  const t = useT();
  return (
    <section aria-label={t("equipment.proposals.title")} className="flex flex-col gap-2 text-sm">
      <h2 className="text-lg font-semibold">
        {t("equipment.proposals.title")} ({data.proposals.length})
      </h2>
      <p className="text-muted-foreground">
        {data.patternSet ? t("equipment.proposals.text") : t("equipment.proposals.noPattern")}
      </p>
      <ul className="flex flex-col gap-2">
        {data.proposals.map((p) => (
          <Proposal key={`${p.tag}-${p.workPackageId}`} data={data} proposal={p} />
        ))}
      </ul>
    </section>
  );
}

function Proposal({ data, proposal: p }: { data: Data; proposal: Data["proposals"][number] }) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction(refusalKey);
  const [workPackageId, setWorkPackageId] = useState(
    p.workPackageId ?? data.workPackages[0]?.id ?? "",
  );
  return (
    <li aria-label={p.tag} className="rounded-md border p-3">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void act(() =>
            recordLine({
              data: {
                workPackageId,
                tag: p.tag,
                designation: String(form.get("designation") ?? ""),
                datasheetEntryId: String(form.get("datasheet") ?? "") || null,
                origin: p.origin,
                sourceId: p.sourceId,
              },
            }),
          );
        }}
      >
        <span className="flex w-full flex-wrap items-center gap-2">
          <span className="font-medium">{p.tag}</span>
          <span className="text-muted-foreground">
            {t(`equipment.origins.${p.origin}`)} &middot; {p.label}
            {p.page !== null && <> &middot; {t("tags.page", { page: p.page })}</>}
          </span>
          {p.origin !== "drawing" && p.origin !== "note" && (
            <SourceButton source={{ fragmentId: p.sourceId, passage: p.passage }} />
          )}
        </span>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-wp`}>{t("equipment.columns.workPackage")}</Label>
          <select
            id={`${id}-wp`}
            className={selectClass}
            value={workPackageId}
            disabled={p.workPackageId !== null}
            onChange={(e) => setWorkPackageId(e.target.value)}
          >
            {data.workPackages.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-designation`}>{t("equipment.columns.designation")}</Label>
          <Input
            id={`${id}-designation`}
            name="designation"
            required
            defaultValue={p.origin === "drawing" ? "" : p.passage.slice(0, 500)}
            className="w-96"
          />
        </div>
        <DatasheetSelect data={data} id={`${id}-datasheet`} workPackageId={workPackageId} />
        <Button type="submit" disabled={busy}>
          {t("equipment.proposals.confirm")}
        </Button>
        {errorAlert}
      </form>
    </li>
  );
}

/** A drawing beside its equipment: tags read in its text layer or placed by hand open their line. */
function Drawings({
  data,
  selected,
  setSelected,
}: {
  data: Data;
  selected: string | null;
  setSelected: (id: string | null) => void;
}) {
  const t = useT();
  const id = useId();
  const [documentId, setDocumentId] = useState(data.drawings[0]?.documentId ?? "");
  const drawing = data.drawings.find((d) => d.documentId === documentId);
  // A tag clicked that opens no line, or several (a drawing common to every package).
  const [clicked, setClicked] = useState<{ tag: string; ids: string[] } | null>(null);
  // The page the viewer reports, kept with its drawing: a report never applies to another one,
  // and choosing the drawing already shown keeps it (the viewer does not report it again).
  const [reported, setPage] = useState<{
    documentId: string;
    page: number;
    hasText: boolean;
  } | null>(null);
  const page = reported && reported.documentId === documentId ? reported : null;
  // The line being placed: placing stops when another line is shown.
  const [placing, setPlacing] = useState<string | null>(null);
  const { act, errorAlert } = useAction(refusalKey);
  // A choice before hydration would be lost.
  const hydrated = useHydrated();
  const line = data.lines.find((l) => l.id === selected);
  const canPlace =
    !!line &&
    !!drawing &&
    data.canWrite &&
    (drawing.workPackageId === null || drawing.workPackageId === line.workPackageId);
  const isPlacing = canPlace && placing !== null && placing === line?.id;

  const open = (tag: string, ids: string[]) => {
    setClicked(ids.length === 1 ? null : { tag, ids });
    setSelected(ids.length === 1 ? (ids[0] ?? null) : null);
  };
  const targets = (d: EquipmentDrawing) => (on: number) => [
    ...d.occurrences
      .filter((o) => o.page === on)
      .map(
        (o): PageTarget => ({
          key: o.id,
          label: o.tag,
          rect: o.rect,
          active:
            line?.key === o.key &&
            (d.workPackageId === null || d.workPackageId === line.workPackageId),
          onClick: () =>
            open(
              o.tag,
              linesForTag(data.lines, o.key, d.workPackageId).map((l) => l.id),
            ),
        }),
      ),
    ...d.placements
      .filter((p) => p.page === on)
      .flatMap((p): PageTarget[] => {
        const placed = data.lines.find((l) => l.id === p.equipment_id);
        return placed
          ? [
              {
                key: `placed-${p.equipment_id}`,
                label: placed.tag,
                at: [p.x, p.y],
                active: placed.id === selected,
                onClick: () => open(placed.tag, [placed.id]),
              },
            ]
          : [];
      }),
  ];
  const onPage =
    drawing && page ? drawing.occurrences.filter((o) => o.page === page.page).length : 0;
  const notice = !drawing
    ? null
    : page?.hasText === false && onPage === 0
      ? t("equipment.viewer.noText")
      : drawing.pages === null
        ? t("equipment.viewer.notRead")
        : page && onPage === 0
          ? t("equipment.viewer.noneRead")
          : null;
  // The list beside the drawing: the lines of its work package, or all for a common drawing.
  const beside = drawing
    ? data.lines.filter(
        (l) => drawing.workPackageId === null || l.workPackageId === drawing.workPackageId,
      )
    : [];

  return (
    <section aria-label={t("equipment.viewer.title")} className="flex flex-col gap-3 text-sm">
      <h2 className="text-lg font-semibold">{t("equipment.viewer.title")}</h2>
      {data.drawings.length === 0 ? (
        <p>{t("equipment.viewer.none")}</p>
      ) : (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-drawing`}>{t("equipment.viewer.drawing")}</Label>
          <select
            id={`${id}-drawing`}
            className={`${selectClass} w-fit`}
            value={documentId}
            disabled={!hydrated}
            onChange={(e) => {
              setDocumentId(e.target.value);
              setPlacing(null);
              setClicked(null);
            }}
          >
            {data.drawings.map((d) => (
              <option key={d.documentId} value={d.documentId}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {notice && (
        <p role="status" data-testid="equipment-notice" className="rounded-md border p-3">
          {notice}
        </p>
      )}
      {drawing && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="h-[75vh] min-h-0 rounded-md border" data-testid="equipment-drawing">
            <SourceViewer
              key={drawing.documentId}
              source={{ documentId: drawing.documentId, page: 1 }}
              overlay={{
                targets: targets(drawing),
                onPage: (on, hasText) =>
                  setPage({ documentId: drawing.documentId, page: on, hasText }),
                onPlace:
                  isPlacing && line
                    ? (on, x, y) => {
                        setPlacing(null);
                        void act(() =>
                          placeTag({
                            data: {
                              equipmentId: line.id,
                              documentId: drawing.documentId,
                              page: on,
                              x,
                              y,
                            },
                          }),
                        );
                      }
                    : undefined,
              }}
            />
          </div>
          <aside
            aria-label={t("equipment.panel.title")}
            className="flex min-h-0 flex-col gap-3 overflow-auto"
          >
            {errorAlert}
            {clicked && (
              <div data-testid="equipment-clicked" className="rounded-md border p-3">
                {clicked.ids.length === 0 ? (
                  t("equipment.panel.notListed", { tag: clicked.tag })
                ) : (
                  <>
                    {t("equipment.panel.several", { tag: clicked.tag })}
                    <ul>
                      {clicked.ids.map((lineId) => (
                        <li key={lineId}>
                          <Button
                            variant="link"
                            disabled={!hydrated}
                            onClick={() => open(clicked.tag, [lineId])}
                          >
                            {clicked.tag}{" "}
                            {packageCode(
                              data,
                              data.lines.find((l) => l.id === lineId)?.workPackageId ?? null,
                            )}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
            {line ? (
              <LinePanel
                key={line.id}
                data={data}
                line={line}
                placing={isPlacing}
                canPlace={canPlace}
                onPlace={() => setPlacing(isPlacing ? null : line.id)}
              />
            ) : (
              <nav aria-label={t("equipment.panel.list")} className="flex flex-col gap-1">
                <h3 className="font-medium">{t("equipment.panel.list")}</h3>
                {beside.map((l) => (
                  <Button
                    key={l.id}
                    variant="outline"
                    size="sm"
                    className="justify-start"
                    disabled={!hydrated}
                    onClick={() => setSelected(l.id)}
                  >
                    {l.tag} &middot; {l.designation}
                  </Button>
                ))}
              </nav>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}

function LinePanel({
  data,
  line,
  placing,
  canPlace,
  onPlace,
}: {
  data: Data;
  line: EquipmentLine;
  placing: boolean;
  canPlace: boolean;
  onPlace: () => void;
}) {
  const t = useT();
  const hydrated = useHydrated();
  const values = line.datasheet?.values ?? [];
  // The value shown highlighted on the datasheet: the first one read, until another is chosen.
  const [shown, setShown] = useState(0);
  const value = values[shown] ?? values[0];
  return (
    <div data-testid="equipment-line" className="flex flex-col gap-2 rounded-md border p-3">
      <h3 className="text-base font-semibold">
        {line.tag} &middot; {packageCode(data, line.workPackageId)}
      </h3>
      <p>{line.designation}</p>
      <Datasheet line={line} />
      <p>{t("equipment.openRemarks", { count: line.datasheet?.openRemarks ?? 0 })}</p>
      <Flags line={line} canWrite={data.canWrite} />
      {canPlace && (
        <Button size="sm" variant="outline" disabled={!hydrated} onClick={onPlace}>
          {placing
            ? t("equipment.viewer.cancelPlace")
            : t("equipment.viewer.place", { tag: line.tag })}
        </Button>
      )}
      {placing && <p role="status">{t("equipment.viewer.placing", { tag: line.tag })}</p>}
      {values.length > 0 && (
        <div className="flex flex-col gap-1" data-testid="equipment-values">
          <p className="text-sm font-medium">{t("equipment.values.title")}</p>
          <p className="text-xs text-muted-foreground">{t("validation.featureIndicative")}</p>
          <div className="flex flex-wrap gap-1">
            {values.map((v, i) => (
              <Button
                key={v.fragmentId + v.passage}
                size="sm"
                variant={value === v ? "default" : "outline"}
                disabled={!hydrated}
                aria-pressed={value === v}
                onClick={() => setShown(i)}
                data-testid="equipment-value"
              >
                {v.value ? `${v.value}${v.unit ? ` ${v.unit}` : ""}` : v.passage.slice(0, 40)}
              </Button>
            ))}
          </div>
        </div>
      )}
      {line.datasheet?.documentId && (
        <div className="h-[50vh] min-h-0 rounded-md border" data-testid="equipment-datasheet-view">
          <SourceViewer
            key={value ? value.fragmentId + value.passage : line.datasheet.documentId}
            source={
              value
                ? { fragmentId: value.fragmentId, passage: value.passage }
                : { documentId: line.datasheet.documentId }
            }
          />
        </div>
      )}
    </div>
  );
}
