// The maintainer's reading screen, under /admin/: the bug reports and the classification reports
// (R136) that servers sent after their administrator reviewed them. Nothing here is public.
//
// Access: Cloudflare Access protects /admin* at the edge and signs the maintainer in there (an
// application of the account's Zero Trust team, its policy naming who may enter). The Worker then
// verifies the token Access adds to each request (src/access.ts): signature, team, application
// audience, expiry. Without ACCESS_TEAM_DOMAIN and ACCESS_AUD every /admin path answers 404; a
// request without a valid token gets 403, so a path that bypassed Access shows nothing. Every POST
// must also come from the site's own origin.
// Reports are text written by people on other servers: every value is escaped, none is a link.
import { type AccessIdentity, accessConfig, type FetchKeys, verifyAccess } from "./access.ts";
import { readCapped } from "./body.ts";
import { escapeHtml, LOGO } from "./layout.ts";
import { QUOTE_STATUSES, type QuoteStatus } from "./quote.ts";
import { QUOTE_TEXT } from "./quote-content.ts";

export type AdminEnv = {
  REPORTS: D1Database;
  /** Zero Trust team domain, `<team>.cloudflareaccess.com`. Unset: the screen does not exist. */
  ACCESS_TEAM_DOMAIN?: string;
  /** Audience (AUD) tag of the Access application on /admin. Unset: the screen does not exist. */
  ACCESS_AUD?: string;
};

export const ADMIN_PREFIX = "/admin/";
const FORM_BYTES = 2_048;
const LIST_LIMIT = 200;

export const STATUSES = ["new", "read", "issue_opened", "dismissed"] as const;
export type Status = (typeof STATUSES)[number];

/** The CSP of the admin pages: the site's, with forms allowed to post to the site itself. */
export const ADMIN_CSP =
  "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

type Lang = "fr" | "en";

const TEXT = {
  fr: {
    title: "Signalements reçus",
    reports: "Signalements de bugs",
    learning: "Rapports de classement",
    quotes: "Demandes de devis",
    quoteStatus: {
      new: "Nouvelle",
      contacted: "Contactée",
      closed: "Close",
      dismissed: "Écartée",
      all: "Toutes",
    },
    noneQuotes: "Aucune demande de devis dans cette liste.",
    quoteNote:
      "Heures de Paris. Les demandes de plus de douze mois sont effacées chaque nuit. Supprimez une demande dès que la personne le demande.",
    quoteFields: {
      company: "Entreprise",
      email: "E-mail",
      phone: "Téléphone",
      services: "Besoins",
      trades: "Lots",
      teamSize: "Équipe",
      hosting: "Serveur",
    },
    remove: "Supprimer définitivement",
    removeList: "Supprimer toutes les demandes de cette liste",
    removeAsk: (n: number) =>
      n === 1
        ? "Supprimer définitivement cette demande ? Elle ne pourra pas être récupérée depuis cet écran."
        : `Supprimer définitivement ces ${n} demandes ? Elles ne pourront pas être récupérées depuis cet écran.`,
    confirm: "Oui, supprimer",
    cancel: "Annuler",
    logout: "Se déconnecter",
    status: {
      new: "Nouveau",
      read: "Lu",
      issue_opened: "Ticket ouvert",
      dismissed: "Écarté",
      all: "Tous",
    },
    markAs: "Marquer :",
    none: "Aucun signalement dans cette liste.",
    noneLearning: "Aucun rapport de classement reçu.",
    received: "Reçu le",
    version: "Version",
    screen: "Écran",
    action: "Action",
    language: "Langue",
    timeNote: "Heures de Paris. Les signalements de plus de douze mois sont effacés chaque nuit.",
    learningNote: "Heures de Paris. Les rapports de plus de douze mois sont effacés chaque nuit.",
    privacy:
      "Ne recopiez jamais un signalement tel quel dans un ticket ou un commit : reformulez-le (CLAUDE.md, « Continuous improvement »).",
    agreement: "Propositions et confirmations",
    patterns: "Motifs de nommage en vigueur",
    labels: "Libellés « autre »",
    columns: {
      proposed: "Proposé",
      origin: "Origine",
      model: "Modèle",
      prompt: "Version du prompt",
      outcome: "Résultat",
      confirmed: "Confirmé",
      files: "Fichiers",
      position: "Position",
      token: "Mot",
      kind: "Type",
      label: "Libellé",
      pieces: "Pièces",
    },
    unreadable: "Contenu illisible, affiché tel quel :",
    shown: (shown: number, total: number) =>
      shown < total ? `${shown} affichés sur ${total}.` : `${total} au total.`,
  },
  en: {
    title: "Reports received",
    reports: "Bug reports",
    learning: "Classification reports",
    quotes: "Quote requests",
    quoteStatus: {
      new: "New",
      contacted: "Contacted",
      closed: "Closed",
      dismissed: "Dismissed",
      all: "All",
    },
    noneQuotes: "No quote request in this list.",
    quoteNote:
      "Paris time. Requests older than twelve months are deleted each night. Delete a request as soon as the person asks.",
    quoteFields: {
      company: "Company",
      email: "E-mail",
      phone: "Phone",
      services: "Needs",
      trades: "Trades",
      teamSize: "Team",
      hosting: "Server",
    },
    remove: "Delete for good",
    removeList: "Delete every request in this list",
    removeAsk: (n: number) =>
      n === 1
        ? "Delete this request for good? It cannot be recovered from this screen."
        : `Delete these ${n} requests for good? They cannot be recovered from this screen.`,
    confirm: "Yes, delete",
    cancel: "Cancel",
    logout: "Sign out",
    status: {
      new: "New",
      read: "Read",
      issue_opened: "Issue opened",
      dismissed: "Dismissed",
      all: "All",
    },
    markAs: "Mark as:",
    none: "No report in this list.",
    noneLearning: "No classification report received.",
    received: "Received",
    version: "Version",
    screen: "Screen",
    action: "Action",
    language: "Language",
    timeNote: "Paris time. Reports older than twelve months are deleted each night.",
    learningNote: "Paris time. Reports older than twelve months are deleted each night.",
    privacy:
      'Never copy a report as it is into an issue or a commit: rewrite it (CLAUDE.md, "Continuous improvement").',
    agreement: "Proposals and confirmations",
    patterns: "Naming patterns in force",
    labels: 'Labels of "other"',
    columns: {
      proposed: "Proposed",
      origin: "Origin",
      model: "Model",
      prompt: "Prompt version",
      outcome: "Outcome",
      confirmed: "Confirmed",
      files: "Files",
      position: "Position",
      token: "Word",
      kind: "Kind",
      label: "Label",
      pieces: "Pieces",
    },
    unreadable: "Unreadable content, shown as stored:",
    shown: (shown: number, total: number) =>
      shown < total ? `${shown} shown of ${total}.` : `${total} in all.`,
  },
} as const;

