import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { decideNoveltyFn, getAcross } from "@/lib/across/across";
import type { Candidate, NoLongerProposed, ReturnComparison } from "@/lib/across/across.server";

export const Route = createFileRoute("/_app/projects/$projectId_/across")({
  loader: ({ params }) => getAcross({ data: { projectId: params.projectId } }),
  component: AcrossPage,
});

type Refusal = "forbidden" | "refused" | "invalid";

function AcrossPage() {
  const t = useT();
  const data = Route.useLoaderData();
  return (
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("across.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("across.intro")}</p>
        <p className="text-sm text-muted-foreground" data-testid="across-reliability">
          {t("across.reliability")}
        </p>
      </div>
      {!data.internal ? (
        <p className="text-sm text-muted-foreground">{t("across.notInternal")}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-1 text-sm" data-testid="across-counts">
            <li>{t("across.counts.newOnUnchanged", { count: data.counts.newOnUnchanged })}</li>
            <li>{t("across.counts.reRaised", { count: data.counts.reRaised })}</li>
          </ul>
          <Novelty returns={data.returns} canDecide={data.canDecide} />
          {data.noLongerProposed.length > 0 && (
            <Stale items={data.noLongerProposed} canDecide={data.canDecide} />
          )}
          <ReRaisedList data={data} />
        </>
      )}
    </section>
  );
}

function Novelty({ returns, canDecide }: { returns: ReturnComparison[]; canDecide: boolean }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("across.novelty.heading")}</h2>
      <p className="text-sm text-muted-foreground">{t("across.novelty.explain")}</p>
      {returns.map((r) => (
        <article key={r.returnId} className="flex flex-col gap-2 rounded-md border p-3">
          <h3 className="font-medium">
            {r.fromIndex
              ? t("across.novelty.returnHeading", {
                  code: r.documentCode,
                  from: r.fromIndex,
                  to: r.toIndex,
                })
              : t("across.novelty.returnFirst", { code: r.documentCode, to: r.toIndex })}
          </h3>
          {r.notCompared ? (
            <p className="text-sm text-muted-foreground">
              {t(`across.novelty.notCompared.${r.notCompared}`)}
            </p>
          ) : (
            <>
              {r.candidates.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("across.novelty.none")}</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {r.candidates.map((c) => (
                    <CandidateRow
                      key={c.commentId}
                      candidate={c}
                      toIndex={r.toIndex}
                      canDecide={canDecide}
                    />
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">
                {t("across.novelty.notProposed", {
                  earlier: r.counts.earlierOccurrence,
                  otherDocument: r.counts.otherDocument,
                  noLocation: r.counts.noLocation,
                  modified: r.counts.modified,
                  absent: r.counts.absent,
                  noText: r.counts.noText,
                })}
              </p>
            </>
          )}
        </article>
      ))}
    </div>
  );
}

/** Records a person's decision on a remark, shows a refusal, reloads the page on success. */
function useDecide(commentId: string) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { projectId } = Route.useParams();
  const [error, setError] = useState<Refusal | null>(null);
  const [pending, setPending] = useState(false);
  const decide = async (decision: "confirmed" | "rejected") => {
    setPending(true);
    setError(null);
    try {
      const outcome = await decideNoveltyFn({ data: { projectId, commentId, decision } });
      if (!outcome.ok) setError(outcome.error);
      else await router.invalidate();
    } finally {
      setPending(false);
    }
  };
  return { decide, error, busy: pending || !hydrated };
}

function Stale({ items, canDecide }: { items: NoLongerProposed[]; canDecide: boolean }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-medium">{t("across.novelty.noLongerProposed.heading")}</h3>
      <p className="text-sm text-muted-foreground">
        {t("across.novelty.noLongerProposed.explain")}
      </p>
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <StaleRow key={item.commentId} item={item} canDecide={canDecide} />
        ))}
      </ul>
    </div>
  );
}

