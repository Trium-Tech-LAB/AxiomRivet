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
    expect(first.documents).toBe(8);
    expect(first.password.length).toBeGreaterThanOrEqual(24);

    const admin = serviceClient();
    const project = await admin.from("project").select("name").eq("id", first.projectId).single();
    expect(project.data?.name).toBe(DEMO_PROJECT);
    const loaded = await snapshot(first.projectId);
    expect(loaded.documents).toHaveLength(8);
    const kinds = loaded.documents.map((d) => d.piece_kind).sort();
    expect(kinds.filter((k) => k === "drawing")).toHaveLength(2);
    expect(loaded.documents.reduce((n, d) => n + (d.comment[0]?.count ?? 0), 0)).toBeGreaterThan(0);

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