/** French when the browser's first language is French, English otherwise. */
export function adminLang(request: Request): Lang {
  const first = (request.headers.get("accept-language") ?? "").split(",")[0]?.trim().toLowerCase();
  return first?.startsWith("fr") ? "fr" : "en";
}

/** A POST is taken only from a page of this site: the browser's Origin header says so. */
function sameOrigin(request: Request, url: URL): boolean {
  return request.headers.get("origin") === url.origin;
}

async function readForm(request: Request): Promise<URLSearchParams | null> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded")) return null;
  const text = await readCapped(request, FORM_BYTES);
  return text === null ? null : new URLSearchParams(text);
}

function html(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
}

function redirect(location: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 303, headers: { location, ...headers } });
}

function notFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

const e = escapeHtml;

type Nav = "reports" | "learning" | "quotes";

function frame(lang: Lang, title: string, body: string, nav: Nav, who: AccessIdentity): string {
  const t = TEXT[lang];
  const link = (href: string, name: Nav, label: string) =>
    `<a href="${href}"${nav === name ? ' aria-current="page"' : ""}>${e(label)}</a>`;
  // Signing out is Access's own page, which ends the Access session on this site.
  const header = `<nav class="admin-nav" aria-label="${e(t.title)}">${link("/admin/", "reports", t.reports)}${link("/admin/classification/", "learning", t.learning)}${link("/admin/quotes/", "quotes", t.quotes)}<span class="admin-who">${e(who.email)}</span><a href="/cdn-cgi/access/logout">${e(t.logout)}</a></nav>`;
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${e(title)} · AxiomRivet</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/styles.css">
</head>
<body class="admin-page">
<header class="admin-top"><span class="brand">${LOGO}<span>Axiom<span class="rivet">Rivet</span></span></span>${header}</header>
<main id="main" class="admin-main">
${body}
</main>
</body>
</html>
`;
}

const PARIS = (lang: Lang) =>
  new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", {
    timeZone: "Europe/Paris",
    dateStyle: "medium",
    timeStyle: "short",
  });

function when(lang: Lang, iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : PARIS(lang).format(date);
}

type ReportRow = {
  id: string;
  received_at: string;
  app_version: string;
  screen: string;
  action: string;
  comment: string;
  locale: string | null;
  status: Status;
};

function isStatus(value: string | null): value is Status {
  return value !== null && (STATUSES as readonly string[]).includes(value);
}

async function reportsPage(
  env: AdminEnv,
  lang: Lang,
  url: URL,
  who: AccessIdentity,
): Promise<Response> {
  const t = TEXT[lang];
  const asked = url.searchParams.get("status");
  const filter: Status | "all" = asked === "all" ? "all" : isStatus(asked) ? asked : "new";
  const counts = new Map<string, number>();
  const tally = await env.REPORTS.prepare(
    "SELECT status, count(*) AS n FROM report GROUP BY status",
  ).all<{ status: string; n: number }>();
  for (const row of tally.results) counts.set(row.status, row.n);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const rows = (
    filter === "all"
      ? await env.REPORTS.prepare("SELECT * FROM report ORDER BY received_at DESC LIMIT ?")
          .bind(LIST_LIMIT)
          .all<ReportRow>()
      : await env.REPORTS.prepare(
          "SELECT * FROM report WHERE status = ? ORDER BY received_at DESC LIMIT ?",
        )
          .bind(filter, LIST_LIMIT)
          .all<ReportRow>()
  ).results;
  const inList = filter === "all" ? total : (counts.get(filter) ?? 0);

  const tabs = [...STATUSES, "all" as const]
    .map((s) => {
      const n = s === "all" ? total : (counts.get(s) ?? 0);
      const current = s === filter ? ' aria-current="page"' : "";
      return `<a href="/admin/?status=${s}"${current}>${e(t.status[s])} <span class="admin-count">${n}</span></a>`;
    })
    .join("");

  const cards = rows
    .map((r) => {
      const buttons = STATUSES.filter((s) => s !== r.status)
        .map(
          (s) =>
            `<button type="submit" name="status" value="${s}" class="admin-link">${e(t.status[s])}</button>`,
        )
        .join(" ");
      const action = r.action === "" ? "" : `<dt>${e(t.action)}</dt><dd>${e(r.action)}</dd>`;
      return `<article class="admin-card">
<header><time datetime="${e(r.received_at)}">${e(when(lang, r.received_at))}</time> <span class="admin-badge admin-${e(r.status)}">${e(t.status[r.status] ?? r.status)}</span></header>
<p class="admin-comment">${e(r.comment)}</p>
<dl><dt>${e(t.version)}</dt><dd>${e(r.app_version)}</dd><dt>${e(t.screen)}</dt><dd><code>${e(r.screen)}</code></dd>${action}<dt>${e(t.language)}</dt><dd>${e(r.locale ?? "—")}</dd></dl>
<form method="post" action="/admin/reports/status"><input type="hidden" name="id" value="${e(r.id)}"><input type="hidden" name="from" value="${filter}">${e(t.markAs)} ${buttons}</form>
</article>`;
    })
    .join("\n");

  const body = `<h1>${e(t.reports)}</h1>
<nav class="admin-tabs" aria-label="${e(t.reports)}">${tabs}</nav>
<p class="admin-note">${e(t.shown(rows.length, inList))} ${e(t.timeNote)}</p>
<p class="admin-note">${e(t.privacy)}</p>
${rows.length === 0 ? `<p>${e(t.none)}</p>` : cards}`;
  return html(frame(lang, t.reports, body, "reports", who));
}

type LearningRow = { id: string; received_at: string; app_version: string; body: string };

function table(headers: readonly string[], rows: unknown[][]): string {
  if (rows.length === 0) return "<p>—</p>";
  const head = headers.map((h) => `<th scope="col">${e(h)}</th>`).join("");
  const lines = rows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${e(cell === null || cell === undefined ? "—" : String(cell))}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<div class="admin-scroll" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${lines}</tbody></table></div>`;
}

