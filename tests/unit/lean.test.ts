import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import {
  ALLOWED_AXIOMS,
  axiomsAllowed,
  checkWithLean,
  forbiddenTokens,
  generateData,
  type LeanInput,
  leanInputFor,
  leanPrefix,
  MAX_CERTIFICATE_DIGITS,
  PINNED_SOURCES,
  PINNED_TOOLCHAIN,
  printedAxioms,
  runTemplate,
} from "@/lib/checks/lean.server";
import { networkDenied, runSandboxed, SANDBOX } from "@/lib/checks/sandbox.server";

const duct = (area: string): EngineRequest => ({
  rule: "duct_air_velocity_max",
  inputs: { flow: { value: "2000", unit: "m3/h" }, area: { value: area, unit: "m2" } },
  requirement: { comparator: "le", threshold: { value: "3", unit: "m/s" } },
});

async function leanInput(request: EngineRequest): Promise<LeanInput> {
  const input = leanInputFor(request, await runEngine(request));
  if (!input) throw new Error("engine decided nothing");
  return input;
}

const PINNED = readFileSync("lean/lean-toolchain", "utf8").trim();
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const copies: string[] = [];
afterAll(() => {
  for (const dir of copies) rmSync(dir, { recursive: true, force: true });
});

/** A copy of lean/ (with its build) whose template is edited, and the manifest of that copy. */
function tamperedCopy(edit: (holds: string) => string) {
  const dir = mkdtempSync(join(tmpdir(), "axiomrivet-lean-copy-"));
  copies.push(dir);
  cpSync(resolve("lean"), dir, { recursive: true });
  const file = join(dir, "templates/Holds.lean");
  writeFileSync(file, edit(readFileSync(file, "utf8")));
  return dir;
}

