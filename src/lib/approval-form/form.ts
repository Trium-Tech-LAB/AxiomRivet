// R101: the equipment approval request form, prefilled. The mapping of the project manager's form,
// and the lines proposed from a datasheet comparison (R22). Pure: no database, no file.
import { z } from "zod";
import { verdictWordsOf } from "../assessment/verdict-words";

/** Single cells of the form: the designation, the make and model, our reference of the index. */
export const APPROVAL_HEADER_FIELDS = ["designation", "makeModel", "reference"] as const;
export type ApprovalHeaderField = (typeof APPROVAL_HEADER_FIELDS)[number];

/**
 * Columns of the line area, each one mapped: a person's validated text is never left out of the
 * form. No field takes a verdict: a verdict cell is never written.
 */
export const APPROVAL_LINE_FIELDS = ["article", "required", "proposed", "difference"] as const;
export type ApprovalLineField = (typeof APPROVAL_LINE_FIELDS)[number];

const cell = z.string().regex(/^[A-Z]{1,3}[1-9][0-9]{0,6}$/);
const column = z.string().regex(/^[A-Z]{1,3}$/);
/** Lines of one form, at most (the database bounds the line area the same way). */
export const MAX_FORM_LINES = 1000;

/** What a person maps; the header of each column is read from the form, never typed. */
export const approvalMappingSchema = z
  .object({
    sheet: z.string().trim().min(1).max(31),
    headerCells: z.object({
      designation: cell.optional(),
      makeModel: cell.optional(),
      reference: cell.optional(),
    }),
    columns: z.object({
      article: column,
      required: column,
      proposed: column,
      difference: column,
    }),
    firstRow: z.number().int().min(2).max(1_000_000),
    lastRow: z.number().int().min(2),
  })
  .refine((m) => m.lastRow >= m.firstRow && m.lastRow - m.firstRow < MAX_FORM_LINES, "rows")
  .refine((m) => {
    const letters = Object.values(m.columns).filter(Boolean);
    return new Set(letters).size === letters.length;
  }, "a column is mapped twice");
export type ApprovalMapping = z.infer<typeof approvalMappingSchema>;

/** The mapping as stored: each column with the header it had on the row above the first line. */
export const storedTemplateSchema = z.object({
  sheet: z.string(),
  header_cells: z.partialRecord(z.enum(APPROVAL_HEADER_FIELDS), z.object({ cell })),
  columns: z.partialRecord(z.enum(APPROVAL_LINE_FIELDS), z.object({ column, header: z.string() })),
  first_row: z.number().int(),
  last_row: z.number().int(),
});
export type StoredTemplate = z.infer<typeof storedTemplateSchema>;

/** Splits "C12" into its column and row. */
export function splitCell(ref: string): { column: string; row: number } {
  const match = /^([A-Z]{1,3})(\d+)$/.exec(ref);
  if (!match?.[1] || !match[2]) throw new Error(`invalid cell reference ${ref}`);
  return { column: match[1], row: Number(match[2]) };
}

/**
 * A header cell in a line column, on a line row or on the lines' header row, would be overwritten
 * by a line. A cell beside the lines, in a column no line fills, is not: the label at its left is
 * checked like any header cell's when the mapping is saved.
 */
export function headerCellInLines(mapping: ApprovalMapping): boolean {
  const letters = new Set(Object.values(mapping.columns).filter(Boolean));
  return Object.values(mapping.headerCells).some((ref) => {
    if (!ref) return false;
    const { column: c, row } = splitCell(ref);
    return letters.has(c) && row >= mapping.firstRow - 1 && row <= mapping.lastRow;
  });
}

/** One row of the comparison as the screen shows it (view.server.ts). */
export type ComparedRow = {
  id: string;
  kind: "pair" | "no_requirement" | "no_characteristic";
  passage: string | null;
  value: string | null;
  unit: string | null;
  requirement_passage: string | null;
  stale: boolean;
  requirement_version: { fragment_id: string | null; text: string; passage: string | null } | null;
};