function learningBody(lang: Lang, raw: string): string {
  const t = TEXT[lang];
  const c = t.columns;
  const unreadable = `<p>${e(t.unreadable)}</p><pre>${e(raw)}</pre>`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return unreadable;
  }
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isObject(parsed)) return unreadable;
  const report = parsed;
  const lists = ["agreement", "patterns", "labels"].map((key) => report[key] ?? []);
  // A row the site's own rules would have refused (written by hand, or by an older schema).
  if (!lists.every((value) => Array.isArray(value) && value.every(isObject))) return unreadable;
  const list = (key: string) => (report[key] ?? []) as Record<string, unknown>[];
  const agreement = list("agreement").map((a) => [
    a.proposed_kind,
    a.origin,
    a.model,
    a.prompt_version,
    a.outcome,
    a.confirmed_kind,
    a.files,
  ]);
  const patterns = list("patterns").map((p) => [p.position, p.token, p.kind]);
  const labels = list("labels").map((l) => [l.label, l.pieces]);
  return `<h3>${e(t.agreement)}</h3>
${table([c.proposed, c.origin, c.model, c.prompt, c.outcome, c.confirmed, c.files], agreement)}
<h3>${e(t.patterns)}</h3>
${table([c.position, c.token, c.kind], patterns)}
<h3>${e(t.labels)}</h3>
${table([c.label, c.pieces], labels)}`;
}

