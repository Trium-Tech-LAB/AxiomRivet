import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { isLocale, type Locale } from "../../i18n";
import type { Database } from "../database.types";
import { secondFactorRequired } from "../second-factor.server";
import { readSteeringInput } from "../steering/steering.server";
import { supabasePublishableKey, supabaseUrl } from "../supabase-config";
import { all } from "../tags/tags.server";
import { type DigestProject, digestProject, needsAttention, renderDigest } from "./build";
import { mintDigestToken, readOnlyFetch } from "./token.server";

type Client = SupabaseClient<Database>;

/** What a run reports: counts only, never an address, a user id or an error's text. */
export type DigestReport = {
  accounts: number;
  sent: number;
  nothing: number;
  optedOut: number;
  notEligible: number;
  alreadySent: number;
  failed: Record<string, number>;
};

export type DigestRun = {
  service: Client;
  secret: string;
  /** The day in Paris: the reads' "today" and the key that stops a second digest that day. */
  day: string;
  publicUrl: string;
  send: (to: string, subject: string, text: string) => Promise<void>;
  /** Reads and renders as usual but claims no day, so a later real run still sends. */
  dryRun?: boolean;
  /** Only these accounts (tests); every account otherwise. */
  only?: Set<string>;
  now?: () => number;
};

/** A client that reads as one person, through that person's policies, and cannot write. */
export function personClient(secret: string, userId: string, now = Date.now): Client {
  // A token per request, so a person with many projects never outlives one (review S2).
  return createClient<Database>(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => mintDigestToken(secret, userId, now()),
    global: { fetch: readOnlyFetch() },
  });
}

/** The numbers of each project the person follows that needs attention, in project order. */
export async function digestFor(client: Client, day: string): Promise<DigestProject[]> {
  try {
    return await readDigest(client, day);
  } catch (failure) {
    // A read refused (token, guard or policy) is reported as `read`, with the database's code
    // when it gave one: codes carry no content (review S4).
    const code = (failure as { code?: unknown } | null)?.code;
    throw Object.assign(new Error("read"), {
      code: typeof code === "string" && code !== "" ? `read_${code}` : "read",
    });
  }
}

async function readDigest(client: Client, day: string): Promise<DigestProject[]> {
  const rows = await all<{ id: string }>((from, to) =>
    client.from("project").select("id").order("created_at").order("id").range(from, to),
  );
  const projects: DigestProject[] = [];
  for (const { id } of rows) {
    const input = await readSteeringInput(client, id, day);
    // An external account reads no steering: no section, hence no digest.
    if (input) projects.push(digestProject(id, input));
  }
  return projects.filter(needsAttention);
}

/** Listed accounts, in pages: the Auth admin API returns at most `perPage` at a time. */
async function allUsers(service: Client): Promise<User[]> {
  const users: User[] = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw Object.assign(new Error("users"), { code: error.code ?? "auth" });
    users.push(...data.users);
    if (data.users.length < 200) return users;
  }
}

/**
 * A person may receive a digest when their account is confirmed, not banned, and has a verified
 * second factor: the token read is at that level, so an account without one would read more
 * than its own session could (review of R31, S4, the same rule as the password reset). The last
 * condition holds only while the deployment requires the second factor.
 */
export async function eligible(service: Client, listed: User, now: number): Promise<boolean> {
  // The digest builds nothing for a person it cannot read: the next day's run tries again.
  return readEligibility(service, listed.id, now).catch(() => false);
}

/**
 * `eligible`, except that a failed read of the account or of its factors throws (code
 * `read_eligibility`) instead of answering no: a caller that records the answer for good, as the
 * event e-mails do, must not record a passing Auth outage as a person found not eligible.
 */
export async function readEligibility(
  service: Client,
  userId: string,
  now: number,
): Promise<boolean> {
  const failed = () => Object.assign(new Error("read eligibility"), { code: "read_eligibility" });
  // Read again: an account disabled since the run listed it is not read for (review nit).
  const fresh = await service.auth.admin.getUserById(userId);
  if (fresh.error) throw failed();
  if (!fresh.data.user) return false;
  const user = fresh.data.user;
  if (!user.email || !user.email_confirmed_at) return false;
  const banned = (user as User & { banned_until?: string | null }).banned_until;
  if (banned && Date.parse(banned) > now) return false;
  // Where the operator turned the second factor off, a session reads at aal1 just as much.
  if (!(await secondFactorRequired(service))) return true;
  const factors = await service.auth.admin.mfa.listFactors({ userId: user.id });
  if (factors.error) throw failed();
  return factors.data.factors.some((f) => f.status === "verified");
}

const codeOf = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(code) ? code : "unknown";
};

/**
 * R42: one digest per person and per day, each built from that person's own steering view. People
 * are handled one after the other, each by one call that reads, writes and sends to that same
 * account: no state crosses from one person to the next. A day is claimed before the send, so a
 * second run (or a concurrent one) sends nothing; a failed send is not retried that day.
 */
export async function runDigest(run: DigestRun): Promise<DigestReport> {
  const now = run.now ?? Date.now;
  const report: DigestReport = {
    accounts: 0,
    sent: 0,
    nothing: 0,
    optedOut: 0,
    notEligible: 0,
    alreadySent: 0,
    failed: {},
  };
  const users = (await allUsers(run.service)).filter((u) => !run.only || run.only.has(u.id));
  const preferences = await all<{ user_id: string; digest: boolean; locale: string | null }>(
    (from, to) =>
      run.service
        .from("person_preference")
        .select("user_id, digest, locale")
        .order("user_id")
        .range(from, to),
  );
  const preferenceOf = new Map(preferences.map((p) => [p.user_id, p]));
  for (const user of users) {
    report.accounts += 1;
    try {
      const preference = preferenceOf.get(user.id);
      if (preference && !preference.digest) {
        report.optedOut += 1;
        continue;
      }
      if (!(await eligible(run.service, user, now()))) {
        report.notEligible += 1;
        continue;
      }
      const projects = await digestFor(personClient(run.secret, user.id, now), run.day);
      if (projects.length === 0) {
        report.nothing += 1;
        continue;
      }
      if (run.dryRun) {
        // Counts what a real run would send now: a day already claimed counts as sent.
        const { data: sent, error: seen } = await run.service
          .from("digest_sent")
          .select("day")
          .eq("user_id", user.id)
          .eq("day", run.day)
          .maybeSingle();
        if (seen) throw Object.assign(new Error("claim"), { code: seen.code });
        if (sent) {
          report.alreadySent += 1;
          continue;
        }
        const { subject, text } = renderDigest("en", projects, run.day, run.publicUrl);
        await run.send(user.email as string, subject, text);
        report.sent += 1;
        continue;
      }
      const claimed = await run.service
        .from("digest_sent")
        .insert({ user_id: user.id, day: run.day });
      if (claimed.error?.code === "23505") {
        report.alreadySent += 1;
        continue;
      }
      if (claimed.error) throw Object.assign(new Error("claim"), { code: claimed.error.code });
      const locale: Locale = isLocale(preference?.locale) ? preference.locale : "en";
      const { subject, text } = renderDigest(locale, projects, run.day, run.publicUrl);
      await run.send(user.email as string, subject, text);
      report.sent += 1;
    } catch (failure) {
      const code = codeOf(failure);
      report.failed[code] = (report.failed[code] ?? 0) + 1;
    }
  }
  return report;
}
