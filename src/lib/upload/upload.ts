import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { advanceBatch, closeFile, openBatch, putPart, UploadRefused } from "./batch.server";
import { PART_BYTES } from "./limits";

// R125: the import screen's transport. A drop is declared, each file sent in parts of 8 MiB (one
// request each, far under the reference proxy's 64 MB), closed, then classified in slices.

export const MAX_DROP_FILES = 3000;

const manifestSchema = z.object({
  projectId: z.uuid(),
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(2000),
        size: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .min(1)
    .max(MAX_DROP_FILES),
});

/**
 * The shape of a drop's manifest, checked before the caller is known: an object with a list of at
 * most MAX_DROP_FILES entries, none of them read. The entries are parsed in the handler, once the
 * caller is signed in.
 */
export function dropShape(data: unknown): { projectId: unknown; files: unknown[] } {
  if (typeof data !== "object" || data === null) throw new Error("Expected a manifest");
  const { projectId, files } = data as { projectId?: unknown; files?: unknown };
  if (!Array.isArray(files) || files.length > MAX_DROP_FILES) throw new Error("Expected files");
  return { projectId, files };
}

/** A refusal the screen shows; anything else is a fault. */
async function refusing<T>(run: () => Promise<T>) {
  try {
    return { ok: true as const, ...(await run()) };
  } catch (error) {
    if (error instanceof UploadRefused) return { ok: false as const, error: error.code };
    throw error;
  }
}

async function classificationModel(): Promise<ModelClient | null> {
  try {
    return await resolveModel("piece_classification");
  } catch (error) {
    if (error instanceof NoProviderError) return null;
    throw error;
  }
}

/** Declares a drop (R8's limits), or resumes the caller's open drop with the same files. */
export const openDropFn = createServerFn({ method: "POST" })
  .validator(dropShape)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const manifest = manifestSchema.parse(data);
    return refusing(() => openBatch(supabase, manifest.projectId, "drop", manifest.files));
  });

/** One part of one file, as form data: batchId, ordinal, partNo, part. */
export const putPartFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected form data");
    const part = data.get("part");
    if (!(part instanceof Blob) || part.size > PART_BYTES) throw new Error("Expected one part");
    return {
      batchId: z.uuid().parse(data.get("batchId")),
      ordinal: z.coerce.number().int().min(0).parse(data.get("ordinal")),
      partNo: z.coerce.number().int().min(0).parse(data.get("partNo")),
      part,
    };
  })
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const bytes = new Uint8Array(await data.part.arrayBuffer());
    return refusing(async () => {
      await putPart(supabase, data.batchId, data.ordinal, data.partNo, bytes);
      return {};
    });
  });

export const closeFileFn = createServerFn({ method: "POST" })
  .validator(z.object({ batchId: z.uuid(), ordinal: z.number().int().min(0) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return refusing(async () => ({
      refusal: await closeFile(supabase, data.batchId, data.ordinal),
    }));
  });

/** Classifies the next slice of the batch and answers its report. */
export const advanceUploadFn = createServerFn({ method: "POST" })
  .validator(z.object({ batchId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const model = await classificationModel();
    return refusing(async () => ({ report: await advanceBatch(supabase, model, data.batchId) }));
  });
