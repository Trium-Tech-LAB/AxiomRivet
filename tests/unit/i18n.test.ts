import { describe, expect, it } from "vitest";
import { catalogs, negotiateLocale, translate } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";

function keys(node: unknown, prefix = ""): string[] {
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    typeof v === "string" ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
  );
}

describe("locale negotiation", () => {
  it("prefers a supported cookie", () => {
    expect(negotiateLocale("fr", "en-US,en;q=0.9")).toBe("fr");
  });
  it("ignores an unsupported cookie and reads Accept-Language by quality", () => {
    expect(negotiateLocale("de", "de-DE,fr;q=0.8,en;q=0.5")).toBe("fr");
  });
  it("falls back to English", () => {
    expect(negotiateLocale(undefined, "de-DE,es;q=0.5")).toBe("en");
    expect(negotiateLocale(undefined, undefined)).toBe("en");
  });
});

describe("catalogs", () => {
  it("have the same keys as the English source of truth", () => {
    const reference = keys(catalogs.en).sort();
    for (const catalog of Object.values(catalogs)) expect(keys(catalog).sort()).toEqual(reference);
  });
  it("translate a dotted key with placeholders", () => {
    expect(translate("en", "app.name")).toBe("AxiomRivet");
  });
});

describe("banned verdict words", () => {
  // Maintainer decision owed (docs/reviews/test-audit-v0.md, finding 9): whether a paraphrased
  // verdict is in scope of invariant 1. If it is, this test is to be replaced, not weakened.
  it.each(["respecte le CCTP", "meets the specification", "est en accord avec le CCTP"])(
    "pins current behaviour: paraphrased verdict %j is not banned (decision owed, audit finding 9)",
    (text) => {
      expect(findBannedWords(text)).toEqual([]);
    },
  );
});

// Decision D4 (R37): "closed" is a status a person records, so no word list bans it any more. The
// signals the tool computes keep labels that state what was observed (a rule of design, reviewed
// with the catalog); the verdict words stay banned on the chain and follow-up screens.
describe("chain and follow-up screens: no verdict word", () => {
  const leaves = (node: unknown): string[] =>
    Object.values(node as Record<string, unknown>).flatMap((v) =>
      typeof v === "string" ? [v] : leaves(v),
    );

  it.each(Object.entries(catalogs))("has none in the chains section of %s", (_locale, catalog) => {
    const texts = leaves(catalog.chains);
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) expect(findBannedWords(text)).toEqual([]);
  });

  it.each(Object.entries(catalogs))(
    "has none in the follow-up section and export headers of %s",
    (_locale, catalog) => {
      const texts = [...leaves(catalog.followUp), ...leaves(catalog.export.headers)];
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) expect(findBannedWords(text)).toEqual([]);
    },
  );

  it.each(Object.entries(catalogs))(
    "has none in the remarks-across-indices section of %s (R37a)",
    (_locale, catalog) => {
      const texts = leaves(catalog.across);
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) expect(findBannedWords(text)).toEqual([]);
    },
  );

  it.each(Object.entries(catalogs))(
    "has none in the recurring remarks and checklist sections of %s (R37b)",
    (_locale, catalog) => {
      const texts = [...leaves(catalog.recurring), ...leaves(catalog.entryChecklist)];
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) expect(findBannedWords(text)).toEqual([]);
    },
  );
});

// The public landing page explains the tool before sign-in: it states limits, never a verdict.
describe("landing page: no verdict word", () => {
  const leaves = (node: unknown): string[] =>
    Object.values(node as Record<string, unknown>).flatMap((v) =>
      typeof v === "string" ? [v] : leaves(v),
    );

  it.each(Object.entries(catalogs))("has none in the home section of %s", (_locale, catalog) => {
    const texts = leaves(catalog.home);
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) expect(findBannedWords(text)).toEqual([]);
  });
});
