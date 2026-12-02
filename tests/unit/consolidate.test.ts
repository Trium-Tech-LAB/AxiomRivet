import { describe, expect, it } from "vitest";
import { assessmentRuns, consolidate } from "@/lib/assessment/assess.server";
import type { AssessmentDecision } from "@/lib/assessment/verify";

const A = { fragment_id: "f1", passage: "Les gaines sont en tole galvanisee de classe B." };
const B = { fragment_id: "f2", passage: "La CTA assure un debit de 4000 m3/h en marche nominale." };

const run = (
  technicalMerit: AssessmentDecision["technicalMerit"],
  contractStatus: AssessmentDecision["contractStatus"],
  citations = [A],
  reason: string | null = null,
  proposedReply = "Voir l'article 3.",
) => ({
  decision: {
    technicalMerit,
    contractStatus,
    citations,
    proposedReply,
    missingInformation: null,
    undeterminedReason: reason,
  },
  reason,
});

describe("consolidate", () => {
  it("keeps both axes and the citations when the three runs agree", () => {
    const kept = consolidate([
      run("justified", "in_scope"),
      run("justified", "in_scope", [A, B]),
      run("justified", "in_scope"),
    ]);
    expect(kept.decision).toMatchObject({
      technicalMerit: "justified",
      contractStatus: "in_scope",
      citations: [A],
    });
    expect(kept.reason).toBeNull();
  });

  it("keeps only the axis every run agrees on", () => {
    const kept = consolidate([
      run("justified", "in_scope"),
      run("justified", "disputed"),
      run("justified", "in_scope"),
    ]);
    expect(kept.decision).toMatchObject({
      technicalMerit: "justified",
      contractStatus: "undetermined",
    });
  });

  it("gives undetermined with reason unstable when no axis is common", () => {
    const kept = consolidate([
      run("justified", "in_scope"),
      run("unjustified", "disputed"),
      run("justified", "in_scope"),
    ]);
    expect(kept.decision).toMatchObject({
      technicalMerit: "undetermined",
      contractStatus: "undetermined",
      citations: [],
    });
    expect(kept.reason).toBe("unstable");
  });

  it("counts a run left undetermined as a disagreement", () => {
    const kept = consolidate([
      run("justified", "in_scope"),
      run("undetermined", "undetermined", [], "modelError"),
      run("justified", "in_scope"),
    ]);
    expect(kept.reason).toBe("unstable");
  });

  it("never keeps an axis without a citation common to every run", () => {
    const kept = consolidate([
      run("justified", "in_scope", [A]),
      run("justified", "in_scope", [B]),
      run("justified", "in_scope", [A]),
    ]);
    expect(kept.decision).toMatchObject({
      technicalMerit: "undetermined",
      contractStatus: "undetermined",
      citations: [],
    });
    expect(kept.reason).toBe("unstable");
  });

  it("keeps the reasons of runs that are all undetermined, as one run would", () => {
    const kept = consolidate([
      run("undetermined", "undetermined", [], "invalidCitation"),
      run("undetermined", "undetermined", [], null),
      run("undetermined", "undetermined", [], "verdictWord,invalidCitation"),
    ]);
    expect(kept.reason).toBe("invalidCitation,verdictWord");
  });

  it("takes the reply of the first run whose citations are all kept", () => {
    const kept = consolidate([
      run("justified", "in_scope", [A, B], null, "first"),
      run("justified", "in_scope", [A], null, "second"),
      run("justified", "in_scope", [A, B], null, "third"),
    ]);
    expect(kept.decision.proposedReply).toBe("second");
  });

  it("returns a single run unchanged", () => {
    const only = run("justified", "in_scope");
    expect(consolidate([only])).toBe(only);
  });
});

describe("assessmentRuns", () => {
  it.each([
    [undefined, 3],
    ["1", 1],
    ["5", 5],
    ["0", 3],
    ["9", 3],
    ["two", 3],
  ])("ASSESSMENT_RUNS=%j gives %j", (value, runs) => {
    expect(assessmentRuns(value === undefined ? {} : { ASSESSMENT_RUNS: value })).toBe(runs);
  });
});
