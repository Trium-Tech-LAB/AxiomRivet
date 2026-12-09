import { describe, expect, it } from "vitest";
import { verdictWordsOf } from "@/lib/assessment/verdict-words";

// Invariant 1 on a reply a person validates (audit lot 4): the words found are named, a cited
// passage is quoted source and exempt. Fabricated texts only.
describe("verdict words of a reply", () => {
  const PASSAGE = "Les gaines sont conformes au classement de r\u00e9action au feu M0.";

  it("names the verdict words a person wrote, in either language", () => {
    expect(verdictWordsOf("Le r\u00e9seau est conforme au CCTP.", [])).toEqual(["conforme"]);
    expect(verdictWordsOf("The duct complies with the specification.", [])).toEqual(["complies"]);
    expect(verdictWordsOf("Le d\u00e9bit est repris \u00e0 l'article 3.2.", [])).toEqual([]);
  });

  it("exempts a cited passage, and only it", () => {
    expect(verdictWordsOf(`Le CCTP indique : \u00ab ${PASSAGE} \u00bb`, [PASSAGE])).toEqual([]);
    expect(
      verdictWordsOf(`Le CCTP indique : \u00ab ${PASSAGE} \u00bb Le plan est donc conforme.`, [
        PASSAGE,
      ]),
    ).toEqual(["conforme"]);
    // A passage cited but not quoted exempts nothing.
    expect(verdictWordsOf("Les gaines sont conformes.", [PASSAGE])).toEqual(["conforme"]);
    expect(verdictWordsOf("Le plan est conforme.", ["", " "])).toEqual(["conforme"]);
  });
});
