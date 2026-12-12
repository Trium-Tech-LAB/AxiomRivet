// The contradiction set of the retrieval bench (evals/RETRIEVAL.md, section 11): its mechanical
// check passes on the committed set and rejects what its rules name; and the piece cap of the
// merged list the assistant sends with reverse questions (fuseById).
import { describe, expect, it } from "vitest";
import { fuseById } from "@/lib/search/reformulation.server";
import { contradictionRejects } from "../../evals/lib/retrieval/contradictions-check";
import { CORPUS, ITEMS, STRATA } from "../../evals/retrieval/contradictions/set";

describe("the contradiction set's check", () => {
  it("passes on the committed set, with the stated counts", () => {
    expect(contradictionRejects()).toEqual([]);
    expect(ITEMS).toHaveLength(Object.values(STRATA).reduce((a, b) => a + b, 0));
  });

  it("rejects a passage found in no line, in another piece or in two lines", () => {
    const first = ITEMS[0];
    if (!first) throw new Error("empty set");
    const side = first.groups[1]?.[0];
    if (!side) throw new Error("no second side");
    const changed = (passage: string, piece = side.piece) => [
      { ...first, groups: [first.groups[0] ?? [], [{ piece, passage }]] },
      ...ITEMS.slice(1),
    ];
    const rules = (items: typeof ITEMS) =>
      contradictionRejects(items)
        .filter((r) => r.id === first.id)
        .map((r) => r.rule);
    expect(rules(changed("Une phrase qui ne figure nulle part dans les pièces."))).toContain(
      "passage",
    );
    expect(rules(changed(side.passage, "cctp"))).toContain("passage");
    // A short common text sits in many lines.
    expect(rules(changed("de la"))).toContain("passage");
  });

  it("rejects a contradiction whose later side is in the CCTP, and a verdict asked", () => {
    const item = ITEMS.find((i) => i.stratum === "minute");
    const cctpLine = CORPUS.find((p) => p.kind === "cctp")?.sections.find((s) => s.body.length > 0)
      ?.body[0];
    if (!item || !cctpLine) throw new Error("no minute item or CCTP line");
    const items = ITEMS.map((i) =>
      i.id === item.id
        ? {
            ...i,
            question: "Ce choix est-il conforme au marché des travaux en cours ?",
            groups: [i.groups[0] ?? [], [{ piece: "cctp", passage: cctpLine }]],
          }
        : i,
    );
    const rules = contradictionRejects(items)
      .filter((r) => r.id === item.id)
      .map((r) => `${r.rule}`);
    expect(rules).toContain("groups");
    expect(rules).toContain("question");
  });
});

describe("the piece cap of the merged list (fuseById)", () => {
  type Row = { id: string; piece: string };
  const row = (id: string): Row => ({ id, piece: id.slice(0, 1) });
  const perGroup = { group: (r: Row) => r.piece, cap: 5 };

  it("keeps at most five rows of one piece while another piece has rows", () => {
    const question = ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "b1"].map(row);
    const variant = ["a8", "a9", "a1", "a2", "c1", "a3", "a4", "a5"].map(row);
    const fused = fuseById([question, variant, variant], (r) => r.id, 8, perGroup);
    expect(fused).toHaveLength(8);
    // Five of piece a, then the two other pieces' rows, then the last place back to piece a.
    expect(fused.map((r) => r.id)).toEqual(expect.arrayContaining(["b1", "c1"]));
    expect(fused.filter((r) => r.piece === "a")).toHaveLength(6);
    // Without the cap, the variants that agree push the other pieces out.
    const plain = fuseById([question, variant, variant], (r) => r.id, 8);
    expect(plain.map((r) => r.id)).not.toContain("b1");
  });

  it("fills the places with one piece's rows when no other piece has any", () => {
    const only = ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9"].map(row);
    expect(fuseById([only, only], (r) => r.id, 8, perGroup)).toHaveLength(8);
  });

  it("keeps the question's first half-limit hits, the cap counting them", () => {
    const question = ["a1", "a2", "a3", "a4", "b1", "b2"].map(row);
    const variant = ["a5", "a6", "a7", "a8", "a9", "b3"].map(row);
    const fused = fuseById([question, variant, variant, variant], (r) => r.id, 8, perGroup).map(
      (r) => r.id,
    );
    expect(fused).toEqual(expect.arrayContaining(["a1", "a2", "a3", "a4"]));
    expect(fused.filter((id) => id.startsWith("a"))).toHaveLength(5);
  });
});
