import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { fireDetectionOverview } from "./fire-detection.server";

export const getFireDetection = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), drawings: z.boolean().default(false) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return fireDetectionOverview(supabase, data.projectId, data.drawings);
  });

/** Items as typed: separated by commas, semicolons or new lines, each once. */
const list = (upper: boolean) =>
  z
    .string()
    .max(4000)
    .transform((s) => [
      ...new Set(
        s
          .split(/[,;\n]/)
          .map((t) => (upper ? t.trim().toUpperCase() : t.trim()))
          .filter(Boolean),
      ),
    ]);

export const recordCorrespondenceRow = createServerFn({ method: "POST" })
  .validator(
    z.union([
      z.object({
        documentId: z.uuid(),
        safetyZone: z.string().trim().min(1).max(100),
        detectionZones: list(false),
        devices: list(true),
        fragmentId: z.uuid(),
        passage: z.string().min(1).max(2000),
      }),
      z.object({
        documentId: z.uuid(),
        safetyZone: z.string().trim().min(1).max(100),
        withdraw: z.literal(true),
      }),
    ]),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc(
      "record_correspondence_row",
      "withdraw" in data
        ? {
            p_document_id: data.documentId,
            p_safety_zone: data.safetyZone,
            p_detection_zones: [],
            p_devices: [],
            p_withdrawn: true,
          }
        : {
            p_document_id: data.documentId,
            p_safety_zone: data.safetyZone,
            p_detection_zones: data.detectionZones,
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
