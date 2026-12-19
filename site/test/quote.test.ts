// Quote requests (src/quote.ts, src/quote-page.ts) through the Worker, against the site's real
// migrations in SQLite.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { LOCALES } from "../src/content.ts";
import { renderPage } from "../src/page.ts";
import { legalNotice, notifyQuote, parseQuote, purgeQuotes, QUOTE_LIMITS } from "../src/quote.ts";
import { QUOTE_TEXT } from "../src/quote-content.ts";
import worker, { type Env } from "../src/worker.ts";

const ORIGIN = "https://axiomrivet.trium-tech.com";
const LEGAL = {
  LEGAL_PUBLISHER: "Fictive Publisher SAS",
  LEGAL_REGISTRATION: "RCS Nowhere 000 000 000",
  LEGAL_ADDRESS: "1 rue de l'Exemple, 00000 Nulle-Part",
  LEGAL_DIRECTOR: "Jane Example",
  LEGAL_CONTACT: "contact@example.org",
};

function fakeD1(db: DatabaseSync): D1Database {
  const statement = (sql: string, params: unknown[] = []) => ({
    bind: (...values: unknown[]) => statement(sql, values),
    async all<T>() {
      return { results: db.prepare(sql).all(...(params as never[])) as T[], success: true };
    },
    async first<T>() {
      return (db.prepare(sql).get(...(params as never[])) ?? null) as T | null;
    },
    async run() {
      const result = db.prepare(sql).run(...(params as never[]));
      return { success: true, meta: { changes: Number(result.changes) } };
    },
  });
  return { prepare: (sql: string) => statement(sql) } as unknown as D1Database;
}

let sqlite: DatabaseSync;
let env: Env;
let allowed: boolean;

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(new URL("../migrations/", import.meta.url)).sort()) {
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  }
  allowed = true;
  env = {
    REPORTS: fakeD1(sqlite),
    MEDIA: {} as R2Bucket,
    REPORT_LIMIT: {
      async limit() {
        return { success: allowed };
      },
    },
    ...LEGAL,
  };
});

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

function fetchSite(path: string, init: RequestInit = {}, withEnv: Env = env): Promise<Response> {
  const request = new Request(`${ORIGIN}${path}`, init) as Request<
    unknown,
    IncomingRequestCfProperties
  >;
  return worker.fetch(request, withEnv, ctx) as Promise<Response>;
}

/** A form as a person fills it, shown ten seconds ago. */
function filled(overrides: Record<string, string | string[]> = {}): URLSearchParams {
  const base: Record<string, string | string[]> = {
    name: "Jane Example",
    company: "Example Climate",
    email: "jane@example.org",
    phone: "+33 1 23 45 67 89",
    services: ["pilot", "install"],
    trades: ["smoke_control", "hvac"],
    team_size: "11-50",
    hosting: "own_server",
    message: "Two jobs a year.\nWe would like to try it on a closed one.",
    consent: "yes",
    axr_leave_empty: "",
    t: String(Date.now() - 10_000),
    ...overrides,
  };
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(base)) {
    for (const v of Array.isArray(value) ? value : [value]) form.append(key, v);
  }
  return form;
}

function post(path: string, form: URLSearchParams, headers: Record<string, string> = {}) {
  return fetchSite(path, {
    method: "POST",
    body: form.toString(),
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: ORIGIN,
      ...headers,
    },
    redirect: "manual",
  });
}

const rows = () => sqlite.prepare("SELECT * FROM quote_request").all() as Record<string, string>[];

