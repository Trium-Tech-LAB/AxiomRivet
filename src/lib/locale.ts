import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";
import { isLocale, LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import { getSupabase } from "./supabase.server";

export const getLocale = createServerFn({ method: "GET" }).handler(() =>
  negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language")),
);

export const setLocale = createServerFn({ method: "POST" })
  .validator((value: unknown) => {
    if (!isLocale(value)) throw new Error("Unsupported locale");
    return value;
  })
  .handler(async ({ data }) => {
    setCookie(LOCALE_COOKIE, data, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    // R42: a signed-in person's choice is kept for the e-mails written to them. Before sign-in or
    // the second factor the database refuses the write, and the cookie alone holds the choice.
    await getSupabase()
      .from("person_preference")
      .upsert({ locale: data, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  });
