import type { MessageKey, useT } from "@/i18n";
import type { Database } from "@/lib/database.types";

type CheckRule = Database["public"]["Enums"]["check_rule"];

/**
 * A rule's or a feature's name as people read it, never its internal key: a rule's label from the
 * checks catalog, a feature's from the validations screen, then its version when it has one.
 */
export function subjectLabel(
  t: ReturnType<typeof useT>,
  kind: string,
  key: string,
  version?: number | null,
) {
  const name =
    kind === "rule"
      ? t(`checks.rules.${key as CheckRule}`)
      : t(`validations.features.${key}` as MessageKey);
  return version == null ? name : t("validations.versioned", { name, version });
}
