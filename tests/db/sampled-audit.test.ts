import { randomInt, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { estimateBySubject, reportMarkdown } from "@/lib/sampled-audit/estimate";
import {
  auditReport,
  campaignFacts,
  createAudit,
  recordVerdict,
} from "@/lib/sampled-audit/sampled-audit.server";
import { CCTP_QUANTIFIED_DOCX } from "../fixtures/requirements";
import { ductCheck, enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { anonClient, type Db, ownerSql, serviceClient } from "./helpers";

type Account = { db: Db; userId: string; email: string };

async function account(): Promise<Account> {
  const email = `test-${randomUUID()}@example.test`;
  const db = anonClient();
  const { data, error } = await db.auth.signUp({ email, password: `pw-${randomUUID()}` });
  if (error || !data.user) throw error ?? new Error("no user");
  return { db, userId: data.user.id, email };
}

// Fabricated labels and texts that must never reach the report.
const PLANTED = "Planted miss ZX-9042";
const SECRET_COMMENT = "Fabricated remark QW-7731 about the main ducts";

const items = async (db: Db, auditId: string) =>
  ok(await db.from("sampled_audit_item").select("*").eq("audit_id", auditId).order("drawn_order"));

describe("sampled audit", () => {
  let owner: Account;
  let officer: Account;
  let checker: Account;
  let outsider: Account;
  let projectId: string;
  let start: string;
  let end: string;
  const labelOf = new Map<string, string>();
  let disabledAssessment: string;
  let proposals: number;

  beforeAll(async () => {
    start = new Date(Date.now() - 1000).toISOString();
    [owner, officer, checker, outsider] = await Promise.all([
      account(),
      account(),
      account(),
      account(),
    ]);
    const setup = await projectWithAirVelocity(owner.db);
    projectId = setup.projectId;
    for (const [email, role] of [
      [officer.email, "compliance_officer"],
      [checker.email, "checker"],
    ] as const)
      ok(
        await owner.db.rpc("grant_role", { p_project_id: projectId, p_email: email, p_role: role }),
      );

    // Rule results: three that find no gap (one of them a planted miss), one that finds a gap.
    const deliverableId = ok(
      await owner.db.rpc("create_deliverable", { p_project_id: projectId, p_title: "Air note" }),
    );
    const checks = [
      ["Duct A", "0,50"],
      ["Duct B", "0,50"],
      [PLANTED, "0,50"],
      ["Duct D", "0,10"],
    ] as const;
    await Promise.all(
      checks.map(async ([label, area]) => {
        const checkId = ok(
          await owner.db.rpc("create_check", {
            p_deliverable_id: deliverableId,
            p_requirement_id: setup.requirementId,
            p_rule: "duct_air_velocity_max",
            p_object_label: label,
          }),
        );
        await enterValidated(owner.db, checkId, "flow", "2000", "m3/h");
        await enterValidated(owner.db, checkId, "area", area, "m2");
        await runCheck(owner.db, serviceClient(), owner.userId, checkId);
        const result = ok(
          await owner.db.from("check_result").select("id").eq("check_id", checkId).single(),
        );
        labelOf.set(result.id, label);
      }),
    );

    // Assessment proposals of the enabled prompt version (one in the contract, one flagged) and
    // one of a disabled version, which is never drawn.
    const fragment = ok(
      await owner.db
        .from("fragment")
        .select("id, document_id, text")
        .eq("project_id", projectId)
        .limit(1)
        .single(),
    );
    const assess = async (status: "in_scope" | "potentially_out_of_scope", prompt: string) => {
      const comment = ok(
        await owner.db
          .from("comment")
          .insert({
            project_id: projectId,
            document_id: fragment.document_id,
            ordinal: Math.floor(Math.random() * 1e6),
            anchor: { kind: "cell", sheet: "Visa", cell: "B2" },
            original_text: SECRET_COMMENT,
          })
          .select()
          .single(),
      );
      return ok(
        await owner.db.rpc("record_assessment", {
          p_comment_id: comment.id,
          p_technical_merit: "justified",
          p_contract_status: status,
          p_proposed_reply: "See the cited article.",
          p_origin: "llm",
          p_status: "proposed",
          p_model: "test-model",
          p_prompt_version: prompt,
          p_citations: [{ fragment_id: fragment.id, passage: fragment.text }],
        }),
      );
    };
    await assess("in_scope", "assess-5");
    await assess("potentially_out_of_scope", "assess-5");
    disabledAssessment = await assess("in_scope", "assess-4");
    proposals = (
      ok(
        await owner.db
          .from("requirement_version")
          .select("id")
          .eq("project_id", projectId)
          .eq("origin", "llm"),
      ) as unknown[]
    ).length;
    end = new Date(Date.now() + 60_000).toISOString();
  }, 240_000);

  /** A campaign over the test's period; the database draws the seed. */
  const draw = async (db: Db, sizes: Record<string, number>, periodEnd = end) => {
    const created = await createAudit(db, { projectId, periodStart: start, periodEnd, sizes });
    if (!created.ok) throw new Error(created.error);
    return created.id;
  };
  /** The operator redraws with a given seed (service role only). */
  const redraw = async (seed: number, sizes: Record<string, number>, periodEnd = end) => {
    const created = await createAudit(serviceClient(), {
      projectId,
      periodStart: start,
      periodEnd,
      seed,
      sizes,
    });
    if (!created.ok) throw new Error(created.error);
    return created.id;
  };

  it("draws results that found no gap from each enabled subject, none of a disabled version", async () => {
    const id = await draw(owner.db, { no_gap: 2, finding: 1 });
    const drawn = await items(owner.db, id);
    const count = (key: string, stratum: string) =>
      drawn.filter((i) => i.subject_key === key && i.stratum === stratum).length;
    expect(count("duct_air_velocity_max", "no_gap")).toBe(2);
    expect(count("duct_air_velocity_max", "finding")).toBe(1);
    expect(count("assessment", "no_gap")).toBe(1);
    expect(count("assessment", "finding")).toBe(1);
    expect(count("requirement_proposal", "finding")).toBe(Math.min(1, proposals));
    expect(drawn.map((i) => i.result_id)).not.toContain(disabledAssessment);
    expect(drawn.map((i) => i.drawn_order)).toEqual(drawn.map((_, n) => n + 1));
    // The period is cut at now and recorded with the drawn seed and the sizes.
    const audit = ok(await owner.db.from("sampled_audit").select("*").eq("id", id).single());
    expect(audit).toMatchObject({ seed_given: false, sizes: { no_gap: 2, finding: 1 } });
    expect(Number.isSafeInteger(audit.seed)).toBe(true);
    expect(Date.parse(audit.period_end)).toBeLessThan(Date.parse(end));
  });

  it("lets no auditor choose the seed; the operator's seed is recorded as given", async () => {
    for (const db of [owner.db, officer.db])
      expect(
        await createAudit(db, { projectId, periodStart: start, periodEnd: end, seed: 7 }),
      ).toEqual({ ok: false, error: "forbidden" });
    const seeds = await Promise.all(
      [1, 2, 3].map(async () => {
        const id = await draw(officer.db, { finding: 1 });
        return ok(await officer.db.from("sampled_audit").select("seed").eq("id", id).single()).seed;
      }),
    );
    expect(new Set(seeds).size).toBe(3);
    const given = await redraw(7, { finding: 1 });
    const facts = await campaignFacts(officer.db, given);
    expect(facts).toMatchObject({ seed: 7, seedGiven: true });
    expect(reportMarkdown(facts, await auditReport(officer.db, given))).toContain(
      "Seed given: not valid for MEASUREMENT.",
    );
  });

  it("draws the same sample from the same seed and period", async () => {
    const sizes = { no_gap: 2, finding: 1 };
    const first = await redraw(12345, sizes);
    const { period_end } = ok(
      await officer.db.from("sampled_audit").select("period_end").eq("id", first).single(),
    );
    const sample = async (id: string) =>
      (await items(officer.db, id)).map((i) => [i.drawn_order, i.result_kind, i.result_id]);
    const again = await redraw(12345, sizes, period_end);
    expect(await sample(again)).toEqual(await sample(first));
    // Other seeds give other samples (four seeds all matching would be a broken draw).
    const others = await Promise.all(
      [1, 2, 3, 4].map(async (seed) => sample(await redraw(seed, sizes, period_end))),
    );
    const firstSample = JSON.stringify(await sample(first));
    expect(others.some((s) => JSON.stringify(s) !== firstSample)).toBe(true);
  });

  it("records each verdict, latest wins, and the estimate matches a hand computation", async () => {
    const id = await draw(officer.db, { no_gap: 10, finding: 10 });
    const drawn = await items(officer.db, id);
    // Nothing reviewed yet: no rate, the report says how far the review is.
    expect(
      reportMarkdown(await campaignFacts(officer.db, id), await auditReport(officer.db, id)),
    ).toContain(
      "| rule duct_air_velocity_max v2 | no_gap | 3 | 3 | 0 | 0 | 0 | 0 | incomplete 0/3 |",
    );
    for (const item of drawn) {
      if (item.subject_key === "requirement_proposal") continue; // left unreviewed
      const label = labelOf.get(item.result_id);
      const verdict =
        label === PLANTED ? "missed" : label === "Duct D" ? "wrong" : ("agreed" as const);
      // A first verdict, then the reviewer's correction on the planted miss: the latest counts.
      if (label === PLANTED)
        expect(await recordVerdict(officer.db, item.id, "agreed")).toEqual({ ok: true });
      expect(await recordVerdict(officer.db, item.id, verdict)).toEqual({ ok: true });
    }
    const verdicts = ok(
      await officer.db
        .from("current_sampled_audit_verdict")
        .select("item_id, verdict, author_id")
        .in(
          "item_id",
          drawn.map((i) => i.id),
        ),
    );
    expect(verdicts).toHaveLength(
      drawn.filter((i) => i.subject_key !== "requirement_proposal").length,
    );
    expect(verdicts.every((v) => v.author_id === officer.userId)).toBe(true);

    const rows = await auditReport(officer.db, id);
    const duct = rows.filter((r) => r.subject_key === "duct_air_velocity_max");
    expect(duct).toEqual([
      expect.objectContaining({
        stratum: "finding",
        population: 1,
        drawn: 1,
        reviewed: 1,
        wrong: 1,
        missed: 0,
        revised: 0,
      }),
      expect.objectContaining({
        stratum: "no_gap",
        population: 3,
        drawn: 3,
        reviewed: 3,
        agreed: 2,
        missed: 1,
        // The planted miss, first marked agreed.
        revised: 1,
      }),
    ]);
    const subjects = estimateBySubject(rows);
    const rule = subjects.find((s) => s.key === "duct_air_velocity_max");
    // By hand: no_gap 1 missed of 3 reviewed; Wilson 95 % [0.061492, 0.792340].
    const noGap = rule?.strata.find((s) => s.stratum === "no_gap");
    expect(noGap?.measure).toBe("miss");
    expect(noGap?.rate).toBeCloseTo(1 / 3, 10);
    expect(noGap?.interval?.[0]).toBeCloseTo(0.061492, 5);
    expect(noGap?.interval?.[1]).toBeCloseTo(0.79234, 5);
    // finding: 1 false alarm of 1 reviewed. The rule as a whole has counts, no rate.
    expect(rule?.strata.find((s) => s.stratum === "finding")).toMatchObject({
      measure: "false_alarm",
      rate: 1,
    });
    expect(rule?.total).toMatchObject({ reviewed: 4, missed: 1, wrong: 1, revised: 1 });
    expect(rule).not.toHaveProperty("rate");
    const text = reportMarkdown(await campaignFacts(officer.db, id), rows);
    expect(text).toContain("Verdicts revised: 1.");
    expect(text).toContain("| rule duct_air_velocity_max v2 | all | 4 | 4 | 4 | 2 | 1 | 1 | |");
    if (proposals > 0)
      expect(text).toMatch(/requirement_proposal v\d+ \| finding .* incomplete 0\//);
  });

  it("counts overlapping campaigns, and starts by default where the previous one ended", async () => {
    const before = ok(
      await owner.db.from("sampled_audit").select("id").eq("project_id", projectId),
    ).length;
    const id = await draw(owner.db, { finding: 1 });
    // Every earlier campaign of this test covers the same period.
    expect(await campaignFacts(owner.db, id)).toMatchObject({
      overlapping: before,
      overlappingEarlier: before,
    });
    const next = await createAudit(owner.db, { projectId, sizes: { finding: 1 } });
    if (!next.ok) throw new Error(next.error);
    const [previous, following] = await Promise.all(
      [id, next.id].map(async (x) =>
        ok(await owner.db.from("sampled_audit").select("*").eq("id", x).single()),
      ),
    );
    expect(following?.period_start).toBe(previous?.period_end);
    expect(await campaignFacts(owner.db, next.id)).toMatchObject({
      overlapping: 0,
      overlappingEarlier: 0,
    });
    const text = reportMarkdown(await campaignFacts(owner.db, id), await auditReport(owner.db, id));
    expect(text).toContain(
      `Overlapping campaigns: ${before} (${before} earlier). Where periods overlap, only the first campaign counts.`,
    );
  });

  it("holds counts only in its report: no passage, name or file name", async () => {
    const id = await draw(owner.db, { no_gap: 10, finding: 10 });
    for (const item of await items(owner.db, id)) await recordVerdict(owner.db, item.id, "agreed");
    const rows = await auditReport(owner.db, id);
    const numeric = ["population", "drawn", "reviewed", "agreed", "wrong", "missed", "revised"];
    for (const r of rows)
      for (const [key, value] of Object.entries(r))
        if (numeric.includes(key)) expect(typeof value).toBe("number");
        else expect(String(value)).toMatch(/^([a-z_]+|\d+)$/);
    const text = reportMarkdown(await campaignFacts(owner.db, id), rows);
    const { data: requirement } = await owner.db
      .from("requirement_version")
      .select("text, passage")
      .eq("project_id", projectId)
      .limit(1)
      .single();
    for (const secret of [
      PLANTED,
      "Duct A",
      SECRET_COMMENT,
      "See the cited article",
      "Checks", // the project's name
      CCTP_QUANTIFIED_DOCX.file,
      owner.email,
      officer.email,
      requirement?.text,
      requirement?.passage,
    ])
      expect(text).not.toContain(secret);
    // Every line is the title, a fixed statement with numbers, the table head or a row of
    // identifiers and numbers.
    for (const line of text.trimEnd().split("\n"))
      expect(line).toMatch(
        /^(Sampled audit, [0-9T:.+-]+ to [0-9T:.+-]+, seed \d+\.|Overlapping campaigns: \d+ \(\d+ earlier\)\. Where periods overlap, only the first campaign counts\.|Verdicts revised: \d+\.|\| Subject .*|\|---.*|\| (rule|feature) [a-z_]+ v\d+ \| [a-z_]+ \|( \d+ \|){6}( (n\/a|incomplete \d+\/\d+|(miss|false alarm) [\d.]+ % \[[\d.]+ %, [\d.]+ %\]))? \||)$/,
      );
  });

  it("reports from the campaign's own rows: unchanged once a subject is disabled", async () => {
    // A project of its own, and a rule version enabled for this test only (owner SQL).
    const other = await projectWithAirVelocity(owner.db);
    const version = randomInt(1_000_000, 2_000_000_000);
    ownerSql(`insert into public.validation_subject (kind, key, version, enabled, rule)
      values ('rule', 'duct_air_velocity_max', ${version}, true, 'duct_air_velocity_max')`);
    const from = new Date(Date.now() - 1000).toISOString();
    for (const area of ["0,50", "0,10"]) {
      const { checkId } = await ductCheck(owner.db, other.projectId, other.requirementId, area);
      const run = ok(await owner.db.rpc("prepare_check_run", { p_check_id: checkId })) as {
        digest: string;
      };
      ok(
        await serviceClient().rpc("record_check_result", {
          p_actor_id: owner.userId,
          p_check_id: checkId,
          p_snapshot_digest: run.digest,
          p_state: area === "0,50" ? "satisfied" : "violated",
          p_reason: null as never,
          p_assurance: "calculation",
          p_rule_version: version,
          p_value_num: "1",
          p_value_den: "1",
          p_value_decimal: "1",
          p_unit: "m/s",
          p_certificate: null as never,
          p_engine_output: null as never,
          p_proof: null as never,
        }),
      );
    }
    const created = await createAudit(owner.db, {
      projectId: other.projectId,
      periodStart: from,
      sizes: { no_gap: 5, finding: 5 },
    });
    if (!created.ok) throw new Error(created.error);
    const mine = (rows: Awaited<ReturnType<typeof auditReport>>) =>
      rows.filter((r) => r.subject_version === version);
    const before = mine(await auditReport(owner.db, created.id));
    expect(before.map((r) => [r.stratum, r.population, r.drawn])).toEqual([
      ["finding", 1, 1],
      ["no_gap", 1, 1],
    ]);
    // The operator disables the version (a catalog change no role may make through the API).
    ownerSql(`set session_replication_role = replica;
      update public.validation_subject set enabled = false
      where key = 'duct_air_velocity_max' and version = ${version}`);
    const live = ownerSql(`select count(*) from public.audit_population('${other.projectId}',
      '${from}', now()) where subject_version = ${version}`);
    expect(live).toBe("0");
    expect(mine(await auditReport(owner.db, created.id))).toEqual(before);
  });

  it("is run by administrators and regulatory officers only; the operator draws but never judges", async () => {
    const id = await draw(owner.db, { finding: 1 });
    const [item] = await items(owner.db, id);
    for (const other of [checker, outsider]) {
      expect(
        await createAudit(other.db, { projectId, periodStart: start, periodEnd: end }),
      ).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await recordVerdict(other.db, item?.id as string, "agreed")).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect((await other.db.rpc("sampled_audit_report", { p_audit_id: id })).error?.code).toBe(
        "42501",
      );
      expect(ok(await other.db.from("sampled_audit").select("id").eq("id", id))).toEqual([]);
      expect(ok(await other.db.from("sampled_audit_item").select("id").eq("audit_id", id))).toEqual(
        [],
      );
    }
    expect(await recordVerdict(owner.db, randomUUID(), "agreed")).toEqual({
      ok: false,
      error: "forbidden",
    });
    const operator = serviceClient();
    const byOperator = await createAudit(operator, {
      projectId,
      periodStart: start,
      periodEnd: end,
      seed: 3,
    });
    expect(byOperator.ok).toBe(true);
    expect((await auditReport(operator, id)).length).toBeGreaterThan(0);
    expect(await recordVerdict(operator, item?.id as string, "agreed")).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(
      await createAudit(owner.db, {
        projectId,
        periodStart: start,
        periodEnd: end,
        sizes: { finding: -1 },
      }),
    ).toEqual({ ok: false, error: "invalid" });
  });

  it("is insert-only and in the audit trail", async () => {
    const id = await draw(owner.db, { finding: 1 });
    const [item] = await items(owner.db, id);
    const [stratum] = ok(
      await owner.db.from("sampled_audit_stratum").select("id").eq("audit_id", id).limit(1),
    );
    const verdict = ok(
      await owner.db.rpc("record_sampled_audit_verdict", {
        p_item_id: item?.id as string,
        p_verdict: "missed",
      }),
    );
    const service = serviceClient();
    expect(
      (await service.from("sampled_audit").update({ seed: 1 }).eq("id", id)).error,
    ).not.toBeNull();
    expect(
      (await service.from("sampled_audit_verdict").delete().eq("id", verdict)).error,
    ).not.toBeNull();
    expect(
      (
        await owner.db.from("sampled_audit_verdict").insert({
          project_id: projectId,
          item_id: item?.id as string,
          verdict: "agreed",
        })
      ).error,
    ).not.toBeNull();
    const events = ok(
      await owner.db
        .from("audit_event")
        .select("table_name, row_id, actor_id")
        .in("row_id", [id, item?.id as string, stratum?.id as string, verdict]),
    );
    expect(events.map((e) => e.table_name).sort()).toEqual([
      "sampled_audit",
      "sampled_audit_item",
      "sampled_audit_stratum",
      "sampled_audit_verdict",
    ]);
    expect(
      (await service.from("sampled_audit_stratum").update({ population: 1 }).eq("audit_id", id))
        .error,
    ).not.toBeNull();
    expect(events.every((e) => e.actor_id === owner.userId)).toBe(true);
  });
});
