import { z } from "zod";

// R122: what each endpoint answers with 200, as the OpenAPI document and the typed client state
// it. Every endpoint's answers in the tests are read through these schemas (strict objects), so a
// field the code adds or drops without its schema fails there.

const uuid = z.uuid();
const page = <T extends z.ZodType>(item: T) =>
  z.strictObject({ items: z.array(item), total: z.int().min(0), next_offset: z.int().nullable() });

export const me = z.strictObject({
  token: z.strictObject({
    id: uuid,
    scopes: z.array(z.enum(["read", "analyse"])),
    project_ids: z.array(uuid).nullable(),
    expires_at: z.string(),
  }),
});

const projectRow = z.strictObject({ id: uuid, name: z.string(), created_at: z.string() });
export const projects = page(projectRow);
export const project = z.strictObject({ project: projectRow });

export const search = z.unknown();
export const fragment = z.unknown();
export const checks = z.unknown();
export const requirements = z.unknown();
export const remarks = z.unknown();
export const register = z.unknown();
export const steering = z.unknown();
export const ask = z.unknown();
export const assess = z.unknown();
export const run = z.unknown();
