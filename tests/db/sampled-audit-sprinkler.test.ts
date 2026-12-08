// R70 (built part, evals/SPRINKLER.md): the audit command of R5b draws the sprinkler sample of a
// fabricated project and judges it against the thresholds written before any run. The sample is
// cut by the trade of the result's work package in the database: a `threshold` check of the
// low-current package is in the M-CFA sample, never in M-sprinkler's, and the other way round.
// Fabricated checks only; no real note and no figure of M-sprinkler exists.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { recordVerdict } from "@/lib/sampled-audit/sampled-audit.server";
import { enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, serviceClient } from "./helpers";

const ROOT = join(import.meta.dirname, "../..");

function auditSample(args: string[]) {
  const run = spawnSync("node_modules/.bin/tsx", ["scripts/audit-sample.ts", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: process.env,
  });
  return run;
}
const stdout = (args: string[]) => {
  const run = auditSample(args);
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout;
};

describe("M-sprinkler sample (R70)", () => {
  let db: Db;
  let userId: string;
  let projectId: string;
  let start: string;
  let end: string;
  const sprinklerResults = new Set<string>();

  beforeAll(async () => {
    start = new Date(Date.now() - 1000).toISOString();
    ({ db, userId } = await newUser());
    const setup = await projectWithAirVelocity(db);
    projectId = setup.projectId;
    const pkg = async (code: string, trade: "low_current" | "sprinkler") =>
      ok(
        await db.rpc("create_work_package", {
          p_project_id: projectId,
          p_code: code,
          p_name: code,
          p_trade: trade,
        }),
      );
    const [spk, cfa] = [await pkg("SPK", "sprinkler"), await pkg("CFA", "low_current")];
    const fragment = ok(
      await db.from("fragment").select("id, text").eq("project_id", projectId).limit(1).single(),
    );
    const passage = fragment.text.slice(0, 30);
    const requirement = async (kind: "length" | "illuminance", threshold: string, unit: string) => {
      const proposed = ok(
        await db.rpc("propose_requirement", {
          p_fragment_id: fragment.id,
          p_text: "Fabricated requirement",
          p_passage: passage,
          p_origin: "human",
        }),
      );
      ok(
        await db.rpc("decide_requirement", {
          p_revises_id: proposed,
          p_status: "validated",
          p_text: "Fabricated requirement",
          p_passage: passage,
          p_quantity_kind: kind,
          p_comparator: "ge",
          p_threshold: threshold,
          p_unit: unit,
        }),
      );
      return ok(
        await db.from("requirement_version").select("requirement_id").eq("id", proposed).single(),
      ).requirement_id;
    };
    const thresholdCheck = async (
      workPackageId: string,
      requirementId: string,
      value: string,
      unit: string,
    ) => {
      const deliverable = ok(
        await db.rpc("create_deliverable", {
          p_project_id: projectId,
          p_title: "Fabricated note",
          p_work_package_id: workPackageId,
        }),
      );
      const checkId = ok(
        await db.rpc("create_check", {
          p_deliverable_id: deliverable,
          p_requirement_id: requirementId,
          p_rule: "threshold",
          p_object_label: "Fabricated object",
        }),
      );
      await enterValidated(db, checkId, "value", value, unit);
      const outcome = await runCheck(db, serviceClient(), userId, checkId);
      if (!outcome.ok) throw new Error(outcome.message);
      return ok(await db.from("check_result").select("id").eq("check_id", checkId).single()).id;
    };
    // Sprinkler: a fabricated length of at least 100 m, two values that find no gap and one that
    // finds one.
    const length = await requirement("length", "100", "m");
    for (const value of ["120", "150", "80"])
      sprinklerResults.add(await thresholdCheck(spk, length, value, "m"));
    // Low-current: the same rule on another length, which finds no gap.
    await thresholdCheck(cfa, await requirement("length", "50", "m"), "60", "m");
    end = new Date(Date.now() + 60_000).toISOString();
  }, 240_000);

  it("draws the sprinkler sample and judges it, apart from the low-current one", async () => {
    const drawn = stdout([
      "--project",
      projectId,
      "--from",
      start,
      "--to",
      end,
      "--sizes",
      '{"no_gap": 5, "finding": 5}',
      "--sprinkler",
    ]);
    const auditId = /^campaign ([0-9a-f-]{36})$/m.exec(drawn)?.[1] ?? "";
    expect(auditId).not.toBe("");
    expect(drawn).toContain("M-sprinkler (R70): the results of the sprinkler work packages");
    // Population, drawn, reviewed: the sprinkler results only (the low-current one is left out).
    expect(drawn).toContain("| rule fire_safety_threshold v2 | no_gap | 2 | 2 | 0 |");
    expect(drawn).toContain("| rule fire_safety_threshold v2 | finding | 1 | 1 | 0 |");
    const cfaSample = stdout(["--report", auditId, "--cfa"]);
    expect(cfaSample).toContain("| rule fire_safety_threshold v2 | no_gap | 1 | 1 | 0 |");
    expect(cfaSample).not.toContain("| rule fire_safety_threshold v2 | finding |");

    // The reviewer: one sprinkler no-gap result missed, everything else agreed.
    const items = ok(await db.from("sampled_audit_item").select("*").eq("audit_id", auditId));
    const missed = items.find((i) => sprinklerResults.has(i.result_id) && i.stratum === "no_gap");
    for (const item of items)
      expect(await recordVerdict(db, item.id, item === missed ? "missed" : "agreed")).toEqual({
        ok: true,
      });
    const report = stdout(["--report", auditId, "--sprinkler"]);
    // By hand: `threshold` carries a sprinkler length, judged at zero misses: 1 missed of 2 is not
    // met at any count; the finding, 0 wrong of 1, is too few for a rate.
    expect(report).toContain("| rule fire_safety_threshold v2 | no_gap | not met |");
    expect(report).toContain("| rule fire_safety_threshold v2 | finding | too few |");
    // The low-current sample holds no missed item: its no-gap result was agreed. M-CFA judges
    // `threshold` at zero misses too, so one agreed item is still too few.
    expect(stdout(["--report", auditId, "--cfa"])).toContain(
      "| rule fire_safety_threshold v2 | no_gap | too few |",
    );
    expect(report).not.toContain("Fabricated");
    // One measurement at a time.
    expect(auditSample(["--report", auditId, "--cfa", "--sprinkler"]).status).toBe(2);
    expect(auditSample(["--report", auditId, "--cvcd", "--sprinkler"]).status).toBe(2);
  });

  it("refuses the trade report without the audit role or without a trade", async () => {
    const other = await newUser();
    const audit = ok(
      await db.from("sampled_audit").select("id").eq("project_id", projectId).limit(1).single(),
    );
    const refused = await other.db.rpc("sampled_audit_report_by_trade", {
      p_audit_id: audit.id,
      p_trades: ["sprinkler"],
    });
    expect(refused.error?.code).toBe("42501");
    const empty = await db.rpc("sampled_audit_report_by_trade", {
      p_audit_id: audit.id,
      p_trades: [],
    });
    expect(empty.error?.code).toBe("22023");
  });
});
