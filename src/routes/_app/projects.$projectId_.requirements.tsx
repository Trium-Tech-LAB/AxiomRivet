import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Hint } from "@/components/Hint";
import { FragmentLocation, PieceKind } from "@/components/project/piece";
import { SimpleRequirements } from "@/components/simple/SimpleRequirements";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import { articleBefore } from "@/lib/article";
import { MAX_CLASS_COMPONENTS } from "@/lib/checks/rules";
import { dictionaryOf } from "@/lib/dictionary/dictionary";
import { getProject } from "@/lib/projects";
import { KINDS as REGISTER_KINDS, type Kind as RegisterKind } from "@/lib/register/calibration";
import {
  addRequirement,
  decideClassRequirement,
  decideRequirement,
  listRequirements,
  type RequirementRow,
  runRequirementProposal,
  setRequirementConcern,
} from "@/lib/requirements/requirements";
import {
  COMPARATORS,
  type Comparator,
  QUANTITY_KINDS,
  type QuantityKind,
} from "@/lib/requirements/values";
import { cn, selectClass } from "@/lib/utils";
import { getMyRoles, type ProjectRole } from "@/lib/workflow/workflow";

export const Route = createFileRoute("/_app/projects/$projectId_/requirements")({
  // `full` opens the complete screen from the simple interface (docs/UI-SIMPLE.md).
  validateSearch: (search: Record<string, unknown>): { asOf?: string; full?: boolean } => ({
    ...(typeof search.asOf === "string" && !Number.isNaN(Date.parse(search.asOf))
      ? { asOf: new Date(search.asOf).toISOString() }
      : {}),
    ...(search.full === true || search.full === "true" ? { full: true } : {}),
  }),
  loaderDeps: ({ search }) => ({ asOf: search.asOf }),
  loader: async ({ params, deps }) => {
    const data = { projectId: params.projectId };
    const [project, register, roles] = await Promise.all([
      getProject({ data }),
      listRequirements({ data: { ...data, asOf: deps.asOf } }),
      getMyRoles({ data }),
    ]);
    return { project, register, roles, reading: deps.asOf ?? null };
  },
  component: RequirementsScreen,
});

/** The simple interface decides the proposals one at a time; `full` and a past date open this one. */
const DECIDERS: readonly ProjectRole[] = ["change_manager", "approver", "compliance_officer"];

