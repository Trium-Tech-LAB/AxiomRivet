import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/i18n";
import { resetPasswordWith, verifySignInCodeWith } from "@/lib/account.server";
import { actOnAccountAs } from "@/lib/accounts.server";
import { sendReset, sendSignInCode } from "@/lib/mail.server";
import {
  CODE_MINUTES,
  FAILURES_PER_CODE,
  FAILURES_PER_HOUR,
  resetCodeLimits,
} from "@/lib/sign-in-code.server";
import { mailEnv, messagesTo, waitForMessage } from "../mail";
import { totp } from "../totp";
import { anonClient, newUser, ownerSql, serviceClient } from "./helpers";

// Sign-in with a code e-mailed by the application, on a deployment that requires the second
// factor (the default; the setting itself is checked in second-factor-migration.test.ts): the code
// opens an aal1 session, like a password, and the database still refuses it until the factor.

const saved = { ...process.env };
beforeAll(() => {
  Object.assign(process.env, mailEnv("http://localhost:3999"));
});
afterAll(() => {
  vi.useRealTimers();
  for (const key of ["AXR_SMTP_URL", "AXR_MAIL_FROM", "AXR_PUBLIC_URL"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});
beforeEach(() => resetCodeLimits());

const codeIn = (text: string) => text.match(/: ([0-9]{6,10})\s/)?.[1] ?? "";

async function codeFor(email: string, count = 1) {
  await sendSignInCode(serviceClient(), email, "en");
  const message = await waitForMessage(email, count);
  return { message, code: codeIn(message.Text) };
}

/** A wrong code of the same length: never the right one. */
const wrong = (code: string) => code.replace(/^./, (d) => String((Number(d) + 1) % 10));

describe("a sign-in code", () => {
  it("opens an aal1 session that still needs the second factor", async () => {
    const user = await newUser();
    const { message, code } = await codeFor(user.email);
    expect(message.Subject).toBe(translate("en", "mail.signInCode.subject"));
    expect(code).toMatch(/^[0-9]{6,10}$/);
    // Nothing of the account or of a project, only the code and its duration.
    expect(message.Text.replaceAll("\r\n", "\n").trimEnd()).toBe(
      translate("en", "mail.signInCode.body", { code, minutes: CODE_MINUTES }).trimEnd(),
    );

    const db = anonClient();
    expect(await verifySignInCodeWith(db, { email: user.email.toUpperCase(), code })).toEqual({
      error: null,
    });
    const { data: aal } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
    expect(aal).toMatchObject({ currentLevel: "aal1", nextLevel: "aal2" });
    expect((await db.rpc("my_roles", { p_project_id: randomUUID() })).error?.code).toBe("42501");
    const verified = await db.auth.mfa.challengeAndVerify({
      factorId: user.factorId,
      code: totp(user.secret, Date.now() + 30_000),
    });
    expect(verified.error).toBeNull();
    expect((await db.rpc("my_roles", { p_project_id: randomUUID() })).error).toBeNull();

    // Used once.
    expect(await verifySignInCodeWith(anonClient(), { email: user.email, code })).toEqual({
      error: "codeInvalid",
    });
  });

  it("is replaced by the next one, and refused after too many wrong attempts", async () => {
    const user = await newUser();
    const first = await codeFor(user.email);
    // The next send to the same address waits a minute (mail.server.ts).
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });
    const second = await codeFor(user.email, 2);
    vi.useRealTimers();
    if (first.code !== second.code)
      expect(
        await verifySignInCodeWith(anonClient(), { email: user.email, code: first.code }),
      ).toEqual({ error: "codeInvalid" });
    for (let i = 1; i < FAILURES_PER_CODE; i++)
      await verifySignInCodeWith(anonClient(), { email: user.email, code: wrong(second.code) });
    // The right code, after the attempts the code allows: refused, without asking Auth.
    expect(
      await verifySignInCodeWith(anonClient(), { email: user.email, code: second.code }),
    ).toEqual({ error: "codeInvalid" });
  });

  it("lasts the minutes the e-mail says", async () => {
    const user = await newUser();
    const { code } = await codeFor(user.email);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + CODE_MINUTES * 60_000 + 1_000 });
    try {
      expect(await verifySignInCodeWith(anonClient(), { email: user.email, code })).toEqual({
        error: "codeInvalid",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops every code for the hour after too many wrong attempts on the server", async () => {
    // Attempts on an address without a code in flight never reach Auth, and are not counted.
    for (let i = 0; i < FAILURES_PER_HOUR; i++)
      await verifySignInCodeWith(anonClient(), {
        email: `nobody-${i}@example.test`,
        code: "12345678",
      });
    const failing = Math.ceil(FAILURES_PER_HOUR / FAILURES_PER_CODE);
    const accounts = await Promise.all(Array.from({ length: failing + 2 }, () => newUser()));
    const codes: string[] = [];
    for (const account of accounts) codes.push((await codeFor(account.email)).code);
    const fail = async (i: number) => {
      const at = Math.floor(i / FAILURES_PER_CODE);
      await verifySignInCodeWith(anonClient(), {
        email: accounts[at]?.email ?? "",
        code: wrong(codes[at] ?? ""),
      });
    };
    const tryRight = (at: number) =>
      verifySignInCodeWith(anonClient(), {
        email: accounts[at]?.email ?? "",
        code: codes[at] ?? "",
      });
    for (let i = 0; i < FAILURES_PER_HOUR - 1; i++) await fail(i);
    // One below the cap: a right code still signs in.
    expect(await tryRight(failing)).toEqual({ error: null });
    await fail(FAILURES_PER_HOUR - 1);
    expect(await tryRight(failing + 1)).toEqual({ error: "tryLater" });
  });

  it("goes to no unknown address, and creates no account", async () => {
    const email = `nobody-${randomUUID()}@example.test`;
    await sendSignInCode(serviceClient(), email, "en");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await messagesTo(email)).toEqual([]);
    const { data } = await serviceClient().auth.admin.listUsers({ perPage: 1000 });
    expect(data.users.some((u) => u.email === email)).toBe(false);
  });

  it("goes to no account without a second factor: its mailbox alone opens nothing (review S4)", async () => {
    const email = `code-${randomUUID()}@example.test`;
    const created = await serviceClient().auth.admin.createUser({
      email,
      password: `pw-${randomUUID()}`,
      email_confirm: true,
    });
    if (created.error) throw created.error;
    await sendSignInCode(serviceClient(), email, "en");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await messagesTo(email)).toEqual([]);
  });

  it("is refused when the factor was reset after the code was sent (review S4)", async () => {
    const user = await newUser();
    const { code } = await codeFor(user.email);
    const removed = await serviceClient().auth.admin.mfa.deleteFactor({
      id: user.factorId,
      userId: user.userId,
    });
    expect(removed.error).toBeNull();
    const db = anonClient();
    expect(await verifySignInCodeWith(db, { email: user.email, code })).toEqual({
      error: "codeInvalid",
    });
    expect((await db.auth.getSession()).data.session).toBeNull();
  });
  it("counts concurrent attempts each, before Auth answers (review M2)", async () => {
    const user = await newUser();
    const { code } = await codeFor(user.email);
    await Promise.all(
      Array.from({ length: 50 }, () =>
        verifySignInCodeWith(anonClient(), { email: user.email, code: wrong(code) }),
      ),
    );
    expect(await verifySignInCodeWith(anonClient(), { email: user.email, code })).toEqual({
      error: "codeInvalid",
    });
  });
});

