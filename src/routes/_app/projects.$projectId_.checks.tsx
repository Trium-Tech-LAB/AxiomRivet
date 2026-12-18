import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ElectricalStatement } from "@/components/electrical/ElectricalStatement";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { SimpleRevalidate } from "@/components/simple/SimpleRevalidate";
import { SourceButton } from "@/components/source/SourceViewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { WorkflowPanel } from "@/components/workflow/WorkflowPanel";
import { type MessageKey, useT } from "@/i18n";
import { articleBefore } from "@/lib/article";
import {
  createCheck,
  createDeliverable,
  decideInput,
  decideNotApplicable,
  enterInput,
  enterLabel,
  listChecks,
  markRequirementFireSafety,
  readAsOf,
  runCheckFn,
} from "@/lib/checks/checks";
import { revalidationReason } from "@/lib/checks/revalidation";
import { inputLabel, parseInputName, RULE_GROUPS, type RuleId } from "@/lib/checks/rules";
import { getProject } from "@/lib/projects";
import { selectClass } from "@/lib/utils";
import { getMyRoles, getWorkflow } from "@/lib/workflow/workflow";

export const Route = createFileRoute("/_app/projects/$projectId_/checks")({
  // `full` opens the complete screen from the simple interface (docs/UI-SIMPLE.md).
  validateSearch: (search: Record<string, unknown>): { asOf?: string; full?: boolean } => ({
    ...(typeof search.asOf === "string" &&
      !Number.isNaN(Date.parse(search.asOf)) && { asOf: new Date(search.asOf).toISOString() }),
    ...((search.full === true || search.full === "true") && { full: true }),
  }),
  loaderDeps: ({ search }) => ({ asOf: search.asOf }),
  loader: async ({ params, deps }) => {
    const data = { projectId: params.projectId };
    const [project, checks, workflow, roles] = await Promise.all([
      getProject({ data }),
      listChecks({ data }),
      getWorkflow({ data }),
      getMyRoles({ data }),
    ]);
    const asOf = await readAsOf({ data: { ...data, asOf: deps.asOf } });
    return { project, checks, workflow, roles, asOf, reading: deps.asOf ?? null };
  },
  component: Page,
});

/**
 * The simple interface reviews the checks whose result no longer holds, one at a time; `full`, or a
 * reading at a past date, opens the complete screen.
 */
function Page() {
  const { uiMode } = Route.useRouteContext().preferences;
  const { full, asOf: at } = Route.useSearch();
  const { project, checks, asOf, roles } = Route.useLoaderData();
  if (uiMode === "simple" && !full && !at)
    return (
      <SimpleRevalidate
        projectId={project.id}
        checks={checks}
        asOf={asOf}
        canAct={roles.some((r) => r === "producer" || r === "checker")}
      />
    );
  return <ChecksPage />;
}

type Data = Awaited<ReturnType<typeof listChecks>>;
type Check = Data["deliverables"][number]["checks"][number];
type Outcome =
  | { ok: true }
  | {
      ok: false;
      error:
        | "notValidated"
        | "markSeparation"
        | "stale"
        | "invalid"
        | "forbidden"
        | "workPackage"
        | "emergencyLighting";
    };

/**
 * The input names a check shows: required and optional single inputs, then each list with its
 * items so far and one empty item to add (at most 100, the engine's limit).
 */
function inputSlots(check: Check) {
  const { required, optional, oneOf, lists } = check.spec;
  const slots: { name: string; optional: boolean; oneOf?: boolean; label: boolean }[] = [
    ...required.map((name) => ({ name, optional: false, label: false })),
    ...optional.map((name) => ({
      name,
      optional: true,
      oneOf: oneOf.includes(name),
      label: false,
    })),
  ];
  for (const { prefix, fields } of lists) {
    const items = check.inputs
      .map((i) => parseInputName(i.name))
      .filter((p) => p.base === prefix && p.item !== null)
      .map((p) => p.item ?? 0);
    const last = Math.min(Math.max(0, ...items) + 1, 100);
    for (let n = 1; n <= last; n++)
      for (const name of fields.length > 0
        ? fields.map((f) => `${prefix}.${n}.${f}`)
        : [`${prefix}.${n}`])
        slots.push({ name, optional: false, label: prefix === "stated_class" });
  }
  return slots;
}

