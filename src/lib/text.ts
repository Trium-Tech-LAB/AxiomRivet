/**
 * Text read from an imported document, as stored: control characters removed (Postgres refuses
 * NUL, and the others are invisible noise from PDF text layers), tab and line breaks kept, NFC.
 */
export function cleanText(text: string): string {
  let kept = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 32 ? code !== 127 : code === 9 || code === 10 || code === 13) kept += char;
  }
  return kept.normalize("NFC");
}
