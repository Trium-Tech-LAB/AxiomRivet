import { createFileRoute, Link, useHydrated, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { z } from "zod";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type MessageKey, useT } from "@/i18n";
import {
  decideApprovalLine,
  exportApprovalForm,
  getApprovalForm,
  saveApprovalRequest,
  saveApprovalTemplate,
} from "@/lib/approval-form/approval-form";
import {
  APPROVAL_HEADER_FIELDS,
  APPROVAL_LINE_FIELDS,
  type LineTexts,
} from "@/lib/approval-form/form";
import { WRITERS } from "@/lib/datasheet/datasheet";

// R101: the project manager's approval request form, prefilled from a datasheet comparison
// (R22). The tool proposes each line; a person validates it with their own text, or drops it.
// Only validated lines are written into the blank form the person gives, and nothing else.

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const Route = createFileRoute("/_app/projects/$projectId_/approval-form")({
  validateSearch: z.object({ document: z.uuid().optional() }),
  loaderDeps: ({ search }) => ({ document: search.document }),
  loader: ({ params, deps }) =>
    getApprovalForm({ data: { projectId: params.projectId, documentId: deps.document } }),
  component: ApprovalForm,
});

type Data = Awaited<ReturnType<typeof getApprovalForm>>;
type Line = Data["lines"][number];

function useErrorText() {
  const t = useT();
  return (error: string, count?: number) => {
    const key = `approvalForm.errors.${error}` as MessageKey;
    const text = t(key, { count: count ?? 0 });
    return text === key ? t("approvalForm.errors.invalid") : text;
  };
}

