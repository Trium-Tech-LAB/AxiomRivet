// The quote request page, its thank-you page and the legal notice, in the frame of the
// documentation pages (src/layout.ts). The form is plain HTML posted to its own page: it works
// without the site's script, and a refused field brings the form back with what was typed.
import { CONTENT, type Locale } from "./content.ts";
import { escapeHtml as e, PATHS, shell } from "./layout.ts";
import {
  FIELD,
  HOSTING,
  type LegalNotice,
  QUOTE_LIMITS,
  type QuoteField,
  SERVICES,
  TEAM_SIZES,
  TRADES,
} from "./quote.ts";
import { QUOTE_TEXT } from "./quote-content.ts";

/** The CSP of the quote page: the site's, with its form allowed to post to the site itself. */
export const QUOTE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export type FormState = {
  /** What was typed, given back when a field was refused. */
  values?: URLSearchParams;
  error?: QuoteField | "busy" | "cap" | "expired";
};

/** An e-mail address Cloudflare's address obfuscation must leave as it is: rewritten, it would
 * need a script that the site's CSP refuses. */
export const emailOff = (address: string) => `<!--email_off-->${e(address)}<!--/email_off-->`;

function textInput(
  name: string,
  label: string,
  type: "text" | "email" | "tel",
  max: number,
  values: URLSearchParams,
  options: { required: boolean; autocomplete: string; invalid: boolean },
): string {
  const id = `q-${name}`;
  const star = options.required ? " *" : "";
  return `<div><label for="${id}">${e(label)}${star}</label><input id="${id}" name="${name}" type="${type}" maxlength="${max}" autocomplete="${options.autocomplete}"${options.required ? " required" : ""}${options.invalid ? ' aria-invalid="true" aria-describedby="q-error" autofocus' : ""} value="${e(values.get(name) ?? "")}"></div>`;
}

function group(
  name: string,
  legend: string,
  type: "checkbox" | "radio",
  options: readonly string[],
  labels: Record<string, string>,
  values: URLSearchParams,
  required: boolean,
  invalid: boolean,
): string {
  const chosen = new Set(values.getAll(name));
  const items = options
    .map(
      (value, i) =>
        `<label class="choice"><input type="${type}" name="${name}" value="${e(value)}"${chosen.has(value) ? " checked" : ""}${type === "radio" && required ? " required" : ""}${invalid && i === 0 ? ' aria-describedby="q-error" autofocus' : ""}> <span>${e(labels[value] ?? value)}</span></label>`,
    )
    .join("");
  return `<fieldset><legend>${e(legend)}${required ? " *" : ""}</legend><div class="choices">${items}</div></fieldset>`;
}

