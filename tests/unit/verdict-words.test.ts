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

  // Fabricated passages. Only a quotation of a cited passage is quoted source: the passage's
  // words written as the reply's own, outside quotation marks, are not.
  const EN = "The fire dampers are compliant with the fabricated reference FAB-STD-001.";

  it("refuses a cited passage's verdict word written outside quotation marks", () => {
    expect(
      verdictWordsOf("L'installation est conforme.", ["Le réseau est conforme au lot."]),
    ).toEqual(["conforme"]);
    expect(verdictWordsOf("The installation is compliant.", [EN])).toEqual(["compliant"]);
    // The whole passage, written as the reply's own sentence without quotation marks.
    expect(verdictWordsOf(`${PASSAGE} Rien à ajouter.`, [PASSAGE])).toEqual(["conforme"]);
    expect(verdictWordsOf(`As stated, ${EN}`, [EN])).toEqual(["compliant"]);
  });

  it.each([
    ["guillemets", `« ${PASSAGE} »`, PASSAGE],
    ["straight quotes", `"${EN}"`, EN],
    ["curly double quotes", `“${EN}”`, EN],
    ["curly single quotes", `‘${EN}’`, EN],
    ["low-high quotes", `„${PASSAGE}“`, PASSAGE],
    ["single guillemets", `‹${PASSAGE}›`, PASSAGE],
  ])("exempts a quotation in %s of a cited passage", (_name, quoted, passage) => {
    expect(verdictWordsOf(`The specification states: ${quoted} See article 4.`, [passage])).toEqual(
      [],
    );
  });

  it("exempts a quoted part of a cited passage, never a quotation found in none", () => {
    expect(verdictWordsOf("Le CCTP indique « sont conformes au classement ».", [PASSAGE])).toEqual(
      [],
    );
    expect(verdictWordsOf("Vous écrivez « tout est conforme ».", [PASSAGE])).toEqual(["conforme"]);
    expect(verdictWordsOf('The duct is "compliant".', [])).toEqual(["compliant"]);
  });
});
