import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useLocale, useT } from "@/i18n";
import type { SheetPreview } from "@/lib/comments/xlsx";
import { getProject } from "@/lib/projects";
import { SNAG_FIELDS, type SnagField } from "@/lib/snags/sheet";
import {
  assignSnagFn,
  getSnags,
  importSnagListFn,
  previewSnagSheetFn,
  recordSnagStateFn,
  type SnagRefusal,
  snagsSearch,
  writeBackSnagsFn,
} from "@/lib/snags/snags";
import type { SnagRow } from "@/lib/snags/snags.server";
import { filterSnags, overdue, SNAG_FILTERS, SNAG_NEXT } from "@/lib/snags/state";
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
  component: SnagsPage,
});

type Loaded = Awaited<ReturnType<typeof getSnags>> & {
  project: Awaited<ReturnType<typeof getProject>>;
};
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function download(fileName: string, base64: string) {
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
function useDay() {
  const locale = useLocale();
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" });
  const instant = new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeZone: "Europe/Paris",
  });
  return (iso: string) =>
    iso.length === 10 ? day.format(new Date(`${iso}T00:00:00Z`)) : instant.format(new Date(iso));
}

const refusalKey = (e: SnagRefusal): MessageKey => `snags.errors.${e}`;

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

function SnagCard({ snag, loaded }: { snag: SnagRow; loaded: Loaded }) {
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
    <div className="flex flex-col gap-2">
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
    <details className="text-sm">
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
function ListPanel({ loaded }: { loaded: Loaded }) {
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