/** The quote request page: the form when it is open, otherwise a short note. */
export function renderQuotePage(
  locale: Locale,
  origin: string,
  notice: LegalNotice | null,
  shownAt: number,
  state: FormState = {},
): string {
  const t = QUOTE_TEXT[locale];
  const p = t.page;
  if (notice === null) {
    return shell({
      locale,
      origin,
      page: "quote",
      title: `${p.title} · AxiomRivet`,
      description: p.description,
      body: `<div class="form-page"><h1>${e(p.title)}</h1><p class="lead">${e(p.closed)}</p><p><a class="pill accent" href="${PATHS[locale].docs}">${e(p.docs)}</a></p></div>`,
    });
  }
  const values = state.values ?? new URLSearchParams();
  const error = state.error;
  const bad = (field: QuoteField) => error === field;
  const message =
    error === undefined
      ? ""
      : error === "busy"
        ? e(p.busy)
        : error === "cap"
          ? `${e(p.cap)} ${emailOff(notice.contact)}.`
          : error === "expired"
            ? e(p.expired)
            : e(p.errors[error]);
  const errorBox =
    error === undefined
      ? ""
      : `<div class="form-error" id="q-error" role="alert"><h2>${e(p.errorTitle)}</h2><p>${message}</p></div>`;
  const f = p.fields;
  const body = `<div class="form-page">
<h1>${e(p.title)}</h1>
<p class="lead">${e(p.intro)}</p>
<p class="form-warning">${e(p.warning)}</p>
${errorBox}
<form class="quote-form" method="post" action="${PATHS[locale].quote}">
<p class="small muted">${e(p.required)}</p>
${textInput(FIELD.name, f.name, "text", QUOTE_LIMITS.name, values, { required: true, autocomplete: "name", invalid: bad("name") })}
${textInput(FIELD.company, f.company, "text", QUOTE_LIMITS.company, values, { required: true, autocomplete: "organization", invalid: bad("company") })}
${textInput(FIELD.email, f.email, "email", QUOTE_LIMITS.email, values, { required: true, autocomplete: "email", invalid: bad("email") })}
${textInput(FIELD.phone, f.phone, "tel", QUOTE_LIMITS.phone, values, { required: false, autocomplete: "tel", invalid: bad("phone") })}
${group(FIELD.services, f.services, "checkbox", SERVICES, t.services, values, true, bad("services"))}
${group(FIELD.trades, f.trades, "checkbox", TRADES, t.trades, values, false, bad("trades"))}
${group(FIELD.teamSize, f.teamSize, "radio", TEAM_SIZES, t.teamSizes, values, true, bad("teamSize"))}
${group(FIELD.hosting, f.hosting, "radio", HOSTING, t.hosting, values, true, bad("hosting"))}
<div><label for="q-message">${e(f.message)}</label><textarea id="q-message" name="${FIELD.message}" maxlength="${QUOTE_LIMITS.message}"${bad("message") ? ' aria-invalid="true" aria-describedby="q-error"' : ""}>${e(values.get(FIELD.message) ?? "")}</textarea></div>
<div class="trap" aria-hidden="true"><label for="q-website">${e(p.trap)}</label><input id="q-website" name="${FIELD.trap}" type="text" tabindex="-1" autocomplete="off" value=""></div>
<input type="hidden" name="${FIELD.shownAt}" value="${shownAt}">
<label class="choice"><input type="checkbox" name="${FIELD.consent}" value="yes" required${values.get(FIELD.consent) === "yes" ? " checked" : ""}${bad("consent") ? ' aria-invalid="true" aria-describedby="q-error"' : ""}> <span>${e(f.consent)} <a href="${PATHS[locale].legal}#privacy">${e(p.privacyLink)}</a> *</span></label>
<button type="submit" class="pill big accent">${e(p.submit)}</button>
</form>
</div>`;
  return shell({
    locale,
    origin,
    page: "quote",
    title: `${error === undefined ? "" : p.errorPrefix}${p.title} · AxiomRivet`,
    description: p.description,
    body,
  });
}

export function renderThanksPage(locale: Locale, origin: string): string {
  const p = QUOTE_TEXT[locale].page;
  return shell({
    locale,
    origin,
    page: "thanks",
    title: `${p.thanksTitle} · AxiomRivet`,
    description: p.description,
    body: `<div class="form-page"><h1>${e(p.thanksTitle)}</h1><p class="lead">${e(p.thanks)}</p><p><a class="pill accent" href="${PATHS[locale].home}">${e(p.home)}</a></p></div>`,
  });
}

/** The legal notice; the publisher's part comes from the Worker's secrets, never the repository. */
export function renderLegalPage(
  locale: Locale,
  origin: string,
  notice: LegalNotice | null,
): string {
  const l = QUOTE_TEXT[locale].legal;
  const publisher =
    notice === null
      ? `<p>${e(l.publisherMissing)}</p>`
      : `<dl><dt>${e(l.publisher)}</dt><dd>${e(notice.publisher)}</dd><dt>${e(l.registration)}</dt><dd>${e(notice.registration)}</dd><dt>${e(l.address)}</dt><dd>${e(notice.address)}</dd><dt>${e(l.director)}</dt><dd>${e(notice.director)}</dd><dt>${e(l.contact)}</dt><dd>${emailOff(notice.contact)}</dd></dl>`;
  const body = `<div class="form-page legal">
<h1>${e(l.title)}</h1>
<h2>${e(l.publisherTitle)}</h2>
${publisher}
<h2>${e(l.hostTitle)}</h2>
<p>${e(l.host)}</p>
<h2 id="privacy">${e(l.privacyTitle)}</h2>
${l.privacy.map((line) => `<p>${e(line)}</p>`).join("\n")}
<p><a href="${PATHS[locale].home}">${e(CONTENT[locale].nav.home)}</a></p>
</div>`;
  return shell({
    locale,
    origin,
    page: "legal",
    title: `${l.title} · AxiomRivet`,
    description: l.description,
    body,
  });
}
