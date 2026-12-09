// R87: the tender documents as priced, set against the signed baseline. A person decides each
// pair; the comparison is run by the server and its findings are listed with both sides. No
// score, no colour on a piece: counts, and the findings themselves.
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { useDateFormat, useT } from "@/i18n";
import type { getTenderComparison } from "@/lib/tender/tender";
import { recordTenderPairFn, runTenderComparisonFn } from "@/lib/tender/tender";

type Comparison = NonNullable<Awaited<ReturnType<typeof getTenderComparison>>>;
type Pair = Comparison["pairs"][number];
type Finding = NonNullable<Comparison["reading"]>["findings"][number];
type ComparisonError = "forbidden" | "notInBaseline" | "pairsChanged" | "tooManyFindings";

const COUNTS = [
  "identical",
  "different",
  "only_in_tender",
  "only_in_baseline",
  "undecided",
  "articles_compared",
  "articles_identical",
  "unnumbered_unmatched_tender",
  "unnumbered_unmatched_baseline",
  "rows_compared",
  "rows_identical",
  "quantities_not_compared",
  "rows_designation_differs",
  "rows_unmatched_tender",
  "rows_unmatched_baseline",
  "pairs_not_compared",
] as const;

function PairRow({
  pair,
  candidates,
  canWrite,
  busy,
  decide,
}: {
  pair: Pair;
  candidates: Comparison["candidates"];
  canWrite: boolean;
  busy: boolean;
  decide: (
    pieceId: string,
    decision: "paired" | "no_counterpart" | "undecided",
    documentId?: string,
  ) => void;
}) {
  const t = useT();
  const [chosen, setChosen] = useState(pair.proposedDocumentId ?? "");
  const named = (piece: Pair["piece"]) =>
    piece && (
      <span className="wrap-anywhere">
        {piece.fileName}
        {piece.index && (
          <span className="text-muted-foreground">
            {" "}
            ({t("tender.comparison.pairs.index", { index: piece.index })})
          </span>
        )}
      </span>
    );
  const piece = pair.piece;
  // The pieces of the same kind first: the likeliest counterparts.
  const listed = [...candidates].sort(
    (a, b) =>
      Number(b.pieceKind === piece?.pieceKind) - Number(a.pieceKind === piece?.pieceKind) ||
      a.fileName.localeCompare(b.fileName),
  );
  return (
    <tr className="border-t align-top" data-testid="tender-pair">
      <td className="px-3 py-2">{named(piece)}</td>
      <td className="px-3 py-2">
        {pair.document
          ? named(pair.document)
          : piece &&
            pair.state === "undecided" &&
            canWrite && (
              <select
                className="h-8 max-w-xs rounded-md border bg-background px-2 text-sm"
                aria-label={t("tender.comparison.pairs.choose", { file: piece.fileName })}
                value={chosen}
                onChange={(event) => setChosen(event.target.value)}
              >
                <option value="">{t("tender.comparison.pairs.none")}</option>
                {listed.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.fileName}
                    {candidate.id === pair.proposedDocumentId
                      ? ` (${t("tender.comparison.pairs.proposed")})`
                      : ""}
                  </option>
                ))}
              </select>
            )}
      </td>
      <td className="px-3 py-2">
        <Badge variant="outline">{t(`tender.comparison.pairs.states.${pair.state}`)}</Badge>
      </td>
      <td className="px-3 py-2 text-right whitespace-nowrap">
        {piece && canWrite && pair.state === "undecided" && (
          <span className="inline-flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || chosen === ""}
              aria-label={t("tender.comparison.pairs.pairOf", { file: piece.fileName })}
              onClick={() => decide(piece.id, "paired", chosen)}
            >
              {t("tender.comparison.pairs.pair")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              aria-label={t("tender.comparison.pairs.noCounterpartOf", { file: piece.fileName })}
              onClick={() => decide(piece.id, "no_counterpart")}
            >
              {t("tender.comparison.pairs.noCounterpart")}
            </Button>
          </span>
        )}
        {piece && canWrite && (pair.state === "different" || pair.state === "only_in_tender") && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            aria-label={t("tender.comparison.pairs.undoOf", { file: piece.fileName })}
            onClick={() => decide(piece.id, "undecided")}
          >
            {t("tender.comparison.pairs.undo")}
          </Button>
        )}
      </td>
    </tr>
  );
}

