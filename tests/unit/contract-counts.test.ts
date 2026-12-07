import { describe, expect, it } from "vitest";
import { countContract, formatContract } from "../../evals/lib/contract-counts";

// R34: the real-sample counts of step 54 (first half). Counts only, no text of the project.

describe("countContract", () => {
  const facts = {
    inForce: [{ piece_kind: "cctp" }, { piece_kind: "ccap" }, { piece_kind: "cctp" }],
    documents: [
      { id: "d-cctp", piece_kind: "cctp" },
      { id: "d-ccap", piece_kind: "ccap" },
      { id: "d-sheet", piece_kind: null },
    ],
    fragments: [
      { id: "f1", document_id: "d-cctp" },
      { id: "f2", document_id: "d-ccap" },
      { id: "f3", document_id: "d-sheet" },
    ],
    comments: 5,
    assessments: [{ id: "a1" }, { id: "a2" }, { id: "a3" }, { id: "a4" }],
    citations: [
      // a1 cites the CCTP and the CCAP: in a CCTP.
      { assessment_id: "a1", fragment_id: "f2" },
      { assessment_id: "a1", fragment_id: "f1" },
      // a2 cites the CCAP only: outside any CCTP.
      { assessment_id: "a2", fragment_id: "f2" },
      // a3 cites a fragment of a document that is not a piece: outside any CCTP.
      { assessment_id: "a3", fragment_id: "f3" },
      // An earlier assessment, no longer current: not counted.
      { assessment_id: "old", fragment_id: "f2" },
    ],
    interfaceVersions: [
      // i1: proposed by the model, then validated by a person.
      { item_id: "i1", seq: 1, origin: "llm", review: "proposed" },
      { item_id: "i1", seq: 4, origin: "human", review: "validated" },
      // i2: proposed by the model, rejected.
      { item_id: "i2", seq: 2, origin: "llm", review: "proposed" },
      { item_id: "i2", seq: 5, origin: "human", review: "rejected" },
      // i3: proposed by the model, not decided yet.
      { item_id: "i3", seq: 3, origin: "llm", review: "proposed" },
      // i4: written by a person.
      { item_id: "i4", seq: 6, origin: "human", review: "validated" },
    ],
  };

  it("counts pieces by kind, and current assessments whose citations miss every CCTP", () => {
    expect(countContract(facts)).toEqual({
      piecesByKind: { cctp: 2, ccap: 1 },
      comments: 5,
      assessed: 4,
      cited: 3,
      citedOutsideCctp: 2,
      interfaces: { items: 4, proposedByModel: 3, validated: 2, rejected: 1, undecided: 1 },
    });
  });

  it("prints counts only, in a stable order, interface items included", () => {
    expect(formatContract(countContract(facts))).toEqual([
      "baseline_in_force: pieces 3, ccap 1, cctp 2",
      "comments: 5, assessed 4, cited 3, cited_outside_cctp 2",
      "interface_items: 4, proposed_by_model 3, validated 2, rejected 1, undecided 1",
    ]);
  });

  it("says an empty project in zeros", () => {
    expect(
      formatContract(
        countContract({
          inForce: [],
          documents: [],
          fragments: [],
          comments: 0,
          assessments: [],
          citations: [],
          interfaceVersions: [],
        }),
      ),
    ).toEqual([
      "baseline_in_force: pieces 0",
      "comments: 0, assessed 0, cited 0, cited_outside_cctp 0",
      "interface_items: 0, proposed_by_model 0, validated 0, rejected 0, undecided 0",
    ]);
  });
});
