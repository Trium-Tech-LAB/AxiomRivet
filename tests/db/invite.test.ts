import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { inviteAs } from "@/lib/parties/invite.server";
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

  it("gives no link to an account another project holds, even one never opened", async () => {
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
    // Our administrator adds the same, still unopened, account: it joins without a link, which
    // would also open the other project.
    expect(
      await inviteAs(owner.db, serviceClient(), {
        partyId: internal,
        email: address,
        workPackageIds: null,
        confirmedIds: null,
      }),
    ).toEqual({ ok: true, link: null });
    const members = await must(owner.db.rpc("party_members", { p_project_id: projectId }));
    expect(members.some((m) => m.email === address)).toBe(true);
  });
});
