import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Hint } from "@/components/Hint";
import { FragmentLocation, PieceKind } from "@/components/project/piece";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import { getProject } from "@/lib/projects";
import {
  decideRequirement,
  listRequirements,
  type RequirementRow,
  runRequirementProposal,
} from "@/lib/requirements/requirements";
import {
  COMPARATORS,
  type Comparator,
  QUANTITY_KINDS,
  type QuantityKind,
} from "@/lib/requirements/values";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/projects/$projectId_/requirements")({
  validateSearch: (search: Record<string, unknown>): { asOf?: string } =>
    typeof search.asOf === "string" && !Number.isNaN(Date.parse(search.asOf))
      ? { asOf: new Date(search.asOf).toISOString() }
      : {},
  loaderDeps: ({ search }) => ({ asOf: search.asOf }),
  loader: async ({ params, deps }) => {
    const data = { projectId: params.projectId };
    const [project, register] = await Promise.all([
      getProject({ data }),
      listRequirements({ data: { ...data, asOf: deps.asOf } }),
    ]);
    return { project, register, reading: deps.asOf ?? null };
  },
  component: RequirementsPage,
});

type Draft = {
  text: string;
  passage: string | null;
  kind: QuantityKind | "";
  comparator: Comparator;
  threshold: string;
  tolerance: string;
  unit: string;
};

const draftOf = (r: RequirementRow): Draft => ({
  text: r.text,
  passage: r.passage,
  kind: r.quantityKind ?? "",
  comparator: r.comparator ?? "le",
  threshold: r.threshold ?? "",
  tolerance: r.tolerance ?? "0",
  unit: r.unit ?? "",
});

