import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { z } from "zod";
import { download, type Loaded, QuestionCard, RaiseForm } from "@/components/pm-questions/PmParts";
import { SimplePmQuestions } from "@/components/simple/SimplePmQuestions";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useT } from "@/i18n";
import {
  exportPmQuestionsFn,
  fillPmSheetFn,
  getPmQuestions,
  pmQuestionsSearch,
  savePmSheetTemplateFn,
} from "@/lib/pm-questions/pm-questions";
import { PM_SHEET_FIELDS, type PmSheetField } from "@/lib/pm-questions/sheet";
import { inPmFilter, PM_FILTERS } from "@/lib/pm-questions/state";
import { getProject } from "@/lib/projects";
import { previewReplyTemplate } from "@/lib/reply-sheet/functions";
import type { TemplateSheet } from "@/lib/reply-sheet/template";
import { selectClass } from "@/lib/utils";

// R94: the questions to the project manager, raised by our side from their source, recorded as
// sent and answered by a person, exported for sending (the tool sends nothing).
export const Route = createFileRoute("/_app/projects/$projectId_/pm-questions")({
  // `full` opens this complete screen from the simple interface (docs/UI-SIMPLE.md).
  validateSearch: pmQuestionsSearch.extend({ full: z.boolean().optional() }),
  loaderDeps: ({ search }) => ({
    fragment: search.fragment,
    remark: search.remark,
    entry: search.entry,
    finding: search.finding,
    relay: search.relay,
  }),
  loader: async ({ params, deps }) => {
    const data = { projectId: params.projectId };
    const [project, loaded] = await Promise.all([
      getProject({ data }),
      getPmQuestions({ data: { ...data, source: deps } }),
    ]);
    return { project, ...loaded };
  },
  component: Page,
});

/** The simple interface's questions, grouped by what is left to do, or the complete screen. */
function Page() {
  const { uiMode } = Route.useRouteContext().preferences;
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const loaded = Route.useLoaderData();
  if (uiMode === "simple" && !search.full)
    return (
      <SimplePmQuestions
        loaded={loaded}
        onRaised={() =>
          navigate({
            search: (prev) => ({
              ...prev,
              fragment: undefined,
              remark: undefined,
              entry: undefined,
              finding: undefined,
              relay: undefined,
            }),
            replace: true,
          })
        }
      />
    );
  return <PmQuestionsPage />;
}

function PmQuestionsPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  const { project, questions, counts, source, canRaise, internal } = loaded;
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const hydrated = useHydrated();
  const exportFn = useServerFn(exportPmQuestionsFn);
  const [exporting, setExporting] = useState(false);
  const shown = questions.filter(
    (q) => inPmFilter(q, search.state) && (!search.wp || q.workPackageIds.includes(search.wp)),
  );
  const set = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const clearSource = () =>
    set({
      fragment: undefined,
      remark: undefined,
      entry: undefined,
      finding: undefined,
      relay: undefined,
    });
  if (!internal)
    return (
      <section className="max-w-4xl px-5 pt-2 pb-10">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("pmQuestions.title")}
        </h1>
        <p className="mt-4 text-sm text-muted-foreground">{t("pmQuestions.empty")}</p>
      </section>
    );
  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("pmQuestions.title")}
        </h1>
        <Button
          variant="outline"
          disabled={!hydrated || exporting}
          onClick={async () => {
            setExporting(true);
            try {
              const file = await exportFn({ data: { projectId: project.id } });
              download(file.fileName, file.base64);
            } finally {
              setExporting(false);
            }
          }}
        >
          {t("pmQuestions.export.button")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("pmQuestions.intro")}</p>
      {canRaise && source && <RaiseForm loaded={loaded} source={source} onDone={clearSource} />}
      {canRaise && !source && (
        <p className="text-sm text-muted-foreground">{t("pmQuestions.howToRaise")}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          {t("pmQuestions.show")}
          <select
            className={selectClass}
            disabled={!hydrated}
            value={search.state ?? ""}
            onChange={(e) => set({ state: (e.target.value || undefined) as typeof search.state })}
          >
            <option value="">{t("pmQuestions.filters.all")}</option>
            {PM_FILTERS.map((f) => (
              <option key={f} value={f}>
                {`${t(`pmQuestions.filters.${f}`)} (${counts[f]})`}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("pmQuestions.workPackages")}
          <select
            className={selectClass}
            disabled={!hydrated}
            value={search.wp ?? ""}
            onChange={(e) => set({ wp: e.target.value || undefined })}
          >
            <option value="">{t("pmQuestions.filters.all")}</option>
            {loaded.packages.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
          </select>
        </label>
        <span className="text-muted-foreground" role="status" data-testid="pm-questions-shown">
          {t.plural("pmQuestions.count", shown.length)}
        </span>
      </div>
      {shown.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {questions.length === 0 ? t("pmQuestions.empty") : t("pmQuestions.none")}
        </p>
      )}
      {[...shown].reverse().map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          loaded={loaded}
          cited={source?.kind === "passage" ? source : null}
        />
      ))}
      <SheetPanel loaded={loaded} />
    </section>
  );
}

