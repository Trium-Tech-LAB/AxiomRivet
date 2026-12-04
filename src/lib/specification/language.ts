import type { Database } from "../database.types";

export type DocumentLanguage = Database["public"]["Enums"]["document_language"];
export const DOCUMENT_LANGUAGES = [
  "french",
  "english",
] as const satisfies readonly DocumentLanguage[];

// Frequent function words of one language and not the other ("a", "on", "en" left out).
const FRENCH = new Set(
  "le la les de des du un une et est sont au aux ce cette ces qui que pour par dans sur avec être doit doivent pas ou il elle leur selon".split(
    " ",
  ),
);
const ENGLISH = new Set(
  "the and of to in is are be with for this that these shall must from or by which it its not at as an all have has will should".split(
    " ",
  ),
);

/**
 * The full-text configuration of a document, read from its text: English when English function
 * words outnumber French ones, French otherwise (no text, or a tie). Deterministic, no model; a
 * person corrects it on the contract screen.
 */
export function detectLanguage(texts: readonly string[]): DocumentLanguage {
  let french = 0;
  let english = 0;
  for (const text of texts)
    for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
      if (FRENCH.has(word)) french++;
      else if (ENGLISH.has(word)) english++;
    }
  return english > french ? "english" : "french";
}
