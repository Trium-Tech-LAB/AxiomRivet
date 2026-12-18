import { describe, expect, it } from "vitest";
import { readAuditRows, verifyAuditChain, verifyRows } from "@/lib/audit/verify.server";
import { runCheck } from "@/lib/checks/run.server";
import { ductCheck, enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { newUser, serviceClient } from "./helpers";

const account = newUser;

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

  it("refuses UPDATE and DELETE of audit rows to every role, the service role included", async () => {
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
    const service = serviceClient();
    for (const db of [owner.db, service]) {
      expect(
        (await db.from("audit_event").update({ action: "x" }).eq("seq", event.seq)).error?.code,
      ).toBe("42501");
      expect((await db.from("audit_event").delete().eq("seq", event.seq)).error?.code).toBe(
        "42501",
      );
      expect((await db.from("audit_event").insert({ action: "x" } as never)).error?.code).toBe(
        "42501",
      );
    }
  });

  it("detects one altered audit row, wherever it sits in the chain", async () => {
    const rows = await readAuditRows(serviceClient());
    expect(verifyRows(rows).ok).toBe(true);
    const at = Math.floor(rows.length / 2);
    const target = rows[at];
    if (!target) throw new Error("no audit row");
    // The same rewrite a privileged account could make with the trigger disabled.
    const altered = rows.map((row, i) => (i === at ? { ...row, row_id: "altered" } : row));
    expect(verifyRows(altered)).toMatchObject({
      ok: false,
      seq: target.seq,
      problem: "column row_id differs from its payload",
    });
    const rehashed = rows.map((row, i) =>
      i === at ? { ...row, payload: row.payload.replace(target.row_id, "altered") } : row,
    );
    expect(verifyRows(rehashed)).toMatchObject({
      ok: false,
      seq: target.seq,
      problem: "hash does not match its payload",
    });
  });
});

describe("dashboard", () => {
  it("shows figures that each equal the count of the list they open, to every account that reads the whole project", async () => {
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
      [admin, "administrator"],
    ] as const)
      ok(
        await owner.db.rpc("grant_role", {
          p_project_id: s.projectId,
          p_email: who.email,
          p_role: role,
        }),
      );
    // A reader: a member of the contractor's party who reads every work package, with no role.
    const internal = ok(
      await owner.db
        .from("party")
        .select("id")
        .eq("project_id", s.projectId)
        .eq("kind", "internal")
        .single(),
    );
    ok(await owner.db.rpc("add_party_member", { p_party_id: internal.id, p_email: manager.email }));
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
      await serviceClient()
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
    // Every account that reads the whole project reads the same figures, whatever its roles.
    for (const who of [admin, checker, approver, owner])
      expect(ok(await who.db.rpc("dashboard_counts", { p_project_id: s.projectId }))).toEqual(
        counts,
      );
  });
});
