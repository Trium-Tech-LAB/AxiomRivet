// R90: the offer assumptions register, the pure part: what a model answer may become, and the
// quote of a run before any call.
import { findBannedWords } from "@/i18n/banned-words";
import { locatePassage } from "../assessment/verify";
import { type Price, type Quote, quoteFromSizes } from "../baseline-review/quote";
import type { OfferItemsProposal } from "../llm";
import { AMOUNT_CONTEXT, holdsAmount, maskPassage } from "./amounts";
import type { TenderItemKind } from "./kinds";

export const TENDER_ITEM_STATUSES = ["proposed", "validated", "rejected"] as const;
export type TenderItemStatus = (typeof TENDER_ITEM_STATUSES)[number];
export const TENDER_ITEM_FATES = ["retained", "not_retained", "unknown"] as const;
export type TenderItemFate = (typeof TENDER_ITEM_FATES)[number];
/** The kinds whose fate in the contract a person records. */
export const FATED_KINDS: readonly TenderItemKind[] = ["variant", "option"];

export const ITEM_LIMITS = { text: 1000, label: 100, passage: 2000, modelPassageMin: 10 } as const;

/** One line, no control or format character, trimmed, cut at the register's limit. */
export const oneLine = (text: string, max: number) =>
  text
    .normalize("NFC")
    .replace(/\p{Cf}+/gu, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim()
    .slice(0, max)
    .trim();

export type KeptItem = {
  kind: TenderItemKind;
  text: string;
  passage: string;
  article: string;
  equipment_tag: string;
};

/**
 * What a model answer may become. An item is kept only when its passage is found in the
 * fragment (the exact span of the fragment is what is kept, invariant 2). Its restated text is
 * used unless it holds a banned verdict word or an amount: the passage, its amounts masked
 * (read with the text around it, so that a passage cut between a number and its sign shows no
 * number), stands then for it. An article or a tag that is not written in the passage, or that holds an
 * amount, is dropped. The model decides nothing else: no status, no work package.
 */
export function guardOfferItems(
  fragmentText: string,
  answer: OfferItemsProposal,
): { kept: KeptItem[]; refused: number } {
  const kept: KeptItem[] = [];
  let refused = 0;
  const seen = new Set<string>();
  for (const item of answer.items) {
    const passage = locatePassage(fragmentText, item.passage)?.slice(0, ITEM_LIMITS.passage);
    if (!passage || passage.trim().length < ITEM_LIMITS.modelPassageMin || seen.has(passage)) {
      refused++;
      continue;
    }
    const restated = oneLine(item.text, ITEM_LIMITS.text);
    const usable = restated && findBannedWords(restated).length === 0 && !holdsAmount(restated);
    const at = fragmentText.indexOf(passage);
    const text = usable
      ? restated
      : oneLine(
          maskPassage(
            passage,
            fragmentText.slice(Math.max(0, at - AMOUNT_CONTEXT), Math.max(0, at)),
            at < 0
              ? ""
              : fragmentText.slice(at + passage.length, at + passage.length + AMOUNT_CONTEXT),
          ),
          ITEM_LIMITS.text,
        );
    if (!text || holdsAmount(text)) {
      refused++;
      continue;
    }
    const named = (value: string) => {
      const label = oneLine(value, ITEM_LIMITS.label);
      return label && passage.includes(label) && !holdsAmount(label) ? label : "";
    };
    seen.add(passage);
    kept.push({
      kind: item.kind,
      text,
      passage,
      article: named(item.article),
      equipment_tag: named(item.equipment_tag),
    });
  }
  return { kept, refused };
}

/** The quote of a run: calls, token ranges, and a cost range only from a recorded price. */
export function quoteOfferRun(promptChars: number[], price: Price | null): Quote {
  return quoteFromSizes(promptChars.length, promptChars, price);
}
