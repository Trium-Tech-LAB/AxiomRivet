// The frame shared by the documentation and API pages: head, header, footer. The landing page
// (src/page.ts) keeps its own header, with the anchors of its sections, and links to these pages.
import { CONTENT, type Locale } from "./content.ts";
import { QUOTE_TEXT } from "./quote-content.ts";

export const REPOSITORY = "https://github.com/Trium-Tech-LAB/AxiomRivet";
export const SECURITY = `${REPOSITORY}/blob/main/SECURITY.md`;
/**
 * Version of the presentation video and its poster in R2. The objects keep their keys; raising this
 * when they are replaced makes browsers drop the copy they cached for a day.
 */
export const MEDIA_VERSION = "2026-12-19";
export const POSTER = `/media/presentation-fr.jpg?v=${MEDIA_VERSION}`;

/** A file of the repository on GitHub, at the head of `main`. */
export const repo = (path: string) => `${REPOSITORY}/blob/main/${path}`;

/** The pages of the site, per language. French is the site's first language, at the root. */
export const PATHS: Record<
  Locale,
  { home: string; docs: string; api: string; quote: string; thanks: string; legal: string }
> = {
  fr: {
    home: "/",
    docs: "/docs/",
    api: "/docs/api/",
    quote: "/devis/",
    thanks: "/devis/merci/",
    legal: "/mentions-legales/",
  },
  en: {
    home: "/en/",
    docs: "/en/docs/",
    api: "/en/docs/api/",
    quote: "/en/quote/",
    thanks: "/en/quote/thanks/",
    legal: "/en/legal/",
  },
};

/** The OpenAPI document of the application, as the site serves it (src/api-page.ts). */
export const OPENAPI_PATH = "/docs/openapi.json";

/** Escapes text for an HTML text node or a double-quoted attribute. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Escaped text where `code` between backticks becomes <code>. */
export function inline(text: string): string {
  return escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");
}

export const LOGO = `<svg class="logo" viewBox="0 0 100 90" aria-hidden="true"><path d="M50 8 L91 80 H70 L50 44 L30 80 H9 Z" fill="#0a0a0a"/><path d="M50 44 L72 57 L72 68 L28 68 L28 57 Z" fill="#38bdf8"/><circle cx="50" cy="59" r="6" fill="#0a0a0a"/></svg>`;

export type Page = "docs" | "api" | "quote" | "thanks" | "legal";

/** One page of the documentation, in the frame of the site. */
export function shell(options: {
  locale: Locale;
  origin: string;
  page: Page;
  title: string;
  description: string;
  body: string;
}): string {
  const { locale, origin, page, title, description, body } = options;
  const e = escapeHtml;
  const c = CONTENT[locale];
  const otherLocale: Locale = locale === "fr" ? "en" : "fr";
  const other = CONTENT[otherLocale];
  const here = PATHS[locale][page];
  const there = PATHS[otherLocale][page];
  const current = (name: Page) => (name === page ? ' aria-current="page"' : "");
  const brand = `<a class="brand" href="${PATHS[locale].home}">${LOGO}<span>Axiom<span class="rivet">Rivet</span></span></a>`;
  return `<!DOCTYPE html>
<html lang="${c.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)}</title>
<meta name="description" content="${e(description)}">
<link rel="canonical" href="${origin}${here}">
<link rel="alternate" hreflang="fr" href="${origin}${PATHS.fr[page]}">
<link rel="alternate" hreflang="en" href="${origin}${PATHS.en[page]}">
<link rel="alternate" hreflang="x-default" href="${origin}${PATHS.fr[page]}">
<meta property="og:type" content="website">
<meta property="og:title" content="${e(title)}">
<meta property="og:description" content="${e(description)}">
<meta property="og:url" content="${origin}${here}">
<meta property="og:image" content="${origin}${POSTER}">
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/media/geist.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/styles.css">
</head>
<body class="doc-page">
<a class="skip" href="#main">${e(c.skip)}</a>
<header class="top">
  <div class="top-inner">
    ${brand}
    <nav aria-label="${e(c.nav.label)}">
      <a href="${PATHS[locale].home}">${e(c.nav.home)}</a>
      <a href="${PATHS[locale].docs}"${current("docs")}>${e(c.nav.docs)}</a>
      <a href="${PATHS[locale].api}"${current("api")}>${e(c.nav.api)}</a>
    </nav>
    <div class="top-actions">
      <a class="page-link" href="${PATHS[locale].docs}"${current("docs")}>${e(c.nav.docs)}</a>
      <a class="page-link" href="${PATHS[locale].api}"${current("api")}>${e(c.nav.api)}</a>
      <a href="${there}" hreflang="${other.lang}" lang="${other.lang}" aria-label="${e(c.nav.languageLabel)}" class="lang">${e(c.nav.language)}</a>
      <a class="button dark small" href="${REPOSITORY}">${e(c.nav.source)}</a>
    </div>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="bottom">
  ${brand}
  <p><a href="${REPOSITORY}">${e(c.footer.source)}</a> · <a href="${REPOSITORY}/blob/main/LICENSE">${e(c.footer.licence)}</a> · <a href="${SECURITY}">${e(c.footer.security)}</a></p>
  <p class="small">${e(c.footer.privacy)} <a href="${PATHS[locale].legal}">${e(QUOTE_TEXT[locale].footer.legal)}</a></p>
</footer>
</body>
</html>
`;
}
