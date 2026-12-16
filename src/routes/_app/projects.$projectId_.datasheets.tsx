import { createFileRoute, Link, useHydrated, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { z } from "zod";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { DeliverablePassages } from "@/components/pairing/DeliverablePassages";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { modelName, useDateFormat, useT } from "@/i18n";
import {
  getDatasheets,
  makeCheckFromPair,
  markFireSafety,
  runDatasheetComparison,
  WRITERS,
} from "@/lib/datasheet/datasheet";
import { selectClass } from "@/lib/utils";

// R22: a datasheet of the register next to the requirements of the contract baseline in force.
// The model proposes the rows, the server checks their citations and computes the flags; a
// person decides each one. Not validated: labelled as an indicative result, with feedback.

const ERRORS = ["forbidden", "notValidated", "noProvider", "callCap", "smokeRuleConflict"] as const;

export const Route = createFileRoute("/_app/projects/$projectId_/datasheets")({
  validateSearch: z.object({ document: z.uuid().optional() }),
  loaderDeps: ({ search }) => ({ document: search.document }),
  loader: ({ params, deps }) =>
    getDatasheets({ data: { projectId: params.projectId, documentId: deps.document } }),
  component: Datasheets,
});

type Data = Awaited<ReturnType<typeof getDatasheets>>;
type Row = NonNullable<Data["comparison"]>["rows"][number];

function useErrorText() {
  const t = useT();
  return (error: string) =>
    t(
      `datasheets.errors.${(ERRORS as readonly string[]).includes(error) ? (error as (typeof ERRORS)[number]) : "invalid"}`,
    );
}

function Datasheets() {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const date = useDateFormat({ dateStyle: "short", timeStyle: "short" });
  const errorText = useErrorText();
  const { documents, document, comparison, roles, deliverables, fireSafety, external } =
    Route.useLoaderData();
  const { projectId } = Route.useParams();
  const navigate = useNavigate({ from: Route.fullPath });
  const run = useServerFn(runDatasheetComparison);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canWrite = roles.some((r) => WRITERS.includes(r));
  const kinds = ["pair", "no_characteristic", "no_requirement"] as const;

  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
        {t("datasheets.title")}
      </h1>
      <p className="text-sm text-muted-foreground">{t("datasheets.intro")}</p>
      {fireSafety?.reason && <FireSafetyStatement />}
      {documents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("datasheets.empty")}</p>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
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
          </div>
          {document && canWrite && (
            <Button
              type="button"
              disabled={!hydrated || pending}
              onClick={async () => {
                setPending(true);
                setError(null);
                try {
                  const result = await run({ data: { documentId: document.id } });
                  if (!result.ok) setError(result.error);
                  await router.invalidate();
                } finally {
                  setPending(false);
                }
              }}
            >
              {t(pending ? "datasheets.running" : "datasheets.run")}
            </Button>
          )}
        </div>
      )}
      {document && (
        <Link
          to="/projects/$projectId/approval-form"
          params={{ projectId }}
          search={{ document: document.id }}
          className="text-sm text-link hover:underline"
        >
          {t("approvalForm.open")}
        </Link>
      )}
      {document && !external && <DeliverablePassages key={document.id} documentId={document.id} />}
      {document && fireSafety && (
        <FireSafetyMarking
          documentId={document.id}
          fireSafety={fireSafety}
          canWrite={canWrite}
          onError={setError}
        />
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{errorText(error)}</AlertDescription>
        </Alert>
      )}
      {document && !comparison && (
        <p className="text-sm text-muted-foreground">{t("datasheets.notCompared")}</p>
      )}
      {comparison && (
        <div className="flex flex-col gap-4" data-testid="datasheet-comparison">
          <p className="text-xs text-muted-foreground">
            {t("datasheets.meta", {
              date: date.format(new Date(comparison.created_at)),
              model: modelName(t, comparison.model),
              requirements: comparison.requirement_count,
              removed: comparison.removed,
            })}
            {comparison.indicative && (
              <span data-testid="datasheet-indicative">
                {" · "}
                {t("validation.featureIndicative")}
              </span>
            )}
          </p>
          {comparison.outcome === "nothing_found" && (
            <p className="text-sm">{t("datasheets.nothingFound")}</p>
          )}
          {comparison.outcome === "model_error" && (
            <p className="text-sm">{t("datasheets.modelError")}</p>
          )}
          {comparison.hidden > 0 && (
            <p className="text-sm" role="note">
              {t("datasheets.hidden", { count: comparison.hidden })}
            </p>
          )}
          {kinds.map((kind) => {
            const rows = comparison.rows.filter((r) => r.kind === kind);
            const heading = {
              pair: "datasheets.pairs",
              no_characteristic: "datasheets.noCharacteristic",
              no_requirement: "datasheets.noRequirement",
            } as const;
            return rows.length === 0 ? null : (
              <section key={kind} className="flex flex-col gap-2" aria-label={t(heading[kind])}>
                <h2 className="text-lg font-semibold">{t(heading[kind])}</h2>
                <ul className="flex flex-col gap-2">
                  {rows.map((row) => (
                    <RowCard
                      key={row.id}
                      row={row}
                      canCheck={canWrite && hydrated}
                      deliverables={deliverables}
                      objectLabel={document?.entry.code ?? ""}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

function RowCard({
  row,
  canCheck,
  deliverables,
  objectLabel,
}: {
  row: Row;
  canCheck: boolean;
  deliverables: Data["deliverables"];
  objectLabel: string;
}) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const errorText = useErrorText();
  const make = useServerFn(makeCheckFromPair);
  const [open, setOpen] = useState(false);
  const [deliverable, setDeliverable] = useState(deliverables[0]?.id ?? "");
  const [object, setObject] = useState(objectLabel);
  const [state, setState] = useState<"done" | string | null>(null);
  const [pending, setPending] = useState(false);
  const quantified = row.kind === "pair" && row.value !== null && row.flag !== "to_compare";
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3 text-sm" data-testid="datasheet-row">
      {row.stale && <p className="text-muted-foreground">{t("datasheets.stale")}</p>}
      {row.flag && (
        <div>
          <Badge variant={row.flag === "gap" ? "destructive" : "outline"}>
            {t(`datasheets.flags.${row.flag}`)}
          </Badge>
        </div>
      )}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        {row.passage && (
          <>
            <dt className="text-muted-foreground">{t("datasheets.characteristic")}</dt>
            <dd className="flex items-start gap-2">
              <q>{row.passage}</q>
              {row.fragment_id && (
                <SourceButton source={{ fragmentId: row.fragment_id, passage: row.passage }} />
              )}
            </dd>
          </>
        )}
        {row.value && (
          <>
            <dt className="text-muted-foreground">{t("datasheets.value")}</dt>
            <dd>
              {row.value} {row.unit}
            </dd>
          </>
        )}
        {row.requirement_passage && (
          <>
            <dt className="text-muted-foreground">{t("datasheets.requirement")}</dt>
            <dd className="flex items-start gap-2">
              <q>{row.requirement_passage}</q>
              {row.requirement_version?.fragment_id && (
                <SourceButton
                  source={{
                    fragmentId: row.requirement_version.fragment_id,
                    passage: row.requirement_passage,
                  }}
                />
              )}
            </dd>
          </>
        )}
      </dl>
      {quantified && canCheck && !open && state !== "done" && (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
            {t("datasheets.check.open")}
          </Button>
        </div>
      )}
      {open &&
        (deliverables.length === 0 ? (
          <p className="text-muted-foreground">{t("datasheets.check.noDeliverable")}</p>
        ) : (
          <form
            className="flex flex-wrap items-end gap-2"
            aria-label={t("datasheets.check.open")}
            onSubmit={async (event) => {
              event.preventDefault();
              setPending(true);
              try {
                const result = await make({
                  data: { rowId: row.id, deliverableId: deliverable, objectLabel: object },
                });
                setState(result.ok ? "done" : result.error);
                if (result.ok) {
                  setOpen(false);
                  await router.invalidate();
                }
              } finally {
                setPending(false);
              }
            }}
          >
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-deliverable`}>{t("datasheets.check.deliverable")}</Label>
              <select
                id={`${id}-deliverable`}
                className={selectClass}
                value={deliverable}
                onChange={(e) => setDeliverable(e.target.value)}
              >
                {deliverables.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-object`}>{t("datasheets.check.object")}</Label>
              <Input
                id={`${id}-object`}
                value={object}
                onChange={(e) => setObject(e.target.value)}
                maxLength={200}
              />
            </div>
            <Button type="submit" size="sm" disabled={pending || !object.trim()}>
              {t("datasheets.check.submit")}
            </Button>
          </form>
        ))}
      {state === "done" && <p role="status">{t("datasheets.check.done")}</p>}
      {state && state !== "done" && (
        <p role="alert" className="text-destructive">
          {errorText(state)}
        </p>
      )}
      <FeedbackButton kind="datasheet_row" subjectId={row.id} />
    </li>
  );
}

/**
 * R28: why this datasheet follows the fire safety exception, or not, and a person's marking. A
 * smoke control package decides alone; otherwise a person's marking, else a damper term read in
 * the datasheet.
 */
function FireSafetyMarking({
  documentId,
  fireSafety,
  canWrite,
  onError,
}: {
  documentId: string;
  fireSafety: NonNullable<Data["fireSafety"]>;
  canWrite: boolean;
  onError: (error: string | null) => void;
}) {
  const t = useT();
  const id = useId();
  const router = useRouter();
  const hydrated = useHydrated();
  const mark = useServerFn(markFireSafety);
  const [pending, setPending] = useState(false);
  const value =
    fireSafety.marking?.equipment === true
      ? "yes"
      : fireSafety.marking?.equipment === false
        ? "no"
        : "auto";
  const reason = fireSafety.reason ?? "none";
  return (
    <div className="flex flex-wrap items-end gap-3 text-sm" data-testid="fire-safety-marking">
      <p className="basis-full" data-testid="fire-safety-reason">
        {t(`datasheets.fireSafety.reasons.${reason}`)}
      </p>
      {canWrite && reason !== "package" && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-marking`}>{t("datasheets.fireSafety.marking")}</Label>
          <select
            id={`${id}-marking`}
            className={selectClass}
            value={value}
            disabled={!hydrated || pending}
            onChange={async (event) => {
              const next = event.target.value;
              setPending(true);
              onError(null);
              try {
                const result = await mark({
                  data: { documentId, equipment: next === "auto" ? null : next === "yes" },
                });
                if (!result.ok) onError(result.error);
                await router.invalidate();
              } finally {
                setPending(false);
              }
            }}
          >
            <option value="auto">{t("datasheets.fireSafety.choices.auto")}</option>
            <option value="yes">{t("datasheets.fireSafety.choices.yes")}</option>
            <option value="no">{t("datasheets.fireSafety.choices.no")}</option>
          </select>
        </div>
      )}
    </div>
  );
}
