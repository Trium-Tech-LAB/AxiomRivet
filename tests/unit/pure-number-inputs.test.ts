import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PURE_NUMBER_INPUT } from "@/lib/checks/rules";

const root = join(import.meta.dirname, "../..");

/** Every input the engine reads as `Dimension::Ratio`, a list input as `prefix.1.field`. */
function engineRatioInputs(): string[] {
  const names = new Set<string>();
  const dir = join(root, "engine/src");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".rs"))) {
    const text = readFileSync(join(dir, file), "utf8");
    for (const m of text.matchAll(
      /\.(?:read|positive)\(\s*(?:"([a-z_.]+)"|&format!\("([a-z_.{}]+)"\))\s*,\s*Dimension::Ratio\s*\)/g,
    ))
      names.add((m[1] ?? m[2] ?? "").replaceAll("{i}", "1"));
  }
  return [...names].sort();
}

describe("pure number inputs (a value written without a unit in a note)", () => {
  it("are exactly the inputs the engine reads as a pure number", () => {
    const inputs = engineRatioInputs();
    expect(inputs.length).toBeGreaterThanOrEqual(10);
    for (const name of inputs) expect(PURE_NUMBER_INPUT.test(name), name).toBe(true);
    // Every alternative of the pattern names an input the engine reads.
    const alternatives = PURE_NUMBER_INPUT.source
      .slice(2, -2)
      .split(/\|(?![^(]*\))/)
      .map((a) => a.replaceAll("\\.", ".").replaceAll("[1-9][0-9]*", "1"));
    for (const a of alternatives) {
      const expanded = a.includes("(")
        ? (a.match(/\(([^)]*)\)/)?.[1] ?? "").split("|").map((f) => a.replace(/\(.*\)/, f))
        : [a];
      for (const name of expanded) expect(inputs, name).toContain(name);
    }
    // Neither a measured quantity nor a near name.
    for (const name of ["flow", "diameter", "stated", "fitting.0.zeta", "factor", "coefficients"])
      expect(PURE_NUMBER_INPUT.test(name), name).toBe(false);
  });

  it("is the pattern of the database", () => {
    // The latest migration that defines the function is the one in force.
    const dir = join(root, "supabase/migrations");
    const latest = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) =>
        /function public\.pure_number_input_pattern\(\)/.test(readFileSync(join(dir, f), "utf8")),
      )
      .at(-1);
    const sql = readFileSync(join(dir, latest ?? ""), "utf8");
    const body = sql.match(/select ('[^;]*?)\n\$\$;/s)?.[1] ?? "";
    const pattern = [...body.matchAll(/'([^']*)'/g)].map((m) => m[1]).join("");
    expect(pattern).toBe(PURE_NUMBER_INPUT.source);
  });
});
