// Quote requests left on the site's form: installation, configuration, training or a pilot project
// (maintainer, 2026-12-19). A plain HTML form posted to the page itself, no script, no cookie and no
// third-party captcha: a hidden field robots fill, the time the form took, the rate limit per
// address and a daily cap. The sender's IP address is used only by the rate limit, never written.
// The form is open only once the publisher's legal notice is configured (`legalNotice`): personal
// data is never collected on a site that does not say who collects it.

export const QUOTE_LIMITS = {
  // Percent-encoded: a character outside ASCII takes up to nine bytes (twelve for one outside the
  // basic plane), so every field at its own limit still fits.
  body: 65_536,
  name: 120,
  company: 160,
  email: 254,
  phone: 40,
  message: 4_000,
  /** Requests accepted per UTC day, whatever their sender, so that spam has a bounded cost. */
  perDay: 100,
  retentionDays: 365,
  /** A person takes longer than this to fill the form; a robot posting at once does not. */
  minSeconds: 3,
  /** A form older than this was not filled by the person posting it now. */
  maxSeconds: 86_400,
} as const;

export const SERVICES = ["install", "configure", "training", "pilot"] as const;
export const TRADES = [
  "hvac",
  "smoke_control",
  "electrical",
  "low_current",
  "sprinkler",
  "piping",
] as const;
export const TEAM_SIZES = ["1-10", "11-50", "51-200", "200+"] as const;
export const HOSTING = ["own_server", "need_server", "undecided"] as const;
export const QUOTE_STATUSES = ["new", "contacted", "closed", "dismissed"] as const;

export type Service = (typeof SERVICES)[number];
export type Trade = (typeof TRADES)[number];
export type TeamSize = (typeof TEAM_SIZES)[number];
export type Hosting = (typeof HOSTING)[number];
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/** The form's field names, as the page writes them and the parser reads them. */
export const FIELD = {
  name: "name",
  company: "company",
  email: "email",
  phone: "phone",
  services: "services",
  trades: "trades",
  teamSize: "team_size",
  hosting: "hosting",
  message: "message",
  consent: "consent",
  /** Hidden from people by the stylesheet and labelled for screen readers as "leave empty"; a
   * name no autofill profile holds, so that a browser or a password manager never fills it. */
  trap: "axr_leave_empty",
  /** When the page was served, in milliseconds since the epoch. */
  shownAt: "t",
} as const;

export type QuoteField = Exclude<keyof typeof FIELD, "trap" | "shownAt">;

export type Quote = {
  name: string;
  company: string;
  email: string;
  phone: string;
  services: Service[];
  trades: Trade[];
  teamSize: TeamSize;
  hosting: Hosting;
  message: string;
};

/** What a submitted form became: a request to store, a refused field, a form served too long ago
 * to be taken as it is, or a robot to drop quietly. */
export type Parsed =
  | { kind: "quote"; quote: Quote }
  | { kind: "invalid"; field: QuoteField }
  | { kind: "expired" }
  | { kind: "robot" };

/** The publisher's legal notice, from Worker secrets, never from the repository. */
export type LegalNotice = {
  publisher: string;
  registration: string;
  address: string;
  director: string;
  contact: string;
};

export type LegalEnv = {
  LEGAL_PUBLISHER?: string;
  LEGAL_REGISTRATION?: string;
  LEGAL_ADDRESS?: string;
  LEGAL_DIRECTOR?: string;
  LEGAL_CONTACT?: string;
};

/** The legal notice when every part of it is set; null otherwise, and the form stays closed. */
export function legalNotice(env: LegalEnv): LegalNotice | null {
  const parts = [
    env.LEGAL_PUBLISHER,
    env.LEGAL_REGISTRATION,
    env.LEGAL_ADDRESS,
    env.LEGAL_DIRECTOR,
    env.LEGAL_CONTACT,
  ].map((value) => (value ?? "").trim());
  if (parts.some((value) => value === "")) return null;
  const [publisher, registration, address, director, contact] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  return { publisher, registration, address, director, contact };
}

/**
 * Characters that could hide text from the person who reads the request: controls other than tab,
 * line feed and carriage return, format characters, private-use, surrogate and unassigned code
 * points, line and paragraph separators, variation selectors and blank fillers (as src/reports.ts).
 */
