// R143: the automatic analyses of a design office's deposit, as both sides read them.

export type AnalysisKind = "tags" | "note_tables" | "note_inventory" | "datasheet_comparison";
export type AnalysisState =
  | "running"
  | "done"
  | "not_applicable"
  | "waiting"
  | "failed"
  | "superseded";

/** A possible gap the engine found on the values read in a note's tables (R82's checks). */
export type TableGap = {
  detail: {
    rule: string;
    check: "table_total" | "table_velocity" | "table_balance";
    inputs: { name: string; value: string; unit: string }[];
    threshold: { comparator: "le" | "lt" | "ge" | "gt"; threshold: string; unit: string };
    assurance: "formal_proof" | "calculation";
    computed: string | null;
    /** The engine's unit of `computed`, converted to the threshold's on display. */
    computedUnit?: string | null;
    /** The same value as an exact fraction "num/den". */
    computedExact?: string | null;
  };
  sources: { fragment_id: string; passage: string }[];
};

/** A datasheet's value against a requirement we validated: a gap, or a value to compare. */
export type Difference = {
  flag: "gap" | "to_compare";
  passage: string | null;
  value: string | null;
  unit: string | null;
  requirement_passage: string | null;
  comparator: "le" | "lt" | "ge" | "gt" | "eq" | null;
  threshold: string | null;
  threshold_unit: string | null;
  tolerance: string | null;
};

export type ProposedItem = {
  quantity: string;
  value: string;
  unit: string | null;
  passage: string;
};

export type OfficeAnalysis = {
  id: string;
  index: string;
  kind: AnalysisKind;
  state: AnalysisState;
  checks: number | null;
  /** Checks the run left unrun (past its bound or its time): said, never taken as none found. */
  notRun: number;
  gaps: TableGap[];
  items: ProposedItem[];
  occurrences: number | null;
  differences: Difference[];
  at: string;
};
