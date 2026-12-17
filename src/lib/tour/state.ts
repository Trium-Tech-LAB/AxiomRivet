import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { TOUR_ID } from "./tours";

/** The most tour ids a person's row keeps (the column's check): far more than the tours there are. */
const MAX_SEEN = 200;

/**
 * Records what a person did with a tour (docs/UI-SIMPLE.md, "Guided tours"), in their own row only:
 * the session's person is the row's, never a value sent here. `seen` adds tour ids; `outcome`
 * `skipped` counts one more skip in a row, `finished` starts the count again; `off` turns the
 * offers off or on. Nothing of it is project content or leaves the deployment.
 */
export const saveTourState = createServerFn({ method: "POST" })
  .validator(
    z.object({
      seen: z.array(z.string().regex(TOUR_ID)).max(10).optional(),
      outcome: z.enum(["skipped", "finished"]).optional(),
      off: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const current = await supabase
      .from("person_preference")
      .select("tours_seen, tours_skipped")
      .maybeSingle();
    if (current.error) throw new Error(current.error.message);
    const seen = [...new Set([...(current.data?.tours_seen ?? []), ...(data.seen ?? [])])].slice(
      -MAX_SEEN,
    );
    // Turning the offers back on starts the count of skips again.
    const skipped =
      data.off === false
        ? 0
        : data.outcome === "skipped"
          ? Math.min((current.data?.tours_skipped ?? 0) + 1, 10)
          : data.outcome === "finished"
            ? 0
            : (current.data?.tours_skipped ?? 0);
    const { error } = await supabase.from("person_preference").upsert(
      {
        tours_seen: seen,
        tours_skipped: skipped,
        ...(data.off !== undefined ? { tours_off: data.off } : {}),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    if (error) throw new Error(error.message);
    return { seen, skipped };
  });
