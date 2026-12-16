/**
 * R142: the version of the pairing feature (validation subject `deliverable_pairing`), as
 * `featureIndicative` reads it: the search changes, the version changes with it.
 */
export const PAIRING_VERSION = "pairing-1";

/** Passages of a deliverable listed at a time. */
export const PASSAGES_PER_PAGE = 20;

/** A person's decision on a proposed pairing (stored identifiers; labels in the catalogs). */
export type Decision = "confirmed" | "rejected";

/** Why a pairing action was refused (labels in the catalogs). */
export type PairingRefusal = "notDeliverable" | "notFound" | "forbidden" | "failed";

/** A passage of the contract or of a standard, as the panel shows it. */
export type SourcePassage = {
  fragmentId: string;
  side: "contract" | "reference";
  fileName: string;
  pieceKind: string | null;
  article: string | null;
  sectionPath: string[];
  page: number | null;
  sheet: string | null;
  rowNumber: number | null;
  text: string;
};
