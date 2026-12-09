import { describe, expect, it } from "vitest";
import { BESIDE_LIMIT, contractKeys, matchAll, shares } from "@/lib/tender/beside";

// R92: what of the offer stands beside a contract side, by article number or equipment tag.

describe("the keys of a contract side", () => {
  it("reads the article numbers, written or opening the text, and the tags it names", () => {
    const keys = contractKeys(
      [
        { article: "03.2.", text: "Gaines principales" },
        { article: null, text: "Art. 5.1 - La centrale CTA-01 est raccordée au VEX 02." },
        { article: null, text: "Sans numéro, nomme CTA-010 et CTA01B." },
      ],
      ["CTA-01", "VEX-02", "VED-01", "CTA-10"],
    );
    expect([...keys.articles].sort()).toEqual(["3.2", "5.1"]);
    expect(keys.tags).toEqual(["CTA-01", "VEX-02"]);
  });
});

describe("what the offer shares", () => {
  const keys = { articles: new Set(["3.2"]), tags: ["CTA-01"] };

  it("matches an article, a tag named in the text, or the tag of an item", () => {
    expect(shares(keys, { article: "3.2", text: "Gaine" })).toEqual({
      articles: ["3.2"],
      tags: [],
    });
    expect(shares(keys, { article: null, text: "3.2 Gaine, pour la CTA 01" })).toEqual({
      articles: ["3.2"],
      tags: ["CTA-01"],
    });
    expect(shares(keys, { article: null, text: "Rien", tag: "cta-01" })).toEqual({
      articles: [],
      tags: ["CTA-01"],
    });
  });

  it("does not take a finer or coarser article, nor a longer code, for the same", () => {
    expect(shares(keys, { article: "3.2.1", text: "Gaine" })).toBeNull();
    expect(shares(keys, { article: "3", text: "Ventilation" })).toBeNull();
    expect(shares(keys, { article: null, text: "La CTA-011 et la XCTA-01" })).toBeNull();
  });

  it("cuts a list at the limit and counts all", () => {
    const many = Array.from({ length: BESIDE_LIMIT + 3 }, (_, i) => ({
      article: "3.2",
      text: `Ligne ${i}`,
    }));
    const { shown, total } = matchAll(keys, many);
    expect(shown).toHaveLength(BESIDE_LIMIT);
    expect(total).toBe(BESIDE_LIMIT + 3);
  });
});
