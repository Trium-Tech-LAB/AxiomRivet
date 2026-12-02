import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";

const GENESIS = "0".repeat(64);
const PAGE = 1000;

/** A timestamp as Postgres prints it and as the payload writes it, to microseconds in UTC. */
function canonicalTime(text: string): string {
  const match =
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(?:Z|\+00(?::?00)?)$/.exec(text);
  return match ? `${match[1]}T${match[2]}.${(match[3] ?? "").padEnd(6, "0")}Z` : text;
}

export type ChainReport =
  | { ok: true; events: number; last: string }
  | { ok: false; events: number; seq: number; problem: string };

export type AuditRow = Database["public"]["Tables"]["audit_event"]["Row"];

/**
 * Recomputes the audit chain over rows in order: each row's hash is sha256(previous hash ||
 * payload), the payload restates every column of its row, and rows follow each other without a
 * gap in the chain.
 */
export function verifyRows(rows: AuditRow[]): ChainReport {
  let previous = GENESIS;
  let events = 0;
  for (const row of rows) {
    events++;
    const fail = (problem: string): ChainReport => ({ ok: false, events, seq: row.seq, problem });
    if (row.prev_hash !== previous) return fail("previous hash does not match the chain");
    const hash = createHash("sha256")
      .update(previous + row.payload)
      .digest("hex");
    if (hash !== row.hash) return fail("hash does not match its payload");
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(row.payload);
    } catch {
      return fail("payload is not JSON");
    }
    const columns: [string, unknown][] = [
      ["seq", row.seq],
      ["project_id", row.project_id],
      ["actor_id", row.actor_id],
      ["action", row.action],
      ["table_name", row.table_name],
      ["row_id", row.row_id],
      ["snapshot_digest", row.snapshot_digest],
      ["created_at", canonicalTime(row.created_at)],
    ];
    for (const [name, value] of columns)
      if ((payload[name] ?? null) !== (value ?? null))
        return fail(`column ${name} differs from its payload`);
    previous = row.hash;
  }
  return { ok: true, events, last: previous };
}

/** Every audit row of the database, in order. */
export async function readAuditRows(db: SupabaseClient<Database>): Promise<AuditRow[]> {
  const rows: AuditRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const page = await db
      .from("audit_event")
      .select("*")
      .order("seq")
      .range(from, from + PAGE - 1);
    if (page.error) throw new Error(page.error.message);
    rows.push(...page.data);
    if (page.data.length < PAGE) return rows;
  }
}

export async function verifyAuditChain(db: SupabaseClient<Database>): Promise<ChainReport> {
  return verifyRows(await readAuditRows(db));
}
