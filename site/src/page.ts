// The landing page, rendered from a catalog of src/content.ts. Plain HTML and one stylesheet: no
// script, no cookie, nothing loaded from another site (the font and the pictures come from the
// site's own R2 bucket, under /media/).
import { CONTENT, type Content, type Locale } from "./content.ts";

export const REPOSITORY = "https://github.com/Trium-Tech-LAB/AxiomRivet";
export const INSTALL_GUIDE = `${REPOSITORY}/blob/main/docs/DEPLOY.md#install`;
const SECURITY = `${REPOSITORY}/blob/main/SECURITY.md`;
const ISSUES = `${REPOSITORY}/issues/new`;
export const VIDEO = "/media/presentation-fr.mp4";
export const POSTER = "/media/presentation-fr.jpg";
export const SCREEN_TODAY = "/media/app-today-fr.webp";
export const SCREEN_COMMENTS = "/media/app-comments-fr.webp";

/** Escapes text for an HTML text node or a double-quoted attribute. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const e = escapeHtml;

const LOGO = `<svg class="logo" viewBox="0 0 100 90" aria-hidden="true"><path d="M50 8 L91 80 H70 L50 44 L30 80 H9 Z" fill="#0a0a0a"/><path d="M50 44 L72 57 L72 68 L28 68 L28 57 Z" fill="#38bdf8"/><circle cx="50" cy="59" r="6" fill="#0a0a0a"/></svg>`;

/** Small line icons, drawn for this site. */
const ICON = {
  check: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  arrow: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M4 10h11m-4-4 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  play: `<svg viewBox="0 0 20 20" aria-hidden="true" class="icon"><path d="M7 5.5v9l7-4.5z" fill="currentColor"/></svg>`,
};

const two = (i: number) => String(i + 1).padStart(2, "0");

function steps(items: string[]): string {
  return `<ol class="steps-list">${items
    .map((item, i) => `<li><span class="num">${two(i)}</span><p>${e(item)}</p></li>`)
    .join("")}</ol>`;
}

function browser(src: string, alt: string, eager: boolean): string {
  const loading = eager ? 'fetchpriority="high"' : 'loading="lazy"';
  return `<div class="browser"><div class="browser-bar" aria-hidden="true"><span></span><span></span><span></span></div><img src="${src}" alt="${e(alt)}" width="1280" height="832" ${loading} decoding="async"></div>`;
}

function examples(c: Content): string {
  const { note, comment, daily } = c.examples;
  return `<div class="examples">
  <article class="example">
    <h3>${e(note.title)}</h3>
    <div class="field"><span class="label">${e(note.requirement)}</span><strong>${e(note.requirementText)}</strong></div>
    <div class="field"><span class="label">${e(note.values)}</span>${e(note.valuesText)}</div>
    <div class="field gap"><span class="label">${e(note.result)}</span><span class="big">${e(note.resultText)}</span><span class="gap-text">${e(note.gap)}</span></div>
    <p class="you">${e(note.decide)}</p>
  </article>
  <article class="example">
    <h3>${e(comment.title)}</h3>
    <p class="muted">${e(comment.propose)}</p>
    <div class="field"><span class="label">${e(comment.remark)}</span>${e(comment.remarkText)}</div>
    <div class="field model"><span class="label">${e(comment.reply)}</span>${e(comment.replyText)}</div>
    <div class="field"><span class="label">${e(comment.passage)}</span><mark>${e(comment.passageText)}</mark></div>
    <p class="you">${e(comment.decide)}</p>
  </article>
  <article class="example">
    <h3>${e(daily.title)}</h3>
    <p class="muted">${e(daily.text)}</p>
    <dl class="counts">
      <div><dt>${e(daily.us)}</dt><dd>1</dd></div>
      <div><dt>${e(daily.office)}</dt><dd>3</dd></div>
      <div><dt>${e(daily.manager)}</dt><dd>0</dd></div>
      <div class="late"><dt>${e(daily.late)}</dt><dd>1</dd></div>
    </dl>
  </article>
</div>`;
}

/** A section with its heading on the left and its body on the right, on wide screens. */
function split(id: string, title: string, intro: string, body: string): string {
  const lead = intro ? `<p class="lead">${e(intro)}</p>` : "";
  return `<section id="${id}" class="section split" aria-labelledby="${id}-title">
  <div class="split-head"><h2 id="${id}-title">${e(title)}</h2>${lead}</div>
  <div class="split-body">${body}</div>
</section>`;
}

