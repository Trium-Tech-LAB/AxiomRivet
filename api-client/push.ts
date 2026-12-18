// R128: axiomrivet-push, the push client for a person's computer. It sends a folder, or the files
// a manifest lists, into a project's import screen through the API's upload endpoints (R127),
// where the person then confirms them. It is not `axr`, the operator's command on the server.
//
//   AXR_TOKEN=axr_... pnpm -s axiomrivet-push --server https://axr.example --project <id> ./Folder
//   pnpm -s axiomrivet-push --server https://axr.example --project <id> --manifest files.json
//
// The split with a model: a model (local, or an agent on the computer) may write the manifest,
// the list of files to send with hints if it wishes; this client alone reads the bytes, computes
// the hashes and moves them. The server treats a hint as an untrusted proposal. The token comes
// from the environment (AXR_TOKEN) or the system keychain, never from a manifest or the command
// line. Nothing is sent before the person agrees to the count and the volume (or `--yes`).
//
// R137, R138: `--to tender` sends into the project's tender file (a token of scope
// `tender_upload`), `--to deposit` a design office's index files, each named in the manifest with
// its register entry and index. Neither is classified on the server: the person confirms the
// tender pieces on the tender screen, and deposits each index on the office screen.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { isJunk } from "../src/lib/intake/junk";
import {
  type BatchFile,
  type BatchReport,
  type DepositName,
  MANIFEST_BYTES,
  type ManifestFile,
  type UploadTarget,
} from "../src/lib/upload/limits";
import { cleanPath } from "../src/lib/upload/paths";
import { type SourceFile, sendBatch, type Transport } from "../src/lib/upload/sender";
import { ApiError, axiomrivet, type Client } from "./client";

/** Files a folder holds besides documents: the system's and editors' leftovers, never sent. */
export function isTemporary(path: string): boolean {
  if (isJunk(path)) return true;
  const name = path.slice(path.lastIndexOf("/") + 1);
  return (
    /^~\$/.test(name) ||
    /^(thumbs\.db|desktop\.ini|ehthumbs\.db)$/i.test(name) ||
    /\.(tmp|temp|crdownload|part|partial|swp)$/i.test(name) ||
    name.endsWith("~")
  );
}

/** A file a manifest lists: its path, and a hint (import screen) or a deposit (R138). */
export type Listed = { path: string; hint?: Record<string, string>; deposit?: DepositName };

export type PushOptions = {
  /** The server, `https://host` or its API root ending in `/api/v1`. */
  server: string;
  projectId: string;
  /** Where the files go: the import screen (default), the tender file or a design office's deposits. */
  to?: UploadTarget;
  /** A folder to send whole, or the folder a manifest's paths are relative to. */
  root: string;
  /** The files a manifest lists, relative to `root`; every file of `root` when absent. */
  manifest?: Listed[];
  token: string;
  /** Sends without asking (for a script). */
  yes?: boolean;
  inFlight?: number;
  /** Attempts of one call before giving up, on a network error, 429, 503 or `busy`. */
  attempts?: number;
  /** The largest manifest sent in one batch (MANIFEST_BYTES; tests pass a small one). */
  manifestBytes?: number;
};

export type PushDeps = {
  fetch?: typeof fetch;
  /** Asks the person; true to send. */
  ask?: (question: string) => Promise<boolean>;
  log?: (line: string) => void;
  /** Waits between attempts (tests pass a short one). */
  sleep?: (ms: number) => Promise<void>;
};

const MB = 1024 * 1024;

/** Every regular file of a folder, its path relative to the folder with `/`, temporary ones left out. */
export async function listFolder(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const path = relative(root, full).split(sep).join("/");
      if (isTemporary(path)) continue;
      if (entry.isDirectory()) await walk(full);
      // A link is not followed: it may lead out of the folder the person agreed to send.
      else if (entry.isFile()) out.push(path);
    }
  };
  await walk(root);
  return out.sort();
}

/**
 * A manifest as a model may write it: `{ "files": [{ "path": ..., "hint": {...} }] }`, nothing
 * else; for deposits (R138) each file names `"deposit": { "entry_id", "index", "hours"? }`.
 */
