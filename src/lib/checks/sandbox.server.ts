import { execFile, spawn } from "node:child_process";
import { existsSync, lstatSync, readlinkSync } from "node:fs";
import type { Readable } from "node:stream";

export type SandboxResult = {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** True when the output went over its cap and was cut. */
  truncated: boolean;
};

export type SandboxOptions = {
  input?: string | Uint8Array;
  timeoutMs: number;
  maxOutputBytes: number;
  cwd?: string;
  /** The whole environment of the child: nothing is inherited, so no secret leaks into it. */
  env: Record<string, string>;
  /**
   * When given, the child may write only under these directories (and /dev on macOS, a private
   * /tmp of TMP_BYTES on Linux). On Linux the root and /dev are always read-only, so an absent
   * list means no write outside the private /tmp; on macOS it means no restriction on writes.
   */
  writable?: string[];
  /**
   * Linux only: what the child may read besides the system's programs and libraries (see
   * SYSTEM_PATHS): its binary, its toolchain, its data. Each is bound read-only at its own path;
   * nothing else of the host's file system is visible inside. On macOS reads are not restricted.
   */
  readable?: string[];
  /**
   * Linux only: symbolic links recreated inside, as [path, target], so that a command named
   * through a link (a `lean` on PATH that links to its toolchain) is found at the path given.
   */
  links?: [string, string][];
  /** Linux only: the child's address space, in MiB (RLIMIT_AS). */
  memoryMb?: number;
  /**
   * Linux only: the memory the child may allocate, in MiB (RLIMIT_DATA: its heap and private
   * writable mappings). For a runtime such as Node, whose reservations of address space it never
   * uses make an address-space limit fail.
   */
  dataMb?: number;
  /** Linux only: processes and threads the child may have at once inside the sandbox (RLIMIT_NPROC). */
  processes?: number;
};

/** How a command is confined on this system: the program that wraps it and its arguments. */
export type Sandbox = {
  kind: "sandbox-exec" | "bwrap";
  wrap: (command: string, args: string[], options: SandboxOptions) => [string, string[]];
  /**
   * The wrapper writes on file descriptor 3 a JSON object whose `child-pid` is the first process
   * of the sandbox, seen from outside: the one to kill to stop everything inside it.
   */
  reportsChildPid?: boolean;
  /** Null when the installed wrapper has every option `wrap` uses, else why not. */
  requirement?: () => Promise<string | null>;
};

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
/** A fixed path, never looked up on PATH, so that the account cannot swap the sandbox. */
const BWRAP = "/usr/bin/bwrap";
/** util-linux, essential on Ubuntu; a fixed path for the same reason. */
const PRLIMIT = "/usr/bin/prlimit";
/** The file descriptor of the child on which bubblewrap reports the sandbox's init. */
const INFO_FD = 3;
/**
 * How long a kill waits for bubblewrap to report its sandbox before killing bubblewrap alone. The
 * report comes right after the namespaces are created, in milliseconds.
 */
const SETUP_GRACE_MS = 2000;
/** macOS profile: everything the process needs, no network. */
const NO_NETWORK_PROFILE = "(version 1)(allow default)(deny network*)";

const sandboxExec: Sandbox = {
  kind: "sandbox-exec",
  wrap: (command, args, options) => {
    const quote = (path: string) => JSON.stringify(path);
    const profile =
      options.writable === undefined
        ? NO_NETWORK_PROFILE
        : `${NO_NETWORK_PROFILE}(deny file-write*)(allow file-write* (subpath "/dev")${options.writable
            .map((dir) => ` (subpath ${quote(dir)})`)
            .join("")})`;
    return [SANDBOX_EXEC, ["-p", profile, command, ...args]];
  },
};

/**
 * What every command sees of the host on Linux, read-only: the system's programs and shared
 * libraries, and the dynamic loader's cache. /etc, /home, /root, /opt, /srv, /var and the rest are
 * not there; a command's own files come through `readable`.
 */
export const SYSTEM_PATHS = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32"];
const LOADER_CACHE = "/etc/ld.so.cache";

/** Whether a path lies under a system path, which every command sees as on the host. */
export const isSystemPath = (path: string) =>
  SYSTEM_PATHS.some((dir) => path === dir || path.startsWith(`${dir}/`));

/**
 * The bubblewrap arguments that rebuild the system paths of this host: a directory is bound
 * read-only, a link (merged /usr: /bin -> usr/bin) is recreated as the same link, an absent one
 * is left out.
 */
export function systemBinds(
  lstat: (path: string) => { isSymbolicLink(): boolean; isDirectory(): boolean } | undefined = (
    path,
  ) => lstatSync(path, { throwIfNoEntry: false }),
  readlink: (path: string) => string = readlinkSync,
): string[] {
  return SYSTEM_PATHS.flatMap((path) => {
    const stat = lstat(path);
    if (stat?.isSymbolicLink()) return ["--symlink", readlink(path), path];
    if (stat?.isDirectory()) return ["--ro-bind", path, path];
    return [];
  });
}

