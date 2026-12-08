// R80, pass 4: a piece of the baseline that another piece cites at another index. Pure.
//
// A piece's code is read from its file name ("CVC-SYN-001_INDB_VISA2.pdf" gives "CVC-SYN-001"):
// three or more groups of capitals and digits joined by "-" or "_", the index suffix dropped. A
// citation is that code written in a fragment of another piece, followed within a few characters
// by an index ("indice C", "ind. C", "rév. C"); it differs when the piece in force has another index.

import { normalIndex } from "./review";

const CODE = /^([A-Z0-9]{2,}(?:[-_][A-Z0-9]{1,}){2,})/u;
const INDEX_SUFFIX = /[-_](?:IND(?:ICE)?)?[-_]?[A-Z]$|[-_]IND[A-Z0-9]{1,2}.*$/u;

/** The code of a piece from its file name, or null when it has none of that shape. */
export function codeOf(fileName: string): string | null {
  const stem = fileName.replace(/\.[A-Za-z0-9]{2,5}$/, "").toUpperCase();
  const m = CODE.exec(stem);
  if (!m?.[1]) return null;
  let code = m[1].replace(INDEX_SUFFIX, "");
  // "CVC-SYN-001_INDB": drop the index group and what follows it.
  code = code.replace(/[-_]IND[A-Z0-9]*$/u, "");
  return code.split(/[-_]/).length >= 3 ? code : null;
}

const escapeRegex = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type CitedIndex = { passage: string; cited: string };

/** Every index a text cites for a code, with the passage that states it. */
export function citedIndices(text: string, code: string): CitedIndex[] {
  const flexible = code.split(/[-_]/).map(escapeRegex).join("[-_ ]");
  const re = new RegExp(
    `(?<![\\p{L}\\d])${flexible}(?![\\p{L}\\d])[^\\n]{0,25}?\\b(?:ind(?:ice)?\\.?|r[ée]v(?:ision)?\\.?)\\s*([A-Z0-9]{1,2})\\b`,
    "giu",
  );
  const out: CitedIndex[] = [];
  for (const m of text.matchAll(re))
    if (m[1]) out.push({ passage: m[0], cited: m[1].toUpperCase() });
  return out;
}

export type IndexPiece = {
  documentId: string;
  fileName: string;
  indexLabel: string | null;
  /** The number a person recorded on the piece (R43); else read from the file name. */
  number?: string | null;
};
export type IndexFragment = { fragmentId: string; documentId: string; text: string };

export type IndexGap = {
  code: string;
  cited: string;
  inForce: string;
  piece: IndexPiece;
  fragment: IndexFragment;
  passage: string;
};

/** One gap per code, citing piece and cited index. A piece never cites itself. */
export function compareCitedIndices(pieces: IndexPiece[], fragments: IndexFragment[]): IndexGap[] {
  const gaps: IndexGap[] = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    // The recorded number when it has a code's shape (a bare "12" would match everywhere).
    const code = (piece.number ? codeOf(piece.number) : null) ?? codeOf(piece.fileName);
    const inForce = normalIndex(piece.indexLabel);
    if (!code || !inForce) continue;
    for (const fragment of fragments) {
      if (fragment.documentId === piece.documentId) continue;
      for (const c of citedIndices(fragment.text, code)) {
        const key = `${code}|${fragment.documentId}|${c.cited}`;
        if (c.cited === inForce || seen.has(key)) continue;
        seen.add(key);
        gaps.push({ code, cited: c.cited, inForce, piece, fragment, passage: c.passage });
      }
    }
  }
  return gaps;
}
