import { describe, expect, it } from "vitest";
import { catalogs } from "@/i18n";
import { bannedVerdictWords, findBannedWords } from "@/i18n/banned-words";
import { featureIndicative } from "@/lib/validation/features";

describe("a model proposal's label", () => {
  const validated = new Set(["assessment/5"]);

  it("is indicative unless its prompt version's number is a validated feature version", () => {
    expect(featureIndicative(validated, "assessment", "assess-5")).toBe(false);
    expect(featureIndicative(validated, "assessment", "assess-4")).toBe(true);
    expect(featureIndicative(validated, "requirement_proposal", "requirement-5")).toBe(true);
  });

  it("is indicative when the prompt version has no number (fail-safe)", () => {
    for (const version of [null, "", "replay", "assess-", "assess-5x", "5"])
      expect(featureIndicative(validated, "assessment", version)).toBe(true);
  });
});

describe("the labels of R5a", () => {
  it("are the maintainer's words in both catalogs", () => {
    expect(catalogs.en.validation.ruleIndicative).toBe("Rule not validated: indicative result");
    expect(catalogs.fr.validation.ruleIndicative).toBe(
      "R\u00e8gle non valid\u00e9e : r\u00e9sultat indicatif",
    );
  });

  it("state nothing that sounds like a verdict, the fire safety statement included", () => {
    for (const catalog of Object.values(catalogs))
      expect(
        findBannedWords(
          JSON.stringify([
            catalog.validation,
            catalog.feedback,
            catalog.bug,
            catalog.feedbackAdmin,
          ]),
          [bannedVerdictWords],
        ),
      ).toEqual([]);
  });
});
