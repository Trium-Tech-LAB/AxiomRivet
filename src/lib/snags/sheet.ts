// R104: the columns of the project manager's snag sheet a person maps once per project. The
// database checks the same shape (snag_sheet_columns_valid).
import { z } from "zod";

/** The fields read at the import (the first five) and written back (status and its date). */
export const SNAG_FIELDS = [
  "reference",
  "description",
  "location",
  "workPackage",
  "due",
  "status",
  "statusDate",
] as const;
export type SnagField = (typeof SNAG_FIELDS)[number];
export const SNAG_REQUIRED_FIELDS = ["reference", "description"] as const satisfies SnagField[];

const mapped = z.object({
  column: z.string().regex(/^[A-Z]{1,3}$/),
  header: z.string().trim().min(1).max(200),
});

/** A mapped column keeps its header: a sheet whose header differs there is refused. */
export const snagColumnsSchema = z
  .object({
    reference: mapped,
    description: mapped,
    location: mapped.optional(),
    workPackage: mapped.optional(),
    due: mapped.optional(),
    status: mapped.optional(),
    statusDate: mapped.optional(),
  })
  .refine((columns) => {
    const letters = Object.values(columns).map((c) => c.column);
    return new Set(letters).size === letters.length;
  }, "a column is mapped twice");
export type SnagColumns = z.infer<typeof snagColumnsSchema>;

export const snagMappingSchema = z.object({
  sheetName: z.string().min(1).max(200),
  headerRow: z.number().int().min(1).max(1000),
  columns: snagColumnsSchema,
});
export type SnagMapping = z.infer<typeof snagMappingSchema>;