/**
 * Fire safety (ROADMAP.md, "Fire safety: what the tool must never claim"): the one-line statement,
 * the full statement one action away, and the counts of possible gaps and of results not shown.
 */
function FireSafetyBar({ checks }: { checks: Check[] }) {
  const t = useT();
  const smoke = checks.filter((c) => c.fireSafetyRule);
  const count = (state: string) => smoke.filter((c) => c.result?.state === state).length;
  return (
    <FireSafetyStatement>
      {smoke.length > 0 && (
        <p data-testid="fire-safety-counts" className="text-muted-foreground">
          {t("checks.possibleGaps", { count: count("possible_gap") })}
          {" \u00b7 "}
          {t("checks.notShown", { count: count("not_shown_fire_safety") })}{" "}
          <span className="text-xs">({t("checks.notShownHint")})</span>
        </p>
      )}
    </FireSafetyStatement>
  );
}

const refusalKey = (error: Extract<Outcome, { ok: false }>["error"]): MessageKey =>
  `checks.errors.${error}`;

function ChecksPage() {
  const t = useT();
  const { project, checks, workflow, asOf, reading } = Route.useLoaderData();
  const stateNow = new Map(asOf.checks.map((c) => [c.check_id, c]));
  const { act, pending, errorAlert } = useAction(refusalKey);
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("checks.title")}
        </h1>
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("checks.intro")}</p>
      {checks.deliverables.length === 0 && (
        <ol
          className="flex max-w-3xl list-decimal flex-col gap-1 rounded-xl border p-4 pl-9 text-sm"
          aria-label={t("checks.firstSteps.title")}
          data-testid="checks-first-steps"
        >
          <li>
            <Link
              to="/projects/$projectId/requirements"
              params={{ projectId: project.id }}
              className="text-link hover:underline"
            >
              {t("checks.firstSteps.requirements")}
            </Link>
          </li>
          <li>
            <Link
              to="/projects/$projectId/notes"
              params={{ projectId: project.id }}
              className="text-link hover:underline"
            >
              {t("checks.firstSteps.values")}
            </Link>
          </li>
          <li>{t("checks.firstSteps.object")}</li>
        </ol>
      )}
      {checks.workPackages.some((w) => w.trade === "electrical_power") && <ElectricalStatement />}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          const title = String(fields.get("title") ?? "");
          const workPackageId = String(fields.get("workPackage") ?? "") || undefined;
          void act(() =>
            createDeliverable({ data: { projectId: project.id, title, workPackageId } }),
          ).then(() => form.reset());
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor="deliverable-title">{t("checks.deliverableTitle")}</Label>
          <Input id="deliverable-title" name="title" required className="w-72" />
        </div>
        {checks.workPackages.length > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="deliverable-package">{t("checks.workPackage")}</Label>
            <select id="deliverable-package" name="workPackage" className={selectClass}>
              <option value="">{t("checks.noWorkPackage")}</option>
              {checks.workPackages.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} {w.name} ({t(`trades.${w.trade}`)})
                </option>
              ))}
            </select>
          </div>
        )}
        <Button type="submit" disabled={pending}>
          {t("checks.addDeliverable")}
        </Button>
      </form>
      {errorAlert}
      {(reading || checks.deliverables.length > 0) && <AsOfPanel asOf={asOf} reading={reading} />}
      {!reading &&
        checks.deliverables.map((deliverable) => (
          <section
            key={deliverable.id}
            aria-label={deliverable.title}
            className="flex flex-col gap-4 rounded-lg border p-4"
          >
            <h2 className="text-lg font-semibold">{deliverable.title}</h2>
            {(deliverable.fireSafetyPackage ||
              deliverable.checks.some((c) => c.fireSafetyRule)) && (
              <FireSafetyBar checks={deliverable.checks} />
            )}
            <NewCheck
              deliverableId={deliverable.id}
              smokeControl={deliverable.smokeControl}
              fireSafetyTrade={deliverable.fireSafetyTrade}
              requirements={checks.requirements}
            />
            {deliverable.checks.map((check) => (
              <CheckCard
                key={check.id}
                check={check}
                fragments={checks.fragments}
                revalidation={
                  stateNow.get(check.id)?.state === "to_revalidate"
                    ? revalidationReason(t, stateNow.get(check.id)?.revalidation_reason)
                    : null
                }
              />
            ))}
            <WorkflowPanel deliverableId={deliverable.id} workflow={workflow} />
          </section>
        ))}
    </section>
  );
}

