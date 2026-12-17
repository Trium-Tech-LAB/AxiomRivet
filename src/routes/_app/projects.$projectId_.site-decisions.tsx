import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { SimpleSiteDecisions } from "@/components/simple/SimpleSiteDecisions";
import { SourceButton } from "@/components/source/SourceViewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useDateFormat, useT } from "@/i18n";
import {
  createSiteDecisionFn,
  decideSiteDecisionFn,
  getMinutesPassages,
  getSiteDecisions,
  runSiteDecisionProposal,
  type SiteDecisionError,
  setSiteDecisionDueFn,
  setSiteDecisionStatusFn,
} from "@/lib/site-decisions/decisions";
import type {
  SiteDecision,
  SiteDecisionKind,
  SiteDecisionRegister,
  SiteDecisionState,
} from "@/lib/site-decisions/decisions.server";

export const Route = createFileRoute("/_app/projects/$projectId_/site-decisions")({
  // `full` opens the complete screen from the simple interface (docs/UI-SIMPLE.md).
  validateSearch: z.object({ full: z.boolean().optional() }),
  loader: ({ params }) => getSiteDecisions({ data: { projectId: params.projectId } }),
  component: SiteDecisionsScreen,
});

/** The simple interface decides the proposals one at a time; `full` opens this screen. */
function SiteDecisionsScreen() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const { projectId } = Route.useParams();
  const { uiMode } = Route.useRouteContext().preferences;
  if (uiMode === "simple" && !search.full && data.readable && data.canWrite)
    return (
      <SimpleSiteDecisions
        projectId={projectId}
        decisions={data.decisions}
        packages={data.packages}
      />
    );
  return <SiteDecisionsPage />;
}

type Register = SiteDecisionRegister & { canWrite: boolean };
const KINDS = ["decision", "action"] as const;
const STATES = ["open", "done", "cancelled"] as const;

function SiteDecisionsPage() {
  const t = useT();
  const data = Route.useLoaderData();
  if (!data.readable)
    return (
      <Frame>
        <p className="text-sm text-muted-foreground">{t("siteDecisions.notReadable")}</p>
      </Frame>
    );
  const proposed = data.decisions.filter((d) => d.review === "proposed");
  const validated = data.decisions.filter((d) => d.review === "validated");
  const closed = (d: SiteDecision) =>
    d.status?.status === "done" || d.status?.status === "cancelled";
  const rejected = data.decisions.filter((d) => d.review === "rejected").length;
  return (
    <Frame>
      {data.backlog.undatedMinutes > 0 && (
        <p className="text-sm" data-testid="site-decisions-undated">
          {t("siteDecisions.undated", { count: data.backlog.undatedMinutes })}
        </p>
      )}
      {data.backlog.tooLong + data.backlog.modelErrors > 0 && (
        <p className="text-sm" data-testid="site-decisions-unread">
          {t("siteDecisions.unread", {
            tooLong: data.backlog.tooLong,
            errors: data.backlog.modelErrors,
          })}
        </p>
      )}
      {data.minutes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("siteDecisions.noMinutes")}</p>
      ) : (
        data.canWrite && (
          <>
            <ProposeButton remaining={data.backlog.remaining} />
            <CreateForm data={data} />
          </>
        )
      )}
      {data.decisions.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="site-decisions-empty">
          {t("siteDecisions.empty")}
        </p>
      )}
      <Section heading={t("siteDecisions.sections.proposed")} items={proposed} data={data} />
      <Section
        heading={t("siteDecisions.sections.open")}
        items={validated.filter((d) => !closed(d))}
        data={data}
      />
      <Section
        heading={t("siteDecisions.sections.closed")}
        items={validated.filter(closed)}
        data={data}
      />
      {rejected > 0 && (
        <p className="text-sm text-muted-foreground">
          {t("siteDecisions.rejectedCount", { count: rejected })}
        </p>
      )}
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  const t = useT();
  return (
    <section className="flex max-w-5xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("siteDecisions.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("siteDecisions.intro")}</p>
        <p className="text-sm text-muted-foreground" data-testid="site-decisions-reliability">
          {t("siteDecisions.reliability")}
        </p>
      </div>
      {children}
    </section>
  );
}

