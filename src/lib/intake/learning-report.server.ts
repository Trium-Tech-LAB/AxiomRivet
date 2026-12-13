import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { APP_VERSION } from "../feedback/feedback.server";
import { isDeploymentAdmin } from "../model-settings/settings.server";
import { buildLearningReport, type LearningReport, parseLearningReport } from "./learning-report";

// R136: the report of what this server learned to classify, prepared for a deployment
// administrator and sent only by their action (docs/DEPLOY.md, "Classification report sent to the
// project"). Off unless the operator sets AXR_CLASSIFICATION_REPORT_URL.

type Db = SupabaseClient<Database>;
const TIMEOUT_MS = 10_000;
const RECEIPT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The project's address for these reports, if the operator set one; only https. */
export function learningReportUrl(env: NodeJS.ProcessEnv = process.env): URL | null {
  const raw = env.AXR_CLASSIFICATION_REPORT_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export type PrepareResult =
  | { ok: true; report: LearningReport }
  | { ok: false; error: "off" | "forbidden" };

/**
 * The report as it would leave now, for a deployment administrator to read. With the setting
 * off, nothing is read and nothing is prepared.
 */
export async function prepareLearningReport(
  db: Db,
  env: NodeJS.ProcessEnv = process.env,
): Promise<PrepareResult> {
  if (!learningReportUrl(env)) return { ok: false, error: "off" };
  if (!(await isDeploymentAdmin(db))) return { ok: false, error: "forbidden" };
  const [agreement, patterns, labels] = await Promise.all([
    db.rpc("intake_agreement", {}),
    db.rpc("classification_patterns"),
    db.rpc("other_label_groups"),
  ]);
  for (const r of [agreement, patterns, labels]) if (r.error) throw new Error(r.error.message);
  return {
    ok: true,
    report: buildLearningReport({
      appVersion: APP_VERSION,
      agreement: (agreement.data ?? []).map((a) => ({
        proposed_kind: a.proposed_kind,
        origin: a.origin,
        model: a.model,
        prompt_version: a.prompt_version,
        outcome: a.outcome,
        confirmed_kind: a.confirmed_kind,
        files: a.files,
      })),
      patterns: (patterns.data ?? [])
        .filter((p) => p.in_force)
        .map((p) => ({ position: p.position, token: p.token, kind: p.kind })),
      labels: (labels.data ?? []).map((g) => ({ label: g.label, pieces: g.pieces })),
    }),
  };
}

export type SendResult =
  | { ok: true; receipt: string }
  | { ok: false; error: "off" | "forbidden" | "invalid" | "in_flight" | "refused" | "unknown" };

/**
 * Sends the report the administrator read, checked again by the site's own rules, and records
 * it before it leaves, then the site's answer: received, refused, or unknown when no answer came.
 */
export async function sendLearningReport(
  db: Db,
  body: unknown,
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
): Promise<SendResult> {
  const url = learningReportUrl(env);
  if (!url) return { ok: false, error: "off" };
  const report = parseLearningReport(body);
  if ("error" in report) return { ok: false, error: "invalid" };
  const begun = await db.rpc("begin_classification_report_send", {
    p_body:
      report as unknown as Database["public"]["Functions"]["begin_classification_report_send"]["Args"]["p_body"],
  });
  if (begun.error?.code === "42501") return { ok: false, error: "forbidden" };
  if (begun.error?.code === "23505") return { ok: false, error: "in_flight" };
  if (begun.error) throw new Error(begun.error.message);

  let outcome: { state: "received"; receipt: string } | { state: "refused" | "unknown" };
  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 201) {
      const answer = (await response.json().catch(() => null)) as { id?: unknown } | null;
      outcome =
        typeof answer?.id === "string" && RECEIPT.test(answer.id)
          ? { state: "received", receipt: answer.id }
          : { state: "unknown" };
    } else outcome = { state: response.status >= 500 ? "unknown" : "refused" };
  } catch {
    outcome = { state: "unknown" };
  }
  const ended = await db.rpc("end_classification_report_send", {
    p_sent_id: begun.data,
    p_state: outcome.state,
    ...(outcome.state === "received" && { p_receipt: outcome.receipt }),
  });
  if (ended.error) throw new Error(ended.error.message);
  return outcome.state === "received"
    ? { ok: true, receipt: outcome.receipt }
    : { ok: false, error: outcome.state };
}
