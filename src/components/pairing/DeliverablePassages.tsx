import { useHydrated } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useId, useRef, useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type MessageKey, useDateFormat, useT } from "@/i18n";
import {
  type ConfirmedSource,
  decidePairing,
  getDeliverablePassages,
  type ProposedPassage,
  proposePassages,
} from "@/lib/pairing/pairing";
import {
  type Decision,
  PASSAGES_PER_PAGE,
  type PairingRefusal,
  type SourcePassage,
} from "@/lib/pairing/values";

type Listing = Extract<Awaited<ReturnType<typeof getDeliverablePassages>>, { ok: true }>;
type Proposal = Extract<Awaited<ReturnType<typeof proposePassages>>, { ok: true }>;

const errorKey = (error: PairingRefusal): MessageKey => `pairing.errors.${error}`;

/**
 * R142: the passages of one index of a deliverable, and for each, on request, the passages of the
 * contract and of the standards that deal with the same subject. A proposal is a similarity,
 * never a verdict: a person confirms or rejects each pairing, and the rule engine stays the check.
 */
export function DeliverablePassages({ documentId }: { documentId: string }) {
  const t = useT();
  const load = useServerFn(getDeliverablePassages);
  const hydrated = useHydrated();
  const filterId = useId();
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<PairingRefusal | null>(null);
  const [pending, setPending] = useState(false);
  const [q, setQ] = useState("");

  const fetchPage = async (from: number, filter = q) => {
    setPending(true);
    setError(null);
    try {
      const result = await load({ data: { documentId, from, q: filter } });
      if (result.ok) setListing(result);
      else setError(result.error);
    } catch {
      setError("failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <details
      className="rounded-md border p-3 text-sm"
      data-testid="pairing-panel"
      onToggle={(event) => {
        if (event.currentTarget.open && !listing && !pending) void fetchPage(0);
      }}
    >
      <summary className="cursor-pointer font-medium">{t("pairing.title")}</summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-muted-foreground">{t("pairing.intro")}</p>
        <p className="text-amber-700 dark:text-amber-400">{t("pairing.similarityOnly")}</p>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{t(errorKey(error))}</AlertDescription>
          </Alert>
        )}
        {listing && (
          <>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void fetchPage(0);
              }}
            >
              <label htmlFor={filterId} className="sr-only">
                {t("pairing.filter")}
              </label>
              <Input
                id={filterId}
                className="max-w-xs"
                placeholder={t("pairing.filter")}
                value={q}
                maxLength={200}
                onChange={(event) => setQ(event.target.value)}
              />
              <Button type="submit" size="sm" variant="outline" disabled={pending || !hydrated}>
                {t("pairing.filterApply")}
              </Button>
            </form>
            {!listing.canPair && <p className="text-muted-foreground">{t("pairing.readOnly")}</p>}
            {listing.passages.length === 0 ? (
              <p>{t("pairing.none")}</p>
            ) : (
              <>
                <p className="text-muted-foreground">
                  {t("pairing.counts", {
                    first: listing.from + 1,
                    last: listing.from + listing.passages.length,
                    total: listing.total,
                  })}
                </p>
                <ol className="flex flex-col gap-3">
                  {listing.passages.map((passage, i) => (
                    <PassageRow
                      key={passage.id}
                      n={listing.from + i + 1}
                      passage={passage}
                      canPair={listing.canPair}
                    />
                  ))}
                </ol>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending || !hydrated || listing.from === 0}
                    onClick={() => void fetchPage(Math.max(0, listing.from - PASSAGES_PER_PAGE))}
                  >
                    {t("pairing.previous")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={
                      pending ||
                      !hydrated ||
                      listing.from + listing.passages.length >= listing.total
                    }
                    onClick={() => void fetchPage(listing.from + listing.passages.length)}
                  >
                    {t("pairing.next")}
                  </Button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </details>
  );
}

function PassageRow({
  n,
  passage,
  canPair,
}: {
  n: number;
  passage: Listing["passages"][number];
  canPair: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  // The confirmed sources as listed, kept in step with the decisions taken below.
  const [confirmed, setConfirmed] = useState<ConfirmedSource[]>(passage.confirmed);
  // Bumped when a confirmed source is rejected from the list, so the proposals read it again.
  const [reread, setReread] = useState(0);
  const onDecided = (source: ConfirmedSource, decision: Decision) =>
    setConfirmed((list) => [
      ...list.filter((x) => x.fragmentId !== source.fragmentId),
      ...(decision === "confirmed" ? [source] : []),
    ]);
  const where =
    passage.sheet && passage.rowNumber
      ? t("pairing.row", { sheet: passage.sheet, row: passage.rowNumber })
      : passage.page
        ? t("pairing.page", { page: passage.page })
        : null;
  return (
    <li
      className="flex flex-col gap-2 rounded-md border p-2"
      data-testid="pairing-passage"
      aria-label={t("pairing.passage", { n })}
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-xs text-muted-foreground">
            {t("pairing.passage", { n })}
            {where ? ` · ${where}` : ""}
          </span>
          <p className="line-clamp-3 whitespace-pre-line">{passage.text}</p>
        </div>
        <SourceButton source={{ fragmentId: passage.id }} />
      </div>
      {confirmed.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="font-medium">{t("pairing.confirmed")}</span>
          <ul className="flex flex-col gap-1">
            {confirmed.map((source) => (
              <ConfirmedRow
                key={source.fragmentId}
                source={source}
                canPair={canPair}
                onRejected={() => {
                  onDecided(source, "rejected");
                  setReread((n) => n + 1);
                }}
              />
            ))}
          </ul>
        </div>
      )}
      {open ? (
        <Proposals
          key={reread}
          fragmentId={passage.id}
          canPair={canPair}
          onHide={() => setOpen(false)}
          onDecided={onDecided}
        />
      ) : (
        <div>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
            {t("pairing.propose")}
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * A source confirmed for the passage, which a person may still reject even when the latest search
 * no longer proposes it: the decision goes through the proposal it was confirmed on.
 */
function ConfirmedRow({
  source,
  canPair,
  onRejected,
}: {
  source: ConfirmedSource;
  canPair: boolean;
  onRejected: () => void;
}) {
  const t = useT();
  const decide = useServerFn(decidePairing);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<PairingRefusal | null>(null);
  const reject = async () => {
    setPending(true);
    setError(null);
    try {
      const result = await decide({
        data: { candidateId: source.candidateId, decision: "rejected" },
      });
      if (result.ok) onRejected();
      else setError(result.error);
    } catch {
      setError("failed");
    } finally {
      setPending(false);
    }
  };
  return (
    <li className="flex flex-col gap-1" data-testid="pairing-confirmed">
      <div className="flex items-start gap-2">
        <SourceLabel source={source} />
        <SourceButton source={{ fragmentId: source.fragmentId }} />
        {canPair && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => void reject()}
          >
            {t("pairing.reject")}
          </Button>
        )}
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(errorKey(error))}</AlertDescription>
        </Alert>
      )}
    </li>
  );
}

/** Which piece a source passage comes from, and where in it. */
function SourceLabel({ source }: { source: SourcePassage }) {
  const t = useT();
  const kind = source.pieceKind ? t(`pieceKinds.${source.pieceKind}` as MessageKey) : null;
  return (
    <span className="min-w-0 flex-1">
      <span className="font-medium">
        {[kind, source.fileName, source.article].filter(Boolean).join(" · ")}
      </span>
      <span className="line-clamp-2 text-muted-foreground">{source.text}</span>
    </span>
  );
}

function Proposals({
  fragmentId,
  canPair,
  onHide,
  onDecided,
}: {
  fragmentId: string;
  canPair: boolean;
  onHide: () => void;
  onDecided: (source: ConfirmedSource, decision: Decision) => void;
}) {
  const t = useT();
  const date = useDateFormat({ dateStyle: "short", timeStyle: "short" });
  const propose = useServerFn(proposePassages);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [error, setError] = useState<PairingRefusal | null>(null);
  const [pending, setPending] = useState(false);
  const started = useRef(false);

  const run = async (again: boolean) => {
    setPending(true);
    setError(null);
    try {
      const result = await propose({ data: { fragmentId, again } });
      if (result.ok) setProposal(result);
      else setError(result.error);
    } catch {
      setError("failed");
    } finally {
      setPending(false);
    }
  };
  // The latest search recorded for the passage, or a first one, once the panel is open.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(false);
  });

  const decided = (candidateId: string, decision: Decision) => {
    const row = proposal?.proposed.find((x) => x.candidateId === candidateId);
    if (row) onDecided({ ...row.source, candidateId }, decision);
    setProposal((p) =>
      p
        ? {
            ...p,
            proposed: p.proposed.map((x) =>
              x.candidateId === candidateId ? { ...x, decision } : x,
            ),
          }
        : p,
    );
  };

  return (
    <section
      className="flex flex-col gap-2 rounded-md bg-muted/40 p-2"
      data-testid="pairing-proposals"
    >
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(errorKey(error))}</AlertDescription>
        </Alert>
      )}
      {proposal && (
        <>
          <p className="text-xs text-muted-foreground">
            {t("pairing.searchedAt", { date: date.format(new Date(proposal.searchedAt)) })}
            {" · "}
            {t(`pairing.mode.${proposal.mode}`)}
            {proposal.indicative && (
              <span data-testid="pairing-indicative">
                {" · "}
                {t("validation.featureIndicative")}
              </span>
            )}
          </p>
          {(["contract", "reference"] as const).map((side) => {
            const fallback =
              side === "contract" ? proposal.contractFallback : proposal.referenceFallback;
            const rows = proposal.proposed.filter((x) => x.side === side);
            return (
              <div key={side} className="flex flex-col gap-1" data-testid={`pairing-${side}`}>
                <h4 className="font-medium">{t(`pairing.sides.${side}`)}</h4>
                {fallback && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    {t("pairing.sideFallback", {
                      side: t(`pairing.sides.${side}`),
                      reason: t(`pairing.fallback.${fallback}` as MessageKey),
                    })}
                  </p>
                )}
                {rows.length === 0 ? (
                  <p className="text-muted-foreground">{t("pairing.noProposal")}</p>
                ) : (
                  <ol className="flex flex-col gap-2">
                    {rows.map((row) => (
                      <Candidate
                        key={row.candidateId}
                        row={row}
                        canPair={canPair}
                        onDecided={decided}
                      />
                    ))}
                  </ol>
                )}
              </div>
            );
          })}
          {proposal.proposed.length === 0 && (
            <p className="text-muted-foreground">{t("pairing.noneFoundHint")}</p>
          )}
        </>
      )}
      <div className="flex gap-2">
        {canPair && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => void run(true)}
          >
            {t("pairing.proposeAgain")}
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={onHide}>
          {t("pairing.hide")}
        </Button>
      </div>
    </section>
  );
}

