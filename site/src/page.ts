// The landing page, rendered from a catalog of src/content.ts. Plain HTML and one stylesheet: no
// script, no cookie, no font or image from another site.
import { CONTENT, type Content, type Locale } from "./content.ts";

export const REPOSITORY = "https://github.com/Trium-Tech-LAB/AxiomRivet";
export const INSTALL_GUIDE = `${REPOSITORY}/blob/main/docs/DEPLOY.md#install`;
const SECURITY = `${REPOSITORY}/blob/main/SECURITY.md`;
const ISSUES = `${REPOSITORY}/issues/new`;
export const VIDEO = "/media/presentation-fr.mp4";
export const POSTER = "/media/presentation-fr.jpg";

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

const LOGO = `<svg class="logo" viewBox="0 0 100 90" aria-hidden="true"><path class="logo-a" d="M50 8 L91 80 H70 L50 44 L30 80 H9 Z"/><path class="logo-roof" d="M50 44 L72 57 L72 68 L28 68 L28 57 Z"/><circle cx="50" cy="59" r="6" fill="#111827"/></svg>`;

function list(items: string[], className: string): string {
  return `<ol class="${className}">${items.map((item) => `<li>${e(item)}</li>`).join("")}</ol>`;
}

function section(id: string, title: string, body: string, extra = ""): string {
  return `<section id="${id}" class="section${extra}" aria-labelledby="${id}-title"><h2 id="${id}-title">${e(title)}</h2>${body}</section>`;
}

function examples(c: Content): string {
  const { note, comment, daily } = c.examples;
  return `<p class="tag">${e(c.examples.fictional)}</p>
<div class="grid three">
  <article class="card">
    <h3>${e(note.title)}</h3>
    <div class="box"><span class="label">${e(note.requirement)}</span><strong>${e(note.requirementText)}</strong></div>
    <div class="box"><span class="label">${e(note.values)}</span>${e(note.valuesText)}</div>
    <div class="box gap"><span class="label">${e(note.result)}</span><span class="big">${e(note.resultText)}</span><span class="gap-text">${e(note.gap)}</span></div>
    <p class="person">${e(note.decide)}</p>
  </article>
  <article class="card">
    <h3>${e(comment.title)}</h3>
    <p>${e(comment.propose)}</p>
    <div class="box"><span class="label">${e(comment.remark)}</span>${e(comment.remarkText)}</div>
    <div class="box model"><span class="label">${e(comment.reply)}</span>${e(comment.replyText)}</div>
    <div class="box"><span class="label">${e(comment.passage)}</span><mark>${e(comment.passageText)}</mark></div>
    <p class="person">${e(comment.decide)}</p>
  </article>
  <article class="card">
    <h3>${e(daily.title)}</h3>
    <p>${e(daily.text)}</p>
    <dl class="counts">
      <div><dt>${e(daily.us)}</dt><dd>1</dd></div>
      <div><dt>${e(daily.office)}</dt><dd>3</dd></div>
      <div><dt>${e(daily.manager)}</dt><dd>0</dd></div>
      <div class="late"><dt>${e(daily.late)}</dt><dd>1</dd></div>
    </dl>
  </article>
</div>`;
}

