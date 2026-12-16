// R91: the equipment priced in the quotes of the tender file. Per quote: what a person recorded
// of it (reference, date, validity), the lines of the equipment list it prices, and R22's
// comparison with the validated requirements, in R22's own wording of rows. A person links and
// records; the model, behind the deployment's setting, only reads the quote without its amounts;
// the server compares. No amount is kept or shown.
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, modelName, useDateFormat, useT } from "@/i18n";
import { AMOUNT_MASK } from "@/lib/tender/amounts";
import type {
  ComparisonError,
  QuoteError,
  TenderQuote,
  TenderQuotesView,
} from "@/lib/tender/quotes.server";
import {
  recordPricedReferenceFn,
  recordQuoteDetailFn,
  runQuoteComparisonFn,
  setQuoteLineFn,
} from "@/lib/tender/tender";
import { QUOTE_VALIDITY_WINDOW_DAYS } from "@/lib/tender/validity";
import { selectClass } from "@/lib/utils";

const refusal = (error: QuoteError | ComparisonError): MessageKey =>
  `tender.quotes.errors.${error}`;

/** What the quote says of itself: recorded by a person, the form filled by the rules' reading. */
function Detail({ quote, canWrite }: { quote: TenderQuote; canWrite: boolean }) {
  const t = useT();
  const id = useId();
  const date = useDateFormat({ dateStyle: "short", timeStyle: "short" });
  const record = useServerFn(recordQuoteDetailFn);
  const action = useAction<QuoteError>(refusal);
  const proposed = quote.proposal;
  const anyProposal = Boolean(
    proposed.supplierReference || proposed.quotedOn || proposed.validUntil,
  );
  // The latest record when there is one, else what the rules read: a proposal until recorded.
  const [reference, setReference] = useState(
    quote.detail ? (quote.detail.supplierReference ?? "") : (proposed.supplierReference ?? ""),
  );
  const [quotedOn, setQuotedOn] = useState(
    quote.detail ? (quote.detail.quotedOn ?? "") : (proposed.quotedOn ?? ""),
  );
  const [validUntil, setValidUntil] = useState(
    quote.detail ? (quote.detail.validUntil ?? "") : (proposed.validUntil ?? ""),
  );
  return (
    <section className="flex flex-col gap-2" aria-label={t("tender.quotes.detail.title")}>
      <h3 className="font-medium">{t("tender.quotes.detail.title")}</h3>
      {quote.detail ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 text-sm" data-testid="tender-quote-detail">
          <dt className="text-muted-foreground">{t("tender.quotes.detail.supplierReference")}</dt>
          <dd>{quote.detail.supplierReference ?? "—"}</dd>
          <dt className="text-muted-foreground">{t("tender.quotes.detail.quotedOn")}</dt>
          <dd className="tabular-nums">{quote.detail.quotedOn ?? "—"}</dd>
          <dt className="text-muted-foreground">{t("tender.quotes.detail.validUntil")}</dt>
          <dd className="tabular-nums">{quote.detail.validUntil ?? "—"}</dd>
          <dt className="sr-only">{t("tender.quotes.detail.record")}</dt>
          <dd className="col-span-2 text-xs text-muted-foreground">
            {t("tender.quotes.detail.recorded", {
              name: quote.detail.by ?? "—",
              date: date.format(new Date(quote.detail.at)),
            })}
          </dd>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="tender-quote-detail-none">
          {t("tender.quotes.detail.none")}
        </p>
      )}
      {canWrite && (
        <form
          className="flex flex-col gap-2 text-sm"
          data-testid="tender-quote-detail-form"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(() =>
              record({
                data: {
                  pieceId: quote.id,
                  supplierReference: reference,
                  quotedOn: quotedOn || null,
                  validUntil: validUntil || null,
                },
              }),
            );
          }}
        >
          {!quote.detail && (
            <p className="text-muted-foreground" data-testid="tender-quote-proposal">
              {anyProposal
                ? t("tender.quotes.detail.proposal")
                : t("tender.quotes.detail.proposalNone")}
            </p>
          )}
          {action.errorAlert}
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-reference`}>
                {t("tender.quotes.detail.supplierReference")}
              </Label>
              <Input
                id={`${id}-reference`}
                value={reference}
                maxLength={100}
                onChange={(event) => setReference(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-quoted`}>{t("tender.quotes.detail.quotedOn")}</Label>
              <Input
                id={`${id}-quoted`}
                type="date"
                value={quotedOn}
                onChange={(event) => setQuotedOn(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-valid`}>{t("tender.quotes.detail.validUntil")}</Label>
              <Input
                id={`${id}-valid`}
                type="date"
                value={validUntil}
                onChange={(event) => setValidUntil(event.target.value)}
              />
            </div>
            <Button type="submit" variant="outline" disabled={action.busy}>
              {t("tender.quotes.detail.record")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("tender.quotes.detail.deadline", { days: QUOTE_VALIDITY_WINDOW_DAYS })}
          </p>
        </form>
      )}
    </section>
  );
}

/** The reference of the model priced for one line, and what the datasheet submitted says of it. */
function Line({
  quote,
  line,
  canWrite,
}: {
  quote: TenderQuote;
  line: TenderQuote["lines"][number];
  canWrite: boolean;
}) {
  const t = useT();
  const id = useId();
  const setLine = useServerFn(setQuoteLineFn);
  const recordReference = useServerFn(recordPricedReferenceFn);
  const action = useAction<QuoteError>(refusal);
  const [reference, setReference] = useState(line.pricedReference ?? "");
  return (
    <li className="flex flex-col gap-1 px-3 py-2" data-testid="tender-quote-line">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium">{line.tag}</span>
        <Badge variant="outline">{line.workPackageCode}</Badge>
        <span className="text-muted-foreground">{line.designation}</span>
        {canWrite && (
          <Button
            type="button"
            variant="link"
            className="h-auto p-0"
            disabled={action.busy}
            onClick={() =>
              void action.run(() =>
                setLine({
                  data: { pieceId: quote.id, equipmentId: line.equipmentId, linked: false },
                }),
              )
            }
          >
            {t("tender.quotes.lines.unlink")}
          </Button>
        )}
      </div>
      {action.errorAlert}
      {canWrite ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(() =>
              recordReference({ data: { equipmentId: line.equipmentId, reference } }),
            );
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-reference`}>{t("tender.quotes.lines.pricedReference")}</Label>
            <Input
              id={`${id}-reference`}
              value={reference}
              maxLength={100}
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
          <Button type="submit" variant="outline" disabled={action.busy}>
            {t("tender.quotes.lines.recordReference")}
          </Button>
        </form>
      ) : (
        line.pricedReference && (
          <p>
            {t("tender.quotes.lines.pricedReference")}: {line.pricedReference}
          </p>
        )
      )}
      {line.referenceState && (
        <p
          className="text-muted-foreground"
          data-testid="tender-quote-reference-state"
          data-state={line.referenceState}
        >
          {t(`tender.quotes.lines.referenceStates.${line.referenceState}`)}
        </p>
      )}
    </li>
  );
}