function RequirementsScreen() {
  const { project, register, roles, reading } = Route.useLoaderData();
  const search = Route.useSearch();
  const { uiMode } = Route.useRouteContext().preferences;
  // Only those who may decide a requirement (decide_requirement) get the one-at-a-time screen.
  const decides = roles.some((r) => DECIDERS.includes(r));
  if (uiMode === "simple" && !search.full && !reading && decides)
    return <SimpleRequirements projectId={project.id} requirements={register.requirements} />;
  return <RequirementsPage />;
}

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
  const [classTemplate, setClassTemplate] = useState(false);
  const hydrated = useHydrated();
  // A class is validated on a passage: no class template for a requirement citing a clause.
  const templates = (selected ? dictionaryOf(selected.trades).requirements : []).filter(
    (x) => x.kind !== "class" || draft?.passage !== null,
  );

  // Reset during render, not in an effect: a keystroke handled between the render that selects
  // another requirement and the effect would write the previous one's passage back into the draft.
  const [draftOfVersion, setDraftOfVersion] = useState(selected?.versionId);
  if (selected?.versionId !== draftOfVersion) {
    setDraftOfVersion(selected?.versionId);
    setDraft(selected ? draftOf(selected) : null);
    setError(null);
    setClassTemplate(false);
  }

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
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
            {t("requirements.title")}
          </h1>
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
          void navigate({
            search: (prev) => ({
              full: prev.full,
              ...(value ? { asOf: new Date(`${value}Z`).toISOString() } : {}),
            }),
          });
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
        {(["proposed", "validated", "rejected", "withdrawn"] as const)
          .filter((status) => status !== "withdrawn" || counts.withdrawn > 0)
          .map((status) => (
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
                {articleBefore(f.article, f.text) && (
                  <span className="mr-2 font-medium">{f.article}</span>
                )}
                <span className="whitespace-pre-line">{f.text}</span>
                {refusedFragmentIds.includes(f.id) && (
                  <Badge variant="outline" className="ml-2">
                    {t("requirements.refusedCitation")}
                  </Badge>
                )}
                {!reading && <ManualRequirement fragmentId={f.id} text={f.text} />}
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
                {selected.changeOrder && (
                  <span data-testid="requirement-change-order">
                    {" \u00b7 "}
                    {t(
                      selected.changeOrder.inForce
                        ? "requirements.amendedBy"
                        : "requirements.amendedByNotInForce",
                      { number: selected.changeOrder.number },
                    )}
                  </span>
                )}
                {selected.applies && (
                  <span data-testid="requirement-applies" className="block font-medium">
                    {selected.applies.withdrawn
                      ? t("requirements.appliesWithdrawn", {
                          number: selected.applies.number ?? "–",
                        })
                      : t("requirements.appliesAmended", {
                          number: selected.applies.number ?? "–",
                          value: selected.applies.value ?? "–",
                        })}
                  </span>
                )}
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
              {templates.length > 0 && (
                <div className="flex flex-col gap-1">
                  <Label htmlFor="req-template">{t("dictionary.template")}</Label>
                  {/* R23: fills the kind, the direction and the usual unit, never the value. */}
                  <select
                    id="req-template"
                    key={selected.versionId}
                    disabled={!hydrated}
                    className={selectClass}
                    defaultValue=""
                    aria-describedby="req-template-hint"
                    onChange={(e) => {
                      const x = templates.find((y) => y.id === e.target.value);
                      if (!x) return;
                      setClassTemplate(x.kind === "class");
                      // A value typed for another kind or unit never carries over to this one.
                      const same = x.kind === draft.kind && x.unit === draft.unit;
                      const cleared = same ? {} : { threshold: "", tolerance: "0" };
                      if (x.kind === "class") setDraft({ ...draft, ...cleared, kind: "" });
                      else
                        setDraft({
                          ...draft,
                          ...cleared,
                          kind: x.kind,
                          comparator: x.comparator,
                          unit: x.unit,
                        });
                    }}
                  >
                    <option value="">{t("dictionary.noTemplate")}</option>
                    {templates.map((x) => (
                      <option key={x.id} value={x.id}>
                        {t(`dictionary.requirements.${x.id}`)}
                      </option>
                    ))}
                  </select>
                  <p id="req-template-hint" className="text-xs text-muted-foreground">
                    {t(classTemplate ? "dictionary.classTemplateHint" : "dictionary.templateHint")}
                  </p>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="req-kind">{t("requirements.fields.kind")}</Label>
                  <select
                    id="req-kind"
                    className={selectClass}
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
                    className={selectClass}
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
          {/* A class is validated on a passage: a requirement citing a clause takes none (R17). */}
          {selected && draft && draft.passage !== null && (
            <ClassForm
              key={`class-${selected.versionId}`}
              selected={selected}
              text={draft.text}
              passage={draft.passage}
            />
          )}
          {selected && selected.status === "validated" && (
            <ConcernForm key={`concern-${selected.versionId}`} selected={selected} />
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

/**
 * A requirement on a class (R20, classification_match): the required label of each component and
 * its scale, from lowest to highest, ordered and validated by the person. Validating makes a new
 * requirement version that holds them.
 */
function ClassForm({
  selected,
  text,
  passage,
}: {
  selected: RequirementRow;
  text: string;
  passage: string;
}) {
  const t = useT();
  const router = useRouter();
  const [components, setComponents] = useState(
    selected.requiredClass
      ? selected.requiredClass.required.map((required, i) => ({
          required,
          scale: (selected.requiredClass?.scales[i] ?? []).join(", "),
        }))
      : [{ required: "", scale: "" }],
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const set = (i: number, field: "required" | "scale", value: string) =>
    setComponents(components.map((c, j) => (j === i ? { ...c, [field]: value } : c)));
  return (
    <form
      className="flex flex-col gap-3 rounded-md border p-4"
      aria-label={t("requirements.classTitle")}
      onSubmit={async (event) => {
        event.preventDefault();
        setPending(true);
        setError(null);
        try {
          const outcome = await decideClassRequirement({
            data: {
              versionId: selected.versionId,
              text,
              passage,
              components: components.map((c) => ({
                required: c.required,
                scale: c.scale
                  .split(",")
                  .map((x) => x.trim())
                  .filter((x) => x.length > 0),
              })),
            },
          });
          if (!outcome.ok) setError(t(`requirements.errors.${outcome.error}`));
          else await router.invalidate();
        } catch {
          setError(t("requirements.errors.invalidClass"));
        } finally {
          setPending(false);
        }
      }}
    >
      <h3 className="font-medium">{t("requirements.classTitle")}</h3>
      <p className="text-xs text-muted-foreground">{t("requirements.classHint")}</p>
      {selected.requiredClass && (
        <p className="text-sm" data-testid="requirement-class">
          {t("requirements.classShown", { required: selected.requiredClass.required.join(" ") })}
        </p>
      )}
      {components.map((c, i) => (
        <fieldset
          // biome-ignore lint/suspicious/noArrayIndexKey: components have no identity but their place
          key={i}
          className="grid gap-2 sm:grid-cols-[10rem_1fr]"
        >
          <legend className="text-sm font-medium">
            {t("requirements.classComponent", { n: i + 1 })}
          </legend>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`class-required-${i}`}>{t("requirements.classRequired")}</Label>
            <Input
              id={`class-required-${i}`}
              value={c.required}
              maxLength={40}
              required
              onChange={(e) => set(i, "required", e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`class-scale-${i}`}>{t("requirements.classScale")}</Label>
            <Input
              id={`class-scale-${i}`}
              value={c.scale}
              required
              onChange={(e) => set(i, "scale", e.target.value)}
            />
          </div>
        </fieldset>
      ))}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {components.length < MAX_CLASS_COMPONENTS && (
          <Button
            type="button"
            variant="outline"
            onClick={() => setComponents([...components, { required: "", scale: "" }])}
          >
            {t("requirements.classAddComponent")}
          </Button>
        )}
        <Button type="submit" disabled={pending}>
          {t("requirements.classValidate")}
        </Button>
      </div>
    </form>
  );
}

/**
 * The kinds of register document a validated requirement concerns (R43): the assistant's preset
 * question lists it on an entry of that kind in its work package. Recorded as a new row.
 */
function ConcernForm({ selected }: { selected: RequirementRow }) {
  const t = useT();
  const router = useRouter();
  const [kinds, setKinds] = useState<RegisterKind[]>(selected.concerns ?? []);
  const [refused, setRefused] = useState(false);
  const changed =
    selected.concerns === null ||
    kinds.length !== selected.concerns.length ||
    kinds.some((k) => !selected.concerns?.includes(k));
  return (
    <form
      className="flex flex-col gap-2 rounded-md border p-3 text-sm"
      aria-label={t("requirements.concerns.title")}
      onSubmit={async (event) => {
        event.preventDefault();
        setRefused(false);
        const done = await setRequirementConcern({
          data: { requirementId: selected.requirementId, kinds },
        });
        if (!done.ok) setRefused(true);
        else await router.invalidate();
      }}
    >
      <p className="font-medium">{t("requirements.concerns.title")}</p>
      <p className="text-xs text-muted-foreground">{t("requirements.concerns.hint")}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {REGISTER_KINDS.map((k) => (
          <label key={k} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={kinds.includes(k)}
              onChange={(event) =>
                setKinds(event.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k))
              }
            />
            {t(`register.kinds.${k}`)}
          </label>
        ))}
      </div>
      {selected.concerns === null && (
        <p className="text-xs text-muted-foreground">{t("requirements.concerns.none")}</p>
      )}
      {refused && (
        <p role="alert" className="text-destructive">
          {t("requirements.concerns.forbidden")}
        </p>
      )}
      {changed && (
        <div>
          <Button type="submit" size="sm" variant="outline">
            {t("requirements.concerns.save")}
          </Button>
        </div>
      )}
    </form>
  );
}

/** A requirement the model missed, entered by hand on this fragment (audit of 1.2). */
function ManualRequirement({ fragmentId, text }: { fragmentId: string; text: string }) {
  const t = useT();
  const router = useRouter();
  const add = useServerFn(addRequirement);
  // A click before hydration would be lost.
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open)
    return (
      <div className="mt-2">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2"
          disabled={!hydrated}
          onClick={() => setOpen(true)}
        >
          {t("requirements.manual.open")}
        </Button>
      </div>
    );
  return (
    <form
      className="mt-2 flex flex-col gap-2"
      aria-label={t("requirements.manual.open")}
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setPending(true);
        setError(null);
        try {
          const outcome = await add({
            data: {
              fragmentId,
              text: String(form.get("text") ?? ""),
              passage: String(form.get("passage") ?? ""),
            },
          });
          if (!outcome.ok) setError(t(`requirements.errors.${outcome.error}`));
          else {
            setOpen(false);
            await router.invalidate();
          }
        } finally {
          setPending(false);
        }
      }}
    >
      <Label htmlFor={`manual-text-${fragmentId}`}>{t("requirements.manual.text")}</Label>
      <Textarea id={`manual-text-${fragmentId}`} name="text" required maxLength={2000} rows={2} />
      <Label htmlFor={`manual-passage-${fragmentId}`}>{t("requirements.manual.passage")}</Label>
      <Textarea
        id={`manual-passage-${fragmentId}`}
        name="passage"
        required
        maxLength={4000}
        rows={2}
        defaultValue={text}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {t("requirements.manual.add")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>
          {t("requirements.manual.cancel")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
