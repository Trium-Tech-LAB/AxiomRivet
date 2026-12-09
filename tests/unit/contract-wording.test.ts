import { describe, expect, it } from "vitest";
import { catalogs } from "@/i18n";
import { buildPrompt, SYSTEM_PROMPT } from "@/lib/assessment/prompt";
import { buildRequirementPrompt } from "@/lib/requirements/prompt";

// R8 (step 42): the contract is every piece of the baseline, not only the CCTP. No prompt or catalog
// string names the CCTP or "the specification" as the contract; the piece kind labels are the only
// place the CCTP is named.
const ONLY_CCTP = /\bCCTP\b|specification|cahier des clauses techniques/i;

// R80: the check that sets the CCTP's articles against the DPGF's rows names both piece kinds, one
// beside the other, never the CCTP as the contract. Only these keys, by name.
const PIECE_KIND_PAIRS = new Set([
  "baselineReview.passes.cctp_dpgf",
  // The same pass as a subject of the validation catalog.
  "validations.features.baseline_cctp_dpgf",
  "baselineReview.counts.leafArticles",
  "baselineReview.counts.articlesWithoutNumber",
  "baselineReview.findings.kinds.article_without_row",
  "baselineReview.findings.kinds.row_without_article",
  // R88: the pricing coverage reads the articles of the CCTPs and the rows of the DPGFs in force,
  // and says which of the two a count or a notice is about.
  "tender.coverage.reading.counts.pieces_without_baseline",
  "tender.coverage.reading.counts.leaf_articles",
  "tender.coverage.reading.counts.articles_without_number",
  "tender.coverage.reading.piecesWithoutBaseline.one",
  "tender.coverage.reading.piecesWithoutBaseline.other",
]);

function leaves(node: unknown, prefix = ""): [string, string][] {
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    typeof v === "string"
      ? [[`${prefix}${k}`, v] as [string, string]]
      : leaves(v, `${prefix}${k}.`),
  );
}

describe("contract wording", () => {
  it.each(Object.entries(catalogs))(
    "no %s catalog string says the contract is the CCTP",
    (_, c) => {
      const offending = leaves(c)
        .filter(([key]) => !key.startsWith("pieceKinds.") && !PIECE_KIND_PAIRS.has(key))
        .filter(([, text]) => ONLY_CCTP.test(text));
      expect(offending).toEqual([]);
    },
  );

  it("no prompt says the contract is the CCTP, and each candidate carries its piece kind", () => {
    const assessment = buildPrompt("Préciser la quantité.", [
      {
        id: "f1",
        sectionPath: [],
        article: null,
        page: null,
        text: "Clapet coupe-feu — 12 u",
        pieceKind: "dpgf",
        sheet: "DPGF CVC",
        rowNumber: 5,
      },
    ]);
    const requirement = buildRequirementPrompt({
      text: "Débit 300 m³/h.",
      article: "3.1",
      sectionPath: [],
      pieceKind: "cctp",
    });
    for (const text of [assessment.system, assessment.user, requirement.system, requirement.user])
      expect(text).not.toMatch(/\bCCTP\b|specification/);
    expect(SYSTEM_PROMPT).toContain("contract documents");
    expect(assessment.user).toContain("piece kind: dpgf");
    expect(assessment.user).toContain("sheet: DPGF CVC, row: 5");
    expect(requirement.user).toContain('piece kind "cctp"');
  });
});
