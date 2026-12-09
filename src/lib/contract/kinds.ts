/** Kinds a piece is imported as. Change orders come with R35. */
export const PIECE_KINDS = [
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
] as const;
export type PieceKind = (typeof PIECE_KINDS)[number];

/** The phases cited as what was signed: the only fragments offered as a contract source (R15). */
export const CONTRACT_PHASES = ["contract", "change_order"] as const;

/** The phases a requirement comes from: the contract and the reference texts of R17. */
export const REQUIREMENT_PHASES = [...CONTRACT_PHASES, "reference"] as const;
