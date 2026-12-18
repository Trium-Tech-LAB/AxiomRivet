import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { SimpleSnags } from "@/components/simple/SimpleSnags";
import { ListPanel, SnagCard } from "@/components/snags/SnagParts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useT } from "@/i18n";
import type { SheetPreview } from "@/lib/comments/xlsx";
import { getProject } from "@/lib/projects";
import { SNAG_FIELDS, type SnagField } from "@/lib/snags/sheet";
import { getSnags, importSnagListFn, previewSnagSheetFn, snagsSearch } from "@/lib/snags/snags";
import { filterSnags, SNAG_FILTERS } from "@/lib/snags/state";
import { selectClass } from "@/lib/utils";

// R104: the snag list of the handover, imported from the project manager's sheet with no model;
// each snag assigned and its states recorded by a person, the states written back into a copy of
// the sheet. No capture on site, no photo, no plan.
export const Route = createFileRoute("/_app/projects/$projectId_/snags")({
  validateSearch: snagsSearch,
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, loaded] = await Promise.all([getProject({ data }), getSnags({ data })]);
    return { project, ...loaded };
  },
  component: Page,
});

/** The simple interface groups the snags in the order the work goes; `full` opens the complete screen. */
function Page() {
  const { uiMode } = Route.useRouteContext().preferences;
  const { full } = Route.useSearch();
  const { project, ...loaded } = Route.useLoaderData();
  if (uiMode === "simple" && !full) return <SimpleSnags projectId={project.id} loaded={loaded} />;
  return <SnagsPage />;
}

type Loaded = Awaited<ReturnType<typeof getSnags>> & {
  project: Awaited<ReturnType<typeof getProject>>;
};

function SnagsPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  const { rows, counts, internal, today } = loaded;
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const hydrated = useHydrated();
  const filter = search.state ?? "all";
  const shown = filterSnags(rows, filter, today).filter(
    (s) => !search.wp || (search.wp === "none" ? !s.workPackageId : s.workPackageId === search.wp),
  );
  const set = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  if (!internal)
    return (
      <section className="max-w-4xl px-5 pt-2 pb-10">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("snags.title")}
        </h1>
        <p className="mt-4 text-sm text-muted-foreground">{t("snags.empty")}</p>
      </section>
    );
  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">{t("snags.title")}</h1>
      <p className="text-sm text-muted-foreground">{t("snags.intro")}</p>
      {loaded.list && <ListPanel loaded={loaded} />}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          {t("snags.show")}
          <select
            className={selectClass}
            disabled={!hydrated}
            value={filter}
            onChange={(e) => set({ state: e.target.value as typeof filter })}
          >
            {SNAG_FILTERS.map((f) => (
              <option key={f} value={f}>
                {`${t(`snags.filters.${f}`)} (${counts[f]})`}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("snags.workPackage")}
          <select
            className={selectClass}
            disabled={!hydrated}
            value={search.wp ?? ""}
            onChange={(e) => set({ wp: e.target.value || undefined })}
          >
            <option value="">{t("snags.all")}</option>
            {loaded.packages.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
            <option value="none">{t("snags.noPackage")}</option>
          </select>
        </label>
        <span className="text-muted-foreground" role="status" data-testid="snags-shown">
          {t.plural("snags.count", shown.length)}
        </span>
      </div>
      {shown.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {rows.length === 0 ? t("snags.empty") : t("snags.none")}
        </p>
      )}
      {shown.map((s) => (
        <SnagCard key={s.id} snag={s} loaded={loaded} />
      ))}
      {loaded.canImport && <ImportPanel loaded={loaded} />}
    </section>
  );
}

const IMPORT_ERRORS = new Set<string>([
  "forbidden",
  "state",
  "counts",
  "assignee",
  "invalid",
  "unreadable",
  "unknownSheet",
  "layoutChanged",
  "tooManyRows",
  "missingFile",
  "fileTooLarge",
  "officeFileTooLarge",
  "unsupportedFormat",
]);

