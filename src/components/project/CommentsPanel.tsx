import { useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { COMMENT_HEADER, columnsAt, startingHeaderRow } from "@/lib/comments/header-row";
import {
  type CommentImportResult,
  type CommentSource,
  importComments,
  type listCommentSources,
  previewReviewSheet,
  type SavedMapping,
} from "@/lib/comments/import";
import type { Anchor, SkippedEntry } from "@/lib/comments/types";
import type { SheetPreview } from "@/lib/comments/xlsx";
import type { UploadErrorCode } from "@/lib/specification/import";
import { selectClass } from "@/lib/utils";

type Sources = Awaited<ReturnType<typeof listCommentSources>>;
type FileKind = CommentSource["type"];

function kindOf(name: string): FileKind | null {
  const extension = name.toLowerCase().split(".").pop();
  if (extension === "xlsx") return "review_sheet";
  if (extension === "pdf") return "annotated_pdf";
  if (extension === "bcf" || extension === "bcfzip") return "bcf";
  return null;
}

/**
 * Where a remark sits in its source. `short` leaves out a BCF topic's identifier, a long code that
 * means nothing in a list; the detail, the skipped entries and the exports keep it.
 */
export function AnchorLabel({ anchor, short = false }: { anchor: Anchor; short?: boolean }) {
  const t = useT();
  if (anchor.kind === "cell")
    return <>{t("anchor.cell", { sheet: anchor.sheet, cell: anchor.cell })}</>;
  if (anchor.kind === "pdf") return <>{t("anchor.pdf", { page: anchor.page })}</>;
  if (short) return <>{t("anchor.bcfShort")}</>;
  return <>{t("anchor.bcf", { topic: anchor.topic })}</>;
}

function ReconciliationView({
  fileName,
  sourceEntries,
  created,
  skipped,
}: {
  fileName: string;
  sourceEntries: number;
  created: number;
  skipped: SkippedEntry[];
}) {
  const t = useT();
  return (
    <div className="rounded-md border">
      <h3 className="border-b px-4 py-2 text-sm font-medium">{fileName}</h3>
      <dl className="grid grid-cols-3 gap-4 px-4 py-3 text-sm">
        <div>
          <dt className="text-muted-foreground">{t("comments.sourceEntries")}</dt>
          <dd className="text-lg font-semibold tabular-nums" data-testid="source-entries">
            {sourceEntries}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("comments.created")}</dt>
          <dd className="text-lg font-semibold tabular-nums" data-testid="comments-created">
            {created}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("comments.skipped")}</dt>
          <dd className="text-lg font-semibold tabular-nums" data-testid="entries-skipped">
            {skipped.length}
          </dd>
        </div>
      </dl>
      {skipped.length > 0 && (
        <ul className="border-t px-4 py-2 text-sm" aria-label={t("comments.skippedList")}>
          {skipped.map((entry) => (
            <li key={JSON.stringify(entry.anchor)} className="py-1">
              <AnchorLabel anchor={entry.anchor} /> — {t(`comments.skipReasons.${entry.reason}`)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Where the remarks are in a review sheet: the sheet, the columns and the review code cell. */
export function SheetMapping({
  sheets,
  sheet,
  onSheet,
  mapping,
  onMapping,
}: {
  sheets: SheetPreview[];
  sheet: string;
  onSheet: (sheet: string) => void;
  mapping: Record<string, string>;
  onMapping: (mapping: Record<string, string>) => void;
}) {
  const t = useT();
  const id = useId();
  const selected = sheets.find((s) => s.name === sheet);
  const headerRow = Number(mapping.headerRow) || selected?.headerRow || 1;
  const columns = columnsAt(selected, headerRow);
  const rows = selected?.rows ?? [];
  return (
    <fieldset className="flex flex-wrap items-end gap-4 rounded-md border p-4">
      <legend className="px-1 text-sm font-medium">{t("comments.mapping")}</legend>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-sheet`}>{t("comments.sheet")}</Label>
        <select
          id={`${id}-sheet`}
          className={selectClass}
          value={sheet}
          onChange={(event) => onSheet(event.target.value)}
        >
          {sheets.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      {/* A title block above the headers: the person says which row holds them (audit lot 4). */}
      {rows.length > 1 && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-header-row`}>{t("comments.headerRow")}</Label>
          <select
            id={`${id}-header-row`}
            className={`${selectClass} max-w-xs`}
            value={headerRow}
            onChange={(event) => {
              const row = Number(event.target.value);
              // The columns are those of the new row: the fields start again from it.
              onMapping({
                ...defaultMapping(selected, row),
                ...(mapping.codeCell && { codeCell: mapping.codeCell }),
              });
            }}
          >
            {rows.map((r) => (
              <option key={r.row} value={r.row}>
                {t("comments.headerRowOption", {
                  row: r.row,
                  headers: r.columns
                    .map((c) => c.header)
                    .filter(Boolean)
                    .join(" · ")
                    .slice(0, 80),
                })}
              </option>
            ))}
          </select>
        </div>
      )}
      {FIELDS.map(([field, label]) => (
        <div key={field} className="flex flex-col gap-2">
          <Label htmlFor={`${id}-${field}`}>{t(label)}</Label>
          <select
            id={`${id}-${field}`}
            className={selectClass}
            value={mapping[field] ?? ""}
            required={field === "comment"}
            onChange={(event) => onMapping({ ...mapping, [field]: event.target.value })}
          >
            {field !== "comment" && <option value="">{t("comments.columns.none")}</option>}
            {columns.map((c) => (
              <option key={c.letter} value={c.letter}>
                {c.letter} — {c.header}
              </option>
            ))}
          </select>
        </div>
      ))}
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-code-cell`}>{t("comments.codeCell")}</Label>
        <Input
          id={`${id}-code-cell`}
          className="w-28"
          pattern="[A-Z]{1,3}[1-9][0-9]{0,5}"
          value={mapping.codeCell ?? ""}
          onChange={(event) =>
            onMapping({ ...mapping, codeCell: event.target.value.toUpperCase().trim() })
          }
        />
      </div>
    </fieldset>
  );
}

const FIELDS = [
  ["comment", "comments.columns.comment"],
  ["reviewedDocument", "comments.columns.reviewedDocument"],
  ["itemMark", "comments.columns.itemMark"],
  ["author", "comments.columns.author"],
  ["workPackage", "comments.columns.workPackage"],
  ["dueDate", "comments.columns.dueDate"],
] as const;

/** The source a mapping describes, as the import functions take it. */
export function sheetSource(sheet: string, mapping: Record<string, string>): CommentSource {
  return {
    type: "review_sheet",
    sheet,
    mapping: {
      comment: mapping.comment ?? "",
      reviewedDocument: mapping.reviewedDocument || null,
      itemMark: mapping.itemMark || null,
      author: mapping.author || null,
      workPackage: mapping.workPackage || null,
      dueDate: mapping.dueDate || null,
    },
    headerRow: Number(mapping.headerRow) || null,
    codeCell: mapping.codeCell || null,
  };
}

/** The form state of a saved mapping, or of the first sheet whose header names the remarks. */
export function initialMapping(sheets: SheetPreview[], saved: SavedMapping | null) {
  if (saved)
    return {
      sheet: saved.sheet,
      mapping: Object.fromEntries(
        Object.entries({
          ...saved.mapping,
          codeCell: saved.codeCell,
          headerRow: saved.headerRow ? String(saved.headerRow) : null,
        }).filter((e): e is [string, string] => typeof e[1] === "string"),
      ),
    };
  const names = (s: SheetPreview) =>
    columnsAt(s, startingHeaderRow(s)).some((c) => COMMENT_HEADER.test(c.header));
  const first = sheets.find(names) ?? sheets[0];
  return { sheet: first?.name ?? "", mapping: defaultMapping(first) };
}

/** The fields a form starts from on a sheet, read on `row` or on the row the sheet starts from. */
export function defaultMapping(
  selected: SheetPreview | undefined,
  row: number | null = startingHeaderRow(selected),
): Record<string, string> {
  const columns = columnsAt(selected, row);
  const comment = columns.find((c) => COMMENT_HEADER.test(c.header));
  return {
    comment: comment?.letter ?? columns[0]?.letter ?? "",
    // Kept only when a person, or the names of the headers, moved it off the detected row.
    ...(row && row !== selected?.headerRow && { headerRow: String(row) }),
  };
}

export function CommentsPanel({ projectId, sources }: { projectId: string; sources: Sources }) {
  const t = useT();
  const router = useRouter();
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<SheetPreview[] | null>(null);
  const [sheet, setSheet] = useState("");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [error, setError] = useState<UploadErrorCode | null>(null);
  const [result, setResult] = useState<Extract<CommentImportResult, { ok: true }> | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<SavedMapping | null>(null);
  const [editing, setEditing] = useState(false);
  const kind = file ? kindOf(file.name) : null;

  const form = (extra: Record<string, string> = {}) => {
    const data = new FormData();
    data.set("projectId", projectId);
    if (file) data.set("file", file);
    for (const [key, value] of Object.entries(extra)) data.set(key, value);
    return data;
  };

  const choose = async (chosen: File | null) => {
    setFile(chosen);
    setSheets(null);
    setResult(null);
    setError(chosen && !kindOf(chosen.name) ? "unsupportedFormat" : null);
    if (!chosen || kindOf(chosen.name) !== "review_sheet") return;
    const data = new FormData();
    data.set("projectId", projectId);
    data.set("file", chosen);
    const preview = await previewReviewSheet({ data });
    if (!preview.ok) return setError(preview.error);
    const initial = initialMapping(preview.sheets, preview.saved);
    setSheets(preview.sheets);
    setSaved(preview.saved);
    setEditing(false);
    setSheet(initial.sheet);
    setMapping(initial.mapping);
  };

  const selectSheet = (selected: SheetPreview | undefined) => {
    setSheet(selected?.name ?? "");
    setMapping(defaultMapping(selected));
  };

  const submit = async () => {
    if (!file || !kind) return;
    const source: CommentSource =
      kind === "review_sheet" ? sheetSource(sheet, mapping) : { type: kind };
    setPending(true);
    try {
      const outcome = await importComments({ data: form({ source: JSON.stringify(source) }) });
      if (!outcome.ok) return setError(outcome.error);
      setResult(outcome);
      setFile(null);
      setSheets(null);
      await router.invalidate();
    } finally {
      setPending(false);
    }
  };

  return (
    <section aria-labelledby="comments-title" className="flex flex-col gap-4">
      <h2 id="comments-title" className="text-lg font-semibold">
        {t("comments.title")}
      </h2>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-file`}>{t("comments.file")}</Label>
          <Input
            id={`${id}-file`}
            type="file"
            accept=".xlsx,.pdf,.bcf,.bcfzip"
            required
            onChange={(event) => void choose(event.target.files?.[0] ?? null)}
          />
        </div>
        {sheets && saved && !editing && (
          <p className="flex items-center gap-3 text-sm" role="status">
            {t("comments.savedMapping")}
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
              {t("comments.changeMapping")}
            </Button>
          </p>
        )}
        {sheets && (!saved || editing) && (
          <SheetMapping
            sheets={sheets}
            sheet={sheet}
            onSheet={(name) => selectSheet(sheets.find((s) => s.name === name))}
            mapping={mapping}
            onMapping={setMapping}
          />
        )}
        <div>
          <Button type="submit" disabled={pending || !kind || (kind === "review_sheet" && !sheets)}>
            {t("comments.import")}
          </Button>
        </div>
      </form>
      {error && (
        <Alert variant="destructive" role="status">
          <AlertDescription>{t(`import.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
      {result?.duplicate && (
        <Alert role="status">
          <AlertDescription>{t("comments.duplicate")}</AlertDescription>
        </Alert>
      )}
      {sources.map((source) => (
        <ReconciliationView
          key={source.id}
          fileName={source.fileName}
          sourceEntries={source.sourceEntries}
          created={source.created}
          skipped={source.skipped}
        />
      ))}
    </section>
  );
}
