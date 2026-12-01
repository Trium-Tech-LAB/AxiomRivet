import { useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import {
  type CommentImportResult,
  type CommentSource,
  importComments,
  type listCommentSources,
  previewReviewSheet,
} from "@/lib/comments/import";
import type { Anchor, SkippedEntry } from "@/lib/comments/types";
import type { SheetPreview } from "@/lib/comments/xlsx";
import type { UploadErrorCode } from "@/lib/specification/import";

type Sources = Awaited<ReturnType<typeof listCommentSources>>;
type FileKind = CommentSource["type"];

const COMMENT_HEADER = /remarque|comment|observation|avis/i;
const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";

function kindOf(name: string): FileKind | null {
  const extension = name.toLowerCase().split(".").pop();
  if (extension === "xlsx") return "review_sheet";
  if (extension === "pdf") return "annotated_pdf";
  if (extension === "bcf" || extension === "bcfzip") return "bcf";
  return null;
}

export function AnchorLabel({ anchor }: { anchor: Anchor }) {
  const t = useT();
  if (anchor.kind === "cell")
    return <>{t("anchor.cell", { sheet: anchor.sheet, cell: anchor.cell })}</>;
  if (anchor.kind === "pdf") return <>{t("anchor.pdf", { page: anchor.page })}</>;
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
  const kind = file ? kindOf(file.name) : null;
  const columns = sheets?.find((s) => s.name === sheet)?.columns ?? [];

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
    const first =
      preview.sheets.find((s) => s.columns.some((c) => COMMENT_HEADER.test(c.header))) ??
      preview.sheets[0];
    setSheets(preview.sheets);
    selectSheet(first);
  };

  const selectSheet = (selected: SheetPreview | undefined) => {
    setSheet(selected?.name ?? "");
    const comment = selected?.columns.find((c) => COMMENT_HEADER.test(c.header));
    setMapping({ comment: comment?.letter ?? selected?.columns[0]?.letter ?? "" });
  };

  const submit = async () => {
    if (!file || !kind) return;
    const source: CommentSource =
      kind === "review_sheet"
        ? {
            type: kind,
            sheet,
            mapping: {
              comment: mapping.comment ?? "",
              reviewedDocument: mapping.reviewedDocument || null,
              itemMark: mapping.itemMark || null,
              author: mapping.author || null,
            },
          }
        : { type: kind };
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

  const fields = [
    ["comment", "comments.columns.comment"],
    ["reviewedDocument", "comments.columns.reviewedDocument"],
    ["itemMark", "comments.columns.itemMark"],
    ["author", "comments.columns.author"],
  ] as const;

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
        {sheets && (
          <fieldset className="flex flex-wrap items-end gap-4 rounded-md border p-4">
            <legend className="px-1 text-sm font-medium">{t("comments.mapping")}</legend>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-sheet`}>{t("comments.sheet")}</Label>
              <select
                id={`${id}-sheet`}
                className={selectClass}
                value={sheet}
                onChange={(event) => selectSheet(sheets.find((s) => s.name === event.target.value))}
              >
                {sheets.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            {fields.map(([field, label]) => (
              <div key={field} className="flex flex-col gap-2">
                <Label htmlFor={`${id}-${field}`}>{t(label)}</Label>
                <select
                  id={`${id}-${field}`}
                  className={selectClass}
                  value={mapping[field] ?? ""}
                  required={field === "comment"}
                  onChange={(event) => setMapping({ ...mapping, [field]: event.target.value })}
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
          </fieldset>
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
