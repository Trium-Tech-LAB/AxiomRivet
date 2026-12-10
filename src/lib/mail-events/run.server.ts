import type { SupabaseClient } from "@supabase/supabase-js";
import { isLocale, type Locale } from "../../i18n";
import type { Database } from "../database.types";
import { personClient, readEligibility } from "../digest/run.server";
import { allIn } from "../tags/tags.server";
import { type MailEventKind, type MailProject, renderEventMail } from "./build";

type Client = SupabaseClient<Database>;
type MailEvent = Database["public"]["Tables"]["mail_event"]["Row"];

/** An event taken later than this is not worth an e-mail any more: handled as expired. */
export const MAIL_EVENT_MAX_AGE_MS = 24 * 3_600_000;
/** Events taken by one run, oldest first; the next run takes the rest. */
export const MAIL_EVENT_BATCH = 500;

/** What a run reports: counts only, never an address, a user id or an error's text. */
export type MailEventReport = {
  events: number;
  expired: number;
  noServer: number;
  mails: number;
  optedOut: number;
  notReader: number;
  notEligible: number;
  failed: Record<string, number>;
};

export type MailEventRun = {
  service: Client;
  secret: string;
  publicUrl: string;
  /** Whether a mail server is configured: without one, nothing is sent. */
  mailOn: boolean;
  /** Events of one window of this many minutes go in one e-mail per person (see windowStart). */
  windowMinutes: number;
  send: (to: string, subject: string, text: string) => Promise<void>;
  /** The clock of the windows (tests move it); tokens always use the real one. */
  now?: () => number;
  /** Only this project's events (tests); every project otherwise. */
  projectId?: string;
};

/**
 * The start of the window `now` falls in: windows are aligned on the epoch, so the events of one
 * window are all taken by the first run after it ends and go in one e-mail per person, whatever
 * the timer's period (a shorter one only sends sooner).
 */
export function windowStart(now: number, windowMinutes: number): number {
  const size = windowMinutes * 60_000;
  return Math.floor(now / size) * size;
}

const codeOf = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(code) ? code : "unknown";
};

/**
 * Whether the person reads the event's object now, through their own policies: the one check
 * that decides who receives an e-mail. Policies hide a row without an error; an error (a token
 * refused, the API down) is a failure of the run, never "not a reader".
 */
async function reads(client: Client, event: MailEvent): Promise<boolean> {
  const { data, error } = await client
    .from(event.object_table as "party_order")
    .select("id")
    .eq("id", event.object_id)
    .maybeSingle();
  if (error) throw Object.assign(new Error("read"), { code: `read_${error.code ?? "unknown"}` });
  return data !== null;
}

async function handle(service: Client, ids: string[], outcome: "sent" | "no_server") {
  if (ids.length === 0) return;
  const { error } = await service.from("mail_event_handled").upsert(
    ids.map((event_id) => ({ event_id, outcome })),
    { onConflict: "event_id", ignoreDuplicates: true },
  );
  if (error) throw Object.assign(new Error("handled"), { code: error.code });
}

/**
 * R97: one e-mail per person and per run, for the events older than the window that the person
 * reads now. People are handled one after the other; each delivery is claimed (an inserted row,
 * unique per event and person) before the e-mail goes, so a second or concurrent run sends no
 * event twice. A failed send is counted and not retried.
 */
