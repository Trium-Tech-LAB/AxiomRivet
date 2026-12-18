import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { openInvitationWith } from "@/lib/account.server";
import { inviteAs, reissueAs } from "@/lib/parties/invite.server";
import { mailEnv, waitForMessage } from "../mail";
import { totp } from "../totp";
import { piece } from "./access-setup";
import { anonClient, type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R31: an administrator invites an address, with or without an account; the invitation grants
// the party, its work packages and the role only once accepted, under that address, at aal2.
// R11's copied-link accounts (created at once) keep their own new-link path, tested at the end.

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let projectId: string;
let internal: string;
let office: string;
let A: string;
const PROJECT = `Invite ${randomUUID()}`;

const email = () => `invite-${randomUUID()}@example.test`;
const accounts = (address: string) =>
  ownerSql(`select count(*) from auth.users where email = '${address}'`);
const tokenOf = (link: string | null | undefined, name = "token") =>
  new URLSearchParams(link?.split("?")[1]).get(name) ?? "";
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const invite = (db: Db, input: Partial<Parameters<typeof inviteAs>[2]> & { email: string }) =>
  inviteAs(db, serviceClient(), {
    partyId: internal,
    workPackageIds: null,
    confirmedIds: null,
    role: null,
    locale: "en",
    ...input,
  });
const readList = async (ids: string[]) =>
  (
    await must(owner.db.rpc("party_read_list", { p_party_id: office, p_work_package_ids: ids }))
  ).map((r) => r.id);

/** Opens the invitation as a new browser would, then passes the second factor (enrols one). */
async function openAndEnrol(token: string, password = `pw-${randomUUID()}`) {
  const db = anonClient();
  expect(await openInvitationWith(db, serviceClient(), { token, password })).toEqual({
    error: null,
  });
  const factor = await must(db.auth.mfa.enroll({ factorType: "totp" }));
  await must(
    db.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) }),
  );
  return db;
}

