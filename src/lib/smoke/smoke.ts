import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { smokeOverview } from "./smoke.server";

export const getSmoke = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), drawings: z.boolean().default(false) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return smokeOverview(supabase, data.projectId, data.drawings);
  });

/** Tags as typed: separated by commas, semicolons or new lines, written in capitals. */
const tags = z
  .string()
  .max(4000)
  .transform((s) => [
    ...new Set(
      s
        .split(/[,;\n]/)
        .map((t) => t.trim().toUpperCase())
        .filter(Boolean),
    ),
  ]);

export const recordSmokeZone = createServerFn({ method: "POST" })
  .validator(
    z.union([
      z.object({
        documentId: z.uuid(),
        zone: z.string().trim().min(1).max(100),
        fans: tags,
        devices: tags,
        fragmentId: z.uuid(),
        passage: z.string().min(1).max(2000),
      }),
      z.object({
        documentId: z.uuid(),
        zone: z.string().trim().min(1).max(100),
        withdraw: z.literal(true),
      }),
    ]),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc(
      "record_smoke_zone",
      "withdraw" in data
        ? {
            p_document_id: data.documentId,
            p_zone: data.zone,
            p_fans: [],
            p_devices: [],
            p_withdrawn: true,
          }
        : {
            p_document_id: data.documentId,
            p_zone: data.zone,
            p_fans: data.fans,
            p_devices: data.devices,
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
