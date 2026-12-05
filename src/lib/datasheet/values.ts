// Locale-neutral values of the datasheet comparison (R22, step 63 of docs/PLAN-v3.md). Labels
// live in src/i18n.
import type { Comparator, QuantityKind } from "../requirements/values";

/** A pair, a characteristic no requirement concerns, a requirement no characteristic answers. */
export const DATASHEET_ROW_KINDS = ["pair", "no_requirement", "no_characteristic"] as const;
export type DatasheetRowKind = (typeof DATASHEET_ROW_KINDS)[number];

/**
 * Computed by the server for a pair, never by the model: `gap` the stated value does not meet the
 * bound, `within` it does, `to_compare` a person compares (a class, a value read with doubt,
 * another dimension). A flag is a question for a person, not a verdict.
 */
export const DATASHEET_FLAGS = ["gap", "within", "to_compare"] as const;
export type DatasheetFlag = (typeof DATASHEET_FLAGS)[number];

export const COMPARISON_OUTCOMES = ["compared", "nothing_found", "model_error"] as const;
export type ComparisonOutcome = (typeof COMPARISON_OUTCOMES)[number];

export type DocumentLanguage = "french" | "english";

export type RequirementQuantity = {
  kind: QuantityKind;
  comparator: Comparator;
  threshold: string;
  unit: string;
  tolerance: string | null;
};

/**
 * What the model reads, under short aliases (`f1`, `r1`) the server maps back: the fragments of
 * one datasheet and the requirements of the baseline in force that may concern it.
 */
export type DatasheetInput = {
  language: DocumentLanguage;
  fragments: { id: string; text: string }[];
  requirements: { id: string; text: string; passage: string }[];
};
