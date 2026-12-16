import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { PieceKind } from "@/components/project/piece";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { subjectLabel } from "@/components/validation/subject";
import { useLocale, useT } from "@/i18n";
import { getProject } from "@/lib/projects";
import type { Counts, Estimate, ReportRow } from "@/lib/sampled-audit/estimate";
import {
  AUDIT_VERDICTS,
  createAuditFn,
  getAudits,
  recordVerdictFn,
} from "@/lib/sampled-audit/sampled-audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/_app/projects/$projectId_/audit")({
  validateSearch: (search: Record<string, unknown>): { audit?: string } =>
    typeof search.audit === "string" && UUID.test(search.audit) ? { audit: search.audit } : {},
  loaderDeps: ({ search }) => ({ audit: search.audit }),
  loader: async ({ params, deps }) => {
    const data = { projectId: params.projectId };
    const [project, audits] = await Promise.all([
      getProject({ data }),
      getAudits({ data: { ...data, auditId: deps.audit } }),
    ]);
    return { project, audits };
  },
  component: AuditPage,
});

type Loaded = Extract<Awaited<ReturnType<typeof getAudits>>, { allowed: true }>;
type Campaign = NonNullable<Loaded["audit"]>;
type Item = Campaign["items"][number];
type Stratum = ReportRow["stratum"] | "all";

const day = (iso: string) => iso.slice(0, 10);

