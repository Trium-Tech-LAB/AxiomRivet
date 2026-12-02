import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AuditRow } from "./verify.server";

// The head of the audit chain written outside the database, so that an owner who rewrites the
// chain and recomputes every hash after the change is still caught: the anchored event no longer
// has the anchored hash, or no longer exists. The file holds hashes and sequence numbers only.

export type Anchor = { at: string; seq: number; hash: string; events: number };

/** Outside the repository by default: these are data of the local database, never committed. */
export const anchorFile = (env: NodeJS.ProcessEnv = process.env) =>
  env.AUDIT_ANCHOR_FILE || join(homedir(), ".axiomrivet", "audit-anchors.jsonl");

const isAnchor = (value: unknown): value is Anchor => {
  const a = value as Anchor;
  return (
    typeof a?.at === "string" &&
    Number.isSafeInteger(a.seq) &&
    typeof a.hash === "string" &&
    /^[0-9a-f]{64}$/.test(a.hash) &&
    Number.isSafeInteger(a.events)
  );
};

/** The anchors of a file, oldest first; none when the file does not exist. */
export function readAnchors(file: string): Anchor[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line, i) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        throw new Error(`anchor file line ${i + 1} is not JSON`);
      }
      if (!isAnchor(parsed)) throw new Error(`anchor file line ${i + 1} is not an anchor`);
      return parsed;
    });
}

export function appendAnchor(file: string, anchor: Anchor): void {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(anchor)}\n`, { mode: 0o600 });
}

export type AnchorReport =
  | { ok: true; anchors: number }
  | { ok: false; anchors: number; anchor: Anchor; problem: string };

/** Every anchored event must still be in the chain, with the hash it had when anchored. */
export function checkAnchors(rows: AuditRow[], anchors: Anchor[]): AnchorReport {
  const bySeq = new Map(rows.map((row) => [row.seq, row]));
  for (const anchor of anchors) {
    const row = bySeq.get(anchor.seq);
    if (!row)
      return { ok: false, anchors: anchors.length, anchor, problem: "anchored event is missing" };
    if (row.hash !== anchor.hash)
      return { ok: false, anchors: anchors.length, anchor, problem: "anchored hash differs" };
  }
  return { ok: true, anchors: anchors.length };
}
