// 0.9: how a stored check's snapshot becomes the engine's request, and what the screens list for
// each rule. The database decides which names a rule reads (public.rule_inputs,
// public.rule_list_inputs); this file keeps the TypeScript side in step with it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import {
  ENGINE_RULES,
  engineRuleOf,
  FIXED_INPUTS,
  INPUT_NAMES,
  inputLabel,
  isSmokeRule,
  LIST_INPUTS,
  MAX_CLASS_COMPONENTS,
  parseInputName,
  RULE_GROUPS,
  RULES,
  ruleInputs,
} from "@/lib/checks/rules";
import { engineRequest, type Snapshot } from "@/lib/checks/run.server";
import { DB_URL } from "./helpers";

const snapshot = (over: Partial<Snapshot>): Snapshot => ({
  check_id: "00000000-0000-0000-0000-000000000000",
  rule: "threshold",
  requirement: { comparator: "ge", threshold: "10", unit: "%", tolerance: "0" },
  inputs: [],
  ...over,
});

describe("engine request", () => {
  it("runs a smoke control rule as its generic engine rule", () => {
    expect(engineRequest(snapshot({ rule: "smoke_ratio_min" })).rule).toBe("ratio_min");
    expect(engineRequest(snapshot({ rule: "smoke_opening_velocity" })).rule).toBe(
      "duct_air_velocity_max",
    );
    expect(engineRequest(snapshot({ rule: "smoke_class_match" })).rule).toBe(
      "classification_match",
    );
    expect(engineRequest(snapshot({ rule: "sum_balance" })).rule).toBe("sum_balance");
  });

  it("passes list items by name and keeps the threshold and tolerance", () => {
    const request = engineRequest(
      snapshot({
        rule: "supply_extract_overpressure",
        inputs: [
          { id: "a", name: "supply.1", value: "1100", unit: "m3/h" },
          { id: "b", name: "extract.1", value: "1000", unit: "m3/h" },
        ],
      }),
    );
    expect(request.inputs).toEqual({
      "supply.1": { value: "1100", unit: "m3/h" },
      "extract.1": { value: "1000", unit: "m3/h" },
    });
    expect(request.requirement).toEqual({
      comparator: "ge",
      threshold: { value: "10", unit: "%" },
      tolerance: { value: "0", unit: "%" },
    });
    expect(request.stated_class).toBeUndefined();
  });

  it("reads a class from the requirement and the stated class from the labels, in item order", () => {
    const request = engineRequest(
      snapshot({
        rule: "classification_match",
        requirement: {
          comparator: null,
          threshold: null,
          unit: null,
          class: {
            required: ["F300", "60"],
            scales: [
              ["F200", "F300"],
              ["30", "60"],
            ],
          },
        },
        inputs: [
          { id: "b", name: "stated_class.2", label: "60" },
          { id: "a", name: "stated_class.1", label: "F300" },
        ],
      }),
    );
    expect(request).toEqual({
      rule: "classification_match",
      inputs: {},
      requirement: {
        comparator: "ge",
        required_class: ["F300", "60"],
        scales: [
          ["F200", "F300"],
          ["30", "60"],
        ],
        scales_validated: true,
      },
      stated_class: ["F300", "60"],
    });
  });
});

describe("rules as the screens list them", () => {
  it("accepts as many class components as the engine compares", () => {
    const kinds = readFileSync(
      fileURLToPath(new URL("../../engine/src/kinds.rs", import.meta.url)),
      "utf8",
    );
    expect(kinds).toContain(`pub const MAX_CLASS_COMPONENTS: usize = ${MAX_CLASS_COMPONENTS};`);
  });

  it("groups every rule once, and every engine rule is reachable", () => {
    const grouped = Object.values(RULE_GROUPS).flat();
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual([...RULES].sort());
    expect(new Set(RULES.map(engineRuleOf))).toEqual(new Set(ENGINE_RULES));
    expect(RULE_GROUPS.smoke_control.every(isSmokeRule)).toBe(true);
    expect([...RULE_GROUPS.general, ...RULE_GROUPS.hvac].some(isSmokeRule)).toBe(false);
  });

  it("has a label for every input name, list prefix and field, in both languages", () => {
    const names = new Set<string>();
    for (const rule of RULES) {
      const { required, optional, lists } = ruleInputs(rule);
      for (const n of [...required, ...optional]) names.add(n);
      for (const { prefix, fields } of lists) for (const n of [prefix, ...fields]) names.add(n);
    }
    for (const n of names) expect(INPUT_NAMES).toContain(n);
    for (const locale of ["en", "fr"] as const)
      for (const n of INPUT_NAMES)
        expect(translate(locale, `checks.inputs.${n}`)).not.toBe(`checks.inputs.${n}`);
  });

  it("reads a list item name back and labels it", () => {
    expect(parseInputName("section.2.length")).toEqual({
      base: "section",
      item: 2,
      field: "length",
    });
    expect(parseInputName("flow")).toEqual({ base: "flow", item: null, field: null });
    const fr = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate("fr", key, vars);
    expect(inputLabel(fr, "section.2.length")).toBe("Tronçon 2 · Longueur");
    expect(inputLabel(fr, "supply.3")).toBe("Débit soufflé 3");
  });

  // The database is authoritative: each rule's required, optional and list inputs there are the
  // ones the screens offer and Lean reads.
  it("matches the database's input lists for every rule", () => {
    const rows = execFileSync(
      "psql",
      [
        DB_URL,
        "-Atc",
        `select r::text || '|' || array_to_string(public.rule_inputs(r), ',') || '|'
           || array_to_string(public.rule_optional_inputs(r), ',') || '|'
           || array_to_string(public.rule_list_inputs(r), ',')
         from unnest(enum_range(null::public.check_rule)) r`,
      ],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n");
    const fromDb = Object.fromEntries(
      rows.map((line) => {
        const [rule = "", required = "", optional = "", lists = ""] = line.split("|");
        return [rule, { required, optional, lists }];
      }),
    );
    expect(Object.keys(fromDb).sort()).toEqual([...RULES].sort());
    for (const rule of RULES) {
      const { required, optional, lists } = ruleInputs(rule);
      expect(fromDb[rule], rule).toEqual({
        required: required.join(","),
        optional: optional.join(","),
        lists: lists
          .flatMap(({ prefix, fields }) =>
            fields.length > 0 ? fields.map((f) => `${prefix}.${f}`) : [prefix],
          )
          .join(","),
      });
      // Lean's fixed inputs are the required and optional ones together.
      const engine = engineRuleOf(rule);
      if (FIXED_INPUTS[engine])
        expect([...(FIXED_INPUTS[engine] ?? [])].sort()).toEqual([...required, ...optional].sort());
      expect((LIST_INPUTS[engine] ?? []).length).toBe(lists.length);
    }
  });
});
