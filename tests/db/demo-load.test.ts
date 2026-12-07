import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DEMO_PROJECT, loadDemo } from "../../scripts/demo-load";
import { serviceClient } from "./helpers";

// R33: the demonstration project that install.sh --demo loads, on fabricated documents only.

async function snapshot(projectId: string) {
  const admin = serviceClient();
  const documents = await admin
    .from("document")
    .select("id, piece_kind, sha256, comment(count)")
    .eq("project_id", projectId)
    .order("sha256");
  if (documents.error) throw documents.error;
  const audit = await admin.from("audit_event").select("seq", { count: "exact", head: true });
  return { documents: documents.data, auditEvents: audit.count };
}

describe("demonstration project", () => {
  it("loads the fabricated HVAC project into a new account, then changes nothing on a second run", async () => {
    const email = `demo-${randomUUID()}@example.test`;
    const first = await loadDemo(email);
    expect(first.state).toBe("loaded");
    if (first.state !== "loaded") return;
    // R33's eight, then the quantified CCTP, the change order and the note read (audit of 1.2).
    expect(first.documents).toBe(11);
    expect(first.password.length).toBeGreaterThanOrEqual(24);

    const admin = serviceClient();
    const project = await admin.from("project").select("name").eq("id", first.projectId).single();
    expect(project.data?.name).toBe(DEMO_PROJECT);
    const loaded = await snapshot(first.projectId);
    expect(loaded.documents).toHaveLength(11);
    const kinds = loaded.documents.map((d) => d.piece_kind).sort();
    expect(kinds.filter((k) => k === "drawing")).toHaveLength(2);
    expect(loaded.documents.reduce((n, d) => n + (d.comment[0]?.count ?? 0), 0)).toBeGreaterThan(0);

    // The work of 0.7 to 1.2: a register, a note read for its inventory, a design office.
    const entries = await admin
      .from("register_entry_state")
      .select("code, holder, planned_on")
      .eq("project_id", first.projectId)
      .order("code");
    expect(entries.error).toBeNull();
    expect(entries.data?.map((e) => e.code)).toEqual([
      "FT-CVC-201",
      "NDC-CVC-001",
      "NDC-DES-001",
      "PLN-CVC-101",
    ]);
    expect(entries.data?.find((e) => e.code === "NDC-DES-001")?.holder).toBe("design_office");
    const note = await admin
      .from("document")
      .select("type, index_label, fragment(count)")
      .eq("project_id", first.projectId)
      .eq("type", "execution_document")
      .single();
    expect(note.data).toMatchObject({ type: "execution_document", index_label: "A" });
    expect(note.data?.fragment[0]?.count ?? 0).toBeGreaterThan(0);
    const orders = await admin
      .from("change_order")
      .select("number")
      .eq("project_id", first.projectId);
    expect(orders.data).toEqual([{ number: "FM-001" }]);

    // The loading factor is gone: the owner enrols their own at the first sign-in.
    const user = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const account = user.data.users.find((u) => u.email === email);
    expect(account?.factors ?? []).toHaveLength(0);

    const second = await loadDemo(email);
    expect(second).toEqual({ state: "exists", email, projectId: first.projectId });
    const after = await snapshot(first.projectId);
    expect(after.documents).toEqual(loaded.documents);
  });

  it("refuses an account that exists without the demonstration project", async () => {
    const email = `demo-${randomUUID()}@example.test`;
    const created = await serviceClient().auth.admin.createUser({
      email,
      password: randomUUID(),
      email_confirm: true,
    });
    expect(created.error).toBeNull();
    await expect(loadDemo(email)).rejects.toThrow(/exists without the demonstration project/);
  });
});