beforeAll(async () => {
  owner = await newUser();
  projectId = (await must(owner.db.from("project").insert({ name: PROJECT }).select("id").single()))
    .id;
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

const saved = { ...process.env };
afterEach(() => {
  for (const key of ["AXR_SMTP_URL", "AXR_MAIL_FROM", "AXR_PUBLIC_URL"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("inviting an address (R31)", () => {
  it("grants nothing until the invited person accepts, once, at aal2", async () => {
    const address = email();
    const done = await invite(owner.db, { email: address, role: "producer" });
    expect(done).toEqual({ ok: true, link: expect.stringMatching(/^\/join\?token=/), mail: "off" });
    const token = tokenOf(done.ok ? done.link : null);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // No account yet, and only the token's SHA-256 is stored.
    expect(accounts(address)).toBe("0");
    expect(ownerSql(`select token_hash from public.invitation where email = '${address}'`)).toBe(
      sha256(token),
    );
    expect(ownerSql(`select count(*) from public.invitation where token_hash = '${token}'`)).toBe(
      "0",
    );
    const pending = await must(owner.db.rpc("project_invitations", { p_project_id: projectId }));
    expect(pending.find((i) => i.email === address)).toMatchObject({ role: "producer" });

    // Opened: an account, signed in at aal1, that the invitation has not let in yet.
    const db = anonClient();
    const password = `pw-${randomUUID()}`;
    expect(await openInvitationWith(db, serviceClient(), { token, password })).toEqual({
      error: null,
    });
    expect(accounts(address)).toBe("1");
    const early = await db.rpc("accept_invitation", { p_token: token });
    expect(early.error?.code).toBe("42501");
    const factor = await must(db.auth.mfa.enroll({ factorType: "totp" }));
    await must(
      db.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) }),
    );
    expect(await must(db.rpc("my_roles", { p_project_id: projectId }))).toEqual([]);
    expect(await must(db.from("project").select("id").eq("id", projectId))).toEqual([]);

    // Accepted: the party, every work package and the role.
    expect(await must(db.rpc("accept_invitation", { p_token: token }))).toBe(projectId);
    // The role is a contributor's: its bundle, the producer and the checker, is granted whole.
    expect((await must(db.rpc("my_roles", { p_project_id: projectId }))).sort()).toEqual([
      "checker",
      "producer",
    ]);
    const members = await must(owner.db.rpc("party_members", { p_project_id: projectId }));
    expect(members.find((m) => m.email === address)).toMatchObject({
      party_id: internal,
      scope_all: true,
    });
    // Single use: neither accepted again nor opened again.
    expect((await db.rpc("accept_invitation", { p_token: token })).error?.code).toBe("AR033");
    expect(
      await openInvitationWith(anonClient(), serviceClient(), { token, password: "pw-another-1" }),
    ).toEqual({ error: "invitationInvalid" });
    const after = await must(owner.db.rpc("project_invitations", { p_project_id: projectId }));
    expect(after.find((i) => i.email === address)).toBeUndefined();
  });

  it("answers the same for an address that has an account, which accepts with its own password", async () => {
    const colleague = await newUser();
    const fresh = await invite(owner.db, { email: email() });
    const existing = await invite(owner.db, { email: colleague.email });
    for (const done of [fresh, existing])
      expect(done).toEqual({
        ok: true,
        link: expect.stringMatching(/^\/join\?token=/),
        mail: "off",
      });
    const token = tokenOf(existing.ok ? existing.link : null);
    // Signed in already, the account reads nothing of the project before it accepts.
    expect(await must(colleague.db.from("project").select("id").eq("id", projectId))).toEqual([]);
    const db = anonClient();
    expect(
      await openInvitationWith(db, serviceClient(), { token, password: "pw-not-the-one" }),
    ).toEqual({ error: "passwordWrong" });
    expect(
      await openInvitationWith(db, serviceClient(), { token, password: colleague.password }),
    ).toEqual({ error: null });
    expect((await db.rpc("accept_invitation", { p_token: token })).error?.code).toBe("42501");
    await must(
      db.auth.mfa.challengeAndVerify({
        factorId: colleague.factorId,
        code: totp(colleague.secret),
      }),
    );
    expect(await must(db.rpc("accept_invitation", { p_token: token }))).toBe(projectId);
    expect(await must(colleague.db.from("project").select("id").eq("id", projectId))).toHaveLength(
      1,
    );
  });

  it("refuses a guessed token, another account, a withdrawn and an expired invitation", async () => {
    const stranger = await newUser();
    const guessed = randomBytes(32).toString("base64url");
    expect((await stranger.db.rpc("accept_invitation", { p_token: guessed })).error?.code).toBe(
      "AR033",
    );
    expect(
      await openInvitationWith(anonClient(), serviceClient(), {
        token: guessed,
        password: "pw-x-1234",
      }),
    ).toEqual({ error: "invitationInvalid" });

    // Someone else's invitation, even with its token.
    const other = await invite(owner.db, { email: email() });
    const otherToken = tokenOf(other.ok ? other.link : null);
    expect((await stranger.db.rpc("accept_invitation", { p_token: otherToken })).error?.code).toBe(
      "AR033",
    );

    // Withdrawn, then invited again: only the latest link works.
    const address = email();
    const first = await invite(owner.db, { email: address });
    const second = await invite(owner.db, { email: address });
    expect(
      await openInvitationWith(anonClient(), serviceClient(), {
        token: tokenOf(first.ok ? first.link : null),
        password: "pw-x-1234",
      }),
    ).toEqual({ error: "invitationInvalid" });
    const db = await openAndEnrol(tokenOf(second.ok ? second.link : null));
    const id = ownerSql(`select id from public.invitation where email = '${address}'
      and withdrawn_at is null`);
    expect((await owner.db.rpc("withdraw_invitation", { p_invitation_id: id })).error).toBeNull();
    expect(
      (await db.rpc("accept_invitation", { p_token: tokenOf(second.ok ? second.link : null) }))
        .error?.code,
    ).toBe("AR033");

    // Expired.
    const late = await newUser();
    const lateToken = randomBytes(32).toString("base64url");
    ownerSql(`insert into public.invitation (project_id, party_id, email, locale, token_hash,
      expires_at, created_by) values ('${projectId}', '${internal}', '${late.email}', 'en',
      '${sha256(lateToken)}', now() - interval '1 second', '${owner.userId}')`);
    expect((await late.db.rpc("accept_invitation", { p_token: lateToken })).error?.code).toBe(
      "AR033",
    );
  });

  it("refuses an invitation whose inviter is no longer an administrator", async () => {
    const admin = await newUser();
    await must(
      owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: admin.email,
        p_role: "administrator",
      }),
    );
    const done = await invite(admin.db, { email: email() });
    const token = tokenOf(done.ok ? done.link : null);
    const revoked = await owner.db.rpc("revoke_role", {
      p_project_id: projectId,
      p_user_id: admin.userId,
      p_role: "administrator",
    });
    expect(revoked.error).toBeNull();
    const db = await openAndEnrol(token);
    expect((await db.rpc("accept_invitation", { p_token: token })).error?.code).toBe("AR033");
  });

  it("checks the party rules when inviting, and keeps an office's account to its packages", async () => {
    // Nobody but an administrator invites; nothing is created.
    const stranger = await newUser();
    const nobody = email();
    expect(await invite(stranger.db, { email: nobody })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(ownerSql(`select count(*) from public.invitation where email = '${nobody}'`)).toBe("0");
    // An office: a list of packages, confirmed as it stands, and no role.
    const address = email();
    const asOffice = { email: address, partyId: office, workPackageIds: [A] };
    expect(await invite(owner.db, { ...asOffice, confirmedIds: [] })).toEqual({
      ok: false,
      error: "staleList",
    });
    expect(
      await invite(owner.db, { ...asOffice, confirmedIds: await readList([A]), role: "producer" }),
    ).toEqual({ ok: false, error: "partyRule" });
    // A limited account of ours takes no administrator role.
    expect(
      await invite(owner.db, { email: email(), workPackageIds: [A], role: "administrator" }),
    ).toEqual({ ok: false, error: "partyRule" });
    const done = await invite(owner.db, { ...asOffice, confirmedIds: await readList([A]) });
    const db = await openAndEnrol(tokenOf(done.ok ? done.link : null));
    await must(db.rpc("accept_invitation", { p_token: tokenOf(done.ok ? done.link : null) }));
    const members = await must(owner.db.rpc("party_members", { p_project_id: projectId }));
    expect(members.find((m) => m.email === address)).toMatchObject({
      party_id: office,
      scope_all: false,
      work_package_ids: [A],
    });
    // A member already: a second invitation is refused.
    expect(await invite(owner.db, { email: address })).toEqual({ ok: false, error: "partyRule" });
  });

  it("keeps an address invited to an office external before it accepts (review M1)", async () => {
    const address = email();
    const done = await invite(owner.db, {
      email: address,
      partyId: office,
      workPackageIds: [A],
      confirmedIds: await readList([A]),
    });
    const token = tokenOf(done.ok ? done.link : null);
    // The account exists once the link is opened, and passes its second factor, but holds nothing.
    const db = await openAndEnrol(token);
    // It creates no project instead of accepting, and another project gives it no role.
    expect((await db.from("project").insert({ name: `M1 ${randomUUID()}` })).error?.code).toBe(
      "AR030",
    );
    const other = await newUser();
    const otherProject = (
      await must(
        other.db
          .from("project")
          .insert({ name: `M1 ${randomUUID()}` })
          .select("id")
          .single(),
      )
    ).id;
    expect(
      (
        await other.db.rpc("grant_role", {
          p_project_id: otherProject,
          p_email: address,
          p_role: "producer",
        })
      ).error?.code,
    ).toBe("AR030");
    // Withdrawn, the invitation still keeps the account external.
    const withdrawn = ownerSql(
      `select id from public.invitation where email = '${address}' and accepted_at is null`,
    );
    expect(
      (await owner.db.rpc("withdraw_invitation", { p_invitation_id: withdrawn })).error,
    ).toBeNull();
    expect((await db.from("project").insert({ name: `M1 ${randomUUID()}` })).error?.code).toBe(
      "AR030",
    );
    // A new invitation to the office is still accepted.
    const again = await invite(owner.db, {
      email: address,
      partyId: office,
      workPackageIds: [A],
      confirmedIds: await readList([A]),
    });
    await must(db.rpc("accept_invitation", { p_token: tokenOf(again.ok ? again.link : null) }));
    const members = await must(owner.db.rpc("party_members", { p_project_id: projectId }));
    expect(members.find((m) => m.email === address)).toMatchObject({ party_id: office });
  });

  it("caps the invitations of one address in an hour (review S3)", async () => {
    const address = email();
    for (let i = 0; i < 3; i++)
      expect(await invite(owner.db, { email: address })).toMatchObject({ ok: true });
    expect(await invite(owner.db, { email: address })).toEqual({ ok: false, error: "tooMany" });
  });

  it("counts an office's pending invitation when a piece is linked to its package", async () => {
    const pendingOffice = await must(
      owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE pending" }),
    );
    const B = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "B",
        p_name: "Lot B",
        p_trade: "hvac",
      }),
    );
    const document = await piece(owner.db, projectId, "cctp", [], "Objet du lot B.");
    const exposure = () =>
      owner.db.rpc("link_exposure", { p_document_id: document, p_work_package_id: B });
    expect((await exposure()).data).toEqual([]);
    const confirmed = (
      await must(
        owner.db.rpc("party_read_list", { p_party_id: pendingOffice, p_work_package_ids: [B] }),
      )
    ).map((r) => r.id);
    const done = await invite(owner.db, {
      email: email(),
      partyId: pendingOffice,
      workPackageIds: [B],
      confirmedIds: confirmed,
    });
    expect(done.ok).toBe(true);
    expect((await exposure()).data).toEqual([{ party_id: pendingOffice, name: "BE pending" }]);
  });

  it("is never written around the functions", async () => {
    const write = await owner.db.from("invitation").select("*");
    expect(write.error?.code).toBe("42501");
    expect(() =>
      ownerSql(
        `update public.invitation set email = 'x@example.test' where project_id = '${projectId}'`,
      ),
    ).toThrow();
  });
});

