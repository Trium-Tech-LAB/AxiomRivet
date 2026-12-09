import { describe, expect, it } from "vitest";
import { classifyTenderFile } from "@/lib/tender/classify";
import { TENDER_PIECE_KINDS } from "@/lib/tender/kinds";
import { TENDER_FILES } from "../fixtures/tender";

// R86: the rules' proposal for a file of the tender file. No model is ever asked.
describe("tender file classification by rules", () => {
  it.each(TENDER_FILES.map((f) => [f.path, f] as const))("%s", (path, expected) => {
    const proposal = classifyTenderFile(path, "", [{ id: "wp-cvc", code: "CVC" }]);
    expect(proposal.kind).toBe(expected.kind);
    expect(proposal.pieceKind).toBe(expected.pieceKind);
    expect(proposal.index).toBe(expected.index);
  });

  it("proposes only a piece kind the tender file accepts, an equipment schedule included", () => {
    const proposal = classifyTenderFile("Tableau des equipements CVC.xlsx", "", []);
    expect(proposal.kind).toBe("tender_document");
    expect(proposal.pieceKind).toBe("equipment_schedule");
    expect(TENDER_PIECE_KINDS).toContain(proposal.pieceKind);
  });

  it("links the work package named in the file name", () => {
    const packages = [
      { id: "wp-cvc", code: "CVC" },
      { id: "wp-plb", code: "PLB" },
    ];
    expect(classifyTenderFile("Etude de prix CVC.xlsx", "", packages).workPackageIds).toEqual([
      "wp-cvc",
    ]);
  });

  it("a quote of a subcontractor is one wherever the word comes in the name", () => {
    expect(classifyTenderFile("Devis sous-traitant.pdf", "", []).kind).toBe("subcontractor_quote");
    expect(classifyTenderFile("Sous-traitance - devis.pdf", "", []).kind).toBe(
      "subcontractor_quote",
    );
    expect(classifyTenderFile("Devis fabricant.pdf", "", []).kind).toBe("supplier_quote");
  });

  it("a priced DPGF is a pricing study, a bare one a tender document", () => {
    expect(classifyTenderFile("DPGF chiffré lot 03.xlsx", "", [])).toMatchObject({
      kind: "pricing_study",
      pieceKind: null,
    });
    expect(classifyTenderFile("DPGF lot 03.xlsx", "", [])).toMatchObject({
      kind: "tender_document",
      pieceKind: "dpgf",
    });
  });

  it("reads the first page when the name says nothing", () => {
    expect(classifyTenderFile("scan-0042.pdf", "DEVIS N° FAB-1 Validité de l'offre", []).kind).toBe(
      "supplier_quote",
    );
    expect(classifyTenderFile("document.docx", "MÉMOIRE TECHNIQUE du lot", []).kind).toBe(
      "technical_memo",
    );
  });

  it("leaves open what the rules cannot tell", () => {
    expect(classifyTenderFile("divers.pdf", "Bonjour", [])).toMatchObject({
      kind: null,
      pieceKind: null,
    });
  });
});
