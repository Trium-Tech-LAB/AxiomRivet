// The landing page, rendered from a catalog of src/content.ts. Plain HTML, one stylesheet and one
// small script of the site's own (public/site.js, which only starts the scenes when they come into
// view): no cookie, no analytics, nothing loaded from another site (the font, the video and its
// poster come from the site's own R2 bucket, under /media/; the equipment renders from public/art/).
import { CONTENT, type Content, type Locale } from "./content.ts";
import { escapeHtml, LOGO, MEDIA_VERSION, PATHS, POSTER, REPOSITORY, SECURITY } from "./layout.ts";
import { QUOTE_TEXT } from "./quote-content.ts";
import { heroScene, ROLE_KEYS, roleScene } from "./scenes.ts";

export { escapeHtml, POSTER, REPOSITORY };
export const INSTALL_GUIDE = `${REPOSITORY}/blob/main/docs/DEPLOY.md#install`;
export const RELEASES = `${REPOSITORY}/releases`;
const ISSUES = `${REPOSITORY}/issues/new`;
export const VIDEO = `/media/presentation-fr.mp4?v=${MEDIA_VERSION}`;

const e = escapeHtml;

/** Small line icons, drawn for this site. */
const ICON = {
  arrow: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M4 10h11m-4-4 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  out: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M7 13l6-6m-5 0h5v5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  github: `<svg viewBox="0 0 24 24" aria-hidden="true" class="icon"><path fill="currentColor" d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.27 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z"/></svg>`,
  quote: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M4 5h12v8H9l-4 3v-3H4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  layers: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="m10 3 7 3.5-7 3.5-7-3.5zm-7 7 7 3.5 7-3.5M3 13.5 10 17l7-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  chain: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-1 1m.4 4.6a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l1-1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  shield: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M10 2.8 16 5v4.6c0 3.6-2.5 6.3-6 7.6-3.5-1.3-6-4-6-7.6V5zm-3 7.4 2.1 2.1L13.4 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`,
  plus: `<svg viewBox="0 0 20 20" aria-hidden="true" class="faq-sign"><path d="M10 4.5v11M4.5 10h11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  spark: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M10 3v4m0 6v4M3 10h4m6 0h4M5.5 5.5l2 2m5 5 2 2m0-9-2 2m-5 5-2 2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  route: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><circle cx="5" cy="5" r="2" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="15" cy="15" r="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7 5h5a2.5 2.5 0 0 1 0 5H8a2.5 2.5 0 0 0 0 5h5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`,
  people: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><circle cx="7.5" cy="7" r="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="13.5" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 16a4.5 4.5 0 0 1 9 0m1-3.2A3.5 3.5 0 0 1 17 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  sort: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M4 5h12M4 10h8M4 15h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  inbox: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M3.5 11 5.5 4.5h9l2 6.5v4.5h-13zm0 0H7l1 2h4l1-2h3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  download: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M10 3.5v9m-3.5-3.5L10 12.5 13.5 9M4 15.5h12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  play: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M7 5.5v9l7-4.5z" fill="currentColor"/></svg>`,
};

/**
 * A rendered piece of equipment, from public/art/ (modelled by site/art/objects.py). Decorative.
 * `depth` moves it with the pointer and the scroll (public/site.js), by the depth its class sets
 * in public/styles.css (--d); `pop`
 * lets it appear when it comes into view; `spin` plays the animated render, with the still image
 * when the reader asked for less motion.
 */
function art(
  name: string,
  className: string,
  options: { depth?: boolean; pop?: boolean; spin?: boolean } = {},
): string {
  const classes = `art ${className}${options.pop ? " pop" : ""}`;
  const depth = options.depth ? " data-depth" : "";
  const img = `<img class="${classes}"${depth} src="/art/${name}${options.spin ? "-spin" : ""}.webp" alt="" aria-hidden="true" decoding="async">`;
  if (!options.spin) return img;
  return `<picture><source srcset="/art/${name}.webp" media="(prefers-reduced-motion: reduce)">${img}</picture>`;
}

const TRAIL_ICONS = [ICON.layers, ICON.quote, ICON.chain, ICON.shield];
const CHANGE_ICONS = [
  [ICON.spark, "sky"],
  [ICON.route, "amber"],
  [ICON.people, "violet"],
  [ICON.sort, "rose"],
  [ICON.inbox, "teal"],
  [ICON.download, "lime"],
] as const;

function header(c: Content, locale: Locale, other: Content, quotes: boolean): string {
  const brand = `<a class="brand" href="${c.path}">${LOGO}<span>Axiom<span class="rivet">Rivet</span></span></a>`;
  return `<header class="top home-top">
  <div class="top-inner">
    ${brand}
    <nav class="home-nav" aria-label="${e(c.nav.label)}">
      ${quotes ? `<a class="page-link" href="${PATHS[locale].quote}">${e(QUOTE_TEXT[locale].top.nav)}</a>` : ""}
      <a class="page-link" href="${PATHS[locale].docs}">${e(c.nav.docs)}</a>
      <a class="page-link" href="${PATHS[locale].api}">${e(c.nav.api)}</a>
      <a href="${other.path}" hreflang="${other.lang}" lang="${other.lang}" aria-label="${e(c.nav.languageLabel)}" class="lang">${e(c.nav.language)}</a>
      <a class="pill" href="${REPOSITORY}">${ICON.github}<span>${e(c.nav.github)}</span></a>
      <a class="pill accent" href="#install">${e(c.nav.install)}</a>
    </nav>
  </div>
</header>`;
}

/**
 * The free installation stays the first action; while the quote form is open, the second button
 * offers to have it installed on a quote, and the link to the code moves to the line below.
 */
function hero(c: Content, locale: Locale, quotes: boolean): string {
  const h = c.hero;
  const top = QUOTE_TEXT[locale].top;
  const second = quotes
    ? `<a class="pill big" href="${PATHS[locale].quote}"><span>${e(QUOTE_TEXT[locale].footer.quote)}</span></a>`
    : `<a class="pill big" href="${REPOSITORY}">${ICON.github}<span>${e(h.source)}</span></a>`;
  const code = quotes ? ` · <a href="${REPOSITORY}">${e(top.source)}</a>` : "";
  return `<section class="hero2" aria-labelledby="hero-title">
  <div class="hero-art" aria-hidden="true">${art("fan", "a-fan float", { depth: true, spin: true })}${art("duct", "a-duct float slow", { depth: true })}${art("sprinkler", "a-sprinkler float", { depth: true })}${art("valve", "a-valve float slow", { depth: true })}</div>
  <p class="eyebrow-pill">${e(h.badge)}</p>
  <h1 id="hero-title">${e(h.title)}</h1>
  <p class="hero-lead">${e(h.intro)}</p>
  <p class="actions center-actions"><a class="pill big accent" href="#install">${e(h.install)}</a>${second}</p>
  <p class="fine">${e(h.fine)} <a href="${INSTALL_GUIDE}">${e(h.guide)}</a>${code}</p>
  ${heroScene(c)}
</section>`;
}

function guarantees(c: Content, locale: Locale): string {
  const g = c.guarantees;
  return `<section id="guarantees" class="block" aria-labelledby="guarantees-title">
  <h2 id="guarantees-title">${e(g.title)}</h2>
  <p class="sub">${e(g.intro)}</p>
  <ul class="stats">${g.items
    .map(
      (item) =>
        `<li><p class="stat-figure">${e(item.figure)}</p><p class="stat-label">${e(item.label)}</p><p class="stat-text">${e(item.text)}</p></li>`,
    )
    .join("")}</ul>
  <p class="center"><a class="quiet" href="${PATHS[locale].docs}#principles">${e(g.more)}</a></p>
</section>`;
}

function roles(c: Content): string {
  const r = c.roles;
  return `<section id="roles" class="block" aria-labelledby="roles-title">
  <h2 id="roles-title">${e(r.title)}</h2>
  <p class="sub">${e(r.intro)}</p>
  <div class="role-box">${ROLE_KEYS.map((key) => {
    const role = r[key];
    return `<article class="role-row">
    ${roleScene(r, key)}
    <div class="role-text"><p class="mono">${e(role.name)}</p><h3>${e(role.title)}</h3>${role.text.map((p) => `<p>${e(p)}</p>`).join("")}</div>
  </article>`;
  }).join("")}</div>
</section>`;
}

function trail(c: Content, locale: Locale): string {
  const t = c.trail;
  return `<section id="trail" class="block" aria-labelledby="trail-title">
  <div class="trail-head">${art("damper", "a-damper float slow", { pop: true })}<h2 id="trail-title">${e(t.title)}</h2></div>
  <ul class="trail">${t.items
    .map(
      (item, i) =>
        `<li><h3>${TRAIL_ICONS[i] ?? ""}${e(item.title)}</h3><p>${e(item.text)}</p></li>`,
    )
    .join("")}</ul>
  <p class="center small-note"><a class="quiet" href="${PATHS[locale].docs}#concepts">${e(t.more)}</a></p>
</section>`;
}

function trades(c: Content): string {
  const t = c.trades;
  return `<section id="trades" class="block" aria-labelledby="trades-title">
  <h2 id="trades-title">${e(t.title)}</h2>
  <p class="sub">${e(t.intro)}</p>
  <ul class="trade-strip" tabindex="0" aria-label="${e(t.title)}">${t.items
    .map(
      (item) =>
        `<li class="trade tone-${item.tone}">${art(item.art, "trade-art", { pop: true })}<p class="mono">${e(item.category)}</p><h3>${e(item.title)}</h3><p>${e(item.text)}</p></li>`,
    )
    .join("")}</ul>
  <p class="center small-note">${e(t.fire)}</p>
</section>`;
}

function video(c: Content): string {
  const v = c.video;
  return `<section id="video" class="block" aria-labelledby="video-title">
  <h2 id="video-title">${e(v.title)}</h2>
  <p class="sub">${e(v.intro)}</p>
  <figure class="video2">
    <video controls preload="none" poster="${POSTER}" aria-label="${e(v.label)}">
      <source src="${VIDEO}" type="video/mp4">
      ${e(v.unsupported)}
    </video>
  </figure>
</section>`;
}

function changes(c: Content): string {
  const ch = c.changes;
  return `<section id="changes" class="block" aria-labelledby="changes-title">
  <h2 id="changes-title">${e(ch.title)}</h2>
  <p class="sub">${e(ch.intro)} <a href="${RELEASES}">${e(ch.all)}</a></p>
  <ul class="changes">${ch.items
    .map((item, i) => {
      const [icon, tone] = CHANGE_ICONS[i % CHANGE_ICONS.length] ?? CHANGE_ICONS[0];
      return `<li><span class="dot-icon tone-${tone}">${icon}</span><p><strong>${e(item.title)}</strong> ${e(item.text)}</p></li>`;
    })
    .join("")}</ul>
</section>`;
}

function server(c: Content): string {
  const s = c.server;
  return `<section id="install" class="block" aria-labelledby="install-title">
  <h2 id="install-title">${e(s.title)}</h2>
  <p class="sub">${e(s.intro)}</p>
  <div class="columns">${s.columns
    .map(
      (col) =>
        `<article class="column"><h3>${e(col.title)}</h3><ol>${col.steps.map((step) => `<li>${e(step)}</li>`).join("")}</ol></article>`,
    )
    .join("")}</div>
  <p class="trust">${e(s.trust)}</p>
  <p class="center"><a class="pill big accent" href="${INSTALL_GUIDE}">${e(s.guide)} ${ICON.arrow}</a></p>
</section>`;
}

/** Installation and support on a quote; shown only while the quote form is open. */
function services(locale: Locale): string {
  const q = QUOTE_TEXT[locale].section;
  return `<section id="services" class="block" aria-labelledby="services-title">
  <h2 id="services-title">${e(q.title)}</h2>
  <p class="sub">${e(q.intro)}</p>
  <div class="columns offers">${q.offers
    .map(
      (offer) =>
        `<article class="column offer offer-${offer.id}"><h3>${e(offer.title)}</h3><p>${e(offer.text)}</p></article>`,
    )
    .join("")}</div>
  <p class="trust">${e(q.note)}</p>
  <p class="center"><a class="pill big accent" href="${PATHS[locale].quote}">${e(q.action)} ${ICON.arrow}</a></p>
</section>`;
}

function faq(c: Content): string {
  const f = c.faq;
  return `<section id="faq" class="block" aria-labelledby="faq-title">
  <h2 id="faq-title">${e(f.title)}</h2>
  <div class="faq">${f.items
    .map(
      (item) =>
        `<details><summary><span>${e(item.q)}</span>${ICON.plus}</summary><p>${e(item.a)}</p></details>`,
    )
    .join("")}</div>
</section>`;
}

function closing(c: Content, locale: Locale): string {
  return `<section class="cta2" aria-labelledby="cta-title">
  <h2 id="cta-title">${e(c.cta.title)}</h2>
  ${art("tray", "a-tray float", { pop: true })}
  <p class="center"><a class="pill big accent" href="${INSTALL_GUIDE}">${e(c.cta.action)}</a></p>
</section>
<aside class="about" aria-labelledby="about-title">
  <h2 id="about-title">${e(c.about.title)}</h2>
  <p>${e(c.about.text)}</p>
  <p class="about-links"><a href="${PATHS[locale].docs}">${e(c.about.docs)} ${ICON.out}</a><a href="${ISSUES}">${e(c.about.issue)} ${ICON.out}</a></p>
</aside>`;
}

/** The whole page for one language; `origin` makes the canonical and alternate links absolute. */
export function renderPage(
  locale: Locale,
  origin: string,
  options: { quotes?: boolean } = {},
): string {
  const c = CONTENT[locale];
  const other = CONTENT[locale === "fr" ? "en" : "fr"];
  const brand = `<a class="brand" href="${c.path}">${LOGO}<span>Axiom<span class="rivet">Rivet</span></span></a>`;
  return `<!DOCTYPE html>
<html lang="${c.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(c.meta.title)}</title>
<meta name="description" content="${e(c.meta.description)}">
<link rel="canonical" href="${origin}${c.path}">
<link rel="alternate" hreflang="fr" href="${origin}/">
<link rel="alternate" hreflang="en" href="${origin}/en/">
<link rel="alternate" hreflang="x-default" href="${origin}/">
<meta property="og:type" content="website">
<meta property="og:title" content="${e(c.meta.title)}">
<meta property="og:description" content="${e(c.meta.description)}">
<meta property="og:url" content="${origin}${c.path}">
<meta property="og:image" content="${origin}${POSTER}">
<meta name="theme-color" content="#fafafa">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/media/geist.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/styles.css">
<noscript><link rel="stylesheet" href="/noscript.css"></noscript>
<script src="/site.js" defer></script>
</head>
<body class="home">
<a class="skip" href="#main">${e(c.skip)}</a>
${header(c, locale, other, options.quotes === true)}
<main id="main">
${hero(c, locale, options.quotes === true)}
${guarantees(c, locale)}
${roles(c)}
${trail(c, locale)}
${trades(c)}
${video(c)}
${changes(c)}
${server(c)}
${options.quotes === true ? services(locale) : ""}
${faq(c)}
${closing(c, locale)}
</main>
<footer class="bottom">
  ${brand}
  <p><a href="${PATHS[locale].docs}">${e(c.nav.docs)}</a> · <a href="${PATHS[locale].api}">${e(c.nav.api)}</a> · <a href="${REPOSITORY}">${e(c.footer.source)}</a> · <a href="${REPOSITORY}/blob/main/LICENSE">${e(c.footer.licence)}</a> · <a href="${SECURITY}">${e(c.footer.security)}</a></p>
  <p class="small">${e(c.footer.privacy)} <a href="${PATHS[locale].legal}">${e(QUOTE_TEXT[locale].footer.legal)}</a></p>
</footer>
</body>
</html>
`;
}