describe("the invitation e-mail (R31)", () => {
  it("goes to the mail catcher, in the chosen language, with no project name", async () => {
    Object.assign(process.env, mailEnv("http://localhost:3999"));
    const address = email();
    const done = await invite(owner.db, { email: address, locale: "fr" });
    expect(done).toEqual({ ok: true, link: null, mail: "sent" });
    const message = await waitForMessage(address);
    expect(message.Subject).toBe(translate("fr", "mail.invitation.subject"));
    expect(message.Text).toContain(owner.email);
    expect(message.Text).not.toContain(PROJECT);
    const link = message.Text.match(
      /http:\/\/localhost:3999(\/join\?token=[A-Za-z0-9_-]{43})/,
    )?.[1];
    expect(link).toBeDefined();
    const db = await openAndEnrol(tokenOf(link));
    expect(await must(db.rpc("accept_invitation", { p_token: tokenOf(link) }))).toBe(projectId);
  });

  it("gives the link to copy when sending fails", async () => {
    Object.assign(process.env, mailEnv("http://localhost:3999"), {
      AXR_SMTP_URL: "smtp://127.0.0.1:9",
    });
    const done = await invite(owner.db, { email: email() });
    expect(done).toEqual({
      ok: true,
      link: expect.stringMatching(/^\/join\?token=/),
      mail: "failed",
    });
  });
});

