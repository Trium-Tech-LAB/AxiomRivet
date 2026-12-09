import { describe, expect, it } from "vitest";
import {
  classifyByRules,
  compareIndex,
  dateIn,
  type IntakeRow,
  planIntake,
  words,
} from "@/lib/intake/classify";

// R8 bulk intake: the rules classify a file from its name, then its title block or first page.
// Every name below is fabricated.

const WP = [
  { id: "wp-cvc", code: "CVC" },
  { id: "wp-04", code: "04" },
  { id: "wp-des", code: "DES" },
];

describe("classification rules", () => {
  it.each([
    ["CCTP_lot04_CVC_indB_2026-03.pdf", "cctp", ["wp-cvc", "wp-04"], "B", "2026-03-01"],
    ["DPGF CVC.xlsx", "dpgf", ["wp-cvc"], null, null],
    ["PLN-CVC-R+1-ind C.pdf", "drawing", ["wp-cvc"], "C", null],
    ["CCAP.docx", "ccap", [], null, null],
    ["ccap_marche_20260115.docx", "ccap", [], null, "2026-01-15"],
    ["BPU lot 04.xlsx", "dpgf", ["wp-04"], null, null],
    ["DQE_DES_rev2.xlsx", "dpgf", ["wp-des"], "2", null],
    ["Décomposition du prix global et forfaitaire.pdf", "dpgf", [], null, null],
    ["Planning travaux 15-03-2026.pdf", "schedule", [], null, "2026-03-15"],
    // Audit J1: a list of equipment is not the works planning.
    ["Nomenclature CVC ind A.xlsx", "equipment_schedule", ["wp-cvc"], "A", null],
    ["Tableau des équipements lot 04.xlsx", "equipment_schedule", ["wp-04"], null, null],
    ["Liste des matériels DES.pdf", "equipment_schedule", ["wp-des"], null, null],
    ["Tableau de débits CVC.docx", "equipment_schedule", ["wp-cvc"], null, null],
    ["Equipment schedule.xlsx", "equipment_schedule", [], null, null],
    ["Notice CTA.pdf", "technical_note", [], null, null],
    ["Note de calcul désenfumage indice A.pdf", "technical_note", [], "A", null],
    ["CR réunion 12.pdf", "meeting_minutes", [], null, null],
    ["Liste des plans.pdf", "document_list", [], null, null],
    ["SYN-DES-001_INDA.pdf", "drawing", ["wp-des"], "A", null],
    ["Lot04/Plans/PLN_CVC_SS1_ind_B.pdf", "drawing", ["wp-cvc"], "B", null],
    ["Annexe 1 au CCTP.pdf", "other", [], null, null],
    ["photo chantier.jpg", null, [], null, null],
    ["Index des pièces.pdf", null, [], null, null],
  ])("%s", (name, kind, workPackageIds, index, date) => {
    const proposal = classifyByRules(name, "", WP);
    expect(proposal).toMatchObject({ kind, workPackageIds, index, datedOn: date });
  });

  it("labels an annex with its own name", () => {
    expect(classifyByRules("x/Annexe 2 - Fiches.pdf", "", [])).toMatchObject({
      kind: "other",
      kindLabel: "Annexe 2 - Fiches",
    });
  });

  it("reads the title block when the name says nothing", () => {
    const cases: [string, string][] = [
      ["CAHIER DES CLAUSES TECHNIQUES PARTICULIERES\nLot 04 Indice : C", "cctp"],
      ["Cahier des clauses administratives particulières", "ccap"],
      ["Projet fictif — Niveau R+3 — Echelle 1/100 — Ind. B", "drawing"],
      ["Feuille 1\nN° Désignation Unité Quantité\nDPGF lot CVC", "dpgf"],
    ];
    for (const [text, kind] of cases)
      expect(classifyByRules("document 7.pdf", text, WP).kind, text).toBe(kind);
    expect(classifyByRules("document 7.pdf", cases[0]?.[0] ?? "", WP).index).toBe("C");
  });

  it("prefers the earliest statement of a title block over later mentions", () => {
    const text =
      "CAHIER DES CLAUSES TECHNIQUES PARTICULIERES. Les prix sont ceux du DPGF et du CCAP.";
    expect(classifyByRules("piece.pdf", text, WP).kind).toBe("cctp");
  });

  it("never takes a bare number for a numeric work package", () => {
    expect(classifyByRules("PLN 04 R+1.pdf", "", WP).workPackageIds).toEqual([]);
    expect(classifyByRules("PLN LOT 4.pdf", "", WP).workPackageIds).toEqual(["wp-04"]);
  });

  it("reads dates in three forms and refuses impossible ones", () => {
    expect(dateIn(words("x 2026-02-30"))).toBeNull();
    expect(dateIn(words("x 31/12/2026"))).toBe("2026-12-31");
    expect(dateIn(words("x 20261231"))).toBe("2026-12-31");
  });

  it("orders indices: numbers, then letters", () => {
    expect(["C", "2", "A", "10", "B"].sort(compareIndex)).toEqual(["2", "10", "A", "B", "C"]);
  });
});

describe("intake plan", () => {
  const row = (id: string, path: string, extra: Partial<IntakeRow> = {}): IntakeRow => ({
    id,
    path,
    sha256: id,
    readError: null,
    ...classifyByRules(path, "", []),
    ...extra,
  });

  it("keeps the first of two identical files and proposes the latest index in force", () => {
    const states = planIntake([
      row("b", "PLN-CVC-R+1-ind B.pdf"),
      row("c", "PLN-CVC-R+1-ind C.pdf"),
      row("a", "PLN-CVC-R+2-ind A.pdf"),
      row("ccap", "CCAP.docx"),
      row("copy", "Copie de CCAP.docx", { sha256: "ccap" }),
    ]);
    expect(states.get("b")?.supersededBy).toBe("c");
    expect(states.get("c")?.supersededBy).toBeNull();
    expect(states.get("a")?.supersededBy).toBeNull();
    expect(states.get("copy")?.duplicateOf).toBe("ccap");
    expect(states.get("ccap")?.duplicateOf).toBeNull();
  });

  it("breaks an index tie with the date", () => {
    const states = planIntake([
      row("new", "PLN-CVC-ind B 2026-05.pdf"),
      row("old", "PLN-CVC-ind B 2026-02.pdf"),
    ]);
    expect(states.get("old")?.supersededBy).toBe("new");
  });

  it("lists unreadable and unclassified files; a missing text layer is survived (audit J2)", () => {
    const states = planIntake([
      row("dwg", "dessin.dwg", { readError: "unsupportedFormat" }),
      row("scan", "scan.pdf", { readError: "pdfWithoutText" }),
      row("plan", "PLN-CVC.pdf", { readError: "pdfWithoutText" }),
      row("cctp", "CCTP scanné.pdf", { readError: "pdfWithoutText" }),
      row("misc", "divers.docx"),
    ]);
    // A scan is no longer refused: once a person gives it a kind it is received, flagged as a
    // piece that may not be read. A drawing is never read, so it carries no flag.
    expect([...states].map(([id, s]) => [id, s.problem, s.mayBeUnread])).toEqual([
      ["dwg", "unreadable", false],
      ["scan", "unclassified", true],
      ["plan", null, false],
      ["cctp", null, true],
      ["misc", "unclassified", false],
    ]);
  });
});