function StaleRow({ item, canDecide }: { item: NoLongerProposed; canDecide: boolean }) {
  const t = useT();
  const { decide, error, busy } = useDecide(item.commentId);
  return (
    <li className="flex flex-col gap-1 rounded-md border p-2 text-sm" data-testid="no-longer">
      <p className="whitespace-pre-wrap">{item.text}</p>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>
          {t("across.novelty.noLongerProposed.item", { code: item.documentCode, to: item.toIndex })}
        </span>
        <Badge>{t("across.novelty.state.confirmed")}</Badge>
        {canDecide && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => decide("rejected")}>
            {t("across.novelty.reject")}
          </Button>
        )}
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(`across.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
    </li>
  );
}

function CandidateRow({
  candidate,
  toIndex,
  canDecide,
}: {
  candidate: Candidate;
  toIndex: string;
  canDecide: boolean;
}) {
  const t = useT();
  const { decide, error, busy } = useDecide(candidate.commentId);
  const loc = candidate.location;
  const where =
    loc.kind === "section"
      ? t("across.novelty.location.section", { article: loc.article })
      : t(`across.novelty.location.${loc.kind}`, { page: loc.page });
  const state = candidate.decision ?? "proposed";
  return (
    <li className="flex flex-col gap-1 rounded-md bg-muted/40 p-2 text-sm" data-testid="candidate">
      <p className="whitespace-pre-wrap">{candidate.text}</p>
      <figure className="border-l-2 pl-2 text-xs text-muted-foreground">
        <figcaption>{t("across.novelty.passage", { to: toIndex })}</figcaption>
        <div className="flex items-start gap-2">
          <blockquote className="line-clamp-4 whitespace-pre-wrap" data-testid="passage">
            {candidate.passage.join("\n")}
          </blockquote>
          {candidate.fragmentId && (
            <SourceButton
              source={{ fragmentId: candidate.fragmentId, passage: candidate.passage[0] }}
            />
          )}
        </div>
      </figure>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{where}</span>
        <Badge variant="outline">{t(`across.novelty.reliability.${loc.reliability}`)}</Badge>
        <Badge variant={state === "proposed" ? "secondary" : "default"}>
          {t(`across.novelty.state.${state}`)}
        </Badge>
        {canDecide && (
          <>
            {state !== "confirmed" && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => decide("confirmed")}
              >
                {t("across.novelty.confirm")}
              </Button>
            )}
            {state !== "rejected" && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => decide("rejected")}>
                {t("across.novelty.reject")}
              </Button>
            )}
          </>
        )}
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(`across.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
    </li>
  );
}

type Loaded = Extract<Awaited<ReturnType<typeof getAcross>>, { internal: true }>;

function ReRaisedList({ data }: { data: Loaded }) {
  const t = useT();
  const date = (iso: string) => new Date(iso).toISOString().slice(0, 10);
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("across.reRaised.heading")}</h2>
      <p className="text-sm text-muted-foreground">{t("across.reRaised.explain")}</p>
      {data.remarks.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("across.reRaised.none")}</p>
      ) : (
        <>
          <div className="flex flex-col gap-1 text-sm">
            <h3 className="font-medium">{t("across.reRaised.perParty")}</h3>
            <ul data-testid="re-raised-per-party">
              {data.perParty.map((p) => (
                <li key={p.partyId ?? "none"}>
                  {p.name ?? t("across.reRaised.noParty")}: {p.count}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-1 text-sm">
            <h3 className="font-medium">{t("across.reRaised.perTheme")}</h3>
            <ul data-testid="re-raised-per-theme">
              {data.perTheme.map((p) => (
                <li key={p.themeId ?? "none"}>
                  {p.name ?? t("across.reRaised.noTheme")}: {p.count}
                </li>
              ))}
            </ul>
          </div>
          <table className="w-full text-left text-sm" data-testid="re-raised">
            <thead>
              <tr className="border-b">
                <th className="p-2">{t("across.reRaised.columns.remark")}</th>
                <th className="p-2">{t("across.reRaised.columns.document")}</th>
                <th className="p-2">{t("across.reRaised.columns.designOffice")}</th>
                <th className="p-2">{t("across.reRaised.columns.raisedAs")}</th>
                <th className="p-2">{t("across.reRaised.columns.sentAt")}</th>
              </tr>
            </thead>
            <tbody>
              {data.remarks.map((r) => (
                <tr key={r.commentId} className="border-b align-top">
                  <td className="p-2 whitespace-pre-wrap">{r.text}</td>
                  <td className="p-2">{r.documentCode}</td>
                  <td className="p-2">{r.partyName ?? t("across.reRaised.noParty")}</td>
                  <td className="p-2 whitespace-pre-wrap">{r.raisedAsText}</td>
                  <td className="p-2">{date(r.sentAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
