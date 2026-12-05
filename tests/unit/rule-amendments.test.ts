import { describe, expect, it } from "vitest";
import { runEngine } from "@/lib/checks/engine.server";
import { resultView } from "@/lib/checks/rules";
import type { Database } from "@/lib/database.types";
import { foldUnit, THRESHOLD_PATTERN, UNIT_KINDS } from "@/lib/requirements/values";

// Step 31 (R3) on the TypeScript side: the value pattern agrees with the engine, sound level is a
// quantity kind, and a result of rule version 1 reads as it did.

const WRITTEN = [
  ["2000", true],
  ["2 000", true],
  ["2 000", true],
  ["2 000", true],
  ["12 500,5", true],
  ["123 456 789 012", true],
  ["0,20", true],
  ["2 00", false],
  ["20 00", false],
  ["2000 000", false],
  ["2  000", false],
  ["2_000", false],
  ["2\t000", false],
  ["1 234 567 890 123", false],
  ["1 234,567 8", false],
  ["2 000,", false],
] as const;

describe("values as written", () => {
  it("accepts digits grouped by three and refuses any other grouping", () => {
    for (const [text, ok] of WRITTEN)
      expect([text, THRESHOLD_PATTERN.test(text)]).toEqual([text, ok]);
  });

  it("is read by the engine exactly when the pattern accepts it", async () => {
    for (const [text, ok] of WRITTEN) {
      const outcome = await runEngine({
        rule: "threshold",
        inputs: { value: { value: text, unit: "m3/h" } },
        requirement: { comparator: "le", threshold: { value: "3 000", unit: "m3/h" } },
      });
      expect([text, outcome.reason !== "invalid_value:value"]).toEqual([text, ok]);
    }
  });

  it('gives "2 000" m3/h against at most 3 000 m3/h as satisfied', async () => {
    const outcome = await runEngine({
      rule: "threshold",
      inputs: { value: { value: "2 000", unit: "m3/h" } },
      requirement: { comparator: "le", threshold: { value: "3 000", unit: "m3/h" } },
    });
    expect(outcome.state).toBe("satisfied");
    expect(outcome.rule_version).toBe(2);
  });

  it("knows dB(A) as a sound level, and dB as nothing", () => {
    expect(UNIT_KINDS[foldUnit("dB(A)")]).toBe("sound_level");
    expect(UNIT_KINDS[foldUnit("dB")]).toBeUndefined();
  });
});

type ResultRow = Database["public"]["Views"]["displayed_check_result"]["Row"];

/** A result as rule version 1 stored it: no tolerance in the snapshot, none in the output. */
const VERSION_1: ResultRow = {
  actor_id: "00000000-0000-0000-0000-000000000001",
  assurance: "formal_proof",
  certificate: { comparator: "le", lhs: "25", rhs: "27" },
  check_id: "00000000-0000-0000-0000-000000000002",
  created_at: "2026-12-03T10:00:00.000Z",
  engine_output: {
    rule: "duct_air_velocity_max",
    rule_version: 1,
    state: "satisfied",
    reason: null,
    value: { num: "25", den: "9", decimal: "2.778", unit: "m/s" },
    bound: { num: "3", den: "1", decimal: "3.000", unit: "m/s" },
    interval: null,
    pi_bound: null,
    certificate: { comparator: "le", lhs: "25", rhs: "27" },
  },
  id: "00000000-0000-0000-0000-000000000003",
  input_ids: [],
  project_id: "00000000-0000-0000-0000-000000000004",
  proof: { status: "proved", reason: null, toolchain: "Lean (version 4.36.0, release)" },
  reason: null,
  requirement_version_id: "00000000-0000-0000-0000-000000000005",
  rule: "duct_air_velocity_max",
  rule_version: 1,
  seq: 1,
  snapshot: {
    requirement: { comparator: "le", threshold: "3", unit: "m/s", quantity_kind: "velocity" },
    inputs: [],
  },
  snapshot_digest: "a".repeat(64),
  unit: "m/s",
  value_decimal: "2.778",
  value_den: "9",
  value_num: "25",
  displayed_state: "satisfied",
  indicative: true,
  validation_status: "not_validated",
  displayed_computed_state: null,
  computed_indicative: null,
  is_current: true,
};

describe("a result of rule version 1", () => {
  it("shows the same result as before, with a tolerance of zero and no effective bound", () => {
    expect(resultView(VERSION_1)).toEqual({
      id: VERSION_1.id,
      state: "satisfied",
      indicative: true,
      validationStatus: "not_validated",
      reason: null,
      assurance: "formal_proof",
      valueNum: "25",
      valueDen: "9",
      valueDecimal: "2.778",
      unit: "m/s",
      ruleVersion: 1,
      tolerance: { value: "0", unit: "m/s" },
      effectiveBound: null,
      certificate: { comparator: "le", lhs: "25", rhs: "27" },
      proof: { status: "proved", reason: null, toolchain: "Lean (version 4.36.0, release)" },
      snapshotDigest: "a".repeat(64),
      createdAt: "2026-12-03T10:00:00.000Z",
      computed: null,
      ranks: null,
    });
  });

  it("is computed again under version 2 with zero tolerance to the same state and certificate", async () => {
    const outcome = await runEngine({
      rule: "duct_air_velocity_max",
      inputs: { flow: { value: "2000", unit: "m3/h" }, area: { value: "0,20", unit: "m2" } },
      requirement: { comparator: "le", threshold: { value: "3", unit: "m/s" } },
    });
    expect(outcome.state).toBe(VERSION_1.displayed_state);
    expect(outcome.certificate).toEqual(VERSION_1.certificate);
    expect(outcome.effective_bound).toMatchObject({ num: "3", den: "1" });
  });

  it("shows a version 2 tolerance and its effective bound", () => {
    const view = resultView({
      ...VERSION_1,
      rule_version: 2,
      snapshot: { requirement: { threshold: "3", unit: "m/s", tolerance: "0,01" }, inputs: [] },
      engine_output: {
        effective_bound: { num: "301", den: "100", decimal: "3.010", unit: "m/s" },
      },
    });
    expect(view.tolerance).toEqual({ value: "0,01", unit: "m/s" });
    expect(view.effectiveBound).toEqual({ num: "301", den: "100", decimal: "3.010", unit: "m/s" });
  });

  it("has no tolerance when nothing was computed", () => {
    expect(
      resultView({ ...VERSION_1, displayed_state: "not_applicable", snapshot: null }).tolerance,
    ).toBeNull();
  });
});
