import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { pointsOverview, recordPointsReading } from "./points.server";

export const getPoints = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return pointsOverview(supabase, data.projectId);
  });

export const recordPointsReadingFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      documentId: z.uuid(),
      sheet: z.string().trim().min(1).max(100),
      headerRow: z.number().int().min(0).max(1_048_576),
      tagColumn: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{1,3}$/),
      scope: z.array(z.uuid()).min(1).max(200),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return recordPointsReading(supabase, data);
  });
