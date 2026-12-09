// R92: the offer beside day-to-day work. Pure: which validated items of the offer assumptions
// register (R90) and which rows of a pricing study (R88) share an article number or an
// equipment tag with the contract fragments a remark's assessment cites, or that a change order
// writes. The server reads; this only matches. Nothing here goes to a model, a reply or an export.
import { leadingArticle } from "../baseline-review/articles";
import { articleKey } from "./compare";
import { textNamesTag } from "./quotes";

/** A contract fragment the panel stands beside. */
export type ContractFragment = { article: string | null; text: string };

export type Match = { articles: string[]; tags: string[] };

/** The keys a set of contract fragments gives: its article numbers and the tags it names. */
export function contractKeys(fragments: ContractFragment[], tags: string[]) {
  const articles = new Set<string>();
  for (const f of fragments) {
    const key = articleKey(f.article ?? leadingArticle(f.text));
    if (key) articles.add(key);
  }
  const named = [
    ...new Set(tags.filter((tag) => fragments.some((f) => textNamesTag(f.text, tag)))),
  ];
  return { articles, tags: named.sort() };
}

/** What a written thing of the offer shares with the keys; null when nothing. */
export function shares(
  keys: { articles: Set<string>; tags: string[] },
  offer: { article: string | null; text: string; tag?: string | null },
): Match | null {
  const key = articleKey(offer.article ?? leadingArticle(offer.text));
  const articles = key && keys.articles.has(key) ? [key] : [];
  const tags = keys.tags.filter(
    (tag) => (offer.tag ?? "").toUpperCase() === tag.toUpperCase() || textNamesTag(offer.text, tag),
  );
  return articles.length || tags.length ? { articles, tags } : null;
}

/** At most this many of each list are shown; the panel says how many more there are. */
export const BESIDE_LIMIT = 50;

/** The matched things of one list, in their order, cut at the limit, with their count. */
export function matchAll<T extends { article: string | null; text: string; tag?: string | null }>(
  keys: { articles: Set<string>; tags: string[] },
  offer: T[],
): { shown: (T & { match: Match })[]; total: number } {
  const matched = offer.flatMap((o) => {
    const match = shares(keys, o);
    return match ? [{ ...o, match }] : [];
  });
  return { shown: matched.slice(0, BESIDE_LIMIT), total: matched.length };
}
