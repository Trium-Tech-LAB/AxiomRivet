/** Kinds a piece is imported as. Change orders come with R35. */
export const PIECE_KINDS = [
  "cctp",
  "ccap",
  "dpgf",
  "drawing",
  "schedule",
  "technical_note",
  "meeting_minutes",
  "document_list",
  "other",
] as const;
export type PieceKind = (typeof PIECE_KINDS)[number];

/** The phases cited as what was signed: the only fragments offered as a contract source (R15). */
export const CONTRACT_PHASES = ["contract", "change_order"] as const;
