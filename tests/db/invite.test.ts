import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { inviteAs, reissueAs } from "@/lib/parties/invite.server";
import { piece } from "./access-setup";
import { anonClient, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R11: an administrator adds an account by e-mail; a new e-mail gets an account and a link.

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let projectId: string;
let internal: string;
let office: string;
let A: string;

const email = () => `invite-${randomUUID()}@example.test`;
const accounts = (address: string) =>
  ownerSql(`select count(*) from auth.users where email = '${address}'`);
const tokenOf = (link: string | null | undefined) =>
  new URLSearchParams(link?.split("?")[1]).get("token_hash") ?? "";

beforeAll(async () => {
  owner = await newUser();
  projectId = (
    await must(owner.db.from("project").insert({ name: "Invite" }).select("id").single())
  ).id;
  A = await must(
    owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "A",
      p_name: "Lot A",
      p_trade: "hvac",
    }),
  );
  await piece(owner.db, projectId, "cctp", [A], "Les gaines sont galvanisees.");
  internal = (await must(owner.db.from("party").select("id").eq("project_id", projectId).single()))
    .id;
  office = await must(owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE" }));
});

describe("inviting an account", () => {
  it("creates the account in the party and gives a link that opens it once", async () => {
    const address = email();
    const done = await inviteAs(owner.db, serviceClient(), {
      partyId: internal,
      email: address,
      workPackageIds: null,
      confirmedIds: null,
    });
    expect(done).toMatchObject({ ok: true });
    const link = done.ok ? done.link : null;
    expect(link).toMatch(/^\/invite\?token_hash=/);
    const members = await must(owner.db.rpc("party_members", { p_project_id: projectId }));
    expect(members.find((m) => m.email === address)).toMatchObject({ scope_all: true });
    const opened = anonClient();
    const first = await opened.auth.verifyOtp({ token_hash: tokenOf(link), type: "invite" });
    expect(first.error).toBeNull();
    const again = await anonClient().auth.verifyOtp({ token_hash: tokenOf(link), type: "invite" });
    expect(again.error).not.toBeNull();
  });

  it("deletes the account it created when the party refuses it", async () => {
    const address = email();
    // The read list of package A names the CCTP: an empty confirmation is stale.
    const done = await inviteAs(owner.db, serviceClient(), {
      partyId: office,
      email: address,
      workPackageIds: [A],
      confirmedIds: [],
    });
    expect(done).toEqual({ ok: false, error: "staleList" });
    expect(accounts(address)).toBe("0");
  });

  it("creates nothing for someone who is not an administrator of the project", async () => {
    const stranger = await newUser();
    const address = email();
    const done = await inviteAs(stranger.db, serviceClient(), {
      partyId: internal,
      email: address,
      workPackageIds: null,
      confirmedIds: null,
    });
    expect(done).toEqual({ ok: false, error: "forbidden" });
    expect(accounts(address)).toBe("0");
  });

  it("refuses an account another project invited until it is opened (S1), and links again (S5)", async () => {
    const other = await newUser();
    const otherProject = (
      await must(other.db.from("project").insert({ name: "Other" }).select("id").single())
    ).id;
    const otherParty = (
      await must(other.db.from("party").select("id").eq("project_id", otherProject).single())
    ).id;
    const address = email();
    const invited = await inviteAs(other.db, serviceClient(), {
      partyId: otherParty,
      email: address,
      workPackageIds: null,
      confirmedIds: null,
    });
    expect(invited).toMatchObject({ ok: true });
    // Our administrator cannot take the unopened account: whoever holds its link would open both.
    const ours = { partyId: internal, email: address, workPackageIds: null, confirmedIds: null };
    expect(await inviteAs(owner.db, serviceClient(), ours)).toEqual({
      ok: false,
      error: "partyRule",
    });
    const direct = await owner.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: address,
    });
    expect(direct.error?.code).toBe("AR030");
    // Its own administrator issues a new link; the first one no longer opens it.
    const userId = ownerSql(`select id from auth.users where email = '${address}'`);
    const again = await reissueAs(other.db, serviceClient(), { projectId: otherProject, userId });
    expect(again).toMatchObject({ ok: true });
    const stale = await anonClient().auth.verifyOtp({
      token_hash: tokenOf(invited.ok ? invited.link : null),
      type: "invite",
    });
    expect(stale.error).not.toBeNull();
    const opened = await anonClient().auth.verifyOtp({
      token_hash: tokenOf(again.ok ? again.link : null),
      type: "invite",
    });
    expect(opened.error).toBeNull();
    // Opened but without a password or a second factor: a recovery link, by its project only.
    const recovery = await reissueAs(other.db, serviceClient(), {
      projectId: otherProject,
      userId,
    });
    expect(recovery.ok && recovery.link).toMatch(/&type=recovery$/);
    expect(await reissueAs(owner.db, serviceClient(), { projectId, userId })).toEqual({
      ok: false,
      error: "operatorOnly",
    });
    // Opened: it joins our project as an account that signs in as usual.
    expect(await inviteAs(owner.db, serviceClient(), ours)).toEqual({ ok: true, link: null });
    // In two projects now: neither administrator issues a link any more.
    expect(await reissueAs(other.db, serviceClient(), { projectId: otherProject, userId })).toEqual(
      { ok: false, error: "operatorOnly" },
    );
  });

  it("issues a new link only for an invited account that holds nothing else (V1)", async () => {
    const service = serviceClient();
    const reissue = (userId: string) => reissueAs(owner.db, service, { projectId, userId });
    const invited = async () => {
      const address = email();
      const done = await inviteAs(owner.db, service, {
        partyId: internal,
        email: address,
        workPackageIds: null,
        confirmedIds: null,
      });
      expect(done).toMatchObject({ ok: true });
      return { address, userId: ownerSql(`select id from auth.users where email = '${address}'`) };
    };
    // Allowed: invited from this screen, nothing else.
    const plain = await invited();
    expect(await reissue(plain.userId)).toMatchObject({ ok: true });
    // An account the operator created (confirmed, no factor yet), then given a role.
    const created = await service.auth.admin.createUser({
      email: email(),
      password: `pw-${randomUUID()}`,
      email_confirm: true,
    });
    if (created.error) throw created.error;
    await must(
      owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: created.data.user.email ?? "",
        p_role: "checker",
      }),
    );
    expect(await reissue(created.data.user.id)).toEqual({ ok: false, error: "operatorOnly" });
    // An invited account that holds a role.
    const withRole = await invited();
    await must(
      owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: withRole.address,
        p_role: "approver",
      }),
    );
    expect(await reissue(withRole.userId)).toEqual({ ok: false, error: "operatorOnly" });
    // An invited account that owns a project.
    const owning = await invited();
    ownerSql(`insert into public.project (name, owner_id) values ('Own', '${owning.userId}')`);
    expect(await reissue(owning.userId)).toEqual({ ok: false, error: "operatorOnly" });
    // An invited account with a deployment right.
    const deploymentAdmin = await invited();
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${deploymentAdmin.userId}', 'grant', 'X', 'Operator')`);
    expect(await reissue(deploymentAdmin.userId)).toEqual({ ok: false, error: "operatorOnly" });
    // A colleague who signed up and set a factor: not invited from this screen.
    const colleague = await newUser();
    await inviteAs(owner.db, service, {
      partyId: internal,
      email: colleague.email,
      workPackageIds: null,
      confirmedIds: null,
    });
    expect(await reissue(colleague.userId)).toEqual({ ok: false, error: "operatorOnly" });
  });

  it("refuses a role to an account another project invited until it is opened (V2)", async () => {
    const other = await newUser();
    const otherProject = (
      await must(other.db.from("project").insert({ name: "Other" }).select("id").single())
    ).id;
    const otherParty = (
      await must(other.db.from("party").select("id").eq("project_id", otherProject).single())
    ).id;
    const address = email();
    await inviteAs(other.db, serviceClient(), {
      partyId: otherParty,
      email: address,
      workPackageIds: null,
      confirmedIds: null,
    });
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: address,
      p_role: "producer",
    });
    expect(granted.error?.code).toBe("AR030");
  });
});
