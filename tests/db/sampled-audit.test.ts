import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { reportMarkdown } from "@/lib/sampled-audit/estimate";
import { auditReport, createAudit, recordVerdict } from "@/lib/sampled-audit/sampled-audit.server";
import { CCTP_QUANTIFIED_DOCX } from "../fixtures/requirements";
import { enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { anonClient, type Db, serviceClient } from "./helpers";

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

  const draw = async (db: Db, seed: number, sizes: Record<string, number>, periodEnd = end) => {
    const created = await createAudit(db, {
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
    const id = await draw(owner.db, 7, { no_gap: 2, finding: 1 });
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
    // The period is cut at now and recorded with the seed and the sizes.
    const audit = ok(await owner.db.from("sampled_audit").select("*").eq("id", id).single());
    expect(audit).toMatchObject({ seed: 7, sizes: { no_gap: 2, finding: 1 } });
    expect(Date.parse(audit.period_end)).toBeLessThan(Date.parse(end));
  });

  it("draws the same sample from the same seed and period", async () => {
    const sizes = { no_gap: 2, finding: 1 };
    const first = await draw(officer.db, 12345, sizes);
    const { period_end } = ok(
      await officer.db.from("sampled_audit").select("period_end").eq("id", first).single(),
    );
    const sample = async (id: string) =>
      (await items(officer.db, id)).map((i) => [i.drawn_order, i.result_kind, i.result_id]);
    const again = await draw(officer.db, 12345, sizes, period_end);
    expect(await sample(again)).toEqual(await sample(first));
    // Other seeds give other samples (four seeds all matching would be a broken draw).
    const others = await Promise.all(
      [1, 2, 3, 4].map(async (seed) => sample(await draw(officer.db, seed, sizes, period_end))),
    );
    const firstSample = JSON.stringify(await sample(first));
    expect(others.some((s) => JSON.stringify(s) !== firstSample)).toBe(true);
  });

  it("records each verdict, latest wins, and the estimate matches a hand computation", async () => {
    const id = await draw(officer.db, 99, { no_gap: 10, finding: 10 });
    const drawn = await items(officer.db, id);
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
      }),
      expect.objectContaining({
        stratum: "no_gap",
        population: 3,
        drawn: 3,
        reviewed: 3,
        agreed: 2,
        missed: 1,
      }),
    ]);
    const { estimateBySubject } = await import("@/lib/sampled-audit/estimate");
    const subjects = estimateBySubject(rows);
    const rule = subjects.find((s) => s.key === "duct_air_velocity_max");
    // By hand: no_gap 1 missed of 3 reviewed; Wilson 95 % [0.061492, 0.792340].
    const noGap = rule?.strata.find((s) => s.stratum === "no_gap");
    expect(noGap?.missRate).toBeCloseTo(1 / 3, 10);
    expect(noGap?.interval?.[0]).toBeCloseTo(0.061492, 5);
    expect(noGap?.interval?.[1]).toBeCloseTo(0.79234, 5);
    // The rule as a whole: 1 missed of 4 reviewed; Wilson 95 % [0.045587, 0.699358].
    expect(rule?.missRate).toBe(0.25);
    expect(rule?.interval?.[0]).toBeCloseTo(0.045587, 5);
    expect(rule?.interval?.[1]).toBeCloseTo(0.699358, 5);
    expect(subjects.find((s) => s.key === "requirement_proposal")).toMatchObject({
      reviewed: 0,
      missRate: null,
    });
  });

  it("holds counts only in its report: no passage, name or file name", async () => {
    const id = await draw(owner.db, 5, { no_gap: 10, finding: 10 });
    for (const item of await items(owner.db, id)) await recordVerdict(owner.db, item.id, "agreed");
    const rows = await auditReport(owner.db, id);
    const numeric = ["population", "drawn", "reviewed", "agreed", "wrong", "missed"];
    for (const r of rows)
      for (const [key, value] of Object.entries(r))
        if (numeric.includes(key)) expect(typeof value).toBe("number");
        else expect(String(value)).toMatch(/^([a-z_]+|\d+)$/);
    const audit = ok(await owner.db.from("sampled_audit").select("*").eq("id", id).single());
    const text = reportMarkdown(
      { periodStart: audit.period_start, periodEnd: audit.period_end, seed: audit.seed },
      rows,
    );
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
    // Every line is the title, the table head or a row of identifiers and numbers.
    for (const line of text.trimEnd().split("\n"))
      expect(line).toMatch(
        /^(Sampled audit, [0-9T:.+-]+ to [0-9T:.+-]+, seed \d+\.|\| Subject .*|\|---.*|\| (rule|feature) [a-z_]+ v\d+ \| [a-z_]+ \|( \d+ \|){6} (n\/a|[\d.]+ % \[[\d.]+ %, [\d.]+ %\]) \||)$/,
      );
  });

  it("is run by administrators and regulatory officers only; the operator draws but never judges", async () => {
    const id = await draw(owner.db, 3, { finding: 1 });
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
    const id = await draw(owner.db, 11, { finding: 1 });
    const [item] = await items(owner.db, id);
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
        .in("row_id", [id, item?.id as string, verdict]),
    );
    expect(events.map((e) => e.table_name).sort()).toEqual([
      "sampled_audit",
      "sampled_audit_item",
      "sampled_audit_verdict",
    ]);
    expect(events.every((e) => e.actor_id === owner.userId)).toBe(true);
  });
});
