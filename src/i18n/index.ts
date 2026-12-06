import { createContext, useContext } from "react";
import { en, type Messages } from "./en";
import { fr } from "./fr";

export const catalogs = { en, fr } satisfies Record<string, Messages>;
export type Locale = keyof typeof catalogs;
export const locales = Object.keys(catalogs) as Locale[];
export const defaultLocale: Locale = "en";
export const LOCALE_COOKIE = "locale";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && Object.hasOwn(catalogs, value);
}

/** Cookie first, then the first supported language of Accept-Language, then English. */
export function negotiateLocale(cookie: string | undefined, acceptLanguage: string | undefined) {
  if (isLocale(cookie)) return cookie;
  const ranked = (acceptLanguage ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.find((p) => p.trim().startsWith("q="));
      return { lang: tag.toLowerCase().split("-")[0], q: q ? Number(q.trim().slice(2)) : 1 };
    })
    .filter((entry) => entry.q > 0)
    .sort((a, b) => b.q - a.q);
  return ranked.map((entry) => entry.lang).find(isLocale) ?? defaultLocale;
}

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];
export type MessageKey = Leaves<Messages>;

/** A plural message: one variant per `Intl.PluralRules` category the language uses. */
export type Plural = { one: string; other: string };
type PluralPaths<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends Plural
    ? `${P}${K}`
    : T[K] extends string
      ? never
      : PluralPaths<T[K], `${P}${K}.`>;
}[keyof T & string];
export type PluralKey = PluralPaths<Messages>;

/** Resolves a dotted key and replaces `{name}` placeholders. */
export function translate(
  locale: Locale,
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
  let node: unknown = catalogs[locale];
  for (const part of key.split(".")) node = (node as Record<string, unknown>)[part];
  const text = typeof node === "string" ? node : key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? formatVar(locale, vars[name]) : match,
  );
}

/** Picks the plural variant for `count` with Intl.PluralRules, then fills `{count}`. */
export function translatePlural(
  locale: Locale,
  key: PluralKey,
  count: number,
  vars?: Record<string, string | number>,
): string {
  const category = new Intl.PluralRules(locale).select(count) === "one" ? "one" : "other";
  return translate(locale, `${key}.${category}` as MessageKey, { ...vars, count });
}

function formatVar(locale: Locale, value: string | number | undefined) {
  return typeof value === "number" ? new Intl.NumberFormat(locale).format(value) : String(value);
}

export const LocaleContext = createContext<Locale>(defaultLocale);

export function useLocale() {
  return useContext(LocaleContext);
}

/**
 * Dates and times as the screens show them: the user's locale, in the deployment's time zone
 * (Europe/Paris, as the register and the digest count days), so that the server's rendering and
 * the browser's agree whatever the browser's own zone (no hydration mismatch).
 */
export function useDateFormat(options: Intl.DateTimeFormatOptions = { dateStyle: "short" }) {
  return new Intl.DateTimeFormat(useContext(LocaleContext), {
    ...options,
    timeZone: "Europe/Paris",
  });
}

/** A model's name as shown: the deterministic stand-in is named for what it is, not by its id. */
export function modelName(t: ReturnType<typeof useT>, model: string | null | undefined) {
  return model === "simulated" ? t("models.simulated") : (model ?? "");
}

export function useT() {
  const locale = useContext(LocaleContext);
  const t = (key: MessageKey, vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  t.plural = (key: PluralKey, count: number, vars?: Record<string, string | number>) =>
    translatePlural(locale, key, count, vars);
  return t;
}
