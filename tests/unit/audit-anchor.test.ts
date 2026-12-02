import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { anchorFile, appendAnchor, checkAnchors, readAnchors } from "@/lib/audit/anchor.server";
import { type AuditRow, verifyRows } from "@/lib/audit/verify.server";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** A valid chain of fabricated events; `rowId` lets a rewrite change one of them. */
function chain(count: number, rowId = (i: number) => `row-${i}`): AuditRow[] {
  const rows: AuditRow[] = [];
  let previous = "0".repeat(64);
  for (let i = 1; i <= count; i++) {
    const created = `2026-12-03T10:00:${String(i).padStart(2, "0")}.000000Z`;
    const fields = {
      seq: i,
      project_id: null,
      actor_id: null,
      action: "insert",
      table_name: "check_result",
      row_id: rowId(i),
      snapshot_digest: null,
      created_at: created,
    };
    const payload = JSON.stringify(fields);
    const hash = sha256(previous + payload);
    rows.push({ ...fields, payload, prev_hash: previous, hash } as AuditRow);
    previous = hash;
  }
  return rows;
}

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
const tempFile = () => {
  const dir = mkdtempSync(join(tmpdir(), "axiomrivet-anchor-"));
  dirs.push(dir);
  return join(dir, "nested", "anchors.jsonl");
};

describe("audit anchors outside the database", () => {
  const original = chain(6);
  const head = original.at(-1) as AuditRow;
  const anchor = { at: "2026-12-03T11:00:00.000Z", seq: head.seq, hash: head.hash, events: 6 };

  it("accept the chain they were taken from", () => {
    expect(verifyRows(original).ok).toBe(true);
    expect(checkAnchors(original, [anchor])).toEqual({ ok: true, anchors: 1 });
  });

  it("catch a rewrite with every hash recomputed, which the chain alone accepts", () => {
    const rewritten = chain(6, (i) => (i === 3 ? "altered" : `row-${i}`));
    expect(verifyRows(rewritten).ok).toBe(true);
    expect(checkAnchors(rewritten, [anchor])).toMatchObject({
      ok: false,
      problem: "anchored hash differs",
    });
  });

  it("catch a chain cut before the anchored event", () => {
    expect(checkAnchors(original.slice(0, 4), [anchor])).toMatchObject({
      ok: false,
      problem: "anchored event is missing",
    });
  });

  it("keep accepting events appended after the anchor", () => {
    expect(checkAnchors(chain(9), [anchor])).toEqual({ ok: true, anchors: 1 });
  });

  it("are appended to a file outside the repository and read back; a corrupt line is an error", () => {
    expect(anchorFile({ HOME: "/home/x" } as NodeJS.ProcessEnv)).not.toContain(process.cwd());
    const file = tempFile();
    expect(readAnchors(file)).toEqual([]);
    appendAnchor(file, anchor);
    appendAnchor(file, { ...anchor, at: "2026-12-03T12:00:00.000Z" });
    expect(readAnchors(file)).toHaveLength(2);
    writeFileSync(file, '{"seq": "x"}\n');
    expect(() => readAnchors(file)).toThrow("line 1 is not an anchor");
  });
});