/** The passages one side of a finding cites, each under the name of its piece. */
export function Side({
  finding,
  side,
  absent,
}: {
  finding: Pick<Finding, "sources" | "detail">;
  side: "tender" | "baseline";
  /** What to say when the finding cites nothing on this side. */
  absent?: string;
}) {
  const t = useT();
  const sources = finding.sources.filter((s) => s.side === side);
  if (sources.length === 0)
    return (
      <span className="text-muted-foreground">
        {absent ?? t("tender.comparison.findings.absent")}
      </span>
    );
  const unmatched = finding.detail[`${side}_fragments`];
  const more = typeof unmatched === "number" ? unmatched - sources.length : 0;
  return (
    <div className="flex flex-col gap-2">
      {sources.map((source) =>
        source.passage === null ? (
          <span key={`${source.name}-piece`} className="text-muted-foreground wrap-anywhere">
            {t("tender.comparison.findings.wholePiece", { file: source.name })}
          </span>
        ) : (
          <figure key={`${source.name}-${source.passage}`} className="flex flex-col gap-1">
            <blockquote className="border-l-2 pl-2 whitespace-pre-wrap wrap-anywhere">
              {source.passage}
            </blockquote>
            <figcaption className="text-xs text-muted-foreground wrap-anywhere">
              {source.name}
            </figcaption>
          </figure>
        ),
      )}
      {more > 0 && (
        <span className="text-xs text-muted-foreground">
          {t.plural("tender.comparison.findings.more", more)}
        </span>
      )}
    </div>
  );
}

