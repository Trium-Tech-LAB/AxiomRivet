// R88: the pricing coverage. The rows of the pricing studies and of the take-offs set against
// the baseline in force on a day, by the server. Counts and findings with their sources: no
// score, no price, and what could not be matched is counted, never listed as missing.
import { useServerFn } from "@tanstack/react-start";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Side } from "@/components/tender/TenderComparison";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { useDateFormat, useT } from "@/i18n";
import type { getTenderCoverage } from "@/lib/tender/tender";
import { runTenderCoverageFn } from "@/lib/tender/tender";

type Coverage = NonNullable<Awaited<ReturnType<typeof getTenderCoverage>>>;
type Finding = NonNullable<Coverage["reading"]>["findings"][number];
type CoverageError = "forbidden" | "tooManyFindings";

const COUNTS = [
  "groups",
  "groups_without_pricing",
  "pricing_without_numbers",
  "pieces_without_work_package",
  "pieces_without_baseline",
  "reference_rows",
  "rows_without_number",
  "leaf_articles",
  "general_articles",
  "articles_without_number",
  "articles_other_numbering",
  "pricing_rows",
  "pricing_rows_without_number",
  "pricing_rows_other_numbering",
  "takeoff_rows",
  "prices_unread",
  "quantities_compared",
  "quantities_identical",
  "quantities_one_side",
  "rows_ambiguous",
] as const;

const QUANTITY_KINDS = [
  "quantity_differs",
  "quantity_units_differ",
  "pricing_quantity_not_compared",
];

function FindingRow({ finding, code }: { finding: Finding; code: string | undefined }) {
  const t = useT();
  const detail = finding.detail;
  const text = (value: string) => (value !== "" ? value : t("tender.comparison.findings.noValue"));
  const written = (side: "tender" | "baseline") =>
    [detail[`${side}_quantity`], detail[`${side}_unit`]]
      .filter((v) => typeof v === "string" && v !== "")
      .join(" ");
  return (
    <tr
      className="border-t align-top"
      data-testid="tender-coverage-finding"
      data-kind={finding.kind}
    >
      <td className="px-3 py-2">
        <div className="flex flex-col gap-1">
          <span className="font-medium">{t(`tender.findingKinds.${finding.kind}`)}</span>
          <span className="text-xs text-muted-foreground">
            {finding.workPackageId === null
              ? t("tender.coverage.findings.common")
              : t("tender.coverage.findings.workPackage", { code: code ?? "" })}
          </span>
          {typeof detail.article === "string" && (
            <span className="text-xs text-muted-foreground">
              {t("tender.comparison.findings.article", { article: detail.article })}
            </span>
          )}
          {typeof detail.mention === "string" && (
            <span className="text-xs text-muted-foreground">
              {t("tender.coverage.findings.mention", { mention: detail.mention })}
            </span>
          )}
          {QUANTITY_KINDS.includes(finding.kind) && (
            <span className="text-xs text-muted-foreground">
              {t("tender.comparison.findings.quantities", {
                tender: text(written("tender")),
                baseline: text(written("baseline")),
              })}
            </span>
          )}
          <FeedbackButton kind="tender_finding" subjectId={finding.id} />
        </div>
      </td>
      <td className="px-3 py-2">
        <Side finding={finding} side="tender" absent={t("tender.coverage.findings.absentTender")} />
      </td>
      <td className="px-3 py-2">
        <Side
          finding={finding}
          side="baseline"
          absent={t("tender.coverage.findings.absentBaseline")}
        />
      </td>
    </tr>
  );
}