/** Size of the private /tmp, in bytes: room for a tool's scratch files, never for its data. */
export const TMP_BYTES = 16 * 1024 * 1024;
/**
 * The oldest bubblewrap whose options this sandbox needs: `--size` (0.7.0) and
 * `--disable-userns` (0.8.0). An older one is not used: commands then refuse to run.
 */
const BWRAP_MINIMUM = [0, 8, 0];

/** Null when `bwrap --version` names a bubblewrap this sandbox can use, else why not. */
export function bubblewrapVersionProblem(output: string): string | null {
  const found = /^bubblewrap (\d+)\.(\d+)\.(\d+)/m.exec(output);
  const needed = `bubblewrap ${BWRAP_MINIMUM.join(".")} or later is needed`;
  if (!found) return `${needed}, found an unknown version`;
  const version = found.slice(1, 4).map(Number);
  for (let i = 0; i < BWRAP_MINIMUM.length; i++) {
    const [have = 0, need = 0] = [version[i], BWRAP_MINIMUM[i]];
    if (have !== need) return have > need ? null : `${needed}, found ${version.join(".")}`;
  }
  return null;
}

/**
 * Linux: bubblewrap. New user, network, PID, IPC, UTS and cgroup namespaces (the network one has
 * only a loopback that is down; the UTS one has its own host name), no further user namespace
 * inside, a new root that holds only the system paths and the command's own readable files
 * (read-only), a private /dev and /proc, an empty /run (no D-Bus or other socket of the host),
 * the writable directories bound back read-write, the child killed with its parent, and
 * prlimit's limits when given. The new root and /dev are memory file systems that no limit of the
 * child counts: both are made read-only once everything is bound, and the private /tmp, the one
 * other place the child may write, has a fixed size (TMP_BYTES). bubblewrap reports the pid of
 * the sandbox's init on file descriptor 3, so that a kill reaches the sandbox even while it is
 * set up.
 */
const bubblewrap: Sandbox = {
  kind: "bwrap",
  reportsChildPid: true,
  requirement: () =>
    new Promise((resolve) => {
      execFile(BWRAP, ["--version"], { env: {}, timeout: 10_000 }, (error, stdout) =>
        resolve(
          error ? `bwrap cannot start: ${error.message}` : bubblewrapVersionProblem(String(stdout)),
        ),
      );
    }),
  wrap: (command, args, options) => [
    BWRAP,
    [
      ...systemBinds(),
      "--ro-bind-try",
      LOADER_CACHE,
      LOADER_CACHE,
      "--dev",
      "/dev",
      "--proc",
      "/proc",
      "--dir",
      "/run",
      "--size",
      String(TMP_BYTES),
      "--tmpfs",
      "/tmp",
      ...(options.readable ?? []).flatMap((path) => ["--ro-bind", path, path]),
      ...(options.writable ?? []).flatMap((dir) => ["--bind", dir, dir]),
      ...(options.links ?? []).flatMap(([path, target]) => ["--symlink", target, path]),
      // The working directory stays visible (read-only), wherever it is.
      ...(options.cwd && !options.writable?.includes(options.cwd)
        ? ["--ro-bind", options.cwd, options.cwd]
        : []),
      // Last of the mounts: each bind above needed its mount point created in these.
      "--remount-ro",
      "/dev",
      "--remount-ro",
      "/",
      "--unshare-all",
      // Explicit, so that bubblewrap fails rather than run without a user namespace, which
      // --disable-userns needs.
      "--unshare-user",
      "--disable-userns",
      "--hostname",
      "sandbox",
      "--die-with-parent",
      "--new-session",
      "--info-fd",
      String(INFO_FD),
      ...(options.cwd ? ["--chdir", options.cwd] : []),
      "--",
      ...(options.memoryMb || options.dataMb || options.processes
        ? [
            PRLIMIT,
            ...(options.memoryMb ? [`--as=${options.memoryMb * 1024 * 1024}`] : []),
            ...(options.dataMb ? [`--data=${options.dataMb * 1024 * 1024}`] : []),
            ...(options.processes ? [`--nproc=${options.processes}`] : []),
            "--",
          ]
        : []),
      command,
      ...args,
    ],
  ],
};

/** The sandbox of a platform, or null when none is installed: commands then refuse to run. */
export function findSandbox(
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): Sandbox | null {
  if (platform === "darwin" && exists(SANDBOX_EXEC)) return sandboxExec;
  if (platform === "linux" && exists(BWRAP)) return bubblewrap;
  return null;
}

/** The sandbox of this system, or null. */
export const SANDBOX = findSandbox();

/** Whether the network is denied by the operating system for the commands run here. */
export const networkDenied = SANDBOX !== null;

/** No sandbox can confine the command: it is not run. */
export class SandboxUnavailable extends Error {}

const probes = new Map<Sandbox, Promise<string | null>>();

/**
 * Null when the sandbox can confine a command here, else why not. A bubblewrap that is installed
 * but cannot create its namespaces (a kernel or AppArmor policy), or is older than the options
 * `wrap` uses need, fails this probe, once per process, instead of failing every command later
 * with an unclear error.
 */