/** The lines a quote prices: linked by a person, proposed by the rules from the tags it names. */
function Lines({
  quote,
  equipment,
  canWrite,
}: {
  quote: TenderQuote;
  equipment: TenderQuotesView["equipment"];
  canWrite: boolean;
}) {
  const t = useT();
  const id = useId();
  const setLine = useServerFn(setQuoteLineFn);
  const action = useAction<QuoteError>(refusal);
  const [chosen, setChosen] = useState("");
  const link = (equipmentId: string) =>
    void action.run(() => setLine({ data: { pieceId: quote.id, equipmentId, linked: true } }));
  const linked = new Set(quote.lines.map((l) => l.equipmentId));
  const others = equipment.filter((e) => !linked.has(e.id));
  return (
    <section className="flex flex-col gap-2 text-sm" aria-label={t("tender.quotes.lines.title")}>
      <h3 className="text-base font-medium">{t("tender.quotes.lines.title")}</h3>
      {quote.lines.length === 0 ? (
        <p className="text-muted-foreground" data-testid="tender-quote-lines-none">
          {t("tender.quotes.lines.none")}
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-md border">
          {quote.lines.map((line) => (
            <Line
              // A reference recorded since resets the field to what was recorded.
              key={`${line.equipmentId}-${line.pricedReference ?? ""}`}
              quote={quote}
              line={line}
              canWrite={canWrite}
            />
          ))}
        </ul>
      )}
      {action.errorAlert}
      {canWrite && quote.proposedLines.length > 0 && (
        <div className="flex flex-col gap-1" data-testid="tender-quote-proposed-lines">
          <p className="text-muted-foreground">{t("tender.quotes.lines.proposed")}</p>
          <ul className="flex flex-col gap-1">
            {quote.proposedLines.map((line) => (
              <li key={line.equipmentId} className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-medium">{line.tag}</span>
                <Badge variant="outline">{line.workPackageCode}</Badge>
                <span className="text-muted-foreground">{line.designation}</span>
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0"
                  disabled={action.busy}
                  onClick={() => link(line.equipmentId)}
                >
                  {t("tender.quotes.lines.link")}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {canWrite &&
        (equipment.length === 0 ? (
          <p className="text-muted-foreground">{t("tender.quotes.lines.noEquipment")}</p>
        ) : (
          others.length > 0 && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (chosen) link(chosen);
                setChosen("");
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-line`}>{t("tender.quotes.lines.choose")}</Label>
                <select
                  id={`${id}-line`}
                  className={selectClass}
                  value={chosen}
                  onChange={(event) => setChosen(event.target.value)}
                >
                  <option value="" />
                  {others.map((e) => (
                    <option key={e.id} value={e.id}>
                      {`${e.tag} · ${e.workPackageCode} · ${e.designation}`}
                    </option>
                  ))}
                </select>
              </div>
              <Button type="submit" variant="outline" disabled={action.busy || chosen === ""}>
                {t("tender.quotes.lines.add")}
              </Button>
            </form>
          )
        ))}
    </section>
  );
}

type Row = NonNullable<TenderQuote["comparison"]>["rows"][number];

/** One row, in the wording of a datasheet's rows; the quote's passage with its amounts masked. */
function ComparisonRow({ row }: { row: Row }) {
  const t = useT();
  return (
    <li
      className="flex flex-col gap-1 px-3 py-2"
      data-testid="tender-quote-row"
      data-kind={row.kind}
      data-flag={row.flag ?? ""}
    >
      {row.flag && (
        <p>
          <Badge variant={row.flag === "gap" ? "destructive" : "outline"}>
            {t(`datasheets.flags.${row.flag}`)}
          </Badge>
        </p>
      )}
      {row.passage !== null && (
        <p>
          <span className="text-muted-foreground">
            {t("tender.quotes.comparison.characteristic")}
            {row.page !== null && ` (${t("tender.items.source.page", { page: row.page })})`}:{" "}
          </span>
          <q data-testid="tender-quote-passage">{row.passage}</q>
          {row.value !== null && (
            <span className="text-muted-foreground">
              {" "}
              · {t("datasheets.value")}: {row.value} {row.unit}
            </span>
          )}
        </p>
      )}
      {row.requirementPassage !== null && (
        <p>
          <span className="text-muted-foreground">{t("datasheets.requirement")}: </span>
          <q>{row.requirementPassage}</q>
        </p>
      )}
      <FeedbackButton kind="tender_quote_row" subjectId={row.id} />
    </li>
  );
}

/** R22's comparison on a linked quote, behind the deployment's setting. */
function Comparison({
  quote,
  canWrite,
  modelOn,
}: {
  quote: TenderQuote;
  canWrite: boolean;
  modelOn: boolean;
}) {
  const t = useT();
  const date = useDateFormat({ dateStyle: "short", timeStyle: "short" });
  const run = useServerFn(runQuoteComparisonFn);
  const action = useAction<ComparisonError>(refusal);
  const comparison = quote.comparison;
  const lists = [
    ["pair", "datasheets.pairs"],
    ["no_characteristic", "datasheets.noCharacteristic"],
    ["no_requirement", "datasheets.noRequirement"],
  ] as const;
  return (
    <section
      className="flex flex-col gap-2 text-sm"
      aria-label={t("tender.quotes.comparison.title")}
    >
      <h3 className="text-base font-medium">{t("tender.quotes.comparison.title")}</h3>
      {quote.fireSafety && (
        <p data-testid="tender-quote-fire-safety">{t("tender.quotes.comparison.fireSafety")}</p>
      )}
      {!modelOn && (
        <p className="text-muted-foreground" data-testid="tender-quote-setting-off">
          {t("tender.quotes.comparison.settingOff")}
        </p>
      )}
      {action.errorAlert}
      {canWrite && modelOn && quote.lines.length > 0 && (
        <p>
          <Button
            type="button"
            variant="outline"
            disabled={action.busy}
            data-testid="tender-quote-run"
            onClick={() => void action.run(() => run({ data: { pieceId: quote.id } }))}
          >
            {action.pending
              ? t("tender.quotes.comparison.running")
              : comparison
                ? t("tender.quotes.comparison.rerun")
                : t("tender.quotes.comparison.run")}
          </Button>
        </p>
      )}
      {!comparison ? (
        <p className="text-muted-foreground" data-testid="tender-quote-not-compared">
          {t("tender.quotes.comparison.notCompared")}
        </p>
      ) : (
        <div className="flex flex-col gap-2" data-testid="tender-quote-comparison">
          {comparison.indicative && (
            <p className="font-medium" data-testid="tender-quote-indicative">
              {t("validation.featureIndicative")}
            </p>
          )}
          <p className="text-muted-foreground">
            {t("tender.quotes.comparison.meta", {
              date: date.format(new Date(comparison.at)),
              model: modelName(t, comparison.model),
              requirements: comparison.requirementCount,
              removed: comparison.removed,
            })}
          </p>
          {comparison.stale && (
            <p data-testid="tender-quote-stale">{t("tender.quotes.comparison.stale")}</p>
          )}
          {comparison.notShown > 0 && (
            <p data-testid="tender-quote-not-shown">
              {t.plural("tender.quotes.comparison.notShown", comparison.notShown)}
            </p>
          )}
          {comparison.outcome === "nothing_found" && comparison.notShown === 0 && (
            <p data-testid="tender-quote-nothing">{t("tender.quotes.comparison.nothingFound")}</p>
          )}
          {lists.map(([kind, title]) => {
            const rows = comparison.rows.filter((r) => r.kind === kind);
            return (
              rows.length > 0 && (
                <div key={kind} className="flex flex-col gap-1">
                  <h4 className="font-medium">
                    {t(title)} <span className="text-muted-foreground">{rows.length}</span>
                  </h4>
                  <ul className="flex flex-col divide-y rounded-md border">
                    {rows.map((row) => (
                      <ComparisonRow key={row.id} row={row} />
                    ))}
                  </ul>
                </div>
              )
            );
          })}
          <p className="text-muted-foreground">{t("tender.quotes.comparison.findings")}</p>
        </div>
      )}
    </section>
  );
}

export function TenderQuotes({ projectId, view }: { projectId: string; view: TenderQuotesView }) {
  const t = useT();
  return (
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("tender.quotes.title")}
        </h1>
        <p className="font-medium">{t("tender.handover.export.internal")}</p>
        <p className="text-sm text-muted-foreground">{t("tender.quotes.intro")}</p>
        <p className="text-sm text-muted-foreground">
          {t("tender.quotes.amounts", { mask: AMOUNT_MASK })}
        </p>
        <p className="flex flex-wrap gap-4 text-sm">
          <Link
            to="/projects/$projectId/tender"
            params={{ projectId }}
            className="text-link hover:underline"
          >
            {t("tender.quotes.back")}
          </Link>
          <Link
            to="/projects/$projectId/tender-register"
            params={{ projectId }}
            search={{ pass: "priced_equipment" }}
            className="text-link hover:underline"
          >
            {t("tender.quotes.register")}
          </Link>
        </p>
      </div>
      {view.quotes.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="tender-quotes-empty">
          {t("tender.quotes.empty")}
        </p>
      ) : (
        view.quotes.map((quote) => (
          <article
            key={quote.id}
            id={`item-${quote.id}`}
            className="flex flex-col gap-4 rounded-xl border p-4"
            data-testid="tender-quote"
          >
            <h2 className="text-lg font-semibold">
              {t("tender.quotes.quote", { name: quote.fileName })}{" "}
              <Badge variant="outline">{t(`tender.kinds.${quote.kind}` as MessageKey)}</Badge>
            </h2>
            <Detail
              // What was recorded since resets the form to it.
              key={quote.detail?.at ?? "none"}
              quote={quote}
              canWrite={view.canWrite}
            />
            <Lines quote={quote} equipment={view.equipment} canWrite={view.canWrite} />
            <Comparison quote={quote} canWrite={view.canWrite} modelOn={view.modelOn} />
          </article>
        ))
      )}
    </section>
  );
}