/** A new list: the sheet read for its columns, mapped by a person, then imported. */
function ImportPanel({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const id = useId();
  const preview = useServerFn(previewSnagSheetFn);
  const importList = useServerFn(importSnagListFn);
  const router = useRouter();
  const hydrated = useHydrated();
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<SheetPreview[] | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerRow, setHeaderRow] = useState(1);
  const [columns, setColumns] = useState<Partial<Record<SnagField, string>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const projectId = loaded.project.id;
  const sheet = sheets?.[sheetIndex];
  // The headers of the chosen row only: never another row's, which the server would refuse.
  const headers =
    sheet?.rows?.find((r) => r.row === headerRow)?.columns ??
    (sheet && headerRow === sheet.headerRow ? sheet.columns : []);
  const form = (f: File) => {
    const body = new FormData();
    body.set("projectId", projectId);
    body.set("file", f);
    return body;
  };
  const error = (code: string) =>
    setFailure(t(`snags.errors.${IMPORT_ERRORS.has(code) ? code : "unreadable"}` as MessageKey));
  // The saved mapping, offered again when the chosen sheet still has its headers.
  const prefill = (s: SheetPreview) => {
    const saved = loaded.mapping;
    const row =
      saved && saved.sheetName === s.name
        ? s.rows?.find((r) => r.row === saved.headerRow)
        : undefined;
    if (saved && row) {
      const found = Object.fromEntries(
        Object.entries(saved.columns).flatMap(([field, c]) =>
          row?.columns.some((h) => h.letter === c.column && h.header === c.header)
            ? [[field, c.column]]
            : [],
        ),
      );
      setHeaderRow(saved.headerRow);
      setColumns(found);
    } else {
      setHeaderRow(s.headerRow);
      setColumns({});
    }
  };
  return (
    <section
      aria-label={t("snags.import.title")}
      className="flex flex-col gap-3 rounded-xl border px-5 py-4"
    >
      <h2 className="font-semibold">{t("snags.import.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("snags.import.intro")}</p>
      <Label htmlFor={`${id}-file`}>{t("snags.import.file")}</Label>
      <Input
        id={`${id}-file`}
        type="file"
        accept=".xlsx"
        disabled={!hydrated}
        onChange={async (e) => {
          const chosen = e.target.files?.[0] ?? null;
          setFailure(null);
          setMessage(null);
          setSheets(null);
          setFile(chosen);
          if (!chosen) return;
          const read = await preview({ data: form(chosen) });
          if (!read.ok) return error(read.error);
          setSheets(read.sheets);
          const first = read.sheets.findIndex((s) => s.name === loaded.mapping?.sheetName);
          const index = Math.max(first, 0);
          setSheetIndex(index);
          const s = read.sheets[index];
          if (s) prefill(s);
        }}
      />
      {file && sheets && sheet && (
        <form
          className="flex flex-col gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setFailure(null);
            setMessage(null);
            const mapped = Object.fromEntries(
              SNAG_FIELDS.flatMap((f) => {
                const letter = columns[f];
                const header = headers.find((c) => c.letter === letter)?.header;
                return letter && header ? [[f, { column: letter, header }]] : [];
              }),
            );
            const body = form(file);
            body.set(
              "mapping",
              JSON.stringify({ sheetName: sheet.name, headerRow, columns: mapped }),
            );
            setPending(true);
            try {
              const done = await importList({ data: body });
              if (!done.ok) return error(done.error);
              setMessage(
                t("snags.import.done", {
                  source: done.sourceRows,
                  read: done.read,
                  unread: done.unread.length,
                  added: done.added,
                  carried: done.carried,
                  absent: done.absent,
                }),
              );
              setSheets(null);
              await router.invalidate();
            } finally {
              setPending(false);
            }
          }}
        >
          {sheets.length > 1 && (
            <label className="flex items-center gap-2 text-sm">
              <span className="w-56">{t("snags.import.sheet")}</span>
              <select
                className={selectClass}
                value={sheetIndex}
                onChange={(e) => {
                  const index = Number(e.target.value);
                  setSheetIndex(index);
                  const s = sheets[index];
                  if (s) prefill(s);
                }}
              >
                {sheets.map((s, i) => (
                  <option key={s.name} value={i}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex items-center gap-2 text-sm">
            <span className="w-56">{t("snags.import.headerRow")}</span>
            <select
              className={selectClass}
              value={headerRow}
              onChange={(e) => {
                setHeaderRow(Number(e.target.value));
                setColumns({});
              }}
            >
              {(sheet.rows ?? [{ row: sheet.headerRow, columns: sheet.columns }]).map((r) => (
                <option key={r.row} value={r.row}>
                  {`${r.row} · ${r.columns
                    .map((c) => c.header)
                    .filter(Boolean)
                    .join(" | ")
                    .slice(0, 80)}`}
                </option>
              ))}
            </select>
          </label>
          {SNAG_FIELDS.map((f) => (
            <label key={f} className="flex items-center gap-2 text-sm">
              <span className="w-56">{t(`snags.import.fields.${f}`)}</span>
              <select
                aria-label={t(`snags.import.fields.${f}`)}
                className={selectClass}
                required={f === "reference" || f === "description"}
                value={columns[f] ?? ""}
                onChange={(e) => setColumns({ ...columns, [f]: e.target.value || undefined })}
              >
                <option value="">{t("snags.import.notMapped")}</option>
                {headers
                  .filter((c) => c.header)
                  .map((c) => (
                    <option key={c.letter} value={c.letter}>
                      {`${c.letter} · ${c.header}`}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          <div>
            <Button size="sm" disabled={pending || !hydrated}>
              {t("snags.import.submit")}
            </Button>
          </div>
        </form>
      )}
      {message && (
        <p className="text-sm" role="status" data-testid="snag-import-done">
          {message}
        </p>
      )}
      {failure && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{failure}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
