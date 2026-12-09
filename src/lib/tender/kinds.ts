// R86: the tender file (the file an offer was priced from), kept apart from the contract baseline.
import type { PieceKind } from "../contract/kinds";

/** What a tender piece is. `tender_document`: a piece of the tender documents as priced. */
export const TENDER_KINDS = [
  "tender_document",
  "pricing_study",
  "takeoff",
  "supplier_quote",
  "subcontractor_quote",
  "technical_memo",
  "consultation_qa",
  "offer_letter",
  "other",
] as const;
export type TenderKind = (typeof TENDER_KINDS)[number];

/**
 * How much of a fragment a call of the offer items proposal sends (R90), as for a requirement
 * proposal. Here, apart from the prompt, so that what shows a sent fragment (the audit of R90b)
 * imports nothing that reaches the model.
 */
export const SENT_FRAGMENT_CHARS = 6000;

/** Recorded by a person, never proposed: kept by the contractor, or handed to the client. */
export const TENDER_STANDINGS = ["internal", "submitted"] as const;
export type TenderStanding = (typeof TENDER_STANDINGS)[number];

/**
 * What the price cell of a row holds, never its value: a digit (zero included), nothing, a
 * mention without a digit ("PM", "inclus"), or something that cannot be read (a formula without
 * a stored result, an error).
 */
export const PRICE_STATES = ["filled", "empty", "mention", "unread"] as const;
export type PriceState = (typeof PRICE_STATES)[number];

/** The kinds of contract piece a tender document may be: what R8 imports. */
export const TENDER_PIECE_KINDS = [
  "cctp",
  "ccap",
  "dpgf",
  "drawing",
  "schedule",
  "equipment_schedule",
  "technical_note",
  "meeting_minutes",
  "document_list",
  "other",
] as const satisfies readonly PieceKind[];
export type TenderPieceKind = (typeof TENDER_PIECE_KINDS)[number];

/** R90: what an item of the offer assumptions register is. */
export const TENDER_ITEM_KINDS = [
  "assumption",
  "exclusion",
  "reserve",
  "variant",
  "option",
  "supplier_condition",
] as const;
export type TenderItemKind = (typeof TENDER_ITEM_KINDS)[number];

/** R91: the kinds of a tender piece that are a quote, whose priced equipment is compared. */
export const QUOTE_KINDS = ["supplier_quote", "subcontractor_quote"] as const;

/**
 * R91: the version of the prompt a quote is read under, the version of the feature
 * `tender_priced_equipment` in the validation catalog. Here, not in the prompt's module: the
 * register and the audit name it without holding a prompt.
 */
export const PRICED_EQUIPMENT_PROMPT_VERSION = "pricedequipment-1";

/**
 * R92b: the version of the assistant's pipeline when a question includes the offer, the version
 * of the feature `tender_assistant` in the validation catalog. Here, not in the prompt's module:
 * the screen and the audit name it without holding a prompt.
 */
export const OFFER_ASSISTANT_VERSION = "assistantoffer-1";

/** R92b: the most passages of the offer one question sends, beside the contract's eight. */
export const MAX_OFFER_PASSAGES = 4;

/**
 * R92b: a fragment of a price table read as text (a pricing study or a take-off that is not a
 * mapped row, a priced DPGF of the tender documents): its amounts carry no sign, so wherever such
 * a fragment is sent or shown with the assistant, every number of it is masked.
 */
export const priceTableText = (
  kind: TenderKind,
  pieceKind: string | null,
  rowNumber: number | null,
) =>
  rowNumber === null &&
  (kind === "pricing_study" ||
    kind === "takeoff" ||
    (kind === "tender_document" && pieceKind === "dpgf"));

/** The deployment's setting is off: no prompt holds a character of a tender piece (R90, R91). */
export class TenderTextWithheld extends Error {}
