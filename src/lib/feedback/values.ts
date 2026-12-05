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
] as const;
export const FEEDBACK_CATEGORIES = ["wrong", "missed", "unclear"] as const;
export const TRIAGE_DECISIONS = ["confirmed", "rejected", "duplicate"] as const;
