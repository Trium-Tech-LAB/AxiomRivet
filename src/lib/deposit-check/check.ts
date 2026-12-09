// R102: the form of an index's files against the register before a deposit. A deposit refused
// because the code or the index of the title block, of the file name and of the register disagree
// costs a whole review cycle; this lists each difference and never blocks the deposit. Pure.
import { stem, words } from "../intake/classify";

export type FormSource = "fileName" | "titleBlock";

export type FormFinding =
  | { kind: "noFile" }
  | { kind: "notRead"; documentId: string; fileName: string }
  | {
      kind: "codeMissing" | "indexMissing" | "indexDiffers";
      documentId: string;
      fileName: string;
      source: FormSource;
      /** The index read, for indexDiffers. */
      found: string | null;
    };

/** "01" and "1" are one index; letters compare in upper case (both read through `words()`). */
const sameIndex = (a: string, b: string) =>
  /^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) === Number(b) : a === b;

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Every index a folded text states, in order: a keyword (IND, INDICE, REV, REVISION), then one
 * letter, a number of one or two digits, or the register's own label (an index such as "A1").
 * A file name may join them ("IndB"); a title block's text must separate them, or "Revu par"
 * would read as index U.
 */
function indicesIn(folded: string, joined: boolean, expected: string) {
  const label = words(expected).trim();
  const value = label ? `${literal(label)}|` : "";
  const pattern = new RegExp(
    `(?<= )(?:IND(?:ICE)?|REV(?:ISION)?)${joined ? " ?" : " "}(${value}[A-Z]|\\d{1,2})(?= )`,
    "g",
  );
  return [...folded.matchAll(pattern)].map((m) => m[1] as string);
}

/**
 * The index a title block is at: the highest of the indices it states when they are all letters
 * or all numbers (its revision table lists the earlier ones), else the last one stated.
 */
function currentIndex(stated: string[]) {
  if (stated.length === 0) return undefined;
  const numbers = stated.every((i) => /^\d+$/.test(i));
  const letters = stated.every((i) => /^[A-Z]$/.test(i));
  if (!numbers && !letters) return stated[stated.length - 1];
  return stated.reduce((a, b) => ((numbers ? Number(b) > Number(a) : b > a) ? b : a));
}

/**
 * The differences of one text with the register's code and index. The code itself is taken out
 * before the indices are read ("CVC-IND-01" holds no index). A file name states one index, the
 * first; a title block is at its current index.
 */
function differences(
  text: string,
  expected: { code: string; index: string },
  source: FormSource,
): { kind: "codeMissing" | "indexMissing" | "indexDiffers"; found: string | null }[] {
  const read = words(text);
  const code = words(expected.code);
  const index = words(expected.index).trim();
  const out: { kind: "codeMissing" | "indexMissing" | "indexDiffers"; found: string | null }[] = [];
  if (!read.includes(code)) out.push({ kind: "codeMissing", found: null });
  const stated = indicesIn(read.split(code).join(" "), source === "fileName", expected.index);
  const current = source === "fileName" ? stated[0] : currentIndex(stated);
  if (current === undefined) out.push({ kind: "indexMissing", found: null });
  else if (!sameIndex(current, index)) out.push({ kind: "indexDiffers", found: current });
  return out;
}

/**
 * Each file of the index: its name, then its title block (the first page or the first rows, as
 * the bulk intake reads them, R8). A file with no text there is listed as not read.
 */
export function formFindings(
  expected: { code: string; index: string },
  files: { documentId: string; fileName: string; titleBlock: string | null }[],
): FormFinding[] {
  if (files.length === 0) return [{ kind: "noFile" }];
  return files.flatMap((f): FormFinding[] => {
    const named = differences(stem(f.fileName), expected, "fileName").map((d) => ({
      ...d,
      documentId: f.documentId,
      fileName: f.fileName,
      source: "fileName" as const,
    }));
    if (f.titleBlock === null)
      return [
        ...named,
        { kind: "notRead" as const, documentId: f.documentId, fileName: f.fileName },
      ];
    const block = differences(f.titleBlock, expected, "titleBlock").map((d) => ({
      ...d,
      documentId: f.documentId,
      fileName: f.fileName,
      source: "titleBlock" as const,
    }));
    return [...named, ...block];
  });
}
