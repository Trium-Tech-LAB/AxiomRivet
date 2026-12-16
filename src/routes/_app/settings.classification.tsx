import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useDateFormat, useT } from "@/i18n";
import { agreementLines, agreementTotals } from "@/lib/intake/agreement";
import {
  getClassificationSettings,
  PATTERN_KINDS,
  prepareReport,
  refusePattern,
  sendReport,
  validatePattern,
  withdrawPattern,
} from "@/lib/intake/classification";
import type { LearningReport } from "@/lib/intake/learning-report";

export const Route = createFileRoute("/_app/settings/classification")({
  loader: () => getClassificationSettings(),
  component: ClassificationPage,
});

type Loaded = Extract<Awaited<ReturnType<typeof getClassificationSettings>>, { ok: true }>;

/** R131: how the classification of the import screen fares against what people confirmed. */
function ClassificationPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  return (
    <section className="flex max-w-4xl flex-col gap-8 px-5 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("classificationSettings.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("classificationSettings.intro")}</p>
      </div>
      {loaded.ok ? (
        <>
          <Agreement loaded={loaded} />
          <Patterns loaded={loaded} />
          <OtherLabels loaded={loaded} />
          <Report loaded={loaded} />
        </>
      ) : (
        <p className="text-sm">{t("classificationSettings.forbidden")}</p>
      )}
    </section>
  );
}

/**
 * R136: the anonymised report of what this server learned, read whole by the administrator before
 * they choose to send it. Off unless the operator set its address.
 */
