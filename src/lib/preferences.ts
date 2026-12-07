import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import { ACCENTS, APPEARANCE_COOKIE, parseAppearance, THEMES } from "./appearance";
import { getSupabase, requireUser } from "./supabase.server";

const YEAR = 60 * 60 * 24 * 365;

function rememberOnDevice(appearance: { theme: string; accent: string }) {
  setCookie(APPEARANCE_COOKIE, `${appearance.theme}.${appearance.accent}`, {
    path: "/",
    maxAge: YEAR,
    sameSite: "lax",
  });
}

/**
 * The person's own choices (R32): their row, which row-level security limits to them. Before
 * sign-in, or before the second factor (the database refuses the read then), the device's last
 * appearance.
 */
export const getPreferences = createServerFn({ method: "GET" }).handler(async () => {
  const { data, error } = await getSupabase()
    .from("person_preference")
    .select("theme, accent, guide_hidden, digest, locale")
    .maybeSingle();
  // A signed-in person without a row has the defaults, never the device's last person's choice.
  if (!error) {
    // R42: the locale of the person's e-mails, kept once from the screens they read.
    if (!data?.locale)
      await getSupabase()
        .from("person_preference")
        .upsert(
          {
            locale: negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language")),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" },
        );
    const appearance = parseAppearance(data);
    if (getCookie(APPEARANCE_COOKIE) !== `${appearance.theme}.${appearance.accent}`)
      rememberOnDevice(appearance);
    return {
      ...appearance,
      guideHidden: data?.guide_hidden ?? false,
      digest: data?.digest ?? true,
    };
  }
  const [theme, accent] = (getCookie(APPEARANCE_COOKIE) ?? "").split(".");
  return { ...parseAppearance({ theme, accent }), guideHidden: false, digest: true };
});

export const savePreferences = createServerFn({ method: "POST" })
  .validator(
    z
      .object({
        theme: z.enum(THEMES),
        accent: z.enum(ACCENTS),
        guideHidden: z.boolean(),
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
