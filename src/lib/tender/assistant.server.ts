// R92b (docs/ROADMAP.md, version 1.8): a question to the assistant (R43) that includes the offer
// as a source group. Off by default for each question, offered only while the deployment's
// setting is on (R90), asked by an account that reads the tender file. The contract's sources are
// searched and checked as R43 does; beside them at most four fragments of the offer, their amounts
// replaced before they reach the model. The exchange is stored apart, in the tender file, where
// the database labels each citation of the offer itself.

import type { SupabaseClient } from "@supabase/supabase-js";
import { type KeptAnswer, keepAnswer, type SentPassage } from "../assistant/answer";
import {
  gatherQuestion,
  precedenceAt,
  type Question,
  sentOf,
  verdictAnswer,
} from "../assistant/assistant.server";
import { asCandidates } from "../assistant/prompt";
import { stampExchange } from "../assistant/stamp.server";
import type { ExchangeStatus, StoredContradiction, StoredRemoval } from "../assistant/values";
import type { Database } from "../database.types";
import { type AssistantModel, CallCapError, LlmError } from "../llm";
import { AMOUNT_CONTEXT, maskForReading } from "./amounts";
import { offerAssistantPrompt } from "./assistant-prompt";
import {
  MAX_OFFER_PASSAGES,
  OFFER_ASSISTANT_VERSION,
  priceTableText,
  TenderTextWithheld,
} from "./kinds";
import type { OfferCitation, OfferSentence } from "./offer-exchanges.server";

type Db = SupabaseClient<Database>;
type OfferRow = Database["public"]["Functions"]["tender_assistant_search"]["Returns"][number];

const must = <T>(r: { data: T; error: { message: string; code?: string } | null }) => {
  if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
  return r.data as NonNullable<T>;
};

/** A passage of the offer as the model reads it: amounts replaced, mapped back to the stored text. */
type OfferPassage = {
  sent: SentPassage;
  original: string;
  span: (start: number, end: number) => [number, number];
};

/**
 * The offer's passages a question found, each masked with what its neighbours in the piece write
 * next to it, so that an amount split between two fragments is masked on both sides (R91).
 */
async function offerPassages(db: Db, rows: OfferRow[]): Promise<OfferPassage[]> {
  if (rows.length === 0) return [];
  const around = must(
    await db
      .from("tender_fragment")
      .select("piece_id, ordinal, text")
      .in("piece_id", [...new Set(rows.map((r) => r.piece_id))])
      .in("ordinal", [...new Set(rows.flatMap((r) => [r.ordinal - 1, r.ordinal + 1]))]),
  );
  const at = (piece: string, ordinal: number) =>
    around.find((f) => f.piece_id === piece && f.ordinal === ordinal)?.text ?? "";
  return rows.map((r) => {
    const masked = maskForReading(
      r.text,
      {
        before: `${at(r.piece_id, r.ordinal - 1).slice(-AMOUNT_CONTEXT)}\n`,
        after: `\n${at(r.piece_id, r.ordinal + 1).slice(0, AMOUNT_CONTEXT)}`,
      },
      { numbers: priceTableText(r.kind, r.piece_kind, r.row_number) },
    );
    return {
      original: r.text,
      span: masked.span,
      sent: {
        id: r.fragment_id,
        // Never the id of a contract document: two citations of the offer and the contract are
        // never set against each other as two pieces.
        documentId: `offer:${r.piece_id}`,
        pieceKind: r.kind,
        text: masked.text,
        labels: {
          phase: "offer",
          piece: r.standing,
          number: r.file_name,
          revision: null,
          date: r.dated_on,
        },
      },
    };
  });
}

const letters = (text: string) => text.replace(/\s/g, "").length;

/**
 * The kept answer as the offer's exchange stores it. A citation of the offer is mapped back from
 * the masked text the model read to the fragment's own text (the database checks it is an exact
 * passage, and the screen masks it again); a sentence whose passage of the offer would no longer
 * stand as a citation is removed. A difference is kept between contract citations only.
 */
