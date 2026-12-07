import { COMPARATORS, QUANTITY_KINDS, THRESHOLD_PATTERN } from "../requirements/values";
import { CLAUSE_PATTERN, REFERENCE_KINDS, type ReferenceKind } from "./kinds";

/**
 * The CSV of references, clauses and typed values (R17, step 67 of PLAN-v3): for a deployment in
 * `reference_only`, a person types from their own licensed copy, in a spreadsheet, what the
 * *Regulations and standards* screen takes one by one. It holds no text of a standard, only
 * references, clause numbers and requirements in the person's words. Documented in
 * docs/DEPLOY.md, "Regulations and standards".
 */

/** The columns, by header name; the order in the file is free. */
export const CSV_COLUMNS = [
  "kind",
  "reference",
  "title",
  "edition_on",
  "in_force_on",
  "withdrawn_on",
  "clause",
  "requirement",
  "quantity_kind",
  "comparator",
  "threshold",
  "unit",
] as const;
export type CsvColumn = (typeof CSV_COLUMNS)[number];
const REQUIRED: readonly CsvColumn[] = ["kind", "reference", "clause"];

export const MAX_CSV_ROWS = 5000;
export const MAX_CSV_BYTES = 2 * 1024 * 1024;

/** Why a line is refused, each with its line number in the file. */
export type CsvRowError =
  | "fieldCount"
  | "kind"
  | "reference"
  | "clause"
  | "date"
  | "dates"
  | "requirement"
  | "quantity"
  | "conflict";

export type CsvRequirement = {
  text: string;
  quantity: {
    kind: (typeof QUANTITY_KINDS)[number];
    comparator: (typeof COMPARATORS)[number];
    threshold: string;
    unit: string;
  } | null;
};

export type CsvText = {
  kind: ReferenceKind;
  reference: string;
  title: string | null;
  editionOn: string | null;
  inForceOn: string | null;
  withdrawnOn: string | null;
  /** Clause numbers in their order of first appearance, each once. */
  clauses: string[];
  /** Every line taken, with its clause. */
  lines: { line: number; clause: string }[];
  /** Requirements typed on a clause, with the line they come from. */
  requirements: { line: number; clause: string; requirement: CsvRequirement }[];
};

export type CsvParse =
  | { ok: false; error: "empty" | "tooLarge" | "tooManyRows" | "header"; missing?: CsvColumn[] }
  | {
      ok: true;
      /** Lines of data read (blank lines are not counted). */
      rows: number;
      texts: CsvText[];
      refused: { line: number; error: CsvRowError }[];
    };

/** RFC 4180 records: quoted fields, doubled quotes, CRLF or LF; the separator is given. */
export function records(input: string, separator: string): { line: number; fields: string[] }[] {
  const out: { line: number; fields: string[] }[] = [];
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  let line = 1;
  let start = 1;
  const push = () => {
    fields.push(field);
    field = "";
  };
  const end = () => {
    push();
    if (!(fields.length === 1 && fields[0]?.trim() === "")) out.push({ line: start, fields });
    fields = [];
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else {
        if (c === "\n") line++;
        field += c;
      }
      continue;
    }
    if (c === '"' && field === "") quoted = true;
    else if (c === separator) push();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && input[i + 1] === "\n") i++;
      end();
      line++;
      start = line;
    } else field += c;
  }
  if (field !== "" || fields.length > 0) end();
  return out;
}

