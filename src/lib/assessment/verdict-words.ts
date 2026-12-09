import { findBannedWords } from "@/i18n/banned-words";

/**
 * The verdict words of a reply (invariant 1), as the tool would write it: the passages it cites,
 * quoted source text, are exempt, as they are when a model's proposal is stored. A reply that
 * holds one is not validated and not written into a project manager's sheet.
 */
export function verdictWordsOf(reply: string, citedPassages: string[]): string[] {
  let authored = reply.normalize("NFC");
  // Longest first: a passage that contains another is removed whole.
  for (const passage of [...citedPassages].sort((a, b) => b.length - a.length))
    if (passage.trim()) authored = authored.replaceAll(passage.normalize("NFC"), " ");
  // One word per form found: "conformes" is listed as its singular, a negated form as its root.
  const found: string[] = [];
  for (const word of findBannedWords(authored).sort((a, b) => a.length - b.length))
    if (!found.some((kept) => word.includes(kept))) found.push(word);
  return found;
}