const HIDDEN =
  /[\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}\u{115F}\u{1160}\u{3164}\u{FFA0}\u{180E}]|\p{Variation_Selector}|(?![\t\n\r])\p{Cc}/u;
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const PHONE = /^\+?[0-9 ().-]{6,}$/;
/** Invisible characters that ordinary text carries (a soft hyphen pasted from a word processor, the
 * joiners and variation selectors of an emoji): removed from a message rather than refused. */
const HARMLESS = /\u00AD|\u200B|\u200C|\u200D|\u2060|\uFE0E|\uFE0F/g;
/** A single line: names, companies, addresses and phone numbers hold no line break. */
const LINE_BREAK = /[\r\n\t]/;

function text(form: URLSearchParams, name: string, max: number, oneLine: boolean): string | null {
  let value = (form.get(name) ?? "").replace(/\r\n/g, "\n").trim();
  if (!oneLine) value = value.replace(HARMLESS, "");
  if (value.length > max || HIDDEN.test(value)) return null;
  if (oneLine && LINE_BREAK.test(value)) return null;
  return value;
}

function choices<T extends string>(
  form: URLSearchParams,
  name: string,
  allowed: readonly T[],
): T[] | null {
  const values = form.getAll(name);
  if (values.some((value) => !(allowed as readonly string[]).includes(value))) return null;
  // In the order the page lists them, each once.
  return allowed.filter((value) => values.includes(value));
}

