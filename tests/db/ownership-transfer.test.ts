import { spawn } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { type Account, addExternal, ok } from "./access-setup";
import { DB_URL, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// Audit of 1.7, lot 2b: the ownership of a project passes to another account, by its owner or by
// a deployment administrator (maintainer, 2026-12-08). The receiver is an active account of the
// contractor that reads every work package, whatever its roles (a lead, a contributor, an approver
// or a reader): the owner holds every role, so nothing in them bars an account from owning.

/** Created the project. */
let owner: Account;
/** Full access, lead (administrator and change manager): may receive the project. */
let heir: Account;
/** Full access, contributor (producer and checker): may receive it too. */
let second: Account;
/** Full access, approver and nothing else: may receive it as well. */
let approver: Account;
/** In-house, limited to package A. */
let limited: Account;
/** A design office's account, scoped to package A. */
let office: Account;
/** No membership in the project. */
let stranger: Account;
/** Deployment administrator, no membership in the project. */
let admin: Account;
/** Full access, contributor, then disabled. */
let disabled: Account;
let projectId: string;

const code = (r: { error: { code?: string } | null }) => r.error?.code;
const ownerOf = () =>
  ownerSql(`select owner_id from public.project where id = '${projectId}'`).trim();
const changes = () =>
  Number(
    ownerSql(`select count(*) from public.project_owner_change where project_id = '${projectId}'`),
  );
const candidates = (row: { candidates: unknown } | undefined) =>
  ((row?.candidates ?? []) as { email: string }[]).map((c) => c.email).sort();
const transfer = (who: Account, to: Account, reason = "Hand-over of the job") =>
  who.db.rpc("transfer_project_ownership", {
    p_project_id: projectId,
    p_to: to.userId,
    p_reason: reason,
  });
const roles = async (who: Account) =>
  (
    await must(
      serviceClient()
        .from("project_member")
        .select("role")
        .eq("project_id", projectId)
        .eq("user_id", who.userId),
    )
  )
    .map((r) => r.role)
    .sort();

beforeAll(async () => {
  [owner, heir, second, approver, limited, office, stranger, admin, disabled] = await Promise.all([
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
  ]);
  projectId = (
    await must(owner.db.from("project").insert({ name: "Ownership" }).select("id").single())
  ).id;
  const A = await must(
    owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "A",
      p_name: "Lot A",
      p_trade: "hvac",
    }),
  );
  const internal = (
    await must(
      owner.db
        .from("party")
        .select("id")
        .eq("project_id", projectId)
        .eq("kind", "internal")
        .single(),
    )
  ).id;
  const member = async (who: Account, role: string, packages?: string[]) => {
    await must(
      owner.db.rpc("add_party_member", {
        p_party_id: internal,
        p_email: who.email,
        ...(packages && { p_work_package_ids: packages }),
      }),
    );
    await must(
      owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: who.email,
        p_role: role as "producer",
      }),
    );
  };
  await member(heir, "change_manager");
  await member(second, "producer");
  await member(approver, "approver");
  await member(limited, "producer", [A]);
  await member(disabled, "producer");
  const party = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple" }),
  );
  await addExternal(owner.db, party, office.email, [A]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Admin', 'Operator')`);
  ownerSql(`update auth.users set banned_until = now() + interval '10 years'
    where id = '${disabled.userId}'`);
}, 120_000);

describe("who may receive a project", () => {
  it("lists to the owner its project and the accounts that may receive it", async () => {
    const rows = await must(owner.db.rpc("transferable_projects"));
    const mine = rows.filter((r) => r.project_id === projectId);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.owner_email).toBe(owner.email);
    // Whatever its roles, an account that reads every work package may receive the project.
    expect(candidates(mine[0])).toEqual([heir.email, second.email, approver.email].sort());
  });

  it("lists nothing of the project to a member who does not own it, nor to a design office", async () => {
    for (const who of [heir, approver, limited, office, stranger]) {
      const rows = await must(who.db.rpc("transferable_projects"));
      expect(rows.filter((r) => r.project_id === projectId)).toEqual([]);
    }
  });

  it("refuses the transfer to anyone but its owner or a deployment administrator", async () => {
    for (const who of [heir, approver, limited, office, stranger])
      expect(code(await transfer(who, second))).toBe("42501");
    expect(ownerOf()).toBe(owner.userId);
    expect(changes()).toBe(0);
  });

  it("refuses an account that may not own, and a transfer without a reason", async () => {
    expect(code(await transfer(owner, owner))).toBe("42501");
    for (const to of [limited, office, stranger, disabled])
      expect(code(await transfer(owner, to))).toBe("AR030");
    expect(code(await transfer(owner, heir, "   "))).toBe("23514");
    // An account that never opened its invitation would own a project it cannot reach.
    ownerSql(`update auth.users set email_confirmed_at = null where id = '${second.userId}'`);
    expect(code(await transfer(owner, second))).toBe("AR030");
    ownerSql(`update auth.users set email_confirmed_at = now() where id = '${second.userId}'`);
    // A deployment administrator takes no project for itself, member or not.
    expect(code(await transfer(admin, admin))).toBe("42501");
    expect(ownerOf()).toBe(owner.userId);
    expect(changes()).toBe(0);
  });
});

