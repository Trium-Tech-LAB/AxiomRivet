// Stored identifiers of the assistant (R43); their labels live in the catalogs.

/** The passages one question may send, and the most a search returns. */
export const MAX_PASSAGES = 8;
/**
 * With the reverse questions or the search option `piece_cap`, at most this many of the passages
 * sent come from one piece while another piece has a passage to send (the search's limit less
 * three, as assistant_search computes it: migrations 20270211101100 and 20270211101300).
 */
export const PIECE_CAP = MAX_PASSAGES - 3;
/** The pipeline's release: its prompt, its guards and its search. */
export const ASSISTANT_VERSION = "assistant-1";
/** The longest question the screen takes. */
export const MAX_QUESTION_CHARS = 2000;

export const EXCHANGE_STATUSES = ["answered", "not_found", "error"] as const;
export type ExchangeStatus = (typeof EXCHANGE_STATUSES)[number];

/** Why the server removed a sentence of the model's answer. */
export const REMOVAL_REASONS = [
  "no_citation",
  "invalid_citation",
  "verdict_word",
  "unsupported_number",
  "unsupported_reference",
  "empty",
] as const;
export type RemovalReason = (typeof REMOVAL_REASONS)[number];

/** Phases a question may be filtered on: every phase but reference texts (R43, O3). */
export const ASSISTANT_PHASES = [
  "contract",
  "change_order",
  "execution",
  "review",
  "site_meeting",
] as const;
export type AssistantPhase = (typeof ASSISTANT_PHASES)[number];

/** What is shown beside a citation (step 46): phase, piece, number, revision and date. */
export type CitationLabels = {
  phase: string;
  piece: string;
  number: string | null;
  revision: string | null;
  date: string | null;
};

export type StoredCitation = { fragment_id: string; passage: string; labels: CitationLabels };
export type StoredSentence = { lead: string; text: string; citations: StoredCitation[] };
export type StoredRemoval = { reason: RemovalReason; pointed: boolean };
export type StoredContradiction = {
  kind: "contradiction" | "differing";
  a: [number, number];
  b: [number, number];
  precedence: string[] | null;
};
