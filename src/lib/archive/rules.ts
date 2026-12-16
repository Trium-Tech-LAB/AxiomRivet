// R103: what the archive does to the rows it reads, and how its parts are named. Pure.
//
// The exclusions that row-level security would apply to a session (the server reads with the
// service role, see archive.server.ts) are applied here on the rows read, from what the database
// decided (project_archive_part): the documents whose text is a standard, and the tender kinds.

/** Columns that copy the text of a fragment: emptied when that fragment is a standard's text. */
export const COPIES: readonly {
  table: string;
  /** The column naming the fragment, or the requirement version whose fragment is copied. */
  via: { fragment: string } | { requirementVersion: string };
  columns: readonly string[];
}[] = [
  { table: "baseline_finding_source", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "check_input", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "citation", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "correspondence_row", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "datasheet_row", via: { fragment: "fragment_id" }, columns: ["passage"] },
  {
    table: "datasheet_row",
    via: { requirementVersion: "requirement_version_id" },
    columns: ["requirement_passage"],
  },
  { table: "interface_citation", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "site_decision_citation", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "lighting_zone", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "note_item", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "piece_list", via: { fragment: "citation_fragment_id" }, columns: ["citation_passage"] },
  { table: "pm_answer_source", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "pm_question", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "points_row", via: { fragment: "fragment_id" }, columns: ["tag_text"] },
  {
    table: "precedence_order",
    via: { fragment: "citation_fragment_id" },
    columns: ["citation_passage"],
  },
  {
    table: "project_duration_value",
    via: { fragment: "citation_fragment_id" },
    columns: ["citation_passage"],
  },
  { table: "question", via: { fragment: "fragment_id" }, columns: ["passage"] },
  // `text` restates the passage in one sentence: a paraphrase of a standard is left out too.
  {
    table: "requirement_version",
    via: { fragment: "fragment_id" },
    columns: ["passage", "text"],
  },
  { table: "smoke_zone", via: { fragment: "fragment_id" }, columns: ["passage"] },
  { table: "sprinkler_installation_row", via: { fragment: "fragment_id" }, columns: ["passage"] },
];

/** Check results are archived as the screens show them: with their validation status. */
export const DISPLAYED_CHECK_RESULT = [
  "id",
  "seq",
  "project_id",
  "check_id",
  "assurance",
  "requirement_version_id",
  "input_ids",
  "snapshot_digest",
  "rule",
  "rule_version",
  "actor_id",
  "created_at",
  "reason",
  "snapshot",
  "value_num",
  "value_den",
  "value_decimal",
  "unit",
  "certificate",
  "engine_output",
  "proof",
  "validation_status",
  "indicative",
  "displayed_state",
  "displayed_computed_state",
  "computed_indicative",
  "is_current",
] as const;

/** The checks of each submitted revision, as the screens show them (revision_checks). */
export const REVISION_CHECKS = [
  "revision_id",
  "ordinal",
  "check_id",
  "object",
  "result_id",
  "state",
  "assurance",
  "computed_state",
  "computed_assurance",
  "indicative",
  "computed_indicative",
  "unstated",
  "acknowledged",
] as const;

/**
 * The registers, as workbooks of one sheet per table, sheets and headers labelled from the
 * catalogs (`archive.registerSheets`, `archive.registerColumns`), each header cell's note giving the
 * column's identifier. Every other archived table is in the JSON lines only.
 */
