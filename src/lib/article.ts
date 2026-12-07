/**
 * The article number to show before a passage, or null when the passage already starts with it
 * (a heading's text carries its own number: "3.2.1 Gaines" is not shown "3.2.1 3.2.1 Gaines").
 */
export function articleBefore(article: string | null | undefined, text: string): string | null {
  if (!article) return null;
  const start = text.trimStart();
  return start.startsWith(article) && !/^[0-9A-Za-z]/.test(start.slice(article.length))
    ? null
    : article;
}
