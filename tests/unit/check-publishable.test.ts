import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { words } from "../../scripts/word-runs.ts";
import { MARBLE_PASSAGE, STANDARD_MD } from "../fixtures/reference";

// R17: the confidentiality guard, run in a temporary repository of its own. It refuses a tracked
// file or commit message sharing 12 words with an imported reference text, reporting a count and
// never the words, and a database file that is not a listed fabricated fixture.

const REPO = fileURLToPath(new URL("../..", import.meta.url));
let dir: string;

function git(...args: string[]) {
  const run = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  if (run.status !== 0) throw new Error(run.stderr);
}

function write(path: string, content: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

function guard(...args: string[]) {
  const env = { ...process.env };
  delete env.AXIOMRIVET_DENYLIST;
  delete env.AXIOMRIVET_FINGERPRINTS;
  const run = spawnSync(process.execPath, ["scripts/check-publishable.ts", ...args], {
    cwd: dir,
    encoding: "utf8",
    env,
  });
  return { status: run.status, stderr: run.stderr };
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "axr-guard-"));
  git("init", "-q");
  mkdirSync(join(dir, "scripts"));
  for (const name of ["check-publishable.ts", "word-runs.ts"])
    copyFileSync(join(REPO, "scripts", name), join(dir, "scripts", name));
}, 30_000);

afterAll(() => {
  if (dir?.startsWith(tmpdir())) rmSync(dir, { recursive: true, force: true });
});

describe("check-publishable on reference texts", () => {
  it("fingerprints standards/ as hashes and reports counts only", () => {
    write(".gitignore", "standards/\n");
    write("standards/FAB-STD-0001.md", STANDARD_MD);
    const run = spawnSync(
      join(REPO, "node_modules", ".bin", "tsx"),
      ["scripts/standards-fingerprint.ts", join(dir, "standards")],
      { cwd: REPO, encoding: "utf8" },
    );
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toMatch(/1 file\(s\) read, 0 skipped, \d+ runs of 12 words/);
    const lines = readFileSync(join(dir, "standards", ".fingerprints"), "utf8")
      .trim()
      .split("\n");
    expect(lines.length).toBeGreaterThan(20);
    for (const line of lines) expect(line).toMatch(/^[0-9a-f]{16}$/);
    expect(readFileSync(join(dir, "standards", ".fingerprints"), "utf8")).not.toMatch(/marble/i);
  }, 60_000);

  it("passes a clean tree, with the schema's own SQL", () => {
    write("notes.md", "An invented note that copies no passage of any reference text at all.\n");
    write("supabase/migrations/20260101000000_x.sql", "select 1;\n");
    write("deploy/db/roles.sql", "select 1;\n");
    git("add", ".gitignore", "scripts", "notes.md", "supabase", "deploy");
    const run = guard();
    expect(run.stderr).not.toMatch(/problem/);
    expect(run.status).toBe(0);
  });

  it("refuses a tracked file sharing 12 words with an imported passage, by count", () => {
    // Case and accents do not hide a copy.
    write("copied.md", `Intro.\n${MARBLE_PASSAGE.toUpperCase().replace("E", "É")}\n`);
    git("add", "copied.md");
    const run = guard();
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/copied\.md: shares \d+ run\(s\) of 12 words/);
    expect(run.stderr).not.toMatch(/marble|violet/i);
    git("rm", "-q", "--cached", "copied.md");
  });

  it("refuses an unlisted database file", () => {
    write("data.sqlite", "SQLite format 3 invented");
    write("dump.sql", "insert into t values (1);\n");
    git("add", "data.sqlite", "dump.sql");
    const run = guard();
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/data\.sqlite: binary, office or database file not listed/);
    expect(run.stderr).toMatch(/dump\.sql: binary, office or database file not listed/);
    expect(run.stderr).not.toMatch(/migrations|roles\.sql/);
    git("rm", "-q", "--cached", "data.sqlite", "dump.sql");
  });

  it("refuses a commit message that copies a passage", () => {
    write("msg.txt", `docs: add a note\n\n${MARBLE_PASSAGE}\n`);
    const run = guard("--message", join(dir, "msg.txt"));
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/commit message: shares \d+ run\(s\) of 12 words/);
    write("msg.txt", "docs: add a note\n");
    expect(guard("--message", join(dir, "msg.txt")).status).toBe(0);
  });

  it("refuses a tracked path under standards/", () => {
    git("add", "-f", "standards/FAB-STD-0001.md");
    const run = guard();
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/standards\/FAB-STD-0001\.md: local-only path/);
    git("rm", "-q", "--cached", "standards/FAB-STD-0001.md");
  });
});

describe("words of a run", () => {
  it("joins a word cut at a line end and folds ligatures, accents and case", () => {
    expect(words("fabri-\n  cated \ufb01ve \u00c9t\u00e9 FULL\uff21")).toEqual([
      "fabricated",
      "five",
      "ete",
      "fulla",
    ]);
  });
});
