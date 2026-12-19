import type { SupabaseClient } from "@supabase/supabase-js";
import { getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import { APPEARANCE_COOKIE, parseAppearance } from "./appearance";
import type { Database } from "./database.types";
import type { MailEventKind } from "./mail-events/build";
import { toursOffByDefault } from "./tour/tours";
import { defaultUiMode, resolveUiMode } from "./ui-mode";

const YEAR = 60 * 60 * 24 * 365;

export function rememberOnDevice(appearance: { theme: string; accent: string }) {
  setCookie(APPEARANCE_COOKIE, `${appearance.theme}.${appearance.accent}`, {
    path: "/",
    maxAge: YEAR,
    sameSite: "lax",
  });
}

/**
 * Whether the request carries a session, read from its cookie without asking Auth or the
 * database. Without one, nothing of person_preference is read: the sign-in page, fetched every
 * 10 s by the deployment's health check, would otherwise log a refusal in the database each time.
 */
export async function hasSession(supabase: {
  auth: { getSession(): Promise<{ data: { session: object | null } }> };
}) {
  return (await supabase.auth.getSession()).data.session !== null;
}

/**
 * The person's own choices (R32): their row, which row-level security limits to them. Before
 * sign-in, or before the second factor (the database refuses the read then), the device's last
 * appearance.
 */
export async function readPreferences(supabase: SupabaseClient<Database>) {
  const { data, error } = (await hasSession(supabase))
    ? await supabase
        .from("person_preference")
        .select(
          "theme, accent, guide_hidden, digest, locale, mail_opt_out, ui_mode, ui_offer_hidden, tours_seen, tours_off, tours_skipped",
        )
        .maybeSingle()
    : { data: null, error: "no session" };
  // A signed-in person without a row has the defaults, never the device's last person's choice.
  if (!error) {
    // R42: the locale of the person's e-mails, kept once from the screens they read.
    if (!data?.locale)
      await supabase.from("person_preference").upsert(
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
      mailOptOut: (data?.mail_opt_out ?? []) as MailEventKind[],
      uiMode: resolveUiMode(data?.ui_mode, process.env),
      // An account that existed before the simple interface is offered it once.
      uiOffer: data?.ui_mode === "full" && !data.ui_offer_hidden,
      tours: {
        seen: data?.tours_seen ?? [],
        off: data?.tours_off ?? toursOffByDefault(process.env),
        skipped: data?.tours_skipped ?? 0,
      },
    };
  }
  const [theme, accent] = (getCookie(APPEARANCE_COOKIE) ?? "").split(".");
  return {
    ...parseAppearance({ theme, accent }),
    guideHidden: false,
    digest: true,
    mailOptOut: [] as MailEventKind[],
    uiMode: defaultUiMode(process.env),
    uiOffer: false,
    tours: { seen: [] as string[], off: toursOffByDefault(process.env), skipped: 0 },
  };
}
