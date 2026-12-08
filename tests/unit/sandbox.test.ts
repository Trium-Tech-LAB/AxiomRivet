import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { EngineUnavailable, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean } from "@/lib/checks/lean.server";
import {
  childPidOf,
  findSandbox,
  runSandboxed,
  SANDBOX,
  type Sandbox,
  SandboxUnavailable,
  sandboxProblem,
} from "@/lib/checks/sandbox.server";

const options = { timeoutMs: 5000, maxOutputBytes: 4096, env: {} };
const always = () => true;
const never = () => false;

describe("choice of the sandbox", () => {
  it("is sandbox-exec on macOS and bubblewrap on Linux, when installed", () => {
    expect(findSandbox("darwin", always)?.kind).toBe("sandbox-exec");
    expect(findSandbox("linux", always)?.kind).toBe("bwrap");
  });

  it("is none when the platform has no sandbox installed, or none is known for it", () => {
    expect(findSandbox("darwin", never)).toBeNull();
    expect(findSandbox("linux", never)).toBeNull();
    expect(findSandbox("win32", always)).toBeNull();
    expect(findSandbox("freebsd", always)).toBeNull();
  });

  it("keeps the macOS profile: no network, and writes only where allowed when a list is given", () => {
    const mac = findSandbox("darwin", always);
    expect(mac?.wrap("/bin/x", ["a"], options)).toEqual([
      "/usr/bin/sandbox-exec",
      ["-p", "(version 1)(allow default)(deny network*)", "/bin/x", "a"],
    ]);
    expect(mac?.wrap("/bin/x", [], { ...options, writable: ["/w"] })).toEqual([
      "/usr/bin/sandbox-exec",
      [
        "-p",
        '(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath "/dev") (subpath "/w"))',
        "/bin/x",
      ],
    ]);
  });

  it("runs bubblewrap with every namespace unshared, a read-only root and only the work dir bound", () => {
    const linux = findSandbox("linux", always);
    const [file, argv] = linux?.wrap("/bin/x", ["a"], {
      ...options,
      writable: ["/work"],
      cwd: "/work",
    }) ?? ["", []];
    expect(file).toBe("/usr/bin/bwrap");
    expect(argv.slice(0, 3)).toEqual(["--ro-bind", "/", "/"]);
    expect(argv.join(" ")).toContain("--tmpfs /tmp --bind /work /work --unshare-all");
    expect(argv).toContain("--die-with-parent");
    expect(argv.filter((a) => a === "--bind")).toHaveLength(1);
    expect(argv.slice(-5)).toEqual(["--chdir", "/work", "--", "/bin/x", "a"]);
    expect(argv.join(" ")).toContain("--tmpfs /run");
    expect(argv.join(" ")).toContain("--info-fd 3");
    expect(linux?.reportsChildPid).toBe(true);
  });

  it("reads the pid of the sandbox's init from bubblewrap's report, and nothing else", () => {
    expect(childPidOf('{\n    "child-pid": 4242,\n    "pid-namespace": 1\n}\n')).toBe(4242);
    expect(childPidOf("")).toBeNull();
    expect(childPidOf('{ "child-pid": 42')).toBeNull();
    expect(childPidOf('{ "child-pid": "42" }')).toBeNull();
    expect(childPidOf('{ "child-pid": 1 }')).toBeNull();
    expect(childPidOf('{ "child-pid": -5 }')).toBeNull();
  });

  it("puts the command under prlimit when bubblewrap is given limits", () => {
    const [, argv] = findSandbox("linux", always)?.wrap("/bin/x", ["a"], {
      ...options,
      memoryMb: 64,
      processes: 4,
    }) ?? ["", []];
    expect(argv.slice(-7)).toEqual([
      "--",
      "/usr/bin/prlimit",
      "--as=67108864",
      "--nproc=4",
      "--",
      "/bin/x",
      "a",
    ]);
  });
});