const SHEET_ERRORS = new Set([
  "forbidden",
  "sameHeader",
  "noTemplate",
  "layoutChanged",
  "unreadable",
  "missingFile",
  "fileTooLarge",
  "unsupportedFormat",
]);

/** The project's own question sheet: its columns mapped once, then a copy filled on demand. */
function SheetPanel({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const id = useId();
  const preview = useServerFn(previewReplyTemplate);
  const save = useServerFn(savePmSheetTemplateFn);
  const fill = useServerFn(fillPmSheetFn);
  const router = useRouter();
  const hydrated = useHydrated();
  const [sheets, setSheets] = useState<TemplateSheet[] | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [columns, setColumns] = useState<Partial<Record<PmSheetField, string>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const projectId = loaded.project.id;
  const sheet = sheets?.[sheetIndex];
  const form = (file: File) => {
    const body = new FormData();
    body.set("projectId", projectId);
    body.set("file", file);
    return body;
  };
  // The reader's refusals this panel names; any other one (an archive refused, an old format)
  // reads as a file that could not be read, never as a raw key.
  const error = (code: string) =>
    setFailure(
      t(`pmQuestions.sheet.errors.${SHEET_ERRORS.has(code) ? code : "unreadable"}` as MessageKey),
    );
  return (
    <section
      aria-label={t("pmQuestions.sheet.title")}
      className="flex flex-col gap-3 rounded-xl border px-5 py-4"
    >
      <h2 className="font-semibold">{t("pmQuestions.sheet.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("pmQuestions.sheet.intro")}</p>
      {loaded.sheetColumns && (
        <p className="text-sm" data-testid="pm-sheet-mapped">
          {t("pmQuestions.sheet.mapped")}
        </p>
      )}
      {loaded.canMap && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-template`}>{t("pmQuestions.sheet.file")}</Label>
          <Input
            id={`${id}-template`}
            type="file"
            accept=".xlsx"
            disabled={!hydrated}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              setFailure(null);
              setMessage(null);
              if (!file) return;
              const read = await preview({ data: form(file) });
              if (!read.ok) return error(read.error);
              setSheets(read.sheets);
              setSheetIndex(0);
              setColumns({});
            }}
          />
          {sheets && sheet && (
            <form
              className="flex flex-col gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const mapped = Object.fromEntries(
                  PM_SHEET_FIELDS.flatMap((f) => {
                    const letter = columns[f];
                    const header = sheet.columns.find((c) => c.letter === letter)?.header;
                    return letter && header ? [[f, { column: letter, header }]] : [];
                  }),
                );
                const saved = await save({
                  data: { projectId, columns: mapped as never },
                });
                if (!saved.ok) return error(saved.error);
                setMessage(t("pmQuestions.sheet.saved"));
                // The fill control appears once the mapping is part of the page data.
                await router.invalidate();
              }}
            >
              {sheets.length > 1 && (
                <label className="flex items-center gap-2 text-sm">
                  {t("pmQuestions.sheet.sheetName")}
                  <select
                    className={selectClass}
                    value={sheetIndex}
                    onChange={(e) => setSheetIndex(Number(e.target.value))}
                  >
                    {sheets.map((s, i) => (
                      <option key={s.name} value={i}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {PM_SHEET_FIELDS.map((f) => (
                <label key={f} className="flex items-center gap-2 text-sm">
                  <span className="w-56">{t(`pmQuestions.sheet.fields.${f}`)}</span>
                  <select
                    className={selectClass}
                    required={f === "reference" || f === "body"}
                    value={columns[f] ?? ""}
                    onChange={(e) => setColumns({ ...columns, [f]: e.target.value || undefined })}
                  >
                    <option value="">{t("pmQuestions.sheet.notMapped")}</option>
                    {sheet.columns.map((c) => (
                      <option key={c.letter} value={c.letter}>
                        {`${c.letter} · ${c.header}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <div>
                <Button size="sm">{t("pmQuestions.sheet.save")}</Button>
              </div>
            </form>
          )}
        </div>
      )}
      {loaded.sheetColumns && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-fill`}>{t("pmQuestions.sheet.fill")}</Label>
          <Input
            id={`${id}-fill`}
            type="file"
            accept=".xlsx"
            disabled={!hydrated}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              setFailure(null);
              setMessage(null);
              if (!file) return;
              const filled = await fill({ data: form(file) });
              if (!filled.ok) return error(filled.error);
              download(filled.fileName, filled.base64);
              setMessage(
                [
                  t("pmQuestions.sheet.filled", { added: filled.added, updated: filled.updated }),
                  filled.notWritten.length > 0
                    ? t("pmQuestions.sheet.notWritten", { cells: filled.notWritten.join(", ") })
                    : "",
                ]
                  .filter(Boolean)
                  .join(" "),
              );
            }}
          />
        </div>
      )}
      {message && (
        <p className="text-sm" role="status">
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
