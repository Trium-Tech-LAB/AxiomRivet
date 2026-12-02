// File-name patterns of a revision chain. The user writes the pattern, the preview shows what
// each selected file gives: no naming convention lives in code, and a file that does not match is
// listed with its reason, never guessed.

/** Fields a pattern can read from a file name. `code` and `revision` are required. */
export const PATTERN_FIELDS = ["code", "revision", "reviewCode", "date"] as const;
export type PatternField = (typeof PATTERN_FIELDS)[number];

export type ReturnFields = {
  documentCode: string;
  revision: string;
  reviewCode: string | null;
  /** ISO date (yyyy-mm-dd). */
  returnedOn: string | null;
};

export type PatternError =
  | "missingCode"
  | "missingRevision"
  | "repeatedField"
  | "unknownField"
  | "adjacentFields"
  | "tooManyWildcards"
  | "tooLong";
export type UnmatchedReason =
  | "notPdf"
  | "noMatch"
  | "ambiguous"
  | "tooLong"
  | "invalidDate"
  | "duplicateRevision";

/** A compiled pattern: the same expression with shortest and longest fields. */
export type CompiledPattern = { regex: RegExp; greedy: RegExp };

export type FileMatch =
  | { fileName: string; ok: true; fields: ReturnFields }
  | { fileName: string; ok: false; reason: UnmatchedReason };

/** Longest pattern accepted, and most `*` in it: each one multiplies the backtracking. */
export const MAX_PATTERN_CHARS = 200;
export const MAX_WILDCARDS = 2;
/** Longest values stored (same bounds as the database). */
export const MAX_FIELD_CHARS = { documentCode: 200, revision: 50, reviewCode: 50 } as const;

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Compiles a pattern such as `{code}_IND{revision}_VISA{reviewCode}` into an expression matched
 * against the whole file name without its extension. `*` matches any run of characters. Two
 * fields or wildcards must be separated by literal text, so that the split is written by the user.
 */
export function compilePattern(
  pattern: string,
): ({ ok: true } & CompiledPattern) | { ok: false; error: PatternError } {
  if (pattern.length > MAX_PATTERN_CHARS) return { ok: false, error: "tooLong" };
  const seen = new Set<string>();
  let lazy = "";
  let greedy = "";
  let wildcards = 0;
  let previousWasField = false;
  for (const part of pattern.normalize("NFC").split(/(\{[^{}]*\}|\*)/)) {
    if (part === "") continue;
    const isField = part === "*" || (part.startsWith("{") && part.endsWith("}"));
    if (isField && previousWasField) return { ok: false, error: "adjacentFields" };
    previousWasField = isField;
    if (part === "*") {
      if (++wildcards > MAX_WILDCARDS) return { ok: false, error: "tooManyWildcards" };
      lazy += ".*?";
      greedy += ".*";
    } else if (isField) {
      const field = part.slice(1, -1);
      if (!(PATTERN_FIELDS as readonly string[]).includes(field))
        return { ok: false, error: "unknownField" };
      if (seen.has(field)) return { ok: false, error: "repeatedField" };
      seen.add(field);
      lazy += `(?<${field}>.+?)`;
      greedy += `(?<${field}>.+)`;
    } else {
      lazy += escapeRegex(part);
      greedy += escapeRegex(part);
    }
  }
  if (!seen.has("code")) return { ok: false, error: "missingCode" };
  if (!seen.has("revision")) return { ok: false, error: "missingRevision" };
  return { ok: true, regex: new RegExp(`^${lazy}$`, "u"), greedy: new RegExp(`^${greedy}$`, "u") };
}

/** yyyy-mm-dd, yyyymmdd or dd.mm.yyyy (any of . / - as separator) to ISO, or null if invalid. */
export function parseDate(text: string): string | null {
  const iso = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(text);
  const european = /^(\d{2})[./-](\d{2})[./-](\d{4})$/.exec(text);
  const [y, m, d] = iso
    ? [iso[1], iso[2], iso[3]]
    : european
      ? [european[3], european[2], european[1]]
      : [];
  if (!y || !m || !d) return null;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d)
    ? `${y}-${m}-${d}`
    : null;
}

/**
 * What the pattern gives for each file, in the order of the selection. A name the pattern can
 * split in two ways (shortest and longest fields differ) is listed as ambiguous, never guessed.
 */
export function matchFiles(fileNames: string[], pattern: CompiledPattern): FileMatch[] {
  const matches = fileNames.map((fileName): FileMatch => {
    if (!/\.pdf$/i.test(fileName)) return { fileName, ok: false, reason: "notPdf" };
    const stem = fileName.normalize("NFC").replace(/\.pdf$/i, "");
    const groups = pattern.regex.exec(stem)?.groups;
    const documentCode = groups?.code?.trim();
    const revision = groups?.revision?.trim();
    if (!groups || !documentCode || !revision) return { fileName, ok: false, reason: "noMatch" };
    const other = pattern.greedy.exec(stem)?.groups ?? {};
    if (PATTERN_FIELDS.some((field) => groups[field] !== other[field]))
      return { fileName, ok: false, reason: "ambiguous" };
    const reviewCode = groups.reviewCode?.trim() || null;
    if (
      documentCode.length > MAX_FIELD_CHARS.documentCode ||
      revision.length > MAX_FIELD_CHARS.revision ||
      (reviewCode?.length ?? 0) > MAX_FIELD_CHARS.reviewCode
    )
      return { fileName, ok: false, reason: "tooLong" };
    let returnedOn: string | null = null;
    if (groups.date !== undefined) {
      returnedOn = parseDate(groups.date.trim());
      if (!returnedOn) return { fileName, ok: false, reason: "invalidDate" };
    }
    return { fileName, ok: true, fields: { documentCode, revision, reviewCode, returnedOn } };
  });
  // Two files for one revision of one document: neither is chosen over the other.
  const key = (m: FileMatch) =>
    m.ok ? JSON.stringify([m.fields.documentCode, m.fields.revision]) : "";
  const counts = new Map<string, number>();
  for (const m of matches) if (m.ok) counts.set(key(m), (counts.get(key(m)) ?? 0) + 1);
  return matches.map((m) =>
    m.ok && (counts.get(key(m)) ?? 0) > 1
      ? { fileName: m.fileName, ok: false, reason: "duplicateRevision" }
      : m,
  );
}

/**
 * Natural order of revision labels: "2" before "10", "A" before "B"; labels equal under that
 * order ("a" and "A", "01" and "1") fall back to code-point order, so the order is total.
 */
export const compareRevisions = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }) || (a < b ? -1 : a > b ? 1 : 0);
