import { describe, expect, it } from "vitest";
import {
  attachReplies,
  contentWords,
  linkEvidence,
  numberingOf,
  proposeLinks,
  type Remark,
} from "@/lib/chains/threads";
import { CHAIN_FIXTURE } from "../fixtures/chains";

const remarksOf = (index: number): Remark[] =>
  (CHAIN_FIXTURE.returns[index]?.remarks ?? []).map((r) => ({
    id: r.id,
    page: r.page,
    rect: [...r.rect],
    text: r.text,
  }));
const pair = (p: { fromId: string; toId: string }) => [p.fromId, p.toId];

describe("proposeLinks on the fabricated chain", () => {
  const all = [
    ...proposeLinks(remarksOf(0), remarksOf(1)),
    ...proposeLinks(remarksOf(1), remarksOf(2)),
  ];

  it("proposes exactly the expected thread links, the reworded and moved one included", () => {
    expect(all.map(pair)).toEqual(CHAIN_FIXTURE.expectedThreadLinks.map((l) => [...l]));
  });

  it("links neither decoy, although each sits beside a remark of the previous return", () => {
    for (const [from, to] of CHAIN_FIXTURE.decoys) {
      expect(all.map(pair)).not.toContainEqual([from, to]);
      const a = remarksOf(0).find((r) => r.id === from);
      const b = remarksOf(1).find((r) => r.id === to);
      if (!a || !b) throw new Error("decoy missing from the fixture");
      const evidence = linkEvidence(a, b);
      // Close position on the same page: the evidence a position-only rule would have used.
      expect(evidence.samePage).toBe(true);
      expect(evidence.distance).toBeLessThan(30);
      expect(evidence.similarity).toBe(0);
    }
  });

  it("shows its evidence and a score with every proposal", () => {
    const [first] = all;
    expect(first?.evidence).toMatchObject({
      samePage: true,
      sharedWords: expect.arrayContaining(["clapet"]),
    });
    expect(first?.score).toBeGreaterThan(0);
    expect(first?.score).toBeLessThanOrEqual(1);
  });

  it("leaves the dropped and the answered remarks without a link", () => {
    const linked = new Set(all.map((p) => p.fromId));
    for (const id of CHAIN_FIXTURE.notRaisedAgain) expect(linked.has(id)).toBe(false);
  });

  it("keeps each remark in at most one proposal", () => {
    const a: Remark = { id: "a", page: 1, rect: null, text: "Clapet coupe-feu manquant" };
    const b1: Remark = {
      id: "b1",
      page: 1,
      rect: null,
      text: "Clapet coupe-feu toujours manquant",
    };
    const b2: Remark = { id: "b2", page: 1, rect: null, text: "Clapet coupe-feu manquant ici" };
    expect(proposeLinks([a], [b1, b2])).toHaveLength(1);
  });
});

describe("attachReplies on the fabricated reply sheet", () => {
  const replies = [
    { id: "row2", reference: "3", remarkText: null },
    {
      id: "row3",
      reference: null,
      remarkText: "Pr\u00e9voir un clapet coupe-feu au droit de la travers\u00e9e du mur CF 2h",
    },
  ];

  it("attaches a reply by its reference and proposes the other by similarity", () => {
    const attached = attachReplies(replies, remarksOf(0));
    expect(attached.map((a) => [a.replyId, a.commentId, a.method])).toEqual([
      ["row2", "A3", "reference"],
      ["row3", "A1", "similarity"],
    ]);
  });

  it("attaches nothing for a reference that names no remark or several", () => {
    const twice: Remark[] = [
      { id: "x", page: 1, rect: null, text: "3. Premier" },
      { id: "y", page: 1, rect: null, text: "3) Second" },
    ];
    expect(attachReplies([{ id: "r", reference: "3", remarkText: null }], twice)).toEqual([]);
    expect(attachReplies([{ id: "r", reference: "9", remarkText: null }], remarksOf(0))).toEqual(
      [],
    );
  });
});

describe("text helpers", () => {
  it.each([
    ["1. Texte", "1"],
    ["12) Texte", "12"],
    ["R3 - Texte", "3"],
    ["n° 4 : Texte", "4"],
    ["Texte sans num\u00e9ro", null],
    ["2.5 m de hauteur", null],
  ])("numberingOf(%j) is %j", (text, mark) => {
    expect(numberingOf(text)).toBe(mark);
  });

  it("folds diacritics and drops numbering and short words", () => {
    expect([...contentWords("1. Le r\u00e9seau d'eau glac\u00e9e")]).toEqual([
      "reseau",
      "eau",
      "glacee",
    ]);
  });
});
