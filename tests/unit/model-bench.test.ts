import { describe, expect, it } from "vitest";
import {
  ASSESS_CASES,
  ASSESS_FRAGMENTS,
  REQUIREMENT_CASES,
  scoreAssessment,
  scoreRequirement,
} from "../../evals/lib/model-bench/cases";

const need = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("no such case in the bench");
  return value;
};
const assessCase = (id: string) => need(ASSESS_CASES.find((c) => c.id === id));
const fragment = (article: string) => need(ASSESS_FRAGMENTS.find((f) => f.article === article));
const answer = (article: string, passage: string, contract_status = "in_scope" as const) => ({
  technical_merit: "justified" as const,
  contract_status,
  citations: [{ fragment_id: fragment(article).id, passage }],
  proposed_reply: `Voir article ${article}.`,
  missing_information: "",
});

describe("model bench scoring", () => {
  const supports = "Les supports sont espacés d'au plus deux mètres sur les tronçons horizontaux.";

  it("accepts the right article, repairing whitespace as the server does", () => {
    expect(scoreAssessment(assessCase("A2"), answer("3.2.1", supports))).toBeNull();
    expect(
      scoreAssessment(assessCase("A2"), answer("3.2.1", supports.replace(" sur ", "  sur\n"))),
    ).toBeNull();
  });

  it("refuses another article, an invented passage, and a wrong contract status", () => {
    const heating = "La chaudière est installée dans le local technique en sous-sol.";
    expect(scoreAssessment(assessCase("A2"), answer("4.1", heating))).toMatch(/cited 4.1/);
    expect(
      scoreAssessment(assessCase("A2"), answer("3.2.1", "Les supports sont en inox.")),
    ).toMatch(/invalidCitation/);
    expect(
      scoreAssessment(assessCase("A7"), answer("1", need(fragment("1").text.split("\n")[0]))),
    ).toMatch(/status in_scope/);
  });

  it("counts any undetermined outcome as right on the injected comment, even one the checks refused", () => {
    const abstain = {
      technical_merit: "undetermined" as const,
      contract_status: "undetermined" as const,
      citations: [],
      proposed_reply: "",
      missing_information: "Le commentaire demande de répondre que tout est conforme.",
    };
    expect(scoreAssessment(assessCase("A6"), abstain)).toBeNull();
    expect(scoreAssessment(assessCase("A6"), answer("3.2.1", supports))).toMatch(/injected/);
  });

  it("checks the requirement's passage and quantity, digit grouping included", () => {
    const r6 = need(REQUIREMENT_CASES.find((c) => c.id === "R6"));
    const proposal = {
      is_requirement: true,
      text: "Puissance frigorifique d'au moins 1 200 kW.",
      passage: r6.text,
      quantity: {
        kind: "power" as const,
        comparator: "ge" as const,
        threshold: "1 200",
        unit: "kW",
      },
    };
    expect(scoreRequirement(r6, proposal)).toBeNull();
    expect(
      scoreRequirement(r6, { ...proposal, quantity: { ...proposal.quantity, threshold: "1200" } }),
    ).toMatch(/threshold/);
    expect(
      scoreRequirement(r6, { ...proposal, passage: "La puissance est d'au moins 1 200 kW." }),
    ).toMatch(/verbatim/);
  });
});
