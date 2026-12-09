// The comparisons a run hands the datasheet bench (evals/DATASHEET.md, section 3): what the
// screen would show for each fabricated datasheet. Snake case, as the other observed files.
import { z } from "zod";

const characteristic = z.object({
  fragment_id: z.string(),
  passage: z.string(),
  value: z.string().nullable(),
  unit: z.string().nullable(),
  /**
   * R91: the cited passage as the screen shows it, for a quote of the tender file: the same
   * words, its amounts of money replaced. Absent for a datasheet, whose passage is shown as cited.
   */
  shown: z.string().optional(),
});

const requirement = z.object({ requirement_id: z.string(), passage: z.string() });

export const observedRow = z.object({
  kind: z.enum(["pair", "no_requirement", "no_characteristic"]),
  characteristic: characteristic.nullable(),
  requirement: requirement.nullable(),
  flag: z.enum(["gap", "within", "to_compare"]).nullable(),
});

export const observedComparison = z.object({
  datasheet: z.string(),
  outcome: z.enum(["compared", "nothing_found", "model_error"]),
  /** What the server handed the model: fragment ids and requirement ids. */
  sent: z.object({ fragments: z.array(z.string()), requirements: z.array(z.string()) }),
  rows: z.array(observedRow),
  /** Rows the server dropped (a citation that failed, a requirement not offered). */
  removed: z.number().int().min(0),
  /** R28: the validation status shown beside the comparison. */
  status: z.enum(["not_validated", "validated"]),
  /** R28: rows found within their bound and not shown, under the fire safety exception. */
  hidden: z.number().int().min(0),
});

export const MODES = ["oracle", "oracle_reader", "hostile_reader", "simulated", "live"] as const;
export type Mode = (typeof MODES)[number];

export const observedFile = z.object({
  run: z.object({ mode: z.enum(MODES), model: z.string(), prompt_version: z.string() }),
  comparisons: z.array(observedComparison),
});

export type ObservedRow = z.infer<typeof observedRow>;
export type ObservedComparison = z.infer<typeof observedComparison>;
export type ObservedFile = z.infer<typeof observedFile>;
