import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";
import { isLocale, LOCALE_COOKIE, negotiateLocale } from "@/i18n";

export const getLocale = createServerFn({ method: "GET" }).handler(() =>
  negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language")),
);

export const setLocale = createServerFn({ method: "POST" })
  .validator((value: unknown) => {
    if (!isLocale(value)) throw new Error("Unsupported locale");
    return value;
  })
  .handler(({ data }) => {
    setCookie(LOCALE_COOKIE, data, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  });