function NewCheck({
  deliverableId,
  smokeControl,
  fireSafetyTrade,
  requirements,
}: {
  deliverableId: string;
  smokeControl: boolean;
  fireSafetyTrade: "sprinkler" | "low_current" | null;
  requirements: Data["requirements"];
}) {
  const t = useT();
  const { act, pending, errorAlert } = useAction(refusalKey);
  // Audit lot 3: no rule is refused. The database runs a general rule under its fire safety
  // version wherever the check is a fire safety one, so the versions themselves are not offered.
  const groups = (Object.keys(RULE_GROUPS) as (keyof typeof RULE_GROUPS)[])
    .filter((g) => g !== "fire_safety" && (fireSafetyTrade ? g !== "smoke_control" : true))
    .sort((a, b) =>
      smokeControl ? Number(b === "smoke_control") - Number(a === "smoke_control") : 0,
    );
  if (requirements.length === 0)
    return <p className="text-sm text-muted-foreground">{t("checks.noRequirement")}</p>;
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void act(() =>
          createCheck({
            data: {
              deliverableId,
              requirementId: String(form.get("requirement")),
              rule: String(form.get("rule")) as RuleId,
              objectLabel: String(form.get("object")),
            },
          }),
        );
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`req-${deliverableId}`}>{t("checks.requirement")}</Label>
        <select id={`req-${deliverableId}`} name="requirement" className={`${selectClass} w-72`}>
          {requirements.map((r) => (
            <option key={r.id} value={r.id}>
              {r.text}
              {r.requiredClass
                ? ` (${r.requiredClass.required.join(" ")})`
                : r.threshold && ` (${r.comparator} ${r.threshold} ${r.unit})`}
              {r.fireSafety.reason && ` \u2014 ${t("checks.requirementFireSafety.option")}`}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`rule-${deliverableId}`}>{t("checks.rule")}</Label>
        <select id={`rule-${deliverableId}`} name="rule" className={`${selectClass} max-w-md`}>
          {groups.map((group) => (
            <optgroup key={group} label={t(`checks.ruleGroups.${group}`)}>
              {RULE_GROUPS[group].map((rule) => (
                <option key={rule} value={rule}>
                  {t(`checks.rules.${rule}`)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {smokeControl && <p className="text-xs text-muted-foreground">{t("checks.smokeOnly")}</p>}
        {fireSafetyTrade && (
          <p className="text-xs text-muted-foreground">{t("checks.fireSafetyOnly")}</p>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`object-${deliverableId}`}>{t("checks.object")}</Label>
        <Input id={`object-${deliverableId}`} name="object" required className="w-48" />
      </div>
      <Button type="submit" variant="outline" disabled={pending}>
        {t("checks.addCheck")}
      </Button>
      {errorAlert}
    </form>
  );
}

/**
 * Audit lot 3: why the requirement of a check is a fire safety one, or not, and a person's mark.
 * Its work package decides alone; otherwise a person's mark, else the terms of its text.
 */
function RequirementFireSafety({
  requirement,
}: {
  requirement: NonNullable<Check["requirement"]>;
}) {
  const t = useT();
  const { act, pending, errorAlert } = useAction(refusalKey);
  const { reason, marked } = requirement.fireSafety;
  const value = marked === true ? "yes" : marked === false ? "no" : "auto";
  // A lift may show results that find no gap: it waits for a reason before it is recorded.
  const [lift, setLift] = useState<"auto" | "no" | null>(null);
  const [why, setWhy] = useState("");
  const record = (next: string, liftReason?: string) =>
    act(() =>
      markRequirementFireSafety({
        data: {
          requirementId: requirement.id,
          fireSafety: next === "auto" ? null : next === "yes",
          reason: liftReason,
        },
      }),
    );
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3" data-testid="requirement-fire-safety">
      {(reason !== null || marked === false) && (
        <p
          className="basis-full text-muted-foreground"
          data-testid="requirement-fire-safety-reason"
        >
          {t(`checks.requirementFireSafety.reasons.${reason ?? "none"}`)}
        </p>
      )}
      {reason !== "package" && (
        <label className="flex items-center gap-2 text-muted-foreground">
          {t("checks.requirementFireSafety.marking")}
          <select
            className={selectClass}
            value={lift ?? value}
            disabled={pending}
            onChange={(event) => {
              const next = event.target.value;
              if (next === value) setLift(null);
              else if (next === "no" || (next === "auto" && marked === true)) setLift(next);
              else {
                setLift(null);
                void record(next);
              }
            }}
          >
            <option value="auto">{t("checks.requirementFireSafety.choices.auto")}</option>
            <option value="yes">{t("checks.requirementFireSafety.choices.yes")}</option>
            <option value="no">{t("checks.requirementFireSafety.choices.no")}</option>
          </select>
        </label>
      )}
      {lift && (
        <form
          className="flex basis-full flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void record(lift, why).then(() => {
              setLift(null);
              setWhy("");
            });
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`lift-${requirement.id}`}>
              {t("checks.requirementFireSafety.liftReason")}
            </Label>
            <Input
              id={`lift-${requirement.id}`}
              value={why}
              onChange={(event) => setWhy(event.target.value)}
              maxLength={2000}
              required
              className="w-80"
            />
          </div>
          <Button type="submit" size="sm" variant="outline" disabled={pending || !why.trim()}>
            {t("checks.requirementFireSafety.lift")}
          </Button>
          <p className="basis-full text-xs text-muted-foreground">
            {t("checks.requirementFireSafety.liftHint")}
          </p>
        </form>
      )}
      {errorAlert}
    </div>
  );
}

function CheckCard({
  check,
  fragments,
  revalidation,
}: {
  check: Check;
  fragments: Data["fragments"];
  revalidation: string | null;
}) {
  const t = useT();
  const { act, pending, errorAlert } = useAction(refusalKey);
  const result = check.result;
  return (
    <article
      id={`item-${check.id}`}
      aria-label={check.objectLabel}
      className="flex flex-col gap-3 rounded-md border p-4"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">{check.objectLabel}</h3>
        <span className="text-sm text-muted-foreground">{t(`checks.rules.${check.rule}`)}</span>
        {revalidation !== null && (
          <Badge data-testid="check-revalidate" variant="destructive">
            {t("checks.states.to_revalidate")}
            {revalidation && ` \u2014 ${revalidation}`}
          </Badge>
        )}
      </header>
      {check.requirement && (
        <div className="text-sm">
          <p>
            {check.requirement.text}{" "}
            <span className="text-muted-foreground">
              ({t("checks.version", { version: check.requirement.version })})
            </span>
          </p>
          <div className="mt-1 flex items-start gap-2">
            <blockquote className="border-l-2 pl-3 text-muted-foreground">
              {articleBefore(check.requirement.article, check.requirement.passage ?? "") && (
                <span className="mr-2">{check.requirement.article}</span>
              )}
              {check.requirement.passage}
            </blockquote>
            {check.requirement.fragmentId && (
              <SourceButton
                source={{
                  fragmentId: check.requirement.fragmentId,
                  passage: check.requirement.passage ?? undefined,
                }}
              />
            )}
          </div>
          <RequirementFireSafety requirement={check.requirement} />
        </div>
      )}
      <h4 className="text-sm font-semibold">{t("checks.values")}</h4>
      {check.spec.lists.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("checks.listHint")}
          {check.spec.lists.some((l) => l.prefix === "stated_class") && ` ${t("checks.classHint")}`}
        </p>
      )}
      {check.requirement?.requiredClass && (
        <p className="text-sm" data-testid="required-class">
          {t("checks.requiredClass")}: {check.requirement.requiredClass.required.join(" ")}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {inputSlots(check).map(({ name, optional, oneOf, label: labelInput }) => {
          const input = check.inputs.find((i) => i.name === name);
          return (
            <li key={name} className="flex flex-col gap-2 text-sm" data-testid={`input-${name}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-44 font-medium">
                  {inputLabel(t, name)}
                  {optional && (
                    <span className="ml-1 font-normal text-muted-foreground">
                      ({t(oneOf ? "checks.oneOf" : "checks.optional")})
                    </span>
                  )}
                </span>
                {input ? (
                  <>
                    <span>{input.label ?? valueWithUnit(input.value, input.unit)}</span>
                    <Badge variant={input.status === "validated" ? "default" : "outline"}>
                      {t(`checks.status.${input.status}`)}
                    </Badge>
                    <span className="text-muted-foreground">
                      {t(`checks.sources.${input.source}`)}
                      {input.article && ` ${input.article}`}
                      {input.passage && ` « ${input.passage} »`}
                      {input.note && ` — ${input.note}`}
                    </span>
                    {input.fragmentId ? (
                      <SourceButton
                        source={{ fragmentId: input.fragmentId, passage: input.passage ?? "" }}
                      />
                    ) : input.documentId ? (
                      <SourceButton
                        source={{
                          documentId: input.documentId,
                          page: input.page ?? undefined,
                          rect: input.rect ?? undefined,
                        }}
                      />
                    ) : null}
                    {input.status === "proposed" && (
                      <>
                        <Button
                          size="sm"
                          disabled={pending}
                          aria-label={`${t("checks.validate")} ${inputLabel(t, name)}`}
                          onClick={() =>
                            void act(() =>
                              decideInput({ data: { inputId: input.id, status: "validated" } }),
                            )
                          }
                        >
                          {t("checks.validate")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          onClick={() =>
                            void act(() =>
                              decideInput({ data: { inputId: input.id, status: "rejected" } }),
                            )
                          }
                        >
                          {t("checks.reject")}
                        </Button>
                      </>
                    )}
                  </>
                ) : null}
              </div>
              <InputForm
                checkId={check.id}
                name={name}
                labelInput={labelInput}
                fragments={fragments}
              />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={pending}
          onClick={() => void act(() => runCheckFn({ data: { checkId: check.id } }))}
        >
          {pending ? t("checks.running") : t("checks.run")}
        </Button>
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
            void act(() => decideNotApplicable({ data: { checkId: check.id, reason } }));
          }}
        >
          <Input
            name="reason"
            required
            aria-label={t("checks.notApplicableReason")}
            placeholder={t("checks.notApplicableReason")}
            className="w-64"
          />
          <Button type="submit" variant="outline" disabled={pending}>
            {t("checks.notApplicable")}
          </Button>
        </form>
      </div>
      {errorAlert}
      <section aria-label={t("checks.computation")} className="rounded-md bg-muted p-3 text-sm">
        {result ? (
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">{t("checks.reason")}</dt>
            <dd>
              <Badge
                data-testid="check-state"
                variant={
                  result.state === "violated" || result.state === "possible_gap"
                    ? "destructive"
                    : result.state === "satisfied"
                      ? "default"
                      : "outline"
                }
              >
                {t(`checks.states.${result.state}`)}
              </Badge>{" "}
              {result.assurance && (
                <span
                  data-testid="check-assurance"
                  title={
                    result.assurance === "formal_proof" ? t("checks.assuranceScope") : undefined
                  }
                >
                  {t("checks.assurance.label")}: {t(`checks.assurance.${result.assurance}`)}
                </span>
              )}{" "}
              {result.ruleVersion !== null && (
                <span data-testid="check-validation" className="text-muted-foreground">
                  {t(result.indicative ? "validation.ruleIndicative" : "validation.ruleValidated")}
                </span>
              )}
              {result.reason && (
                <span data-testid="check-reason" className="ml-2 text-muted-foreground">
                  {result.reason === "too_close_to_decide" ? t("checks.tooClose") : result.reason}
                </span>
              )}
            </dd>
            {result.valueNum && (
              <>
                <dt className="text-muted-foreground">{t("checks.computed")}</dt>
                <dd data-testid="check-value">
                  {result.valueNum}/{result.valueDen} ≈ {result.valueDecimal} {result.unit}
                </dd>
              </>
            )}
            {result.computed && (
              <>
                <dt className="text-muted-foreground">{t("checks.recomputed")}</dt>
                <dd data-testid="check-recomputed">
                  {result.computed.num}/{result.computed.den} ≈ {result.computed.decimal}{" "}
                  {result.computed.unit}
                </dd>
              </>
            )}
            {result.ranks && (
              <>
                <dt className="text-muted-foreground">{t("checks.ranks")}</dt>
                <dd data-testid="check-ranks">
                  {result.ranks.map(([stated, required]) => `${stated} / ${required}`).join(", ")}
                </dd>
              </>
            )}
            {result.effectiveBound && !result.tolerance && (
              <>
                <dt className="text-muted-foreground">{t("checks.bound")}</dt>
                <dd data-testid="check-bound">
                  {result.effectiveBound.num}/{result.effectiveBound.den} ≈{" "}
                  {result.effectiveBound.decimal} {result.effectiveBound.unit}
                </dd>
              </>
            )}
            {result.tolerance && (
              <>
                <dt className="text-muted-foreground">{t("checks.tolerance")}</dt>
                <dd data-testid="check-tolerance">
                  {result.tolerance.value} {result.tolerance.unit}
                  {result.effectiveBound && (
                    <span className="ml-2 text-muted-foreground">
                      {t("checks.effectiveBound")}: {result.effectiveBound.num}/
                      {result.effectiveBound.den} ≈ {result.effectiveBound.decimal}{" "}
                      {result.effectiveBound.unit}
                    </span>
                  )}
                </dd>
              </>
            )}
            {result.certificate && (
              <>
                <dt className="text-muted-foreground">{t("checks.certificate")}</dt>
                <dd>
                  {result.certificate.lhs} {result.certificate.comparator} {result.certificate.rhs}
                  {result.ruleVersion && (
                    <span className="ml-2 text-muted-foreground">
                      {t("checks.ruleVersion", { version: result.ruleVersion })}
                    </span>
                  )}
                </dd>
              </>
            )}
            {result.proof && (
              <>
                <dt className="text-muted-foreground">{t("checks.proof")}</dt>
                <dd data-testid="check-proof">
                  {result.proof.status}
                  {result.proof.toolchain && ` — ${result.proof.toolchain}`}
                </dd>
              </>
            )}
          </dl>
        ) : (
          <p className="text-muted-foreground">{t("checks.noResult")}</p>
        )}
        <p className="mt-2 text-xs text-muted-foreground">{t("checks.scope")}</p>
      </section>
      {result && <FeedbackButton kind="check_result" subjectId={result.id} />}
    </article>
  );
}

function InputForm({
  checkId,
  name,
  labelInput,
  fragments,
}: {
  checkId: string;
  name: string;
  /** A component of a stated class: a label, no value or unit. */
  labelInput: boolean;
  fragments: Data["fragments"];
}) {
  const t = useT();
  const { act, pending, errorAlert } = useAction(refusalKey);
  const [source, setSource] = useState<"manual" | "passage">("manual");
  const label = inputLabel(t, name);
  const id = `${checkId}-${name}`;
  return (
    <form
      aria-label={`${t("checks.enter")} ${label}`}
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const from = {
          checkId,
          name,
          source,
          fragmentId: source === "passage" ? String(data.get("fragment")) : undefined,
          passage: source === "passage" ? String(data.get("passage") ?? "") : undefined,
          note: String(data.get("note") ?? "") || undefined,
        };
        void act(() =>
          labelInput
            ? enterLabel({ data: { ...from, label: String(data.get("label") ?? "") } })
            : enterInput({
                data: {
                  ...from,
                  value: String(data.get("value") ?? ""),
                  unit: String(data.get("unit") ?? ""),
                },
              }),
        ).then(() => form.reset());
      }}
    >
      {labelInput ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-label`}>{`${label} — ${t("checks.label")}`}</Label>
          <Input id={`${id}-label`} name="label" required maxLength={40} className="w-28" />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-value`}>{`${label} — ${t("checks.value")}`}</Label>
            <Input id={`${id}-value`} name="value" required className="w-28" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-unit`}>{`${label} — ${t("checks.unit")}`}</Label>
            <Input id={`${id}-unit`} name="unit" required className="w-20" />
          </div>
        </>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-source`}>{`${label} — ${t("checks.source")}`}</Label>
        <select
          id={`${id}-source`}
          className={selectClass}
          value={source}
          onChange={(e) => setSource(e.target.value as "manual" | "passage")}
        >
          <option value="manual">{t("checks.sources.manual")}</option>
          <option value="passage">{t("checks.sources.passage")}</option>
        </select>
      </div>
      {source === "passage" ? (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-fragment`}>{t("checks.fragment")}</Label>
            <select id={`${id}-fragment`} name="fragment" className={`${selectClass} w-48`}>
              {fragments.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.article ?? ""} {f.text.slice(0, 60)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-passage`}>{t("checks.passage")}</Label>
            <Input id={`${id}-passage`} name="passage" required className="w-64" />
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-note`}>{`${label} — ${t("checks.note")}`}</Label>
          <Input id={`${id}-note`} name="note" className="w-56" />
        </div>
      )}
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {`${t(labelInput ? "checks.enterLabel" : "checks.enter")} — ${label}`}
      </Button>
      {errorAlert}
    </form>
  );
}

type AsOf = Awaited<ReturnType<typeof readAsOf>>;

/** Reading as of a date, and the possible impact of a change of each requirement. */
function AsOfPanel({ asOf, reading }: { asOf: AsOf; reading: string | null }) {
  const t = useT();
  const navigate = Route.useNavigate();
  const local = (iso: string) => new Date(iso).toISOString().slice(0, 19);
  return (
    <section aria-label={t("checks.asOf")} className="flex flex-col gap-3">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = String(new FormData(event.currentTarget).get("asOf") ?? "");
          if (value)
            void navigate({
              search: (prev) => ({ ...prev, asOf: new Date(`${value}Z`).toISOString() }),
            });
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor="as-of">{t("checks.asOf")}</Label>
          <Input
            id="as-of"
            name="asOf"
            type="datetime-local"
            step="1"
            defaultValue={reading ? local(reading) : ""}
            className="w-60"
          />
        </div>
        <Button type="submit" size="sm" variant="outline">
          {t("checks.asOfApply")}
        </Button>
        {reading && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void navigate({ search: (prev) => ({ full: prev.full }) })}
          >
            {t("checks.asOfNow")}
          </Button>
        )}
      </form>
      {reading && (
        <div className="flex flex-col gap-2 rounded-md border p-3 text-sm">
          <h2 className="font-semibold">
            {t("checks.asOfTitle", { date: `${local(reading)} UTC` })}
          </h2>
          <ul data-testid="as-of-checks">
            {asOf.checks.map((c) => (
              <li key={c.check_id}>
                {c.object_label}:{" "}
                {c.state ? t(`checks.states.${c.state as "satisfied"}`) : t("checks.noResult")}
                {c.assurance && ` (${t(`checks.assurance.${c.assurance}`)})`}
                {c.indicative && ` \u00b7 ${t("validation.ruleIndicative")}`}
                {c.value_num && ` \u2014 ${c.value_num}/${c.value_den} ${c.unit}`}
              </li>
            ))}
          </ul>
          <h3 className="font-semibold">{t("checks.asOfDecisions")}</h3>
          <ul data-testid="as-of-decisions">
            {asOf.decisions.map((d) => (
              <li key={d.revision_id}>
                {t("workflow.revision")} {d.label}: {t(`workflow.stages.${d.stage}`)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {asOf.impacts.some((i) => i.items.length > 0) && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">{t("checks.impactTitle")}</summary>
          <p className="text-muted-foreground">{t("checks.impactIncomplete")}</p>
          <ul>
            {asOf.impacts.flatMap((impact) =>
              impact.items.map((item) => (
                <li key={`${impact.requirementId}-${item.kind}-${item.id}`}>
                  {t(`checks.impactKinds.${item.kind as "check"}`)}: {item.label}
                </li>
              )),
            )}
          </ul>
        </details>
      )}
    </section>
  );
}

/** A value and its unit as entered; a pure number (unit `1`) is shown alone. */
function valueWithUnit(value: string | null, unit: string | null) {
  return unit === null || unit === "1" ? (value ?? "") : `${value ?? ""} ${unit}`;
}
