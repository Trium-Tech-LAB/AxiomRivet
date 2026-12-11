// Guard against publishing client material. The repository will be opened together with its
// history, so a real document, or a name, code or passage taken from one, must never be committed
// (see "Confidentiality" in CLAUDE.md). Runs without dependencies, on what the index holds:
//
//   node scripts/check-publishable.ts                   # staged tree (pre-commit hook, CI, pnpm check)
//   node scripts/check-publishable.ts --message <file>  # a commit message (commit-msg hook)
//
// Checks:
// 1. No tracked path under a local-only folder (corpus/, evals/reference/, docs/reference/, ...).
// 2. Every binary or office file is a fabricated fixture listed, with its SHA-256, in
//    tests/fixtures/fabricated.sha256. A new or changed one fails until that list is updated.
// 3. If a deny-list exists (one term per line, kept in corpus/.denylist, which git ignores, or in
//    the file named by AXIOMRIVET_DENYLIST), no tracked path, text file or commit message contains
//    any of its terms, ignoring case and accents. Hits are reported by entry number, never by the
//    term or the line, so the report can be pasted anywhere.
// 4. Every database file (.sqlite, .db, .sql, .mdb, .accdb) is a listed fabricated fixture, like a
//    binary; the schema's own SQL (supabase/migrations/, deploy/db/, site/migrations/) is code and exempt.
// 5. If the deployment's reference texts were fingerprinted (`pnpm standards:fingerprint` writes
//    standards/.fingerprints, or the file named by AXIOMRIVET_FINGERPRINTS), no tracked text file
//    or commit message shares a run of 12 consecutive words with them. Reported by count only.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sharedRuns } from "./word-runs.ts";

const ROOT = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const MANIFEST = "tests/fixtures/fabricated.sha256";
const LOCAL_ONLY = [
  "corpus/",
  "evals/reference/",
  "docs/reference/",
  ".local/",
  ".impeccable/",
  "standards/",
  ".env",
];
const DOCUMENT_EXTENSIONS =
  /\.(pdf|docx?|dotx|xlsx?|xlsm|xltx|csv|pptx?|odt|ods|odp|rtf|bcf|bcfzip|zip|7z|rar|png|jpe?g|gif|webp|tiff?|bmp|heic|dwg|dxf|ifc|rvt|nwd|msg|eml)$/i;

const DATABASE_EXTENSIONS = /\.(sqlite3?|db|sql|mdb|accdb)$/i;
/** SQL that is the schema itself, not data: migrations and the deployment's database setup. */
const SCHEMA_SQL = /^(supabase\/migrations|deploy\/db|site\/migrations)\/[^/]+\.sql$/;

function normalise(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[\s  ]+/g, " ");
}