function one<T extends string>(form: URLSearchParams, name: string, allowed: readonly T[]) {
  const values = form.getAll(name);
  if (values.length !== 1) return null;
  const value = values[0] as string;
  return (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** When the form was first served, as posted; null when the field is missing or not a time. */
export function shownAtOf(form: URLSearchParams): number | null {
  const raw = form.get(FIELD.shownAt) ?? "";
  if (!/^\d{1,15}$/.test(raw)) return null;
  return Number(raw);
}

/** Reads a posted form; `now` in milliseconds. A form brought back after a refused field keeps the
 * time it was first served, so that a quick correction is not taken for a robot. */
export function parseQuote(form: URLSearchParams, now: number): Parsed {
  if ((form.get(FIELD.trap) ?? "") !== "") return { kind: "robot" };
  const shownAt = shownAtOf(form);
  if (shownAt === null) return { kind: "robot" };
  const age = (now - shownAt) / 1000;
  if (age < QUOTE_LIMITS.minSeconds) return { kind: "robot" };
  // A tab left open for a day: given back to the person with what they typed, never dropped.
  if (age > QUOTE_LIMITS.maxSeconds) return { kind: "expired" };

  const name = text(form, FIELD.name, QUOTE_LIMITS.name, true);
  if (name === null || name === "") return { kind: "invalid", field: "name" };
  const company = text(form, FIELD.company, QUOTE_LIMITS.company, true);
  if (company === null || company === "") return { kind: "invalid", field: "company" };
  const email = text(form, FIELD.email, QUOTE_LIMITS.email, true);
  if (email === null || !EMAIL.test(email)) return { kind: "invalid", field: "email" };
  const phone = text(form, FIELD.phone, QUOTE_LIMITS.phone, true);
  if (phone === null || (phone !== "" && !PHONE.test(phone))) {
    return { kind: "invalid", field: "phone" };
  }
  const services = choices(form, FIELD.services, SERVICES);
  if (services === null || services.length === 0) return { kind: "invalid", field: "services" };
  const trades = choices(form, FIELD.trades, TRADES);
  if (trades === null) return { kind: "invalid", field: "trades" };
  const teamSize = one(form, FIELD.teamSize, TEAM_SIZES);
  if (teamSize === null) return { kind: "invalid", field: "teamSize" };
  const hosting = one(form, FIELD.hosting, HOSTING);
  if (hosting === null) return { kind: "invalid", field: "hosting" };
  const message = text(form, FIELD.message, QUOTE_LIMITS.message, false);
  if (message === null) return { kind: "invalid", field: "message" };
  if (form.get(FIELD.consent) !== "yes") return { kind: "invalid", field: "consent" };
  return {
    kind: "quote",
    quote: { name, company, email, phone, services, trades, teamSize, hosting, message },
  };
}

/** Stores a request unless today's cap is reached; returns its id, or null at the cap. The count
 * and the insert are one statement, so that requests arriving together cannot pass the cap. */
export async function storeQuote(
  db: D1Database,
  quote: Quote,
  locale: "fr" | "en",
  now: Date,
): Promise<string | null> {
  const day = `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
  const id = crypto.randomUUID();
  const result = await db
    .prepare(
      `INSERT INTO quote_request (id, received_at, locale, name, company, email, phone, services, trades, team_size, hosting, message)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT count(*) FROM quote_request WHERE received_at >= ?) < ?`,
    )
    .bind(
      id,
      now.toISOString(),
      locale,
      quote.name,
      quote.company,
      quote.email,
      quote.phone,
      quote.services.join(","),
      quote.trades.join(","),
      quote.teamSize,
      quote.hosting,
      quote.message,
      day,
      QUOTE_LIMITS.perDay,
    )
    .run();
  return (result.meta.changes ?? 0) > 0 ? id : null;
}

/** Deletes the requests older than the retention period; returns how many went. */
export async function purgeQuotes(db: D1Database, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - QUOTE_LIMITS.retentionDays * 86_400_000).toISOString();
  const result = await db
    .prepare("DELETE FROM quote_request WHERE received_at < ?")
    .bind(cutoff)
    .run();
  return result.meta.changes ?? 0;
}

/** The e-mail that tells the publisher a request arrived; every part unset means no e-mail. */
export type QuoteMailEnv = {
  /** `send_email` binding of wrangler.jsonc, restricted there to the one destination. */
  QUOTE_MAIL?: SendEmail;
  /** Sender, on a domain onboarded to Cloudflare Email Sending. */
  QUOTE_MAIL_FROM?: string;
  /** Recipient, the same address as the binding's `destination_address`. */
  QUOTE_MAIL_TO?: string;
  /** Language of the e-mail: `fr` or `en` (default). */
  QUOTE_MAIL_LOCALE?: string;
};

/** One e-mail at most per this many minutes, whatever the number of requests. */
export const QUOTE_MAIL_QUIET_MINUTES = 60;

export type QuoteMailText = { subject: string; body: (origin: string, waiting: number) => string };

/**
 * Tells the publisher that request `id` arrived, without any of its content: the e-mail names
 * no person, company or message and points to the screen /admin/quotes/. The form can therefore
 * not be used to carry text into the publisher's mailbox, and a request deleted from the
 * database leaves no copy behind. At most one e-mail an hour: a request that comes within the
 * hour of the last e-mail stays quiet, and the next e-mail gives the count of all those waiting.
 */
export async function notifyQuote(
  env: QuoteMailEnv & { REPORTS: D1Database },
  _id: string,
  now: Date,
  origin: string,
  text: (locale: "fr" | "en") => QuoteMailText,
): Promise<"sent" | "off" | "quiet" | "failed"> {
  const from = (env.QUOTE_MAIL_FROM ?? "").trim();
  const to = (env.QUOTE_MAIL_TO ?? "").trim();
  if (env.QUOTE_MAIL === undefined || from === "" || to === "") return "off";
  const since = new Date(now.getTime() - QUOTE_MAIL_QUIET_MINUTES * 60_000).toISOString();
  // One request claims the hour in a single statement; any other within it stays quiet, however
  // close together they arrive.
  const claim = await env.REPORTS.prepare(
    "UPDATE quote_mail SET last_sent = ? WHERE id = 1 AND last_sent < ?",
  )
    .bind(now.toISOString(), since)
    .run();
  if ((claim.meta.changes ?? 0) === 0) return "quiet";
  const waiting = await env.REPORTS.prepare(
    "SELECT count(*) AS n FROM quote_request WHERE status = 'new'",
  ).first<{ n: number }>();
  const mail = text(env.QUOTE_MAIL_LOCALE === "fr" ? "fr" : "en");
  try {
    await env.QUOTE_MAIL.send({
      from: { name: "AxiomRivet", email: from },
      to,
      subject: mail.subject,
      text: mail.body(origin, waiting?.n ?? 1),
    });
    return "sent";
  } catch {
    // The request is stored whatever happens here; the screen shows it. The hour is given back,
    // so that the next request tries again.
    await env.REPORTS.prepare("UPDATE quote_mail SET last_sent = '' WHERE id = 1 AND last_sent = ?")
      .bind(now.toISOString())
      .run();
    return "failed";
  }
}