function Report({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const date = useDateFormat();
  const router = useRouter();
  const hydrated = useHydrated();
  const prepare = useServerFn(prepareReport);
  const send = useServerFn(sendReport);
  const [report, setReport] = useState<LearningReport | null>(null);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const run = async (action: () => Promise<void>) => {
    setPending(true);
    try {
      await action();
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="flex flex-col gap-4 rounded-md border p-4" aria-labelledby="report-title">
      <h2 id="report-title" className="text-lg font-semibold">
        {t("classificationSettings.report.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("classificationSettings.report.intro")}</p>
      {!loaded.reportOn ? (
        <p className="text-sm" data-testid="report-off">
          {t("classificationSettings.report.off")}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!hydrated || pending}
              onClick={() =>
                run(async () => {
                  setOutcome(null);
                  const prepared = await prepare();
                  setReport(prepared.ok ? prepared.report : null);
                  if (!prepared.ok)
                    setOutcome(t(`classificationSettings.report.errors.${prepared.error}`));
                })
              }
            >
              {t("classificationSettings.report.prepare")}
            </Button>
            {report && (
              <Button
                type="button"
                size="sm"
                disabled={pending}
                onClick={() =>
                  run(async () => {
                    const sent = await send({ data: { report } });
                    setOutcome(
                      sent.ok
                        ? t("classificationSettings.report.received", { receipt: sent.receipt })
                        : t(`classificationSettings.report.errors.${sent.error}`),
                    );
                    setReport(null);
                    await router.invalidate();
                  })
                }
              >
                {t("classificationSettings.report.send")}
              </Button>
            )}
          </div>
          {report && (
            <pre
              className="max-h-96 overflow-auto rounded-md bg-muted p-3 text-xs"
              data-testid="report-body"
            >
              {JSON.stringify(report, null, 2)}
            </pre>
          )}
          {outcome && (
            <p role="status" className="text-sm">
              {outcome}
            </p>
          )}
        </>
      )}
      {loaded.reportsSent.length > 0 && (
        <ul className="text-sm" data-testid="reports-sent">
          {loaded.reportsSent.map((r) => (
            <li key={r.id}>
              {t("classificationSettings.report.sentLine", {
                date: date.format(new Date(r.sentAt)),
                state: t(`classificationSettings.report.states.${r.state ?? "pending"}`),
              })}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** R134: the labels typed for `other`, grouped and counted, as evidence for a new kind. */
function OtherLabels({ loaded }: { loaded: Loaded }) {
  const t = useT();
  return (
    <section
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby="other-labels-title"
    >
      <h2 id="other-labels-title" className="text-lg font-semibold">
        {t("classificationSettings.otherLabels.title")}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t("classificationSettings.otherLabels.intro")}
      </p>
      {loaded.otherLabels.length === 0 ? (
        <p className="text-sm">{t("classificationSettings.otherLabels.none")}</p>
      ) : (
        <table className="w-full text-sm" data-testid="other-labels">
          <thead>
            <tr className="text-left">
              <th className="py-1 pr-2">{t("classificationSettings.otherLabels.label")}</th>
              <th className="py-1 pr-2 text-right">
                {t("classificationSettings.otherLabels.pieces")}
              </th>
              <th className="py-1 text-right">
                {t("classificationSettings.otherLabels.projects")}
              </th>
            </tr>
          </thead>
          <tbody>
            {loaded.otherLabels.map((g) => (
              <tr key={g.key} className="border-t">
                <td className="py-1 pr-2">{g.label}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{g.pieces}</td>
                <td className="py-1 text-right tabular-nums">{g.projects}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Agreement({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const kind = (k: string | null) =>
    k === null
      ? t("classificationSettings.agreement.unclassified")
      : t(`pieceKinds.${k}` as MessageKey);
  const origin = (o: string | null) =>
    o === null
      ? t("classificationSettings.agreement.noOrigin")
      : t(`classificationSettings.origins.${o}` as MessageKey);
  const totals = agreementTotals(loaded.agreement);
  const lines = agreementLines(loaded.agreement);
  return (
    <section
      className="flex flex-col gap-4 rounded-md border p-4"
      aria-labelledby="agreement-title"
    >
      <h2 id="agreement-title" className="text-lg font-semibold">
        {t("classificationSettings.agreement.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("classificationSettings.agreement.intro")}</p>
      <p className="text-sm" data-testid="agreement-totals">
        {t("classificationSettings.agreement.totals", {
          confirmed: totals.confirmed,
          corrected: totals.corrected,
          unclassified: totals.unclassifiedThenConfirmed,
          unconfirmed: totals.unconfirmed,
        })}
      </p>
      {lines.length === 0 ? (
        <p className="text-sm">{t("classificationSettings.agreement.none")}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left">
              <th className="py-1 pr-2">{t("classificationSettings.agreement.proposed")}</th>
              <th className="py-1 pr-2">{t("classificationSettings.agreement.origin")}</th>
              <th className="py-1 pr-2 text-right">
                {t("classificationSettings.agreement.confirmed")}
              </th>
              <th className="py-1 pr-2 text-right">
                {t("classificationSettings.agreement.corrected")}
              </th>
              <th className="py-1 pr-2">{t("classificationSettings.agreement.correctedTo")}</th>
              <th className="py-1 text-right">
                {t("classificationSettings.agreement.unconfirmed")}
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={`${l.proposedKind}-${l.origin}`} className="border-t">
                <td className="py-1 pr-2">{kind(l.proposedKind)}</td>
                <td className="py-1 pr-2">{origin(l.origin)}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{l.confirmed}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{l.corrected}</td>
                <td className="py-1 pr-2">
                  {l.correctedTo.map((c) => `${kind(c.kind)} ${c.files}`).join(", ")}
                </td>
                <td className="py-1 text-right tabular-nums">{l.unconfirmed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

type Outcome = { ok: boolean; text: string } | null;
type PatternKind = (typeof PATTERN_KINDS)[number];

/** R133: the patterns the corrections suggest, and those in force, decided under a name. */
function Patterns({ loaded }: { loaded: Loaded }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const date = useDateFormat();
  const validate = useServerFn(validatePattern);
  const refuse = useServerFn(refusePattern);
  const withdraw = useServerFn(withdrawPattern);
  const [operator, setOperator] = useState("");
  const [kinds, setKinds] = useState<Record<string, PatternKind>>({});
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  async function run(action: () => Promise<{ ok: boolean; error?: "exists" | "forbidden" }>) {
    if (!operator.trim()) {
      setOutcome({ ok: false, text: t("classificationSettings.patterns.nameFirst") });
      return;
    }
    setPending(true);
    setOutcome(null);
    try {
      const result = await action();
      setOutcome(
        result.ok
          ? { ok: true, text: t("classificationSettings.patterns.saved") }
          : {
              ok: false,
              text: t(`classificationSettings.patterns.errors.${result.error ?? "forbidden"}`),
            },
      );
      if (result.ok) await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  const kindLabel = (k: string) => t(`pieceKinds.${k}` as MessageKey);
  const inForce = loaded.patterns.filter((p) => p.inForce);
  return (
    <section className="flex flex-col gap-4 rounded-md border p-4" aria-labelledby="patterns-title">
      <h2 id="patterns-title" className="text-lg font-semibold">
        {t("classificationSettings.patterns.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("classificationSettings.patterns.intro")}</p>
      <div className="flex flex-col gap-1">
        <Label htmlFor="pattern-operator">
          {t("classificationSettings.patterns.operatorName")}
        </Label>
        <Input
          id="pattern-operator"
          value={operator}
          maxLength={200}
          onChange={(e) => setOperator(e.target.value)}
          className="max-w-sm"
        />
      </div>
      {outcome && (
        <Alert variant={outcome.ok ? "default" : "destructive"} role="status">
          <AlertDescription>{outcome.text}</AlertDescription>
        </Alert>
      )}
      <h3 className="font-medium">{t("classificationSettings.patterns.proposedTitle")}</h3>
      {loaded.proposals.length === 0 ? (
        <p className="text-sm">{t("classificationSettings.patterns.noneProposed")}</p>
      ) : (
        <ul
          className="flex flex-col gap-3"
          aria-label={t("classificationSettings.patterns.proposedTitle")}
        >
          {loaded.proposals.map((p) => {
            const key = `${p.position}/${p.token}/${p.kind}`;
            const kind = kinds[key] ?? (p.kind as PatternKind);
            const body = { position: p.position, token: p.token, kind, operatorName: operator };
            return (
              <li key={key} className="flex flex-col gap-2 border-t pt-3 text-sm">
                <p>
                  {t("classificationSettings.patterns.proposal", {
                    token: p.token,
                    position: p.position + 1,
                    kind: kindLabel(p.kind),
                    corrections: p.corrections,
                    agreeing: p.agreeing,
                    disagreeing: p.disagreeing,
                  })}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor={`kind-${key}`}>{t("classificationSettings.patterns.kind")}</Label>
                  <select
                    id={`kind-${key}`}
                    className="h-9 rounded-md border bg-background px-2"
                    value={kind}
                    onChange={(e) => setKinds({ ...kinds, [key]: e.target.value as PatternKind })}
                  >
                    {PATTERN_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {kindLabel(k)}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    disabled={pending || !hydrated}
                    onClick={() => run(() => validate({ data: body }))}
                  >
                    {t("classificationSettings.patterns.validate")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending || !hydrated}
                    onClick={() =>
                      run(() => refuse({ data: { ...body, kind: p.kind as PatternKind } }))
                    }
                  >
                    {t("classificationSettings.patterns.refuse")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <h3 className="font-medium">{t("classificationSettings.patterns.inForceTitle")}</h3>
      {inForce.length === 0 ? (
        <p className="text-sm">{t("classificationSettings.patterns.noneInForce")}</p>
      ) : (
        <ul
          className="flex flex-col gap-2"
          aria-label={t("classificationSettings.patterns.inForceTitle")}
        >
          {inForce.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 border-t pt-2 text-sm">
              <span>
                {t("classificationSettings.patterns.inForce", {
                  token: p.token,
                  position: p.position + 1,
                  kind: kindLabel(p.kind),
                  name: p.operatorName,
                  date: date.format(new Date(p.createdAt)),
                })}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={pending || !hydrated}
                onClick={() =>
                  run(() => withdraw({ data: { patternId: p.id, operatorName: operator } }))
                }
              >
                {t("classificationSettings.patterns.withdraw")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
