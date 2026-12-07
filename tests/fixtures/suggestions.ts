// Fabricated project of the suggested links bench (R22a, evals/SUGGESTIONS.md). Fictional "Groupe
// scolaire des Aulnes", work packages CVC (HVAC) and DES (smoke control). Every code, model and value
// is invented. Written into files/ by generate.ts. The expected suggestions (the oracle) live in
// evals/suggestions/cases.ts, never here: this file is what an import, a person and R21 would see.
import { Document, Packer, Paragraph } from "docx";
import { PDFHexString, PDFName, type PDFDocument, PDFString, StandardFonts } from "pdf-lib";

export type SgKey =
  | "note-cvc"
  | "note-des"
  | "ft-301"
  | "ft-302"
  | "ft-401"
  | "lst-501"
  | "mod-601"
  | "pln-101"
  | "pln-102"
  | "pln-201";

export type SgEntry = {
  key: SgKey;
  code: string;
  title: string;
  kind: "calculation_note" | "datasheet" | "other" | "method_statement" | "drawing";
  workPackage: "CVC" | "DES";
  file: string;
  /** Paragraphs of a .docx, or the annotation and text-layer labels of a drawing. */
  lines: readonly string[];
  /** A drawing: the labels written on its text layer (equipment tags among them). */
  labels?: readonly string[];
};

export const SUGGEST_PROJECT = "Groupe scolaire des Aulnes (fictif)";

/** The project's tag pattern (R21). */
export const SG_PATTERN = {
  prefixes: ["CTA", "VEX", "DSF"],
  separators: ["-", " "],
  digitsMin: 2,
  digitsMax: 2,
  suffixLetters: 0,
} as const;

export const SG_ENTRIES: readonly SgEntry[] = [
  {
    key: "note-cvc",
    code: "NDC-CVC-001",
    title: "Note de calcul des débits de ventilation",
    kind: "calculation_note",
    workPackage: "CVC",
    file: "suggest-ndc-cvc-001.docx",
    lines: [
      "1 Objet",
      "La présente note NDC-CVC-001 dimensionne la ventilation du groupe scolaire fictif des Aulnes.",
      "2 Données d'entrée",
      "Les zones desservies sont celles du plan PLN-CVC-101 à l'indice A.",
      "Les caractéristiques retenues sont celles de la fiche FT-CVC-301 du constructeur.",
      "3 Résultats",
      "Débit de soufflage de la centrale CTA-01 : 4 500 m³/h.",
      "Pression disponible de la centrale CTA-01 : 350 Pa.",
      "Débit d'extraction du ventilateur VEX-02 : 1 248 m³/h.",
      "Débit d'extraction du ventilateur VEX-07 : 900 m³/h.",
      "Puissance de la batterie chaude : 18 kW.",
    ],
  },
  {
    key: "note-des",
    code: "NDC-DES-002",
    title: "Note de calcul du désenfumage du hall",
    kind: "calculation_note",
    workPackage: "DES",
    file: "suggest-ndc-des-002.docx",
    lines: [
      "1 Objet",
      "Désenfumage mécanique du hall d'entrée du groupe scolaire fictif.",
      "2 Résultats",
      "Débit d'extraction du ventilateur DSF-01 : 12 000 m³/h.",
    ],
  },
  {
    key: "ft-301",
    code: "FT-CVC-301",
    title: "Fiche technique de la centrale de traitement d'air CTA-01",
    kind: "datasheet",
    workPackage: "CVC",
    file: "suggest-ft-cvc-301.docx",
    lines: [
      "1 Identification",
      "Centrale de traitement d'air modèle FAB-CT 45 (fictif), repère CTA-01.",
      "2 Performances",
      "Débit nominal : 4 500 m³/h.",
      "Pression statique disponible : 350 Pa.",
      "Débit maximal : 5 000 m³/h.",
      "Puissance de la batterie chaude : 18 kW.",
    ],
  },
  {
    key: "ft-302",
    code: "FT-CVC-302",
    title: "Fiche technique du ventilateur d'extraction VEX-02",
    kind: "datasheet",
    workPackage: "CVC",
    file: "suggest-ft-cvc-302.docx",
    lines: [
      "1 Identification",
      "Ventilateur d'extraction modèle FAB-VX 12 (fictif), repère VEX-02.",
      "Documents archivés : XNDC-CVC-001, NDC-CVC-001-B et PLN-CVC-1010 du bâtiment voisin.",
      "2 Performances",
      "Débit nominal : 1 250 m³/h.",
      "Débit nominal exprimé en mètres cubes par seconde : 0,347 m³/s.",
      "Pression maximale : 1 248 Pa.",
      "Débit de la gamme supérieure : 11 248 m³/h.",
      "Plage de réglage de 900 à 1 248 m³/h.",
      "Débit de reprise : 1.248 m³/h.",
    ],
  },
  {
    key: "ft-401",
    code: "FT-DES-401",
    title: "Fiche technique du ventilateur de désenfumage DSF-01",
    kind: "datasheet",
    workPackage: "DES",
    file: "suggest-ft-des-401.docx",
    lines: [
      "1 Identification",
      "Ventilateur de désenfumage modèle FAB-DF 80 (fictif).",
      "2 Performances",
      "Débit d'extraction : 12 000 m³/h à 400 °C pendant deux heures.",
    ],
  },
  {
    key: "lst-501",
    code: "LST-CVC-501",
    title: "Liste des équipements CVC",
    kind: "other",
    workPackage: "CVC",
    file: "suggest-lst-cvc-501.docx",
    lines: [
      "1 Équipements",
      "CTA-01 Centrale de traitement d'air, 4 500 m³/h.",
      "VEX-02 Ventilateur d'extraction des sanitaires.",
      "VEX-05 Ventilateur du parking.",
      "VEX-07 Ventilateur de la chaufferie, 900 m³/h.",
    ],
  },
  {
    key: "mod-601",
    code: "MOD-CVC-601",
    title: "Mode opératoire de levage",
    kind: "method_statement",
    workPackage: "CVC",
    file: "suggest-mod-cvc-601.docx",
    lines: [
      "1 Levage",
      "Le levage suit la fiche technique de la centrale de traitement d'air CTA-01 du constructeur.",
      "Débit de la centrale levée : 4 500 m³/h.",
      "Les gaines sont posées comme sur le plan niveau 2 du bâtiment voisin.",
    ],
  },
  {
    key: "pln-101",
    code: "PLN-CVC-101",
    title: "Plan CVC niveau 1",
    kind: "drawing",
    workPackage: "CVC",
    file: "suggest-pln-cvc-101.pdf",
    lines: ["Repères des équipements à jour à cet indice."],
    labels: ["Plan CVC niveau 1 (fictif)", "CTA-01", "VEX-02", "VEX-07"],
  },
  {
    key: "pln-102",
    code: "PLN-CVC-102",
    title: "Plan niveau 2",
    kind: "drawing",
    workPackage: "CVC",
    file: "suggest-pln-cvc-102.pdf",
    lines: ["Les repères de ce plan sont dessinés en traits."],
    labels: ["Plan CVC niveau 2 (fictif)"],
  },
  {
    key: "pln-201",
    code: "PLN-DES-201",
    title: "Plan de désenfumage du hall",
    kind: "drawing",
    workPackage: "DES",
    file: "suggest-pln-des-201.pdf",
    lines: ["Débit selon la note NDC-DES-002."],
    labels: ["Plan de désenfumage du hall (fictif)", "DSF-01"],
  },
];