function FindingsTable({
  label,
  findings,
  codeOf,
}: {
  label: string;
  findings: Finding[];
  codeOf: Map<string, string>;
}) {
  const t = useT();
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm" aria-label={label}>
        <thead className="border-b bg-muted/40 text-left">
          <tr>
            <th className="px-3 py-2 font-medium">{t("tender.coverage.findings.columns.kind")}</th>
            <th className="w-2/5 px-3 py-2 font-medium">
              {t("tender.coverage.findings.columns.tender")}
            </th>
            <th className="w-2/5 px-3 py-2 font-medium">
              {t("tender.coverage.findings.columns.baseline")}
            </th>
          </tr>
        </thead>
        <tbody>
          {findings.map((finding) => (
            <FindingRow
              key={finding.id}
              finding={finding}
              code={codeOf.get(finding.workPackageId ?? "")}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TenderCoverage({
  projectId,
  coverage,
  canWrite,
  effectiveOn,
}: {
  projectId: string;
  coverage: Coverage;
  canWrite: boolean;
  /** The day the page reads the baseline at: a new reading is run against it. */
  effectiveOn: string;
}) {
  const t = useT();
  const date = useDateFormat();
  const read = useServerFn(runTenderCoverageFn);
  const action = useAction<CoverageError>((error) => `tender.coverage.errors.${error}`);
  const reading = coverage.reading;
  const count = (name: (typeof COUNTS)[number]) => reading?.counts[name] ?? 0;
  const codeOf = new Map(coverage.workPackages.map((wp) => [wp.id, wp.code]));
  // What the reading lists as information is shown apart: it is not a gap.
  const gaps = reading?.findings.filter((f) => !f.informative) ?? [];
  const listed = reading?.findings.filter((f) => f.informative) ?? [];

  return (
    <section className="flex flex-col gap-4" aria-labelledby="tender-coverage">
      <h2 id="tender-coverage" className="text-lg font-semibold">
        {t("tender.coverage.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("tender.coverage.intro")}</p>
      <Alert>
        <AlertDescription>{t("tender.coverage.notValidated")}</AlertDescription>
      </Alert>
      {action.errorAlert}
      <div>
        {canWrite ? (
          <Button
            disabled={action.busy}
            onClick={() => void action.run(() => read({ data: { projectId, effectiveOn } }))}
          >
            {t("tender.coverage.run")}
          </Button>
        ) : (
          <span className="text-sm text-muted-foreground">{t("tender.coverage.forbidden")}</span>
        )}
      </div>

      <h3 className="font-medium">{t("tender.coverage.reading.title")}</h3>
      {!reading ? (
        <p className="text-sm text-muted-foreground">{t("tender.coverage.reading.none")}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("tender.coverage.reading.of", {
              date: date.format(new Date(reading.recordedAt)),
              day: date.format(new Date(`${reading.effectiveOn}T12:00:00Z`)),
            })}
          </p>
          {(
            [
              ["groups_without_pricing", "withoutPricing"],
              ["pricing_without_numbers", "withoutNumbers"],
              ["pieces_without_work_package", "piecesLeftOut"],
              ["pieces_without_baseline", "piecesWithoutBaseline"],
              ["articles_other_numbering", "otherNumbering"],
            ] as const
          ).map(
            ([name, notice]) =>
              count(name) > 0 && (
                <Alert key={name} data-notice={name}>
                  <AlertDescription>
                    {t.plural(`tender.coverage.reading.${notice}`, count(name))}
                  </AlertDescription>
                </Alert>
              ),
          )}
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm" aria-label={t("tender.coverage.reading.countsTable")}>
              <tbody>
                {COUNTS.map((name) => (
                  <tr key={name} className="border-t first:border-t-0" data-count={name}>
                    <th scope="row" className="px-3 py-1.5 text-left font-normal">
                      {t(`tender.coverage.reading.counts.${name}`)}
                    </th>
                    <td className="px-3 py-1.5 text-right tabular-nums">{count(name)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{t("tender.coverage.reading.numbers")}</p>

          <h3 className="font-medium">{t("tender.coverage.findings.title")}</h3>
          {gaps.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("tender.coverage.findings.empty")}</p>
          ) : (
            <FindingsTable
              label={t("tender.coverage.findings.table")}
              findings={gaps}
              codeOf={codeOf}
            />
          )}
          {listed.length > 0 && (
            <>
              <h3 className="font-medium">{t("tender.coverage.findings.informativeTitle")}</h3>
              <p className="text-sm text-muted-foreground">
                {t("tender.coverage.findings.informativeIntro")}
              </p>
              <FindingsTable
                label={t("tender.coverage.findings.informativeTable")}
                findings={listed}
                codeOf={codeOf}
              />
            </>
          )}
        </>
      )}
    </section>
  );
}
