// R94: the columns of the project's own question sheet a person maps once (as R7 for replies).
import { z } from "zod";

export const PM_SHEET_FIELDS = ["reference", "body", "source", "due", "sent", "status"] as const;
export type PmSheetField = (typeof PM_SHEET_FIELDS)[number];

const mapped = z.object({
  column: z.string().regex(/^[A-Z]{1,3}$/),
  header: z.string().min(1).max(200),
});

/** A mapped column keeps its header: a sheet whose header differs is refused. */
export const pmSheetColumnsSchema = z
  .object({
    reference: mapped,
    body: mapped,
    source: mapped.optional(),
    due: mapped.optional(),
    sent: mapped.optional(),
    status: mapped.optional(),
  })
  .refine((columns) => {
    const letters = Object.values(columns).map((c) => c.column);
    return new Set(letters).size === letters.length;
  }, "a column is mapped twice");
export type PmSheetColumns = z.infer<typeof pmSheetColumnsSchema>;
