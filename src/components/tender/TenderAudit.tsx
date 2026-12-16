// R89b, R90b: the sampled audit of the tender file. A drawn finding is shown as the register
// shows it, with both sides; an item a model proposed, as the model wrote it, with its passage;
// a fragment a model was sent and kept nothing of, as it was sent, amounts masked. Each takes a
// verdict of R5b. Counts per subject and stratum; a rate only once every drawn result of a
// stratum is reviewed.
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ReactNode, useState } from "react";
import { OfferAnswer } from "@/components/tender/OfferAssistant";
import { Side } from "@/components/tender/TenderComparison";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { modelName, useLocale, useT } from "@/i18n";
import type { Counts, Estimate } from "@/lib/sampled-audit/estimate";
import type { TenderPass } from "@/lib/tender/reading.server";
import type { getTenderAudits } from "@/lib/tender/tender";
import {
  createTenderAuditFn,
  recordTenderVerdictFn,
  TENDER_AUDIT_VERDICTS,
} from "@/lib/tender/tender";

type Loaded = Extract<NonNullable<Awaited<ReturnType<typeof getTenderAudits>>>, { allowed: true }>;
type Campaign = NonNullable<Loaded["audit"]>;
type Item = Campaign["items"][number];
/** The strata of a pass: the gaps, and the lines listed for information. */
type Drawn = "finding" | "other";
/** The strata of the offer assumptions: proposed items, fragments with nothing, refused answers. */
type DrawnOffer = Drawn | "no_gap";
type Stratum = DrawnOffer | "all";
type Verdict = (typeof TENDER_AUDIT_VERDICTS)[number];
const OFFER_ITEMS = "tender_offer_items";
/** R92b: the answers of the assistant that used the offer. */
const ASSISTANT = "tender_assistant";

const day = (iso: string) => iso.slice(0, 10);
/** The pass a subject of the validation catalog stands for: `tender_<pass>`. */
const passOf = (subjectKey: string) => subjectKey.replace(/^tender_/, "") as TenderPass;

