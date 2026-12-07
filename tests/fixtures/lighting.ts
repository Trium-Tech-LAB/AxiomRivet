// Emergency lighting (R54): a fabricated lighting and emergency lighting note of the fictional
// building "Les Saules", work package CFO, with planted gaps. Every tag, reference and value is
// invented; the values are illustrations, never values of a regulation or standard. Written by
// generate.ts; ground truth below.
import { Document, Packer, Paragraph } from "docx";

export const LIGHTING_NOTE = {
  file: "note-eclairage-cfo.docx",
  paragraphs: [
    "1 Objet",
    "La présente note justifie l'éclairage normal et l'éclairage de sécurité du lot CFO du bâtiment fictif Les Saules, selon le référentiel fabriqué FAB-STD-150.",
    "2 Éclairage normal",
    "Éclairement moyen à maintenir du bureau B-12 calculé par le logiciel : 520 lx.",
    "Uniformité de l'éclairement du bureau B-12 calculée par le logiciel : 0,55.",
    "3 Éclairage de sécurité",
    "Hall H-1 : blocs BAES-01, BAES-02 et BAES-03.",
    "Circulation C-2 : blocs BAES-11 et BAES-12, bloc d'ambiance BAAS-4.",
    "Éclairement du cheminement C-2 calculé par le logiciel : 1,2 lx.",
  ],
  /** The requirements a person validates in the tests (invented, FAB-STD-150). */
  requirementText:
    "FAB-STD-150 : éclairement moyen à maintenir d'au moins 500 lx dans les bureaux ; uniformité d'au moins 0,6 ; éclairement d'évacuation d'au moins 1 lx sur les cheminements.",
  /** The rooms and routes, with their emergency lighting units, as the note gives them. */
  zones: [
    { zone: "H-1", line: "Hall H-1 : blocs", units: ["BAES-01", "BAES-02", "BAES-03"] },
    { zone: "C-2", line: "Circulation C-2 : blocs", units: ["BAES-11", "BAES-12", "BAAS-4"] },
  ],
  /** The project's tag pattern (R21): BAAS is not one of its prefixes, TGBT is no lighting unit. */
  pattern: {
    prefixes: ["BAES", "TGBT"],
    separators: ["-"],
    digitsMin: 2,
    digitsMax: 2,
    suffixLetters: 0,
  },
  /** The DPGF of the electrical package, and a works schedule common to every package. */
  dpgf: "5.1 BAES-01 Bloc autonome d'éclairage de sécurité\n5.2 BAES-03 Bloc autonome d'éclairage de sécurité\n5.3 BAES-11 Bloc autonome d'éclairage de sécurité\n5.4 BAES-12 Bloc autonome d'éclairage de sécurité\n5.5 BAES-21 Bloc autonome d'éclairage de sécurité",
  schedule: "Semaine 20 : pose du TGBT-01",
  /** What a reading of the emergency lighting drawing found (recorded as R21 would). */
  drawingTags: ["BAES-01", "BAES-02", "BAES-03", "BAES-11", "BAES-31"],
  expected: {
    schedules: {
      missing: [{ zone: "H-1", kind: "unit", tag: "BAES-02" }],
      extra: [{ tag: "BAES-21", kinds: ["unit"] }],
    },
    drawings: {
      missing: [{ zone: "C-2", kind: "unit", tag: "BAES-12" }],
      extra: [{ tag: "BAES-31", kinds: ["unit"] }],
    },
    notSought: [{ zone: "C-2", kind: "unit", tag: "BAAS-4" }],
  },
} as const;

export async function genLighting(
  write: (name: string, data: Uint8Array) => void,
  { normalizeZip }: { normalizeZip: (data: Uint8Array) => Uint8Array },
): Promise<void> {
  const doc = new Document({
    creator: "AxiomRivet fixtures",
    lastModifiedBy: "AxiomRivet fixtures",
    title: "Note d'éclairage CFO (fixture)",
    sections: [{ children: LIGHTING_NOTE.paragraphs.map((p) => new Paragraph(p)) }],
  });
  write(LIGHTING_NOTE.file, normalizeZip(await Packer.toBuffer(doc)));
}