export function parseManifest(text: string): Listed[] {
  const data = JSON.parse(text) as unknown;
  const fail = (why: string): never => {
    throw new Error(`the manifest ${why}`);
  };
  if (typeof data !== "object" || data === null || Array.isArray(data)) fail("is not an object");
  const keys = Object.keys(data as object);
  if (keys.length !== 1 || keys[0] !== "files") fail('holds only "files"');
  const files = (data as { files: unknown }).files;
  if (!Array.isArray(files) || files.length === 0) fail("lists no file");
  return (files as unknown[]).map((f) => {
    if (typeof f !== "object" || f === null) return fail("lists a file that is not an object");
    const { path, hint, deposit, ...rest } = f as Record<string, unknown>;
    if (Object.keys(rest).length > 0) fail(`names a file with ${Object.keys(rest).join(", ")}`);
    if (typeof path !== "string" || path.length === 0) fail("lists a file without a path");
    if (hint !== undefined) {
      if (typeof hint !== "object" || hint === null || Array.isArray(hint)) fail("has a bad hint");
      for (const value of Object.values(hint as object))
        if (typeof value !== "string") fail("has a hint that is not text");
    }
    if (deposit !== undefined) {
      if (typeof deposit !== "object" || deposit === null || Array.isArray(deposit))
        fail("has a bad deposit");
      const { entry_id, index, hours, ...other } = deposit as Record<string, unknown>;
      if (Object.keys(other).length > 0)
        fail(`names a deposit with ${Object.keys(other).join(", ")}`);
      if (typeof entry_id !== "string" || typeof index !== "string")
        fail("names a deposit without an entry_id and an index");
      if (hours !== undefined && hours !== null && typeof hours !== "number")
        fail("names deposit hours that are not a number");
    }
    return {
      path: path as string,
      ...(hint ? { hint: hint as Record<string, string> } : {}),
      ...(deposit ? { deposit: deposit as DepositName } : {}),
    };
  });
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** The files to send, each read from disk inside `root` only, with its size and SHA-256. */
export async function sourcesOf(root: string, listed: Listed[]): Promise<SourceFile[]> {
  const base = await realpath(root);
  const sources: SourceFile[] = [];
  for (const entry of listed) {
    const path = entry.path.split("\\").join("/").replace(/^\.\//, "");
    // A manifest names files of the folder the person agreed to send, nothing outside it.
    if (path.startsWith("/") || path.split("/").includes(".."))
      throw new Error(`outside the folder: ${path}`);
    if (isTemporary(path)) continue;
    const full = await realpath(resolve(base, path)).catch(() => {
      throw new Error(`not found: ${path}`);
    });
    // A manifest names files of the folder the person agreed to send, nothing outside it.
    if (full !== base && !full.startsWith(base + sep))
      throw new Error(`outside the folder: ${path}`);
    const info = await stat(full);
    if (!info.isFile()) throw new Error(`not a file: ${path}`);
    sources.push({
      path,
      size: info.size,
      sha256: await sha256Of(full),
      ...(entry.hint ? { hint: entry.hint } : {}),
      ...(entry.deposit ? { deposit: entry.deposit } : {}),
      read: async (start, end) => {
        const handle = await open(full, "r");
        try {
          const bytes = new Uint8Array(end - start);
          await handle.read(bytes, 0, end - start, start);
          return bytes;
        } finally {
          await handle.close();
        }
      },
    });
  }
  return sources;
}

/** Calls again after a network error, 429, 503 or a busy batch, waiting as the server says. */
async function retrying<T>(
  run: () => Promise<T>,
  attempts: number,
  sleep: (ms: number) => Promise<void>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const again =
        error instanceof ApiError
          ? error.status === 429 ||
            error.status === 503 ||
            (error.status === 409 && error.code === "busy")
          : error instanceof TypeError; // fetch's network failure
      if (!again || attempt >= attempts) throw error;
      const wait =
        error instanceof ApiError && error.retryAfter
          ? error.retryAfter * 1000
          : Math.min(30_000, 500 * 2 ** attempt);
      await sleep(wait);
    }
  }
}

type ApiFile = {
  ordinal: number;
  path: string;
  size: number;
  sha256: string;
  skip: BatchFile["skip"];
  parts: number;
  received: number[];
  ended: boolean;
  refusal: BatchFile["refusal"];
  staged: boolean;
};

const fileIn = (f: ApiFile): BatchFile => ({ ...f, intakeRows: 0 });

const camel = (value: string) => value.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

