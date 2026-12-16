import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { GapList } from "@/components/fire-safety/GapList";
import { SourceButton } from "@/components/source/SourceViewer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import { getPoints, recordPointsReadingFn } from "@/lib/points/points";
import type { ReadingOutcome } from "@/lib/points/points.server";
import type { LineIn, PointsList, RowRef } from "@/lib/points/reconcile";
import { selectClass } from "@/lib/utils";

// R100, part 2: the control points list set against the equipment list, for the presence of each
// tag only. Possible gaps only, each with its sources; what is found is counted, never listed;
// nothing here is a check result.

export const Route = createFileRoute("/_app/projects/$projectId_/points")({
  loader: ({ params }) => getPoints({ data: { projectId: params.projectId } }),
  component: PointsPage,
});

type Data = Awaited<ReturnType<typeof getPoints>>;
type Refusal = Extract<ReadingOutcome, { ok: false }>["error"];

function PointsPage() {
  const t = useT();
  const data = Route.useLoaderData();
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">{t("points.title")}</h1>
      <FireSafetyStatement>
        <p className="text-muted-foreground">{t("points.fireSafety")}</p>
      </FireSafetyStatement>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("points.intro")}</p>
      <p data-testid="points-indicative" className="text-sm font-medium">
        {t("points.indicative")}
      </p>
      {data.external ? (
        <p className="text-sm">{t("points.external")}</p>
      ) : (
        <>
          <Lists data={data} />
          <Reconciliation data={data} />
        </>
      )}
    </section>
  );
}

/** The current points lists the reader reads, each with its reading in force or none. */
function Lists({ data }: { data: Data }) {
  const t = useT();
  if (!("canRecord" in data)) return null;
  return (
    <section
      aria-label={t("points.lists.title")}
      data-testid="points-lists"
      className="flex flex-col gap-3 text-sm"
    >
      <h2 className="text-lg font-semibold">{t("points.lists.title")}</h2>
      {data.documents.length === 0 && <p>{t("points.lists.none")}</p>}
      {data.documents.map((d) => (
        <div
          key={d.id}
          data-testid={`points-document-${d.label}`}
          className="flex flex-col gap-2 rounded-lg border p-3"
        >
          <p className="font-medium">{d.label}</p>
          <p>
            {d.reading
              ? t("points.lists.reading", {
                  sheet: d.reading.sheet,
                  column: d.reading.tagColumn,
                  header: d.reading.headerRow,
                  packages: d.reading.scope
                    .map((s) => data.packages[s] ?? t("points.lists.unknownPackage"))
                    .join(", "),
                })
              : t("points.lists.notMapped")}
          </p>
          {data.canRecord && <ReadingForm data={data} document={d} />}
        </div>
      ))}
    </section>
  );
}

