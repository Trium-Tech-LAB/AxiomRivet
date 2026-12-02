import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

export type SandboxResult = {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** True when the output went over its cap and was cut. */
  truncated: boolean;
};

export type SandboxOptions = {
  input?: string;
  timeoutMs: number;
  maxOutputBytes: number;
  cwd?: string;
  /** The whole environment of the child: nothing is inherited, so no secret leaks into it. */
  env: Record<string, string>;
  /** When given, the child may write only under these directories (and /dev), on macOS. */
  writable?: string[];
};

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
/** macOS profile: everything the process needs, no network. */
const NO_NETWORK_PROFILE = "(version 1)(allow default)(deny network*)";

/** Whether the network is denied by the operating system for the commands run here. */
export const networkDenied = process.platform === "darwin" && existsSync(SANDBOX_EXEC);

/**
 * Runs a local command with a time limit, a cap on its output, an explicit environment and, on
 * macOS, no network. The child is killed when the limit is reached.
 */
export function runSandboxed(
  command: string,
  args: string[],
  options: SandboxOptions,
): Promise<SandboxResult> {
  // shortcut: the network is denied by sandbox-exec on macOS only; on another system the commands
  // run with the network of the user, until a platform sandbox is added there.
  const quote = (path: string) => JSON.stringify(path);
  const profile =
    options.writable === undefined
      ? NO_NETWORK_PROFILE
      : `${NO_NETWORK_PROFILE}(deny file-write*)(allow file-write* (subpath "/dev")${options.writable
          .map((dir) => ` (subpath ${quote(dir)})`)
          .join("")})`;
  const [file, argv] = networkDenied
    ? [SANDBOX_EXEC, ["-p", profile, command, ...args]]
    : [command, args];
  return new Promise((resolve, reject) => {
    const child = spawn(file, argv, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let timedOut = false;
    const collect = (append: (s: string) => void, current: () => string) => (chunk: Buffer) => {
      if (current().length + chunk.length > options.maxOutputBytes) {
        truncated = true;
        append(chunk.toString("utf8").slice(0, options.maxOutputBytes - current().length));
        child.kill("SIGKILL");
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
      child.kill("SIGKILL");
    }, options.timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, truncated });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });
}