type ApiReport = Record<string, unknown> & {
  gaps: { ordinal: number; path: string; reason: string }[];
};
const reportIn = (r: ApiReport): BatchReport =>
  ({
    ...Object.fromEntries(Object.entries(r).map(([k, v]) => [camel(k), v])),
    kind: "batch",
    gaps: r.gaps.map((g) => ({ ...g, reason: camel(g.reason) })),
  }) as BatchReport;

/** Each target's operations: open, part, close and, past the sending, the next report. */
function operationsOf(client: Client, target: UploadTarget) {
  if (target === "tender")
    return {
      open: client.openTenderUpload,
      put: client.putTenderUploadPart,
      close: client.closeTenderUploadFile,
      // Nothing is classified on the server: the report is read, never advanced.
      next: (i: { projectId: string; batchId: string }) => client.getTenderUpload(i),
    };
  if (target === "deposit")
    return {
      open: client.openDeposit,
      put: client.putDepositPart,
      close: client.closeDepositFile,
      next: (i: { projectId: string; batchId: string }) => client.getDeposit(i),
    };
  return {
    open: client.openUpload,
    put: client.putUploadPart,
    close: client.closeUploadFile,
    next: (i: { projectId: string; batchId: string }) => client.advanceUpload({ ...i, body: {} }),
  };
}

/** A file of the manifest sent, as the server reads it: a hint or a deposit only where it goes. */
const manifestEntry = (f: ManifestFile, target: UploadTarget) => ({
  path: f.path,
  size: f.size,
  sha256: f.sha256,
  ...(target === "intake" && f.hint ? { hint: f.hint } : {}),
  ...(target === "deposit" && f.deposit ? { deposit: f.deposit } : {}),
});

/**
 * The files in consecutive groups, in their order, each group's manifest within `max` bytes as
 * the client sends it: the server reads no larger one, so a folder over it goes as several
 * batches. The same files always give the same groups, so a run again resumes each batch.
 */
export function manifestGroups<T extends ManifestFile>(
  files: T[],
  target: UploadTarget,
  max: number = MANIFEST_BYTES,
): T[][] {
  // `{"files":[` and `]}`, then each entry and the comma before it.
  const frame = Buffer.byteLength(JSON.stringify({ files: [] }));
  const groups: T[][] = [];
  let group: T[] = [];
  let bytes = frame;
  for (const file of files) {
    const entry = Buffer.byteLength(
      JSON.stringify(manifestEntry({ ...file, path: cleanPath(file.path) }, target)),
    );
    const added = entry + (group.length > 0 ? 1 : 0);
    if (group.length > 0 && bytes + added > max) {
      groups.push(group);
      group = [];
      bytes = frame;
    }
    bytes += entry + (group.length > 0 ? 1 : 0);
    group.push(file);
  }
  if (group.length > 0) groups.push(group);
  return groups;
}

type CountOf<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T];

/**
 * The reports of the batches a push opened, added up as one, under the first batch's id (each
 * batch's own report is returned beside it).
 */
function together(reports: BatchReport[]): BatchReport {
  const [first, ...rest] = reports as [BatchReport, ...BatchReport[]];
  if (rest.length === 0) return first;
  const sum = (key: CountOf<BatchReport>) => reports.reduce((n, r) => n + r[key], 0);
  return {
    ...first,
    declaredFiles: sum("declaredFiles"),
    declaredBytes: sum("declaredBytes"),
    known: sum("known"),
    tooLarge: sum("tooLarge"),
    received: sum("received"),
    hashMismatch: sum("hashMismatch"),
    partsMissing: sum("partsMissing"),
    notReceived: sum("notReceived"),
    repeated: sum("repeated"),
    staged: sum("staged"),
    intakeRows: sum("intakeRows"),
    unreadable: sum("unreadable"),
    purged: reports.some((r) => r.purged),
    complete: reports.every((r) => r.complete),
    gaps: reports.flatMap((r) => r.gaps),
  };
}

