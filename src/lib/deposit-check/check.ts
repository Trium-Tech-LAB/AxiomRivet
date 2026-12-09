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

/** "01" and "1" are one index; letters compare in upper case. */
const sameIndex = (a: string, b: string) =>
  /^\d+$/.test(a) && /^\d+$/.test(b)
    ? Number(a) === Number(b)
    : a.toUpperCase() === b.toUpperCase();

/** Every index a text states, in order ("IND A ... IND B": a title block keeps its history). */
const INDICES = /(?<= )(?:IND(?:ICE)?|REV(?:ISION)?) ?([A-Z]|\d{1,2})(?= )/g;
const indicesIn = (folded: string) => [...folded.matchAll(INDICES)].map((m) => m[1] as string);

/**
 * The differences of one text with the register's code and index. A file name states one index,
 * the first; a title block may list its earlier indices too, so it differs only when none of the
 * indices it states is the register's.
 */
function differences(
  text: string,
  expected: { code: string; index: string },
  source: FormSource,
): { kind: "codeMissing" | "indexMissing" | "indexDiffers"; found: string | null }[] {
  const read = words(text);
  const out: { kind: "codeMissing" | "indexMissing" | "indexDiffers"; found: string | null }[] = [];
  if (!read.includes(words(expected.code))) out.push({ kind: "codeMissing", found: null });
  const all = indicesIn(read);
  const stated = source === "fileName" ? all.slice(0, 1) : [...new Set(all)];
  if (stated.length === 0) out.push({ kind: "indexMissing", found: null });
  else if (!stated.some((i) => sameIndex(i, expected.index)))
    out.push({ kind: "indexDiffers", found: stated.join(", ") });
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
