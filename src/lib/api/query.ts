import { z } from "zod";

// R120: the query string of an endpoint, read through a schema; refusals answer 400, never naming
// a value. Lists come in pages of at most 100 items.

export const notFound = () => Object.assign(new Error("not found"), { code: "not_found" });
export const badRequest = () => Object.assign(new Error("bad request"), { code: "bad_request" });

/** The query's parameters through a screen's own schema; a refusal answers 400. */
export function parse<T extends z.ZodType>(schema: T, query: URLSearchParams): z.infer<T> {
  const parsed = schema.safeParse(Object.fromEntries(query));
  if (!parsed.success) throw badRequest();
  return parsed.data;
}

/** A page of at most 100 items (R120): `offset` and `limit`, refused beyond. */
export const paging = z.object({
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(100),
});

export function page<T>(items: T[], at: { offset: number; limit: number }) {
  const end = at.offset + at.limit;
  return {
    items: items.slice(at.offset, end),
    total: items.length,
    next_offset: end < items.length ? end : null,
  };
}