describe("legal notice", () => {
  it("is complete only when every part is set", () => {
    expect(legalNotice(LEGAL)).not.toBeNull();
    for (const key of Object.keys(LEGAL)) {
      expect(legalNotice({ ...LEGAL, [key]: " " })).toBeNull();
    }
    expect(legalNotice({})).toBeNull();
  });

  it("shows the publisher, the host and the privacy notice, in both languages", async () => {
    for (const path of ["/mentions-legales/", "/en/legal/"]) {
      const html = await (await fetchSite(path)).text();
      expect(html).toContain("Fictive Publisher SAS");
      expect(html).toContain("Cloudflare, Inc.");
      expect(html).toContain('id="privacy"');
    }
    const bare = await (
      await fetchSite("/mentions-legales/", {}, { ...env, LEGAL_DIRECTOR: "" })
    ).text();
    expect(bare).not.toContain("Fictive Publisher SAS");
    expect(bare).toContain(QUOTE_TEXT.fr.legal.publisherMissing.replaceAll("'", "&#39;"));
  });

  it("is linked from the footer of every page", async () => {
    for (const path of ["/", "/en/", "/docs/", "/en/docs/api/"]) {
      const html = await (await fetchSite(path)).text();
      expect(html).toMatch(/href="\/(en\/legal|mentions-legales)\/"/);
    }
  });
});

describe("parsing a quote request", () => {
  const now = Date.now();

  it("takes a filled form, its lists in the page's order", () => {
    const parsed = parseQuote(filled(), now);
    expect(parsed.kind).toBe("quote");
    if (parsed.kind !== "quote") return;
    expect(parsed.quote.services).toEqual(["install", "pilot"]);
    expect(parsed.quote.trades).toEqual(["hvac", "smoke_control"]);
    expect(parsed.quote.message).toContain("\n");
  });

  it("treats a filled trap or a form posted at once as a robot, and a day-old form as expired", () => {
    expect(parseQuote(filled({ axr_leave_empty: "http://spam.example" }), now).kind).toBe("robot");
    expect(parseQuote(filled({ t: String(now - 1_000) }), now).kind).toBe("robot");
    expect(parseQuote(filled({ t: "soon" }), now).kind).toBe("robot");
    expect(parseQuote(filled({ t: "1e3" }), now).kind).toBe("robot");
    expect(parseQuote(filled({ t: String(now - 2 * 86_400_000) }), now).kind).toBe("expired");
  });

  it("removes the invisible characters ordinary text carries from a message", () => {
    const parsed = parseQuote(filled({ message: "co\u00ADord\u200Bination \u2764\uFE0F" }), now);
    expect(parsed.kind === "quote" && parsed.quote.message).toBe("coordination \u2764");
  });

  it.each([
    [{ name: "" }, "name"],
    [{ name: "Jane\nExample" }, "name"],
    [{ company: "x".repeat(QUOTE_LIMITS.company + 1) }, "company"],
    [{ email: "not-an-address" }, "email"],
    [{ email: "a@b.c\r\nBcc: x@y.z" }, "email"],
    [{ phone: "call me" }, "phone"],
    [{ services: [] }, "services"],
    [{ services: ["install", "audit"] }, "services"],
    [{ trades: ["hvac", "roofing"] }, "trades"],
    [{ team_size: ["1-10", "11-50"] }, "teamSize"],
    [{ hosting: "cloud" }, "hosting"],
    [{ message: "reversed\u202Etext" }, "message"],
    [{ name: "Jane\u00ADExample" }, "name"],
    [{ message: "x".repeat(QUOTE_LIMITS.message + 1) }, "message"],
    [{ consent: "" }, "consent"],
  ] as const)("refuses %j as %s", (override, field) => {
    expect(parseQuote(filled(override as Record<string, string | string[]>), now)).toEqual({
      kind: "invalid",
      field,
    });
  });

  it("accepts an empty phone, no trade and no message", () => {
    expect(parseQuote(filled({ phone: "", trades: [], message: "" }), now).kind).toBe("quote");
  });
});

