import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PIECE_KINDS } from "../contract/kinds";
import type { Database } from "../database.types";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import type { SearchMode } from "./config";
import type { FallbackReason } from "./hybrid.server";
import type { Variants } from "./reformulation";
import { searchProjectWith } from "./screen.server";

export const PHASES = [
  "contract",
  "change_order",
  "execution",
  "review",
  "site_meeting",
  "reference",
] as const satisfies readonly Database["public"]["Enums"]["fragment_phase"][];

export const searchSchema = z.object({
  q: z.string().trim().max(500).optional(),
  phase: z.enum(PHASES).optional(),
  wp: z.uuid().optional(),
  kind: z.enum(PIECE_KINDS).optional(),
  on: z.iso.date().optional(),
});
export type SearchFilters = z.infer<typeof searchSchema>;

export type SearchHit =
  Database["public"]["Functions"]["search_project_fragments"]["Returns"][number];
/** How a search ran: the mode, and why a hybrid search answered with full text alone. */
export type ScreenSearch = {
  mode: SearchMode;
  fallback: FallbackReason | null;
  /** R117: the variants searched beside the query, when the reformulation was on. */
  variants: Variants | null;
};

export const searchFragmentsFn = createServerFn({ method: "GET" })
  .validator(searchSchema.extend({ projectId: z.uuid() }))
  .handler(async ({ data: { projectId, ...filters } }) => {
    const { supabase } = await requireUser();
    return searchProjectWith(supabase, projectId, filters, {
      reformulate: () => resolveModel("reformulation"),
    });
  });