/** The whole page for one language; `origin` makes the canonical and alternate links absolute. */
export function renderPage(locale: Locale, origin: string): string {
  const c = CONTENT[locale];
  const other = CONTENT[locale === "fr" ? "en" : "fr"];
  const nav = c.nav;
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
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/media/geist.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<a class="skip" href="#main">${e(c.skip)}</a>
<header class="top">
  <div class="top-inner">
    ${brand}
    <nav aria-label="${e(nav.label)}">
      <a href="#how">${e(nav.how)}</a>
      <a href="#examples">${e(nav.examples)}</a>
      <a href="#install">${e(nav.install)}</a>
      <a href="#updates">${e(nav.updates)}</a>
      <a href="#bugs">${e(nav.bugs)}</a>
    </nav>
    <div class="top-actions">
      <a href="${other.path}" hreflang="${other.lang}" lang="${other.lang}" aria-label="${e(nav.languageLabel)}" class="lang">${e(nav.language)}</a>
      <a class="button dark small" href="${REPOSITORY}">${e(nav.source)}</a>
    </div>
  </div>
</header>
<main id="main">
<section class="hero" aria-labelledby="hero-title">
  <div class="grid-bg" aria-hidden="true"></div>
  <p class="badge rise"><span class="dot"></span>${e(c.preview)}</p>
  <h1 id="hero-title" class="rise">${e(c.hero.title)}</h1>
  <p class="hero-intro rise">${e(c.hero.intro)}</p>
  <p class="actions rise"><a class="button dark" href="#install">${e(c.hero.install)} ${ICON.arrow}</a><a class="button light" href="#video">${ICON.play} ${e(c.video.title)}</a></p>
  <div class="hero-shot rise">${browser(SCREEN_TODAY, c.product.today.alt, true)}</div>
</section>
<ul class="proof" aria-label="${e(c.hero.motto)}">${c.proof.map((item) => `<li>${ICON.check}${e(item)}</li>`).join("")}</ul>
${split(
  "problem",
  c.problem.title,
  "",
  `<ol class="rows">${c.problem.items
    .map(
      (item, i) =>
        `<li><span class="num">${two(i)}</span><div><h3>${e(item.title)}</h3><p>${e(item.text)}</p></div></li>`,
    )
    .join("")}</ol>`,
)}
<section id="solution" class="section statement" aria-labelledby="solution-title">
  <h2 class="eyebrow" id="solution-title">${e(c.solution.title)}</h2>
  <p class="big-lines">${c.solution.items.map((item) => `<span>${e(item)}</span>`).join(" ")} <strong>${e(c.solution.decide)}</strong></p>
</section>
<section id="how" class="section" aria-labelledby="how-title">
  <h2 id="how-title" class="center">${e(c.how.title)}</h2>
  <ol class="how">
    <li><span class="step">01</span><h3>${e(c.how.upload.title)}</h3><p>${e(c.how.upload.text)}</p></li>
    <li><span class="step">02</span><h3>${e(c.how.read.title)}</h3><p class="chip model">${e(c.how.read.ai)}</p><p class="chip program">${e(c.how.read.program)}</p></li>
    <li><span class="step">03</span><h3>${e(c.how.decide.title)}</h3><p class="chip person">${e(c.how.decide.text)}</p></li>
  </ol>
  <p class="note center">${e(c.how.safeguard)}</p>
</section>
<section id="product" class="section" aria-labelledby="product-title">
  <h2 id="product-title" class="center">${e(c.product.title)}</h2>
  <p class="lead center">${e(c.product.intro)}</p>
  <div class="shots">
    <figure>${browser(SCREEN_TODAY, c.product.today.alt, false)}<figcaption>${e(c.product.today.caption)}</figcaption></figure>
    <figure>${browser(SCREEN_COMMENTS, c.product.comments.alt, false)}<figcaption>${e(c.product.comments.caption)}</figcaption></figure>
  </div>
</section>
<section id="examples" class="section" aria-labelledby="examples-title">
  <h2 id="examples-title" class="center">${e(c.examples.title)}</h2>
  <p class="center"><span class="tag">${e(c.examples.fictional)}</span></p>
  ${examples(c)}
</section>
<section id="video" class="section" aria-labelledby="video-title">
  <h2 id="video-title" class="center">${e(c.video.title)}</h2>
  <figure class="video">
    <video controls preload="none" poster="${POSTER}" aria-label="${e(c.video.label)}">
      <source src="${VIDEO}" type="video/mp4">
      ${e(c.video.unsupported)}
    </video>
    <figcaption>${e(c.video.note)}</figcaption>
  </figure>
</section>
<section id="trades" class="section" aria-labelledby="trades-title">
  <h2 id="trades-title" class="center">${e(c.trades.title)}</h2>
  <ul class="trades">${c.trades.items.map((item) => `<li>${e(item)}</li>`).join("")}</ul>
  <p class="note center">${e(c.trades.fire)}</p>
</section>
${split(
  "install",
  c.install.title,
  c.install.intro,
  `${steps(c.install.steps)}<p class="actions"><a class="button dark" href="${INSTALL_GUIDE}">${e(c.install.guide)} ${ICON.arrow}</a></p>`,
)}
${split("updates", c.updates.title, c.updates.intro, `${steps(c.updates.steps)}<p class="callout">${e(c.updates.trust)}</p>`)}
${split(
  "bugs",
  c.bugs.title,
  c.bugs.intro,
  `${steps(c.bugs.steps)}<p class="note">${e(c.bugs.retention)}</p><p class="note">${e(c.bugs.github)} <a href="${ISSUES}">${e(c.bugs.githubLink)}</a></p>`,
)}
<section id="limits" class="section" aria-labelledby="limits-title">
  <h2 id="limits-title" class="center">${e(c.limits.title)}</h2>
  <div class="limits">${c.limits.items
    .map((item) => `<article><h3>${e(item.title)}</h3><p>${e(item.text)}</p></article>`)
    .join("")}</div>
</section>
<section class="cta" aria-labelledby="cta-title">
  <h2 id="cta-title">${e(c.cta.title)}</h2>
  <p class="actions center-actions"><a class="button dark" href="${INSTALL_GUIDE}">${e(c.cta.action)} ${ICON.arrow}</a><a class="button light" href="${REPOSITORY}">${e(c.hero.source)}</a></p>
  <p class="small">${e(c.hero.licence)}</p>
</section>
</main>
<footer class="bottom">
  ${brand}
  <p><a href="${REPOSITORY}">${e(c.footer.source)}</a> · <a href="${REPOSITORY}/blob/main/LICENSE">${e(c.footer.licence)}</a> · <a href="${SECURITY}">${e(c.footer.security)}</a></p>
  <p class="small">${e(c.footer.privacy)}</p>
</footer>
</body>
</html>
`;
}
