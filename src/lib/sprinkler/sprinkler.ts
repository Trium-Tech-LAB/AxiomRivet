import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { sprinklerOverview } from "./sprinkler.server";

export const getSprinkler = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), drawings: z.boolean().default(false) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return sprinklerOverview(supabase, data.projectId, data.drawings);
  });

export const recordSprinklerRow = createServerFn({ method: "POST" })
  .validator(
    z.union([
      z.object({
        documentId: z.uuid(),
        installation: z.string().trim().min(1).max(40),
        // Whole heads, as the document states them; empty when it states none.
        heads: z
          .string()
          .trim()
          .max(7)
          .regex(/^\d*$/)
          .transform((s) => (s === "" ? null : Number(s))),
        fragmentId: z.uuid(),
        passage: z.string().min(1).max(2000),
      }),
      z.object({
        documentId: z.uuid(),
        installation: z.string().trim().min(1).max(40),
        withdraw: z.literal(true),
      }),
    ]),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const installation = data.installation.toUpperCase();
    const { error } = await supabase.rpc(
      "record_sprinkler_installation_row",
      "withdraw" in data
        ? { p_document_id: data.documentId, p_installation: installation, p_withdrawn: true }
        : {
            p_document_id: data.documentId,
            p_installation: installation,
            ...(data.heads !== null && { p_heads: data.heads }),
            p_fragment_id: data.fragmentId,
            p_passage: data.passage.normalize("NFC"),
          },
    );
    if (!error) return { ok: true as const };
    if (error.code === "AR071") return { ok: false as const, error: "citation" as const };
    if (error.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error.code === "23514") return { ok: false as const, error: "invalid" as const };
    throw new Error(error.message);
  });
