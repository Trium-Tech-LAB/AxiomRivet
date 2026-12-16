import type { Database } from "../database.types";

/** Tasks that may have their own model (R1a); `default` serves every call without an override. */
export const MODEL_TASKS = [
  "default",
  "reply_proposal",
  "requirement_extraction",
  "piece_classification",
  "note_inventory",
  "interface_proposal",
  "assistant",
  "datasheet_comparison",
  "remark_sort",
  "offer_item_proposal",
  "reverse_question",
  "reformulation",
  "site_decision_proposal",
] as const satisfies readonly Database["public"]["Enums"]["model_task"][];
export type ModelTask = (typeof MODEL_TASKS)[number];
export const OVERRIDE_TASKS = MODEL_TASKS.filter(
  (task): task is Exclude<ModelTask, "default"> => task !== "default",
);

/**
 * A base URL carries no credentials (user:pass@) and no query string: the key travels in its own
 * header, and nothing else rides along to the provider. Mirrors the database's check.
 */
export const plainBaseUrl = (url: string) =>
  !/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*@/.test(url) && !url.includes("?");
