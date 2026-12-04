import { describe, expect, it } from "vitest";
import { citesSeveralPieces } from "@/lib/contract/precedence";

describe("order of precedence beside a proposal", () => {
  const pieces: Record<string, string> = { f1: "cctp", f2: "cctp", f3: "dpgf" };
  const documentOf = (id: string) => pieces[id];

  it("applies when two pieces are cited with different passages", () => {
    const citations = [
      { fragment_id: "f1", passage: "12 clapets" },
      { fragment_id: "f3", passage: "Clapet — 10 u" },
    ];
    expect(citesSeveralPieces(citations, documentOf)).toBe(true);
  });

  it("does not apply to passages of one piece, or to the same passage", () => {
    const onePiece = [
      { fragment_id: "f1", passage: "a" },
      { fragment_id: "f2", passage: "b" },
    ];
    const samePassage = [
      { fragment_id: "f1", passage: "a" },
      { fragment_id: "f3", passage: "a" },
    ];
    expect(citesSeveralPieces(onePiece, documentOf)).toBe(false);
    expect(citesSeveralPieces(samePassage, documentOf)).toBe(false);
  });
});
