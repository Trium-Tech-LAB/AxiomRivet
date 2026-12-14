// The maintainer's reading screen, under /admin/: the bug reports and the classification reports
// (R136) that servers sent after their administrator reviewed them. Nothing here is public.
//
// Access: one secret key, held by the maintainer. The Worker keeps only its SHA-256 (the secret
// ADMIN_KEY_HASH, set with `wrangler secret put`); without that secret every /admin path answers
// 404, so a deployment that never set it exposes nothing. A correct key opens a session of eight
// hours in a cookie signed with HMAC-SHA256 (`__Host-`, Secure, HttpOnly, SameSite=Strict). Every
// POST must come from the site's own origin, and login attempts share the reports' rate limit.
// Reports are text written by people on other servers: every value is escaped, none is a link.
import { readCapped } from "./body.ts";
import { escapeHtml, LOGO } from "./layout.ts";

export type AdminEnv = {
  REPORTS: D1Database;
  REPORT_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** SHA-256 of the maintainer's key, 64 lowercase hex digits. Unset: the screen does not exist. */
  ADMIN_KEY_HASH?: string;
};

export const ADMIN_PREFIX = "/admin/";
export const COOKIE = "__Host-axr-admin";
export const SESSION_SECONDS = 8 * 3600;
/** The shortest key accepted: a key is generated, never chosen (site/README.md). */
export const MIN_KEY_LENGTH = 32;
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
    logout: "Se déconnecter",
    loginTitle: "Accès réservé au mainteneur",
    loginHelp: "Collez la clé d'accès du site, gardée dans votre gestionnaire de mots de passe.",
    key: "Clé d'accès",
    login: "Entrer",
    wrongKey: "Clé refusée.",
    tooMany: "Trop d'essais. Réessayez dans une minute.",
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
    logout: "Sign out",
    loginTitle: "Maintainer only",
    loginHelp: "Paste the site's access key, kept in your password manager.",
    key: "Access key",
    login: "Sign in",
    wrongKey: "Key refused.",
    tooMany: "Too many attempts. Try again in a minute.",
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

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function base64url(bytes: ArrayBuffer): string {
  let text = "";
  for (const b of new Uint8Array(bytes)) text += String.fromCharCode(b);
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Compares two strings in a time that depends on their length only. */
export function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

/** The configured digest, or null when the screen is off (unset or malformed: fail closed). */
function configuredHash(env: AdminEnv): string | null {
  const value = env.ADMIN_KEY_HASH?.trim().toLowerCase() ?? "";
  return /^[0-9a-f]{64}$/.test(value) ? value : null;
}

async function sign(hash: string, expires: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`axr-admin-session:${hash}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(`session:${expires}`)));
}

/** A session cookie's value, valid until `now + SESSION_SECONDS`. */
export async function sessionValue(hash: string, now: number): Promise<string> {
  const expires = Math.floor(now / 1000) + SESSION_SECONDS;
  return `${expires}.${await sign(hash, expires)}`;
}

function cookieValue(request: Request): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.split("=");
    // Only ASCII blanks around the name: a Unicode trim would take another cookie for this one.
    if (name?.replace(/^[ \t]+|[ \t]+$/g, "") === COOKIE) return rest.join("=").trim();
  }
  return null;
}

async function hasSession(request: Request, hash: string, now: number): Promise<boolean> {
  const value = cookieValue(request);
  const match = value?.match(/^(\d{1,12})\.([A-Za-z0-9_-]{43})$/);
  if (!match) return false;
  const expires = Number(match[1]);
  const seconds = Math.floor(now / 1000);
  if (expires <= seconds || expires > seconds + SESSION_SECONDS) return false;
  return sameText(match[2] ?? "", await sign(hash, expires));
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

function frame(
  lang: Lang,
  title: string,
  body: string,
  nav: "reports" | "learning" | null,
): string {
  const t = TEXT[lang];
  const link = (href: string, name: "reports" | "learning", label: string) =>
    `<a href="${href}"${nav === name ? ' aria-current="page"' : ""}>${e(label)}</a>`;
  const header =
    nav === null
      ? ""
      : `<nav class="admin-nav" aria-label="${e(t.title)}">${link("/admin/", "reports", t.reports)}${link("/admin/classification/", "learning", t.learning)}<form method="post" action="/admin/logout"><button type="submit" class="admin-link">${e(t.logout)}</button></form></nav>`;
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

function loginPage(lang: Lang, error: string | null): string {
  const t = TEXT[lang];
  const alert = error === null ? "" : `<p class="admin-error" role="alert">${e(error)}</p>`;
  return frame(
    lang,
    t.loginTitle,
    `<h1>${e(t.loginTitle)}</h1>
<p>${e(t.loginHelp)}</p>
${alert}
<form method="post" action="/admin/login" class="admin-login">
<input type="text" name="username" value="maintainer" autocomplete="username" hidden>
<label for="key">${e(t.key)}</label>
<input id="key" name="key" type="password" autocomplete="current-password" required minlength="${MIN_KEY_LENGTH}" maxlength="512">
<button type="submit" class="button dark">${e(t.login)}</button>
</form>`,
    null,
  );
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

async function reportsPage(env: AdminEnv, lang: Lang, url: URL): Promise<Response> {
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
  return html(frame(lang, t.reports, body, "reports"));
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

async function learningPage(env: AdminEnv, lang: Lang): Promise<Response> {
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
  return html(frame(lang, t.learning, body, "learning"));
}

async function login(request: Request, env: AdminEnv, hash: string, lang: Lang): Promise<Response> {
  const t = TEXT[lang];
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await env.REPORT_LIMIT.limit({ key: `admin-login:${ip}` })).success) {
    return html(loginPage(lang, t.tooMany), 429, { "retry-after": "60" });
  }
  const form = await readForm(request);
  const key = form?.get("key") ?? "";
  if (key.length < MIN_KEY_LENGTH || key.length > 512 || !sameText(await sha256Hex(key), hash)) {
    return html(loginPage(lang, t.wrongKey), 401);
  }
  const value = await sessionValue(hash, Date.now());
  return redirect("/admin/", {
    "set-cookie": `${COOKIE}=${value}; Path=/; Max-Age=${SESSION_SECONDS}; Secure; HttpOnly; SameSite=Strict`,
  });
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

/** Every path under /admin. Without the key's digest configured, none of them exists. */
export async function adminRoute(
  request: Request,
  env: AdminEnv,
  now = Date.now(),
): Promise<Response> {
  const hash = configuredHash(env);
  if (hash === null) return notFound();
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  const lang = adminLang(request);

  if (method === "POST") {
    if (!sameOrigin(request, url)) return new Response("Forbidden", { status: 403 });
    if (pathname === "/admin/login") return login(request, env, hash, lang);
    if (pathname === "/admin/logout") {
      return redirect("/admin/", {
        "set-cookie": `${COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict`,
      });
    }
    if (!(await hasSession(request, hash, now))) return new Response("Forbidden", { status: 403 });
    if (pathname === "/admin/reports/status") return setStatus(request, env);
    return notFound();
  }
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { allow: "GET, HEAD, POST" },
    });
  }
  if (pathname === "/admin") return Response.redirect(`${url.origin}/admin/`, 301);
  if (pathname === "/admin/classification") {
    return Response.redirect(`${url.origin}/admin/classification/`, 301);
  }
  const known = pathname === "/admin/" || pathname === "/admin/classification/";
  if (!known) return notFound();
  if (!(await hasSession(request, hash, now))) return html(loginPage(lang, null));
  if (pathname === "/admin/classification/") return learningPage(env, lang);
  return reportsPage(env, lang, url);
}
