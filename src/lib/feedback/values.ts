// Stored identifiers of feedback (public.result_kind, feedback_category, triage_decision); their
// labels live in the catalogs.
export const RESULT_KINDS = [
  "check_result",
  "assessment",
  "requirement_version",
  "intake_file",
  "datasheet_row",
  "interface_item_version",
  "assistant_exchange",
  "note_item",
  "precedence_decision",
  "tag_reading",
  "duration_value",
  "smoke_reconciliation_item",
  "remark_sort",
  "lighting_reconciliation_item",
] as const;
/** Results computed when read, reported through send_item_feedback with what was displayed. */
export const COMPUTED_KINDS = [
  "duration_value",
  "smoke_reconciliation_item",
  "lighting_reconciliation_item",
] as const;
/**
 * The lists of the smoke control reconciliation (R27) whose items may be reported; the emergency
 * lighting reconciliation (R54) has the same lists.
 */
export const SMOKE_LISTS = [
  "not_sought",
  "schedules_missing",
  "schedules_extra",
  "drawings_missing",
  "drawings_extra",
] as const;
export const FEEDBACK_CATEGORIES = ["wrong", "missed", "unclear"] as const;
export const TRIAGE_DECISIONS = ["confirmed", "rejected", "duplicate"] as const;