export function storedOfferAnswer(
  kept: KeptAnswer,
  offer: Map<string, OfferPassage>,
): {
  sentences: OfferSentence[];
  removed: StoredRemoval[];
  contradictions: StoredContradiction[];
} {
  const sentences: OfferSentence[] = [];
  const removed = [...kept.removed];
  const index = new Map<number, number>();
  for (const [i, s] of kept.sentences.entries()) {
    const citations: OfferCitation[] = [];
    let valid = true;
    for (const c of s.citations) {
      const o = offer.get(c.fragment_id);
      if (!o) {
        citations.push(c);
        continue;
      }
      const start = o.sent.text.indexOf(c.passage);
      const [from, to] = start < 0 ? [0, 0] : o.span(start, start + c.passage.length);
      const passage = o.original.slice(from, to);
      if (start < 0 || letters(passage) < 20) {
        valid = false;
        break;
      }
      citations.push({ tender_fragment_id: c.fragment_id, passage, labels: c.labels, offer: true });
    }
    if (!valid) {
      removed.push({ reason: "invalid_citation", pointed: false });
      continue;
    }
    index.set(i, sentences.length);
    sentences.push({ lead: s.lead, text: s.text, citations });
  }
  const ofOffer = (end: [number, number]) => {
    const c = kept.sentences[end[0]]?.citations[end[1]];
    return !c || offer.has(c.fragment_id);
  };
  const contradictions = kept.contradictions.flatMap((c) => {
    const a = index.get(c.a[0]);
    const b = index.get(c.b[0]);
    if (a === undefined || b === undefined || ofOffer(c.a) || ofOffer(c.b)) return [];
    return [{ ...c, a: [a, c.a[1]] as [number, number], b: [b, c.b[1]] as [number, number] }];
  });
  return { sentences, removed, contradictions };
}

/**
 * Asks one question with the offer as a source group and stores the exchange apart. Refused
 * (42501) to an account that does not read the tender file, and with `TenderTextWithheld` while
 * the deployment's setting is off: nothing is searched, sent or stored then. A question that asks
 * for a verdict is answered with the contract's sources and the fixed "no opinion" sentence, with
 * no call and no passage of the offer.
 */
export async function askOfferQuestion(
  db: Db,
  resolve: () => Promise<AssistantModel>,
  q: Question,
): Promise<string> {
  const reads = await db.rpc("reads_tender", { p_project_id: q.projectId });
  if (reads.error || reads.data !== true)
    throw Object.assign(new Error("not found"), { code: "42501" });
  const setting = await db.rpc("tender_model_enabled");
  if (setting.error || setting.data !== true) throw new TenderTextWithheld();
  const g = await gatherQuestion(db, q);

  let status: ExchangeStatus;
  let passages: string[] = [];
  let offerSent: OfferPassage[] = [];
  let stored: ReturnType<typeof storedOfferAnswer> = {
    sentences: [],
    removed: [],
    contradictions: [],
  };
  let model: string | null = null;
  let fixed: string[] = [];
  if (g.verdict) {
    const answer = await verdictAnswer(g, q.question);
    passages = answer.rows.map((r) => r.fragment_id);
    stored.sentences = answer.sentences;
    fixed = ["no_opinion"];
    status = stored.sentences.length > 0 ? "answered" : "not_found";
  } else {
    const rows = await g.search(q.question, 1, false);
    const found = must(
      await db.rpc("tender_assistant_search", {
        p_project_id: q.projectId,
        p_question: q.question,
        p_limit: MAX_OFFER_PASSAGES,
      }),
    );
    passages = rows.map((r) => r.fragment_id);
    offerSent = await offerPassages(db, found);
    if (rows.length === 0 && offerSent.length === 0) status = "not_found";
    else {
      const sent = [...rows.map(sentOf), ...offerSent.map((o) => o.sent)];
      const client = await resolve();
      // The setting read again just before the call: one turned off since sends nothing.
      const still = await db.rpc("tender_model_enabled");
      if (still.error || still.data !== true) throw new TenderTextWithheld();
      model = client.model;
      try {
        const proposal = await client.answerQuestion(
          offerAssistantPrompt(q.question, sent, { tenderModel: true }),
          asCandidates(sent),
        );
        const kept = keepAnswer(
          proposal,
          new Map(sent.map((p) => [p.id, p])),
          await precedenceAt(db, q.projectId, g.recordedAt),
        );
        stored = storedOfferAnswer(kept, new Map(offerSent.map((o) => [o.sent.id, o])));
        status = stored.sentences.length > 0 ? "answered" : "not_found";
      } catch (error) {
        if (error instanceof CallCapError) throw error;
        if (!(error instanceof LlmError)) throw error;
        status = "error";
      }
    }
  }

  const exchange = {
    project_id: q.projectId,
    question: q.question,
    as_of: q.asOf,
    recorded_at: g.recordedAt,
    filters: g.filters,
    status,
    fixed,
    model_called: model !== null,
    model,
    prompt_version: OFFER_ASSISTANT_VERSION,
    passages,
    tender_passages: offerSent.map((o) => o.sent.id),
    sentences: status === "answered" ? stored.sentences : [],
    removed: stored.removed,
    contradictions: status === "answered" ? stored.contradictions : [],
    searched: g.searched,
  };
  await stampExchange("tender_assistant_exchange", exchange);
  const row = must(
    await db.from("tender_assistant_exchange").insert(exchange).select("id").single(),
  );
  return row.id;
}
