import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { RepliesSent } from "@/components/follow-up/RepliesSent";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import type { ReplySheetTemplate } from "@/lib/reply-sheet/export.server";
import { REPLY_FIELDS, type TemplateColumns } from "@/lib/reply-sheet/fields";
import {
  exportIntoReviewSheet,
  previewReplyTemplate,
  saveReplyTemplate,
} from "@/lib/reply-sheet/functions";
import type { TemplateSheet } from "@/lib/reply-sheet/template";
import type { UploadErrorCode } from "@/lib/specification/import";
import { selectClass } from "@/lib/utils";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

type Outcome = { written: number; unvalidated: number; notWritten: string[]; toRecord: string[] };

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

export function ReplySheetPanel({
  projectId,
  template,
  reviewSheets,
}: {
  projectId: string;
  template: ReplySheetTemplate | null;
  reviewSheets: { id: string; fileName: string }[];
}) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const fill = useServerFn(exportIntoReviewSheet);
  const [sheets, setSheets] = useState<TemplateSheet[] | null>(null);
  const [sheet, setSheet] = useState("");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [authorName, setAuthorName] = useState("");
  const [unvalidated, setUnvalidated] = useState<"empty" | "marked">("empty");
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [outcome, setOutcome] = useState<(Outcome & { id: string }) | null>(null);
  const columns = sheets?.find((s) => s.name === sheet)?.columns ?? [];

  const choose = async (file: File | null) => {
    setSheets(null);
    setMessage(null);
    if (!file) return;
    const data = new FormData();
    data.set("projectId", projectId);
    data.set("file", file);
    const preview = await previewReplyTemplate({ data });
    if (!preview.ok)
      return setMessage({
        error: true,
        text: t(`import.errors.${preview.error as UploadErrorCode}`),
      });
    setSheets(preview.sheets);
    setSheet(preview.sheets[0]?.name ?? "");
    setMapping({});
  };

  const save = async () => {
    const chosen = Object.fromEntries(
      REPLY_FIELDS.flatMap((field) => {
        const column = columns.find((c) => c.letter === mapping[field]);
        return column ? [[field, { column: column.letter, header: column.header }]] : [];
      }),
    ) as TemplateColumns;
    const saved = await saveReplyTemplate({
      data: { projectId, columns: chosen, unvalidated, authorName },
    });
    if (!saved.ok) return setMessage({ error: true, text: t(`replySheet.errors.${saved.error}`) });
    setSheets(null);
    setMessage({ error: false, text: t("replySheet.saved") });
    await router.invalidate();
  };

  const exportInto = async (documentId: string) => {
    setMessage(null);
    setOutcome(null);
    const result = await fill({ data: { documentId } });
    if (!result.ok)
      return setMessage({
        error: true,
        text: t(`replySheet.errors.${result.error}`, { column: result.column ?? "" }),
      });
    download(result.fileName, result.base64);
    setOutcome({ id: documentId, ...result });
  };

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {t("replySheet.title")}
      </h2>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-file`}>{t("replySheet.template")}</Label>
          <Input
            id={`${id}-file`}
            type="file"
            accept=".xlsx"
            onChange={(event) => void choose(event.target.files?.[0] ?? null)}
          />
        </div>
        {sheets && (
          <fieldset className="flex flex-wrap items-end gap-4 rounded-md border p-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-sheet`}>{t("comments.sheet")}</Label>
              <select
                id={`${id}-sheet`}
                className={selectClass}
                value={sheet}
                onChange={(event) => {
                  setSheet(event.target.value);
                  setMapping({});
                }}
              >
                {sheets.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            {REPLY_FIELDS.map((field) => (
              <div key={field} className="flex flex-col gap-2">
                <Label htmlFor={`${id}-${field}`}>{t(`replySheet.columns.${field}`)}</Label>
                <select
                  id={`${id}-${field}`}
                  className={selectClass}
                  value={mapping[field] ?? ""}
                  required={field === "reply"}
                  onChange={(event) => setMapping({ ...mapping, [field]: event.target.value })}
                >
                  <option value="">{t("comments.columns.none")}</option>
                  {columns.map((c) => (
                    <option key={c.letter} value={c.letter}>
                      {c.letter} — {c.header}
                    </option>
                  ))}
                </select>
              </div>
            ))}
            {mapping.author && (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-author-name`}>{t("replySheet.authorName")}</Label>
                <Input
                  id={`${id}-author-name`}
                  required
                  maxLength={200}
                  value={authorName}
                  onChange={(event) => setAuthorName(event.target.value)}
                />
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-unvalidated`}>{t("replySheet.unvalidated")}</Label>
              <select
                id={`${id}-unvalidated`}
                className={selectClass}
                value={unvalidated}
                onChange={(event) => setUnvalidated(event.target.value as "empty" | "marked")}
              >
                <option value="empty">{t("replySheet.unvalidatedChoice.empty")}</option>
                <option value="marked">{t("replySheet.unvalidatedChoice.marked")}</option>
              </select>
            </div>
            <Button type="submit">{t("replySheet.save")}</Button>
          </fieldset>
        )}
      </form>
      {template && !sheets && (
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label={t("replySheet.title")}>
          {REPLY_FIELDS.map((field) => {
            const mapped = template.columns[field];
            return mapped ? (
              <div key={field} className="flex gap-2">
                <dt className="text-muted-foreground">{t(`replySheet.columns.${field}`)}</dt>
                <dd>
                  {mapped.column} — {mapped.header}
                </dd>
              </div>
            ) : null;
          })}
        </dl>
      )}
      {message && (
        <Alert variant={message.error ? "destructive" : "default"} role="status">
          <AlertDescription>{message.text}</AlertDescription>
        </Alert>
      )}
      {template &&
        reviewSheets.map((source) => (
          <div key={source.id} className="flex flex-col gap-2">
            <Button
              variant="outline"
              className="self-start"
              onClick={() => void exportInto(source.id)}
            >
              {t("replySheet.fill", { file: source.fileName })}
            </Button>
            {outcome?.id === source.id && (
              <dl className="flex flex-wrap gap-x-6 text-sm" data-testid="fill-outcome">
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">{t("replySheet.written")}</dt>
                  <dd data-testid="replies-written">{outcome.written}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">{t("replySheet.notValidated")}</dt>
                  <dd data-testid="replies-unvalidated">{outcome.unvalidated}</dd>
                </div>
                {outcome.notWritten.length > 0 && (
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">{t("replySheet.notWritten")}</dt>
                    <dd data-testid="replies-not-written">{outcome.notWritten.join(", ")}</dd>
                  </div>
                )}
              </dl>
            )}
            {outcome?.id === source.id && (
              <RepliesSent key={outcome.toRecord.join()} commentIds={outcome.toRecord} />
            )}
          </div>
        ))}
    </section>
  );
}