/** A spreadsheet in French exports with semicolons: the header line says which. */
export function separatorOf(headerLine: string): string {
  const count = (s: string) => headerLine.split(s).length - 1;
  return count(";") > count(",") ? ";" : ",";
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const COMPARATOR_SIGNS: Record<string, (typeof COMPARATORS)[number]> = {
  "<=": "le",
  "≤": "le",
  "<": "lt",
  ">=": "ge",
  "≥": "ge",
  ">": "gt",
};

/** Reads and checks the file: every line is either taken or refused with its reason, counted. */
export function parseReferenceCsv(bytes: Uint8Array): CsvParse {
  if (bytes.byteLength > MAX_CSV_BYTES) return { ok: false, error: "tooLarge" };
  let text = new TextDecoder("utf-8").decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  if (firstLine.trim() === "") return { ok: false, error: "empty" };
  const all = records(text, separatorOf(firstLine));
  const [header, ...data] = all;
  if (!header) return { ok: false, error: "empty" };
  if (data.length > MAX_CSV_ROWS) return { ok: false, error: "tooManyRows" };
  const names = header.fields.map((f) => f.trim().toLowerCase());
  const missing = REQUIRED.filter((c) => !names.includes(c));
  if (missing.length > 0) return { ok: false, error: "header", missing };
  const at = (fields: string[], column: CsvColumn) => {
    const i = names.indexOf(column);
    return i < 0 ? "" : (fields[i] ?? "").normalize("NFC").trim();
  };

  const texts = new Map<string, CsvText>();
  const refused: { line: number; error: CsvRowError }[] = [];
  for (const { line, fields } of data) {
    const refuse = (error: CsvRowError) => refused.push({ line, error });
    if (fields.length > names.length) {
      refuse("fieldCount");
      continue;
    }
    const kind = at(fields, "kind").toLowerCase();
    if (!(REFERENCE_KINDS as readonly string[]).includes(kind)) {
      refuse("kind");
      continue;
    }
    const reference = at(fields, "reference");
    if (reference.length < 1 || reference.length > 100) {
      refuse("reference");
      continue;
    }
    const clause = at(fields, "clause");
    if (!CLAUSE_PATTERN.test(clause)) {
      refuse("clause");
      continue;
    }
    const dates = {
      editionOn: at(fields, "edition_on") || null,
      inForceOn: at(fields, "in_force_on") || null,
      withdrawnOn: at(fields, "withdrawn_on") || null,
    };
    if (Object.values(dates).some((d) => d !== null && !validDate(d))) {
      refuse("date");
      continue;
    }
    if (dates.inForceOn && dates.withdrawnOn && dates.withdrawnOn < dates.inForceOn) {
      refuse("dates");
      continue;
    }
    const title = at(fields, "title") || null;
    if (title !== null && title.length > 500) {
      refuse("reference");
      continue;
    }
    const statement = at(fields, "requirement");
    if (statement.length > 2000) {
      refuse("requirement");
      continue;
    }
    const value = {
      kind: at(fields, "quantity_kind").toLowerCase(),
      comparator: at(fields, "comparator"),
      threshold: at(fields, "threshold"),
      unit: at(fields, "unit"),
    };
    const anyValue = Object.values(value).some((v) => v !== "");
    let quantity: CsvRequirement["quantity"] = null;
    if (anyValue) {
      const comparator =
        COMPARATOR_SIGNS[value.comparator] ??
        ((COMPARATORS as readonly string[]).includes(value.comparator.toLowerCase())
          ? (value.comparator.toLowerCase() as (typeof COMPARATORS)[number])
          : null);
      if (
        statement === "" ||
        !(QUANTITY_KINDS as readonly string[]).includes(value.kind) ||
        comparator === null ||
        !THRESHOLD_PATTERN.test(value.threshold) ||
        value.unit.length < 1 ||
        value.unit.length > 20
      ) {
        refuse("quantity");
        continue;
      }
      quantity = {
        kind: value.kind as (typeof QUANTITY_KINDS)[number],
        comparator,
        threshold: value.threshold,
        unit: value.unit,
      };
    }

    // One text per kind, reference and edition; its other fields must agree across its lines.
    const key = `${kind}\u0000${reference}\u0000${dates.editionOn ?? ""}`;
    const known = texts.get(key);
    if (
      known &&
      ((title && known.title && title !== known.title) ||
        (dates.inForceOn && known.inForceOn && dates.inForceOn !== known.inForceOn) ||
        (dates.withdrawnOn && known.withdrawnOn && dates.withdrawnOn !== known.withdrawnOn))
    ) {
      refuse("conflict");
      continue;
    }
    const entry: CsvText = known ?? {
      kind: kind as ReferenceKind,
      reference,
      title: null,
      editionOn: dates.editionOn,
      inForceOn: null,
      withdrawnOn: null,
      clauses: [],
      lines: [],
      requirements: [],
    };
    entry.title ??= title;
    entry.inForceOn ??= dates.inForceOn;
    entry.withdrawnOn ??= dates.withdrawnOn;
    if (!entry.clauses.includes(clause)) entry.clauses.push(clause);
    entry.lines.push({ line, clause });
    if (statement !== "")
      entry.requirements.push({ line, clause, requirement: { text: statement, quantity } });
    texts.set(key, entry);
  }
  return { ok: true, rows: data.length, texts: [...texts.values()], refused };
}
