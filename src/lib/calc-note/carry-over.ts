import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { runCheck } from "../checks/run.server";
import { serviceClient } from "../service.server";
import { requireUser } from "../supabase.server";
import { carryLines, carryRefusal, readNoteCarry } from "./carry.server";

// R96: the carry-over panel of a note and its actions. Each action goes through a database
// function that checks the caller's rights, the note and the earlier item again.

export const getNoteCarry = createServerFn({ method: "GET" })
  .validator(z.object({ documentId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return { carry: await readNoteCarry(supabase, data.documentId) };
  });

export const carryNoteLines = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), earlierItemIds: z.array(z.uuid()).min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    try {
      return await carryLines(supabase, data.documentId, data.earlierItemIds);
    } catch {
      // Both indices are read again before carrying: a reading that fails carries nothing.
      return { ok: false as const, error: "unread" as const };
    }
  });

export const recordCarryWord = createServerFn({ method: "POST" })
  .validator(
    z.object({
      documentId: z.uuid(),
      earlierItemId: z.uuid(),
      word: z.enum(["withdrawn", "found"]),
      itemId: z.uuid().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_note_carry_word", {
      p_document_id: data.documentId,
      p_earlier_item_id: data.earlierItemId,
      p_word: data.word,
      ...(data.itemId && { p_item_id: data.itemId }),
    });
    return error ? { ok: false as const, error: carryRefusal(error.code) } : { ok: true as const };
  });

/**
 * Sets a check of the previous note up again on this one, then has the engine compute it: a new
 * result, never a copy of the earlier one.
 */
export const setUpCarriedCheck = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), earlierCheckId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    const set = await supabase.rpc("set_up_carried_check", {
      p_document_id: data.documentId,
      p_earlier_check_id: data.earlierCheckId,
    });
    if (set.error) return { ok: false as const, error: carryRefusal(set.error.code) };
    const run = await runCheck(supabase, serviceClient(), user.id, set.data);
    // The check is set up even when the run fails: the screen reloads and shows it set up.
    return run.ok ? { ok: true as const } : { ok: false as const, error: "notRun" as const };
  });
