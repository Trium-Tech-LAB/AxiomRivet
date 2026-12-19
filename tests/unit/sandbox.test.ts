import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { EngineUnavailable, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean } from "@/lib/checks/lean.server";
import {
  bubblewrapVersionProblem,
  childPidOf,
  findSandbox,
  runSandboxed,
  SANDBOX,
  type Sandbox,
  SandboxUnavailable,
  sandboxProblem,
  systemBinds,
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

  it("runs bubblewrap with every namespace unshared, only the system paths and the work dir bound", () => {
    const linux = findSandbox("linux", always);
    const [file, argv] = linux?.wrap("/bin/x", ["a"], {
      ...options,
      writable: ["/work"],
      cwd: "/work",
    }) ?? ["", []];
    expect(file).toBe("/usr/bin/bwrap");
    // The host's root is never bound: only the system paths, read-only, and what the call names.
    const binds = argv.flatMap((a, i) =>
      a.endsWith("bind") || a.endsWith("bind-try") ? [argv[i + 1]] : [],
    );
    expect(binds).not.toContain("/");
    expect(argv.join(" ")).toContain("--ro-bind /usr /usr");
    expect(argv.join(" ")).toContain("--ro-bind-try /etc/ld.so.cache /etc/ld.so.cache");
    expect(binds.filter((b) => b?.startsWith("/etc"))).toEqual(["/etc/ld.so.cache"]);
    expect(argv.join(" ")).toContain("--tmpfs /tmp --bind /work /work --remount-ro /dev");
    expect(argv).toContain("--die-with-parent");
    expect(argv.filter((a) => a === "--bind")).toHaveLength(1);
    expect(argv.slice(-5)).toEqual(["--chdir", "/work", "--", "/bin/x", "a"]);
    expect(argv.join(" ")).toContain("--info-fd 3");
    expect(linux?.reportsChildPid).toBe(true);
  });

  it("leaves bubblewrap's memory file systems read-only, but for a small private /tmp", () => {
    const [, argv] = findSandbox("linux", always)?.wrap("/bin/x", [], {
      ...options,
      readable: ["/opt/tool"],
      writable: ["/work"],
    }) ?? ["", []];
    const line = argv.join(" ");
    // /run is an empty directory of the read-only root, not a file system of its own.
    expect(line).toContain("--dir /run");
    expect(line).not.toContain("--tmpfs /run");
    // The only writable memory file system is /tmp, with a fixed size.
    expect(argv.filter((a) => a === "--tmpfs")).toHaveLength(1);
    expect(line).toContain(`--size ${16 * 1024 * 1024} --tmpfs /tmp`);
    // /dev and the root are made read-only after every bind, so that each bind still has its
    // mount point and the writable directories stay writable (a remount is not recursive).
    const lastBind = Math.max(
      ...argv.flatMap((a, i) => (a.endsWith("bind") || a.endsWith("bind-try") ? [i] : [])),
    );
    const devRo = argv.indexOf("/dev", argv.indexOf("--remount-ro"));
    expect(argv[devRo - 1]).toBe("--remount-ro");
    expect(devRo).toBeGreaterThan(argv.indexOf("--dev"));
    const rootRo = argv.findIndex((a, i) => a === "/" && argv[i - 1] === "--remount-ro");
    expect(rootRo).toBeGreaterThan(lastBind);
    expect(rootRo).toBeGreaterThan(devRo);
    expect(rootRo).toBeLessThan(argv.indexOf("--"));
  });

  it("names the sandbox's host and forbids it a further user namespace", () => {
    const [, argv] = findSandbox("linux", always)?.wrap("/bin/x", [], options) ?? ["", []];
    const line = argv.join(" ");
    expect(line).toContain("--unshare-all --unshare-user --disable-userns --hostname sandbox");
  });

  it("is let name its host by the container's system call filter", async () => {
    // bubblewrap calls sethostname for --hostname; Docker's default profile refuses it without
    // CAP_SYS_ADMIN, and the container has none, so the deployment's own rule must allow it.
    const [, argv] = findSandbox("linux", always)?.wrap("/bin/x", [], options) ?? ["", []];
    const { readFile } = await import("node:fs/promises");
    const profile = JSON.parse(await readFile("deploy/security/seccomp-app.json", "utf8")) as {
      syscalls: { names: string[]; action: string; includes?: object; comment?: string }[];
    };
    const ours = profile.syscalls.filter(
      (rule) =>
        rule.action === "SCMP_ACT_ALLOW" &&
        !rule.includes &&
        rule.comment?.startsWith("AxiomRivet"),
    );
    const allowed = new Set(ours.flatMap((rule) => rule.names));
    for (const call of ["clone", "mount", "pivot_root", "umount2", "unshare"])
      expect(allowed.has(call)).toBe(true);
    if (argv.includes("--hostname")) expect(allowed.has("sethostname")).toBe(true);
  });

  it("requires a bubblewrap that can size a file system and forbid nested user namespaces", () => {
    expect(bubblewrapVersionProblem("bubblewrap 0.11.0\n")).toBeNull();
    expect(bubblewrapVersionProblem("bubblewrap 0.8.0\n")).toBeNull();
    expect(bubblewrapVersionProblem("bubblewrap 1.0.0\n")).toBeNull();
    expect(bubblewrapVersionProblem("bubblewrap 0.7.0\n")).toBe(
      "bubblewrap 0.8.0 or later is needed, found 0.7.0",
    );
    expect(bubblewrapVersionProblem("bubblewrap 0.6.1\n")).toBe(
      "bubblewrap 0.8.0 or later is needed, found 0.6.1",
    );
    expect(bubblewrapVersionProblem("")).toBe(
      "bubblewrap 0.8.0 or later is needed, found an unknown version",
    );
  });

  it("binds what the command may read read-only, at its own path", () => {
    const [, argv] = findSandbox("linux", always)?.wrap("/opt/tool/bin/x", [], {
      ...options,
      readable: ["/opt/tool", "/data/input.png"],
    }) ?? ["", []];
    expect(argv.join(" ")).toContain(
      "--tmpfs /tmp --ro-bind /opt/tool /opt/tool --ro-bind /data/input.png /data/input.png --remount-ro",
    );
  });

  it("recreates a merged /usr's links as links, binds directories, and leaves absent paths out", () => {
    const entry = (kind: "link" | "dir") => ({
      isSymbolicLink: () => kind === "link",
      isDirectory: () => kind === "dir",
    });
    const host: Record<string, "link" | "dir"> = { "/usr": "dir", "/bin": "link", "/lib": "dir" };
    const kind = (path: string) => host[path];
    expect(
      systemBinds(
        (path) => {
          const k = kind(path);
          return k ? entry(k) : undefined;
        },
        () => "usr/bin",
      ),
    ).toEqual([
      "--ro-bind",
      "/usr",
      "/usr",
      "--symlink",
      "usr/bin",
      "/bin",
      "--ro-bind",
      "/lib",
      "/lib",
    ]);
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
    const [, data] = findSandbox("linux", always)?.wrap("/bin/x", [], {
      ...options,
      dataMb: 32,
    }) ?? ["", []];
    expect(data.slice(-4)).toEqual(["/usr/bin/prlimit", "--data=33554432", "--", "/bin/x"]);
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

  it("refuses, with the reason, when the installed bubblewrap lacks an option the sandbox uses", async () => {
    let wrapped = false;
    const old: Sandbox = {
      kind: "bwrap",
      requirement: async () => bubblewrapVersionProblem("bubblewrap 0.6.1\n"),
      wrap: () => {
        wrapped = true;
        return ["/bin/sh", ["-c", "exit 0"]];
      },
    };
    expect(await sandboxProblem(old)).toBe("bubblewrap 0.8.0 or later is needed, found 0.6.1");
    await expect(runSandboxed("/usr/bin/true", [], options, old)).rejects.toBeInstanceOf(
      SandboxUnavailable,
    );
    expect(wrapped).toBe(false);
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
  it("shows the command nothing of the host but the system paths and what it may read", async () => {
    // A fabricated file outside the private /tmp and outside every system path.
    const dir = mkdtempSync(join(homedir(), ".axiomrivet-sandbox-read-"));
    try {
      const secret = join(dir, "server.conf");
      writeFileSync(secret, "fabricated setting\n");
      const hidden = await runSandboxed("/bin/cat", [secret], options);
      expect(hidden.code).not.toBe(0);
      expect(hidden.stdout).toBe("");
      const shown = await runSandboxed("/bin/cat", [secret], { ...options, readable: [dir] });
      expect(shown.code).toBe(0);
      expect(shown.stdout).toBe("fabricated setting\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // The server's configuration, its accounts and the application's own files stay out of sight.
    for (const path of ["/etc/passwd", "/etc/hostname", join(process.cwd(), "package.json")]) {
      const run = await runSandboxed("/bin/cat", [path], options);
      expect(run.code, path).not.toBe(0);
      expect(run.stdout, path).toBe("");
    }
    const etc = await runSandboxed("/bin/ls", ["-A", "/etc"], options);
    expect(etc.stdout.trim().split("\n").filter(Boolean)).toEqual(
      readdirSync("/etc").includes("ld.so.cache") ? ["ld.so.cache"] : [],
    );
    for (const path of ["/home", "/root", "/opt", "/srv", "/var"]) {
      const run = await runSandboxed("/bin/ls", ["-A", path], options);
      expect(run.code, path).not.toBe(0);
    }
    // The system's programs still run.
    const ls = await runSandboxed("/bin/sh", ["-c", "ls /usr/bin >/dev/null && echo ran"], options);
    expect(ls.stdout).toBe("ran\n");
  });

  it("keeps the new root, /dev and /run read-only, whatever the call may write", async () => {
    // Bubblewrap's root and /dev are memory file systems: a write there would escape every
    // memory limit of the child, and a write in /run or /etc would be seen by the next tool.
    const paths = ["/x", "/etc/x", "/run/x", "/dev/x", "/dev/shm/x", "/usr/x", "/home/x"];
    for (const writable of [undefined, []]) {
      for (const path of paths) {
        const run = await runSandboxed("/bin/sh", ["-c", `echo written > ${path} && echo wrote`], {
          ...options,
          writable,
        });
        expect(run.stdout, path).toBe("");
        expect(run.code, path).not.toBe(0);
      }
    }
    // The null device still takes the output a tool throws away.
    const devNull = await runSandboxed("/bin/sh", ["-c", "echo x > /dev/null && echo ok"], {
      ...options,
      writable: [],
    });
    expect(devNull.stdout).toBe("ok\n");
  });

  it("caps the private /tmp, so that a write there cannot outgrow the child's memory limit", async () => {
    const write = (mb: number) =>
      runSandboxed(
        "/bin/sh",
        ["-c", `head -c ${mb * 1024 * 1024} /dev/zero > /tmp/fill && echo wrote`],
        { ...options, writable: [], memoryMb: 64 },
      );
    expect((await write(1)).stdout).toBe("wrote\n");
    const past = await write(64);
    expect(past.stdout).toBe("");
    expect(past.code).not.toBe(0);
  });

  it("gives the command a host name of its own and no further user namespace", async () => {
    const name = await runSandboxed("/bin/cat", ["/proc/sys/kernel/hostname"], options);
    expect(name.stdout).toBe("sandbox\n");
    // A nested user namespace would give the child a root of its own and every capability in it.
    const nested = await runSandboxed("/usr/bin/unshare", ["-Ur", "/usr/bin/id", "-u"], options);
    expect(nested.stdout).toBe("");
    expect(nested.code).not.toBe(0);
  });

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

  it("bounds the memory a Node child allocates, which an address-space limit cannot", async () => {
    const node = { ...options, readable: [process.execPath], dataMb: 256 };
    const allocate = (mb: number) =>
      runSandboxed(
        process.execPath,
        [
          "-e",
          `try { Buffer.alloc(${mb} * 1024 * 1024).fill(1); console.log("allocated") } catch { console.log("refused") }`,
        ],
        node,
      );
    expect((await allocate(64)).stdout).toBe("allocated\n");
    expect((await allocate(1024)).stdout).toBe("refused\n");
  });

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
