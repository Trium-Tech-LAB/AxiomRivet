// The public site of AxiomRivet (axiomrivet.trium-tech.com): the landing page, the documentation
// and API pages, the update channel servers read, and the endpoints where a server sends a bug
// report or a classification report its administrator reviewed, and the maintainer's screen that
// reads those reports (src/admin.ts, under /admin/).
// The application itself never runs here: each deployer runs it on their own server.
import { ADMIN_CSP, adminRoute } from "./admin.ts";
import { openapiText, renderApiPage } from "./api-page.ts";
import type { Locale } from "./content.ts";
import { renderDocs } from "./docs.ts";
import { parseLearningReport } from "./learning.ts";
import { LEARNING_LIMITS, purgeLearningReports, storeLearningReport } from "./learning-store.ts";
import { mediaKey, serveMedia } from "./media.ts";
import { renderPage } from "./page.ts";
import { fetchLatestRelease, RELEASE_TTL_SECONDS, type Release } from "./releases.ts";
import { LIMITS, parseReport, purgeReports, storeReport } from "./reports.ts";

/** The rate-limit binding of wrangler.jsonc: a few calls per minute and per key. */
type RateLimiter = { limit(options: { key: string }): Promise<{ success: boolean }> };

export type Env = {
  REPORTS: D1Database;
  MEDIA: R2Bucket;
  REPORT_LIMIT: RateLimiter;
  /** SHA-256 of the maintainer's key (a Worker secret); unset, /admin/ does not exist. */
  ADMIN_KEY_HASH?: string;
};

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'none'; style-src 'self'; img-src 'self'; media-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  "cross-origin-opener-policy": "same-origin",
};

/** A path of the maintainer's screen: its pages are never cached, indexed or framed. */
export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

export function withSecurity(response: Response, pathname = "/"): Response {
  const out = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) out.headers.set(name, value);
  if (isAdminPath(pathname)) {
    out.headers.set("content-security-policy", ADMIN_CSP);
    // Under no-referrer a browser posts a form with `Origin: null`, which the admin screen refuses:
    // same-origin keeps the Origin of its own forms and still sends nothing to another site.
    out.headers.set("referrer-policy", "same-origin");
    out.headers.set("cache-control", "no-store");
    out.headers.set("x-robots-tag", "noindex, nofollow");
  }
  return out;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function page(locale: Locale, url: URL, render = renderPage): Response {
  return new Response(render(locale, url.origin), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=300",
      "content-language": locale,
    },
  });
}

let lastRelease: { at: number; release: Release } | null = null;

async function latestRelease(ctx: ExecutionContext): Promise<Response> {
  const cache = caches.default;
  const key = new Request("https://cache.internal/api/v1/releases/latest");
  const cached = await cache.match(key);
  if (cached) return cached;
  let release = await fetchLatestRelease().catch(() => null);
  // GitHub unreachable: the last answer this instance had, if it is not too old.
  if (release === null && lastRelease && Date.now() - lastRelease.at < 6 * 3600_000) {
    release = lastRelease.release;
  }
  if (release === null) return json({ error: "unavailable" }, 503, { "retry-after": "600" });
  lastRelease = { at: Date.now(), release };
  const response = json(release, 200, {
    "cache-control": `public, max-age=${RELEASE_TTL_SECONDS}`,
  });
  ctx.waitUntil(cache.put(key, response.clone()));
  return response;
}

/** The body as text, or null past `max` bytes: read in chunks, never buffered whole. */
async function readCapped(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > max) return null;
  if (request.body === null) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function receiveReport(request: Request, env: Env): Promise<Response> {
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) {
    return json({ error: "unsupported_media_type" }, 415);
  }
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await env.REPORT_LIMIT.limit({ key: ip })).success) {
    return json({ error: "rate_limited" }, 429, { "retry-after": "60" });
  }
  const raw = await readCapped(request, LIMITS.body);
  if (raw === null) return json({ error: "too_large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "invalid", field: "body" }, 400);
  }
  const report = parseReport(body);
  if ("error" in report) return json(report, 400);
  const id = await storeReport(env.REPORTS, report, new Date());
  if (id === null) return json({ error: "daily_cap" }, 429, { "retry-after": "3600" });
  return json({ id }, 201);
}

/** R136: a classification report a server's administrator chose to send. */
async function receiveLearningReport(request: Request, env: Env): Promise<Response> {
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) {
    return json({ error: "unsupported_media_type" }, 415);
  }
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await env.REPORT_LIMIT.limit({ key: ip })).success) {
    return json({ error: "rate_limited" }, 429, { "retry-after": "60" });
  }
  const raw = await readCapped(request, LEARNING_LIMITS.body);
  if (raw === null) return json({ error: "too_large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "invalid", field: "body" }, 400);
  }
  const report = parseLearningReport(body);
  if ("error" in report) return json(report, 400);
  const id = await storeLearningReport(env.REPORTS, report, new Date());
  if (id === null) return json({ error: "daily_cap" }, 429, { "retry-after": "3600" });
  return json({ id }, 201);
}

/** Paths written without their final slash, or under the old /fr prefix. */
const SLASHLESS: Record<string, string> = {
  "/en": "/en/",
  "/fr": "/",
  "/fr/": "/",
  "/docs": "/docs/",
  "/en/docs": "/en/docs/",
  "/docs/api": "/docs/api/",
  "/en/docs/api": "/en/docs/api/",
  "/api": "/docs/api/",
  "/api/": "/docs/api/",
};

export async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (isAdminPath(pathname)) return adminRoute(request, env);
  if (pathname === "/api/v1/classification-reports") {
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
    return receiveLearningReport(request, env);
  }
  if (pathname === "/api/v1/reports") {
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
    return receiveReport(request, env);
  }
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  if (pathname === "/api/v1/releases/latest") return latestRelease(ctx);
  if (pathname === "/") return page("fr", url);
  if (pathname === "/en/") return page("en", url);
  if (pathname === "/docs/") return page("fr", url, renderDocs);
  if (pathname === "/en/docs/") return page("en", url, renderDocs);
  if (pathname === "/docs/api/") return page("fr", url, renderApiPage);
  if (pathname === "/en/docs/api/") return page("en", url, renderApiPage);
  if (pathname === "/docs/openapi.json") {
    return new Response(openapiText(), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "public, max-age=300",
      },
    });
  }
  const slash = SLASHLESS[pathname];
  if (slash !== undefined) return Response.redirect(`${url.origin}${slash}`, 301);
  const key = mediaKey(pathname);
  if (key !== null) return serveMedia(env.MEDIA, key, request);
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    return withSecurity(await route(request, env, ctx), new URL(request.url).pathname);
  },
  async scheduled(_controller, env, ctx): Promise<void> {
    ctx.waitUntil(purgeReports(env.REPORTS, new Date()));
    ctx.waitUntil(purgeLearningReports(env.REPORTS, new Date()));
  },
} satisfies ExportedHandler<Env>;
