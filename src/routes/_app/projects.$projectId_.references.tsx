import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { PieceKind } from "@/components/project/piece";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import { getProject } from "@/lib/projects";
import { listEditions, recordEditionFn } from "@/lib/reference/editions";
import { REFERENCE_KINDS } from "@/lib/reference/kinds";
import {
  type CsvImportResult,
  importReference,
  importReferenceCsvFn,
  listReferences,
  type ReferenceImportResult,
  typeReferenceRequirement,
} from "@/lib/reference/references";
import { COMPARATORS, type Comparator, QUANTITY_KINDS } from "@/lib/requirements/values";
import { selectClass } from "@/lib/utils";

export const Route = createFileRoute("/_app/projects/$projectId_/references")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, references, editions] = await Promise.all([
      getProject({ data }),
      listReferences({ data }),
      listEditions({ data }),
    ]);
    return { project, references, editions };
  },
  component: ReferencesPage,
});

type Texts = Awaited<ReturnType<typeof listReferences>>["texts"];

/** R17: the regulations and standards a deployment imports, and requirements typed from them. */
function ReferencesPage() {
  const t = useT();
  const { project, references, editions } = Route.useLoaderData();
  const { settings, texts } = references;
  return (
    <section className="flex max-w-5xl flex-col gap-8 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("references.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("references.intro")}</p>
      </div>
      <Alert data-testid="reference-mode">
        <AlertDescription>
          <p>
            {t(
              settings.mode === "licensed_text"
                ? "references.licensedText"
                : "references.referenceOnly",
            )}
          </p>
          <p>{t(settings.modelPassages ? "references.modelOn" : "references.modelOff")}</p>
        </AlertDescription>
      </Alert>
      <ImportForm projectId={project.id} />
      <CsvImportForm projectId={project.id} />
      <section aria-labelledby="reference-list" className="flex flex-col gap-4">
        <h2 id="reference-list" className="text-lg font-semibold">
          {t("references.list")}
        </h2>
        {texts.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("references.empty")}</p>
        )}
        <ul className="flex flex-col gap-4">
          {texts.map((text) => (
            <ReferenceText key={text.id} text={text} />
          ))}
        </ul>
      </section>
      {editions.length > 0 && <Editions projectId={project.id} editions={editions} />}
    </section>
  );
}

type Edition = Awaited<ReturnType<typeof listEditions>>[number];

/**
 * R36 (step 67): the edition of each reference that applies, proposed with its basis and recorded
 * by a person; another edition only with a reason.
 */
