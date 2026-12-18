import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { openInvitationWith } from "@/lib/account.server";
import { inviteAs, reissueAs } from "@/lib/parties/invite.server";
import { mailEnv, waitForMessage } from "../mail";
import { totp } from "../totp";
import { anonClient, type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// Review M2: an invitation link handed to the inviter (e-mail off, or sending failed) proves
// nothing of the address. The account it opens is marked; another project then reaches it only
// through an invitation the account accepts, never by its address alone.

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
let projectId: string;
let internal: string;

const email = () => `copied-${randomUUID()}@example.test`;
const tokenOf = (link: string | null | undefined) =>
  new URLSearchParams(link?.split("?")[1]).get("token") ?? "";
const invite = (db: Db, partyId: string, address: string, role: "producer" | null = null) =>
  inviteAs(db, serviceClient(), {
    partyId,
    email: address,
    workPackageIds: null,
    confirmedIds: null,
    role,
    locale: "en",
  });

/** Opens the invitation as a new browser would, then passes the second factor (enrols one). */
async function openAndEnrol(token: string) {
  const db = anonClient();
  expect(
    await openInvitationWith(db, serviceClient(), { token, password: `pw-${randomUUID()}` }),
  ).toEqual({ error: null });
  const factor = await must(db.auth.mfa.enroll({ factorType: "totp" }));
  await must(
    db.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) }),
  );
  return db;
}

beforeAll(async () => {
  owner = await newUser();
  projectId = (
    await must(owner.db.from("project").insert({ name: "Copied" }).select("id").single())
  ).id;
  internal = (await must(owner.db.from("party").select("id").eq("project_id", projectId).single()))
    .id;
});

const saved = { ...process.env };
afterEach(() => {
  for (const key of ["AXR_SMTP_URL", "AXR_MAIL_FROM", "AXR_PUBLIC_URL"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("an account opened from a copied link (review M2)", () => {
  const marker = (address: string) =>
    ownerSql(
      `select coalesce(raw_app_meta_data ->> 'opened_from_copied_link', 'none') from auth.users where email = '${address}'`,
    );
  async function otherProject() {
    const other = await newUser();
    const id = (
      await must(other.db.from("project").insert({ name: "Other" }).select("id").single())
    ).id;
    const party = (await must(other.db.from("party").select("id").eq("project_id", id).single()))
      .id;
    return { other, id, party };
  }

  it("is marked, and joins another project or takes a role there only by accepting an invitation", async () => {
    const address = email();
    const done = await invite(owner.db, internal, address, "producer");
    expect(done).toMatchObject({ ok: true, mail: "off" });
    const token = tokenOf(done.ok ? done.link : null);
    const db = await openAndEnrol(token);
    // Whoever held the link chose the password: the address was never proven by its mailbox.
    expect(marker(address)).toBe("true");
    expect(await must(db.rpc("accept_invitation", { p_token: token }))).toBe(projectId);
    // In the project whose invitation it accepted, it takes roles as any member does.
    await must(
      owner.db.rpc("grant_role", { p_project_id: projectId, p_email: address, p_role: "approver" }),
    );

    // Another project's administrator neither adds it nor grants it a role by its address.
    const { other, id, party } = await otherProject();
    const added = await other.db.rpc("add_party_member", { p_party_id: party, p_email: address });
    expect(added.error?.code).toBe("AR290");
    const granted = await other.db.rpc("grant_role", {
      p_project_id: id,
      p_email: address,
      p_role: "producer",
    });
    expect(granted.error?.code).toBe("AR290");
    expect(
      ownerSql(`select count(*) from public.project_member m join auth.users u
      on u.id = m.user_id where m.project_id = '${id}' and u.email = '${address}'`),
    ).toBe("0");

    // It is invited there instead, and joins once it accepts, signed in under the address.
    const again = await invite(other.db, party, address);
    const second = tokenOf(again.ok ? again.link : null);
    expect(await must(db.rpc("accept_invitation", { p_token: second }))).toBe(id);
    await must(
      other.db.rpc("grant_role", { p_project_id: id, p_email: address, p_role: "producer" }),
    );
  });

  it("is not marked when the link went to the mailbox alone", async () => {
    Object.assign(process.env, mailEnv("http://localhost:3999"));
    const address = email();
    expect(await invite(owner.db, internal, address)).toEqual({
      ok: true,
      link: null,
      mail: "sent",
    });
    const link = (await waitForMessage(address)).Text.match(
      /(\/join\?token=[A-Za-z0-9_-]{43})/,
    )?.[1];
    await openAndEnrol(tokenOf(link));
    expect(marker(address)).toBe("none");
    // An account of this server proven by its mailbox is added as before.
    const { other, party } = await otherProject();
    await must(other.db.rpc("add_party_member", { p_party_id: party, p_email: address }));
  });

  it("marks the account as opened from a copied link when it hands a new link (review M2)", async () => {
    const service = serviceClient();
    const address = email();
    // An account invited by R11's copied link (before R31): created at once, a member already.
    const created = await service.auth.admin.generateLink({ type: "invite", email: address });
    if (created.error) throw created.error;
    const userId = created.data.user.id;
    await must(owner.db.rpc("add_party_member", { p_party_id: internal, p_email: address }));
    const before = (await service.auth.admin.getUserById(userId)).data.user?.app_metadata;
    expect(before?.opened_from_copied_link).toBeUndefined();
    const again = await reissueAs(owner.db, service, { projectId, userId });
    expect(again).toMatchObject({ ok: true });
    const after = (await service.auth.admin.getUserById(userId)).data.user?.app_metadata;
    // Marked, and what Auth kept there before is kept.
    expect(after).toEqual({ ...before, opened_from_copied_link: true });
    expect(ownerSql(`select public.opened_from_copied_link('${userId}')`)).toBe("t");
    // Opened from that link, another project reaches it only by an invitation it accepts.
    await anonClient().auth.verifyOtp({
      token_hash:
        new URLSearchParams(again.ok ? again.link.split("?")[1] : "").get("token_hash") ?? "",
      type: "invite",
    });
    const { other, party } = await otherProject();
    const added = await other.db.rpc("add_party_member", { p_party_id: party, p_email: address });
    expect(added.error?.code).toBe("AR290");
  });
});