describe("a transfer by the owner", () => {
  let changeId: string;

  it("passes the project, makes the new owner an administrator and records the change", async () => {
    const before = await roles(owner);
    changeId = await must(transfer(owner, heir, "  Leaving the job  "));
    expect(ownerOf()).toBe(heir.userId);
    expect(await roles(heir)).toEqual(["administrator", "change_manager"]);
    // The former owner keeps its membership and its roles.
    expect(await roles(owner)).toEqual(before);
    expect((await must(owner.db.from("project").select("id").eq("id", projectId))).length).toBe(1);
    const row = await must(
      second.db.from("project_owner_change").select("*").eq("id", changeId).single(),
    );
    expect(row).toMatchObject({
      project_id: projectId,
      from_user_id: owner.userId,
      to_user_id: heir.userId,
      author_id: owner.userId,
      by_deployment_admin: false,
      reason: "Leaving the job",
    });
    const audited = ownerSql(`select count(*) from public.audit_event
      where table_name = 'project_owner_change' and row_id = '${changeId}'
        and actor_id = '${owner.userId}'`);
    expect(Number(audited)).toBe(1);
  });

  it("shows the change to the accounts that read every work package only", async () => {
    for (const who of [limited, office, stranger, admin]) {
      const rows = await must(
        who.db.from("project_owner_change").select("id").eq("project_id", projectId),
      );
      expect(rows).toEqual([]);
      expect(await must(who.db.rpc("project_owner_changes", { p_project_id: projectId }))).toEqual(
        [],
      );
    }
    const listed = await must(
      approver.db.rpc("project_owner_changes", { p_project_id: projectId }),
    );
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: changeId,
      from_email: owner.email,
      to_email: heir.email,
      author_email: owner.email,
      by_deployment_admin: false,
      reason: "Leaving the job",
    });
  });

  it("leaves the former owner nothing of the owner's", async () => {
    expect(code(await transfer(owner, second))).toBe("42501");
    const rows = await must(owner.db.rpc("transferable_projects"));
    expect(rows.filter((r) => r.project_id === projectId)).toEqual([]);
    // The new owner's administrator role cannot be removed; the former owner's can.
    const revoke = (who: Account) =>
      heir.db.rpc("revoke_role", {
        p_project_id: projectId,
        p_user_id: who.userId,
        p_role: "administrator",
      });
    expect(code(await revoke(heir))).toBe("42501");
    expect((await revoke(owner)).error).toBeNull();
    expect(await roles(owner)).not.toContain("administrator");
  });

  it("keeps the changes insert-only, and written by the function alone", async () => {
    const forged = await heir.db.from("project_owner_change").insert({
      project_id: projectId,
      from_user_id: heir.userId,
      to_user_id: second.userId,
      author_id: heir.userId,
      by_deployment_admin: false,
      reason: "By hand",
    } as never);
    expect(code(forged)).toBe("42501");
    const service = serviceClient();
    expect(
      (
        await service
          .from("project_owner_change")
          .update({ reason: "x" } as never)
          .eq("id", changeId)
      ).error,
    ).not.toBeNull();
    expect(
      (await service.from("project_owner_change").delete().eq("id", changeId)).error,
    ).not.toBeNull();
    // Nobody changes the owner of a project by hand either.
    const direct = await heir.db
      .from("project")
      .update({ owner_id: second.userId } as never)
      .eq("id", projectId)
      .select("id");
    expect(direct.error !== null || direct.data?.length === 0).toBe(true);
    // Nor the server's service role, which would leave no trace.
    const served = await service
      .from("project")
      .update({ owner_id: second.userId } as never)
      .eq("id", projectId);
    expect(code(served)).toBe("42501");
    expect(ownerOf()).toBe(heir.userId);
  });
});

