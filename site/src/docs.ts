// The documentation page (/docs/, /en/docs/), rendered from src/docs-content.ts.
import type { Locale } from "./content.ts";
import { type Block, DOCS } from "./docs-content.ts";
import { escapeHtml, inline, shell } from "./layout.ts";

const e = escapeHtml;

export function blockHtml(b: Block): string {
  switch (b.kind) {
    case "p":
      return `<p>${inline(b.text)}</p>`;
    case "h3":
      return `<h3>${inline(b.text)}</h3>`;
    case "list":
      return `<ul class="doc-list">${b.items.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`;
    case "steps":
      return `<ol class="doc-steps">${b.items.map((item) => `<li>${inline(item)}</li>`).join("")}</ol>`;
    case "note":
      return `<p class="callout">${inline(b.text)}</p>`;
    case "code":
      return `<pre class="code" tabindex="0"><code>${e(b.text)}</code></pre>`;
    case "links":
      return `<ul class="doc-links">${b.items
        .map((link) => `<li><a href="${e(link.href)}">${e(link.label)}</a></li>`)
        .join("")}</ul>`;
    case "table":
      return `<div class="table-wrap" tabindex="0"><table><thead><tr>${b.head
        .map((cell) => `<th scope="col">${e(cell)}</th>`)
        .join("")}</tr></thead><tbody>${b.rows
        .map(
          (row) =>
            `<tr>${row
              .map((cell, i) =>
                i === 0 ? `<th scope="row">${inline(cell)}</th>` : `<td>${inline(cell)}</td>`,
              )
              .join("")}</tr>`,
        )
        .join("")}</tbody></table></div>`;
  }
}

/** Table of contents beside the text on wide screens, above it on narrow ones. */
export function toc(label: string, entries: { id: string; title: string }[]): string {
  return `<nav class="toc" aria-label="${e(label)}"><p class="toc-title">${e(label)}</p><ol>${entries
    .map((entry) => `<li><a href="#${entry.id}">${e(entry.title)}</a></li>`)
    .join("")}</ol></nav>`;
}

const rendered = new Map<string, string>();

export function renderDocs(locale: Locale, origin: string): string {
  const key = `${locale} ${origin}`;
  const cached = rendered.get(key);
  if (cached !== undefined) return cached;
  const c = DOCS[locale];
  const body = `<div class="doc">
  <header class="doc-head">
    <h1>${e(c.title)}</h1>
    <p class="lead">${e(c.intro)}</p>
    <p class="badge"><span class="dot"></span>${e(c.version)}</p>
  </header>
  <div class="doc-grid">
    ${toc(c.toc, c.sections)}
    <div class="doc-body">
${c.sections
  .map(
    (section) =>
      `<section id="${section.id}" aria-labelledby="${section.id}-title"><h2 id="${section.id}-title">${e(section.title)}</h2>${section.blocks.map(blockHtml).join("\n")}</section>`,
  )
  .join("\n")}
    </div>
  </div>
</div>`;
  const html = shell({
    locale,
    origin,
    page: "docs",
    title: c.meta.title,
    description: c.meta.description,
    body,
  });
  rendered.set(key, html);
  return html;
}
