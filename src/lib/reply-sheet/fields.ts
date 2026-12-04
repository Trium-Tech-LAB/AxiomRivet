import { z } from "zod";

/** The columns the contractor fills in the project manager's sheet; only the reply is required. */
export const REPLY_FIELDS = ["reply", "status", "reference", "date", "author"] as const;
export type ReplyField = (typeof REPLY_FIELDS)[number];

const mapped = z.object({
  column: z.string().regex(/^[A-Z]{1,3}$/),
  header: z.string().min(1).max(200),
});

/** A mapped column keeps the header it had in the template: a return whose header differs is refused. */
export const templateColumnsSchema = z
  .object({
    reply: mapped,
    status: mapped.optional(),
    reference: mapped.optional(),
    date: mapped.optional(),
    author: mapped.optional(),
  })
  .refine((columns) => {
    const letters = Object.values(columns).map((c) => c.column);
    return new Set(letters).size === letters.length;
  }, "a column is mapped twice");
export type TemplateColumns = z.infer<typeof templateColumnsSchema>;