function ApprovalForm() {
  const t = useT();
  const id = useId();
  const { projectId } = Route.useParams();
  const data = Route.useLoaderData();
  const { documents, document, comparison, roles, fireSafety, template, request, lines } = data;
  const navigate = useNavigate({ from: Route.fullPath });
  const canWrite = roles.some((r) => WRITERS.includes(r));
  const keepsTemplate = roles.some((r) => r === "administrator" || r === "change_manager");

  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
        {t("approvalForm.title")}
      </h1>
      <p className="text-sm text-muted-foreground">{t("approvalForm.intro")}</p>
      {fireSafety?.reason && <FireSafetyStatement />}
      {keepsTemplate && <TemplateForm projectId={projectId} mapped={template !== null} />}
      {!template && <p className="text-sm text-muted-foreground">{t("approvalForm.noTemplate")}</p>}
      {documents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("datasheets.empty")}</p>
      ) : (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-document`}>{t("datasheets.choose")}</Label>
          <select
            id={`${id}-document`}
            className="h-9 max-w-xl rounded-md border bg-background px-2 text-sm"
            value={document?.id ?? ""}
            onChange={(e) => navigate({ search: { document: e.target.value || undefined } })}
          >
            {documents.map((d) => (
              <option key={d.id} value={d.id}>
                {d.entry.code} · {d.entry.title} · {d.index}
              </option>
            ))}
          </select>
          {document && (
            <Link
              to="/projects/$projectId/datasheets"
              params={{ projectId }}
              search={{ document: document.id }}
              className="text-sm text-link hover:underline"
            >
              {t("approvalForm.toComparison")}
            </Link>
          )}
        </div>
      )}
      {document && (
        <RequestForm
          key={document.id}
          documentId={document.id}
          designation={request?.designation ?? document.entry.title}
          makeModel={request?.make_model ?? ""}
          saved={request !== null}
          canWrite={canWrite}
        />
      )}
      {document && !comparison && (
        <p className="text-sm text-muted-foreground">{t("datasheets.notCompared")}</p>
      )}
      {comparison && (
        <section className="flex flex-col gap-3" aria-label={t("approvalForm.lines")}>
          <h2 className="text-lg font-semibold">{t("approvalForm.lines")}</h2>
          {comparison.indicative && (
            <p className="text-xs text-muted-foreground" data-testid="approval-indicative">
              {t("validation.featureIndicative")}
            </p>
          )}
          {comparison.hidden > 0 && (
            <p className="text-sm" role="note">
              {t("datasheets.hidden", { count: comparison.hidden })}
            </p>
          )}
          {lines.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("approvalForm.noLines")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {lines.map((line) => (
                <LineCard
                  key={line.rowId}
                  line={line}
                  projectId={projectId}
                  documentId={document?.id ?? ""}
                  canWrite={canWrite}
                />
              ))}
            </ul>
          )}
        </section>
      )}
      {document && template && request && (
        <ExportForm projectId={projectId} documentId={document.id} />
      )}
    </section>
  );
}

function TemplateForm({ projectId, mapped }: { projectId: string; mapped: boolean }) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const errorText = useErrorText();
  const save = useServerFn(saveApprovalTemplate);
  const [open, setOpen] = useState(!mapped);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  if (!open)
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        {t("approvalForm.template.change")}
      </Button>
    );
  return (
    <form
      className="flex flex-col gap-3 rounded-md border p-4"
      aria-label={t("approvalForm.template.title")}
      onSubmit={async (event) => {
        event.preventDefault();
        setError(null);
        setSaved(false);
        const form = new FormData(event.currentTarget);
        form.set("projectId", projectId);
        const result = await save({ data: form });
        if (!result.ok) return setError(result.error);
        setSaved(true);
        await router.invalidate();
      }}
    >
      <h2 className="text-lg font-semibold">{t("approvalForm.template.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("approvalForm.template.intro")}</p>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-file`}>{t("approvalForm.template.file")}</Label>
        <Input id={`${id}-file`} name="file" type="file" accept=".xlsx" required />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field id={`${id}-sheet`} name="sheet" label={t("approvalForm.template.sheet")} required />
        <Field
          id={`${id}-first`}
          name="firstRow"
          type="number"
          label={t("approvalForm.template.firstRow")}
          required
        />
        <Field
          id={`${id}-last`}
          name="lastRow"
          type="number"
          label={t("approvalForm.template.lastRow")}
          required
        />
        {APPROVAL_HEADER_FIELDS.map((field) => (
          <Field
            key={field}
            id={`${id}-${field}`}
            name={field}
            label={t(`approvalForm.cells.${field}`)}
            placeholder="C3"
          />
        ))}
        {APPROVAL_LINE_FIELDS.map((field) => (
          <Field
            key={field}
            id={`${id}-${field}`}
            name={field}
            label={t(`approvalForm.columns.${field}`)}
            placeholder="B"
            required
          />
        ))}
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{errorText(error)}</AlertDescription>
        </Alert>
      )}
      {saved && <p className="text-sm">{t("approvalForm.template.saved")}</p>}
      <div>
        <Button type="submit" disabled={!hydrated}>
          {t("approvalForm.template.save")}
        </Button>
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  ...props
}: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} className="h-8" {...props} />
    </div>
  );
}

