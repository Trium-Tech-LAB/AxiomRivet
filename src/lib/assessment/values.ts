import type { MessageKey } from "@/i18n";
import { en } from "@/i18n/en";

/** Stored identifiers of the two axes (docs/PRD.md); labels live in the catalogs. */
export const TECHNICAL_MERIT = [
  "justified",
  "partially_justified",
  "unjustified",
  "undetermined",
] as const;
export const CONTRACT_STATUS = [
  "in_scope",
  "potentially_out_of_scope",
  "disputed",
  "undetermined",
] as const;

/**
 * The catalog label of a stored reason, or the raw identifier when the catalog has none (an
 * older row, a later version): rendering a reason never throws.
 */
export const reasonLabel = (t: (key: MessageKey) => string, reason: string) =>
  Object.hasOwn(en.review.reasons, reason) ? t(`review.reasons.${reason}` as MessageKey) : reason;
