import { describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { revalidationReason } from "@/lib/checks/revalidation";

describe("a revalidation reason as shown", () => {
  it("translates the reasons derived at read, and keeps a recorded one as recorded", () => {
    for (const locale of ["en", "fr"] as const) {
      const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
      expect(revalidationReason(t, "the rule was revised since this result")).toBe(
        t("checks.reasons.ruleRevised"),
      );
      expect(revalidationReason(t, "requirement version in force changed")).toBe(
        t("checks.reasons.requirementVersionChanged"),
      );
      expect(revalidationReason(t, "value of flow replaced: 450 m3/h")).toBe(
        "value of flow replaced: 450 m3/h",
      );
      expect(revalidationReason(t, null)).toBe("");
    }
    expect(translate("fr", "checks.reasons.ruleRevised")).not.toBe(
      translate("en", "checks.reasons.ruleRevised"),
    );
  });
});
