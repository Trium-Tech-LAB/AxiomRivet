import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  printedAxioms,
  readManifest,
  runTemplate,
} from "@/lib/checks/lean.server";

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
      [
        "Check/Rules.lean",
        "CheckData.lean",
        "templates/Holds.lean",
        "templates/Refutes.lean",
      ].sort(),
    );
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
    const result = await checkWithLean(altered);
    console.info(`altered certificate: ${result.status} (${result.reason})`);
    expect(result.status).toBe("rejected");
    expect(result.reason).toBe("not_proved");
  });

  it("detects a sorry planted in a copy of the template, even with a matching manifest", async () => {
    const dir = tamperedCopy((t) =>
      t.replace(
        "requirement_holds : CheckData.problem.holds = true := by decide",
        "requirement_holds : CheckData.problem.holds = true := by sorry",
      ),
    );
    expect(readFileSync(join(dir, "templates/Holds.lean"), "utf8")).toContain("by sorry");
    // An attacker who also rewrites the pinned digests: the forbidden-token scan still refuses.
    const { createHash } = await import("node:crypto");
    const manifest = readManifest(dir);
    manifest["templates/Holds.lean"] = createHash("sha256")
      .update(readFileSync(join(dir, "templates/Holds.lean"), "utf8"))
      .digest("hex");
    const scanned = await checkWithLean(await leanInput(duct("0.18")), { dir, manifest });
    console.info(`planted sorry: ${scanned.status} (${scanned.reason})`);
    expect(scanned.status).toBe("rejected");
    expect(scanned.reason).toBe("forbidden_token");
    // Without the manifest rewrite, the digest check refuses first.
    const pinned = await checkWithLean(await leanInput(duct("0.18")), { dir });
    expect(pinned.reason).toBe("template_tampered");
    // And the axiom check alone would catch it: Lean prints sorryAx for that theorem.
    expect(forbiddenTokens(readFileSync(join(dir, "templates/Holds.lean"), "utf8"))).toContain(
      "sorry",
    );
    const data = generateData(await leanInput(duct("0.18")));
    const prefix = await leanPrefix();
    if (!data || !prefix) throw new Error("no data or no toolchain");
    const { run: raw } = await runTemplate(dir, prefix, data, "templates/Holds.lean");
    if (!raw) throw new Error("the generated module did not compile");
    const axioms = printedAxioms(raw.stdout, ["certificate_matches", "requirement_holds"]);
    expect(axioms?.requirement_holds).toContain("sorryAx");
    expect(axiomsAllowed(axioms ?? {})).toBe(false);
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
      { ...input, certificate: { lhs: "9".repeat(81), rhs: "27" } },
    ];
    for (const bad of injected) {
      expect(generateData(bad)).toBeNull();
      const result = await checkWithLean(bad);
      expect(result.status).toBe("proof_unavailable");
      expect(result.reason).toBe("unsupported_input");
    }
  });
});
