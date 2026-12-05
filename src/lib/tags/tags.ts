import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { tagPatternSchema } from "./pattern";
import { recordTagReading, tagOverview } from "./tags.server";

export const getTags = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return tagOverview(supabase, data.projectId);
  });

export const setTagPattern = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), pattern: tagPatternSchema }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { pattern } = data;
    const { error } = await supabase.rpc("set_tag_pattern", {
      p_project_id: data.projectId,
      p_prefixes: pattern.prefixes,
      p_separators: pattern.separators,
      p_digits_min: pattern.digitsMin,
      p_digits_max: pattern.digitsMax,
      p_suffix_letters: pattern.suffixLetters,
    });
    if (error?.code === "42501") return { ok: false as const, error: "forbidden" as const };
    if (error) return { ok: false as const, error: "invalid" as const };
    return { ok: true as const };
  });

export const readTags = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), mode: z.enum(["auto", "ocr"]) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return recordTagReading(supabase, data.documentId, data.mode);
  });
