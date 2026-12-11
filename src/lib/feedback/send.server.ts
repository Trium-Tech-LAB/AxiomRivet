import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/**
 * Bug reports sent to the project (docs/DEPLOY.md, "Bug reports sent to the project"). Off unless
 * the operator sets AXR_BUG_REPORT_URL. A project administrator reads a report, rewrites it, and
 * sends five fields only: the application's version and the screen's route pattern as the report
 * recorded them, the reviewed action and comment, and the interface language. The rules below are
 * the receiving site's own (site/src/reports.ts), so that the administrator learns here, before
 * anything leaves, what the project would refuse.
 */

type Db = SupabaseClient<Database>;

export const SEND_LIMITS = { action: 200, comment: 2_000 } as const;
const TIMEOUT_MS = 10_000;
/** A release number, or a development or pre-release build of one: never free text. */
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-(?:dev|alpha|beta|rc)(?:\.\d{1,4})?)?$/;
const SCREEN = /^\/[A-Za-z0-9_\-/.$()]*$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;

export type SendField = "action" | "comment" | "screen" | "version";
export type SendError =
  | { error: "off" }
  | { error: "forbidden" }
  | { error: "already_sent" }
  | { error: "invalid"; field: SendField }
  | { error: "refused" }
  | { error: "unknown" };

/**
 * Characters that could hide text from the person who reviews it: controls other than tab, line
 * feed and carriage return; format characters (zero-width, bidirectional, soft hyphen, tags);
 * private-use, surrogate and unassigned code points; line and paragraph separators; variation
 * selectors; and the fillers that render as blank. Read by code point, so a character beyond
 * U+FFFF is seen whole.
 */
const HIDDEN =
  /[\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}\u{115F}\u{1160}\u{3164}\u{FFA0}\u{180E}]|\p{Variation_Selector}|(?![\t\n\r])\p{Cc}/u;

export function hasControl(value: string): boolean {
  return HIDDEN.test(value);
}

/** A route pattern: literal segments and `$param` placeholders, never an id. */
export function isRoutePattern(screen: string): boolean {
  if (screen.length > 200 || !SCREEN.test(screen) || UUID.test(screen)) return false;
  return screen.split("/").every((segment) => !/^\d+$/.test(segment));
}

let routeIds: Promise<ReadonlySet<string>> | undefined;

/**
 * The application's own route identifiers. The screen of a report was set by the reporter's
 * browser, so it leaves only if it is one of them: a name typed in its place never does. Loaded
 * once, on the first send, from the route tree the server already holds.
 */
export function knownScreens(): Promise<ReadonlySet<string>> {
  routeIds ??= import("@/router").then(
    ({ getRouter }) => new Set(Object.keys(getRouter().routesById)),
  );
  return routeIds;
}

/** Free text the project accepts: bounded, no address, no id, no hidden character. */
function acceptedText(value: string, max: number, required: boolean): boolean {
  if (required && value.trim() === "") return false;
  return value.length <= max && !hasControl(value) && !EMAIL.test(value) && !UUID.test(value);
}

export type Outgoing = {
  app_version: string;
  screen: string;
  action: string;
  comment: string;
  locale: "fr" | "en";
};

/** The body to send, or the first field the project would refuse. */
export function outgoingReport(
  input: {
    appVersion: string;
    screen: string;
    action: string;
    comment: string;
    locale: "fr" | "en";
  },
  screens: ReadonlySet<string>,
): Outgoing | { error: "invalid"; field: SendField } {
  const action = input.action.trim();
  const comment = input.comment.trim();
  if (!VERSION.test(input.appVersion)) return { error: "invalid", field: "version" };
  if (!isRoutePattern(input.screen) || !screens.has(input.screen))
    return { error: "invalid", field: "screen" };
  if (!acceptedText(action, SEND_LIMITS.action, false))
    return { error: "invalid", field: "action" };
  if (!acceptedText(comment, SEND_LIMITS.comment, true))
    return { error: "invalid", field: "comment" };
  return {
    app_version: input.appVersion,
    screen: input.screen,
    action,
    comment,
    locale: input.locale,
  };
}

/** The project's address, if the operator set one; only https. */
export function reportUrl(env: NodeJS.ProcessEnv = process.env): URL | null {
  const raw = env.AXR_BUG_REPORT_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

const RECEIPT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Sends one reviewed report and records it. The version and the screen are the stored report's;
 * the caller reads the report under its own policies, so only an administrator of its project
 * reaches it. What is about to leave is recorded first (`begin_bug_report_send`), so nothing leaves
 * unrecorded, then the address's answer (`end_bug_report_send`): received, refused, or unknown when
 * no answer came and the project may hold it.
 */
export async function sendBugReport(
  db: Db,
  input: { bugReportId: string; action: string; comment: string; locale: "fr" | "en" },
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
  screens?: ReadonlySet<string>,
): Promise<{ ok: true } | ({ ok: false } & SendError)> {
  const url = reportUrl(env);
  if (!url) return { ok: false, error: "off" };
  const { data: report, error } = await db
    .from("bug_report")
    .select("id, project_id, screen, app_version")
    .eq("id", input.bugReportId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!report?.project_id) return { ok: false, error: "forbidden" };

  const body = outgoingReport(
    {
      appVersion: report.app_version,
      screen: report.screen,
      action: input.action,
      comment: input.comment,
      locale: input.locale,
    },
    screens ?? (await knownScreens()),
  );
  if ("error" in body) return { ok: false, ...body };

  const begun = await db.rpc("begin_bug_report_send", {
    p_bug_report_id: report.id,
    p_app_version: body.app_version,
    p_screen: body.screen,
    p_action: body.action,
    p_comment: body.comment,
    p_locale: body.locale,
  });
  if (begun.error?.code === "42501") return { ok: false, error: "forbidden" };
  if (begun.error?.code === "23505") return { ok: false, error: "already_sent" };
  if (begun.error) throw new Error(begun.error.message);
  const sentId = begun.data;

  let outcome: { state: "received"; receipt: string } | { state: "refused" | "unknown" };
  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 201) {
      const answer = (await response.json().catch(() => null)) as { id?: unknown } | null;
      // Accepted without a readable receipt: the project holds it, the server cannot say under
      // which id.
      outcome =
        typeof answer?.id === "string" && RECEIPT.test(answer.id)
          ? { state: "received", receipt: answer.id }
          : { state: "unknown" };
    } else outcome = { state: response.status >= 500 ? "unknown" : "refused" };
  } catch {
    outcome = { state: "unknown" };
  }

  const ended = await db.rpc("end_bug_report_send", {
    p_sent_id: sentId,
    p_state: outcome.state,
    ...(outcome.state === "received" && { p_receipt: outcome.receipt }),
  });
  if (ended.error) throw new Error(ended.error.message);
  if (outcome.state === "received") return { ok: true };
  return { ok: false, error: outcome.state };
}
