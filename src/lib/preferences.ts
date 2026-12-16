import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ACCENTS, parseAppearance, THEMES } from "./appearance";
import { MAIL_EVENT_KINDS } from "./mail-events/build";
import { rememberOnDevice } from "./preferences.server";
import { requireUser } from "./supabase.server";
import { UI_MODES } from "./ui-mode";

export const savePreferences = createServerFn({ method: "POST" })
  .validator(
    z
      .object({
        theme: z.enum(THEMES),
        accent: z.enum(ACCENTS),
        guideHidden: z.boolean(),
        uiMode: z.enum(UI_MODES),
        uiOfferHidden: z.boolean(),
      })
      .partial(),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const current = await supabase
      .from("person_preference")
      .select("theme, accent, guide_hidden")
      .maybeSingle();
    if (current.error) throw new Error(current.error.message);
    const next = {
      ...parseAppearance({
        theme: data.theme ?? current.data?.theme,
        accent: data.accent ?? current.data?.accent,
      }),
      guide_hidden: data.guideHidden ?? current.data?.guide_hidden ?? false,
      // Choosing an interface answers the offer of the simple one too.
      ...(data.uiMode ? { ui_mode: data.uiMode, ui_offer_hidden: true } : {}),
      ...(data.uiOfferHidden !== undefined ? { ui_offer_hidden: data.uiOfferHidden } : {}),
    };
    const { error } = await supabase
      .from("person_preference")
      // The row's person is the session's own (the column's default), never a value sent here.
      .upsert({ ...next, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    if (error) throw new Error(error.message);
    rememberOnDevice(next);
  });

/**
 * R42: whether the person receives the daily digest (on by default). Their own row only: the
 * session's person is the row's, never a value sent here.
 */
export const saveDigestPreference = createServerFn({ method: "POST" })
  .validator(z.object({ digest: z.boolean() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase
      .from("person_preference")
      .upsert(
        { digest: data.digest, updated_at: new Date().toISOString() },
        { onConflict: "user_id" },
      );
    if (error) throw new Error(error.message);
  });

/**
 * R97: the kinds of event the person wants no e-mail for. Their own row only, as above.
 */
export const saveMailOptOut = createServerFn({ method: "POST" })
  .validator(z.object({ optOut: z.array(z.enum(MAIL_EVENT_KINDS)).max(MAIL_EVENT_KINDS.length) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase
      .from("person_preference")
      .upsert(
        { mail_opt_out: [...new Set(data.optOut)], updated_at: new Date().toISOString() },
        { onConflict: "user_id" },
      );
    if (error) throw new Error(error.message);
  });
