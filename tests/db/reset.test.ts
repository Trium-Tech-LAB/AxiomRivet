import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { resetPasswordWith } from "@/lib/account.server";
import { sendReset } from "@/lib/mail.server";
import { mailEnv, messagesTo, waitForMessage } from "../mail";
import { totp } from "../totp";
import { anonClient, newUser, serviceClient } from "./helpers";

// R31: a password reset through Supabase Auth, e-mailed by the application. The second factor is
// still required: before the password changes, and at every sign-in after it.

const saved = { ...process.env };
beforeAll(() => {
  Object.assign(process.env, mailEnv("http://localhost:3999"));
});
afterAll(() => {
  for (const key of ["AXR_SMTP_URL", "AXR_MAIL_FROM", "AXR_PUBLIC_URL"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const tokenIn = (text: string) =>
  decodeURIComponent(text.match(/http:\/\/localhost:3999\/reset\?token_hash=([^\s]+)/)?.[1] ?? "");
const signIn = (email: string, password: string) =>
  anonClient().auth.signInWithPassword({ email, password });

describe("a password reset (R31)", () => {
  it("changes the password only with the second factor, which every sign-in still asks", async () => {
    const user = await newUser();
    await sendReset(serviceClient(), user.email, "fr");
    const message = await waitForMessage(user.email);
    expect(message.Subject).toBe(translate("fr", "mail.reset.subject"));
    const tokenHash = tokenIn(message.Text);
    expect(tokenHash).not.toBe("");

    // The mailbox alone changes nothing.
    const db = anonClient();
    const password = `pw-${randomUUID()}`;
    expect(await resetPasswordWith(db, { tokenHash, password })).toEqual({
      error: "codeRequired",
    });
    // Nor does calling Auth directly with the session the link opened: Auth wants aal2 too.
    expect((await db.auth.updateUser({ password })).error?.code).toBe("insufficient_aal");
    expect(await resetPasswordWith(db, { tokenHash, password, code: "000000" })).toEqual({
      error: "invalidCode",
    });
    expect((await signIn(user.email, password)).error).not.toBeNull();
    expect((await signIn(user.email, user.password)).error).toBeNull();

    // With the code: the new password, and the old one no longer.
    expect(
      await resetPasswordWith(db, {
        tokenHash,
        password,
        code: totp(user.secret, Date.now() + 30_000),
      }),
    ).toEqual({ error: null });
    expect((await signIn(user.email, user.password)).error).not.toBeNull();
    const next = anonClient();
    expect((await next.auth.signInWithPassword({ email: user.email, password })).error).toBeNull();
    const { data: aal } = await next.auth.mfa.getAuthenticatorAssuranceLevel();
    expect(aal).toMatchObject({ currentLevel: "aal1", nextLevel: "aal2" });
    const read = await next.rpc("my_roles", { p_project_id: randomUUID() });
    expect(read.error?.code).toBe("42501");
    // The link is used once.
    expect(await resetPasswordWith(anonClient(), { tokenHash, password })).toEqual({
      error: "linkInvalid",
    });
  });

  it("sends nothing to an account without a second factor: its mailbox alone opens nothing (review S4)", async () => {
    const email = `reset-${randomUUID()}@example.test`;
    const created = await serviceClient().auth.admin.createUser({
      email,
      password: `pw-${randomUUID()}`,
      email_confirm: true,
    });
    if (created.error) throw created.error;
    await sendReset(serviceClient(), email, "en");
    // A later e-mail to another address arrives: the first one was not merely late.
    const user = await newUser();
    await sendReset(serviceClient(), user.email, "en");
    await waitForMessage(user.email);
    expect(await messagesTo(email)).toEqual([]);
  });

  it("refuses an invalid link to a session signed in with a password (review S2)", async () => {
    const user = await newUser();
    const password = `pw-${randomUUID()}`;
    expect(
      await resetPasswordWith(user.db, { tokenHash: "f".repeat(56), password, code: "000000" }),
    ).toEqual({ error: "linkInvalid" });
    expect((await signIn(user.email, password)).error).not.toBeNull();
    expect((await signIn(user.email, user.password)).error).toBeNull();
  });

  it("sends nothing for an address without an account, and one e-mail a minute at most", async () => {
    const nobody = `nobody-${randomUUID()}@example.test`;
    await sendReset(serviceClient(), nobody, "en");
    const user = await newUser();
    await sendReset(serviceClient(), user.email, "en");
    await sendReset(serviceClient(), user.email.toUpperCase(), "en");
    await waitForMessage(user.email);
    expect(await messagesTo(nobody)).toEqual([]);
    expect(await messagesTo(user.email)).toHaveLength(1);
  });
});