describe("formal check in Lean 4", () => {
  it(`runs the pinned toolchain ${PINNED}`, async () => {
    const result = await checkWithLean(await leanInput(duct("0.20")));
    console.info(`Lean toolchain: ${result.toolchain}`);
    expect(result.toolchain).toContain(`version ${PINNED.replace(/^.*:v/, "")},`);
  });

  it("proves the first worked example (2000 m3/h on 0.20 m2, at most 3 m/s)", async () => {
    const result = await checkWithLean(await leanInput(duct("0.20")));
    console.info(`example 1: ${result.status}, axioms ${JSON.stringify(result.axioms)}`);
    expect(result.status).toBe("proved");
    expect(result.axioms).not.toBeNull();
    expect(axiomsAllowed(result.axioms ?? {})).toBe(true);
    for (const list of Object.values(result.axioms ?? {}))
      for (const axiom of list) expect(ALLOWED_AXIOMS).toContain(axiom);
    expect(result.statement).toContain("theorem requirement_holds");
    expect(result.data).toContain("lhs := 25, rhs := 27");
    expect(Object.keys(result.digests).sort()).toEqual(
      ["Check/Rules.lean", "CheckData.lean", "bin/lean", "templates/Holds.lean"].sort(),
    );
    expect(result.statement).toContain("-- Check/Rules.lean");
  });

  it("refutes the second worked example (0.18 m2)", async () => {
    const result = await checkWithLean(await leanInput(duct("0.18")));
    console.info(`example 2: ${result.status}, axioms ${JSON.stringify(result.axioms)}`);
    expect(result.status).toBe("refuted");
    expect(axiomsAllowed(result.axioms ?? {})).toBe(true);
  });

  it("rejects a certificate altered by one unit", async () => {
    const input = await leanInput(duct("0.20"));
    const altered = { ...input, certificate: { ...input.certificate, lhs: "26" } };
    // Against the value the engine displays, the checker refuses it before Lean runs.
    const shown = await checkWithLean(altered);
    expect([shown.status, shown.reason]).toEqual(["rejected", "value_mismatch"]);
    // Without that display, Lean itself recomputes the certificate from the inputs and refuses.
    const result = await checkWithLean({ ...altered, shown: undefined });
    console.info(`altered certificate: ${result.status} (${result.reason})`);
    expect(result.status).toBe("rejected");
    expect(result.reason).toBe("not_proved");
  });

  it("detects a sorry planted in a copy of the template, even with matching pins", async () => {
    const dir = tamperedCopy((t) =>
      t.replace(
        "requirement_holds : CheckData.problem.holds = true := by decide",
        "requirement_holds : CheckData.problem.holds = true := by sorry",
      ),
    );
    const holds = readFileSync(join(dir, "templates/Holds.lean"), "utf8");
    expect(holds).toContain("by sorry");
    // With the pins of the code, the digest check refuses first.
    const pinned = await checkWithLean(await leanInput(duct("0.20")), { dir });
    expect(pinned.reason).toBe("template_tampered");
    // An attacker who also rewrites the pinned digests: the forbidden-token scan still refuses.
    const pins = { ...PINNED_SOURCES, "templates/Holds.lean": sha256(holds) };
    const scanned = await checkWithLean(await leanInput(duct("0.20")), { dir, pins });
    console.info(`planted sorry: ${scanned.status} (${scanned.reason})`);
    expect(scanned.status).toBe("rejected");
    expect(scanned.reason).toBe("forbidden_token");
    expect(forbiddenTokens(holds)).toContain("sorry");
    // And the axiom check alone would catch it: Lean prints sorryAx for that theorem.
    const data = generateData(await leanInput(duct("0.20")));
    const prefix = await leanPrefix();
    if (!data || !prefix) throw new Error("no data or no toolchain");
    const rules = readFileSync(join(dir, "Check/Rules.lean"), "utf8");
    const { run: raw } = await runTemplate(prefix, { rules, template: holds }, data);
    if (!raw) throw new Error("the generated module did not compile");
    const axioms = printedAxioms(raw.stdout, ["certificate_matches", "requirement_holds"]);
    console.info(`axioms printed for the planted sorry: ${JSON.stringify(axioms)}`);
    expect(axioms?.requirement_holds).toContain("sorryAx");
    expect(axiomsAllowed(axioms ?? {})).toBe(false);
  });

  it("pins the toolchain and the sources in code, and they match lean/", () => {
    expect(readFileSync("lean/lean-toolchain", "utf8").trim()).toBe(PINNED_TOOLCHAIN);
    for (const [file, digest] of Object.entries(PINNED_SOURCES))
      expect([file, sha256(readFileSync(join("lean", file), "utf8"))]).toEqual([file, digest]);
  });

  it("never uses build output of lean/: a forged Rules.olean there changes nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "axiomrivet-lean-forged-"));
    copies.push(dir);
    cpSync(resolve("lean"), dir, { recursive: true });
    // A forged library in .lake, built from rules where every certificate matches.
    const forged = join(dir, ".lake/build/lib/lean");
    mkdirSync(join(forged, "Check"), { recursive: true });
    for (const module of ["Check/Rules", "CheckData"])
      writeFileSync(join(forged, `${module}.olean`), "forged");
    const input = await leanInput(duct("0.20"));
    const altered = {
      ...input,
      certificate: { ...input.certificate, lhs: "26" },
      shown: undefined,
    };
    const result = await checkWithLean(altered, { dir });
    expect([result.status, result.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("rejects a pipe claim proved on the wrong side of the pi bracket", async () => {
    const base = {
      a: { value: "1", unit: "m3/s" },
      b: { value: "1", unit: "m" },
      comparator: "le" as const,
    };
    // 4/pi is about 1.2732395: above 1,2732395 m/s, so the requirement fails.
    const lower = await checkWithLean({
      ...base,
      method: "pipeLower",
      expected: "holds",
      bound: { value: "1,2732395", unit: "m/s" },
      certificate: { lhs: "904000000", rhs: "904000045" },
    });
    expect(lower.status).toBe("rejected");
    // Below 1,27326 m/s holds: the upper velocity must not be used to refute it.
    const upper = await checkWithLean({
      ...base,
      method: "pipeUpper",
      expected: "fails",
      bound: { value: "1,27326", unit: "m/s" },
      certificate: { lhs: "21200000", rhs: "21199779" },
    });
    expect(upper.status).toBe("rejected");
  });

  it("rejects a displayed value that is not the certificate", async () => {
    const input = await leanInput(duct("0.20"));
    const shown = { value: { num: "26", den: "9" }, bound: { num: "3", den: "1" } };
    expect((await checkWithLean({ ...input, shown })).reason).toBe("value_mismatch");
  });

  it("scans #eval and #exit, and lets Lean write only in its own directory", async () => {
    expect(forbiddenTokens("#eval IO.println 1")).toEqual(["#eval"]);
    expect(forbiddenTokens("#exit")).toEqual(["#exit"]);
    if (networkDenied) {
      const target = join(tmpdir(), `axiomrivet-write-${process.pid}`);
      const run = await runSandboxed("/usr/bin/touch", [target], {
        timeoutMs: 5000,
        maxOutputBytes: 4096,
        env: {},
        writable: [],
      });
      // macOS refuses the write; bubblewrap lets it land in a private /tmp that vanishes with it.
      if (SANDBOX?.kind === "bwrap") expect(existsSync(target)).toBe(false);
      else expect(run.code).not.toBe(0);
    }
  });

  it("gives proof_unavailable, never a result, when lean is not on PATH", async () => {
    const result = await checkWithLean(await leanInput(duct("0.20")), { path: "/usr/bin:/bin" });
    console.info(`lean removed from PATH: ${result.status} (${result.reason})`);
    expect(result.status).toBe("proof_unavailable");
    expect(result.reason).toBe("toolchain_missing");
  });

  it("gives proof_unavailable on a timeout", async () => {
    const result = await checkWithLean(await leanInput(duct("0.20")), { timeoutMs: 1 });
    expect(result.status).toBe("proof_unavailable");
  });

  it("never writes injected text or oversized integers into the generated module", async () => {
    const input = await leanInput(duct("0.20"));
    const injected: LeanInput[] = [
      { ...input, a: { value: "2000\ntheorem x : False := by sorry", unit: "m3/h" } },
      { ...input, a: { value: "2000", unit: "m3/h } theorem x : False := sorry --" } },
      { ...input, certificate: { lhs: "25 + 0", rhs: "27" } },
      { ...input, certificate: { lhs: "9".repeat(MAX_CERTIFICATE_DIGITS + 1), rhs: "27" } },
    ];
    for (const bad of injected) {
      expect(generateData(bad)).toBeNull();
      const result = await checkWithLean(bad);
      expect(result.status).toBe("proof_unavailable");
      expect(result.reason).toBe("unsupported_input");
    }
  });
});

describe("rule amendments of step 31 in Lean", () => {
  const tolerated = (tolerance: string): EngineRequest => ({
    rule: "duct_air_velocity_max",
    inputs: { flow: { value: "2 160,2", unit: "m3/h" }, area: { value: "0,20", unit: "m2" } },
    requirement: {
      comparator: "le",
      threshold: { value: "3", unit: "m/s" },
      tolerance: { value: tolerance, unit: "m/s" },
    },
  });

  it("proves 2 160,2 m3/h in 0,20 m2 at most 3 m/s with a tolerance of 0,01 m/s", async () => {
    const result = await checkWithLean(await leanInput(tolerated("0,01")));
    expect([result.status, result.reason]).toEqual(["proved", null]);
    expect(result.data).toContain("tol := { num := 1, scale := 2, unit := .m_s }");
    expect(result.data).toContain("a := { num := 21602, scale := 1, unit := .m3_h }");
  });

  it("refutes the same flow with a tolerance of zero", async () => {
    expect((await checkWithLean(await leanInput(tolerated("0")))).status).toBe("refuted");
  });

  it("rejects a certificate on an effective bound that does not match threshold and tolerance", async () => {
    // The engine's certificate and display for a tolerance of 0,02 m/s, given to Lean with the
    // tolerance of 0,01 m/s: the display is consistent, so only Lean's own recomputation of the
    // effective bound can refuse it.
    const wider = await leanInput(tolerated("0,02"));
    const altered = { ...wider, tolerance: { value: "0,01", unit: "m/s" } };
    const result = await checkWithLean(altered);
    expect([result.status, result.reason]).toEqual(["rejected", "not_proved"]);
    const shownless = await checkWithLean({ ...altered, shown: undefined });
    expect([shownless.status, shownless.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("proves a minimum air velocity, a sound level and a grouped value", async () => {
    const requests: EngineRequest[] = [
      {
        rule: "duct_air_velocity_max",
        inputs: { flow: { value: "2 000", unit: "m3/h" }, area: { value: "0,20", unit: "m2" } },
        requirement: { comparator: "ge", threshold: { value: "1", unit: "m/s" } },
      },
      {
        rule: "threshold",
        inputs: { value: { value: "30", unit: "dB(A)" } },
        requirement: { comparator: "le", threshold: { value: "35", unit: "dB(A)" } },
      },
      {
        rule: "threshold",
        inputs: { value: { value: "2 000", unit: "m3/h" } },
        requirement: { comparator: "le", threshold: { value: "3 000", unit: "m3/h" } },
      },
    ];
    for (const request of requests)
      expect((await checkWithLean(await leanInput(request))).status).toBe("proved");
  });

  it("proves electrical thresholds across prefixes, and refutes one below its minimum (R49)", async () => {
    const proved: EngineRequest[] = [
      {
        rule: "threshold",
        inputs: { value: { value: "10 000", unit: "A" } },
        requirement: { comparator: "ge", threshold: { value: "10", unit: "kA" } },
      },
      {
        rule: "threshold",
        inputs: { value: { value: "30", unit: "mA" } },
        requirement: { comparator: "le", threshold: { value: "0,03", unit: "A" } },
      },
      {
        rule: "threshold",
        inputs: { value: { value: "630", unit: "kVA" } },
        requirement: { comparator: "le", threshold: { value: "800 000", unit: "VA" } },
      },
      {
        rule: "threshold",
        inputs: { value: { value: "0,4", unit: "kV" } },
        requirement: { comparator: "ge", threshold: { value: "400", unit: "V" } },
      },
      {
        rule: "threshold",
        inputs: { value: { value: "500", unit: "lux" } },
        requirement: { comparator: "ge", threshold: { value: "300", unit: "lx" } },
      },
    ];
    for (const request of proved)
      expect(
        (await checkWithLean(await leanInput(request))).status,
        request.inputs.value?.unit,
      ).toBe("proved");
    const below: EngineRequest = {
      rule: "threshold",
      inputs: { value: { value: "6", unit: "kA" } },
      requirement: { comparator: "ge", threshold: { value: "10", unit: "kA" } },
    };
    expect((await checkWithLean(await leanInput(below))).status).toBe("refuted");
  }, 120_000);

  it("proves and refutes a power balance, and rejects a forged power factor (R50)", async () => {
    const board = (transformer: string): EngineRequest => ({
      rule: "power_balance",
      inputs: {
        "source.1": { value: transformer, unit: "kVA" },
        "consumer.1.power": { value: "200", unit: "kW" },
        "consumer.1.utilisation": { value: "0,8", unit: "1" },
        "consumer.1.simultaneity": { value: "0,9", unit: "1" },
        "consumer.2.power": { value: "150", unit: "kW" },
        "consumer.2.utilisation": { value: "1", unit: "1" },
        "consumer.2.simultaneity": { value: "0,6", unit: "1" },
        power_factor: { value: "0,8", unit: "1" },
      },
      requirement: { comparator: "ge", threshold: { value: "20", unit: "%" } },
    });
    expect((await checkWithLean(await leanInput(board("400")))).status).toBe("proved");
    const short = await leanInput(board("315"));
    expect((await checkWithLean(short)).status).toBe("refuted");
    // The same certificate with a power factor of 1 does not match what Lean recomputes.
    const forged = { ...short, ins: [{ value: "1", unit: "1" }] };
    expect((await checkWithLean(forged)).status).toBe("rejected");
  }, 120_000);

  it("proves a power balance of 100 consumers, the most a list holds (R50)", async () => {
    const inputs: EngineRequest["inputs"] = {
      "source.1": { value: "1000", unit: "kVA" },
      "source.2": { value: "630", unit: "kVA" },
      power_factor: { value: "0,85", unit: "1" },
    };
    for (let i = 1; i <= 100; i++) {
      inputs[`consumer.${i}.power`] = { value: `${(i % 17) + 3},${i % 10}`, unit: "kW" };
      inputs[`consumer.${i}.utilisation`] = { value: "0,8", unit: "1" };
      inputs[`consumer.${i}.simultaneity`] = { value: `0,${(i % 9) + 1}`, unit: "1" };
    }
    const request: EngineRequest = {
      rule: "power_balance",
      inputs,
      requirement: { comparator: "ge", threshold: { value: "20", unit: "%" } },
    };
    const outcome = await checkWithLean(await leanInput(request));
    expect(outcome.status).toBe("proved");
  }, 120_000);

  it("proves and refutes the cable sizing chain, and rejects a forged device factor (R51)", async () => {
    const circuit = (tabulated: string, factor?: string): EngineRequest => ({
      rule: "permissible_current_vs_device",
      inputs: {
        tabulated_current: { value: tabulated, unit: "A" },
        "correction.1": { value: "0,91", unit: "1" },
        "correction.2": { value: "0,8", unit: "1" },
        device_rating: { value: "63", unit: "A" },
        ...(factor && { device_factor: { value: factor, unit: "1" } }),
      },
      requirement: { comparator: "ge", threshold: { value: "0", unit: "A" } },
    });
    expect((await checkWithLean(await leanInput(circuit("100")))).status).toBe("proved");
    expect((await checkWithLean(await leanInput(circuit("80")))).status).toBe("refuted");
    const fuse = await leanInput(circuit("100", "1,2"));
    expect((await checkWithLean(fuse)).status).toBe("refuted");
    // The same certificate with the device factor dropped does not match what Lean recomputes.
    const forged = { ...fuse, ins: fuse.ins?.slice(0, 2) };
    expect((await checkWithLean(forged)).status).toBe("rejected");
    // A correction factor in amperes is not a correction factor.
    const amps = await leanInput(circuit("100"));
    const wrong = {
      ...amps,
      xs: [{ kind: "q" as const, x: { value: "0,91", unit: "A" } }, ...(amps.xs ?? []).slice(1)],
    };
    expect((await checkWithLean(wrong)).status).toBe("rejected");
    const device = await leanInput({
      rule: "device_rating_vs_design_current",
      inputs: {
        device_rating: { value: "63", unit: "A" },
        design_current: { value: "52", unit: "A" },
      },
      requirement: { comparator: "ge", threshold: { value: "20", unit: "%" } },
    });
    expect((await checkWithLean(device)).status).toBe("proved");
  }, 120_000);

  it("proves a voltage drop decided by squaring, the sine derived from the cosine (R52)", async () => {
    const feeder = (cos: string, threshold = "1,7"): EngineRequest => ({
      rule: "voltage_drop",
      inputs: {
        phase_factor: { value: "1", unit: "1" },
        current: { value: "100", unit: "A" },
        length: { value: "50", unit: "m" },
        cross_section: { value: "25", unit: "mm2" },
        resistivity: { value: "0,0225", unit: "ohm.mm2/m" },
        reactance: { value: "0,08", unit: "m\u03a9/m" },
        power_factor: { value: cos, unit: "1" },
        phase_to_neutral_voltage: { value: "230", unit: "V" },
      },
      requirement: { comparator: "le", threshold: { value: threshold, unit: "%" } },
    });
    // 3,84 V between phase and neutral, 1,6696 % of 230 V against 1,7 %.
    const derived = await leanInput(feeder("0,8"));
    expect(derived.method).toBe("voltageDropDerived");
    expect(derived.ins?.[7]).toEqual({ value: "0,600000000000", unit: "1" });
    expect(derived.ins?.[8]).toEqual({ value: "230", unit: "V" });
    expect((await checkWithLean(derived)).status).toBe("proved");
    // cos 0,85: 1,7547 % against 1,7 %, refuted; the shown drop uses the sine rounded up.
    const irrational = await leanInput(feeder("0,85"));
    expect(irrational.ins?.[7]).toEqual({ value: "0,526782687643", unit: "1" });
    expect((await checkWithLean(irrational)).status).toBe("refuted");
    // A sine one digit too high or too low is no rounded-up sine; a sine untied to the cosine
    // (0,1 with cos 0,8) is refused too.
    const forge = (input: LeanInput, value: string) => ({
      ...input,
      ins: input.ins?.map((q, i) => (i === 7 ? { value, unit: "1" } : q)),
    });
    for (const value of ["0,526782687644", "0,526782687642"]) {
      expect((await checkWithLean(forge(irrational, value))).status).toBe("rejected");
    }
    expect((await checkWithLean(forge(derived, "0,1"))).status).toBe("rejected");
    // The method that took a stated sine is gone: nothing is proved through it.
    expect(
      (await checkWithLean({ ...derived, method: "voltageDrop" as LeanInput["method"] })).status,
    ).toBe("proof_unavailable");
  }, 120_000);

  it("proves a three-phase drop between phases with the root of three (R52, version 2)", async () => {
    const between = (threshold: string, factor = "1"): EngineRequest => ({
      rule: "voltage_drop",
      inputs: {
        phase_factor: { value: factor, unit: "1" },
        current: { value: "100", unit: "A" },
        length: { value: "50", unit: "m" },
        cross_section: { value: "25", unit: "mm2" },
        resistivity: { value: "0,0225", unit: "ohm.mm2/m" },
        reactance: { value: "0,08", unit: "mohm/m" },
        power_factor: { value: "0,8", unit: "1" },
        line_voltage: { value: "400", unit: "V" },
      },
      requirement: { comparator: "le", threshold: { value: threshold, unit: "%" } },
    });
    // sqrt(3) x 3,84 V = 6,6511 V, 1,6628 % of 400 V: satisfied at 1,67 %, violated at 1,66 %.
    const held = await leanInput(between("1,67"));
    expect(held.method).toBe("voltageDropLine");
    expect((await checkWithLean(held)).status).toBe("proved");
    const failed = await leanInput(between("1,66"));
    expect((await checkWithLean(failed)).status).toBe("refuted");
    // What version 1 proved at 1 % (0,96 %) is now refuted.
    expect((await checkWithLean(await leanInput(between("1")))).status).toBe("refuted");
    // Without the root of three the certificate is another one: the forged method is rejected,
    // and so is the root of three claimed on a certificate computed without it.
    expect((await checkWithLean({ ...held, method: "voltageDropDerived" })).status).toBe(
      "rejected",
    );
    // A single-phase circuit between two phases takes no root: 7,68 V, 1,92 % of 400 V exactly.
    const single = await leanInput(between("1,92", "2"));
    expect(single.method).toBe("voltageDropDerived");
    expect((await checkWithLean(single)).status).toBe("proved");
    expect((await checkWithLean({ ...single, method: "voltageDropLine" })).status).toBe("rejected");
  }, 180_000);

  it("converts the decapascal, the hectopascal and the millimetre of water column", async () => {
    const supply = (value: string, unit: string): EngineRequest => ({
      rule: "water_supply_vs_demand",
      inputs: {
        supply_pressure: { value, unit },
        demand_pressure: { value: "300", unit: "Pa" },
      },
      requirement: { comparator: "ge", threshold: { value: "0", unit: "Pa" } },
    });
    // 30 daPa and 3 hPa are 300 Pa; 31 mmCE is 304,00615 Pa, 30 mmCE 294,1995 Pa.
    for (const [value, unit, status] of [
      ["30", "daPa", "proved"],
      ["3", "hPa", "proved"],
      ["31", "mmCE", "proved"],
      ["30", "mm CE", "refuted"],
    ] as const) {
      const input = await leanInput(supply(value, unit));
      expect((await checkWithLean(input)).status, `${value} ${unit}`).toBe(status);
    }
  }, 180_000);

  it("proves a breaking capacity against a short-circuit current recomputed by squares (R53)", async () => {
    const fault = (capacity: string, r = "12", x = "16"): EngineRequest => ({
      rule: "breaking_capacity_vs_impedance",
      inputs: {
        breaking_capacity: { value: capacity, unit: "kA" },
        voltage: { value: "230", unit: "V" },
        "factor.1": { value: "1,05", unit: "1" },
        loop_resistance: { value: r, unit: "mohm" },
        loop_reactance: { value: x, unit: "m\u03a9" },
      },
      requirement: { comparator: "ge", threshold: { value: "0", unit: "A" } },
    });
    // Ik = 241,5 V / 20 mohm = 12 075 A.
    const held = await leanInput(fault("15"));
    expect(held.method).toBe("shortCircuit");
    expect(held.ins?.[4]).toEqual({ value: "12075,000000000000", unit: "A" });
    expect((await checkWithLean(held)).status).toBe("proved");
    expect((await checkWithLean(await leanInput(fault("10")))).status).toBe("refuted");
    // An irrational impedance: the current shown is rounded up, and one unit off is rejected.
    const irrational = await leanInput(fault("20", "10", "10"));
    expect((await checkWithLean(irrational)).status).toBe("proved");
    const shown = irrational.ins?.[4];
    if (!shown) throw new Error("no current");
    const [int, frac = ""] = shown.value.split(",");
    const lower = (BigInt(`${int}${frac}`) - 1n).toString();
    const forged = {
      ...irrational,
      ins: irrational.ins?.map((q, i) =>
        i === 4 ? { value: `${lower.slice(0, -12)},${lower.slice(-12)}`, unit: "A" } : q,
      ),
    };
    expect((await checkWithLean(forged)).status).toBe("rejected");
    // A factor dropped does not match the certificate.
    expect((await checkWithLean({ ...held, xs: [] })).status).toBe("rejected");
    // The stated current: the first link's method, a current covering another.
    const stated = await leanInput({
      rule: "breaking_capacity_vs_short_circuit",
      inputs: {
        breaking_capacity: { value: "15", unit: "kA" },
        short_circuit_current: { value: "12", unit: "kA" },
      },
      requirement: { comparator: "ge", threshold: { value: "0", unit: "kA" } },
    });
    expect((await checkWithLean(stated)).status).toBe("proved");
  }, 120_000);

  it("refuses a minimum shown to hold on the upper pipe velocity, and a tolerance of another dimension", async () => {
    const input = await leanInput(tolerated("0,01"));
    const pressure = await checkWithLean({ ...input, tolerance: { value: "0,01", unit: "Pa" } });
    expect([pressure.status, pressure.reason]).toEqual(["rejected", "not_proved"]);
    const pipe = await checkWithLean({
      method: "pipeUpper",
      expected: "holds",
      a: { value: "10", unit: "l/s" },
      b: { value: "10", unit: "cm" },
      bound: { value: "1", unit: "m/s" },
      comparator: "ge",
      certificate: { lhs: "424", rhs: "333" },
    });
    expect([pipe.status, pipe.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("writes no grouping separator and no malformed grouping into the generated module", async () => {
    const input = await leanInput(tolerated("0,01"));
    expect(generateData({ ...input, a: { value: "2 00", unit: "m3/h" } })).toBeNull();
    expect(generateData({ ...input, tolerance: { value: "0,0 1", unit: "m/s" } })).toBeNull();
    expect(generateData(input)).not.toMatch(/\d[   ]\d/);
  });
});