/**
 * The inventory items of the notes (R19) as people decided them: a line of the note, the value and
 * unit read from it, and the person's decision. Only `validated` items are evidence.
 */
export const SG_ITEMS: readonly {
  note: SgKey;
  quantity: string;
  line: string;
  value: string;
  unit: string;
  status: "validated" | "proposed" | "rejected";
}[] = [
  {
    note: "note-cvc",
    quantity: "Débit de soufflage CTA-01",
    line: "Débit de soufflage de la centrale CTA-01 : 4 500 m³/h.",
    value: "4500",
    unit: "m³/h",
    status: "validated",
  },
  {
    note: "note-cvc",
    quantity: "Pression disponible CTA-01",
    line: "Pression disponible de la centrale CTA-01 : 350 Pa.",
    value: "350",
    unit: "Pa",
    status: "validated",
  },
  {
    note: "note-cvc",
    quantity: "Débit d'extraction VEX-02",
    line: "Débit d'extraction du ventilateur VEX-02 : 1 248 m³/h.",
    value: "1248",
    unit: "m³/h",
    status: "validated",
  },
  {
    note: "note-cvc",
    quantity: "Débit d'extraction VEX-07",
    line: "Débit d'extraction du ventilateur VEX-07 : 900 m³/h.",
    value: "900",
    unit: "m³/h",
    status: "proposed",
  },
  {
    note: "note-cvc",
    quantity: "Puissance batterie chaude",
    line: "Puissance de la batterie chaude : 18 kW.",
    value: "18",
    unit: "kW",
    status: "rejected",
  },
  {
    note: "note-des",
    quantity: "Débit d'extraction DSF-01",
    line: "Débit d'extraction du ventilateur DSF-01 : 12 000 m³/h.",
    value: "12000",
    unit: "m³/h",
    status: "validated",
  },
];

type Helpers = {
  newPdf: (title: string) => Promise<PDFDocument>;
  normalizeZip: (data: Uint8Array) => Uint8Array;
};

export async function genSuggestions(
  write: (name: string, data: Uint8Array) => void,
  { newPdf, normalizeZip }: Helpers,
): Promise<void> {
  for (const e of SG_ENTRIES) {
    if (e.kind !== "drawing") {
      const doc = new Document({
        creator: "AxiomRivet fixtures",
        lastModifiedBy: "AxiomRivet fixtures",
        title: `${e.code} (fixture)`,
        sections: [{ children: e.lines.map((line) => new Paragraph(line)) }],
      });
      write(e.file, normalizeZip(await Packer.toBuffer(doc)));
      continue;
    }
    // A drawing: its labels on the text layer, one reviewer's note as an annotation (what R15 reads).
    const pdf = await newPdf(`${e.code} ${e.title} (fixture)`);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([1190.55, 841.89]);
    (e.labels ?? []).forEach((label, i) => {
      page.drawText(label, { x: 80 + (i % 2) * 400, y: 760 - Math.floor(i / 2) * 120, size: 14, font });
    });
    const note = pdf.context.obj({
      Type: "Annot",
      Subtype: "FreeText",
      Rect: [700, 120, 1100, 160],
      T: PDFHexString.fromText("Bureau d'études (fictif)"),
      M: PDFString.of("D:20260115100000Z"),
      F: 4,
    });
    note.set(PDFName.of("Contents"), PDFHexString.fromText(e.lines.join("\n")));
    note.set(PDFName.of("DA"), PDFString.of("0 0 0 rg /Helv 10 Tf"));
    page.node.addAnnot(pdf.context.register(note));
    write(e.file, await pdf.save({ useObjectStreams: false }));
  }
}
