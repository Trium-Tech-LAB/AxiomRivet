// Checks to review again (docs/UI-SIMPLE.md, "Checks to review again"): a check whose result no
// longer holds, because a value, the requirement or the rule changed since it was computed, one at a
// time beside the requirement's passage and the sources of its values. The person validates or
// rejects the values proposed since, then has the engine compute it again, or records that it does
// not apply, with a reason. Entering a new value, linking a passage or a drawing zone, and setting
// up a check stay on the complete screen. The engine alone states a result.
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { ElectricalStatement } from "@/components/electrical/ElectricalStatement";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import {
  QueueDone,
  type QueueSource,
  Recorded,
  SimpleQueue,
  useQueue,
} from "@/components/simple/SimpleQueue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import {
  decideInput,
  decideNotApplicable,
  type listChecks,
  type readAsOf,
  runCheckFn,
} from "@/lib/checks/checks";
import { revalidationReason } from "@/lib/checks/revalidation";
import { inputLabel } from "@/lib/checks/rules";

type Data = Awaited<ReturnType<typeof listChecks>>;
type Check = Data["deliverables"][number]["checks"][number];
type AsOf = Awaited<ReturnType<typeof readAsOf>>;

const card = "flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6";
const refusalKey = (error: string) => `checks.errors.${error}` as MessageKey;

/** A value and its unit as entered; a pure number (unit `1`) is shown alone. */
const valueWithUnit = (value: string | null, unit: string | null) =>
  unit === null || unit === "1" ? (value ?? "") : `${value ?? ""} ${unit}`;

/** The checks whose last result no longer holds, in the order of the complete screen. */
export function checksToRevalidate(data: Data, asOf: AsOf) {
  const reasons = new Map(
    asOf.checks
      .filter((c) => c.state === "to_revalidate")
      .map((c) => [c.check_id, c.revalidation_reason]),
  );
  return data.deliverables.flatMap((d) =>
    d.checks
      .filter((c) => reasons.has(c.id))
      .map((check) => ({ check, deliverable: d.title, reason: reasons.get(check.id) ?? null })),
  );
}

function FullLink({ projectId, checkId }: { projectId: string; checkId?: string }) {
  const t = useT();
  return (
    <Link
      to="/projects/$projectId/checks"
      params={{ projectId }}
      search={{ full: true }}
      hash={checkId ? `item-${checkId}` : undefined}
      className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
    >
      {t("simple.revalidate.full")}
    </Link>
  );
}

/** A check's result as the engine stated it, with its assurance and its rule's status beside. */
function Result({ result }: { result: NonNullable<Check["result"]> }) {
  const t = useT();
  return (
    <p className="flex flex-wrap items-center gap-2 text-[0.9375rem]">
      <Badge
        data-testid="simple-revalidate-state"
        variant={
          result.state === "violated" || result.state === "possible_gap"
            ? "destructive"
            : result.state === "satisfied"
              ? "default"
              : "outline"
        }
      >
        {t(`checks.states.${result.state}`)}
      </Badge>
      {result.assurance && (
        <span>
          {t("checks.assurance.label")}: {t(`checks.assurance.${result.assurance}`)}
        </span>
      )}
      {result.ruleVersion !== null && (
        <span className="text-muted-foreground">
          {t(result.indicative ? "validation.ruleIndicative" : "validation.ruleValidated")}
        </span>
      )}
      {result.reason && (
        <span className="text-muted-foreground">
          {result.reason === "too_close_to_decide" ? t("checks.tooClose") : result.reason}
        </span>
      )}
    </p>
  );
}