describe("a transfer by a deployment administrator", () => {
  it("lists every project by name and owner, and reads nothing of it", async () => {
    const rows = await must(admin.db.rpc("transferable_projects"));
    const row = rows.find((r) => r.project_id === projectId);
    expect(row).toMatchObject({ name: "Ownership", owner_email: heir.email });
    expect(candidates(row)).toEqual([owner.email, second.email, approver.email].sort());
    expect(await must(admin.db.from("project").select("id").eq("id", projectId))).toEqual([]);
  });

  it("passes the project of an owner who left, and says who did it", async () => {
    // The owner's account is disabled: refused, even while its token lives.
    ownerSql(`update auth.users set banned_until = now() + interval '10 years'
      where id = '${heir.userId}'`);
    expect(code(await transfer(heir, owner))).toBe("42501");
    expect(ownerOf()).toBe(heir.userId);
    const changeId = await must(transfer(admin, second, "Owner left the company"));
    expect(ownerOf()).toBe(second.userId);
    // The administrator role comes with its change manager sibling, beside the contributor's.
    expect(await roles(second)).toEqual(["administrator", "change_manager", "checker", "producer"]);
    const row = ownerSql(`select from_user_id || ' ' || to_user_id || ' ' || author_id || ' ' ||
      by_deployment_admin from public.project_owner_change where id = '${changeId}'`).trim();
    expect(row).toBe(`${heir.userId} ${second.userId} ${admin.userId} true`);
    // The administrator gained no membership, no role and no read by it.
    expect(await roles(admin)).toEqual([]);
    expect(await must(admin.db.from("project").select("id").eq("id", projectId))).toEqual([]);
    // Its own act is the one change it reads.
    expect(
      (await must(admin.db.from("project_owner_change").select("id"))).map((r) => r.id),
    ).toContain(changeId);
    ownerSql(`update auth.users set banned_until = null where id = '${heir.userId}'`);
  });

  it("lets the new owner put the former one out of the project", async () => {
    await ok(
      second.db.rpc("revoke_party_member", { p_project_id: projectId, p_user_id: heir.userId }),
    );
    expect(await must(heir.db.from("project").select("id").eq("id", projectId))).toEqual([]);
    // Out of the project, it still reads the change that took the project from it.
    const mine = await must(
      heir.db
        .from("project_owner_change")
        .select("from_user_id, reason")
        .eq("project_id", projectId),
    );
    expect(mine).toEqual([{ from_user_id: heir.userId, reason: "Owner left the company" }]);
  });

  it("records an owner who is also a deployment administrator as the owner it is", async () => {
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${second.userId}', 'grant', 'Admin', 'Operator')`);
    const changeId = await must(transfer(second, owner, "Back to its first owner"));
    const flag = ownerSql(`select by_deployment_admin from public.project_owner_change
      where id = '${changeId}'`).trim();
    expect(flag).toBe("f");
    expect(ownerOf()).toBe(owner.userId);
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${second.userId}', 'revoke', 'Admin', 'Operator')`);
  });
});

