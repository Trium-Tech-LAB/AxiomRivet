// R80, pass 1: the pieces the CCAP lists against the pieces received. Pure.
//
// A person records the list (title, kind, index, date per line) from the clause that states it;
// the tool proposes the lines it reads in that clause and, for each line, the piece it most likely
// is. Only the person's matches decide; without one, the proposal is used and the finding says so.

import { normalIndex, type PieceKind } from "./review";

export type ProposedLine = {
  title: string;
  pieceKind: PieceKind;
  indexLabel: string | null;
  datedOn: string | null;
};

const KIND_WORDS: [RegExp, PieceKind][] = [
  [/\bC\.?C\.?A\.?P\.?\b|clauses administratives/iu, "ccap"],
  [/\bC\.?C\.?T\.?P\.?\b|clauses techniques|technical specification/iu, "cctp"],
  [
    /\bD\.?P\.?G\.?F\.?\b|\bB\.?P\.?U\.?\b|d[ée]composition du prix|bordereau des prix|bill of quantities/iu,
    "dpgf",
  ],
  [
    /nomenclature|(?:tableaux?|listes?|bordereaux?) (?:des |d['’]|de )?(?:[ée]quipements?|mat[ée]riels?|appareils?|terminaux|d[ée]bits?)|equipment (?:schedule|list)/iu,
    "equipment_schedule",
  ],
  [/\bplans?\b|pi[èe]ces? graphiques|drawings?/iu, "drawing"],
  [/planning|calendrier|schedule of works|programme/iu, "schedule"],
  [/notice|note technique|note de calcul|technical note/iu, "technical_note"],
];

export function guessKind(title: string): PieceKind {
  for (const [re, kind] of KIND_WORDS) if (re.test(title)) return kind;
  return "other";
}

const INDEX = /\b(?:ind(?:ice)?\.?|rev(?:ision)?\.?|r[ée]v\.?)\s*([A-Z0-9]{1,3})\b/iu;
const DATE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/u;

/** Lines of a list in a clause: one per bullet, numbered item or line ending with ";". */
export function proposeLines(clause: string): ProposedLine[] {
  const parts = clause
    .split(/\n|;|(?:^|\s)[-–•·]\s+|\s(?=\d{1,2}[.)]\s+\p{Lu})/u)
    .map((p) => p.replace(/^\s*(?:\d{1,2}[.)]|[a-z][.)]|[-–•·])\s*/u, "").trim())
    .filter((p) => p.length >= 3 && /\p{L}/u.test(p));
  // The sentence that introduces the list is not a piece ("Les pièces du marché sont :").
  const lines = parts.filter((p) => !/:\s*$/.test(p) && guessKind(p) !== "other");
  return lines.slice(0, 500).map((title) => {
    const date = DATE.exec(title);
    return {
      title: title.slice(0, 300),
      pieceKind: guessKind(title),
      indexLabel: INDEX.exec(title)?.[1]?.toUpperCase() ?? null,
      datedOn: date ? `${date[3]}-${date[2]?.padStart(2, "0")}-${date[1]?.padStart(2, "0")}` : null,
    };
  });
}

/** A collective line ("Les plans", "Pièces graphiques") covers every piece of its kind. */
export function isCollective(title: string): boolean {
  return /\b(plans|pi[èe]ces graphiques|notes|notices|annexes|drawings|documents|schedules)\b/iu.test(
    title,
  );
}

export type Piece = {
  documentId: string;
  fileName: string;
  pieceKind: PieceKind;
  indexLabel: string | null;
};

const words = (text: string) =>
  new Set(
    text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(
        (w) => w.length >= 3 && !["pdf", "docx", "xlsx", "lot", "les", "des", "the"].includes(w),
      ),
  );

/** The piece a line most likely is: same kind, then most shared words; none on a tie or nothing. */
export function proposeMatch(line: ProposedLine, pieces: Piece[]): string | null {
  const same = pieces.filter((p) => p.pieceKind === line.pieceKind);
  if (same.length === 1) return same[0]?.documentId ?? null;
  const want = words(line.title);
  const scored = same
    .map((p) => ({ p, n: [...words(p.fileName)].filter((w) => want.has(w)).length }))
    .sort((a, b) => b.n - a.n);
  const [best, next] = scored;
  if (!best || best.n === 0 || (next && next.n === best.n)) return null;
  return best.p.documentId;
}

export type ListLine = ProposedLine & {
  rank: number;
  /** The person's match: a document, null for "not received", undefined when not recorded. */
  match: string | null | undefined;
};

export type PieceListGap =
  | { kind: "piece_not_received"; line: ListLine; byPerson: boolean }
  | { kind: "piece_not_listed"; piece: Piece }
  | { kind: "piece_index_differs"; line: ListLine; piece: Piece; byPerson: boolean };

/**
 * The gaps between the list and the pieces of the run. Change orders are never listed. A line
 * the tool cannot match alone (several pieces of its kind, none closer) and the person has not
 * matched covers its kind, like a collective line, and is counted as ambiguous, never a gap.
 */
export function comparePieceList(
  lines: ListLine[],
  pieces: Piece[],
  /** The piece whose clause states the list: listed by its own text, never "not listed". */
  listingPiece: string | null = null,
): { gaps: PieceListGap[]; ambiguousLines: number } {
  const gaps: PieceListGap[] = [];
  const listed = new Set<string>(listingPiece ? [listingPiece] : []);
  // A collective line covers its kind only while no person recorded its match: "not received"
  // or a document chosen by a person stands as recorded.
  const coveredKinds = new Set(
    lines.filter((l) => isCollective(l.title) && l.match === undefined).map((l) => l.pieceKind),
  );
  let ambiguousLines = 0;
  for (const line of lines) {
    const byPerson = line.match !== undefined;
    const documentId = byPerson ? line.match : proposeMatch(line, pieces);
    const piece = pieces.find((p) => p.documentId === documentId);
    const ofKind = pieces.some((p) => p.pieceKind === line.pieceKind);
    if (!piece) {
      if (!byPerson && ofKind && !isCollective(line.title)) {
        ambiguousLines++;
        coveredKinds.add(line.pieceKind);
      } else if (byPerson || !isCollective(line.title) || !ofKind) {
        gaps.push({ kind: "piece_not_received", line, byPerson });
      }
      continue;
    }
    listed.add(piece.documentId);
    const want = normalIndex(line.indexLabel);
    const have = normalIndex(piece.indexLabel);
    if (want && have && want !== have)
      gaps.push({ kind: "piece_index_differs", line, piece, byPerson });
  }
  for (const piece of pieces)
    if (!listed.has(piece.documentId) && !coveredKinds.has(piece.pieceKind))
      gaps.push({ kind: "piece_not_listed", piece });
  return { gaps, ambiguousLines };
}