/** The upload endpoints as the shared sender's transport, each call retried. */
export function apiTransport(
  client: Client,
  projectId: string,
  attempts: number,
  sleep: (ms: number) => Promise<void>,
  target: UploadTarget = "intake",
): Transport & { counts: { put: number } } {
  const counts = { put: 0 };
  const again = <T>(run: () => Promise<T>) => retrying(run, attempts, sleep);
  const ops = operationsOf(client, target);
  return {
    counts,
    open: (files: ManifestFile[]) =>
      again(async () => {
        const body = { files: files.map((f) => manifestEntry(f, target)) };
        // The three manifests differ only by the hint or the deposit set above.
        const opened = await (ops.open as Client["openUpload"])({ projectId, body });
        return { batchId: opened.batch_id, files: (opened.files as ApiFile[]).map(fileIn) };
      }),
    put: (batchId, ordinal, part, bytes) =>
      again(async () => {
        counts.put++;
        await ops.put({ projectId, batchId, ordinal, part, body: bytes });
      }),
    close: (batchId, ordinal) =>
      again(async () => {
        try {
          return (await ops.close({ projectId, batchId, ordinal, body: {} })).refusal;
        } catch (error) {
          // A part the server lacks: the file stays open, listed in the report's gaps, and the
          // next run sends the part again. The other files go on, as on the import screen.
          if (error instanceof ApiError && error.status === 409 && error.code === "parts_missing")
            return "parts_missing" as const;
          throw error;
        }
      }),
    advance: (batchId) =>
      again(async () => reportIn((await ops.next({ projectId, batchId })) as ApiReport)),
  };
}

const apiRoot = (server: string) => {
  const base = server.replace(/\/+$/, "");
  return base.endsWith("/api/v1") ? base : `${base}/api/v1`;
};

/** Lists, asks, sends, classifies and reports. Answers the report and the parts sent. */
export async function push(options: PushOptions, deps: PushDeps = {}) {
  const log = deps.log ?? ((line: string) => console.log(line));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const to = options.to ?? "intake";
  const listed: Listed[] =
    options.manifest ?? (await listFolder(options.root)).map((path) => ({ path }));
  // R138: a deposit names its entry and index, which only a manifest says; R137, R138: nothing
  // on the server would read a hint of a tender or deposit file.
  if (to === "deposit" && listed.some((f) => !f.deposit))
    throw new Error("a deposit needs a manifest naming each file's entry_id and index");
  if (to !== "deposit" && listed.some((f) => f.deposit))
    throw new Error("the manifest names deposits: send it with --to deposit");
  if (to !== "intake" && listed.some((f) => f.hint))
    throw new Error(`a hint goes to the import screen only, not with --to ${to}`);
  if (to !== "intake" && listed.some((f) => /\.zip$/i.test(f.path)))
    throw new Error(`no archive with --to ${to}: send the files it holds`);
  const sources = await sourcesOf(options.root, listed);
  if (sources.length === 0) throw new Error("nothing to send");
  const bytes = sources.reduce((n, s) => n + s.size, 0);
  const where = {
    intake: "",
    tender: ", into its tender file",
    deposit: ", as design office deposits",
  }[to];
  const question = `${sources.length} files, ${(bytes / MB).toFixed(1)} MB, to ${apiRoot(options.server)} (project ${options.projectId}${where}). Send?`;
  const agreed = options.yes || (deps.ask ? await deps.ask(question) : false);
  if (!agreed) {
    log(`${question} Not sent.`);
    return null;
  }
  const client = axiomrivet({
    baseUrl: apiRoot(options.server),
    token: options.token,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  });
  const transport = apiTransport(client, options.projectId, options.attempts ?? 6, sleep, to);
  // A manifest over what the server reads goes as several batches, one after the other.
  const groups = manifestGroups(sources, to, options.manifestBytes ?? MANIFEST_BYTES);
  const batches: BatchReport[] = [];
  for (const [i, group] of groups.entries()) {
    if (groups.length > 1) log(`batch ${i + 1} of ${groups.length}: ${group.length} files`);
    let lastPercent = -1;
    batches.push(
      await sendBatch(
        group,
        transport,
        (p) => {
          if (p.stage === "sending") {
            const percent = p.totalBytes ? Math.floor((100 * p.sentBytes) / p.totalBytes) : 100;
            if (percent >= lastPercent + 10 || percent === 100) {
              lastPercent = percent;
              log(`sending: ${percent}% of ${(p.totalBytes / MB).toFixed(1)} MB`);
            }
          } else log(`classifying: ${p.staged} of ${p.files}`);
        },
        options.inFlight ?? 3,
      ),
    );
  }
  const report = together(batches);
  const screen = {
    intake: "the project's import screen",
    tender: "the project's tender screen",
    deposit: "the office screen",
  }[to];
  log(
    to === "intake"
      ? `declared ${report.declaredFiles}, received ${report.received}, already in the project ${report.known}, staged ${report.staged}, unreadable ${report.unreadable}, refused ${report.hashMismatch + report.partsMissing + report.tooLarge}, not received ${report.notReceived}`
      : `declared ${report.declaredFiles}, received ${report.received}, already there ${report.known}, refused ${report.hashMismatch + report.partsMissing + report.tooLarge}, not received ${report.notReceived}`,
  );
  for (const gap of report.gaps) log(`  not on ${screen}: ${gap.path} (${gap.reason})`);
  log(
    to === "deposit"
      ? "Deposit each file on the office screen: nothing is deposited before."
      : `Confirm the files on ${screen}: nothing enters the project before.`,
  );
  return { report, batches, parts: transport.counts.put };
}