function RequestForm({
  documentId,
  designation,
  makeModel,
  saved,
  canWrite,
}: {
  documentId: string;
  designation: string;
  makeModel: string;
  saved: boolean;
  canWrite: boolean;
}) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const errorText = useErrorText();
  const save = useServerFn(saveApprovalRequest);
  const [values, setValues] = useState({ designation, makeModel });
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      aria-label={t("approvalForm.request.title")}
      onSubmit={async (event) => {
        event.preventDefault();
        setError(null);
        const result = await save({ data: { documentId, ...values } });
        if (!result.ok) return setError(result.error);
        await router.invalidate();
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-designation`}>{t("approvalForm.cells.designation")}</Label>
        <Input
          id={`${id}-designation`}
          className="h-8 w-72"
          value={values.designation}
          required
          disabled={!canWrite}
          onChange={(e) => setValues({ ...values, designation: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-make`}>{t("approvalForm.cells.makeModel")}</Label>
        <Input
          id={`${id}-make`}
          className="h-8 w-72"
          value={values.makeModel}
          disabled={!canWrite}
          onChange={(e) => setValues({ ...values, makeModel: e.target.value })}
        />
      </div>
      {canWrite && (
        <Button type="submit" size="sm" disabled={!hydrated}>
          {t("approvalForm.request.save")}
        </Button>
      )}
      {saved && (
        <Badge variant="secondary" data-testid="approval-request-saved">
          {t("approvalForm.request.saved")}
        </Badge>
      )}
      {error && (
        <Alert variant="destructive" className="w-full">
          <AlertDescription>{errorText(error)}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}

function LineCard({
  line,
  projectId,
  documentId,
  canWrite,
}: {
  line: Line;
  projectId: string;
  documentId: string;
  canWrite: boolean;
}) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const errorText = useErrorText();
  const decide = useServerFn(decideApprovalLine);
  const [texts, setTexts] = useState<LineTexts>(line.decision?.texts ?? line.proposal);
  const [error, setError] = useState<string | null>(null);
  const status = line.decision?.status ?? null;
  const send = async (next: "validated" | "dropped") => {
    setError(null);
    const result = await decide({
      data: { projectId, documentId, rowId: line.rowId, status: next, texts },
    });
    if (!result.ok) return setError(result.error);
    await router.invalidate();
  };
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3" data-testid="approval-line">
      <div className="flex items-center gap-2">
        <Badge variant={status === "validated" && !line.verdictWords ? "default" : "outline"}>
          {t(
            `approvalForm.statuses.${line.verdictWords ? "verdictWords" : (status ?? "toDecide")}`,
          )}
        </Badge>
        <FeedbackButton kind="datasheet_row" subjectId={line.rowId} />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {APPROVAL_LINE_FIELDS.map((field) => (
          <div key={field} className="flex flex-col gap-1">
            <Label htmlFor={`${id}-${field}`}>{t(`approvalForm.columns.${field}`)}</Label>
            <Textarea
              id={`${id}-${field}`}
              rows={3}
              value={texts[field]}
              disabled={!canWrite}
              onChange={(e) => setTexts({ ...texts, [field]: e.target.value })}
            />
          </div>
        ))}
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{errorText(error)}</AlertDescription>
        </Alert>
      )}
      {canWrite && (
        <div className="flex gap-2">
          <Button type="button" size="sm" disabled={!hydrated} onClick={() => send("validated")}>
            {t("approvalForm.validate")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!hydrated}
            onClick={() => send("dropped")}
          >
            {t("approvalForm.drop")}
          </Button>
        </div>
      )}
    </li>
  );
}

function ExportForm({ projectId, documentId }: { projectId: string; documentId: string }) {
  const t = useT();
  const id = useId();
  const hydrated = useHydrated();
  const errorText = useErrorText();
  const run = useServerFn(exportApprovalForm);
  const [error, setError] = useState<{ code: string; count?: number } | null>(null);
  return (
    <form
      className="flex flex-col gap-2 rounded-md border p-4"
      aria-label={t("approvalForm.export.title")}
      onSubmit={async (event) => {
        event.preventDefault();
        setError(null);
        const form = new FormData(event.currentTarget);
        form.set("projectId", projectId);
        form.set("documentId", documentId);
        const result = await run({ data: form });
        if (!result.ok)
          return setError({
            code: result.error,
            count: "count" in result ? result.count : undefined,
          });
        const url = URL.createObjectURL(
          new Blob([Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0))], { type: XLSX }),
        );
        const link = window.document.createElement("a");
        link.href = url;
        link.download = result.fileName;
        link.click();
        URL.revokeObjectURL(url);
      }}
    >
      <h2 className="text-lg font-semibold">{t("approvalForm.export.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("approvalForm.export.intro")}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-blank`}>{t("approvalForm.export.file")}</Label>
          <Input id={`${id}-blank`} name="file" type="file" accept=".xlsx" required />
        </div>
        <Button type="submit" disabled={!hydrated}>
          {t("approvalForm.export.button")}
        </Button>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{errorText(error.code, error.count)}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}
