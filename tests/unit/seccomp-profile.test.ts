import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findSandbox } from "@/lib/checks/sandbox.server";

// The application's container runs under this filter; development machines and the suites run the
// sandbox without it, so this file checks that it allows every call the sandbox's command line
// needs. It reads deploy/security/, which the image does not hold: it is not part of the selftest.
type Rule = { names: string[]; action: string; includes?: object; comment?: string };

describe("the application container's system call filter", () => {
  it("lets bubblewrap create its namespaces and name its host", () => {
    const [, argv] = findSandbox("linux", () => true)?.wrap("/bin/x", [], {
      timeoutMs: 5000,
      maxOutputBytes: 4096,
      env: {},
    }) ?? ["", []];
    const profile = JSON.parse(readFileSync("deploy/security/seccomp-app.json", "utf8")) as {
      syscalls: Rule[];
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
    // bubblewrap calls sethostname for --hostname; Docker's default profile refuses it without
    // CAP_SYS_ADMIN, and the container has none.
    expect(argv).toContain("--hostname");
    expect(allowed.has("sethostname")).toBe(true);
  });
});
