// R81: the quote of a model pass before any call. Pure.
//
// Calls: what the pass's own selection leaves to examine, at most (identical text already
// examined takes its earlier answer without a call). Input tokens: the length of the prompts the
// pass would send, from 4 characters a token (English) down to 2.5 (French, numbers). Output
// tokens: 50 to 1,500 a call, a reasoning model's thinking included. A cost is given only from a
// price a deployment administrator recorded for that model: never an invented one.

import { buildInterfacePrompt } from "../interfaces/prompt";
import { PassageWithheld } from "../reference/passages";
import { buildRequirementPrompt } from "../requirements/prompt";

export const OUTPUT_TOKENS_PER_CALL = { low: 50, high: 1500 } as const;
const CHARS_PER_TOKEN = { low: 4, high: 2.5 } as const;

export type QuoteFragment = {
  text: string;
  article: string | null;
  section_path: string[];
  pieceKind: string | null;
};

export type Price = {
  input_price_per_million: string;
  output_price_per_million: string;
  currency: string;
};

export type Quote = {
  calls: number;
  inputTokens: { low: number; high: number };
  outputTokens: { low: number; high: number };
  cost: { low: number; high: number; currency: string } | null;
};

function promptChars(pass: "requirements" | "interfaces", f: QuoteFragment): number | null {
  const fragment = {
    text: f.text,
    article: f.article,
    sectionPath: f.section_path,
    pieceKind: f.pieceKind,
  };
  try {
    const p =
      pass === "requirements"
        ? buildRequirementPrompt(fragment)
        : buildInterfacePrompt(fragment, [], []);
    return p.system.length + p.user.length;
  } catch (error) {
    if (error instanceof PassageWithheld) return null;
    throw error;
  }
}

export function quoteFor(
  pass: "requirements" | "interfaces",
  calls: number,
  fragments: QuoteFragment[],
  price: Price | null,
): Quote {
  const sizes = fragments.flatMap((f) => {
    const n = promptChars(pass, f);
    return n === null ? [] : [n];
  });
  return quoteFromSizes(calls, sizes, price);
}

/** The quote of `calls` calls whose prompts have these sizes, in characters (R81, R90). */
export function quoteFromSizes(calls: number, sizes: number[], price: Price | null): Quote {
  // The fragments left are not known one by one here: the mean prompt of the scope, times calls.
  const mean = sizes.length === 0 ? 0 : sizes.reduce((a, b) => a + b, 0) / sizes.length;
  const inputTokens = {
    low: Math.round((calls * mean) / CHARS_PER_TOKEN.low),
    high: Math.round((calls * mean) / CHARS_PER_TOKEN.high),
  };
  const outputTokens = {
    low: calls * OUTPUT_TOKENS_PER_CALL.low,
    high: calls * OUTPUT_TOKENS_PER_CALL.high,
  };
  const cost = price
    ? {
        low:
          (inputTokens.low * Number(price.input_price_per_million) +
            outputTokens.low * Number(price.output_price_per_million)) /
          1e6,
        high:
          (inputTokens.high * Number(price.input_price_per_million) +
            outputTokens.high * Number(price.output_price_per_million)) /
          1e6,
        currency: price.currency,
      }
    : null;
  return { calls, inputTokens, outputTokens, cost };
}