describe("without a sandbox, nothing runs unconfined", () => {
  it("refuses to run a command", async () => {
    expect(await sandboxProblem(null)).toMatch(/^no sandbox/);
    await expect(runSandboxed("/usr/bin/true", [], options, null)).rejects.toBeInstanceOf(
      SandboxUnavailable,
    );
  });

  it("refuses to run the engine, with the reason the check records", async () => {
    const error = await runEngine(
      {
        rule: "duct_air_velocity_max",
        inputs: { flow: { value: "2000", unit: "m3/h" }, area: { value: "0.20", unit: "m2" } },
        requirement: { comparator: "le", threshold: { value: "3", unit: "m/s" } },
      },
      null,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EngineUnavailable);
    expect((error as EngineUnavailable).reason).toBe("sandbox_unavailable");
  });

  it("gives proof_unavailable, never a result, instead of running Lean", async () => {
    const result = await checkWithLean(
      {
        method: "duct",
        expected: "holds",
        a: { value: "2000", unit: "m3/h" },
        b: { value: "0.20", unit: "m2" },
        bound: { value: "3", unit: "m/s" },
        comparator: "le",
        certificate: { lhs: "25", rhs: "27" },
      },
      { sandbox: null },
    );
    expect(result.status).toBe("proof_unavailable");
    expect(result.reason).toBe("sandbox_unavailable");
    expect(result.toolchain).toBeNull();
  });

  it("refuses when an installed sandbox cannot confine a command", async () => {
    const broken: Sandbox = {
      kind: "bwrap",
      wrap: () => ["/bin/sh", ["-c", "echo no namespaces >&2; exit 1"]],
    };
    expect(await sandboxProblem(broken)).toContain("cannot confine a command: no namespaces");
    await expect(runSandboxed("/usr/bin/true", [], options, broken)).rejects.toBeInstanceOf(
      SandboxUnavailable,
    );
  });
});

describe.runIf(SANDBOX !== null)(`confinement by ${SANDBOX?.kind}`, () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it("lets the command write in its work directory and nowhere else", async () => {
    // Real paths: the macOS profile matches resolved paths, not the /var symlink.
    const work = realpathSync(mkdtempSync(join(tmpdir(), "axiomrivet-sandbox-work-")));
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "axiomrivet-sandbox-outside-")));
    dirs.push(work, outside);
    const limits = { ...options, writable: [work] };
    const inside = await runSandboxed("/usr/bin/touch", [join(work, "ok")], limits);
    expect(inside.code).toBe(0);
    const denied = await runSandboxed("/usr/bin/touch", [join(outside, "escaped")], limits);
    // macOS refuses the write; on Linux the host's /tmp is hidden behind a private one, so the
    // directory does not even exist inside. Either way nothing lands outside the work directory.
    expect(denied.code).not.toBe(0);
    const home = await runSandboxed("/usr/bin/touch", [join(process.cwd(), "escaped")], limits);
    expect(home.code).not.toBe(0);
  });
});

describe.runIf(SANDBOX?.kind === "bwrap")("bubblewrap on this machine", () => {
  it("hides every socket of the host under /run", async () => {
    const run = await runSandboxed("/bin/ls", ["-A", "/run"], options);
    expect(run.code).toBe(0);
    expect(run.stdout).toBe("");
  });

  it("stops the whole sandbox when the time limit falls during its setup", async () => {
    // Killing bubblewrap alone in its first milliseconds left the sandbox running the command,
    // or waiting forever with the output pipes open. A unique argument finds any survivor.
    const token = `${process.pid}.${Date.now() % 100_000}`;
    const survivors = () =>
      readdirSync("/proc")
        .filter((entry) => /^\d+$/.test(entry))
        .filter((pid) => {
          try {
            return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes(token);
          } catch {
            return false;
          }
        });
    for (const timeoutMs of [0, 1, 1, 2, 2, 3, 3, 5, 8, 13, 20, 50]) {
      const started = Date.now();
      const run = await runSandboxed("/bin/sleep", [token], { ...options, timeoutMs });
      expect(run.timedOut).toBe(true);
      expect(Date.now() - started).toBeLessThan(3000);
    }
    expect(survivors()).toEqual([]);
  }, 60_000);

  it("applies the memory and process limits, and refuses a fork past them", async () => {
    const limited = { ...options, memoryMb: 64, processes: 4 };
    const limits = await runSandboxed("/bin/cat", ["/proc/self/limits"], limited);
    expect(limits.stdout).toMatch(/Max processes\s+4\s+4/);
    expect(limits.stdout).toMatch(/Max address space\s+67108864\s+67108864/);
    const forks = await runSandboxed(
      "/bin/sh",
      ["-c", "for i in 1 2 3 4 5 6 7 8; do sleep 2 & done; wait"],
      limited,
    );
    expect(forks.code).not.toBe(0);
    expect(forks.stderr).toMatch(/fork/i);
  });
});
