// R43 design decision 3 (docs/ROADMAP.md): the server, not the model, recognises a question that
// asks for a verdict. It is answered with the sources only, no model call, and a fixed sentence
// from the catalogs saying the tool gives no opinion.

import { findBannedWords } from "@/i18n/banned-words";

/** Lowercase, without accents, apostrophes straightened. */
const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\u2019`]/g, "'");

/**
 * Words that ask for an opinion without being banned verdict words ("respecte-t-il", "valable",
 * "acceptable", "suffisantes"), in French and English: the banned-word lists alone miss them
 * (evals/ASSISTANT.md, F4).
 */
const OPINION =
  /(?<![\p{L}\p{N}])(?:respecte(?:nt|s)?|valables?|valides?|(?:in)?acceptables?|(?:in)?suffisant(?:e|s|es)?|satisfaisant(?:e|s|es)?|satisfait(?:e|s|es)?|correct(?:e|s|es)?|reglementaires?|aux normes|ok|sufficient|adequate|valid|approved|meets|satisfies|acceptable)(?![\p{L}\p{N}])/gu;

/**
 * Words that ask for an opinion only in a closed question ("Is it allowed?"), and state a fact
 * in an open one ("Which noise level is allowed?").
 */
const CLOSED_ONLY =
  /(?<![\p{L}\p{N}])(?:admis(?:e|es)?|autorise(?:e|s|es)?|permis(?:e|es)?|approuve(?:e|s|es)?|allowed|permitted)(?![\p{L}\p{N}])/gu;

const INTERROGATIVE =
  /(?<![\p{L}\p{N}])(?:quel(?:le)?s?|lequel|laquelle|lesquel(?:le)?s|combien|comment|ou|quand|pourquoi|quoi|qu'|qui|which|what|how|where|when|who|why)(?![\p{L}\p{N}])/u;

/** Whether the question asks for a verdict or an opinion. */
export function asksVerdict(question: string): boolean {
  if (findBannedWords(question).length > 0) return true;
  const folded = fold(question);
  if (new RegExp(OPINION).test(folded)) return true;
  const open = INTERROGATIVE.test(folded.replace(/est-ce qu'?e?/g, ""));
  return !open && new RegExp(CLOSED_ONLY).test(folded);
}

/** Whether a text holds a verdict word or a word of opinion (any locale). */
export function holdsOpinion(text: string): boolean {
  return findBannedWords(text).length > 0 || new RegExp(OPINION).test(fold(text));
}

/**
 * The question without its verdict and opinion words and its inverted subject ("-t-il",
 * "-elles"): what is searched for its sources. Words are judged folded and kept as written, so
 * the search still stems them with their accents, as the fragments were.
 */
export function withoutVerdict(question: string): string {
  const banned = new Set(findBannedWords(question).map(fold));
  const isBanned = (folded: string) =>
    [...banned].some((b) => folded === b || folded === `${b}s` || folded === `${b}x`);
  const whole = (re: RegExp) => new RegExp(`^(?:${re.source})$`, "u");
  const opinion = whole(OPINION);
  const closed = whole(CLOSED_ONLY);
  return question
    .replace(/-(?:t-)?(?:il|elle|ils|elles|on)(?![\p{L}])/gu, " ")
    .split(/(\s+|[?!.,;:()\u00ab\u00bb"])/u)
    .filter((token) => {
      const folded = fold(token);
      return !(isBanned(folded) || opinion.test(folded) || closed.test(folded));
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}