async function learningPage(env: AdminEnv, lang: Lang, who: AccessIdentity): Promise<Response> {
  const t = TEXT[lang];
  const total =
    (await env.REPORTS.prepare("SELECT count(*) AS n FROM learning_report").first<{ n: number }>())
      ?.n ?? 0;
  const rows = (
    await env.REPORTS.prepare(
      "SELECT id, received_at, app_version, body FROM learning_report ORDER BY received_at DESC LIMIT ?",
    )
      .bind(LIST_LIMIT)
      .all<LearningRow>()
  ).results;
  const items = rows
    .map(
      (r) => `<details class="admin-card">
<summary><time datetime="${e(r.received_at)}">${e(when(lang, r.received_at))}</time> · ${e(t.version)} ${e(r.app_version)}</summary>
${learningBody(lang, r.body)}
</details>`,
    )
    .join("\n");
  const body = `<h1>${e(t.learning)}</h1>
<p class="admin-note">${e(t.shown(rows.length, total))} ${e(t.learningNote)}</p>
${rows.length === 0 ? `<p>${e(t.noneLearning)}</p>` : items}`;
  return html(frame(lang, t.learning, body, "learning", who));
}

type QuoteRow = {
  id: string;
  received_at: string;
  locale: "fr" | "en";
  name: string;
  company: string;
  email: string;
  phone: string;
  services: string;
  trades: string;
  team_size: string;
  hosting: string;
  message: string;
  status: QuoteStatus;
};

function isQuoteStatus(value: string | null): value is QuoteStatus {
  return value !== null && (QUOTE_STATUSES as readonly string[]).includes(value);
}

/** The labels of a stored list of identifiers, in the screen's language. */
function labels(list: string, names: Record<string, string>): string {
  if (list === "") return "—";
  return list
    .split(",")
    .map((value) => names[value] ?? value)
    .join(", ");
}

