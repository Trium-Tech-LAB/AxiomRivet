import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyAuditChain } from "@/lib/audit/verify.server";
import { runCheck } from "@/lib/checks/run.server";
import { ductCheck, enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { anonClient, type Db, serviceClient } from "./helpers";

async function account() {
  const email = `test-${randomUUID()}@example.test`;
  const db: Db = anonClient();
  const { data, error } = await db.auth.signUp({ email, password: `pw-${randomUUID()}` });
  if (error || !data.user) throw error ?? new Error("no user");
  return { db, userId: data.user.id, email };
}

describe("audit trail", () => {
  it("is written by the database for every decision and verifies as a chain", async () => {
    const owner = await account();
    const s = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const events = ok(
      await owner.db
        .from("audit_event")
        .select("table_name, action, actor_id, snapshot_digest")
        .eq("project_id", s.projectId)
        .order("seq"),
    );
    const tables = new Set(events.map((e) => e.table_name));
    for (const table of [
      "project_member",
      "requirement_version",
      "rule_check",
      "check_input",
      "check_result",
    ])
      expect(tables, table).toContain(table);
    const result = events.find((e) => e.table_name === "check_result");
    expect(result?.actor_id).toBe(owner.userId);
    expect(result?.snapshot_digest).toMatch(/^[0-9a-f]{64}$/);
    const report = await verifyAuditChain(serviceClient());
    expect(report.ok).toBe(true);
  });

  it("refuses UPDATE and DELETE of audit rows to users, and DELETE to the service role", async () => {
    const owner = await account();
    const s = await projectWithAirVelocity(owner.db);
    const event = ok(
      await owner.db
        .from("audit_event")
        .select("seq")
        .eq("project_id", s.projectId)
        .limit(1)
        .single(),
    );
    expect(
      (await owner.db.from("audit_event").update({ action: "x" }).eq("seq", event.seq)).error?.code,
    ).toBe("42501");
    expect((await owner.db.from("audit_event").delete().eq("seq", event.seq)).error?.code).toBe(
      "42501",
    );
    expect((await owner.db.from("audit_event").insert({ action: "x" } as never)).error?.code).toBe(
      "42501",
    );
    const service = serviceClient();
    expect((await service.from("audit_event").delete().eq("seq", event.seq)).error?.code).toBe(
      "42501",
    );
    expect((await service.from("audit_event").insert({ action: "x" } as never)).error?.code).toBe(
      "42501",
    );
  });

  it("detects one audit row altered by the service role, and verifies again once restored", async () => {
    const owner = await account();
    const s = await projectWithAirVelocity(owner.db);
    const service = serviceClient();
    const event = ok(
      await service
        .from("audit_event")
        .select("seq, row_id")
        .eq("project_id", s.projectId)
        .order("seq")
        .limit(1)
        .single(),
    );
    ok(
      await service.from("audit_event").update({ row_id: "altered" }).eq("seq", event.seq).select(),
    );
    try {
      const report = await verifyAuditChain(service);
      expect(report).toMatchObject({
        ok: false,
        seq: event.seq,
        problem: "column row_id differs from its payload",
      });
    } finally {
      ok(
        await service
          .from("audit_event")
          .update({ row_id: event.row_id })
          .eq("seq", event.seq)
          .select(),
      );
    }
    expect((await verifyAuditChain(service)).ok).toBe(true);
  });
});

describe("dashboard", () => {
  it("shows figures that each equal the count of the list they open, to management only among readers", async () => {
    const [owner, checker, approver, manager, admin] = await Promise.all([
      account(),
      account(),
      account(),
      account(),
      account(),
    ]);
    const s = await projectWithAirVelocity(owner.db);
    for (const [who, role] of [
      [checker, "checker"],
      [approver, "approver"],
      [manager, "management"],
      [admin, "administrator"],
    ] as const)
      ok(
        await owner.db.rpc("grant_role", {
          p_project_id: s.projectId,
          p_email: who.email,
          p_role: role,
        }),
      );
    const a = await ductCheck(owner.db, s.projectId, s.requirementId, "0,20");
    const b = await ductCheck(owner.db, s.projectId, s.requirementId, "0,18");
    const c = await ductCheck(owner.db, s.projectId, s.requirementId, "0,25");
    for (const { checkId } of [a, b, c])
      await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    await enterValidated(owner.db, c.checkId, "flow", "2100", "m3/h");
    ok(await owner.db.rpc("submit_revision", { p_deliverable_id: a.deliverableId, p_label: "A" }));
    const document = ok(
      await owner.db.from("document").select("id").eq("project_id", s.projectId).limit(1).single(),
    );
    ok(
      await owner.db
        .from("comment")
        .insert({
          project_id: s.projectId,
          document_id: document.id,
          ordinal: 0,
          anchor: { kind: "cell", sheet: "Visa", cell: "C2" },
          original_text: "Preciser la vitesse dans la gaine G3.",
        })
        .select(),
    );

    const counts = ok(await manager.db.rpc("dashboard_counts", { p_project_id: s.projectId }));
    const items = ok(await manager.db.rpc("dashboard_items", { p_project_id: s.projectId }));
    expect(counts.length).toBeGreaterThan(0);
    for (const figure of counts) {
      const listed = items.filter((i) => i.metric === figure.metric && i.key === figure.key);
      expect([figure.metric, figure.key, Number(figure.count)]).toEqual([
        figure.metric,
        figure.key,
        listed.length,
      ]);
    }
    const keys = new Set(items.map((i) => `${i.metric}:${i.key}`));
    expect(keys).toEqual(new Set(counts.map((f) => `${f.metric}:${f.key}`)));
    const figure = (metric: string, key: string) =>
      Number(counts.find((f) => f.metric === metric && f.key === key)?.count ?? 0);
    expect(figure("checks_by_state", "satisfied/formal_proof")).toBe(1);
    expect(figure("checks_by_state", "violated/formal_proof")).toBe(1);
    expect(figure("checks_by_state", "to_revalidate/formal_proof")).toBe(1);
    expect(figure("to_revalidate", "check")).toBe(1);
    expect(figure("revisions_by_stage", "checking")).toBe(1);
    expect(figure("remarks_by_signal", "not_assessed")).toBe(1);
    console.info(`dashboard figures: ${JSON.stringify(counts)}`);
    // An administrator manages accounts and reads no figure.
    expect(
      (await admin.db.rpc("dashboard_counts", { p_project_id: s.projectId })).error?.code,
    ).toBe("42501");
  });
});
