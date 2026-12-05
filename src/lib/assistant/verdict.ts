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
  /(?<![\p{L}\p{N}])(?:respecte(?:nt|s)?|valables?|valides?|(?:in)?acceptables?|(?:in)?suffisant(?:e|s|es)?|suffi(?:t|sent|re|ra|rait|raient)|convien(?:t|nent|drait)|convenables?|satisfaisant(?:e|s|es)?|satisfait(?:e|s|es)?|correct(?:e|s|es)?|reglementaires?|aux normes|ok|sufficient|enough|adequate|valid|approved|meets?|satisf(?:y|ies)|acceptable)(?![\p{L}\p{N}])/gu;

/**
 * Words that ask for an opinion only in a closed question ("Is it allowed?"), and state a fact
 * in an open one ("Which noise level is allowed?").
 */
const CLOSED_ONLY =
  /(?<![\p{L}\p{N}])(?:admis(?:e|es)?|autorise(?:e|s|es)?|permis(?:e|es)?|approuve(?:e|s|es)?|allowed|permitted)(?![\p{L}\p{N}])/gu;

// Folded, "o\u00f9" (where) and "ou" (or) are one word: "o\u00f9" is tested before folding.
const INTERROGATIVE =
  /(?<![\p{L}\p{N}])(?:quel(?:le)?s?|lequel|laquelle|lesquel(?:le)?s|combien|comment|quand|pourquoi|quoi|qu'|qui|which|what|how|where|when|who|why)(?![\p{L}\p{N}])/u;
const WHERE = /(?<![\p{L}\p{N}])o\u00f9(?![\p{L}\p{N}])/iu;

/**
 * A closed question by its form, whatever else it holds: it starts with an English auxiliary, with
 * "est-ce que", or with a verb and its inverted subject ("Peut-on", "Faut-il", "Est-il").
 */
const CLOSED_FORM =
  /^\s*(?:(?:is|are|was|were|do|does|did|can|could|may|might|must|shall|should|will|would|has|have)\b|est-ce\s+qu|[\p{L}]+-(?:t-)?(?:il|elle|ils|elles|on|je|nous|vous)\b)/iu;

/** Asking for permission in a closed question ("Peut-on poser...", "Can we use..."). */
const MAY =
  /^\s*(?:(?:can|could|may)\s+(?:we|i|one|you|they|it|the|a|an)\b|(?:peut|peuvent|pouvons|pourrait|pourrions|faut)-(?:t-)?(?:il|elle|ils|elles|on|nous)\b)/iu;

/** Whether the question asks for a verdict or an opinion. */
export function asksVerdict(question: string): boolean {
  if (findBannedWords(question).length > 0) return true;
  const folded = fold(question);
  if (new RegExp(OPINION).test(folded)) return true;
  if (MAY.test(folded)) return true;
  const closedForm = CLOSED_FORM.test(folded);
  const open =
    !closedForm &&
    (INTERROGATIVE.test(folded.replace(/est-ce qu'?e?/g, "")) || WHERE.test(question));
  return !open && new RegExp(CLOSED_ONLY).test(folded);
}

/** "Oui", "non", "yes", "no" opening a sentence: an answer to a closed question. */
const YES_NO = /^\s*(?:oui|non|si|yes|no)(?![\p{L}\p{N}])/iu;

/**
 * Whether a text the model wrote holds a verdict word, a word of opinion, a word of permission
 * ("autoris\u00e9", "allowed") or opens with yes or no (any locale). Stricter than the request
 * check: the model's own words state facts and quote, they never grant.
 */
export function holdsOpinion(text: string): boolean {
  const folded = fold(text);
  return (
    findBannedWords(text).length > 0 ||
    new RegExp(OPINION).test(folded) ||
    new RegExp(CLOSED_ONLY).test(folded) ||
    YES_NO.test(folded)
  );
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