async function quotesPage(
  env: AdminEnv,
  lang: Lang,
  url: URL,
  who: AccessIdentity,
): Promise<Response> {
  const t = TEXT[lang];
  const q = QUOTE_TEXT[lang];
  const asked = url.searchParams.get("status");
  const filter: QuoteStatus | "all" =
    asked === "all" ? "all" : isQuoteStatus(asked) ? asked : "new";
  const counts = new Map<string, number>();
  const tally = await env.REPORTS.prepare(
    "SELECT status, count(*) AS n FROM quote_request GROUP BY status",
  ).all<{ status: string; n: number }>();
  for (const row of tally.results) counts.set(row.status, row.n);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const rows = (
    filter === "all"
      ? await env.REPORTS.prepare("SELECT * FROM quote_request ORDER BY received_at DESC LIMIT ?")
          .bind(LIST_LIMIT)
          .all<QuoteRow>()
      : await env.REPORTS.prepare(
          "SELECT * FROM quote_request WHERE status = ? ORDER BY received_at DESC LIMIT ?",
        )
          .bind(filter, LIST_LIMIT)
          .all<QuoteRow>()
  ).results;
  const inList = filter === "all" ? total : (counts.get(filter) ?? 0);
  const tabs = [...QUOTE_STATUSES, "all" as const]
    .map((s) => {
      const n = s === "all" ? total : (counts.get(s) ?? 0);
      const current = s === filter ? ' aria-current="page"' : "";
      return `<a href="/admin/quotes/?status=${s}"${current}>${e(t.quoteStatus[s])} <span class="admin-count">${n}</span></a>`;
    })
    .join("");
  const f = t.quoteFields;
  const cards = rows
    .map((r) => {
      const buttons = QUOTE_STATUSES.filter((s) => s !== r.status)
        .map(
          (s) =>
            `<button type="submit" name="status" value="${s}" class="admin-link">${e(t.quoteStatus[s])}</button>`,
        )
        .join(" ");
      const message = r.message === "" ? "" : `<p class="admin-comment">${e(r.message)}</p>`;
      return `<article class="admin-card">
<header><time datetime="${e(r.received_at)}">${e(when(lang, r.received_at))}</time> <span class="admin-badge admin-${e(r.status)}">${e(t.quoteStatus[r.status] ?? r.status)}</span> <strong>${e(r.name)}</strong></header>
${message}
<dl><dt>${e(f.company)}</dt><dd>${e(r.company)}</dd><dt>${e(f.email)}</dt><dd><!--email_off-->${e(r.email)}<!--/email_off--></dd><dt>${e(f.phone)}</dt><dd>${e(r.phone === "" ? "—" : r.phone)}</dd><dt>${e(f.services)}</dt><dd>${e(labels(r.services, q.services))}</dd><dt>${e(f.trades)}</dt><dd>${e(labels(r.trades, q.trades))}</dd><dt>${e(f.teamSize)}</dt><dd>${e(labels(r.team_size, q.teamSizes))}</dd><dt>${e(f.hosting)}</dt><dd>${e(labels(r.hosting, q.hosting))}</dd><dt>${e(t.language)}</dt><dd>${e(r.locale)}</dd></dl>
<form method="post" action="/admin/quotes/status"><input type="hidden" name="id" value="${e(r.id)}"><input type="hidden" name="from" value="${filter}">${e(t.markAs)} ${buttons}</form>
<form method="post" action="/admin/quotes/delete"><input type="hidden" name="id" value="${e(r.id)}"><input type="hidden" name="from" value="${filter}"><button type="submit" class="admin-link">${e(t.remove)}</button></form>
</article>`;
    })
    .join("\n");
  const removeList =
    inList === 0
      ? ""
      : `<form method="post" action="/admin/quotes/delete-list"><input type="hidden" name="from" value="${filter}"><button type="submit" class="admin-link">${e(t.removeList)} (${inList})</button></form>`;
  const body = `<h1>${e(t.quotes)}</h1>
<nav class="admin-tabs" aria-label="${e(t.quotes)}">${tabs}</nav>
<p class="admin-note">${e(t.shown(rows.length, inList))} ${e(t.quoteNote)}</p>
${removeList}
${rows.length === 0 ? `<p>${e(t.noneQuotes)}</p>` : cards}`;
  return html(frame(lang, t.quotes, body, "quotes", who));
}

/** Asks before a deletion: the same form posted again with `confirm=yes`. */
function confirmDelete(
  lang: Lang,
  who: AccessIdentity,
  action: string,
  fields: Record<string, string>,
  count: number,
  from: string,
): Response {
  const t = TEXT[lang];
  const hidden = Object.entries(fields)
    .map(([name, value]) => `<input type="hidden" name="${e(name)}" value="${e(value)}">`)
    .join("");
  const body = `<h1>${e(t.quotes)}</h1>
<p>${e(t.removeAsk(count))}</p>
<form method="post" action="${action}">${hidden}<input type="hidden" name="from" value="${e(from)}"><input type="hidden" name="confirm" value="yes"><button type="submit" class="admin-link">${e(t.confirm)}</button> <a href="/admin/quotes/?status=${e(from)}">${e(t.cancel)}</a></form>`;
  return html(frame(lang, t.quotes, body, "quotes", who));
}

