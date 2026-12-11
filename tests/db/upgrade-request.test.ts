import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { newUser, ownerSql, serviceClient } from "./helpers";

/**
 * The update button's request (docs/DEPLOY.md, "Updates from the status page"): only a deployment
 * administrator records one, one open at a time; only the database owner records what the
 * server's agent did; no API role reads or writes the tables themselves.
 */
const PERMISSION_DENIED = "42501";
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";

let admin: Awaited<ReturnType<typeof newUser>>;
let member: Awaited<ReturnType<typeof newUser>>;

function grantAdmin(userId: string, action: "grant" | "revoke" = "grant") {
  z.uuid().parse(userId);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${userId}', '${action}', 'Fabricated Admin', 'Test operator')`);
}

/** Closes every open request, as the agent would, so each test starts with none. */
function closeOpenRequests() {
  ownerSql(`insert into public.upgrade_outcome (request_id, state, detail)
    select r.id, 'refused', 'closed by the test' from public.upgrade_request r
    where public.upgrade_request_open(r.id)`);
}

beforeAll(async () => {
  [admin, member] = await Promise.all([newUser(), newUser()]);
  grantAdmin(admin.userId);
  closeOpenRequests();
});

afterAll(() => {
  grantAdmin(admin.userId, "revoke");
  closeOpenRequests();
});

describe("upgrade requests", () => {
  it("are refused to an account that is not a deployment administrator", async () => {
    const asked = await member.db.rpc("request_upgrade", { p_tag: "v9.0.0" });
    expect(asked.error?.code).toBe(PERMISSION_DENIED);
    const read = await member.db.rpc("upgrade_status");
    expect(read.error?.code).toBe(PERMISSION_DENIED);
  });

  it("are recorded for an administrator, one open at a time, with the agent's outcome", async () => {
    const asked = await admin.db.rpc("request_upgrade", { p_tag: "v9.0.0" });
    expect(asked.error).toBeNull();
    const id = z.number().int().parse(asked.data);

    const again = await admin.db.rpc("request_upgrade", { p_tag: "v9.0.1" });
    expect(again.error?.code).toBe(UNIQUE_VIOLATION);

    const status = await admin.db.rpc("upgrade_status");
    expect(status.data).toMatchObject({ id, tag: "v9.0.0", open: true, state: null });

    ownerSql(`insert into public.upgrade_outcome (request_id, state, detail)
      values (${id}, 'started', 'fabricated')`);
    expect((await admin.db.rpc("upgrade_status")).data).toMatchObject({
      open: true,
      state: "started",
    });
    ownerSql(`insert into public.upgrade_outcome (request_id, state, detail)
      values (${id}, 'refused', 'no release signers')`);
    expect((await admin.db.rpc("upgrade_status")).data).toMatchObject({
      open: false,
      state: "refused",
      detail: "no release signers",
    });

    const next = await admin.db.rpc("request_upgrade", { p_tag: "v9.0.1" });
    expect(next.error).toBeNull();
    closeOpenRequests();
  });

  it("name a release tag only", async () => {
    for (const tag of ["main", "v9.0.0-rc.1", "v9.0.0; drop table x", "9.0.0"]) {
      const asked = await admin.db.rpc("request_upgrade", { p_tag: tag });
      expect(asked.error?.code, tag).toBe(CHECK_VIOLATION);
    }
  });

  it("no longer block the button once an hour passed without the agent", async () => {
    // A request made 61 minutes ago that the agent never started, written by the owner.
    const id = ownerSql(`with r as (insert into public.upgrade_request (tag, requested_by,
      requested_at) values ('v9.0.2', '${admin.userId}', now() - interval '61 minutes')
      returning id) select id from r`);
    expect(ownerSql(`select public.upgrade_request_open(${id})`)).toBe("f");
    expect((await admin.db.rpc("upgrade_status")).data).toMatchObject({
      tag: "v9.0.2",
      open: false,
      state: null,
    });
    const asked = await admin.db.rpc("request_upgrade", { p_tag: "v9.0.3" });
    expect(asked.error).toBeNull();
    expect(ownerSql(`select public.upgrade_request_open(${z.number().parse(asked.data)})`)).toBe(
      "t",
    );
    closeOpenRequests();
  });

  it("and their outcomes are out of reach of every API role", async () => {
    const service = serviceClient();
    for (const db of [admin.db, member.db, service]) {
      const read = await db.from("upgrade_request").select("id").limit(1);
      expect(read.error?.code).toBe(PERMISSION_DENIED);
      const forged = await db
        .from("upgrade_outcome")
        .insert({ request_id: 1, state: "succeeded", detail: "forged" });
      expect(forged.error?.code).toBe(PERMISSION_DENIED);
      const direct = await db.from("upgrade_request").insert({
        tag: "v9.9.9",
        requested_by: admin.userId,
      });
      expect(direct.error?.code).toBe(PERMISSION_DENIED);
    }
    const asService = await service.rpc("request_upgrade", { p_tag: "v9.9.9" });
    expect(asService.error?.code).toBe(PERMISSION_DENIED);
  });

  it("are never updated nor deleted, by the owner either", () => {
    const id = ownerSql("select max(id) from public.upgrade_request");
    expect(() =>
      ownerSql(`update public.upgrade_request set tag = 'v0.0.1' where id = ${id}`),
    ).toThrow();
    expect(() => ownerSql(`delete from public.upgrade_outcome where request_id = ${id}`)).toThrow();
  });
});