/** The value inputs of a check, the rejected ones left out, the proposed ones to decide. */
function Values({ check, canAct }: { check: Check; canAct: boolean }) {
  const t = useT();
  const decide = useServerFn(decideInput);
  const { run, busy, errorAlert } = useAction(refusalKey);
  const shown = check.inputs.filter((i) => i.status !== "rejected");
  const held = new Set(shown.map((i) => i.name));
  const missing = check.spec.required.filter((name) => !held.has(name));
  return (
    <section
      className="flex flex-col gap-3"
      aria-label={t("checks.values")}
      data-tour="revalidateValues"
    >
      <h2 className="text-lg font-semibold">{t("checks.values")}</h2>
      {shown.length > 0 && (
        <ul className="flex flex-col gap-3">
          {shown.map((input) => (
            <li
              key={input.id}
              className="flex flex-col gap-2 rounded-xl border p-3 text-[0.9375rem]"
              data-testid={`simple-revalidate-input-${input.name}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{inputLabel(t, input.name)}</span>
                <span>{input.label ?? valueWithUnit(input.value, input.unit)}</span>
                <Badge variant={input.status === "validated" ? "default" : "outline"}>
                  {t(`checks.status.${input.status}`)}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                {t(`checks.sources.${input.source}`)}
                {input.article && ` ${input.article}`}
                {input.passage && ` « ${input.passage} »`}
                {input.note && ` — ${input.note}`}
              </p>
              {input.status === "proposed" && canAct && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    className="min-h-11"
                    disabled={busy}
                    aria-label={`${t("checks.validate")} ${inputLabel(t, input.name)}`}
                    onClick={() =>
                      void run(() => decide({ data: { inputId: input.id, status: "validated" } }))
                    }
                    data-tour="valueYes"
                  >
                    {t("checks.validate")}
                  </Button>
                  <Button
                    className="min-h-11"
                    variant="outline"
                    disabled={busy}
                    aria-label={`${t("checks.reject")} ${inputLabel(t, input.name)}`}
                    onClick={() =>
                      void run(() => decide({ data: { inputId: input.id, status: "rejected" } }))
                    }
                    data-tour="valueReject"
                  >
                    {t("checks.reject")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {missing.length > 0 && (
        <p className="text-[0.9375rem]" data-testid="simple-revalidate-missing">
          {t("simple.revalidate.missing", {
            names: missing.map((name) => inputLabel(t, name)).join(", "),
          })}
        </p>
      )}
      {errorAlert}
    </section>
  );
}

export function SimpleRevalidate({
  projectId,
  checks,
  asOf,
  canAct,
}: {
  projectId: string;
  checks: Data;
  asOf: AsOf;
  /** The roles that decide a value and compute a check: producer or checker. */
  canAct: boolean;
}) {
  const t = useT();
  const waiting = checksToRevalidate(checks, asOf);
  const { index, item, move } = useQueue(waiting);
  const compute = useServerFn(runCheckFn);
  const setAside = useServerFn(decideNotApplicable);
  const { run, busy, errorAlert } = useAction(refusalKey);
  // The check just settled and the result it had: its new result is shown once, after the reload.
  const [settled, setSettled] = useState<{ checkId: string; before: string | null } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  const whyId = useId();
  const allChecks = checks.deliverables.flatMap((d) => d.checks);
  const justSettled = settled ? allChecks.find((c) => c.id === settled.checkId) : undefined;
  const settledBlock =
    justSettled?.result && justSettled.result.id !== settled?.before ? (
      <div
        className="flex flex-col gap-1 rounded-xl border p-4"
        data-testid="simple-revalidate-settled"
        data-tour="revalidateSettled"
      >
        <p className="text-[0.9375rem] font-medium">{justSettled.objectLabel}</p>
        <Result result={justSettled.result} />
        <p className="text-xs text-muted-foreground">{t("checks.scope")}</p>
        <div data-tour="feedback">
          <FeedbackButton
            key={justSettled.result.id}
            kind="check_result"
            subjectId={justSettled.result.id}
          />
        </div>
      </div>
    ) : null;
  if (!item)
    return (
      <>
        {settledBlock && <div className="px-4 pt-6 sm:px-6">{settledBlock}</div>}
        <QueueDone
          projectId={projectId}
          message={t("simple.revalidate.none")}
          full={<FullLink projectId={projectId} />}
        />
      </>
    );
  const { check } = item;
  const done = () => {
    setSettled({ checkId: check.id, before: check.result?.id ?? null });
    setAsking(null);
    setWhy("");
  };
  const sources: QueueSource[] = [
    ...(check.requirement?.fragmentId
      ? [
          {
            label: t("simple.revalidate.requirement"),
            source: {
              fragmentId: check.requirement.fragmentId,
              passage: check.requirement.passage ?? undefined,
            },
          },
        ]
      : []),
    ...check.inputs
      .filter((i) => i.status !== "rejected")
      .flatMap((i): QueueSource[] =>
        i.fragmentId
          ? [
              {
                label: inputLabel(t, i.name),
                source: { fragmentId: i.fragmentId, passage: i.passage ?? undefined },
              },
            ]
          : i.documentId
            ? [
                {
                  label: inputLabel(t, i.name),
                  source: {
                    documentId: i.documentId,
                    page: i.page ?? undefined,
                    rect: i.rect ?? undefined,
                  },
                },
              ]
            : [],
      ),
  ];
  const reason = revalidationReason(t, item.reason);
  return (
    <SimpleQueue
      projectId={projectId}
      kind={t("simple.revalidate.kind")}
      title={`${check.objectLabel} · ${t(`checks.rules.${check.rule}`)}`}
      itemKey={check.id}
      index={index}
      total={waiting.length}
      onMove={(to) => {
        setSettled(null);
        setAsking(null);
        move(to);
      }}
      sources={sources}
      full={<FullLink projectId={projectId} checkId={check.id} />}
      testId="simple-revalidate"
    >
      <Recorded shown={settled !== null} />
      {settledBlock}
      <div className={card}>
        <p className="text-sm text-muted-foreground">{item.deliverable}</p>
        {/* The statements the complete screen shows beside these results (ROADMAP.md). */}
        {check.fireSafetyRule && (
          <div data-tour="revalidateStatement">
            <FireSafetyStatement />
          </div>
        )}
        {checks.workPackages.some((w) => w.trade === "electrical_power") && (
          <div data-tour="revalidateStatement">
            <ElectricalStatement />
          </div>
        )}
        <p
          className="text-[1.0625rem] font-medium"
          data-testid="simple-revalidate-reason"
          data-tour="revalidateReason"
        >
          {reason ? t("simple.revalidate.why", { reason }) : t("simple.today.revalidate.detail")}
        </p>
        {check.requirement && (
          <div className="flex flex-col gap-1 text-[0.9375rem]" data-tour="revalidateRequirement">
            <p>
              {check.requirement.text}{" "}
              <span className="text-muted-foreground">
                ({t("checks.version", { version: check.requirement.version })})
              </span>
            </p>
            {check.requirement.passage && (
              <blockquote className="border-l-2 pl-3 text-muted-foreground">
                {check.requirement.passage}
              </blockquote>
            )}
          </div>
        )}
        <Values key={check.id} check={check} canAct={canAct} />
        {check.result && (
          <section className="flex flex-col gap-2" data-tour="revalidateResult">
            <h2 className="text-lg font-semibold">{t("simple.revalidate.before")}</h2>
            <Result result={check.result} />
            <p className="text-xs text-muted-foreground">{t("checks.scope")}</p>
          </section>
        )}
        {canAct ? (
          <>
            <p className="text-sm text-muted-foreground">{t("simple.revalidate.hint")}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                className="min-h-11"
                size="lg"
                disabled={busy}
                onClick={() => void run(() => compute({ data: { checkId: check.id } }), done)}
                data-tour="revalidateCompute"
                data-testid="simple-revalidate-compute"
              >
                {busy ? t("checks.running") : t("simple.revalidate.compute")}
              </Button>
              {asking !== check.id && (
                <Button
                  className="min-h-11"
                  size="lg"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setAsking(check.id)}
                  data-tour="revalidateNotApplicable"
                >
                  {t("checks.notApplicable")}
                </Button>
              )}
            </div>
            {asking === check.id && (
              <form
                className="flex flex-col gap-2"
                data-tour="revalidateNotApplicable"
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(() => setAside({ data: { checkId: check.id, reason: why } }), done);
                }}
              >
                <Label htmlFor={whyId}>{t("checks.notApplicableReason")}</Label>
                <Input
                  id={whyId}
                  value={why}
                  onChange={(event) => setWhy(event.target.value)}
                  maxLength={2000}
                  required
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="submit"
                    className="min-h-11"
                    disabled={busy || !why.trim()}
                    data-testid="simple-revalidate-not-applicable"
                  >
                    {t("simple.revalidate.notApplicable")}
                  </Button>
                  <Button
                    type="button"
                    className="min-h-11"
                    variant="outline"
                    onClick={() => setAsking(null)}
                    data-tour="queueCancel"
                  >
                    {t("simple.queue.cancel")}
                  </Button>
                </div>
              </form>
            )}
          </>
        ) : (
          <p className="text-[0.9375rem]" data-testid="simple-revalidate-read-only">
            {t("simple.revalidate.readOnly")}
          </p>
        )}
        {errorAlert}
        {check.result && (
          <div data-tour="feedback">
            <FeedbackButton key={check.result.id} kind="check_result" subjectId={check.result.id} />
          </div>
        )}
      </div>
    </SimpleQueue>
  );
}