function FindingRow({ finding }: { finding: Finding }) {
  const t = useT();
  const text = (value: unknown) =>
    typeof value === "string" && value !== "" ? value : t("tender.comparison.findings.noValue");
  const detail = finding.detail;
  const written = (side: "tender" | "baseline") =>
    [detail[`${side}_quantity`], detail[`${side}_unit`]]
      .filter((v) => typeof v === "string" && v !== "")
      .join(" ");
  return (
    <tr className="border-t align-top" data-testid="tender-finding" data-kind={finding.kind}>
      <td className="px-3 py-2">
        <div className="flex flex-col gap-1">
          <span className="font-medium">{t(`tender.findingKinds.${finding.kind}`)}</span>
          {typeof detail.article === "string" && (
            <span className="text-xs text-muted-foreground">
              {t("tender.comparison.findings.article", { article: detail.article })}
            </span>
          )}
          {finding.kind === "piece_differs" && (
            <span className="text-xs text-muted-foreground">
              {t("tender.comparison.findings.indices", {
                tender: text(detail.tender_index),
                baseline: text(detail.baseline_index),
              })}
            </span>
          )}
          {(finding.kind === "row_quantity_changed" ||
            finding.kind === "quantity_not_compared") && (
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
        <Side finding={finding} side="tender" />
      </td>
      <td className="px-3 py-2">
        <Side finding={finding} side="baseline" />
      </td>
    </tr>
  );
}

export function TenderComparison({
  projectId,
  comparison,
  canWrite,
  showDay,
}: {
  projectId: string;
  comparison: Comparison;
  canWrite: boolean;
  /** Reads the pairs and the last comparison at another day (the page's address carries it). */
  showDay: (day: string) => void;
}) {
  const t = useT();
  const date = useDateFormat();
  const pair = useServerFn(recordTenderPairFn);
  const compare = useServerFn(runTenderComparisonFn);
  const action = useAction<ComparisonError>((error) => `tender.comparison.errors.${error}`);
  // The day typed, shown only once asked: what is on screen is always `comparison.effectiveOn`.
  const [day, setDay] = useState(comparison.effectiveOn);
  const shown = comparison.effectiveOn;
  const reading = comparison.reading;
  const tenderPairs = comparison.pairs.filter((p) => p.piece);
  const count = (name: (typeof COUNTS)[number]) => reading?.counts[name] ?? 0;

  return (
    <section className="flex flex-col gap-4" aria-labelledby="tender-comparison">
      <h2 id="tender-comparison" className="text-lg font-semibold">
        {t("tender.comparison.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("tender.comparison.intro")}</p>
      <Alert>
        <AlertDescription>{t("tender.comparison.notValidated")}</AlertDescription>
      </Alert>
      {action.errorAlert}

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span>{t("tender.comparison.day")}</span>
          <input
            type="date"
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </label>
        <Button
          variant="outline"
          disabled={action.busy || day === "" || day === shown}
          onClick={() => showDay(day)}
        >
          {t("tender.comparison.show")}
        </Button>
        {canWrite ? (
          <Button
            disabled={action.busy || day !== shown || tenderPairs.length === 0}
            onClick={() =>
              void action.run(() => compare({ data: { projectId, effectiveOn: shown } }))
            }
          >
            {t("tender.comparison.run")}
          </Button>
        ) : (
          <span className="text-sm text-muted-foreground">{t("tender.comparison.forbidden")}</span>
        )}
      </div>

      <h3 className="font-medium">{t("tender.comparison.pairs.title")}</h3>
      {tenderPairs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("tender.comparison.pairs.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm" aria-label={t("tender.comparison.pairs.table")}>
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">
                  {t("tender.comparison.pairs.columns.tender")}
                </th>
                <th className="px-3 py-2 font-medium">
                  {t("tender.comparison.pairs.columns.baseline")}
                </th>
                <th className="px-3 py-2 font-medium">
                  {t("tender.comparison.pairs.columns.state")}
                </th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {comparison.pairs.map((row) => (
                <PairRow
                  key={`${row.piece?.id ?? ""}-${row.document?.id ?? ""}-${row.state}-${row.proposedDocumentId ?? ""}`}
                  pair={row}
                  candidates={comparison.candidates}
                  canWrite={canWrite}
                  busy={action.busy}
                  decide={(pieceId, decision, documentId) =>
                    void action.run(() => pair({ data: { pieceId, decision, documentId } }))
                  }
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="font-medium">{t("tender.comparison.reading.title")}</h3>
      {!reading ? (
        <p className="text-sm text-muted-foreground">{t("tender.comparison.reading.none")}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t("tender.comparison.reading.of", {
              date: date.format(new Date(reading.recordedAt)),
              day: date.format(new Date(`${reading.effectiveOn}T12:00:00Z`)),
            })}
          </p>
          {reading.pairsChangedSince && (
            <Alert>
              <AlertDescription>{t("tender.comparison.reading.pairsChanged")}</AlertDescription>
            </Alert>
          )}
          {count("undecided") > 0 && (
            <Alert>
              <AlertDescription>
                {t.plural("tender.comparison.reading.undecided", count("undecided"))}
              </AlertDescription>
            </Alert>
          )}
          <div className="overflow-x-auto rounded-md border">
            <table
              className="w-full text-sm"
              aria-label={t("tender.comparison.reading.countsTable")}
            >
              <tbody>
                {COUNTS.map((name) => (
                  <tr key={name} className="border-t first:border-t-0" data-count={name}>
                    <th scope="row" className="px-3 py-1.5 text-left font-normal">
                      {t(`tender.comparison.reading.counts.${name}`)}
                    </th>
                    <td className="px-3 py-1.5 text-right tabular-nums">{count(name)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("tender.comparison.reading.unmatched")}
          </p>

          <h3 className="font-medium">{t("tender.comparison.findings.title")}</h3>
          {reading.findings.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t(
                count("different") === 0
                  ? "tender.comparison.findings.nothingCompared"
                  : "tender.comparison.findings.empty",
              )}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm" aria-label={t("tender.comparison.findings.table")}>
                <thead className="border-b bg-muted/40 text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">
                      {t("tender.comparison.findings.columns.kind")}
                    </th>
                    <th className="w-2/5 px-3 py-2 font-medium">
                      {t("tender.comparison.findings.columns.tender")}
                    </th>
                    <th className="w-2/5 px-3 py-2 font-medium">
                      {t("tender.comparison.findings.columns.baseline")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {reading.findings.map((finding) => (
                    <FindingRow key={finding.id} finding={finding} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