export function sandboxProblem(sandbox: Sandbox | null = SANDBOX): Promise<string | null> {
  if (!sandbox) return Promise.resolve(`no sandbox on ${process.platform}`);
  let probe = probes.get(sandbox);
  if (!probe) {
    probe = (sandbox.requirement?.() ?? Promise.resolve(null)).then((missing) =>
      missing
        ? missing
        : spawnLimited(sandbox, "/bin/sh", ["-c", "exit 0"], PROBE).then(
            (run) =>
              run.code === 0
                ? null
                : `${sandbox.kind} cannot confine a command: ${run.stderr.trim()}`,
            (error: Error) => `${sandbox.kind} cannot start: ${error.message}`,
          ),
    );
    probes.set(sandbox, probe);
  }
  return probe;
}
const PROBE: SandboxOptions = { timeoutMs: 10_000, maxOutputBytes: 4096, env: {}, writable: [] };

/**
 * Runs a local command with a time limit, a cap on its output, an explicit environment, no
 * network and, when `writable` is given, writes only there. Without a working sandbox the command
 * is not run: it throws SandboxUnavailable rather than run unconfined. The command and everything
 * it started are killed when the time limit is reached, even during the sandbox's own setup.
 */
export async function runSandboxed(
  command: string,
  args: string[],
  options: SandboxOptions,
  sandbox: Sandbox | null = SANDBOX,
): Promise<SandboxResult> {
  const problem = await sandboxProblem(sandbox);
  if (problem || !sandbox) throw new SandboxUnavailable(problem ?? "no sandbox");
  return spawnLimited(sandbox, command, args, options);
}

/**
 * The pid in bubblewrap's report, or null when there is none. bubblewrap writes it before it lets
 * the sandbox start, and closes the descriptor right after.
 */
export function childPidOf(report: string): number | null {
  try {
    const pid: unknown = JSON.parse(report)["child-pid"];
    return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 1 ? pid : null;
  } catch {
    return null;
  }
}

function spawnLimited(sandbox: Sandbox, command: string, args: string[], options: SandboxOptions) {
  const [file, argv] = sandbox.wrap(command, args, options);
  const reports = sandbox.reportsChildPid === true;
  return new Promise<SandboxResult>((resolve, reject) => {
    const child = spawn(file, argv, {
      cwd: options.cwd,
      env: options.env,
      stdio: reports ? ["pipe", "pipe", "pipe", "pipe"] : ["pipe", "pipe", "pipe"],
    });
    /*
     * Killing bubblewrap alone does not stop the sandbox while it is being set up: its first
     * process binds itself to bubblewrap's life (--die-with-parent) only once the setup is done,
     * and runs in its own session, so neither that binding nor a process-group kill reaches it.
     * It then runs the command to its end, or waits forever for a go-ahead that never comes,
     * holding the output pipes. So a kill goes to that first process, the init of the sandbox's
     * PID namespace, whose death makes the kernel kill everything left inside; then to bubblewrap.
     * Its pid is undefined until bubblewrap reports it, null when there is none to kill.
     */
    let sandboxInit: number | null | undefined = reports ? undefined : null;
    let killRequested = false;
    let exited = false;
    let setupGrace: NodeJS.Timeout | undefined;
    const kill = () => {
      killRequested = true;
      if (sandboxInit === undefined) {
        // Killed now, bubblewrap could leave its sandbox behind with no pid to reach it: wait for
        // the report, which closes the gap, but kill bubblewrap anyway if it never comes.
        setupGrace ??= setTimeout(() => child.kill("SIGKILL"), SETUP_GRACE_MS);
        return;
      }
      // Once bubblewrap has exited, its sandbox is gone and the pid may name another process.
      if (sandboxInit !== null && !exited) {
        try {
          process.kill(sandboxInit, "SIGKILL");
        } catch {
          // Already gone.
        }
      }
      child.kill("SIGKILL");
    };
    if (reports) {
      const info = child.stdio[INFO_FD] as Readable;
      let report = "";
      info.on("data", (chunk: Buffer) => {
        if (report.length < 4096) report += chunk.toString("utf8");
      });
      info.on("error", () => {});
      info.on("close", () => {
        sandboxInit = childPidOf(report);
        if (killRequested) kill();
      });
    }
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let timedOut = false;
    const collect = (append: (s: string) => void, current: () => string) => (chunk: Buffer) => {
      if (current().length + chunk.length > options.maxOutputBytes) {
        truncated = true;
        append(chunk.toString("utf8").slice(0, options.maxOutputBytes - current().length));
        kill();
      } else append(chunk.toString("utf8"));
    };
    child.stdout.on(
      "data",
      collect(
        (s) => {
          stdout += s;
        },
        () => stdout,
      ),
    );
    child.stderr.on(
      "data",
      collect(
        (s) => {
          stderr += s;
        },
        () => stderr,
      ),
    );
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, options.timeoutMs);
    child.on("exit", () => {
      exited = true;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      clearTimeout(setupGrace);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(setupGrace);
      resolve({ code, stdout, stderr, timedOut, truncated });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });
}
