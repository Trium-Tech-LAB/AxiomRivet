// R92b: the offer as a source group of the assistant, on the assistant's screen, for the accounts
// that read the tender file. The checkbox is offered only while the deployment's setting is on
// and is off for each new question; the exchanges that used the offer are listed apart.
import { useId } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { type MessageKey, useLocale, useT } from "@/i18n";
import type { CitationLabels } from "@/lib/assistant/values";
import type { getOfferAssistant } from "@/lib/tender/offer-assistant";
import type { OfferCitation, OfferExchange } from "@/lib/tender/offer-exchanges.server";

export type OfferAssistantData = Awaited<ReturnType<typeof getOfferAssistant>>;

/** The name of the checkbox in the question's form. */
export const OFFER_FIELD = "offer";

/** The checkbox that adds the offer to one question, or the reason it is not offered. */
export function OfferSourceToggle({ offer }: { offer: OfferAssistantData }) {
  const t = useT();
  const id = useId();
  if (!offer) return null;
  if (!offer.settingOn)
    return (
      <p className="text-xs text-muted-foreground" data-testid="offer-source-off">
        {t("tender.offerAssistant.settingOff")}
      </p>
    );
  return (
    <div className="flex flex-col gap-1 rounded-md border border-dashed p-3 text-sm">
      <span className="flex items-center gap-2">
        <input
          id={id}
          type="checkbox"
          name={OFFER_FIELD}
          value="1"
          defaultChecked={false}
          data-testid="offer-source"
        />
        <label htmlFor={id} className="font-medium">
          {t("tender.offerAssistant.include")}
        </label>
      </span>
      <span className="text-xs text-muted-foreground">
        {t("tender.offerAssistant.includeHint")}
      </span>
    </div>
  );
}

function useDate() {
  const locale = useLocale();
  return (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
      new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso),
    );
}

function citationLabel(
  t: ReturnType<typeof useT>,
  date: (iso: string) => string,
  c: OfferCitation,
  fileOf: Record<string, string | null>,
) {
  const labels: CitationLabels = c.labels;
  if ("tender_fragment_id" in c)
    return [
      t(
        labels.piece === "submitted"
          ? "tender.offerAssistant.label.submitted"
          : "tender.offerAssistant.label.internal",
      ),
      labels.number,
      labels.date ? t("tender.offerAssistant.dated", { date: date(labels.date) }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  return [
    t(`search.phases.${labels.phase}` as MessageKey),
    fileOf[c.fragment_id] ?? null,
    labels.number,
    labels.revision ? t("assistant.label.index", { index: labels.revision }) : null,
    labels.date ? t("assistant.label.date", { date: date(labels.date) }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Citation({
  citation: c,
  fileOf,
}: {
  citation: OfferCitation;
  fileOf: Record<string, string | null>;
}) {
  const t = useT();
  const date = useDate();
  const ofOffer = "tender_fragment_id" in c;
  return (
    <span
      className={`flex flex-col gap-1 rounded-md border-l-4 px-3 py-2 ${
        ofOffer
          ? "border-amber-500 bg-amber-50 dark:bg-amber-950/40"
          : "border-sky-400 bg-sky-50 dark:border-sky-600 dark:bg-sky-950/40"
      }`}
      data-testid={ofOffer ? "offer-citation" : "offer-contract-citation"}
    >
      {c.passage ? (
        <q className="text-sm">{c.passage}</q>
      ) : (
        <span className="text-sm italic text-muted-foreground">
          {t("assistant.passageWithheld")}
        </span>
      )}
      <span className="text-xs text-muted-foreground" data-testid="offer-citation-label">
        {citationLabel(t, date, c, fileOf)}
      </span>
    </span>
  );
}

/**
 * What an answer with the offer says: the fixed sentence, its sentences and their citations, the
 * differences the server found between contract citations, and what was removed. On the
 * assistant's screen and on the sampled audit's.
 */
export function OfferAnswer({
  exchange: e,
  fileOf,
}: {
  exchange: OfferExchange;
  fileOf: Record<string, string | null>;
}) {
  const t = useT();
  return (
    <>
      {e.fixed.includes("no_opinion") && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm">{t("assistant.noOpinion")}</p>
      )}
      {e.status === "error" && <p className="text-sm text-destructive">{t("assistant.error")}</p>}
      {e.status === "not_found" && <p className="text-sm">{t("assistant.notFound")}</p>}
      {e.sentences.length > 0 && (
        <ul className="flex flex-col gap-3">
          {e.sentences.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: stored sentences never move
            <li key={i} className="flex flex-col gap-1 text-sm">
              {s.lead && <span>{s.lead}</span>}
              {s.citations.map((c) => (
                <Citation
                  key={`${"tender_fragment_id" in c ? c.tender_fragment_id : c.fragment_id}:${c.passage}`}
                  citation={c}
                  fileOf={fileOf}
                />
              ))}
            </li>
          ))}
        </ul>
      )}
      {e.contradictions.map((c) => {
        const a = e.sentences[c.a[0]]?.citations[c.a[1]];
        const b = e.sentences[c.b[0]]?.citations[c.b[1]];
        if (!a || !b) return null;
        return (
          <div
            key={`${c.a}|${c.b}`}
            className="flex flex-col gap-2 rounded-md border border-dashed p-3 text-sm"
          >
            <p className="font-medium">
              {t(c.kind === "contradiction" ? "assistant.contradiction" : "assistant.differing")}
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <Citation citation={a} fileOf={fileOf} />
              <Citation citation={b} fileOf={fileOf} />
            </div>
          </div>
        );
      })}
      {e.removed.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t.plural("assistant.removed", e.removed.length)}:{" "}
          {[...new Set(e.removed.map((r) => r.reason))]
            .map((r) => t(`assistant.reasons.${r}`))
            .join(", ")}
        </p>
      )}
    </>
  );
}

/** The caller's questions that included the offer, apart from the others. */
export function OfferHistory({ offer }: { offer: OfferAssistantData }) {
  const t = useT();
  const date = useDate();
  if (!offer) return null;
  return (
    <div className="flex flex-col gap-4" data-testid="offer-history">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">{t("tender.offerAssistant.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("tender.offerAssistant.intro")}</p>
      </div>
      {offer.exchanges.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("tender.offerAssistant.none")}</p>
      ) : (
        <ol className="flex flex-col gap-4" aria-label={t("tender.offerAssistant.title")}>
          {offer.exchanges.map((e) => (
            <li
              key={e.id}
              className="flex flex-col gap-3 rounded-md border p-4"
              data-testid="offer-exchange"
            >
              <div className="flex flex-col gap-1">
                <p className="font-medium">{e.question}</p>
                <p className="text-xs text-muted-foreground">
                  {t("assistant.askedOn", { date: date(e.askedAt), asOf: date(e.asOf) })}
                </p>
                {e.indicative && <p className="text-xs font-medium">{t("assistant.indicative")}</p>}
              </div>
              <OfferAnswer exchange={e} fileOf={offer.fileOfFragment} />
              {e.modelCalled && (
                <p className="text-xs text-muted-foreground">
                  {e.offerSent > 0
                    ? t.plural("tender.offerAssistant.offerSent", e.offerSent)
                    : t("tender.offerAssistant.noOffer")}
                </p>
              )}
              {e.status !== "error" && (
                <FeedbackButton kind="tender_assistant_exchange" subjectId={e.id} />
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