function Candidate({
  row,
  canPair,
  onDecided,
}: {
  row: ProposedPassage;
  canPair: boolean;
  onDecided: (candidateId: string, decision: Decision) => void;
}) {
  const t = useT();
  const decide = useServerFn(decidePairing);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<PairingRefusal | null>(null);
  const act = async (decision: Decision) => {
    setPending(true);
    setError(null);
    try {
      const result = await decide({ data: { candidateId: row.candidateId, decision } });
      if (result.ok) onDecided(row.candidateId, decision);
      else setError(result.error);
    } catch {
      setError("failed");
    } finally {
      setPending(false);
    }
  };
  return (
    <li
      className="flex flex-col gap-1 rounded-md border bg-background p-2"
      data-testid="pairing-candidate"
    >
      <div className="flex items-start gap-2">
        <span className="shrink-0 text-xs text-muted-foreground">
          {t("pairing.rank", { rank: row.rank })}
        </span>
        <SourceLabel source={row.source} />
        <SourceButton source={{ fragmentId: row.source.fragmentId }} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {row.decision && (
          <Badge variant="outline" data-testid="pairing-decision">
            {t(`pairing.decisions.${row.decision}`)}
          </Badge>
        )}
        {canPair && (
          <>
            <Button
              type="button"
              size="sm"
              variant={row.decision === "confirmed" ? "secondary" : "outline"}
              disabled={pending}
              onClick={() => void act("confirmed")}
            >
              {t("pairing.confirm")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={row.decision === "rejected" ? "secondary" : "outline"}
              disabled={pending}
              onClick={() => void act("rejected")}
            >
              {t("pairing.reject")}
            </Button>
          </>
        )}
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(errorKey(error))}</AlertDescription>
        </Alert>
      )}
      <FeedbackButton kind="deliverable_pairing" subjectId={row.candidateId} />
    </li>
  );
}