describe("the quote request page", () => {
  it("is closed, and the landing page offers nothing, while the legal notice is missing", async () => {
    const closed = { ...env, LEGAL_PUBLISHER: undefined };
    const page = await fetchSite("/devis/", {}, closed);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).not.toContain("<form");
    const home = await (await fetchSite("/", {}, closed)).text();
    expect(home).not.toContain('id="services"');
    const refused = await fetchSite(
      "/devis/",
      {
        method: "POST",
        body: filled().toString(),
        headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
      },
      closed,
    );
    expect(refused.status).toBe(403);
    expect(rows()).toHaveLength(0);
  });

  for (const locale of LOCALES) {
    it(`shows the form in ${locale} with its own CSP and a same-origin referrer policy`, async () => {
      const path = locale === "fr" ? "/devis/" : "/en/quote/";
      const response = await fetchSite(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-security-policy")).toContain("form-action 'self'");
      expect(response.headers.get("referrer-policy")).toBe("same-origin");
      expect(response.headers.get("cache-control")).toBe("no-store");
      const html = await response.text();
      expect(html).toContain(`<form class="quote-form" method="post" action="${path}">`);
      expect(html).toContain('name="axr_leave_empty"');
      // No script of its own beyond the site's, nothing from another site.
      expect(html).not.toMatch(/<script\b/i);
      expect(html).not.toMatch(/https?:\/\/(?!axiomrivet\.trium-tech\.com|github\.com)[a-z]/i);
    });
  }

  it("lists the services on the landing page and links to the form", () => {
    for (const locale of LOCALES) {
      const html = renderPage(locale, ORIGIN, { quotes: true });
      expect(html).toContain('id="services"');
      expect(html).toContain(locale === "fr" ? 'href="/devis/"' : 'href="/en/quote/"');
    }
  });

  it("offers the quote from the top of the landing page only while the form is open", () => {
    for (const locale of LOCALES) {
      const form = locale === "fr" ? 'href="/devis/"' : 'href="/en/quote/"';
      const top = (html: string) => html.slice(0, html.indexOf("data-scene"));
      const open = top(renderPage(locale, ORIGIN, { quotes: true }));
      // Header link and the second hero button, the free installation staying the first action.
      expect(open.split(form).length - 1).toBe(2);
      expect(open.indexOf('href="#install"')).toBeLessThan(open.lastIndexOf(form));
      expect(open).toContain('href="https://github.com/Trium-Tech-LAB/AxiomRivet"');
      expect(top(renderPage(locale, ORIGIN))).not.toContain(form);
    }
  });

  it("stores a request and sends the person to the thank-you page", async () => {
    const response = await post("/en/quote/", filled());
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/en/quote/thanks/`);
    const [row] = rows();
    expect(row).toMatchObject({
      locale: "en",
      name: "Jane Example",
      email: "jane@example.org",
      services: "install,pilot",
      trades: "hvac,smoke_control",
      team_size: "11-50",
      hosting: "own_server",
      status: "new",
    });
    const thanks = await fetchSite("/en/quote/thanks/");
    expect(thanks.status).toBe(200);
    expect(thanks.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("answers a robot as a person, and stores nothing", async () => {
    const response = await post("/devis/", filled({ axr_leave_empty: "x" }));
    expect(response.status).toBe(303);
    expect(rows()).toHaveLength(0);
  });

  it("brings the form back with what was typed, escaped, when a field is refused", async () => {
    const response = await post("/devis/", filled({ email: "nope", company: `<b>"Acme"</b>` }));
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain('role="alert"');
    expect(html).toContain("&lt;b&gt;&quot;Acme&quot;&lt;/b&gt;");
    expect(html).not.toContain("<b>");
    expect(html).toMatch(/id="q-email"[^>]*aria-invalid="true"[^>]*autofocus/);
    expect(html).toContain("<title>Erreur : Demander un devis");
    expect(rows()).toHaveLength(0);
  });

  it("keeps the time the form was first served, so that a quick correction goes through", async () => {
    const first = String(Date.now() - 10_000);
    const refused = await post("/devis/", filled({ email: "nope", t: first }));
    expect(await refused.text()).toContain(`name="t" value="${first}"`);
    const corrected = await post("/devis/", filled({ t: first }));
    expect(corrected.status).toBe(303);
    expect(rows()).toHaveLength(1);
  });

  it("gives a day-old form back with what was typed and a fresh time, storing nothing", async () => {
    const old = String(Date.now() - 2 * 86_400_000);
    const response = await post("/en/quote/", filled({ t: old }));
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain(QUOTE_TEXT.en.page.expired);
    expect(html).toContain('value="Jane Example"');
    expect(html).not.toContain(`value="${old}"`);
    expect(rows()).toHaveLength(0);
    // Sent again at once, it is stored, not taken for a robot's.
    const fresh = html.match(/name="t" value="(\d+)"/)?.[1] ?? "";
    expect(fresh).not.toBe("");
    expect((await post("/en/quote/", filled({ t: fresh }))).status).toBe(303);
    expect(rows()).toHaveLength(1);
  });

  it("takes a message at its full length outside ASCII", async () => {
    const accented = filled({ message: "é".repeat(QUOTE_LIMITS.message) });
    expect((await post("/devis/", accented)).status).toBe(303);
    expect(rows()).toHaveLength(1);
  });

  it("refuses a post from another site, another body type and an oversized body", async () => {
    expect((await post("/devis/", filled(), { origin: "https://evil.example" })).status).toBe(403);
    expect((await post("/devis/", filled(), { origin: "null" })).status).toBe(403);
    expect((await post("/devis/", filled(), { "content-type": "application/json" })).status).toBe(
      415,
    );
    const big = filled({ message: "x".repeat(QUOTE_LIMITS.body) });
    expect((await post("/devis/", big)).status).toBe(413);
    expect(rows()).toHaveLength(0);
  });

  it("stops at the rate limit and at the daily cap", async () => {
    allowed = false;
    const limited = await post("/devis/", filled());
    expect(limited.status).toBe(429);
    expect(await limited.text()).toContain('value="Jane Example"');
    allowed = true;
    const insert = sqlite.prepare(
      "INSERT INTO quote_request (id, received_at, locale, name, company, email, services, team_size, hosting) VALUES (?, ?, 'fr', 'n', 'c', 'e@x.y', 'install', '1-10', 'undecided')",
    );
    const today = new Date().toISOString();
    for (let i = 0; i < QUOTE_LIMITS.perDay; i++) insert.run(crypto.randomUUID(), today);
    const capped = await post("/devis/", filled());
    expect(capped.status).toBe(429);
    // The cap is honest about lasting until tomorrow and gives the contact, kept from obfuscation.
    expect(await capped.text()).toContain("<!--email_off-->contact@example.org<!--/email_off-->");
    expect(rows()).toHaveLength(QUOTE_LIMITS.perDay);
  });

  it("deletes requests older than twelve months", async () => {
    const insert = sqlite.prepare(
      "INSERT INTO quote_request (id, received_at, locale, name, company, email, services, team_size, hosting) VALUES (?, ?, 'fr', 'n', 'c', 'e@x.y', 'install', '1-10', 'undecided')",
    );
    insert.run(crypto.randomUUID(), "2025-01-01T00:00:00.000Z");
    insert.run(crypto.randomUUID(), "2026-12-01T00:00:00.000Z");
    expect(await purgeQuotes(env.REPORTS, new Date("2026-12-19T00:00:00.000Z"))).toBe(1);
    expect(rows()).toHaveLength(1);
  });

  it("redirects the paths written without their final slash", async () => {
    for (const [from, to] of [
      ["/devis", "/devis/"],
      ["/en/quote", "/en/quote/"],
      ["/mentions-legales", "/mentions-legales/"],
      ["/en/legal", "/en/legal/"],
    ]) {
      const response = await fetchSite(from as string, { redirect: "manual" });
      expect(response.status).toBe(301);
      expect(response.headers.get("location")).toBe(`${ORIGIN}${to}`);
    }
  });

  it("states no verdict on a document, in any language", () => {
    const banned = /\b(compliant|compliance|conforming|conforme|conformité|certifié|certified)\b/i;
    for (const locale of LOCALES) expect(JSON.stringify(QUOTE_TEXT[locale])).not.toMatch(banned);
  });
});

describe("the e-mail that tells the publisher", () => {
  type Sent = Parameters<SendEmail["send"]>[0];
  let sent: Sent[];
  let pending: Promise<unknown>[];
  let mailEnv: Env;
  const waitingCtx = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {},
  } as unknown as ExecutionContext;

  beforeEach(() => {
    sent = [];
    pending = [];
    mailEnv = {
      ...env,
      QUOTE_MAIL: {
        async send(message: Sent) {
          sent.push(message);
          return { messageId: "fake" };
        },
      } as SendEmail,
      QUOTE_MAIL_FROM: "quotes@example.org",
      QUOTE_MAIL_TO: "publisher@example.org",
      QUOTE_MAIL_LOCALE: "fr",
    };
  });

  async function postWith(withEnv: Env, form = filled()) {
    const request = new Request(`${ORIGIN}/devis/`, {
      method: "POST",
      body: form.toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
      redirect: "manual",
    }) as Request<unknown, IncomingRequestCfProperties>;
    const response = await worker.fetch(request, withEnv, waitingCtx);
    await Promise.all(pending);
    return response;
  }

  it("goes to the one recipient and holds nothing of the request", async () => {
    expect((await postWith(mailEnv)).status).toBe(303);
    expect(sent).toHaveLength(1);
    const mail = sent[0] as Sent & { text: string; to: string };
    expect(mail.to).toBe("publisher@example.org");
    expect(mail.subject).toBe(QUOTE_TEXT.fr.mail.subject);
    expect(mail.text).toContain(`${ORIGIN}/admin/quotes/`);
    const whole = JSON.stringify(mail);
    for (const part of ["Jane", "Example Climate", "jane@example.org", "23 45", "Two jobs"]) {
      expect(whole).not.toContain(part);
    }
    expect(mail.replyTo).toBeUndefined();
  });

  it("is sent once for requests that follow within the quiet hour", async () => {
    await postWith(mailEnv);
    await postWith(mailEnv);
    await postWith(mailEnv);
    expect(rows()).toHaveLength(3);
    expect(sent).toHaveLength(1);
  });

  it("is not sent for a robot, a refused form or without its settings", async () => {
    await postWith(mailEnv, filled({ axr_leave_empty: "x" }));
    await postWith(mailEnv, filled({ email: "nope" }));
    expect(sent).toHaveLength(0);
    await postWith({ ...mailEnv, QUOTE_MAIL_TO: " " });
    await postWith({ ...mailEnv, QUOTE_MAIL: undefined });
    expect(sent).toHaveLength(0);
    expect(rows()).toHaveLength(2);
  });

  it("is sent once for two requests stored at the same moment", async () => {
    const at = new Date("2026-12-19T09:00:00.000Z");
    const text = (language: "fr" | "en") => QUOTE_TEXT[language].mail;
    const results = await Promise.all([
      notifyQuote(mailEnv, "a", at, ORIGIN, text),
      notifyQuote(mailEnv, "b", at, ORIGIN, text),
    ]);
    expect(results.sort()).toEqual(["quiet", "sent"]);
    expect(sent).toHaveLength(1);
    const later = new Date(at.getTime() + 61 * 60_000);
    expect(await notifyQuote(mailEnv, "c", later, ORIGIN, text)).toBe("sent");
  });

  it("keeps the request when sending fails", async () => {
    const failing = {
      ...mailEnv,
      QUOTE_MAIL: {
        async send() {
          throw new Error("E_RECIPIENT_NOT_ALLOWED");
        },
      } as unknown as SendEmail,
    };
    expect((await postWith(failing)).status).toBe(303);
    expect(rows()).toHaveLength(1);
    // The hour is given back: the next request tells.
    await postWith(mailEnv);
    expect(sent).toHaveLength(1);
  });
});