export type LineTexts = {
  article: string;
  required: string;
  proposed: string;
  difference: string;
};

/** A row the form takes: a requirement on our side, and the requirement still validated. */
export const isLineRow = (row: ComparedRow) => row.kind !== "no_requirement" && !row.stale;

/**
 * The line the tool proposes for a row: the contract article and the passage cited, the
 * requirement, and the characteristic read with its passage. Parts are separated by line breaks
 * only: no wording of the tool enters the project manager's form. The difference is the person's.
 */
export function proposedLine(row: ComparedRow, articleRef: string | null): LineTexts {
  const join = (...parts: (string | null | undefined)[]) =>
    parts.filter((p): p is string => !!p?.trim()).join("\n");
  return {
    article: join(articleRef, row.requirement_passage),
    required: row.requirement_version?.text ?? row.requirement_passage ?? "",
    proposed: join(
      row.value !== null ? `${row.value} ${row.unit ?? ""}`.trim() : null,
      row.passage,
    ),
    difference: "",
  };
}

/** The text without each source that fills whole lines of it, as `proposedLine` writes them. */
function withoutSourceLines(text: string, sources: string[]): string {
  let own = text.normalize("NFC");
  // Longest first: a source that is one line of a longer source would otherwise break it up.
  const ordered = sources
    .map((s) => s.normalize("NFC").trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const source of ordered) {
    let at = own.indexOf(source);
    while (at !== -1) {
      const lineStart = own.lastIndexOf("\n", at - 1) + 1;
      const next = own.indexOf("\n", at + source.length);
      const lineEnd = next === -1 ? own.length : next;
      const whole =
        own.slice(lineStart, at).trim() === "" &&
        own.slice(at + source.length, lineEnd).trim() === "";
      if (whole) {
        own = `${own.slice(0, lineStart)} ${own.slice(lineEnd)}`;
        at = own.indexOf(source, lineStart);
      } else at = own.indexOf(source, at + 1);
    }
  }
  return own;
}

/**
 * The verdict words of a person's line (invariant 1): the passages the row cites, stored and
 * checked by R22, the text of the requirement a person validated and the contract article the
 * proposal names (read from the stored fragment: a section title may hold such a word) are
 * exempt when they fill whole lines of a cell, as the proposed line writes them, or when a line
 * quotes them as a reply does (`verdictWordsOf`); nothing the caller sends is, and a word lifted
 * out of them is the person's own.
 */
export function lineVerdictWords(
  texts: Partial<LineTexts>,
  row: ComparedRow,
  articleRef: string | null = null,
): string[] {
  const cited = [
    row.passage,
    row.requirement_passage,
    row.requirement_version?.passage,
    row.requirement_version?.text,
    articleRef,
  ].filter((p): p is string => !!p);
  return [
    ...new Set(
      Object.values(texts).flatMap((text) =>
        text ? verdictWordsOf(withoutSourceLines(text, cited), cited) : [],
      ),
    ),
  ];
}

/**
 * Words of a header or a label that asks for the project manager's opinion or decision, in either
 * language: a column or a cell so labelled is never one the tool fills (with the verdict words).
 */
const OPINION_WORDS = [
  "avis",
  "visa",
  "d\u00e9cision",
  "decision",
  "approbation",
  "agr\u00e9ment",
  "agrement",
  "accept\u00e9",
  "accepte",
  "refus\u00e9",
  "refuse",
  "statut",
  "opinion",
  "approval",
  "approved",
  "accepted",
  "rejected",
  "status",
  "verdict",
  "review",
];

/** The opinion words of a header or a label: whole words, case and accents as written or not. */
export function opinionWords(label: string): string[] {
  const words = label
    .normalize("NFC")
    .toLocaleLowerCase()
    .split(/[^\p{L}\p{N}]+/u);
  return OPINION_WORDS.filter((w) => words.includes(w));
}