function loadDenylist(): string[] | null {
  const path = process.env.AXIOMRIVET_DENYLIST || join(ROOT, "corpus", ".denylist");
  if (!existsSync(path)) return null;
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .map((line) => normalise(line).trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/** Hashes of the runs of 12 words of the imported reference texts, if they were fingerprinted. */
function loadFingerprints(): Set<string> | null {
  const path = process.env.AXIOMRIVET_FINGERPRINTS || join(ROOT, "standards", ".fingerprints");
  if (!existsSync(path)) return null;
  return new Set(
    readFileSync(path, "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^[0-9a-f]{16}$/.test(line)),
  );
}

/** Line numbers (1-based) of `text` that contain `term`, both normalised. */
function linesWith(text: string, term: string): number[] {
  const hits: number[] = [];
  normalise(text)
    .split("\n")
    .forEach((line, i) => {
      if (line.includes(term)) hits.push(i + 1);
    });
  return hits;
}

/** Contents of the staged files, read from the index in one `git cat-file --batch`. */
function stagedFiles(): Map<string, Buffer> {
  const paths = execFileSync("git", ["ls-files", "-z", "--cached"], { cwd: ROOT })
    .toString("utf8")
    .split("\0")
    .filter((p) => p !== "" && !p.includes("\n"));
  const out = execFileSync("git", ["cat-file", "--batch"], {
    cwd: ROOT,
    input: paths.map((p) => `:${p}\n`).join(""),
    maxBuffer: 1 << 30,
  });
  const files = new Map<string, Buffer>();
  let at = 0;
  for (const path of paths) {
    const eol = out.indexOf(0x0a, at);
    const header = out.subarray(at, eol).toString("utf8");
    at = eol + 1;
    const size = Number(header.split(" ")[2]);
    if (header.endsWith(" missing") || Number.isNaN(size)) continue; // submodule or gitlink
    files.set(path, out.subarray(at, at + size));
    at += size + 1;
  }
  return files;
}

function readManifest(files: Map<string, Buffer>): Map<string, string> {
  const manifest = new Map<string, string>();
  const content = files.get(MANIFEST)?.toString("utf8") ?? "";
  for (const line of content.split("\n")) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line.trim());
    if (match?.[1] && match[2]) manifest.set(match[2], match[1]);
  }
  return manifest;
}

function isBinary(bytes: Buffer): boolean {
  return bytes.subarray(0, 8000).includes(0);
}

function checkTree(
  problems: string[],
  deny: string[] | null,
  fingerprints: Set<string> | null,
): void {
  const files = stagedFiles();
  const manifest = readManifest(files);
  for (const [path, bytes] of files) {
    if (
      LOCAL_ONLY.some((prefix) => path === prefix.replace(/\/$/, "") || path.startsWith(prefix))
    ) {
      problems.push(`${path}: local-only path, must not be committed`);
      continue;
    }
    const binary = isBinary(bytes) || DOCUMENT_EXTENSIONS.test(path);
    const database = DATABASE_EXTENSIONS.test(path) && !SCHEMA_SQL.test(path);
    if (binary || database) {
      const expected = manifest.get(path);
      const actual = createHash("sha256").update(bytes).digest("hex");
      if (!expected)
        problems.push(
          `${path}: binary, office or database file not listed in ${MANIFEST} (fabricated fixtures only)`,
        );
      else if (expected !== actual)
        problems.push(`${path}: content differs from its SHA-256 in ${MANIFEST}`);
    }
    if (fingerprints && !binary) {
      const shared = sharedRuns(bytes.toString("utf8"), fingerprints);
      if (shared > 0)
        problems.push(
          `${path}: shares ${shared} run(s) of 12 words with an imported reference text`,
        );
    }
    if (!deny) continue;
    deny.forEach((term, i) => {
      if (normalise(path).includes(term))
        problems.push(`${path}: path matches deny-list entry ${i + 1}`);
      if (binary) return;
      for (const line of linesWith(bytes.toString("utf8"), term))
        problems.push(`${path}:${line}: matches deny-list entry ${i + 1}`);
    });
  }
  for (const path of manifest.keys())
    if (!files.has(path)) problems.push(`${MANIFEST}: lists ${path}, which is not tracked`);
}

function main(): number {
  const argv = process.argv.slice(2);
  const deny = loadDenylist();
  const fingerprints = loadFingerprints();
  const problems: string[] = [];
  const messageAt = argv.indexOf("--message");
  if (messageAt >= 0) {
    const file = argv[messageAt + 1];
    if (!file) throw new Error("--message needs the path of the commit message file");
    const message = readFileSync(file, "utf8");
    if (fingerprints) {
      const shared = sharedRuns(message, fingerprints);
      if (shared > 0)
        problems.push(
          `commit message: shares ${shared} run(s) of 12 words with an imported reference text`,
        );
    }
    if (deny) {
      deny.forEach((term, i) => {
        for (const line of linesWith(message, term))
          problems.push(`commit message:${line}: matches deny-list entry ${i + 1}`);
      });
    }
  } else {
    checkTree(problems, deny, fingerprints);
  }
  if (!deny)
    console.error("check-publishable: no deny-list (corpus/.denylist), real-term check skipped");
  if (!fingerprints)
    console.error(
      "check-publishable: no fingerprints (standards/.fingerprints), reference text check skipped",
    );
  for (const problem of problems) console.error(`check-publishable: ${problem}`);
  if (problems.length > 0) {
    console.error(
      `check-publishable: ${problems.length} problem(s), nothing may be published as is`,
    );
    return 1;
  }
  return 0;
}

process.exit(main());