export async function runMailEvents(run: MailEventRun): Promise<MailEventReport> {
  const now = run.now ?? Date.now;
  const report: MailEventReport = {
    events: 0,
    expired: 0,
    noServer: 0,
    mails: 0,
    optedOut: 0,
    notReader: 0,
    notEligible: 0,
    failed: {},
  };
  // A backlog older than a day is expired in bulk first, whether e-mail is on or not.
  const expired = await run.service.rpc("mail_events_expire", {
    p_before: new Date(now() - MAIL_EVENT_MAX_AGE_MS).toISOString(),
    ...(run.projectId && { p_project_id: run.projectId }),
  });
  if (expired.error) throw Object.assign(new Error("expire"), { code: expired.error.code });
  report.expired = expired.data ?? 0;
  const due = await run.service.rpc("mail_events_due", {
    p_before: new Date(windowStart(now(), run.windowMinutes)).toISOString(),
    p_limit: MAIL_EVENT_BATCH,
    ...(run.projectId && { p_project_id: run.projectId }),
  });
  if (due.error) throw Object.assign(new Error("due"), { code: due.error.code });
  const events = due.data ?? [];
  report.events = events.length;
  if (!run.mailOn) {
    await handle(
      run.service,
      events.map((e) => e.id),
      "no_server",
    );
    report.noServer = events.length;
    return report;
  }
  const fresh = events;

  // Who may receive each event, before each person's own read.
  const eventsOf = new Map<string, MailEvent[]>();
  for (const event of fresh) {
    const candidates = await run.service.rpc("mail_event_candidates", { p_event_id: event.id });
    if (candidates.error)
      throw Object.assign(new Error("candidates"), { code: candidates.error.code });
    for (const userId of candidates.data ?? [])
      eventsOf.set(userId, [...(eventsOf.get(userId) ?? []), event]);
  }
  const preferences = await allIn<{
    user_id: string;
    locale: string | null;
    mail_opt_out: MailEventKind[];
  }>([...eventsOf.keys()], (chunk, from, to) =>
    run.service
      .from("person_preference")
      .select("user_id, locale, mail_opt_out")
      .in("user_id", chunk)
      .order("user_id")
      .range(from, to),
  );
  const preferenceOf = new Map(preferences.map((p) => [p.user_id, p]));

  for (const [userId, theirs] of eventsOf) {
    const record = async (
      list: MailEvent[],
      outcome: "opted_out" | "not_reader" | "not_eligible" | "failed",
    ) => {
      if (list.length === 0) return;
      const { error } = await run.service.from("mail_delivery").upsert(
        list.map((e) => ({ event_id: e.id, user_id: userId, outcome })),
        { onConflict: "event_id,user_id", ignoreDuplicates: true },
      );
      if (error) throw Object.assign(new Error("delivery"), { code: error.code });
    };
    try {
      const preference = preferenceOf.get(userId);
      const optedOut = theirs.filter((e) => preference?.mail_opt_out.includes(e.kind));
      await record(optedOut, "opted_out");
      report.optedOut += optedOut.length;
      const wanted = theirs.filter((e) => !optedOut.includes(e));
      if (wanted.length === 0) continue;
      // A failed read of the account is a failed step, never "not eligible": the read error
      // ends the run before anything is handled, and the next run takes these events again.
      const user = await run.service.auth.admin.getUserById(userId);
      if (user.error) throw Object.assign(new Error("read user"), { code: "read_user" });
      if (!user.data.user?.email || !(await readEligibility(run.service, userId, now()))) {
        await record(wanted, "not_eligible");
        report.notEligible += wanted.length;
        continue;
      }
      const email = user.data.user.email;
      const client = personClient(run.secret, userId);
      const read: MailEvent[] = [];
      const unread: MailEvent[] = [];
      for (const event of wanted) ((await reads(client, event)) ? read : unread).push(event);
      await record(unread, "not_reader");
      report.notReader += unread.length;
      if (read.length === 0) continue;
      // Claim: the batch, then one delivery per event; an event another run claimed first is
      // left out of this e-mail.
      const batch = await run.service
        .from("mail_batch")
        .insert({ user_id: userId })
        .select("id")
        .single();
      if (batch.error) throw Object.assign(new Error("batch"), { code: batch.error.code });
      const claimed = await run.service
        .from("mail_delivery")
        .upsert(
          read.map((e) => ({
            event_id: e.id,
            user_id: userId,
            outcome: "mailed",
            batch_id: batch.data.id,
          })),
          { onConflict: "event_id,user_id", ignoreDuplicates: true },
        )
        .select("event_id");
      if (claimed.error) throw Object.assign(new Error("claim"), { code: claimed.error.code });
      const mine = new Set((claimed.data ?? []).map((c) => c.event_id));
      const projects = new Map<string, MailProject>();
      for (const event of read) {
        if (!mine.has(event.id)) continue;
        const project = projects.get(event.project_id) ?? {
          projectId: event.project_id,
          counts: {},
        };
        project.counts[event.kind] = (project.counts[event.kind] ?? 0) + 1;
        projects.set(event.project_id, project);
      }
      if (projects.size === 0) continue;
      const locale: Locale = isLocale(preference?.locale) ? preference.locale : "en";
      const { subject, text } = renderEventMail(locale, [...projects.values()], run.publicUrl);
      try {
        await run.send(email, subject, text);
        report.mails += 1;
      } catch (failure) {
        const code = codeOf(failure);
        const noted = await run.service
          .from("mail_batch_failure")
          .insert({ batch_id: batch.data.id, code });
        report.failed[code] = (report.failed[code] ?? 0) + 1;
        if (noted.error) report.failed.failure_record = (report.failed.failure_record ?? 0) + 1;
      }
    } catch (failure) {
      const code = codeOf(failure);
      // A read refused (a token the database does not accept, the API down) fails the whole run
      // before anything is handled: the next run takes these events again, and its claims leave
      // out what this one already sent.
      if (code.startsWith("read")) throw failure;
      report.failed[code] = (report.failed[code] ?? 0) + 1;
      // Each event of this person not yet recorded is recorded as failed: never sent later, and
      // never a silent gap in the records.
      await record(theirs, "failed").catch(() => undefined);
    }
  }
  await handle(
    run.service,
    fresh.map((e) => e.id),
    "sent",
  );
  return report;
}
