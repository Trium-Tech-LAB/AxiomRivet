// R143: the automatic analyses of a design office's deposit. The office reads every finding on
// its own index, labelled as an automatic analysis, not validated; we read the same runs, with
// "Run again" on one that failed or waited, and send feedback on a possible gap.
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import { shownComputed } from "@/lib/baseline-review/computed";
import type { Difference, OfficeAnalysis, TableGap } from "@/lib/office/analyses";
import { type getArrivalAnalyses, requestArrivalAnalysisFn } from "@/lib/office/analyses-ours";

/** The office's view: every analysis of its latest analysed index, as soon as computed. */
export function OfficeAnalyses({ analyses }: { analyses: OfficeAnalysis[] }) {
  const t = useT();
  const latest = [...analyses].sort((a, b) => b.at.localeCompare(a.at))[0];
  if (!latest) return null;
  const shown = analyses.filter((a) => a.index === latest.index);
  return (
    <div className="flex flex-col gap-2 rounded-lg border px-4 py-3" data-testid="office-analyses">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">
          {t("office.analyses.title", { index: latest.index })}
        </h3>
        <Badge variant="outline">{t("office.reading.label")}</Badge>
      </div>
      <ul className="flex flex-col gap-3">
        {shown.map((a) => (
          <li key={a.id} data-testid="office-analysis" data-kind={a.kind} data-state={a.state}>
            <AnalysisBody analysis={a} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function AnalysisBody({ analysis: a }: { analysis: OfficeAnalysis }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="font-medium">{t(`office.analyses.kinds.${a.kind}` as MessageKey)}</p>
      <p className="text-muted-foreground">
        {t(`office.analyses.states.${a.state}` as MessageKey)}
      </p>
      {a.state === "done" && a.kind === "tags" && a.occurrences !== null && (
        <p>{t.plural("office.analyses.tags", a.occurrences)}</p>
      )}
      {/* Only when a possible gap was found: a count of none would read as a result that finds
          none, which a rule nobody validated never states (fire safety first). */}
      {a.state === "done" && a.kind === "note_tables" && a.gaps.length > 0 && (
        <p data-testid="office-analysis-checks">
          {t("office.analyses.checks", { checks: a.checks ?? 0, gaps: a.gaps.length })}
        </p>
      )}
      {a.state === "done" && a.notRun > 0 && (
        <p data-testid="office-analysis-not-run">{t.plural("office.analyses.notRun", a.notRun)}</p>
      )}
      {a.gaps.length > 0 && (
        <ul className="flex flex-col gap-2" data-testid="office-gaps">
          {a.gaps.map((g, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: findings are listed in their order.
            <li key={i}>
              <GapText gap={g} />
            </li>
          ))}
        </ul>
      )}
      {a.items.length > 0 && (
        <>
          <p>{t.plural("office.analyses.items", a.items.length)}</p>
          <ul className="list-disc pl-5" data-testid="office-items">
            {a.items.map((item, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: proposals are listed in their order.
              <li key={i}>
                {t("office.analyses.item", {
                  quantity: item.quantity,
                  value: item.value,
                  unit: item.unit ?? "",
                })}
              </li>
            ))}
          </ul>
        </>
      )}
      {a.kind === "datasheet_comparison" && a.state === "done" && (
        <Differences differences={a.differences} />
      )}
    </div>
  );
}

export function GapText({ gap }: { gap: TableGap }) {
  const t = useT();
  const d = gap.detail;
  return (
    <div className="flex flex-col gap-0.5" data-testid="office-gap">
      <p>
        {t("office.analyses.gap", {
          check: t(`office.analyses.checkKinds.${d.check}` as MessageKey),
          computed: shownComputed(d.computed, d.computedUnit, d.threshold.unit, d.computedExact),
          comparator: t(`office.analyses.comparators.${d.threshold.comparator}` as MessageKey),
          threshold: d.threshold.threshold,
          unit: d.threshold.unit,
        })}{" "}
        {t(`office.analyses.gapAssurance.${d.assurance}` as MessageKey)}
      </p>
      <p className="text-muted-foreground">
        {t("office.analyses.values", {
          values: d.inputs.map((i) => `${i.value} ${i.unit}`.trim()).join(", "),
        })}
      </p>
      {gap.sources.map((s) => (
        <blockquote key={s.fragment_id + s.passage} className="border-l-2 pl-2 text-xs">
          {t("office.analyses.quote", { passage: s.passage })}
        </blockquote>
      ))}
    </div>
  );
}

function Differences({ differences }: { differences: Difference[] }) {
  const t = useT();
  if (differences.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2" data-testid="office-differences">
      {differences.map((d, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows are listed in their order.
        <li key={i} className="flex flex-col gap-0.5" data-flag={d.flag}>
          <p>
            {t("office.analyses.difference", {
              flag: t(`office.analyses.flags.${d.flag}` as MessageKey),
              value: d.value ?? "",
              unit: d.unit ?? "",
              comparator: d.comparator
                ? t(`office.analyses.comparators.${d.comparator}` as MessageKey)
                : "",
              threshold: d.threshold ?? "",
              thresholdUnit: d.threshold_unit ?? "",
            })}{" "}
            {d.tolerance && t("office.analyses.tolerance", { tolerance: d.tolerance })}
          </p>
          {d.passage && (
            <blockquote className="border-l-2 pl-2 text-xs">
              {t("office.analyses.quote", { passage: d.passage })}
            </blockquote>
          )}
          {d.requirement_passage && (
            <blockquote className="border-l-2 pl-2 text-xs">
              {t("office.analyses.contract", { passage: d.requirement_passage })}
            </blockquote>
          )}
        </li>
      ))}
    </ul>
  );
}

type Ours = Awaited<ReturnType<typeof getArrivalAnalyses>>;

/** Ours: the runs on the design office's deposits, with "Run again" and feedback on a gap. */
export function ArrivalAnalysesPanel({ analyses }: { analyses: Ours }) {
  const t = useT();
  const router = useRouter();
  const request = useServerFn(requestArrivalAnalysisFn);
  const action = useAction<"forbidden" | "notRunnable">(
    (error) => `office.analyses.errors.${error}`,
  );
  if (analyses.length === 0) return null;
  return (
    <section
      aria-labelledby="arrival-analyses-title"
      className="flex flex-col gap-3"
      data-testid="arrival-analyses"
    >
      <h2 id="arrival-analyses-title" className="text-lg font-semibold">
        {t("office.analyses.ours")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("office.analyses.oursIntro")}</p>
      {action.errorAlert}
      <ul className="flex flex-col gap-3">
        {analyses.map((a) => (
          <li
            key={a.id}
            className="flex flex-col gap-1 rounded-lg border px-4 py-3 text-sm"
            data-testid="arrival-analysis"
            data-kind={a.kind}
            data-state={a.state}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {a.code} · {a.index}
              </span>
              <span>{t(`office.analyses.kinds.${a.kind}` as MessageKey)}</span>
              <Badge variant="outline">{t("office.analyses.auto")}</Badge>
              <Badge variant="outline">{t("office.reading.label")}</Badge>
            </div>
            <p className="text-muted-foreground">
              {t(`office.analyses.states.${a.state}` as MessageKey)}
            </p>
            {a.kind === "note_tables" && a.state === "done" && a.gaps.length > 0 && (
              <p>{t("office.analyses.checks", { checks: a.checks, gaps: a.gaps.length })}</p>
            )}
            {a.state === "done" && a.notRun > 0 && (
              <p>{t.plural("office.analyses.notRun", a.notRun)}</p>
            )}
            {a.gaps.map((g) => (
              <div key={g.id} className="flex flex-col gap-1">
                <GapText gap={g} />
                <FeedbackButton kind="arrival_finding" subjectId={g.id} />
              </div>
            ))}
            {(a.state === "failed" || a.state === "waiting") && (
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={action.busy}
                  data-testid="arrival-run-again"
                  onClick={async () => {
                    if (await action.run(() => request({ data: { analysisId: a.id } })))
                      await router.invalidate();
                  }}
                >
                  {t("office.analyses.runAgain")}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
