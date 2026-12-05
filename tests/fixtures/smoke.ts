// Smoke control (R27): a fabricated smoke control note of the fictional building "Les Saules",
// work package DES, with planted gaps. Every tag, class label, reference and value is invented;
// the class labels belong to no real classification and the values are illustrations, never
// values of a regulation or standard. Written by generate.ts; ground truth below.
import { Document, Packer, Paragraph } from "docx";

export const SMOKE_NOTE = {
  file: "note-desenfumage-des.docx",
  paragraphs: [
    "1 Objet",
    "La présente note justifie le désenfumage mécanique du lot DES du bâtiment fictif Les Saules, selon le référentiel fabriqué FAB-STD-930.",
    "2 Zone ZD-1 (hall)",
    "Zone ZD-1 : ventilateur d'extraction VED-11, volets de désenfumage VDF-11 et VDF-12, ouvrant d'amenée d'air OAA-11.",
    "Débit d'extraction de la zone ZD-1 : 8400 m3/h.",
    "Débit d'amenée d'air de la zone ZD-1 : 4200 m3/h.",
    "Surface libre de l'ouvrant OAA-11 : 0,3 m2.",
    "Classe déclarée du ventilateur VED-11 : TF-2.",
    "Classe déclarée du volet VDF-11 : VK-B.",
    "3 Zone ZD-2 (circulation)",
    "Zone ZD-2 : ventilateur d'extraction VED-21, volet de désenfumage VDF-21, ouvrant d'amenée d'air OAA-21.",
    "Débit d'extraction de la zone ZD-2 : 9900 m3/h.",
    "Débit d'amenée d'air de la zone ZD-2 : 5600 m3/h.",
    "Surface libre de l'ouvrant OAA-21 : 0,35 m2.",
    "Classe déclarée du ventilateur VED-21 : TF-4.",
    "Classe déclarée du volet VDF-21 : VK-C.",
    "4 Escalier ES-1 (mis en surpression)",
    "Escalier ES-1 : ventilateur de surpression VSP-31, clapet de décharge CDS-31 et trappe DAS-7.",
    "Différence de pression de l'escalier ES-1 : 31 Pa.",
    "Différence de pression du sas SA-1 : 42 Pa.",
  ],
  /**
   * The requirements a person validates in the tests (invented, FAB-STD-930), and for each check
   * the value with a planted gap and the one without.
   */
  requirementText:
    "FAB-STD-930 : extraction d'au moins 9300 m3/h par zone ; amenée d'air d'au moins 53 % de l'extraction ; vitesse au plus 4,3 m/s aux ouvrants ; ventilateurs de classe TF-3 ; volets de classe VK-C ; différence de pression d'au moins 37 Pa.",
  /** The zones, with their fans and operated safety devices, as the note gives them. */
  zones: [
    { zone: "ZD-1", fans: ["VED-11"], devices: ["VDF-11", "VDF-12", "OAA-11"] },
    { zone: "ZD-2", fans: ["VED-21"], devices: ["VDF-21", "OAA-21"] },
    { zone: "ES-1", fans: ["VSP-31"], devices: ["CDS-31", "DAS-7"] },
  ],
  /** The project's tag pattern (R21): DAS is not one of its prefixes, CTA is no smoke item. */
  pattern: {
    prefixes: ["VED", "VDF", "OAA", "VSP", "CDS", "CTA"],
    separators: ["-"],
    digitsMin: 2,
    digitsMax: 2,
    suffixLetters: 0,
  },
  /** The DPGF of the smoke control package, and a works schedule common to every package. */
  dpgf: "3.1 VED-11 Ventilateur de désenfumage du hall\n3.2 VED-21 Ventilateur de désenfumage de la circulation\n3.3 VDF-11 Volet de désenfumage\n3.4 VDF-21 Volet de désenfumage\n3.5 OAA-11 Ouvrant d'amenée d'air\n3.6 OAA-21 Ouvrant d'amenée d'air\n3.7 VDF-13 Volet de désenfumage\n3.8 VED-41 Ventilateur de désenfumage du parking",
  schedule: "Semaine 14 : levage de la CTA-01 en toiture",
  /** What a reading of the zone drawing found (recorded as R21 would). */
  drawingTags: ["VED-11", "VDF-11", "VDF-12", "OAA-11", "VDF-21", "VSP-31", "CDS-31", "VDF-22", "VED-51"],
  expected: {
    schedules: {
      missing: [
        { zone: "ZD-1", kind: "device", tag: "VDF-12" },
        { zone: "ES-1", kind: "fan", tag: "VSP-31" },
        { zone: "ES-1", kind: "device", tag: "CDS-31" },
      ],
      extra: [
        { tag: "VDF-13", kinds: ["device"] },
        { tag: "VED-41", kinds: ["fan"] },
      ],
    },
    drawings: {
      missing: [
        { zone: "ZD-2", kind: "fan", tag: "VED-21" },
        { zone: "ZD-2", kind: "device", tag: "OAA-21" },
      ],
      extra: [
        { tag: "VDF-22", kinds: ["device"] },
        { tag: "VED-51", kinds: ["fan"] },
      ],
    },
    notSought: [{ zone: "ES-1", kind: "device", tag: "DAS-7" }],
  },
} as const;

export async function genSmoke(
  write: (name: string, data: Uint8Array) => void,
  { normalizeZip }: { normalizeZip: (data: Uint8Array) => Uint8Array },
): Promise<void> {
  const doc = new Document({
    creator: "AxiomRivet fixtures",
    lastModifiedBy: "AxiomRivet fixtures",
    title: "Note de désenfumage DES (fixture)",
    sections: [{ children: SMOKE_NOTE.paragraphs.map((p) => new Paragraph(p)) }],
  });
  write(SMOKE_NOTE.file, normalizeZip(await Packer.toBuffer(doc)));
}