/** The whole page for one language; `origin` makes the canonical and alternate links absolute. */
export function renderPage(locale: Locale, origin: string): string {
  const c = CONTENT[locale];
  const other = CONTENT[locale === "fr" ? "en" : "fr"];
  const nav = c.nav;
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
<meta name="theme-color" content="#111827">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<a class="skip" href="#main">${e(c.skip)}</a>
<p class="preview">${e(c.preview)}</p>
<header class="top">
  <a class="brand" href="${c.path}">${LOGO}<span>Axiom<span class="rivet">Rivet</span></span></a>
  <nav aria-label="${e(nav.label)}">
    <a href="#how">${e(nav.how)}</a>
    <a href="#examples">${e(nav.examples)}</a>
    <a href="#install">${e(nav.install)}</a>
    <a href="#updates">${e(nav.updates)}</a>
    <a href="#bugs">${e(nav.bugs)}</a>
    <a href="${other.path}" hreflang="${other.lang}" lang="${other.lang}" aria-label="${e(nav.languageLabel)}" class="lang">${e(nav.language)}</a>
  </nav>
</header>
<main id="main">
<section class="hero" aria-labelledby="hero-title">
  <div>
    <p class="motto">${e(c.hero.motto)}</p>
    <h1 id="hero-title">${e(c.hero.title)}</h1>
    <p class="intro">${e(c.hero.intro)}</p>
    <p class="actions"><a class="button primary" href="#install">${e(c.hero.install)}</a><a class="button" href="${REPOSITORY}">${e(c.hero.source)}</a></p>
    <p class="small">${e(c.hero.licence)}</p>
  </div>
  <figure class="video">
    <video controls preload="none" poster="${POSTER}" aria-label="${e(c.video.label)}">
      <source src="${VIDEO}" type="video/mp4">
      ${e(c.video.unsupported)}
    </video>
    <figcaption><strong>${e(c.video.title)}</strong> · ${e(c.video.note)}</figcaption>
  </figure>
</section>
${section(
  "problem",
  c.problem.title,
  `<div class="grid five">${c.problem.items
    .map(
      (item) => `<article class="card"><h3>${e(item.title)}</h3><p>${e(item.text)}</p></article>`,
    )
    .join("")}</div>`,
)}
${section(
  "solution",
  c.solution.title,
  `<ul class="grid two plain">${c.solution.items
    .map((item) => `<li class="card">${e(item)}</li>`)
    .join("")}<li class="card person-card">${e(c.solution.decide)}</li></ul>`,
)}
${section(
  "how",
  c.how.title,
  `<ol class="grid three steps">
  <li class="card"><h3>${e(c.how.upload.title)}</h3><p>${e(c.how.upload.text)}</p></li>
  <li class="card"><h3>${e(c.how.read.title)}</h3><p class="box model">${e(c.how.read.ai)}</p><p class="box program">${e(c.how.read.program)}</p></li>
  <li class="card"><h3>${e(c.how.decide.title)}</h3><p class="box person-box">${e(c.how.decide.text)}</p></li>
</ol>
<p class="note">${e(c.how.safeguard)}</p>`,
)}
${section("examples", c.examples.title, examples(c))}
${section(
  "trades",
  c.trades.title,
  `<ul class="grid five plain">${c.trades.items
    .map((item) => `<li class="card trade">${e(item)}</li>`)
    .join("")}</ul><p class="note">${e(c.trades.fire)}</p>`,
)}
${section(
  "install",
  c.install.title,
  `<p class="lead">${e(c.install.intro)}</p>${list(c.install.steps, "numbered")}
<p class="actions"><a class="button primary" href="${INSTALL_GUIDE}">${e(c.install.guide)}</a></p>`,
)}
${section(
  "updates",
  c.updates.title,
  `<p class="lead">${e(c.updates.intro)}</p>${list(c.updates.steps, "numbered")}<p class="note strong">${e(c.updates.trust)}</p>`,
)}
${section(
  "bugs",
  c.bugs.title,
  `<p class="lead">${e(c.bugs.intro)}</p>${list(c.bugs.steps, "numbered")}<p class="note">${e(c.bugs.retention)}</p>
<p class="note">${e(c.bugs.github)} <a href="${ISSUES}">${e(c.bugs.githubLink)}</a></p>`,
)}
${section(
  "limits",
  c.limits.title,
  `<div class="grid three">${c.limits.items
    .map(
      (item) => `<article class="card"><h3>${e(item.title)}</h3><p>${e(item.text)}</p></article>`,
    )
    .join("")}</div>`,
)}
<section class="cta" aria-labelledby="cta-title">
  <h2 id="cta-title">${e(c.cta.title)}</h2>
  <a class="button primary" href="${INSTALL_GUIDE}">${e(c.cta.action)}</a>
</section>
</main>
<footer class="bottom">
  <p><a href="${REPOSITORY}">${e(c.footer.source)}</a> · <a href="${REPOSITORY}/blob/main/LICENSE">${e(c.footer.licence)}</a> · <a href="${SECURITY}">${e(c.footer.security)}</a></p>
  <p class="small">${e(c.footer.privacy)}</p>
</footer>
</body>
</html>
`;
}