/** An account as R11's copied link made it before R31: created at once, then added to a party. */
async function legacyInvite(db: Db, partyId: string, address: string) {
  const service = serviceClient();
  const created = await service.auth.admin.generateLink({ type: "invite", email: address });
  if (created.error) throw created.error;
  await must(db.rpc("add_party_member", { p_party_id: partyId, p_email: address }));
  return {
    userId: created.data.user.id,
    link: `/invite?token_hash=${created.data.properties.hashed_token}`,
  };
}

describe("a new link for an account R11 invited (before R31)", () => {
  it("refuses an account another project invited until it is opened (S1), and links again (S5)", async () => {
    const other = await newUser();
    const otherProject = (
      await must(other.db.from("project").insert({ name: "Other" }).select("id").single())
    ).id;
    const otherParty = (
      await must(other.db.from("party").select("id").eq("project_id", otherProject).single())
    ).id;
    const address = email();
    const invited = await legacyInvite(other.db, otherParty, address);
    // Our administrator cannot take the unopened account: whoever holds its link would open both.
    const direct = await owner.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: address,
    });
    expect(direct.error?.code).toBe("AR030");
    // Its own administrator issues a new link; the first one no longer opens it.
    const { userId } = invited;
    const again = await reissueAs(other.db, serviceClient(), { projectId: otherProject, userId });
    expect(again).toMatchObject({ ok: true });
    const stale = await anonClient().auth.verifyOtp({
      token_hash: tokenOf(invited.link, "token_hash"),
      type: "invite",
    });
    expect(stale.error).not.toBeNull();
    const opened = await anonClient().auth.verifyOtp({
      token_hash: tokenOf(again.ok ? again.link : null, "token_hash"),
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
    // Opened from a link its administrator handed over (review M2): our project reaches it only
    // through an invitation the account accepts, not by its address.
    const added = await owner.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: address,
    });
    expect(added.error?.code).toBe("AR290");
    // An account in two projects (as one could be before the mark): neither administrator issues
    // a link any more.
    ownerSql(`insert into public.party_member (project_id, user_id, party_id, scope_all)
      values ('${projectId}', '${userId}', '${internal}', true)`);
    expect(await reissueAs(other.db, serviceClient(), { projectId: otherProject, userId })).toEqual(
      { ok: false, error: "operatorOnly" },
    );
  });

  it("issues a new link only for an invited account that holds nothing else (V1)", async () => {
    const service = serviceClient();
    const reissue = (userId: string) => reissueAs(owner.db, service, { projectId, userId });
    const invited = async () => {
      const address = email();
      return { address, ...(await legacyInvite(owner.db, internal, address)) };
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
    // An account that accepted an R31 invitation was not invited by R11's link.
    const accepted = email();
    const done = await invite(owner.db, { email: accepted });
    const db = await openAndEnrol(tokenOf(done.ok ? done.link : null));
    await must(db.rpc("accept_invitation", { p_token: tokenOf(done.ok ? done.link : null) }));
    const acceptedId = ownerSql(`select id from auth.users where email = '${accepted}'`);
    expect(await reissue(acceptedId)).toEqual({ ok: false, error: "operatorOnly" });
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
    await legacyInvite(other.db, otherParty, address);
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: address,
      p_role: "producer",
    });
    expect(granted.error?.code).toBe("AR030");
  });
});
