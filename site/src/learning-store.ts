// Storage of the classification reports servers send (R136); the rules of a report are in
// learning.ts, a copy of the application's src/lib/intake/learning-report.ts.
import type { LearningReport } from "./learning.ts";

export const LEARNING_LIMITS = {
  body: 65_536,
  /** Reports accepted per UTC day, whatever their sender, so that spam has a bounded cost. */
  perDay: 100,
  retentionDays: 365,
} as const;

/** Stores a report unless today's cap is reached; returns its id, or null at the cap. */
export async function storeLearningReport(
  db: D1Database,
  report: LearningReport,
  now: Date,
): Promise<string | null> {
  const day = `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
  const id = crypto.randomUUID();
  const result = await db
    .prepare(
      `INSERT INTO learning_report (id, received_at, app_version, body)
       SELECT ?, ?, ?, ?
       WHERE (SELECT count(*) FROM learning_report WHERE received_at >= ?) < ?`,
    )
    .bind(
      id,
      now.toISOString(),
      report.app_version,
      JSON.stringify(report),
      day,
      LEARNING_LIMITS.perDay,
    )
    .run();
  return (result.meta.changes ?? 0) > 0 ? id : null;
}

/** Deletes the reports older than the retention period; returns how many went. */
export async function purgeLearningReports(db: D1Database, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - LEARNING_LIMITS.retentionDays * 86_400_000).toISOString();
  const result = await db
    .prepare("DELETE FROM learning_report WHERE received_at < ?")
    .bind(cutoff)
    .run();
  return result.meta.changes ?? 0;
}
