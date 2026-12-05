// R30 (built part, evals/CVCD.md): the audit command of R5b draws the CVCD sample of a fabricated
// project with HVAC and smoke control notes, and judges it against the thresholds written before
// any run. Counts only.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { recordVerdict } from "@/lib/sampled-audit/sampled-audit.server";
import { enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, serviceClient } from "./helpers";

const ROOT = join(import.meta.dirname, "../..");
// A fabricated object label that must never reach the report.
const PLANTED = "Fabricated duct QZ-5521";

/** The operator's command, as `pnpm audit:sample` runs it. */
function auditSample(args: string[]) {
  const run = spawnSync("node_modules/.bin/tsx", ["scripts/audit-sample.ts", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: process.env,
  });
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout;
}

describe("M-CVCD sample (R30)", () => {
  let db: Db;
  let userId: string;
  let projectId: string;
  let start: string;
  let end: string;
  let planted: string;

  beforeAll(async () => {
    start = new Date(Date.now() - 1000).toISOString();
    ({ db, userId } = await newUser());
    const setup = await projectWithAirVelocity(db);
    projectId = setup.projectId;
    const pkg = async (code: string, trade: "hvac" | "smoke_control") =>
      ok(
        await db.rpc("create_work_package", {
          p_project_id: projectId,
          p_code: code,
          p_name: code,
          p_trade: trade,
        }),
      );
    const note = async (workPackageId: string) =>
      ok(
        await db.rpc("create_deliverable", {
          p_project_id: projectId,
          p_title: "Fabricated note",
          p_work_package_id: workPackageId,
        }),
      );
    const [hvac, smoke] = [await pkg("CVC", "hvac"), await pkg("DES", "smoke_control")];
    const run = async (checkId: string) => {
      const outcome = await runCheck(db, serviceClient(), userId, checkId);
      if (!outcome.ok) throw new Error(outcome.message);
    };

    // HVAC: two duct velocities that find no gap (one a planted miss) and one that finds a gap.
    const ventilation = await note(hvac);
    for (const [label, area] of [
      ["Fabricated duct A", "0,50"],
      [PLANTED, "0,50"],
      ["Fabricated duct C", "0,10"],
    ] as const) {
      const checkId = ok(
        await db.rpc("create_check", {
          p_deliverable_id: ventilation,
          p_requirement_id: setup.requirementId,
          p_rule: "duct_air_velocity_max",
          p_object_label: label,
        }),
      );
      await enterValidated(db, checkId, "flow", "2000", "m3/h");
      await enterValidated(db, checkId, "area", area, "m2");
      await run(checkId);
      if (label === PLANTED)
        planted = ok(
          await db.from("check_result").select("id").eq("check_id", checkId).single(),
        ).id;
    }

    // Smoke control: an extraction flow above its fabricated requirement, never shown.
    const fragment = ok(
      await db.from("fragment").select("id, text").eq("project_id", projectId).limit(1).single(),
    );
    const passage = fragment.text.slice(0, 30);
    const proposed = ok(
      await db.rpc("propose_requirement", {
        p_fragment_id: fragment.id,
        p_text: "Fabricated smoke extraction requirement",
        p_passage: passage,
        p_origin: "human",
      }),
    );
    ok(
      await db.rpc("decide_requirement", {
        p_revises_id: proposed,
        p_status: "validated",
        p_text: "Fabricated smoke extraction requirement",
        p_passage: passage,
        p_quantity_kind: "volume_flow",
        p_comparator: "ge",
        p_threshold: "9000",
        p_unit: "m3/h",
      }),
    );
    const { requirement_id } = ok(
      await db.from("requirement_version").select("requirement_id").eq("id", proposed).single(),
    );
    const smokeCheck = ok(
      await db.rpc("create_check", {
        p_deliverable_id: await note(smoke),
        p_requirement_id: requirement_id,
        p_rule: "smoke_threshold",
        p_object_label: "Fabricated smoke zone Z1",
      }),
    );
    await enterValidated(db, smokeCheck, "value", "9800", "m3/h");
    await run(smokeCheck);
    end = new Date(Date.now() + 60_000).toISOString();
  }, 240_000);

  it("draws the CVCD sample with the command and judges it against the thresholds", async () => {
    const drawn = auditSample([
      "--project",
      projectId,
      "--from",
      start,
      "--to",
      end,
      "--sizes",
      '{"no_gap": 5, "finding": 5}',
      "--cvcd",
    ]);
    const auditId = /^campaign ([0-9a-f-]{36})$/m.exec(drawn)?.[1] ?? "";
    expect(auditId).not.toBe("");
    const items = ok(await db.from("sampled_audit_item").select("*").eq("audit_id", auditId));
    const keys = (stratum: string) =>
      items.filter((i) => i.stratum === stratum).map((i) => i.subject_key);
    // The CVCD results that found no gap are drawn, the smoke control one not shown included.
    expect(keys("no_gap").sort()).toEqual([
      "duct_air_velocity_max",
      "duct_air_velocity_max",
      "smoke_threshold",
    ]);
    expect(keys("finding")).toContain("duct_air_velocity_max");
    // The campaign is not restricted: the requirement proposals are drawn, but not printed.
    expect(keys("finding")).toContain("requirement_proposal");
    expect(drawn).not.toContain("requirement_proposal");
    expect(drawn).toContain("| rule smoke_threshold v2 | no_gap | 1 | 1 | 0 |");
    expect(drawn).toContain("| rule smoke_threshold v2 | no_gap | incomplete |");

    // The reviewer's verdicts: the planted duct miss and the smoke control item missed, everything
    // else agreed.
    for (const item of items) {
      const missed = item.result_id === planted || item.subject_key === "smoke_threshold";
      expect(await recordVerdict(db, item.id, missed ? "missed" : "agreed")).toEqual({ ok: true });
    }
    const report = auditSample(["--report", auditId, "--cvcd"]);
    // By hand: duct no_gap 1 missed of 2 and finding 0 wrong of 1 are too few to judge a rate;
    // smoke no_gap 1 missed is not met at any count (fire safety).
    expect(report).toContain("| rule duct_air_velocity_max v2 | no_gap | too few |");
    expect(report).toContain("| rule smoke_threshold v2 | no_gap | not met |");
    expect(report).toContain("| rule duct_air_velocity_max v2 | finding | too few |");
    // Counts only: no object label, no passage.
    expect(report).not.toContain("Fabricated");
  });
});
