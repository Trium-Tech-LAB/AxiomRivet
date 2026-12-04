import type { Database } from "../database.types";

/** Tasks that may have their own model (R1a); `default` serves every call without an override. */
export const MODEL_TASKS = [
  "default",
  "assistant",
  "datasheet_comparison",
] as const satisfies readonly Database["public"]["Enums"]["model_task"][];
export type ModelTask = (typeof MODEL_TASKS)[number];
export const OVERRIDE_TASKS = MODEL_TASKS.filter(
  (task): task is Exclude<ModelTask, "default"> => task !== "default",
);