async function quoteAction(
  request: Request,
  env: AdminEnv,
  action: "status" | "delete" | "delete-list",
  lang: Lang,
  who: AccessIdentity,
): Promise<Response> {
  const form = await readForm(request);
  const asked = form?.get("from") ?? "new";
  const from = asked === "all" || isQuoteStatus(asked) ? asked : "new";
  const confirmed = form?.get("confirm") === "yes";
  if (form === null) return new Response("Bad request", { status: 400 });
  if (action === "delete-list") {
    // The confirmation carries what it counted: how many requests and the newest one's time. The
    // deletion is one statement that runs only if the same requests are still there, so one that
    // arrives or changes status while the confirmation is open is never deleted unseen.
    const where = from === "all" ? "" : "status = ? AND ";
    const filter = from === "all" ? [] : [from];
    const counted = async () =>
      (await env.REPORTS.prepare(
        `SELECT count(*) AS n, coalesce(max(received_at), '') AS upto FROM quote_request${from === "all" ? "" : " WHERE status = ?"}`,
      )
        .bind(...filter)
        .first<{ n: number; upto: string }>()) ?? { n: 0, upto: "" };
    const ask = async () => {
      const { n, upto } = await counted();
      return confirmDelete(lang, who, "/admin/quotes/delete-list", { n: String(n), upto }, n, from);
    };
    if (!confirmed) return ask();
    const n = Number(form.get("n") ?? "");
    const upto = form.get("upto") ?? "";
    if (n === 0) return redirect(`/admin/quotes/?status=${from}`);
    if (!Number.isInteger(n) || n < 0 || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(upto)) {
      return new Response("Bad request", { status: 400 });
    }
    const done = await env.REPORTS.prepare(
      `DELETE FROM quote_request WHERE ${where}received_at <= ?
       AND (SELECT count(*) FROM quote_request WHERE ${where}received_at <= ?) = ?
       AND (SELECT count(*) FROM quote_request${from === "all" ? "" : " WHERE status = ?"}) = ?`,
    )
      .bind(...filter, upto, ...filter, upto, n, ...filter, n)
      .run();
    // Something changed meanwhile: ask again with what is there now.
    if (n > 0 && (done.meta.changes ?? 0) === 0) return ask();
    return redirect(`/admin/quotes/?status=${from}`);
  }
  const id = form?.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Bad request", { status: 400 });
  if (action === "delete") {
    if (!confirmed) return confirmDelete(lang, who, "/admin/quotes/delete", { id }, 1, from);
    await env.REPORTS.prepare("DELETE FROM quote_request WHERE id = ?").bind(id).run();
  } else {
    const status = form?.get("status") ?? null;
    if (!isQuoteStatus(status)) return new Response("Bad request", { status: 400 });
    await env.REPORTS.prepare("UPDATE quote_request SET status = ? WHERE id = ?")
      .bind(status, id)
      .run();
  }
  return redirect(`/admin/quotes/?status=${from}`);
}

async function setStatus(request: Request, env: AdminEnv): Promise<Response> {
  const form = await readForm(request);
  const id = form?.get("id") ?? "";
  const status = form?.get("status") ?? null;
  const from = form?.get("from") ?? "new";
  if (!/^[0-9a-f-]{36}$/.test(id) || !isStatus(status)) {
    return new Response("Bad request", { status: 400 });
  }
  await env.REPORTS.prepare("UPDATE report SET status = ? WHERE id = ?").bind(status, id).run();
  const back = from === "all" || isStatus(from) ? from : "new";
  return redirect(`/admin/?status=${back}`);
}

/** Every path under /admin. Without the Access settings, none of them exists. */
export async function adminRoute(
  request: Request,
  env: AdminEnv,
  now = Date.now(),
  fetchKeys?: FetchKeys,
): Promise<Response> {
  const config = accessConfig(env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
  if (config === null) return notFound();
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  if (method !== "GET" && method !== "HEAD" && method !== "POST") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { allow: "GET, HEAD, POST" },
    });
  }
  const who = await verifyAccess(request, config, now, fetchKeys);
  if (who === null) return new Response("Forbidden", { status: 403 });
  const lang = adminLang(request);

  if (method === "POST") {
    if (!sameOrigin(request, url)) return new Response("Forbidden", { status: 403 });
    if (pathname === "/admin/reports/status") return setStatus(request, env);
    if (pathname === "/admin/quotes/status") {
      return quoteAction(request, env, "status", lang, who);
    }
    if (pathname === "/admin/quotes/delete") {
      return quoteAction(request, env, "delete", lang, who);
    }
    if (pathname === "/admin/quotes/delete-list") {
      return quoteAction(request, env, "delete-list", lang, who);
    }
    return notFound();
  }
  if (pathname === "/admin") return Response.redirect(`${url.origin}/admin/`, 301);
  if (pathname === "/admin/classification") {
    return Response.redirect(`${url.origin}/admin/classification/`, 301);
  }
  if (pathname === "/admin/classification/") return learningPage(env, lang, who);
  if (pathname === "/admin/quotes") return Response.redirect(`${url.origin}/admin/quotes/`, 301);
  if (pathname === "/admin/quotes/") return quotesPage(env, lang, url, who);
  if (pathname === "/admin/") return reportsPage(env, lang, url, who);
  return notFound();
}