function ReadingForm({ data, document: d }: { data: Data; document: Data["documents"][number] }) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction<Refusal>((e) => `points.errors.${e}` as MessageKey);
  const scope = d.reading?.scope ?? (d.workPackageId ? [d.workPackageId] : []);
  return (
    <form
      aria-label={t("points.form.title", { document: d.label })}
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void act(() =>
          recordPointsReadingFn({
            data: {
              documentId: d.id,
              sheet: String(form.get("sheet") ?? ""),
              headerRow: Number(form.get("header")),
              tagColumn: String(form.get("column") ?? ""),
              scope: form.getAll("scope").map(String),
            },
          }),
        );
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-sheet`}>{t("points.form.sheet")}</Label>
        <select
          id={`${id}-sheet`}
          name="sheet"
          className={selectClass}
          defaultValue={d.reading?.sheet ?? d.sheets[0]}
        >
          {d.sheets.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-header`}>{t("points.form.headerRow")}</Label>
        <Input
          id={`${id}-header`}
          name="header"
          type="number"
          min={0}
          step={1}
          required
          defaultValue={d.reading?.headerRow ?? 1}
          className="w-24"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-column`}>{t("points.form.tagColumn")}</Label>
        <Input
          id={`${id}-column`}
          name="column"
          required
          pattern="[A-Za-z]{1,3}"
          defaultValue={d.reading?.tagColumn ?? "A"}
          className="w-20"
        />
      </div>
      <fieldset className="flex flex-wrap items-center gap-2">
        <legend className="text-sm">{t("points.form.scope")}</legend>
        {Object.entries(data.packages).map(([packageId, code]) => (
          <label key={packageId} className="flex items-center gap-1">
            <input
              type="checkbox"
              name="scope"
              value={packageId}
              defaultChecked={scope.includes(packageId)}
            />
            {code}
          </label>
        ))}
      </fieldset>
      <Button size="sm" disabled={busy}>
        {t("points.form.record")}
      </Button>
      {errorAlert}
    </form>
  );
}

function RowSource({ source: s }: { source: RowRef }) {
  const t = useT();
  return (
    <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
      <span>{t("points.source", { document: s.list.document, cell: s.row.cell })}</span>
      <SourceButton source={{ fragmentId: s.row.fragmentId, passage: s.row.passage }} />
    </span>
  );
}

function Reconciliation({ data }: { data: Data }) {
  const t = useT();
  const { projectId } = Route.useParams();
  const r = data.reconciliation;
  if (!r) return null;
  const c = r.counts;
  const empty = t("points.gaps.empty");
  const feedback = (anchorId: string, list: PointsList, tag: string | null) => (
    <FeedbackButton
      computed={{
        kind: "points_reconciliation_item",
        anchorId,
        locator: { list, tag, zone_id: null },
      }}
    />
  );
  const whole = (list: PointsList) => (r.listsRead ? feedback(projectId, list, null) : undefined);
  const lineLabel = (e: LineIn) =>
    [e.tag, e.designation, data.packages[e.workPackageId]].filter(Boolean).join(" · ");
  return (
    <>
      {!data.pattern && <p className="text-sm">{t("points.noPattern")}</p>}
      {!r.listsRead && (
        <p data-testid="points-no-list" className="text-sm">
          {t("points.noReading")}
        </p>
      )}
      <section
        aria-label={t("points.counts.title")}
        data-testid="points-counts"
        className="flex flex-col gap-1 text-sm"
      >
        <h2 className="text-lg font-semibold">{t("points.counts.title")}</h2>
        <p>
          {t("points.counts.inScope", { count: c.inScope })} ·{" "}
          {t("points.counts.found", { count: c.found })} ·{" "}
          {t("points.counts.outOfScope", { count: c.outOfScope })}
        </p>
        <p>
          {t("points.counts.rows", { count: c.rows, tagged: c.rowsWithTag })} ·{" "}
          {t("points.counts.tags", { count: c.tags, onList: c.tagsOnList })}
        </p>
      </section>
      <GapList
        testId="points-line_not_in_points"
        title={t("points.gaps.line_not_in_points")}
        count={r.line_not_in_points.length}
        empty={empty}
        feedback={whole("line_not_in_points")}
      >
        {r.line_not_in_points.map((e) => (
          <li key={e.id} data-testid={`point-${e.tag}`} className="flex flex-col gap-1">
            <span>{lineLabel(e)}</span>
            {feedback(e.id, "line_not_in_points", e.tag)}
          </li>
        ))}
      </GapList>
      <GapList
        testId="points-points_not_on_list"
        title={t("points.gaps.points_not_on_list")}
        count={r.points_not_on_list.length}
        empty={empty}
        feedback={whole("points_not_on_list")}
      >
        {r.points_not_on_list.map((p) => (
          <li
            key={`${p.row.id}-${p.tag}`}
            data-testid={`point-${p.tag}`}
            className="flex flex-col gap-1"
          >
            <span>{p.tag}</span>
            <RowSource source={p} />
            {feedback(p.row.id, "points_not_on_list", p.tag)}
          </li>
        ))}
      </GapList>
      <GapList
        testId="points-shared_tag"
        title={t("points.gaps.shared_tag")}
        count={r.shared_tag.length}
        empty={empty}
        feedback={whole("shared_tag")}
      >
        {r.shared_tag.map(({ line, rows }) => (
          <li key={line.id} data-testid={`point-${line.tag}`} className="flex flex-col gap-1">
            <span>{lineLabel(line)}</span>
            {rows.map((s) => (
              <RowSource key={s.row.id} source={s} />
            ))}
            {feedback(line.id, "shared_tag", line.tag)}
          </li>
        ))}
      </GapList>
      <GapList
        testId="points-row_not_read"
        title={t("points.gaps.row_not_read")}
        count={r.row_not_read.length}
        empty={empty}
        feedback={whole("row_not_read")}
      >
        {r.row_not_read.map((n) => (
          <li
            key={n.row.id}
            data-testid={`point-row-${n.row.cell}`}
            className="flex flex-col gap-1"
          >
            <span>{t(`points.reasons.${n.reason}`)}</span>
            <RowSource source={n} />
            {feedback(n.row.id, "row_not_read", null)}
          </li>
        ))}
      </GapList>
      <GapList
        testId="points-not_sought"
        title={t("points.gaps.not_sought")}
        count={r.not_sought.length}
        empty={empty}
        feedback={whole("not_sought")}
      >
        {r.not_sought.map((e) => (
          <li key={e.id} data-testid={`point-${e.tag}`} className="flex flex-col gap-1">
            <span>{lineLabel(e)}</span>
            {feedback(e.id, "not_sought", e.tag)}
          </li>
        ))}
      </GapList>
    </>
  );
}