describe("a reset link (review M1)", () => {
  const tokenIn = (text: string) =>
    decodeURIComponent(text.match(/\/reset\?token_hash=([^\s]+)/)?.[1] ?? "");

  it("cannot be guessed: wrong links spend the server's budget, then even the right one waits", async () => {
    const user = await newUser();
    await sendReset(serviceClient(), user.email, "en");
    const tokenHash = tokenIn((await waitForMessage(user.email)).Text);
    expect(tokenHash).not.toBe("");
    for (let i = 0; i < FAILURES_PER_HOUR; i++)
      expect(
        await resetPasswordWith(anonClient(), {
          tokenHash: randomUUID().replaceAll("-", ""),
          password: `pw-${randomUUID()}`,
        }),
      ).toEqual({ error: "linkInvalid" });
    expect(
      await resetPasswordWith(anonClient(), { tokenHash, password: `pw-${randomUUID()}` }),
    ).toEqual({ error: "tryLater" });
    expect((await anonClient().auth.signInWithPassword(user)).error).toBeNull();
  });

  it("sets no password once the account has lost its factor (review S4)", async () => {
    const user = await newUser();
    await sendReset(serviceClient(), user.email, "en");
    const tokenHash = tokenIn((await waitForMessage(user.email)).Text);
    const removed = await serviceClient().auth.admin.mfa.deleteFactor({
      id: user.factorId,
      userId: user.userId,
    });
    expect(removed.error).toBeNull();
    const db = anonClient();
    const password = `pw-${randomUUID()}`;
    expect(await resetPasswordWith(db, { tokenHash, password })).toEqual({ error: "linkInvalid" });
    expect((await db.auth.getSession()).data.session).toBeNull();
    expect(
      (await anonClient().auth.signInWithPassword({ email: user.email, password })).error,
    ).not.toBeNull();
  });

  it("and a code are voided when an administrator resets the factor, on every page (review S4)", async () => {
    const [admin, user] = [await newUser(), await newUser()];
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
      values ('${admin.userId}', 'grant', 'Admin', 'Operator')`);
    await sendReset(serviceClient(), user.email, "en");
    const tokenHash = tokenIn((await waitForMessage(user.email)).Text);
    expect(await actOnAccountAs(admin.db, serviceClient(), user.userId, "reset_factor")).toEqual({
      ok: true,
    });
    // As the copied-invitation page would ask Auth, outside resetPasswordWith's own check.
    const db = anonClient();
    expect(
      (await db.auth.verifyOtp({ token_hash: tokenHash, type: "recovery" })).error,
    ).not.toBeNull();
  });
});
