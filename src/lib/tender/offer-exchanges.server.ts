// R92b: the exchanges with the assistant that used the offer, as they are shown: to their asker
// on the assistant's screen, and to a reviewer of the sampled audit. Read under the caller's own
// session. Holds no prompt and reaches no model: the audit imports it.
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CitationLabels,
  ExchangeStatus,
  StoredContradiction,
  StoredRemoval,
} from "../assistant/values";
import type { Database } from "../database.types";
import { maskAmounts, shownPassage } from "./amounts";
import { priceTableText, type TenderKind } from "./kinds";

type Db = SupabaseClient<Database>;

const must = <T>(r: { data: T; error: { message: string; code?: string } | null }) => {
  if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
  return r.data as NonNullable<T>;
};

/** A citation as the offer's exchange stores it: of a contract fragment, or of the offer. */
export type OfferCitation =
  | { fragment_id: string; passage: string; labels: CitationLabels }
  | { tender_fragment_id: string; passage: string; labels: CitationLabels; offer: true };
export type OfferSentence = { lead: string; text: string; citations: OfferCitation[] };

/** The columns an exchange is shown from. */
export const EXCHANGE_COLUMNS =
  "id, question, as_of, asked_at, status, fixed, model_called, prompt_version, sentences, removed, contradictions, tender_passages";
type Row = Pick<
  Database["public"]["Tables"]["tender_assistant_exchange"]["Row"],
  | "id"
  | "question"
  | "as_of"
  | "asked_at"
  | "status"
  | "fixed"
  | "model_called"
  | "prompt_version"
  | "sentences"
  | "removed"
  | "contradictions"
  | "tender_passages"
>;

/** An exchange with the offer as it is shown. */
export type OfferExchange = {
  id: string;
  question: string;
  asOf: string;
  askedAt: string;
  status: ExchangeStatus;
  fixed: string[];
  modelCalled: boolean;
  promptVersion: string;
  sentences: OfferSentence[];
  removed: StoredRemoval[];
  contradictions: StoredContradiction[];
  offerSent: number;
};

/**
 * Exchanges as they are shown. A passage of the offer is masked (R90's rule, read in its
 * fragment); a passage whose fragment the caller does not read is withheld, its citation kept.
 */
export async function showOfferExchanges(db: Db, rows: Row[]) {
  const exchanges: OfferExchange[] = rows.map((r) => ({
    id: r.id,
    question: r.question,
    asOf: r.as_of,
    askedAt: r.asked_at,
    status: r.status as ExchangeStatus,
    fixed: r.fixed,
    modelCalled: r.model_called,
    promptVersion: r.prompt_version,
    sentences: r.sentences as OfferSentence[],
    removed: r.removed as StoredRemoval[],
    contradictions: r.contradictions as StoredContradiction[],
    offerSent: r.tender_passages.length,
  }));
  const contractIds = new Set<string>();
  const offerIds = new Set<string>();
  for (const e of exchanges)
    for (const s of e.sentences)
      for (const c of s.citations)
        if ("tender_fragment_id" in c) offerIds.add(c.tender_fragment_id);
        else contractIds.add(c.fragment_id);
  const [contract, offer] = await Promise.all([
    contractIds.size > 0
      ? db
          .from("fragment")
          .select("id, document(file_name)")
          .in("id", [...contractIds])
      : Promise.resolve({ data: [], error: null }),
    offerIds.size > 0
      ? db
          .from("tender_fragment")
          .select("id, piece_id, ordinal, text, row_number, tender_piece(kind, piece_kind)")
          .in("id", [...offerIds])
      : Promise.resolve({ data: [], error: null }),
  ]);
  const cited = must(offer);
  // What the neighbouring fragments write around each one: a passage is shown masked by the
  // rule it was read under (R92b review).
  const near =
    cited.length > 0
      ? must(
          await db
            .from("tender_fragment")
            .select("piece_id, ordinal, text")
            .in("piece_id", [...new Set(cited.map((f) => f.piece_id))])
            .in("ordinal", [...new Set(cited.flatMap((f) => [f.ordinal - 1, f.ordinal + 1]))]),
        )
      : [];
  const at = (piece: string, ordinal: number) =>
    near.find((f) => f.piece_id === piece && f.ordinal === ordinal)?.text ?? "";
  const show = new Map(
    cited.map((f) => {
      const piece = f.tender_piece as { kind: TenderKind; piece_kind: string | null } | null;
      const shown = (passage: string) =>
        shownPassage(
          f.text,
          passage,
          {
            before: `${at(f.piece_id, f.ordinal - 1)}\n`,
            after: `\n${at(f.piece_id, f.ordinal + 1)}`,
          },
          { numbers: piece === null || priceTableText(piece.kind, piece.piece_kind, f.row_number) },
        );
      return [f.id, shown] as const;
    }),
  );
  const fileOf = new Map(
    must(contract).map((f) => [
      f.id,
      (f.document as { file_name: string } | null)?.file_name ?? null,
    ]),
  );
  for (const e of exchanges) {
    // The question and the model's own words are shown with their amounts masked too.
    e.question = maskAmounts(e.question);
    e.sentences = e.sentences.map((x) => ({
      ...x,
      lead: maskAmounts(x.lead),
      text: "",
      citations: x.citations.map((c): OfferCitation => {
        if ("tender_fragment_id" in c) {
          const shown = show.get(c.tender_fragment_id);
          return { ...c, passage: shown ? shown(c.passage) : "" };
        }
        return fileOf.has(c.fragment_id) ? c : { ...c, passage: "" };
      }),
    }));
  }
  return { exchanges, fileOfFragment: Object.fromEntries(fileOf) };
}

/**
 * The caller's own exchanges with the offer, latest first, or null for an account that does not
 * read the tender file.
 */
export async function readOfferExchanges(db: Db, projectId: string, userId: string, limit = 20) {
  const reads = await db.rpc("reads_tender", { p_project_id: projectId });
  if (reads.error || reads.data !== true) return null;
  const [setting, rows] = await Promise.all([
    db.rpc("tender_model_enabled"),
    db
      .from("tender_assistant_exchange")
      .select(EXCHANGE_COLUMNS)
      .eq("project_id", projectId)
      .eq("asked_by", userId)
      .order("seq", { ascending: false })
      .limit(limit),
  ]);
  return { settingOn: setting.data === true, ...(await showOfferExchanges(db, must(rows))) };
}
