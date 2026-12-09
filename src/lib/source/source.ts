import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { readSource, type Source } from "./read.server";

export type { Source, SourceView } from "./read.server";

const sourceSchema = z.union([
  z.object({ fragmentId: z.uuid(), passage: z.string().max(8000).optional() }),
  z.object({
    documentId: z.uuid(),
    page: z.number().int().positive().optional(),
    rect: z.array(z.number()).length(4).optional(),
  }),
  z.object({ intakeFileId: z.uuid() }),
  z.object({ indexFileId: z.uuid() }),
  z.object({ tenderFragmentId: z.uuid() }),
]) satisfies z.ZodType<Source>;

/** The source viewer's one read, with the account's own rights. */
export const getSource = createServerFn({ method: "GET" })
  .validator(sourceSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readSource(supabase, data);
  });
