import { findBannedWords } from "@/i18n/banned-words";
import { withoutQuotedPassages } from "./verify";

/**
 * The verdict words of a reply (invariant 1), as the tool would write it: a quotation, between
 * quotation marks, of a passage it cites is quoted source text and exempt, as it is when a
 * model's proposal is stored; the same words written outside quotation marks are not. A reply
 * that holds one is not validated and not written into a project manager's sheet.
 */
export function verdictWordsOf(reply: string, citedPassages: string[]): string[] {
  const authored = withoutQuotedPassages(reply, citedPassages);
  // One word per form found: "conformes" is listed as its singular, a negated form as its root.
  const found: string[] = [];
  for (const word of findBannedWords(authored).sort((a, b) => a.length - b.length))
    if (!found.some((kept) => word.includes(kept))) found.push(word);
  return found;
}
