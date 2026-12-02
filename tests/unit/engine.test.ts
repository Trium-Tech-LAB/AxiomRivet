import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { type EngineRequest, EngineUnavailable, runEngine } from "@/lib/checks/engine.server";
import { networkDenied, runSandboxed } from "@/lib/checks/sandbox.server";

const run = promisify(execFile);

const ductRequest = (
  area: { value: string; unit: string } | null,
  threshold = { value: "3", unit: "m/s" },
): EngineRequest => ({
  rule: "duct_air_velocity_max",
  inputs: { flow: { value: "2000", unit: "m3/h" }, area },
  requirement: { comparator: "le", threshold },
});

describe("runEngine on the Done-when cases", () => {
  it("states satisfied at 25/9 with its certificate", async () => {
    const outcome = await runEngine(ductRequest({ value: "0,20", unit: "m2" }));
    expect(outcome.state).toBe("satisfied");
    expect(outcome.reason).toBeNull();
    expect(outcome.value).toMatchObject({ num: "25", den: "9", unit: "m/s" });
    expect(outcome.certificate).toEqual({ comparator: "le", lhs: "25", rhs: "27" });
  });

  it("states violated for a smaller section", async () => {
    const outcome = await runEngine(ductRequest({ value: "0.18", unit: "m2" }));
    expect(outcome.state).toBe("violated");
    expect(outcome.value).toMatchObject({ num: "250", den: "81" });
    expect(outcome.certificate).toEqual({ comparator: "le", lhs: "250", rhs: "243" });
  });

  it("is not verifiable with mixed units, and says why", async () => {
    const outcome = await runEngine(ductRequest({ value: "0.20", unit: "m/s" }));
    expect(outcome.state).toBe("not_verifiable");
    expect(outcome.reason).toBe("dimension_mismatch:area");
    expect(outcome.certificate).toBeNull();
  });

  it("is not verifiable with a missing input, absent or null", async () => {
    const absent = await runEngine({
      rule: "duct_air_velocity_max",
      inputs: { flow: { value: "2000", unit: "m3/h" } },
      requirement: { comparator: "le", threshold: { value: "3", unit: "m/s" } },
    });
    expect(absent.state).toBe("not_verifiable");
    expect(absent.reason).toBe("missing_input:area");
    const nulled = await runEngine(ductRequest(null));
    expect(nulled.state).toBe("not_verifiable");
    expect(nulled.reason).toBe("missing_input:area");
  });

  it("keeps a pipe case inside the pi interval undecided", async () => {
    const outcome = await runEngine({
      rule: "pipe_water_velocity_max",
      inputs: { flow: { value: "15.7078", unit: "l/s" }, diameter: { value: "10", unit: "cm" } },
      requirement: { comparator: "le", threshold: { value: "2", unit: "m/s" } },
    });
    expect(outcome.state).toBe("not_verifiable");
    expect(outcome.reason).toBe("pi_bound_inconclusive");
    expect(outcome.interval).toHaveLength(2);
    expect(outcome.pi_bound).toEqual({ low: "333/106", high: "355/113" });
  });
});

describe("EngineUnavailable", () => {
  const saved = process.env.ENGINE_BIN;
  afterEach(() => {
    if (saved === undefined) delete process.env.ENGINE_BIN;
    else process.env.ENGINE_BIN = saved;
  });

  it("is thrown when ENGINE_BIN points to a missing file", async () => {
    process.env.ENGINE_BIN = "/nonexistent/axiomrivet-engine";
    const call = runEngine(ductRequest({ value: "0.20", unit: "m2" }));
    await expect(call).rejects.toBeInstanceOf(EngineUnavailable);
    await expect(call).rejects.toThrow("engine binary not built");
  });

  it("is thrown when the binary exits non-zero", async () => {
    // /usr/bin/false exits 1 whatever it reads: a crashed engine must not look like a result.
    process.env.ENGINE_BIN = "/usr/bin/false";
    await expect(runEngine(ductRequest({ value: "0.20", unit: "m2" }))).rejects.toThrow(
      "engine failed (1)",
    );
  });
});

describe("runSandboxed", () => {
  const options = { timeoutMs: 5000, maxOutputBytes: 64 * 1024, env: {} };

  it("kills a command that outlives its timeout", async () => {
    const started = Date.now();
    const result = await runSandboxed("/bin/sleep", ["5"], { ...options, timeoutMs: 200 });
    expect(result.timedOut).toBe(true);
    expect(result.code).toBeNull();
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("passes no environment variable of the parent through", async () => {
    process.env.AXIOMRIVET_TEST_SECRET = "must-not-leak";
    try {
      const result = await runSandboxed("/usr/bin/env", [], options);
      expect(result.timedOut).toBe(false);
      expect(result.stdout).not.toContain("AXIOMRIVET_TEST_SECRET");
      expect(result.stdout).not.toContain("must-not-leak");
      // Nothing of the usual inherited environment either.
      expect(result.stdout).not.toMatch(/^(PATH|HOME|USER)=/m);
    } finally {
      delete process.env.AXIOMRIVET_TEST_SECRET;
    }
  });

  it("gives the child exactly the environment it is passed", async () => {
    const result = await runSandboxed("/usr/bin/env", [], {
      ...options,
      env: { AXIOMRIVET_EXPLICIT: "yes" },
    });
    expect(result.stdout).toContain("AXIOMRIVET_EXPLICIT=yes");
  });

  describe("network", () => {
    let server: Server | undefined;
    afterEach(() => {
      server?.close();
      server = undefined;
    });

    // A throwaway loopback server stands in for the local Supabase, so the test does not depend on
    // `supabase start` having run.
    const listen = async (): Promise<string> => {
      const created = createServer((_, response) => response.end("ok"));
      server = created;
      await new Promise<void>((done) => created.listen(0, "127.0.0.1", done));
      return `http://127.0.0.1:${(created.address() as AddressInfo).port}`;
    };
    const curlArgs = (url: string) => ["-s", "--max-time", "3", url];

    it("denies the network where the system can, and documents the fallback elsewhere", async () => {
      const url = await listen();
      // Outside the sandbox the same call works: the server is reachable.
      const outside = await run("/usr/bin/curl", curlArgs(url));
      expect(outside.stdout).toBe("ok");

      const inside = await runSandboxed("/usr/bin/curl", curlArgs(url), options);
      expect(inside.timedOut).toBe(false);
      if (networkDenied) {
        expect(process.platform).toBe("darwin");
        expect(inside.code).not.toBe(0);
        expect(inside.stdout).toBe("");
      } else {
        // Documented shortcut (sandbox.server.ts): off macOS the command runs with the network
        // of the user, so the call goes through.
        expect(inside.code).toBe(0);
        expect(inside.stdout).toBe("ok");
      }
    });
  });
});