function RequirementsPage() {
  const t = useT();
  const router = useRouter();
  const { project, register, reading } = Route.useLoaderData();
  const navigate = Route.useNavigate();
  const { fragments, requirements, counts, refusedFragmentIds } = register;
  const [index, setIndex] = useState(0);
  const selected = requirements[Math.min(index, requirements.length - 1)];
  const [draft, setDraft] = useState<Draft | null>(selected ? draftOf(selected) : null);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setDraft(selected ? draftOf(selected) : null);
    setError(null);
  }, [selected]);

  const move = useCallback(
    (step: number) => setIndex((i) => Math.max(0, Math.min(requirements.length - 1, i + step))),
    [requirements.length],
  );

  const act = useCallback(
    async (status: "validated" | "rejected") => {
      if (!selected || !draft || pending) return;
      setPending(true);
      try {
        const outcome = await decideRequirement({
          data: {
            versionId: selected.versionId,
            status,
            text: draft.text,
            passage: draft.passage,
            quantity: draft.kind
              ? {
                  kind: draft.kind,
                  comparator: draft.comparator,
                  threshold: draft.threshold,
                  tolerance: draft.tolerance,
                  unit: draft.unit,
                }
              : null,
          },
        });
        if (!outcome.ok) setError(t(`requirements.errors.${outcome.error}`));
        else await router.invalidate();
      } finally {
        setPending(false);
      }
    },
    [selected, draft, pending, router, t],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const target = event.target;
      if (
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement
      ) {
        if (event.key === "Escape") (target as HTMLElement).blur();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "j" || key === "arrowdown") move(1);
      else if (key === "k" || key === "arrowup") move(-1);
      else if (key === "v") void act("validated");
      else if (key === "x") void act("rejected");
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move, act]);

  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-6 px-6 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{t("requirements.title")}</h1>
          <Hint>
            <p>{t("requirements.intro")}</p>
            <p className="mt-2">{t("requirements.keyboardHint")}</p>
          </Hint>
        </div>
        <Button
          disabled={pending}
          onClick={async () => {
            setPending(true);
            try {
              const run = await runRequirementProposal({ data: { projectId: project.id } });
              setProposal(
                run.ok
                  ? t("requirements.proposalResult", {
                      proposed: run.proposed,
                      examined: run.examined,
                      refused: run.refused.length,
                      remaining: run.remaining,
                    })
                  : t(run.error === "callCap" ? "requirements.callCap" : "requirements.noProvider"),
              );
              await router.invalidate();
            } finally {
              setPending(false);
            }
          }}
        >
          {pending ? t("requirements.proposing") : t("requirements.propose")}
        </Button>
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = String(new FormData(event.currentTarget).get("asOf") ?? "");
          void navigate({ search: value ? { asOf: new Date(`${value}Z`).toISOString() } : {} });
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor="req-as-of">{t("checks.asOf")}</Label>
          <Input
            id="req-as-of"
            name="asOf"
            type="datetime-local"
            step="1"
            defaultValue={reading ? reading.slice(0, 19) : ""}
            className="w-60"
          />
        </div>
        <Button type="submit" size="sm" variant="outline">
          {t("checks.asOfApply")}
        </Button>
      </form>
      {proposal && (
        <p role="status" className="text-sm">
          {proposal}
        </p>
      )}
      <dl className="flex gap-6 text-sm" aria-label={t("requirements.list")}>
        {(["proposed", "validated", "rejected"] as const).map((status) => (
          <div key={status} className="flex gap-2">
            <dt className="text-muted-foreground">{t(`requirements.counts.${status}`)}</dt>
            <dd data-testid={`count-${status}`} className="font-semibold">
              {counts[status]}
            </dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-6 md:grid-cols-2">
        <section aria-label={t("requirements.fragments")} className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t("requirements.fragments")}</h2>
          <ol className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto">
            {fragments.map((f) => (
              <li
                key={f.id}
                className={cn(
                  "rounded-md border p-3 text-sm",
                  selected?.fragmentId === f.id && "border-ring bg-muted",
                )}
              >
                <p className="mb-1 text-xs text-muted-foreground">
                  <PieceKind kind={f.piece.piece_kind} label={f.piece.piece_kind_label} /> ·{" "}
                  {f.piece.file_name}
                  {f.sheet && (
                    <>
                      {" · "}
                      <FragmentLocation fragment={f} />
                    </>
                  )}
                </p>
                {f.article && <span className="mr-2 font-medium">{f.article}</span>}
                <span className="whitespace-pre-line">{f.text}</span>
                {refusedFragmentIds.includes(f.id) && (
                  <Badge variant="outline" className="ml-2">
                    {t("requirements.refusedCitation")}
                  </Badge>
                )}
              </li>
            ))}
          </ol>
        </section>
        <section aria-label={t("requirements.list")} className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t("requirements.list")}</h2>
          {requirements.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("requirements.empty")}</p>
          )}
          <nav aria-label={t("requirements.list")}>
            <ol className="flex max-h-[30vh] flex-col gap-1 overflow-y-auto">
              {requirements.map((r, i) => (
                <li key={r.requirementId}>
                  <button
                    type="button"
                    aria-current={r === selected}
                    onClick={() => setIndex(i)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm",
                      r === selected && "border-ring bg-muted",
                    )}
                  >
                    <span className="line-clamp-1">{r.text}</span>
                    <Badge variant={r.status === "validated" ? "default" : "outline"}>
                      {t(`requirements.status.${r.status}`)}
                      {r.version !== null &&
                        ` · ${t("requirements.version", { version: r.version })}`}
                    </Badge>
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          {selected && draft && (
            <form
              className="flex flex-col gap-3 rounded-md border p-4"
              aria-label={t("requirements.fields.text")}
              onSubmit={(event) => {
                event.preventDefault();
                void act("validated");
              }}
            >
              <p className="text-xs text-muted-foreground">
                {t(`requirements.origin.${selected.origin}`)}
                {selected.indicative && (
                  <span data-testid="requirement-indicative">
                    {" \u00b7 "}
                    {t("validation.featureIndicative")}
                  </span>
                )}
              </p>
              <Label htmlFor="req-text">{t("requirements.fields.text")}</Label>
              <Textarea
                id="req-text"
                value={draft.text}
                onChange={(e) => setDraft({ ...draft, text: e.target.value })}
              />
              {selected.clause || draft.passage === null || !selected.fragmentId ? (
                <p className="text-sm" data-testid="requirement-clause">
                  {t("references.citesClause", {
                    clause: selected.clause?.clause ?? "",
                    reference: selected.clause?.reference ?? "",
                  })}
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="req-passage">{t("requirements.fields.passage")}</Label>
                    <SourceButton
                      source={{ fragmentId: selected.fragmentId, passage: draft.passage }}
                    />
                  </div>
                  <Textarea
                    id="req-passage"
                    value={draft.passage}
                    onChange={(e) => setDraft({ ...draft, passage: e.target.value })}
                  />
                </>
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="req-kind">{t("requirements.fields.kind")}</Label>
                  <select
                    id="req-kind"
                    className="h-9 rounded-md border bg-background px-2 text-sm"
                    value={draft.kind}
                    onChange={(e) =>
                      setDraft({ ...draft, kind: e.target.value as QuantityKind | "" })
                    }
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
                  <Label htmlFor="req-comparator">{t("requirements.fields.comparator")}</Label>
                  <select
                    id="req-comparator"
                    disabled={!draft.kind}
                    className="h-9 rounded-md border bg-background px-2 text-sm"
                    value={draft.comparator}
                    onChange={(e) =>
                      setDraft({ ...draft, comparator: e.target.value as Comparator })
                    }
                  >
                    {COMPARATORS.map((c) => (
                      <option key={c} value={c}>
                        {t(`requirements.comparators.${c}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="req-threshold">{t("requirements.fields.threshold")}</Label>
                  <Input
                    id="req-threshold"
                    disabled={!draft.kind}
                    value={draft.threshold}
                    onChange={(e) => setDraft({ ...draft, threshold: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="req-unit">{t("requirements.fields.unit")}</Label>
                  <Input
                    id="req-unit"
                    disabled={!draft.kind}
                    value={draft.unit}
                    onChange={(e) => setDraft({ ...draft, unit: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="req-tolerance">{t("requirements.fields.tolerance")}</Label>
                  <Input
                    id="req-tolerance"
                    disabled={!draft.kind}
                    value={draft.tolerance}
                    aria-describedby="req-tolerance-hint"
                    onChange={(e) => setDraft({ ...draft, tolerance: e.target.value })}
                  />
                </div>
              </div>
              {draft.kind && (
                <p id="req-tolerance-hint" className="text-xs text-muted-foreground">
                  {t("requirements.fields.toleranceHint")}
                </p>
              )}
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <div className="flex gap-2">
                <Button type="submit" disabled={pending}>
                  {t("requirements.validate")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => void act("rejected")}
                >
                  {t("requirements.reject")}
                </Button>
              </div>
            </form>
          )}
          {selected && (
            <FeedbackButton
              key={selected.versionId}
              kind="requirement_version"
              subjectId={selected.versionId}
            />
          )}
        </section>
      </div>
    </section>
  );
}
