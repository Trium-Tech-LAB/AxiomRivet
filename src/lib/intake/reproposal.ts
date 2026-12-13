import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Database } from "../database.types";
import { NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { proposeAgain } from "./reproposal.server";

type Client = SupabaseClient<Database>;
type Reproposal = Database["public"]["Tables"]["classification_reproposal"]["Row"];

/** The latest proposal made again for a file (R134), as the screens show it beside the file. */
export type Again = {
  id: string;
  kind: Reproposal["kind"];
  kindLabel: string | null;
  origin: Reproposal["origin"];
  /** A model's proposal whose prompt version nobody validated: not validated, indicative. */
  indicative: boolean;
  createdAt: string;
};

/**
 * The latest proposal made again for each of `ids` (staged rows or contract pieces), read under
 * the caller's session.
 */
export async function latestAgain(
  supabase: Client,
  column: "intake_file_id" | "document_id",
  ids: string[],
): Promise<Map<string, Again>> {
  const latest = new Map<string, Again>();
  if (ids.length === 0) return latest;
  const validated = await validatedFeatures(supabase);
  // A group of files may hold more than the 1000 rows PostgREST answers at once: read in pages,
  // newest first, so each file's latest proposal is the first of its rows met.
  for (let i = 0, from = 0; i < ids.length; ) {
    const rows = await supabase
      .from("classification_reproposal")
      .select(
        "id, intake_file_id, document_id, kind, kind_label, origin, prompt_version, created_at",
      )
      .in(column, ids.slice(i, i + 200))
      .order("seq", { ascending: false })
      .range(from, from + 999);
    if (rows.error) throw new Error(rows.error.message);
    if ((rows.data ?? []).length < 1000) {
      i += 200;
      from = 0;
    } else from += 1000;
    for (const r of rows.data ?? []) {
      const of = (r.intake_file_id ?? r.document_id) as string;
      if (latest.has(of)) continue;
      latest.set(of, {
        id: r.id,
        kind: r.kind,
        kindLabel: r.kind_label,
        origin: r.origin,
        indicative:
          r.origin === "model" &&
          featureIndicative(validated, "piece_classification", r.prompt_version),
        createdAt: r.created_at,
      });
    }
  }
  return latest;
}

/**
 * Proposes again files nothing classified on the import screen, or contract pieces confirmed as
 * `other` (R134), with the patterns and examples learned since. Nothing changes until a person
 * confirms: the proposals are shown beside the files.
 */
export const proposeAgainFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      target: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("staged"), batchId: z.uuid() }),
        z.object({ kind: z.literal("other") }),
      ]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    let model: Awaited<ReturnType<typeof resolveModel>> | null = null;
    try {
      model = await resolveModel("piece_classification");
    } catch (error) {
      if (!(error instanceof NoProviderError)) throw error;
    }
    return proposeAgain(supabase, model, data.projectId, data.target);
  });
