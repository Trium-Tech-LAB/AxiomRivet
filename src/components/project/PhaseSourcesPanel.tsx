import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale, useT } from "@/i18n";
import {
  type getPhaseSources,
  importExecution,
  importMinutes,
  type PhaseImportResult,
} from "@/lib/execution/execution";
import { selectClass } from "@/lib/utils";

type Sources = Awaited<ReturnType<typeof getPhaseSources>>;

/** R15: execution documents of the register and site meeting minutes, imported under their phase. */
export function PhaseSourcesPanel({
  projectId,
  sources,
  only,
}: {
  projectId: string;
  sources: Sources;
  /** The simple interface shows one of the two imports, under the origin a person chose. */
  only?: "execution" | "site_minutes";
}) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const router = useRouter();
  const sendExecution = useServerFn(importExecution);
  const sendMinutes = useServerFn(importMinutes);
  const [entryId, setEntryId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  // The import is named for the phase; the stored document type of an execution document is
  // `execution_document`.
  const onlyType = only === "execution" ? "execution_document" : only;
  const shown = onlyType ? sources.documents.filter((d) => d.type === onlyType) : sources.documents;
  const indices = sources.entries.find((e) => e.id === entryId)?.indices ?? [];
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));

  const submit =
    (send: typeof sendExecution, options: (form: FormData) => unknown) =>
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      const data = new FormData();
      data.set("projectId", projectId);
      data.set("file", form.get("file") ?? "");
      data.set("options", JSON.stringify(options(form)));
      setBusy(true);
      setMessage(null);
      const result: PhaseImportResult = await send({ data }).finally(() => setBusy(false));
      if (!result.ok)
        return setMessage({
          error: true,
          text:
            result.error === "unknownEntry" || result.error === "indexClosed"
              ? t(`phaseSources.${result.error}`)
              : t(`import.errors.${result.error}`),
        });
      setMessage({
        error: false,
        text: t.plural(
          result.duplicate ? "phaseSources.duplicate" : "phaseSources.imported",
          result.fragmentCount,
        ),
      });
      formElement.reset();
      setEntryId("");
      await router.invalidate();
    };

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {only
          ? t(only === "execution" ? "phaseSources.execution" : "phaseSources.minutes")
          : t("phaseSources.title")}
      </h2>
      <div className={only ? "grid gap-4" : "grid gap-4 md:grid-cols-2"}>
        {only !== "site_minutes" && (
          <form
            aria-label={t("phaseSources.execution")}
            className="flex flex-col gap-3 rounded-md border p-4"
            onSubmit={submit(sendExecution, (form) => ({
              entryId: form.get("entry"),
              index: form.get("index"),
            }))}
          >
            <h3 className="font-medium">{t("phaseSources.execution")}</h3>
            <Label className="flex flex-col items-start gap-2">
              {t("phaseSources.entry")}
              <select
                name="entry"
                required
                className={`${selectClass} w-full`}
                value={entryId}
                onChange={(e) => setEntryId(e.target.value)}
              >
                <option value="" />
                {sources.entries.map((e) => (
                  <option key={e.id} value={e.id} disabled={e.indices.length === 0}>
                    {e.title} · {e.code}
                  </option>
                ))}
              </select>
            </Label>
            <Label className="flex flex-col items-start gap-2">
              {t("phaseSources.index")}
              <select name="index" required className={selectClass} key={entryId}>
                {indices.map((index) => (
                  <option key={index} value={index}>
                    {index}
                  </option>
                ))}
              </select>
            </Label>
            <Label className="flex flex-col items-start gap-2">
              {t("phaseSources.file")}
              <Input name="file" type="file" required accept=".pdf,.docx,.xlsx" />
            </Label>
            <Button type="submit" disabled={busy} className="self-start">
              {t("phaseSources.import")}
            </Button>
          </form>
        )}

        {only !== "execution" && (
          <form
            aria-label={t("phaseSources.minutes")}
            className="flex flex-col gap-3 rounded-md border p-4"
            onSubmit={submit(sendMinutes, (form) => ({
              meetingNumber: form.get("number"),
              meetingOn: form.get("on") || null,
            }))}
          >
            <h3 className="font-medium">{t("phaseSources.minutes")}</h3>
            <Label className="flex flex-col items-start gap-2">
              {t("phaseSources.meetingNumber")}
              <Input name="number" required maxLength={50} className="w-32" />
            </Label>
            <Label className="flex flex-col items-start gap-2">
              {t("phaseSources.meetingOn")}
              <Input name="on" type="date" className="w-auto" />
            </Label>
            <Label className="flex flex-col items-start gap-2">
              {t("phaseSources.file")}
              <Input name="file" type="file" required accept=".pdf,.docx" />
            </Label>
            <Button type="submit" disabled={busy} className="self-start">
              {t("phaseSources.import")}
            </Button>
          </form>
        )}
      </div>

      {message && (
        <Alert variant={message.error ? "destructive" : "default"} role="status">
          <AlertDescription>{message.text}</AlertDescription>
        </Alert>
      )}

      {shown.length > 0 && (
        <ul className="flex flex-col divide-y rounded-md border text-sm">
          {shown.map((d) => (
            <li key={d.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2">
              <span className="font-medium">
                {d.type === "execution_document"
                  ? `${d.entry?.title ?? ""} · ${t("search.index", { index: d.index ?? "" })}`
                  : t("search.meeting", { number: d.meetingNumber ?? "" })}
              </span>
              {d.entry && <span className="font-mono text-xs">{d.entry.code}</span>}
              {d.type === "site_minutes" && (
                <span>{d.meetingOn ? date(d.meetingOn) : t("search.undated")}</span>
              )}
              <span className="text-muted-foreground">{d.fileName}</span>
              <span className="text-muted-foreground">
                {[
                  t.plural("phaseSources.fragments", d.fragments),
                  d.sourceEntries !== null && t("phaseSources.entries", { count: d.sourceEntries }),
                  d.notRead > 0 && t("phaseSources.notRead", { count: d.notRead }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