function AuditPage() {
  const t = useT();
  const { project, audits } = Route.useLoaderData();
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("sampledAudit.title")}
        </h1>
      </div>
      {!audits.allowed ? (
        <p className="text-sm">{t("sampledAudit.forbidden")}</p>
      ) : (
        <>
          <p className="max-w-3xl text-sm text-muted-foreground">{t("sampledAudit.intro")}</p>
          <DrawForm projectId={project.id} />
          <nav aria-label={t("sampledAudit.campaigns")} className="text-sm">
            <h2 className="mb-2 font-semibold">{t("sampledAudit.campaigns")}</h2>
            {audits.audits.length === 0 && (
              <p className="text-muted-foreground">{t("sampledAudit.none")}</p>
            )}
            <ul className="flex flex-col gap-1">
              {audits.audits.map((a) => (
                <li key={a.id}>
                  <Link
                    to="/projects/$projectId/audit"
                    params={{ projectId: project.id }}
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
  const draw = useServerFn(createAuditFn);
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
              to: "/projects/$projectId/audit",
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
  const reviewed = campaign.items.length - count(null);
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
      <section aria-label={t("sampledAudit.items")} className="flex flex-col gap-3">
        <h2 className="font-semibold">{t("sampledAudit.items")}</h2>
        <p role="status" data-testid="audit-progress" className="text-sm">
          {t("sampledAudit.progress", {
            reviewed,
            drawn: campaign.items.length,
            agreed: count("agreed"),
            wrong: count("wrong"),
            missed: count("missed"),
          })}
        </p>
        {campaign.items.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("sampledAudit.empty")}</p>
        )}
        {campaign.items.map((item) => (
          <ItemCard key={item.id} item={item} />
        ))}
      </section>
      <section aria-label={t("sampledAudit.estimate")} className="text-sm">
        <h2 className="mb-2 font-semibold">{t("sampledAudit.estimate")}</h2>
        <table className="w-full border-collapse" data-testid="audit-estimate">
          <thead>
            <tr className="border-b text-left">
              <th className="py-1 pr-3">{t("sampledAudit.subject")}</th>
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
                <tr key={`${s.kind}/${s.key}/${s.version}/${stratum}`} className="border-b">
                  <td className="py-1 pr-3">
                    {s.key} {s.version}
                  </td>
                  <td className="pr-3">{t(`sampledAudit.strata.${stratum}`)}</td>
                  <td className="pr-3 text-right">{c.population}</td>
                  <td className="pr-3 text-right">{c.drawn}</td>
                  <td className="pr-3 text-right">{c.reviewed}</td>
                  <td className="pr-3 text-right">{c.agreed}</td>
                  <td className="pr-3 text-right">{c.wrong}</td>
                  <td className="pr-3 text-right">{c.missed}</td>
                  <td className="pr-3 text-right">{e && rate(e)}</td>
                  <td className="text-right">{e && interval(e)}</td>
                </tr>
              );
              // The "all" line sums counts only: strata are drawn at different rates.
              return [...s.strata.map((e) => row(e.stratum, e, e)), row("all", s.total, null)];
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}

/** One drawn result as the tool displays it, its label, and the three verdict buttons. */
function ItemCard({ item }: { item: Item }) {
  const t = useT();
  const router = useRouter();
  const record = useServerFn(recordVerdictFn);
  const [error, setError] = useState<"invalid" | "forbidden" | null>(null);
  const [pending, setPending] = useState(false);
  const label = t("sampledAudit.item", { order: item.order });
  const indicative =
    item.subjectKind === "rule"
      ? t(item.indicative ? "validation.ruleIndicative" : "validation.ruleValidated")
      : item.indicative
        ? t("validation.featureIndicative")
        : null;
  return (
    <article aria-label={label} className="flex flex-col gap-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">
          {t(`feedbackAdmin.kinds.${item.kind}`)} ·{" "}
          {subjectLabel(t, item.subjectKind, item.subjectKey, item.subjectVersion)}
        </span>
        <Badge variant="outline" data-testid="audit-verdict">
          {item.verdict
            ? t(`sampledAudit.verdicts.${item.verdict}`)
            : t("sampledAudit.notReviewed")}
        </Badge>
      </div>
      {item.noteItem && (
        <p className="flex items-start gap-2" data-testid="audit-summary">
          <span className="font-medium">{item.noteItem.summary}</span>
          <q>{item.noteItem.passage}</q>
          <SourceButton
            source={{ fragmentId: item.noteItem.fragmentId, passage: item.noteItem.passage }}
          />
        </p>
      )}
      {item.remarkSort && (
        <p className="flex flex-col gap-1" data-testid="audit-summary">
          <q>{item.remarkSort.comment}</q>
          <span className="font-medium">
            {t("register.sort.proposed", {
              action: t(`register.sort.${item.remarkSort.action}`),
            })}
          </span>
        </p>
      )}
      {item.kind === "deliverable_pairing" && !item.pairing && (
        <p className="text-muted-foreground" data-testid="audit-summary">
          {t("pairing.audit.unreadable")}
        </p>
      )}
      {item.pairing && (
        <div className="flex flex-col gap-1" data-testid="audit-summary">
          <p className="flex items-start gap-2">
            <span className="font-medium">{t("pairing.audit.deliverable")}</span>
            <q className="line-clamp-3">{item.pairing.passage ?? t("pairing.audit.unreadable")}</q>
            <SourceButton source={{ fragmentId: item.pairing.fragmentId }} />
          </p>
          <p className="flex items-start gap-2">
            <span className="font-medium">
              {t(`pairing.sides.${item.pairing.side}`)} ·{" "}
              {t("pairing.rank", { rank: item.pairing.rank })}
            </span>
            {item.pairing.source ? (
              <>
                <q className="line-clamp-3">{item.pairing.source.text}</q>
                <SourceButton source={{ fragmentId: item.pairing.source.fragmentId }} />
              </>
            ) : (
              <span>{t("pairing.audit.unreadable")}</span>
            )}
          </p>
          <p className="text-xs text-muted-foreground">{t("pairing.similarityOnly")}</p>
        </div>
      )}
      {item.tagReading && (
        <div className="flex flex-col gap-1" data-testid="audit-tag-reading">
          <p className="flex items-center gap-2" data-testid="audit-summary">
            <span className="font-medium">{item.tagReading.fileName}</span>
            {t("sampledAudit.tagsRead", {
              count: item.tagReading.occurrences.length,
              pages: item.tagReading.pages,
            })}
            <SourceButton source={{ documentId: item.tagReading.documentId }} />
          </p>
          {item.tagReading.occurrences.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {item.tagReading.occurrences.map((o, index) => (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: the recorded order of the reading
                  key={index}
                  className="flex items-center gap-1 rounded border px-1"
                >
                  <span>{o.tag}</span>
                  <span className="text-muted-foreground">
                    {t("sampledAudit.onPage", { page: o.page })}
                  </span>
                  <SourceButton
                    source={{
                      documentId: item.tagReading?.documentId ?? "",
                      page: o.page,
                      rect: o.rect,
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {item.precedence && (
        <div className="flex flex-col gap-1" data-testid="audit-precedence">
          {item.precedence.subject && <p className="font-medium">{item.precedence.subject}</p>}
          <p data-testid="audit-summary">
            {t(`precedence.reasons.${item.precedence.reason as "more_demanding"}`)}
          </p>
          <ul className="flex flex-col gap-1">
            {item.precedence.members.map((m, index) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: the recorded order of the members
                key={index}
                className="flex flex-wrap items-start gap-2"
              >
                {m.applies ? (
                  <Badge>{t("precedence.appliesBadge")}</Badge>
                ) : (
                  !m.applicable && (
                    <Badge variant="outline">{t("sampledAudit.notApplicable")}</Badge>
                  )
                )}
                <span className="text-muted-foreground">
                  {t(`pieceKinds.${m.pieceKind as "cctp"}`)}
                </span>
                {m.value && m.comparator && (
                  <span>
                    {t(`requirements.comparators.${m.comparator as "le"}`)} {m.value}
                  </span>
                )}
                {m.passage && <q>{m.passage}</q>}
                {m.fragmentId && (
                  <SourceButton
                    source={{ fragmentId: m.fragmentId, passage: m.passage ?? undefined }}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {item.check && (
        <p>
          {item.check.object && <span className="font-medium">{item.check.object} · </span>}
          {t(`checks.rules.${item.check.rule}`)} ·{" "}
          <Badge
            variant={
              item.check.state === "violated" || item.check.state === "possible_gap"
                ? "destructive"
                : "default"
            }
          >
            {t(`checks.states.${item.check.state as "satisfied"}`)}
          </Badge>
          {item.check.assurance &&
            ` ${t("checks.assurance.label")}: ${t(`checks.assurance.${item.check.assurance}`)}`}
          {item.check.value && ` · ${item.check.value}`}
        </p>
      )}
      {item.assessment && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          {item.assessment.comment && (
            <>
              <dt className="text-muted-foreground">{t("sampledAudit.comment")}</dt>
              <dd>{item.assessment.comment}</dd>
            </>
          )}
          <dt className="text-muted-foreground">{t("review.technicalMerit")}</dt>
          <dd>{t(`assessment.technicalMerit.${item.assessment.merit}`)}</dd>
          <dt className="text-muted-foreground">{t("review.contractStatus")}</dt>
          <dd>{t(`assessment.contractStatus.${item.assessment.status}`)}</dd>
          <dt className="text-muted-foreground">{t("sampledAudit.reply")}</dt>
          <dd>{item.assessment.reply}</dd>
        </dl>
      )}
      {item.requirement && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">{t("sampledAudit.requirement")}</dt>
          <dd>{item.requirement.text}</dd>
          {item.requirement.threshold && item.requirement.comparator && (
            <>
              <dt className="text-muted-foreground">{t("sampledAudit.threshold")}</dt>
              <dd>
                {t(`requirements.comparators.${item.requirement.comparator}`)}{" "}
                {item.requirement.threshold} {item.requirement.unit}
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">{t("sampledAudit.passage")}</dt>
          <dd className="flex items-start gap-2">
            <q>{item.requirement.passage}</q>
            {item.requirement.fragmentId && (
              <SourceButton
                source={{
                  fragmentId: item.requirement.fragmentId,
                  passage: item.requirement.passage ?? undefined,
                }}
              />
            )}
          </dd>
        </dl>
      )}
      {item.interface && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">{t("interfaces.subject")}</dt>
          <dd>{item.interface.subject}</dd>
          <dt className="text-muted-foreground">{t("sampledAudit.passage")}</dt>
          <dd className="flex items-start gap-2">
            <q>{item.interface.passage}</q>
            <SourceButton
              source={{ fragmentId: item.interface.fragmentId, passage: item.interface.passage }}
            />
          </dd>
        </dl>
      )}
      {item.siteDecision && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">
            {t(`siteDecisions.kinds.${item.siteDecision.kind}`)}
          </dt>
          <dd>{item.siteDecision.text}</dd>
          <dt className="text-muted-foreground">{t("sampledAudit.passage")}</dt>
          <dd className="flex items-start gap-2">
            <q>{item.siteDecision.passage}</q>
            <SourceButton
              source={{
                fragmentId: item.siteDecision.fragmentId,
                passage: item.siteDecision.passage,
              }}
            />
          </dd>
        </dl>
      )}
      {item.classification && (
        <p>
          <span className="font-medium">{item.classification.file} · </span>
          <PieceKind kind={item.classification.kind} label={item.classification.kindLabel} />{" "}
          <SourceButton source={{ intakeFileId: item.classification.id }} />
        </p>
      )}
      {item.datasheet && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          {item.datasheet.flag && (
            <>
              <dt className="text-muted-foreground">{t("datasheets.flag")}</dt>
              <dd>
                {item.datasheet.flag === "not_shown"
                  ? t("datasheets.notShown")
                  : t(`datasheets.flags.${item.datasheet.flag}`)}
              </dd>
            </>
          )}
          {item.datasheet.passage && (
            <>
              <dt className="text-muted-foreground">{t("datasheets.characteristic")}</dt>
              <dd>
                <q>{item.datasheet.passage}</q>
                {item.datasheet.value && item.datasheet.flag !== "not_shown"
                  ? ` · ${item.datasheet.value}`
                  : ""}
              </dd>
            </>
          )}
          {item.datasheet.requirement && (
            <>
              <dt className="text-muted-foreground">{t("datasheets.requirement")}</dt>
              <dd>
                <q>{item.datasheet.requirement}</q>
              </dd>
            </>
          )}
        </dl>
      )}
      {indicative && (
        <p className="text-xs text-muted-foreground" data-testid="audit-indicative">
          {indicative}
        </p>
      )}
      <fieldset className="flex flex-wrap items-center gap-2">
        <legend className="sr-only">{t("sampledAudit.verdict")}</legend>
        {AUDIT_VERDICTS.map((verdict) => (
          <Button
            key={verdict}
            type="button"
            size="sm"
            variant={item.verdict === verdict ? "default" : "outline"}
            aria-pressed={item.verdict === verdict}
            title={t(`sampledAudit.verdictHints.${verdict}`)}
            disabled={pending}
            onClick={async () => {
              setPending(true);
              setError(null);
              try {
                const result = await record({ data: { itemId: item.id, verdict } });
                if (!result.ok) setError(result.error);
                else await router.invalidate();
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
