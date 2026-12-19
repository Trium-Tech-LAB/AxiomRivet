/**
 * Runs the sandbox the way the application's container runs it, and fails when it cannot confine
 * a command. CI starts it inside a container with the server's system call filter, AppArmor
 * profile, user and dropped capabilities (.github/workflows/sandbox-container.yml), because a
 * development machine runs the sandbox without them and its tests cannot see what they refuse.
 */
import { runSandboxed, sandboxProblem } from "../src/lib/checks/sandbox.server.ts";

const problem = await sandboxProblem();
if (problem) {
  console.error(`sandbox: ${problem}`);
  process.exit(1);
}

// Inside, the command reads its host name and tries to create a user namespace of its own.
const run = await runSandboxed(
  "/bin/sh",
  [
    "-c",
    "cat /proc/sys/kernel/hostname; if unshare -U true 2>/dev/null; then echo userns-allowed; else echo userns-refused; fi",
  ],
  { timeoutMs: 10_000, maxOutputBytes: 4096, env: { PATH: "/usr/bin:/bin" }, writable: [] },
);
const lines = run.stdout.trim().split("\n");
const expected = ["sandbox", "userns-refused"];
if (run.code !== 0 || lines.join(" ") !== expected.join(" ")) {
  console.error(`sandbox: expected ${expected.join(", ")}; got code ${run.code}`);
  console.error(`stdout: ${run.stdout.trim()}`);
  console.error(`stderr: ${run.stderr.trim()}`);
  process.exit(1);
}
console.log("sandbox: confines a command, host name sandbox, no user namespace inside");
