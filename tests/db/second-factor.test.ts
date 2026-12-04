import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { actOnAccountAs } from "@/lib/accounts.server";
import { totp } from "../totp";
import { anonClient, newUser, ownerSql, serviceClient } from "./helpers";

// R2 through the API, as the application reaches the database. Needs the migration
// 20261204150000_second_factor applied; tests/db/second-factor-migration.test.ts checks it on a
// scratch database.

/** A second session of `account`, signed in with its password only: `aal1`. */
async function passwordOnly(account: { email: string; password: string }) {
  const db = anonClient();
  const { error } = await db.auth.signInWithPassword(account);
  if (error) throw error;
  expect((await db.auth.mfa.getAuthenticatorAssuranceLevel()).data?.currentLevel).toBe("aal1");
  return db;
}

function grantAdmin(userId: string) {
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
    values ('${userId}', 'grant', 'Admin', 'Operator')`);
}

describe("an aal1 session", () => {
  it("is refused a read and a write by the database, with 42501", async () => {
    const owner = await newUser();
    const project = await owner.db
      .from("project")
      .insert({ name: `Fabricated ${randomUUID()}`, owner_id: owner.userId })
      .select("id")
      .single();
    expect(project.error).toBeNull();

    const aal1 = await passwordOnly(owner);
    const read = await aal1
      .from("project")
      .select("id")
      .eq("id", project.data?.id ?? "");
    expect(read.error?.code).toBe("42501");
    expect(read.error?.message).toBe("a second factor is required");
    const write = await aal1.from("project").insert({ name: "Another", owner_id: owner.userId });
    expect(write.error?.code).toBe("42501");
    const rpc = await aal1.rpc("my_roles", { p_project_id: project.data?.id ?? "" });
    expect(rpc.error?.code).toBe("42501");

    // The same account once its factor is verified.
    const verified = await aal1.auth.mfa.challengeAndVerify({
      factorId: owner.factorId,
      code: totp(owner.secret, Date.now() + 30_000),
    });
    expect(verified.error).toBeNull();
    expect(
      (
        await aal1
          .from("project")
          .select("id")
          .eq("id", project.data?.id ?? "")
      ).data,
    ).toEqual([{ id: project.data?.id }]);
  });
});

describe("account actions", () => {
  it("a disabled account is refused at its next refresh and sign-in", async () => {
    const [admin, target] = [await newUser(), await newUser()];
    grantAdmin(admin.userId);
    expect(await actOnAccountAs(admin.db, serviceClient(), target.userId, "disable")).toEqual({
      ok: true,
    });
    // Its sessions are ended, and the account is banned: Auth refuses on either ground.
    expect(["refresh_token_not_found", "session_not_found", "user_banned"]).toContain(
      (await target.db.auth.refreshSession()).error?.code,
    );
    expect((await anonClient().auth.signInWithPassword(target)).error?.code).toBe("user_banned");
  });

  it("a factor reset appears in the audit chain and ends the account's sessions", async () => {
    const [admin, target] = [await newUser(), await newUser()];
    grantAdmin(admin.userId);
    const stolen = await passwordOnly(target);
    expect(await actOnAccountAs(admin.db, serviceClient(), target.userId, "reset_factor")).toEqual({
      ok: true,
    });
    expect(
      ownerSql(`select e.actor_id || ' ' || a.action from public.audit_event e
        join public.account_action a on a.id::text = e.row_id
        where e.table_name = 'account_action' and a.user_id = '${target.userId}'`),
    ).toBe(`${admin.userId} reset_factor`);
    expect(
      (await serviceClient().auth.admin.mfa.listFactors({ userId: target.userId })).data,
    ).toEqual({ factors: [] });
    // A session opened with the password before the reset cannot enrol a new factor.
    expect((await stolen.auth.mfa.enroll({ factorType: "totp" })).error).not.toBeNull();
  });

  it("are refused to an aal1 administrator and to a non-administrator", async () => {
    const [admin, target] = [await newUser(), await newUser()];
    grantAdmin(admin.userId);
    const aal1 = await passwordOnly(admin);
    expect(await actOnAccountAs(aal1, serviceClient(), target.userId, "disable")).toEqual({
      ok: false,
    });
    expect(await actOnAccountAs(target.db, serviceClient(), admin.userId, "disable")).toEqual({
      ok: false,
    });
    expect((await anonClient().auth.signInWithPassword(target)).error).toBeNull();
  });
});

describe("enrolment", () => {
  it("is refused by Auth to a password-only session of an enrolled account", async () => {
    const account = await newUser();
    const aal1 = await passwordOnly(account);
    expect((await aal1.auth.mfa.enroll({ factorType: "totp" })).error).not.toBeNull();
    expect((await aal1.auth.mfa.unenroll({ factorId: account.factorId })).error).not.toBeNull();
  });
});

describe("TOTP codes", () => {
  it("are claimed once per factor, so a replayed code is refused", async () => {
    const account = await newUser();
    const aal1 = await passwordOnly(account);
    const code = totp(account.secret);
    const claim = () =>
      aal1.rpc("claim_totp_code", { p_factor_id: account.factorId, p_code: code });
    expect((await claim()).data).toBe(true);
    expect((await claim()).data).toBe(false);
  });
});