/** The token: the environment first, then the system keychain (macOS, or Secret Service on Linux). */
export function tokenFrom(env: Record<string, string | undefined>, server: string): string | null {
  if (env.AXR_TOKEN) return env.AXR_TOKEN;
  const host = new URL(apiRoot(server)).host;
  const tries: [string, string[]][] = [
    ["security", ["find-generic-password", "-s", "axiomrivet", "-a", host, "-w"]],
    ["secret-tool", ["lookup", "service", "axiomrivet", "server", host]],
  ];
  for (const [command, args] of tries) {
    try {
      const found = execFileSync(command, args, { stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim();
      if (found) return found;
    } catch {
      // Not this system's keychain, or no entry.
    }
  }
  return null;
}

const USAGE = `usage: axiomrivet-push --server <url> --project <id> [--to intake|tender|deposit] [--yes] [--in-flight n] (<folder> | --manifest <file.json> [--root <folder>])

--to tender sends into the project's tender file (a token of scope tender_upload); --to deposit
sends a design office's index files, with a manifest naming each file's entry_id and index.

The token comes from AXR_TOKEN, or from the keychain: on macOS
  security add-generic-password -s axiomrivet -a <server host> -w
on Linux
  secret-tool store --label=AxiomRivet service axiomrivet server <server host>`;

export async function main(
  args: string[],
  env: Record<string, string | undefined>,
  deps: PushDeps = {},
): Promise<number> {
  const log = deps.log ?? ((line: string) => console.log(line));
  const value = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const flags = new Set(["--server", "--project", "--manifest", "--root", "--in-flight", "--to"]);
  const positional = args.filter((a, i) => !a.startsWith("--") && !flags.has(args[i - 1] ?? ""));
  const server = value("--server") ?? env.AXR_SERVER;
  const projectId = value("--project");
  const manifestFile = value("--manifest");
  const to = value("--to") ?? "intake";
  if (
    !server ||
    !projectId ||
    (!manifestFile && positional.length !== 1) ||
    !["intake", "tender", "deposit"].includes(to)
  ) {
    log(USAGE);
    return 2;
  }
  const token = tokenFrom(env, server);
  if (!token) {
    log("no token: set AXR_TOKEN or store one in the keychain (see --help)");
    return 2;
  }
  const manifest = manifestFile ? parseManifest(await readFile(manifestFile, "utf8")) : undefined;
  const root = manifestFile
    ? (value("--root") ?? resolve(manifestFile, ".."))
    : (positional[0] as string);
  const ask =
    deps.ask ??
    (async (question: string) => {
      if (!process.stdin.isTTY) return false;
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question(`${question} [y/N] `);
      rl.close();
      return /^y(es)?$/i.test(answer.trim());
    });
  try {
    const done = await push(
      {
        server,
        projectId,
        root,
        token,
        to: to as UploadTarget,
        yes: args.includes("--yes"),
        inFlight: Number(value("--in-flight") ?? 3),
        ...(manifest ? { manifest } : {}),
      },
      { ...deps, ask, log },
    );
    if (!done) return 1;
    return done.report.gaps.length > 0 ? 3 : 0;
  } catch (error) {
    if (error instanceof ApiError) log(`refused: ${error.status} ${error.code}`);
    else log(`stopped: ${(error as Error).message}`);
    log("Run the same command again to resume: what the server holds is not sent again.");
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(await main(process.argv.slice(2), process.env));
}