export function TenderAudit({
  projectId,
  audits,
}: {
  projectId: string;
  audits: NonNullable<Awaited<ReturnType<typeof getTenderAudits>>>;
}) {
  const t = useT();
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
        {t("tender.audit.title")}
      </h1>
      {!audits.allowed ? (
        <p className="text-sm" data-testid="tender-audit-forbidden">
          {t("tender.audit.forbidden")}
        </p>
      ) : (
        <>
          <div className="flex max-w-3xl flex-col gap-2 text-sm text-muted-foreground">
            <p>{t("tender.audit.intro")}</p>
            <p data-testid="tender-audit-no-misses">{t("tender.audit.noMisses")}</p>
            <p data-testid="tender-audit-with-misses">{t("tender.audit.withMisses")}</p>
            <p data-testid="tender-audit-with-answers">{t("tender.audit.withAnswers")}</p>
            <p>{t("tender.audit.apart")}</p>
          </div>
          <DrawForm projectId={projectId} />
          <nav aria-label={t("sampledAudit.campaigns")} className="text-sm">
            <h2 className="mb-2 font-semibold">{t("sampledAudit.campaigns")}</h2>
            {audits.audits.length === 0 && (
              <p className="text-muted-foreground">{t("sampledAudit.none")}</p>
            )}
            <ul className="flex flex-col gap-1">
              {audits.audits.map((a) => (
                <li key={a.id}>
                  <Link
                    to="/projects/$projectId/tender-audit"
                    params={{ projectId }}
                    search={{ audit: a.id }}
                    aria-current={a.id === audits.audit?.id ? "page" : undefined}
                    className="underline-offset-4 hover:underline aria-[current=page]:font-medium"
                  >
                    {t("sampledAudit.campaign", {
                      from: day(a.period_start),
                      to: day(a.period_end),
                      seed: String(a.seed),
                    })}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {audits.audit && <CampaignView campaign={audits.audit} />}
        </>
      )}
    </section>
  );
}

function DrawForm({ projectId }: { projectId: string }) {
  const t = useT();
  const navigate = useNavigate();
  const draw = useServerFn(createTenderAuditFn);
  const [error, setError] = useState<"invalid" | "forbidden" | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <div className="flex flex-col gap-2 rounded-md border p-4 text-sm">
      <div>
        <Button
          type="button"
          disabled={pending}
          onClick={async () => {
            setPending(true);
            setError(null);
            try {
              const result = await draw({ data: { projectId } });
              if (!result.ok) setError(result.error);
              else
                await navigate({
                  to: "/projects/$projectId/tender-audit",
                  params: { projectId },
                  search: { audit: result.id },
                });
            } catch {
              setError("invalid");
            } finally {
              setPending(false);
            }
          }}
        >
          {t("sampledAudit.draw")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t("tender.audit.drawHint")}</p>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(`sampledAudit.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function CampaignView({ campaign }: { campaign: Campaign }) {
  const t = useT();
  const locale = useLocale();
  const count = (verdict: Item["verdict"]) =>
    campaign.items.filter((i) => i.verdict === verdict).length;
  const percent = (x: number) =>
    new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(x);
  const rate = (e: Estimate, offer: boolean) =>
    !e.complete
      ? t("sampledAudit.incomplete", { reviewed: e.reviewed, drawn: e.drawn })
      : e.rate === null
        ? t("sampledAudit.notAvailable")
        : `${
            // On the gaps and the proposed items, false alarms. On the lines a pass lists for
            // information, the share that should have been gaps: not a rate of what a reading
            // missed. On the fragments a model kept nothing of, misses.
            e.measure === "false_alarm"
              ? t("sampledAudit.measures.false_alarm")
              : offer
                ? t("sampledAudit.measures.miss")
                : t("tender.audit.shouldBeGaps")
          } ${percent(e.rate)}`;
  const interval = (e: Estimate) =>
    e.interval
      ? t("sampledAudit.range", { low: percent(e.interval[0]), high: percent(e.interval[1]) })
      : t("sampledAudit.notAvailable");
  return (
    <>
      <section aria-label={t("tender.audit.items")} className="flex flex-col gap-3">
        <h2 className="font-semibold">{t("tender.audit.items")}</h2>
        <p role="status" data-testid="tender-audit-progress" className="text-sm">
          {t("sampledAudit.progress", {
            reviewed: campaign.items.length - count(null),
            drawn: campaign.items.length,
            agreed: count("agreed"),
            wrong: count("wrong"),
            missed: count("missed"),
          })}
        </p>
        {campaign.items.length === 0 && (
          <p className="text-sm text-muted-foreground" data-testid="tender-audit-empty">
            {t("tender.audit.empty")}
          </p>
        )}
        {campaign.items.map((item) =>
          item.type === "finding" ? (
            <FindingCard key={item.id} item={item} />
          ) : item.type === "proposal" ? (
            <ProposalCard key={item.id} item={item} />
          ) : item.type === "exchange" ? (
            <ExchangeCard key={item.id} item={item} />
          ) : (
            <FragmentCard key={item.id} item={item} />
          ),
        )}
      </section>
      <section aria-label={t("sampledAudit.estimate")} className="text-sm">
        <h2 className="mb-2 font-semibold">{t("sampledAudit.estimate")}</h2>
        <table className="w-full border-collapse" data-testid="tender-audit-estimate">
          <thead>
            <tr className="border-b text-left">
              <th className="py-1 pr-3">{t("tender.register.filters.pass")}</th>
              <th className="pr-3">{t("sampledAudit.stratum")}</th>
              <th className="pr-3 text-right">{t("sampledAudit.population")}</th>
              <th className="pr-3 text-right">{t("sampledAudit.drawn")}</th>
              <th className="pr-3 text-right">{t("sampledAudit.reviewed")}</th>
              <th className="pr-3 text-right">{t("sampledAudit.verdicts.agreed")}</th>
              <th className="pr-3 text-right">{t("sampledAudit.verdicts.wrong")}</th>
              <th className="pr-3 text-right">{t("sampledAudit.verdicts.missed")}</th>
              <th className="pr-3 text-right">{t("sampledAudit.rate")}</th>
              <th className="text-right">{t("sampledAudit.interval")}</th>
            </tr>
          </thead>
          <tbody>
            {campaign.subjects.flatMap((s) => {
              // A subject of a model with misses to count: the offer items, the assistant's answers.
              const offer = s.key === OFFER_ITEMS || s.key === ASSISTANT;
              const row = (stratum: Stratum, c: Counts, e: Estimate | null) => (
                <tr
                  key={`${s.key}/${s.version}/${stratum}`}
                  className="border-b"
                  data-subject={s.key}
                  data-stratum={stratum}
                >
                  <td className="py-1 pr-3">
                    {s.key === ASSISTANT
                      ? t("tender.audit.assistant")
                      : offer
                        ? t("tender.audit.offerItems")
                        : t(`tender.register.passes.${passOf(s.key)}`)}
                  </td>
                  <td className="pr-3">
                    {s.key === ASSISTANT
                      ? t(`tender.audit.exchangeStrata.${stratum}`)
                      : offer
                        ? t(`tender.audit.itemStrata.${stratum}`)
                        : t(`tender.audit.strata.${stratum as Drawn | "all"}`)}
                  </td>
                  <td className="pr-3 text-right">{c.population}</td>
                  <td className="pr-3 text-right">{c.drawn}</td>
                  <td className="pr-3 text-right">{c.reviewed}</td>
                  <td className="pr-3 text-right">{c.agreed}</td>
                  <td className="pr-3 text-right">{c.wrong}</td>
                  <td className="pr-3 text-right">{c.missed}</td>
                  <td className="pr-3 text-right" data-testid="tender-audit-rate">
                    {e && rate(e, offer)}
                  </td>
                  <td className="text-right">{e && interval(e)}</td>
                </tr>
              );
              // The "all" line sums counts only: strata are drawn at different rates.
              return [
                ...s.strata.map((e) => row(e.stratum as DrawnOffer, e, e)),
                row("all", s.total, null),
              ];
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}

/** A drawn result: its heading, what it shows, the label of its subject, and its verdicts. */
function Card({
  item,
  label,
  title,
  stratum,
  verdicts,
  hint,
  kind,
  children,
}: {
  item: Item;
  label: string;
  title: string;
  stratum: string;
  verdicts: readonly Verdict[];
  hint: (verdict: Verdict) => string;
  kind: string;
  children: ReactNode;
}) {
  const t = useT();
  const router = useRouter();
  const record = useServerFn(recordTenderVerdictFn);
  const [error, setError] = useState<"invalid" | "forbidden" | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <article
      aria-label={label}
      className="flex flex-col gap-3 rounded-md border p-3 text-sm"
      data-testid="tender-audit-item"
      data-type={item.type}
      data-kind={kind}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{label}</span>
        <span className="font-semibold">{title}</span>
        <Badge variant="outline">{stratum}</Badge>
        <Badge variant="outline" data-testid="tender-audit-verdict">
          {item.verdict
            ? t(`sampledAudit.verdicts.${item.verdict}`)
            : t("sampledAudit.notReviewed")}
        </Badge>
      </div>
      {children}
      {item.indicative && (
        <p className="text-xs text-muted-foreground" data-testid="tender-audit-indicative">
          {t("validation.featureIndicative")}
        </p>
      )}
      <fieldset className="flex flex-wrap items-center gap-2">
        <legend className="sr-only">{t("sampledAudit.verdict")}</legend>
        {verdicts.map((verdict) => (
          <Button
            key={verdict}
            type="button"
            size="sm"
            variant={item.verdict === verdict ? "default" : "outline"}
            aria-pressed={item.verdict === verdict}
            title={hint(verdict)}
            disabled={pending}
            onClick={async () => {
              setPending(true);
              setError(null);
              try {
                const result = await record({ data: { itemId: item.id, verdict } });
                if (!result.ok) setError(result.error);
                else await router.invalidate();
              } catch {
                setError("invalid");
              } finally {
                setPending(false);
              }
            }}
          >
            {t(`sampledAudit.verdicts.${verdict}`)}
          </Button>
        ))}
      </fieldset>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(`sampledAudit.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
    </article>
  );
}

/** One drawn finding as the register shows it, with both sides. */
function FindingCard({ item }: { item: Extract<Item, { type: "finding" }> }) {
  const t = useT();
  const { finding } = item;
  const detail = finding.detail;
  const text = (value: unknown) =>
    typeof value === "string" && value !== "" ? value : t("tender.comparison.findings.noValue");
  const written = (side: "tender" | "baseline") =>
    [detail[`${side}_quantity`], detail[`${side}_unit`]]
      .filter((v) => typeof v === "string" && v !== "")
      .join(" ");
  return (
    <Card
      item={item}
      label={t("tender.audit.item", { order: item.order })}
      title={t(`tender.findingKinds.${finding.kind}`)}
      stratum={t(`tender.audit.strata.${item.stratum as Drawn}`)}
      verdicts={TENDER_AUDIT_VERDICTS}
      hint={(verdict) => t(`tender.audit.verdictHints.${verdict}`)}
      kind={finding.kind}
    >
      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
        <span>{t(`tender.register.passes.${finding.pass}`)}</span>
        {typeof detail.article === "string" && (
          <span>{t("tender.comparison.findings.article", { article: detail.article })}</span>
        )}
        {typeof detail.mention === "string" && (
          <span>{t("tender.coverage.findings.mention", { mention: detail.mention })}</span>
        )}
        {finding.kind === "piece_differs" && (
          <span>
            {t("tender.comparison.findings.indices", {
              tender: text(detail.tender_index),
              baseline: text(detail.baseline_index),
            })}
          </span>
        )}
        {(written("tender") !== "" || written("baseline") !== "") && (
          <span>
            {t("tender.comparison.findings.quantities", {
              tender: text(written("tender")),
              baseline: text(written("baseline")),
            })}
          </span>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium">
            {t("tender.comparison.findings.columns.tender")}
          </span>
          <Side finding={finding} side="tender" />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium">
            {t("tender.comparison.findings.columns.baseline")}
          </span>
          <Side finding={finding} side="baseline" />
        </div>
      </div>
    </Card>
  );
}

type Source = Extract<Item, { type: "proposal" }>["proposal"]["source"];

/** Where a fragment is: its piece, the kind of the piece, and its place in it. */
function Where({ source }: { source: Source }) {
  const t = useT();
  return (
    <>
      {source.pieceName}
      {source.pieceKind &&
        ` · ${
          source.pieceKind === "other" && source.pieceKindLabel
            ? source.pieceKindLabel
            : t(`tender.kinds.${source.pieceKind}`)
        }`}
      {source.article && ` · ${t("tender.items.source.article", { article: source.article })}`}
      {source.page !== null && ` · ${t("tender.items.source.page", { page: source.page })}`}
      {source.sheet !== null &&
        source.row !== null &&
        ` · ${t("tender.items.source.row", { sheet: source.sheet, row: source.row })}`}
    </>
  );
}

/** An item a model proposed, as the model wrote it, with the passage it cites. */
function ProposalCard({ item }: { item: Extract<Item, { type: "proposal" }> }) {
  const t = useT();
  const { proposal } = item;
  return (
    <Card
      item={item}
      label={t("tender.audit.proposal", { order: item.order })}
      title={t(`tender.items.kinds.${proposal.kind}`)}
      stratum={t("tender.audit.itemStrata.finding")}
      verdicts={TENDER_AUDIT_VERDICTS}
      hint={(verdict) => t(`tender.audit.proposalHints.${verdict}`)}
      kind={proposal.kind}
    >
      <p className="wrap-anywhere" data-testid="tender-audit-proposal-text">
        {proposal.text}
      </p>
      {(proposal.article || proposal.equipmentTag) && (
        <p className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
          {proposal.article && (
            <span>{t("tender.items.article", { article: proposal.article })}</span>
          )}
          {proposal.equipmentTag && (
            <span>{t("tender.items.equipmentTag", { tag: proposal.equipmentTag })}</span>
          )}
        </p>
      )}
      <figure className="flex flex-col gap-1">
        <figcaption className="text-xs text-muted-foreground">
          <span className="font-medium">{t("tender.items.source.title")}</span>
          {" · "}
          <Where source={proposal.source} />
        </figcaption>
        <blockquote className="border-l-2 pl-3 wrap-anywhere" data-testid="tender-audit-passage">
          {proposal.passage}
        </blockquote>
      </figure>
      <p className="text-xs text-muted-foreground">
        {t("tender.items.byModel", { model: modelName(t, proposal.model) })}
      </p>
    </Card>
  );
}

/**
 * R92b: an answer of the assistant that used the offer, as its asker read it: the question, its
 * sentences and citations, the amounts of the offer masked.
 */
function ExchangeCard({ item }: { item: Extract<Item, { type: "exchange" }> }) {
  const t = useT();
  const { exchange } = item;
  const nothing = item.stratum === "no_gap";
  return (
    <Card
      item={item}
      label={t("tender.audit.exchange", { order: item.order })}
      title={t("tender.audit.assistant")}
      stratum={t(`tender.audit.exchangeStrata.${item.stratum as DrawnOffer}`)}
      // On an answer that found nothing the question is one: did the sources hold an answer.
      verdicts={nothing ? ["agreed", "missed"] : TENDER_AUDIT_VERDICTS}
      hint={(verdict) =>
        nothing
          ? t(`tender.audit.notFoundHints.${verdict === "missed" ? "missed" : "agreed"}`)
          : t(`tender.audit.exchangeHints.${verdict}`)
      }
      kind={item.stratum}
    >
      <p className="font-medium wrap-anywhere" data-testid="tender-audit-question">
        {exchange.question}
      </p>
      <OfferAnswer exchange={exchange} fileOf={item.fileOfFragment} />
    </Card>
  );
}

/** A fragment a model was sent and kept nothing of: what was sent, amounts masked. */
function FragmentCard({ item }: { item: Extract<Item, { type: "fragment" }> }) {
  const t = useT();
  const { fragment } = item;
  return (
    <Card
      item={item}
      label={t("tender.audit.fragment", { order: item.order })}
      title={t("tender.audit.offerItems")}
      stratum={t(`tender.audit.itemStrata.${item.stratum === "no_gap" ? "no_gap" : "other"}`)}
      // On a fragment the question is one: does it write an item or not.
      verdicts={["agreed", "missed"]}
      hint={(verdict) =>
        t(`tender.audit.fragmentHints.${verdict === "missed" ? "missed" : "agreed"}`)
      }
      kind={item.stratum}
    >
      <figure className="flex flex-col gap-1">
        <figcaption className="text-xs text-muted-foreground">
          <span className="font-medium">
            {t("tender.audit.sent", { model: modelName(t, fragment.model) })}
          </span>
          {" · "}
          <Where source={fragment.source} />
        </figcaption>
        <blockquote
          className="max-h-64 overflow-auto border-l-2 pl-3 whitespace-pre-wrap wrap-anywhere"
          data-testid="tender-audit-fragment-text"
        >
          {fragment.text}
        </blockquote>
      </figure>
      {fragment.cut && <p className="text-xs text-muted-foreground">{t("tender.audit.sentCut")}</p>}
      {fragment.refused > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="tender-audit-refused">
          {t("tender.audit.refusedItems", { count: fragment.refused })}
        </p>
      )}
    </Card>
  );
}
