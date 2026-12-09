import type { MessageKey } from "@/i18n";

/**
 * The reasons `checks_as_of` derives at read, by the literal the database returns: shown
 * from the catalogs. A recorded reason (a value replaced, a change order, a note revised) names
 * its object and is shown as recorded.
 */
const DERIVED_REASONS: Record<string, MessageKey> = {
  "the rule was revised since this result": "checks.reasons.ruleRevised",
  "requirement version in force changed": "checks.reasons.requirementVersionChanged",
  "the requirement is a fire safety one since this result": "checks.reasons.fireSafetySince",
};

/** A revalidation reason as shown: translated when it is a derived one, as recorded otherwise. */
export function revalidationReason(
  t: (key: MessageKey) => string,
  reason: string | null | undefined,
): string {
  if (!reason) return "";
  const key = DERIVED_REASONS[reason];
  return key ? t(key) : reason;
}
