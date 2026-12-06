import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { sortReturnInBackground } from "../register/sort.server";
import { readUpload } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import {
  type ChainFileResult,
  importChainFile,
  readChains,
  returnFieldsSchema,
} from "./import.server";

export type { Chain, ChainFileResult, ChainReturn } from "./import.server";

const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

/** One returned PDF of a chain, with the fields the user's pattern read from its name. */
export const importChainReturn = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }): Promise<ChainFileResult> => {
    const { supabase } = await requireUser();
    const fields = returnFieldsSchema.parse(JSON.parse(String(data.get("fields") ?? "{}")));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false, error: upload.error };
    const imported = await importChainFile(
      supabase,
      upload.projectId,
      { name: upload.file.name, type: upload.file.type, bytes: upload.bytes },
      fields,
    );
    if (imported.ok) await sortReturnInBackground(supabase, upload.projectId, imported.documentId);
    return imported;
  });

export const listChains = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readChains(supabase, data.projectId);
  });
