// R89b: the sampled audit of the tender file's findings. Each drawn finding is shown as the
// register shows it, with both sides, and takes one of the three verdicts of R5b. Counts per
// reading and stratum; a rate only once every drawn finding of a stratum is reviewed.
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Side } from "@/components/tender/TenderComparison";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale, useT } from "@/i18n";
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
/** The two strata this audit draws: the gaps, and the lines listed for information. */
type Drawn = "finding" | "other";
type Stratum = Drawn | "all";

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
    <section className="mx-auto flex max-w-5xl flex-col gap-6 px-6 pt-2 pb-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("tender.audit.title")}</h1>
      {!audits.allowed ? (
        <p className="text-sm" data-testid="tender-audit-forbidden">
          {t("tender.audit.forbidden")}
        </p>
      ) : (
        <>
          <div className="flex max-w-3xl flex-col gap-2 text-sm text-muted-foreground">
            <p>{t("tender.audit.intro")}</p>
            <p data-testid="tender-audit-no-misses">{t("tender.audit.noMisses")}</p>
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
  const id = useId();
  const navigate = useNavigate();
  const draw = useServerFn(createTenderAuditFn);
  const [error, setError] = useState<"invalid" | "forbidden" | null>(null);
  const [pending, setPending] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <form
      aria-label={t("sampledAudit.draw")}
      className="flex flex-wrap items-end gap-3 rounded-md border p-4 text-sm"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const from = String(form.get("from") ?? "");
        const to = new Date(`${form.get("to")}T00:00:00Z`);
        to.setUTCDate(to.getUTCDate() + 1);
        setPending(true);
        setError(null);
        try {
          const result = await draw({
            data: {
              projectId,
              // Empty: from the end of the previous campaign, chosen by the database.
              ...(from && { periodStart: new Date(`${from}T00:00:00Z`).toISOString() }),
              // The whole last day; the database cuts a period ending in the future at now.
              periodEnd: to.toISOString(),
            },
          });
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
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-from`}>{t("sampledAudit.from")}</Label>
        <Input id={`${id}-from`} name="from" type="date" aria-describedby={`${id}-from-hint`} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-to`}>{t("sampledAudit.to")}</Label>
        <Input id={`${id}-to`} name="to" type="date" required defaultValue={today} />
      </div>
      <Button type="submit" disabled={pending}>
        {t("sampledAudit.draw")}
      </Button>
      <p id={`${id}-from-hint`} className="w-full text-xs text-muted-foreground">
        {t("sampledAudit.fromHint")}
      </p>
      {error && (
        <Alert variant="destructive" className="w-full">
          <AlertDescription>{t(`sampledAudit.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
    </form>
  );
}

function CampaignView({ campaign }: { campaign: Campaign }) {
  const t = useT();
  const locale = useLocale();
  const count = (verdict: Item["verdict"]) =>
    campaign.items.filter((i) => i.verdict === verdict).length;
  const percent = (x: number) =>
    new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(x);
  const rate = (e: Estimate) =>
    !e.complete
      ? t("sampledAudit.incomplete", { reviewed: e.reviewed, drawn: e.drawn })
      : e.rate === null
        ? t("sampledAudit.notAvailable")
        : `${t(`sampledAudit.measures.${e.measure}`)} ${percent(e.rate)}`;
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
        {campaign.items.map((item) => (
          <ItemCard key={item.id} item={item} />
        ))}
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
              const row = (stratum: Stratum, c: Counts, e: Estimate | null) => (
                <tr
                  key={`${s.key}/${s.version}/${stratum}`}
                  className="border-b"
                  data-subject={s.key}
                  data-stratum={stratum}
                >
                  <td className="py-1 pr-3">{t(`tender.register.passes.${passOf(s.key)}`)}</td>
                  <td className="pr-3">{t(`tender.audit.strata.${stratum}`)}</td>
                  <td className="pr-3 text-right">{c.population}</td>
                  <td className="pr-3 text-right">{c.drawn}</td>
                  <td className="pr-3 text-right">{c.reviewed}</td>
                  <td className="pr-3 text-right">{c.agreed}</td>
                  <td className="pr-3 text-right">{c.wrong}</td>
                  <td className="pr-3 text-right">{c.missed}</td>
                  <td className="pr-3 text-right" data-testid="tender-audit-rate">
                    {e && rate(e)}
                  </td>
                  <td className="text-right">{e && interval(e)}</td>
                </tr>
              );
              // The "all" line sums counts only: strata are drawn at different rates.
              return [
                ...s.strata.map((e) => row(e.stratum as Drawn, e, e)),
                row("all", s.total, null),
              ];
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}

/** One drawn finding as the register shows it, its label, and the three verdict buttons. */
function ItemCard({ item }: { item: Item }) {
  const t = useT();
  const router = useRouter();
  const record = useServerFn(recordTenderVerdictFn);
  const [error, setError] = useState<"invalid" | "forbidden" | null>(null);
  const [pending, setPending] = useState(false);
  const label = t("tender.audit.item", { order: item.order });
  const { finding } = item;
  const detail = finding.detail;
  const text = (value: unknown) =>
    typeof value === "string" && value !== "" ? value : t("tender.comparison.findings.noValue");
  const written = (side: "tender" | "baseline") =>
    [detail[`${side}_quantity`], detail[`${side}_unit`]]
      .filter((v) => typeof v === "string" && v !== "")
      .join(" ");
  return (
    <article
      aria-label={label}
      className="flex flex-col gap-3 rounded-md border p-3 text-sm"
      data-testid="tender-audit-item"
      data-kind={finding.kind}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{label}</span>
        <span className="font-semibold">{t(`tender.findingKinds.${finding.kind}`)}</span>
        <Badge variant="outline">{t(`tender.audit.strata.${item.stratum as Drawn}`)}</Badge>
        <Badge variant="outline" data-testid="tender-audit-verdict">
          {item.verdict
            ? t(`sampledAudit.verdicts.${item.verdict}`)
            : t("sampledAudit.notReviewed")}
        </Badge>
      </div>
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
      {item.indicative && (
        <p className="text-xs text-muted-foreground" data-testid="tender-audit-indicative">
          {t("validation.featureIndicative")}
        </p>
      )}
      <fieldset className="flex flex-wrap items-center gap-2">
        <legend className="sr-only">{t("sampledAudit.verdict")}</legend>
        {TENDER_AUDIT_VERDICTS.map((verdict) => (
          <Button
            key={verdict}
            type="button"
            size="sm"
            variant={item.verdict === verdict ? "default" : "outline"}
            aria-pressed={item.verdict === verdict}
            title={t(`tender.audit.verdictHints.${verdict}`)}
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
