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
  "fire_detection_reconciliation_item",
  "sprinkler_reconciliation_item",
  "baseline_finding",
  "tender_finding",
  "tender_item",
  "tender_quote_row",
  "tender_assistant_exchange",
  "load_reconciliation_item",
  "points_reconciliation_item",
  "deliverable_pairing",
  "site_decision_version",
  "arrival_finding",
] as const;
/** Results computed when read, reported through send_item_feedback with what was displayed. */
export const COMPUTED_KINDS = [
  "duration_value",
  "smoke_reconciliation_item",
  "lighting_reconciliation_item",
  "fire_detection_reconciliation_item",
  "sprinkler_reconciliation_item",
  "load_reconciliation_item",
  "points_reconciliation_item",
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
/**
 * The lists of the fire safety system's reconciliation (R61): R27's, then the zones and devices
 * compared with smoke control (public.send_fire_detection_feedback).
 */
export const FIRE_DETECTION_LISTS = [
  ...SMOKE_LISTS,
  "operated_item_not_in_zone",
  "row_zone_not_smoke",
  "smoke_zone_without_row",
  "smoke_item_not_operated",
  "smoke_item_not_read",
] as const;
/**
 * The lists of the sprinkler installations' reconciliation (R68): R27's schedules and drawings,
 * then the installations of the note and of the valve set schedule against each other and their
 * head counts (public.send_sprinkler_feedback).
 */
export const SPRINKLER_LISTS = [
  ...SMOKE_LISTS,
  "installation_in_note_not_in_schedule",
  "installation_in_schedule_not_in_note",
  "heads_differ",
  "heads_not_stated",
] as const;
/**
 * The lists of the electrical loads reconciled between trades (R100, part 1;
 * public.send_loads_feedback). Kept in step with LOAD_LISTS of src/lib/loads/reconcile.ts.
 */
export const LOAD_LISTS = [
  "stated_not_in_balance",
  "balance_not_on_list",
  "powers_differ",
  "not_sought",
] as const;
/**
 * The lists of the control points list set against the equipment list (R100, part 2;
 * public.send_points_feedback). Kept in step with POINTS_LISTS of src/lib/points/reconcile.ts.
 */
export const POINTS_LISTS = [
  "line_not_in_points",
  "points_not_on_list",
  "shared_tag",
  "row_not_read",
  "not_sought",
] as const;
export const FEEDBACK_CATEGORIES = ["wrong", "missed", "unclear"] as const;
export const TRIAGE_DECISIONS = ["confirmed", "rejected", "duplicate"] as const;
