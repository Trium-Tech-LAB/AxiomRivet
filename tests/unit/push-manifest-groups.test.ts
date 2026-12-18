import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MANIFEST_BYTES } from "@/lib/upload/limits";
import { manifestGroups, push } from "../../api-client/push";

// The push client sends a folder whose manifest is over what the server reads as several
// batches, each manifest within MANIFEST_BYTES. Fabricated paths and contents only.

const file = (i: number, pathChars: number, hintBytes: number) => ({
  path: `${"d".repeat(Math.max(1, pathChars - 12))}/f${String(i).padStart(6, "0")}.pdf`,
  size: 1000 + i,
  sha256: i.toString(16).padStart(64, "0"),
  ...(hintBytes ? { hint: { piece_kind: "x".repeat(hintBytes - 20) } } : {}),
});

const bodyBytes = (files: object[]) => Buffer.byteLength(JSON.stringify({ files }));

describe("the manifest groups of the push client", () => {
  it("keeps a folder that fits in one manifest", () => {
    const files = Array.from({ length: 3000 }, (_, i) => file(i, 200, 0));
    expect(bodyBytes(files)).toBeLessThan(MANIFEST_BYTES);
    expect(manifestGroups(files, "intake")).toEqual([files]);
  });

  it("splits a larger one, in order, each manifest within the bytes the server reads", () => {
    const files = Array.from({ length: 3000 }, (_, i) => file(i, 1000, 1000));
    expect(bodyBytes(files)).toBeGreaterThan(MANIFEST_BYTES);
    const groups = manifestGroups(files, "intake");
    expect(groups.length).toBeGreaterThan(1);
    expect(groups.flat()).toEqual(files);
    for (const group of groups) expect(bodyBytes(group)).toBeLessThanOrEqual(MANIFEST_BYTES);
    // Each group is as full as it can be: the next file would not have fitted.
    for (const [i, group] of groups.slice(0, -1).entries())
      expect(bodyBytes([...group, groups[i + 1]?.[0] as object])).toBeGreaterThan(MANIFEST_BYTES);
  });

  it("measures what each target sends: no hint outside the import screen", () => {
    const files = Array.from({ length: 10 }, (_, i) => file(i, 100, 500));
    const max = bodyBytes(files.slice(0, 5).map(({ hint: _, ...f }) => f));
    expect(manifestGroups(files, "tender", max)).toHaveLength(2);
    expect(manifestGroups(files, "intake", max).length).toBeGreaterThan(2);
  });
});

describe("a push over the manifest bytes", () => {
  let folder: string;
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "axr-push-groups-"));
    for (let i = 0; i < 12; i++)
      await writeFile(join(folder, `Note-${String(i).padStart(2, "0")}.pdf`), `fabricated ${i}`);
  });
  afterAll(() => rm(folder, { recursive: true, force: true }));

  it("opens several batches, each within the bytes, and reports them together", async () => {
    const opened: number[] = [];
    const max = 600;
    const send = (async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
      if (path.endsWith("/uploads")) {
        const body = String(init?.body ?? "");
        if (Buffer.byteLength(body) > max)
          return new Response('{"error":"too_large"}', { status: 413 });
        const { files } = JSON.parse(body) as {
          files: { path: string; size: number; sha256: string }[];
        };
        opened.push(files.length);
        return json({
          batch_id: `b${opened.length}`,
          files: files.map((f, ordinal) => ({
            ...f,
            ordinal,
            skip: "known",
            parts: 0,
            received: [],
            ended: true,
            refusal: null,
            staged: true,
          })),
        });
      }
      const count = opened[Number(/uploads\/b(\d+)/.exec(path)?.[1]) - 1] ?? 0;
      return json({
        batch_id: "b",
        declared_files: count,
        declared_bytes: 0,
        known: count,
        too_large: 0,
        received: 0,
        hash_mismatch: 0,
        parts_missing: 0,
        not_received: 0,
        repeated: 0,
        staged: 0,
        intake_rows: 0,
        unreadable: 0,
        created_at: "2026-01-01T00:00:00Z",
        expires_at: "2026-01-04T00:00:00Z",
        purged: false,
        complete: true,
        gaps: [],
      });
    }) as typeof fetch;
    const lines: string[] = [];
    const done = await push(
      {
        server: "https://axr.example",
        projectId: "p1",
        root: folder,
        token: "axr_fabricated",
        yes: true,
        manifestBytes: max,
      },
      { fetch: send, log: (line) => lines.push(line), sleep: async () => {} },
    );
    expect(opened.length).toBeGreaterThan(1);
    expect(opened.reduce((a, b) => a + b, 0)).toBe(12);
    expect(done?.batches).toHaveLength(opened.length);
    expect(done?.report).toMatchObject({ declaredFiles: 12, known: 12, complete: true });
    expect(lines.some((l) => l.includes(`batch 2 of ${opened.length}`))).toBe(true);
  });
});