function Editions({ projectId, editions }: { projectId: string; editions: Edition[] }) {
  const t = useT();
  return (
    <section aria-labelledby="editions-title" className="flex flex-col gap-3">
      <h2 id="editions-title" className="text-lg font-semibold">
        {t("references.editions.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("references.editions.intro")}</p>
      <ul className="flex flex-col gap-3">
        {editions.map((e) => (
          <EditionRow key={e.reference} projectId={projectId} edition={e} />
        ))}
      </ul>
    </section>
  );
}

function EditionRow({ projectId, edition }: { projectId: string; edition: Edition }) {
  const t = useT();
  const router = useRouter();
  const record = useServerFn(recordEditionFn);
  const [other, setOther] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<"forbidden" | "reasonNeeded" | null>(null);
  const editionLabel = (d: { editionOn: string | null; fileName: string } | null) =>
    d ? `${d.editionOn ?? t("precedence.noEdition")} (${d.fileName})` : "–";
  const run = async (documentId: string, withReason: string | null) => {
    const done = await record({
      data: { projectId, reference: edition.reference, documentId, reason: withReason },
    });
    setError(done.ok ? null : done.error);
    if (done.ok) {
      setOther("");
      setReason("");
      await router.invalidate();
    }
  };
  const proposedRecorded =
    edition.recorded &&
    edition.proposed &&
    edition.recorded.documentId === edition.proposed.documentId &&
    edition.recorded.basis !== "human" &&
    !edition.recorded.stale;
  return (
    <li
      aria-label={edition.reference}
      data-testid="edition"
      className="flex flex-col gap-2 rounded-md border p-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{edition.reference}</span>
        <Badge variant="outline">
          <PieceKind kind={edition.kind} />
        </Badge>
      </div>
      <p data-testid="edition-proposal">
        {t("references.editions.proposed", { edition: editionLabel(edition.proposed) })}{" "}
        <span className="text-muted-foreground">
          {t(`references.editions.bases.${edition.basis}`, {
            piece: edition.basisPiece?.fileName ?? "",
            date: edition.basisOn ?? "",
          })}
        </span>
      </p>
      <p data-testid="edition-recorded">
        {edition.recorded
          ? t(
              edition.recorded.basis === "human"
                ? "references.editions.recordedHuman"
                : "references.editions.recorded",
              {
                edition: editionLabel(
                  edition.recorded.documentId
                    ? {
                        editionOn: edition.recorded.editionOn ?? null,
                        fileName: edition.recorded.fileName ?? "",
                      }
                    : null,
                ),
                reason: edition.recorded.reason ?? "",
              },
            )
          : t("references.editions.notRecorded")}
      </p>
      {edition.recorded?.stale && (
        <p data-testid="edition-stale" className="text-amber-700 dark:text-amber-400">
          {t("references.editions.stale")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {t(`references.editions.errors.${error}`)}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        {edition.proposed && !proposedRecorded && (
          <Button
            type="button"
            size="sm"
            onClick={() => edition.proposed && void run(edition.proposed.documentId, null)}
          >
            {t("references.editions.recordProposal")}
          </Button>
        )}
        <select
          aria-label={t("references.editions.other", { reference: edition.reference })}
          className={selectClass}
          value={other}
          onChange={(event) => setOther(event.target.value)}
        >
          <option value="">{t("references.editions.chooseOther")}</option>
          {edition.editions.map((d) => (
            <option key={d.documentId} value={d.documentId}>
              {editionLabel(d)}
            </option>
          ))}
        </select>
        {other && (
          <>
            <Input
              aria-label={t("references.editions.reason")}
              placeholder={t("references.editions.reason")}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="w-72"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!reason.trim()}
              onClick={() => void run(other, reason.trim())}
            >
              {t("references.editions.recordOther")}
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

/**
 * The CSV of references, clauses and typed values (R17): what a person types from their licensed
 * copy, many lines at once. Every line is counted: taken, already there, or refused with its line.
 */
function CsvImportForm({ projectId }: { projectId: string }) {
  const t = useT();
  const router = useRouter();
  const upload = useServerFn(importReferenceCsvFn);
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<
    CsvImportResult | { ok: false; error: "missingFile" | "fileTooLarge" } | null
  >(null);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = new FormData();
    data.set("projectId", projectId);
    const file = form.get("file");
    if (file instanceof File) data.set("file", file);
    setPending(true);
    setOutcome(null);
    try {
      setOutcome(await upload({ data }));
      await router.invalidate();
    } finally {
      setPending(false);
    }
  }
  return (
    <form
      className="flex flex-col gap-3 rounded-md border p-4"
      aria-labelledby="reference-csv"
      onSubmit={onSubmit}
    >
      <h2 id="reference-csv" className="text-lg font-semibold">
        {t("references.csv.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("references.csv.intro")}</p>
      <p className="font-mono text-xs break-all text-muted-foreground">
        {t("references.csv.columns")}
      </p>
      <div className="flex flex-col gap-1">
        <Label htmlFor="reference-csv-file">{t("references.csv.file")}</Label>
        <Input id="reference-csv-file" name="file" type="file" accept=".csv,text/csv" required />
      </div>
      {outcome && (
        <Alert
          variant={outcome.ok ? "default" : "destructive"}
          role="status"
          data-testid="csv-outcome"
        >
          <AlertDescription>
            {!outcome.ok ? (
              outcome.error === "missingFile" || outcome.error === "fileTooLarge" ? (
                t(`import.errors.${outcome.error}`)
              ) : (
                t(`references.csv.errors.${outcome.error}`, {
                  missing: "missing" in outcome ? (outcome.missing ?? []).join(", ") : "",
                })
              )
            ) : (
              <>
                <p data-testid="csv-counts">
                  {t("references.csv.done", {
                    rows: outcome.rows,
                    created: outcome.textsCreated,
                    found: outcome.textsFound,
                    clauses: outcome.clauses,
                    proposed: outcome.requirementsProposed,
                    already: outcome.requirementsAlready,
                    refused: outcome.refused.length,
                  })}
                </p>
                {outcome.refused.length > 0 && (
                  <ul className="mt-1 list-disc pl-5" data-testid="csv-refused">
                    {outcome.refused.map((r) => (
                      <li key={`${r.line}-${r.error}`}>
                        {t("references.csv.line", { line: r.line })}{" "}
                        {t(`references.csv.lineErrors.${r.error}`)}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </AlertDescription>
        </Alert>
      )}
      <div>
        <Button type="submit" variant="outline" disabled={pending || !hydrated}>
          {pending ? t("references.importing") : t("references.csv.submit")}
        </Button>
      </div>
    </form>
  );
}

function ImportForm({ projectId }: { projectId: string }) {
  const t = useT();
  const router = useRouter();
  const upload = useServerFn(importReference);
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{
    outcome: ReferenceImportResult;
    reference: string;
  } | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim() || null;
    const reference = text("reference") ?? "";
    const data = new FormData();
    data.set("projectId", projectId);
    const file = form.get("file");
    if (file instanceof File) data.set("file", file);
    data.set(
      "reference",
      JSON.stringify({
        kind: form.get("kind"),
        reference,
        title: text("title"),
        editionOn: text("editionOn"),
        inForceOn: text("inForceOn"),
        withdrawnOn: text("withdrawnOn"),
      }),
    );
    setPending(true);
    setResult(null);
    try {
      setResult({ outcome: await upload({ data }), reference });
      await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  const outcome = result?.outcome;
  return (
    <form
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby="reference-import"
      onSubmit={onSubmit}
    >
      <h2 id="reference-import" className="text-lg font-semibold">
        {t("references.import")}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="reference-file">{t("references.file")}</Label>
          <Input
            id="reference-file"
            name="file"
            type="file"
            accept=".md,.markdown,application/pdf"
            required
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="reference-kind">{t("references.kind")}</Label>
          <select id="reference-kind" name="kind" className={selectClass} defaultValue="regulation">
            {REFERENCE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`pieceKinds.${kind}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="reference-code">{t("references.reference")}</Label>
          <Input
            id="reference-code"
            name="reference"
            required
            maxLength={100}
            aria-describedby="reference-code-hint"
          />
          <p id="reference-code-hint" className="text-xs text-muted-foreground">
            {t("references.referenceHint")}
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="reference-title">{t("references.textTitle")}</Label>
          <Input id="reference-title" name="title" maxLength={500} />
        </div>
        {(["editionOn", "inForceOn", "withdrawnOn"] as const).map((name) => (
          <div key={name} className="flex flex-col gap-1">
            <Label htmlFor={`reference-${name}`}>{t(`references.${name}`)}</Label>
            <Input id={`reference-${name}`} name={name} type="date" />
          </div>
        ))}
      </div>
      {outcome && (
        <Alert variant={outcome.ok ? "default" : "destructive"} role="status">
          <AlertDescription>
            {!outcome.ok
              ? outcome.error === "referenceOnly" || outcome.error === "forbidden"
                ? t(`references.errors.${outcome.error}`)
                : t(`import.errors.${outcome.error}`)
              : outcome.duplicate
                ? t("references.duplicate")
                : t(outcome.stored ? "references.imported" : "references.importedReferencesOnly", {
                    reference: result.reference,
                    clauses: outcome.clauseCount,
                    fragments: outcome.fragmentCount,
                  })}
          </AlertDescription>
        </Alert>
      )}
      <div>
        <Button type="submit" disabled={pending || !hydrated}>
          {pending ? t("references.importing") : t("references.submit")}
        </Button>
      </div>
    </form>
  );
}

function ReferenceText({ text }: { text: Texts[number] }) {
  const t = useT();
  const date = (value: string | null) => value ?? t("references.noDate");
  return (
    <li className="flex flex-col gap-3 rounded-md border p-4" data-testid="reference-text">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{text.reference}</span>
        {text.title && <span>{text.title}</span>}
        <Badge variant="outline">
          <PieceKind kind={text.kind} />
        </Badge>
        <Badge variant={text.stored ? "default" : "outline"} data-testid="reference-stored">
          {t(text.stored ? "references.stored" : "references.referencesOnly")}
        </Badge>
        <span className="text-sm text-muted-foreground" data-testid="reference-clauses">
          {t.plural("references.clauses", text.clauses.length)}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {text.fileName} ·{" "}
        {t("references.dates", {
          edition: date(text.editionOn),
          inForce: date(text.inForceOn),
          withdrawn: date(text.withdrawnOn),
        })}
      </p>
      {text.clauses.length > 0 && <TypeRequirement text={text} />}
    </li>
  );
}

/** A person types a requirement: the passage when the text is held, else the clause alone. */
function TypeRequirement({ text }: { text: Texts[number] }) {
  const t = useT();
  const hydrated = useHydrated();
  const send = useServerFn(typeReferenceRequirement);
  const [pending, setPending] = useState(false);
  const [kind, setKind] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const withPassage = text.fragmentCount > 0;
  const id = (name: string) => `${text.id}-${name}`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    setPending(true);
    setMessage(null);
    try {
      const result = await send({
        data: {
          clauseId: value("clause"),
          text: value("text"),
          passage: withPassage ? String(form.get("passage") ?? "") : null,
          quantity: kind
            ? {
                kind: kind as (typeof QUANTITY_KINDS)[number],
                comparator: value("comparator") as Comparator,
                threshold: value("threshold"),
                unit: value("unit"),
              }
            : null,
        },
      });
      if (result.ok) {
        formElement.reset();
        setKind("");
        setMessage({ ok: true, text: t("references.typed") });
      } else
        setMessage({
          ok: false,
          text: t(
            result.error === "forbidden"
              ? "references.errors.typeForbidden"
              : "references.errors.passageNotInFragment",
          ),
        });
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="rounded-md bg-muted/40 p-3">
      <summary className="cursor-pointer text-sm font-medium">{t("references.type")}</summary>
      <form className="mt-3 flex flex-col gap-3" onSubmit={onSubmit}>
        <div className="flex flex-col gap-1">
          <Label htmlFor={id("clause")}>{t("references.clause")}</Label>
          <select id={id("clause")} name="clause" className={`${selectClass} w-40`}>
            {text.clauses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.clause}
              </option>
            ))}
          </select>
        </div>
        {withPassage ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor={id("passage")}>{t("references.passage")}</Label>
            <Textarea id={id("passage")} name="passage" required maxLength={4000} />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t("references.citeClauseHint")}</p>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor={id("text")}>{t("references.requirementText")}</Label>
          <Textarea id={id("text")} name="text" required maxLength={2000} />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={id("kind")}>{t("requirements.fields.kind")}</Label>
            <select
              id={id("kind")}
              className={selectClass}
              value={kind}
              onChange={(event) => setKind(event.target.value)}
            >
              <option value="">{t("requirements.fields.none")}</option>
              {QUANTITY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`requirements.kinds.${k}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={id("comparator")}>{t("requirements.fields.comparator")}</Label>
            <select
              id={id("comparator")}
              name="comparator"
              className={selectClass}
              disabled={!kind}
            >
              {COMPARATORS.map((c) => (
                <option key={c} value={c}>
                  {t(`requirements.comparators.${c}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={id("threshold")}>{t("requirements.fields.threshold")}</Label>
            <Input id={id("threshold")} name="threshold" disabled={!kind} required={!!kind} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={id("unit")}>{t("requirements.fields.unit")}</Label>
            <Input id={id("unit")} name="unit" disabled={!kind} required={!!kind} />
          </div>
        </div>
        {message && (
          <p
            role="status"
            className={message.ok ? "text-sm" : "text-sm text-destructive"}
            data-testid="typed-status"
          >
            {message.text}
          </p>
        )}
        <div>
          <Button type="submit" size="sm" disabled={pending || !hydrated}>
            {t("references.typeSubmit")}
          </Button>
        </div>
      </form>
    </details>
  );
}