function ProposeButton({ remaining }: { remaining: number }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const { projectId } = Route.useParams();
  const run = useServerFn(runSiteDecisionProposal);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button
          type="button"
          className="h-auto min-h-8 py-1.5 text-left whitespace-normal"
          disabled={!hydrated || pending || remaining === 0}
          onClick={async () => {
            setPending(true);
            setResult(null);
            const r = await run({ data: { projectId } });
            setPending(false);
            setResult(
              r.ok
                ? [
                    t("siteDecisions.run.done", {
                      proposed: r.proposed,
                      examined: r.examined,
                      refused: r.refused.length,
                      tooLong: r.tooLong,
                      remaining: r.remaining,
                    }),
                    r.outOfScope > 0
                      ? t("siteDecisions.run.outOfScope", { count: r.outOfScope })
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" ")
                : t(`siteDecisions.run.${r.error}`),
            );
            await router.invalidate();
          }}
        >
          {t("siteDecisions.run.button")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {t("siteDecisions.run.explain")} {t("siteDecisions.run.remaining", { count: remaining })}
      </p>
      {result && (
        <p role="status" className="text-sm" data-testid="site-decisions-run">
          {result}
        </p>
      )}
    </div>
  );
}

function Section({
  heading,
  items,
  data,
}: {
  heading: string;
  items: SiteDecision[];
  data: Register;
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{heading}</h2>
      {items.map((d) => (
        <Item key={d.id} item={d} data={data} />
      ))}
    </div>
  );
}