describe("roles beside the administrator role", () => {
  const sqlError = (query: string) => {
    try {
      ownerSql(query);
      return "";
    } catch (error) {
      return String(error);
    }
  };

  it("writes the whole bundle on every path, not by grant_role alone", async () => {
    // An administrator may check and approve: the bundles are written by the database itself.
    const roleOf = (who: Account) =>
      ownerSql(`select string_agg(role::text, ',' order by role::text) from public.project_member
        where project_id = '${projectId}' and user_id = '${who.userId}'`);
    const [lead, contributor] = await Promise.all([newUser(), newUser()]);
    for (const [who, role] of [
      [lead, "administrator"],
      [contributor, "checker"],
    ] as const)
      expect(
        sqlError(`insert into public.project_member (project_id, user_id, role)
          values ('${projectId}', '${who.userId}', '${role}')`),
      ).toBe("");
    expect(roleOf(lead)).toBe("administrator,change_manager");
    expect(roleOf(contributor)).toBe("checker,producer");
    // Removing one row of a bundle removes the other.
    expect(
      sqlError(`delete from public.project_member where project_id = '${projectId}'
        and user_id = '${contributor.userId}' and role = 'producer'`),
    ).toBe("");
    expect(roleOf(contributor)).toBe("");
    // A retired role is written by no path.
    for (const retired of ["compliance_officer", "management"])
      expect(
        sqlError(`insert into public.project_member (project_id, user_id, role)
          values ('${projectId}', '${stranger.userId}', '${retired}')`),
      ).toMatch(/is no longer granted/);
  });

  it("lets a contributor and an approver receive the project, with the administrator role beside theirs", async () => {
    const [first, contributor, approving] = await Promise.all([newUser(), newUser(), newUser()]);
    const project = (
      await must(first.db.from("project").insert({ name: "Roles to own" }).select("id").single())
    ).id;
    const internal = (
      await must(
        first.db
          .from("party")
          .select("id")
          .eq("project_id", project)
          .eq("kind", "internal")
          .single(),
      )
    ).id;
    for (const [who, role] of [
      [contributor, "checker"],
      [approving, "approver"],
    ] as const) {
      await must(first.db.rpc("add_party_member", { p_party_id: internal, p_email: who.email }));
      await must(
        first.db.rpc("grant_role", { p_project_id: project, p_email: who.email, p_role: role }),
      );
    }
    const heldBy = (who: Account) =>
      ownerSql(`select string_agg(role::text, ',' order by role::text) from public.project_member
        where project_id = '${project}' and user_id = '${who.userId}'`);
    await must(
      first.db.rpc("transfer_project_ownership", {
        p_project_id: project,
        p_to: contributor.userId,
        p_reason: "To a contributor",
      }),
    );
    expect(heldBy(contributor)).toBe("administrator,change_manager,checker,producer");
    await must(
      contributor.db.rpc("transfer_project_ownership", {
        p_project_id: project,
        p_to: approving.userId,
        p_reason: "To an approver",
      }),
    );
    expect(heldBy(approving)).toBe("administrator,approver,change_manager");
    expect(ownerSql(`select owner_id from public.project where id = '${project}'`).trim()).toBe(
      approving.userId,
    );
  });

  it("keeps the administrator role of an account a transfer makes the owner", async () => {
    // A project of its own: the test before leaves the owner to whichever session came first.
    const [first, next, other] = await Promise.all([newUser(), newUser(), newUser()]);
    const project = (
      await must(first.db.from("project").insert({ name: "Revocation" }).select("id").single())
    ).id;
    const internal = (
      await must(
        first.db
          .from("party")
          .select("id")
          .eq("project_id", project)
          .eq("kind", "internal")
          .single(),
      )
    ).id;
    for (const who of [next, other]) {
      await must(first.db.rpc("add_party_member", { p_party_id: internal, p_email: who.email }));
      await must(
        first.db.rpc("grant_role", {
          p_project_id: project,
          p_email: who.email,
          p_role: "administrator",
        }),
      );
    }
    // One session passes the project to `next`, already an administrator, and stays open for
    // two seconds; meanwhile another administrator takes that role from `next`. The revocation
    // waits for the transfer and then meets an owner.
    const claims = JSON.stringify({ sub: first.userId, aal: "aal2", role: "authenticated" });
    const session = spawn(
      "psql",
      [
        DB_URL,
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        `begin;
         select set_config('request.jwt.claims', '${claims}', true);
         set local role authenticated;
         select public.transfer_project_ownership('${project}', '${next.userId}', 'Race');
         select pg_sleep(2);
         commit;`,
      ],
      { stdio: "ignore" },
    );
    const transferred = new Promise<boolean>((resolve) =>
      session.on("close", (status) => resolve(status === 0)),
    );
    await new Promise((resolve) => setTimeout(resolve, 700));
    const revoked = await other.db.rpc("revoke_role", {
      p_project_id: project,
      p_user_id: next.userId,
      p_role: "administrator",
    });
    expect(await transferred).toBe(true);
    expect(ownerSql(`select owner_id from public.project where id = '${project}'`).trim()).toBe(
      next.userId,
    );
    expect(revoked.error?.message).toMatch(/this administrator role cannot be removed/);
    expect(
      ownerSql(`select count(*) from public.project_member where project_id = '${project}'
        and user_id = '${next.userId}' and role = 'administrator'`).trim(),
    ).toBe("1");
  });
});