export const REGISTERS: Record<string, readonly string[]> = {
  documents: [
    "register_entry",
    "register_index_event",
    "register_status_record",
    "index_file",
    "index_remark",
    "review_return",
    "review_return_code",
    "review_file_reviewer",
    "reviewer",
    "reviewer_version",
  ],
  remarks: [
    "comment",
    "assessment",
    "reply",
    "remark_status",
    "remark_due",
    "remark_assignment",
    "refusal",
    "refusal_withdrawal",
  ],
  requirements: [
    "requirement",
    "requirement_version",
    "rule_check",
    "check_input",
    "displayed_check_result",
    "revision_check",
  ],
  changeOrders: ["change_order", "change_order_status_entry", "change_order_remark"],
  questions: ["question", "question_event", "pm_question", "pm_question_event"],
  interfaces: ["interface_item", "interface_item_version", "interface_status", "interface_due"],
  equipment: ["equipment", "equipment_line", "equipment_supply"],
  snags: ["snag_list", "snag", "snag_line", "snag_assignment", "snag_state"],
};

export type Row = Record<string, unknown>;

/** A row of a tender kind (feedback, a sampled audit's item): never archived. */
export const tenderKind = (row: Row) =>
  ["subject_kind", "result_kind"].some(
    (c) => typeof row[c] === "string" && (row[c] as string).startsWith("tender_"),
  );

export type Scope = {
  /** Documents whose text is a standard held under a licence (decided by the database). */
  standardDocuments: ReadonlySet<string>;
  /** fragment id -> document id, for every fragment of the project. */
  fragmentDocument: ReadonlyMap<string, string>;
  /** requirement version id -> fragment id. */
  versionFragment: ReadonlyMap<string, string>;
};

const standardFragment = (scope: Scope, fragmentId: unknown) => {
  if (typeof fragmentId !== "string") return false;
  const document = scope.fragmentDocument.get(fragmentId);
  return document !== undefined && scope.standardDocuments.has(document);
};

/**
 * One table's rows as archived: rows of a tender kind and fragments of a standard dropped, the
 * text a row copies from a standard's fragment emptied. Returns the ids of the rows dropped.
 */
export function archiveRows(table: string, rows: Row[], scope: Scope) {
  const dropped: string[] = [];
  const tender: string[] = [];
  const kept: Row[] = [];
  const copies = COPIES.filter((c) => c.table === table);
  for (const row of rows) {
    const standardText =
      table === "fragment" &&
      typeof row.document_id === "string" &&
      scope.standardDocuments.has(row.document_id);
    if (tenderKind(row) || standardText) {
      if (typeof row.id === "string") {
        dropped.push(row.id);
        if (!standardText) tender.push(row.id);
      }
      continue;
    }
    let out = row;
    for (const c of copies) {
      const fragment =
        "fragment" in c.via
          ? row[c.via.fragment]
          : scope.versionFragment.get(String(row[c.via.requirementVersion]));
      if (!standardFragment(scope, fragment)) continue;
      out = { ...out };
      for (const column of c.columns) out[column] = null;
    }
    kept.push(out);
  }
  return { rows: kept, dropped, tender };
}

/**
 * Leaves out, in place, every row that points at a row of a tender kind left out (through a
 * column named `*_id`), then the rows that point at those, until none is left. Returns the ids
 * of the rows it left out. A row that cites a standard's fragment is not left out: its copy of
 * the text is emptied instead (archiveRows).
 */
export function dropTenderChildren(tables: Record<string, Row[]>, tender: Iterable<string>) {
  const out = new Set(tender);
  const left: string[] = [];
  const pointsOut = (row: Row) =>
    Object.entries(row).some(
      ([column, value]) => column.endsWith("_id") && typeof value === "string" && out.has(value),
    );
  for (let changed = out.size > 0; changed; ) {
    changed = false;
    for (const [table, rows] of Object.entries(tables)) {
      const gone = rows.filter(pointsOut);
      if (gone.length === 0) continue;
      for (const row of gone)
        if (typeof row.id === "string") {
          out.add(row.id);
          left.push(row.id);
        }
      tables[table] = rows.filter((row) => !gone.includes(row));
      changed = true;
    }
  }
  return left;
}

/** A cell of a register's sheet: JSON for a structure, cut at Excel's limit (JSON lines hold all). */
export function cell(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 32_767 ? `${text.slice(0, 32_766)}…` : text;
}