function Item({ item, data }: { item: SiteDecision; data: Register }) {
  const t = useT();
  const day = useDateFormat({ dateStyle: "long" });
  const date = (iso: string) => day.format(new Date(iso));
  const pkg = data.packages.find((p) => p.id === item.workPackageId);
  return (
    <article
      id={`decision-${item.id}`}
      className="flex flex-col gap-2 rounded-md border p-3 text-sm"
      data-testid="site-decision"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={item.review === "validated" ? "default" : "secondary"}>
          {t(`siteDecisions.review.${item.review}`)}
        </Badge>
        <Badge variant="outline">{t(`siteDecisions.kinds.${item.kind}`)}</Badge>
        {item.review === "validated" && (
          <Badge variant="outline" data-testid="site-decision-status">
            {t(`siteDecisions.states.${item.status?.status ?? "open"}`)}
          </Badge>
        )}
        <span className="font-medium" data-testid="site-decision-text">
          {item.text}
        </span>
      </div>
      {item.indicative && (
        <p className="text-xs text-muted-foreground" data-testid="site-decision-indicative">
          {t("validation.featureIndicative")}
        </p>
      )}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">{t("siteDecisions.create.minutes")}</dt>
        <dd>
          {item.minutes.meetingNumber
            ? t("siteDecisions.item.meetingNumber", {
                number: item.minutes.meetingNumber,
                date: date(item.minutes.meetingOn),
              })
            : t("siteDecisions.item.meeting", { date: date(item.minutes.meetingOn) })}
          <span className="text-muted-foreground"> · {item.minutes.fileName}</span>
        </dd>
        <dt className="text-muted-foreground">{t("siteDecisions.item.package")}</dt>
        <dd>{pkg ? `${pkg.code} ${pkg.name}` : t("siteDecisions.item.noPackage")}</dd>
        {item.due && (
          <>
            <dt className="text-muted-foreground">{t("siteDecisions.item.due")}</dt>
            <dd>{date(item.due)}</dd>
          </>
        )}
        {item.status?.reason && (
          <>
            <dt className="text-muted-foreground">{t("siteDecisions.item.reason")}</dt>
            <dd>{item.status.reason}</dd>
          </>
        )}
      </dl>
      <ul className="flex flex-col gap-1">
        {item.citations.map((c) => (
          <li key={c.id} className="flex items-start gap-2">
            <SourceButton source={{ fragmentId: c.fragmentId, passage: c.passage }} />
            <q>{c.passage}</q>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {item.origin === "llm"
          ? t("siteDecisions.item.proposedByModel", { date: date(item.decidedAt) })
          : t("siteDecisions.item.recordedBy", {
              who: item.decidedBy ?? t("siteDecisions.item.formerMember"),
              date: date(item.decidedAt),
            })}
      </p>
      {item.origin === "llm" && (
        <FeedbackButton kind="site_decision_version" subjectId={item.versionId} />
      )}
      {data.canWrite && item.review === "proposed" && <DecideForm item={item} data={data} />}
      {data.canWrite && item.review === "validated" && (
        <>
          <FollowForm item={item} />
          <details>
            <summary className="cursor-pointer text-xs">
              {t("siteDecisions.decide.correct")}
            </summary>
            <DecideForm item={item} data={data} correction />
          </details>
        </>
      )}
    </article>
  );
}

function ErrorLine({ error }: { error: SiteDecisionError | null }) {
  const t = useT();
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {t(`siteDecisions.errors.${error}`)}
    </p>
  );
}

function KindAndPackage({
  id,
  kind,
  onKind,
  packageId,
  onPackage,
  data,
}: {
  id: string;
  kind: SiteDecisionKind;
  onKind: (k: SiteDecisionKind) => void;
  packageId: string;
  onPackage: (p: string) => void;
  data: Register;
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Label htmlFor={`${id}-kind`}>{t("siteDecisions.decide.kind")}</Label>
      <select
        id={`${id}-kind`}
        className="rounded-md border bg-background px-2 py-1"
        value={kind}
        onChange={(e) => onKind(e.target.value as SiteDecisionKind)}
      >
        {KINDS.map((k) => (
          <option key={k} value={k}>
            {t(`siteDecisions.kinds.${k}`)}
          </option>
        ))}
      </select>
      <Label htmlFor={`${id}-package`}>{t("siteDecisions.item.package")}</Label>
      <select
        id={`${id}-package`}
        className="rounded-md border bg-background px-2 py-1"
        value={packageId}
        onChange={(e) => onPackage(e.target.value)}
      >
        <option value="">{t("siteDecisions.item.noPackage")}</option>
        {data.packages.map((p) => (
          <option key={p.id} value={p.id}>
            {p.code} {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Validates, corrects or rejects a proposal; on a validated decision, records a corrected version
 * (a new row: the earlier one stays readable).
 */
function DecideForm({
  item,
  data,
  correction = false,
}: {
  item: SiteDecision;
  data: Register;
  correction?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const decide = useServerFn(decideSiteDecisionFn);
  const [text, setText] = useState(item.text);
  const [kind, setKind] = useState<SiteDecisionKind>(item.kind);
  const [packageId, setPackageId] = useState(item.workPackageId ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<SiteDecisionError | null>(null);
  const submit = async (review: "validated" | "rejected") => {
    setPending(true);
    setError(null);
    const r = await decide({
      data: {
        versionId: item.versionId,
        review,
        kind,
        text,
        workPackageId: packageId || null,
        citations: item.citations.map((c) => ({ fragmentId: c.fragmentId, passage: c.passage })),
      },
    });
    setPending(false);
    if (!r.ok) setError(r.error);
    else await router.invalidate();
  };
  const id = `${correction ? "correct" : "decide"}-${item.id}`;
  return (
    <form className="flex flex-col gap-2 border-t pt-2" onSubmit={(e) => e.preventDefault()}>
      <Label htmlFor={`${id}-text`}>{t("siteDecisions.decide.text")}</Label>
      <Textarea id={`${id}-text`} value={text} onChange={(e) => setText(e.target.value)} />
      <KindAndPackage
        id={id}
        kind={kind}
        onKind={setKind}
        packageId={packageId}
        onPackage={setPackageId}
        data={data}
      />
      <ErrorLine error={error} />
      <div className="flex gap-2">
        <Button type="button" disabled={!hydrated || pending} onClick={() => submit("validated")}>
          {t(correction ? "siteDecisions.decide.saveCorrection" : "siteDecisions.decide.validate")}
        </Button>
        {!correction && (
          <Button
            type="button"
            variant="outline"
            disabled={!hydrated || pending}
            onClick={() => submit("rejected")}
          >
            {t("siteDecisions.decide.reject")}
          </Button>
        )}
      </div>
    </form>
  );
}

function FollowForm({ item }: { item: SiteDecision }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const setStatus = useServerFn(setSiteDecisionStatusFn);
  const setDue = useServerFn(setSiteDecisionDueFn);
  // A decision stays in force until cancelled; only an action is done.
  const states = STATES.filter((s) => s !== "done" || item.kind === "action");
  const [status, setStatusValue] = useState<SiteDecisionState>(item.status?.status ?? "open");
  const [reason, setReason] = useState("");
  const [due, setDueValue] = useState(item.due ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<SiteDecisionError | null>(null);
  const run = async (
    call: () => Promise<{ ok: true } | { ok: false; error: SiteDecisionError }>,
  ) => {
    setPending(true);
    setError(null);
    const r = await call();
    setPending(false);
    if (!r.ok) setError(r.error);
    else await router.invalidate();
  };
  const id = `follow-${item.id}`;
  return (
    <form className="flex flex-col gap-2 border-t pt-2" onSubmit={(e) => e.preventDefault()}>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`${id}-status`}>{t("siteDecisions.follow.status")}</Label>
        <select
          id={`${id}-status`}
          className="rounded-md border bg-background px-2 py-1"
          value={status}
          onChange={(e) => setStatusValue(e.target.value as SiteDecisionState)}
        >
          {states.map((s) => (
            <option key={s} value={s}>
              {t(`siteDecisions.states.${s}`)}
            </option>
          ))}
        </select>
      </div>
      <Label htmlFor={`${id}-reason`}>{t("siteDecisions.follow.reason")}</Label>
      <Input id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} />
      <div>
        <Button
          type="button"
          size="sm"
          disabled={!hydrated || pending}
          onClick={() => run(() => setStatus({ data: { itemId: item.id, status, reason } }))}
        >
          {t("siteDecisions.follow.save")}
        </Button>
      </div>
      {item.kind === "action" && (
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={`${id}-due`}>{t("siteDecisions.follow.due")}</Label>
          <Input
            id={`${id}-due`}
            type="date"
            className="w-auto"
            value={due}
            onChange={(e) => setDueValue(e.target.value)}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!hydrated || pending || !due}
            onClick={() => run(() => setDue({ data: { itemId: item.id, dueOn: due } }))}
          >
            {t("siteDecisions.follow.saveDue")}
          </Button>
          {item.due && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!hydrated || pending}
              onClick={() => run(() => setDue({ data: { itemId: item.id, dueOn: null } }))}
            >
              {t("siteDecisions.follow.clearDue")}
            </Button>
          )}
        </div>
      )}
      <ErrorLine error={error} />
    </form>
  );
}

function CreateForm({ data }: { data: Register }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const { projectId } = Route.useParams();
  const day = useDateFormat({ dateStyle: "long" });
  const passagesOf = useServerFn(getMinutesPassages);
  const create = useServerFn(createSiteDecisionFn);
  const [documentId, setDocumentId] = useState("");
  const [fragments, setFragments] = useState<{ id: string; text: string }[]>([]);
  const [fragmentId, setFragmentId] = useState("");
  const [passage, setPassage] = useState("");
  const [text, setText] = useState("");
  const [kind, setKind] = useState<SiteDecisionKind>("decision");
  const [packageId, setPackageId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<SiteDecisionError | null>(null);
  const id = "create-decision";
  return (
    <details className="rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-medium">{t("siteDecisions.create.heading")}</summary>
      <form className="mt-3 flex flex-col gap-2" onSubmit={(e) => e.preventDefault()}>
        <Label htmlFor={`${id}-minutes`}>{t("siteDecisions.create.minutes")}</Label>
        <select
          id={`${id}-minutes`}
          className="rounded-md border bg-background px-2 py-1"
          value={documentId}
          disabled={!hydrated}
          onChange={async (e) => {
            const next = e.target.value;
            setDocumentId(next);
            setFragments([]);
            setFragmentId("");
            setPassage("");
            if (next) setFragments(await passagesOf({ data: { projectId, documentId: next } }));
          }}
        >
          <option value="">{t("siteDecisions.create.choose")}</option>
          {data.minutes.map((m) => (
            <option key={m.id} value={m.id}>
              {day.format(new Date(m.meetingOn))} · {m.fileName}
            </option>
          ))}
        </select>
        {fragments.length > 0 && (
          <fieldset className="flex max-h-64 flex-col gap-1 overflow-y-auto">
            <legend className="font-medium">{t("siteDecisions.create.passage")}</legend>
            {fragments.map((f, i) => (
              <label key={f.id} className="flex items-start gap-2">
                <input
                  type="radio"
                  name={`${id}-fragment`}
                  checked={fragmentId === f.id}
                  onChange={() => {
                    setFragmentId(f.id);
                    setPassage(f.text);
                  }}
                />
                <span>
                  <span className="text-muted-foreground">
                    {t("siteDecisions.create.fragment", { n: i + 1 })} ·{" "}
                  </span>
                  {f.text.length > 300 ? `${f.text.slice(0, 300)}…` : f.text}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {fragmentId && (
          <>
            <Label htmlFor={`${id}-passage`}>{t("siteDecisions.create.passage")}</Label>
            <Textarea
              id={`${id}-passage`}
              value={passage}
              onChange={(e) => setPassage(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t("siteDecisions.create.passageHelp")}</p>
            <Label htmlFor={`${id}-text`}>{t("siteDecisions.decide.text")}</Label>
            <Textarea id={`${id}-text`} value={text} onChange={(e) => setText(e.target.value)} />
            <KindAndPackage
              id={id}
              kind={kind}
              onKind={setKind}
              packageId={packageId}
              onPackage={setPackageId}
              data={data}
            />
            <ErrorLine error={error} />
            <div>
              <Button
                type="button"
                disabled={!hydrated || pending || !passage.trim() || !text.trim()}
                onClick={async () => {
                  setPending(true);
                  setError(null);
                  const r = await create({
                    data: {
                      documentId,
                      kind,
                      text,
                      workPackageId: packageId || null,
                      citations: [{ fragmentId, passage }],
                    },
                  });
                  setPending(false);
                  if (!r.ok) setError(r.error);
                  else {
                    setFragmentId("");
                    setPassage("");
                    setText("");
                    await router.invalidate();
                  }
                }}
              >
                {t("siteDecisions.create.submit")}
              </Button>
            </div>
          </>
        )}
      </form>
    </details>
  );
}
