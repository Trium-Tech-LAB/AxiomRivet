import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { openInvitationWith, signInWithPasswordWith } from "@/lib/account.server";
import { inviteAs } from "@/lib/parties/invite.server";
import { PASSWORD_FAILURES_PER_ADDRESS, resetPasswordLimits } from "@/lib/password-attempts.server";
import { anonClient, newUser, serviceClient } from "./helpers";
import { must } from "./register-setup";

// Review F10: wrong passwords are counted by the application before Auth is asked, per address
// and per client, on the sign-in page and on an invitation link for an address with an account.

beforeEach(() => resetPasswordLimits());

describe("the password failure budget (review F10)", () => {
  it("refuses even the right password once an address spent its budget, then lets it in after", async () => {
    const user = await newUser();
    const signIn = (password: string, client = "198.51.100.1") =>
      signInWithPasswordWith(anonClient(), { email: user.email, password }, client);
    // A right password gives its claim back: it never counts.
    expect(await signIn(user.password)).toEqual({ error: null });
    for (let i = 0; i < PASSWORD_FAILURES_PER_ADDRESS; i++)
      expect(await signIn(`wrong-${i}-password`, `198.51.100.${10 + i}`)).toEqual({
        error: "invalidCredentials",
      });
    expect(await signIn(user.password, "198.51.100.99")).toEqual({ error: "passwordTryLater" });
    resetPasswordLimits();
    expect(await signIn(user.password, "198.51.100.99")).toEqual({ error: null });
  });

  it("counts the passwords tried on an invitation link for an address with an account", async () => {
    const owner = await newUser();
    const colleague = await newUser();
    const projectId = (
      await must(owner.db.from("project").insert({ name: "Budget" }).select("id").single())
    ).id;
    const party = (
      await must(owner.db.from("party").select("id").eq("project_id", projectId).single())
    ).id;
    const done = await inviteAs(owner.db, serviceClient(), {
      partyId: party,
      email: colleague.email,
      workPackageIds: null,
      confirmedIds: null,
      role: null,
      locale: "en",
    });
    const token = new URLSearchParams((done.ok ? done.link : "")?.split("?")[1]).get("token") ?? "";
    const open = (password: string) =>
      openInvitationWith(anonClient(), serviceClient(), { token, password, client: "203.0.113.9" });
    for (let i = 0; i < PASSWORD_FAILURES_PER_ADDRESS; i++)
      expect(await open(`wrong-${randomUUID()}`)).toEqual({ error: "passwordWrong" });
    expect(await open(colleague.password)).toEqual({ error: "passwordTryLater" });
  });
});
