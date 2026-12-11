import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { send } from "@/lib/mail.server";
import {
  type MailSettingsInput,
  readMailSettings,
  saveMailSettings,
  sendTestMail,
} from "@/lib/mail-settings/settings.server";
import { resolveMail } from "@/lib/mail-settings/transport.server";
import { mailCatcher, messagesTo, waitForMessage } from "../mail";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";

// The mail server is one setting for the whole database: this file runs by itself
// (vitest.config.ts) and returns to the environment when it ends, so that the other files'
// e-mails keep going to the mail catcher through AXR_SMTP_URL.

const PERMISSION_DENIED = "42501";

function grantAdmin(userId: string) {
  z.uuid().parse(userId);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${userId}', 'grant', 'Fabricated Admin', 'Test operator')`);
}

const catcher = new URL(mailCatcher().smtp);
const env = {
  LLM_SETTINGS_KEY: randomBytes(32).toString("base64"),
  AXR_PUBLIC_URL: "http://127.0.0.1:3000",
  AXR_SMTP_URL: mailCatcher().smtp,
  AXR_MAIL_FROM: "AxiomRivet <noreply@example.test>",
} as NodeJS.ProcessEnv;
const password = `fabricated-${randomUUID()}`;
const sender = `sender-${randomUUID()}@example.test`;

/** The mail catcher, as the screen would save it: this machine, no encryption. */
const catcherSettings = (
  overrides: Partial<NonNullable<MailSettingsInput["smtp"]>> = {},
): NonNullable<MailSettingsInput["smtp"]> => ({
  host: "127.0.0.1",
  port: Number(catcher.port),
  security: "none",
  username: "fabricated-user",
  fromAddress: sender,
  fromName: "AxiomRivet test",
  ...overrides,
});

let admin: { db: Db; userId: string; email: string };
let member: { db: Db; userId: string; email: string };
const service = serviceClient();
/** A port that accepts a connection and never answers, and one where nothing listens. */
let silent: Server;
let silentPort = 0;
let closedPort = 0;

const backToEnvironment = () =>
  ownerSql("insert into public.mail_settings (note) values ('mail-settings test')");

beforeAll(async () => {
  admin = await newUser();
  member = await newUser();
  grantAdmin(admin.userId);
  silent = createServer(() => {});
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  silentPort = (silent.address() as { port: number }).port;
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  closedPort = (probe.address() as { port: number }).port;
  await new Promise((resolve) => probe.close(resolve));
  backToEnvironment();
});

afterAll(async () => {
  backToEnvironment();
  await new Promise((resolve) => silent.close(resolve));
});

describe("who reads and changes the mail server", () => {
  it("refuses an account that is not a deployment administrator, before any connection", async () => {
    expect(await readMailSettings(member.db, env, service)).toEqual({
      ok: false,
      error: "forbidden",
    });
    const input = { smtp: catcherSettings(), password: { action: "keep" as const } };
    expect(await saveMailSettings(member.db, input, env, service)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(
      await sendTestMail(member.db, { id: member.userId, email: member.email }, input, "en", env),
    ).toEqual({ ok: false, error: "forbidden" });
    const direct = await member.db.rpc("save_mail_settings", {
      p_host: "127.0.0.1",
      p_port: 25,
      p_security: "none",
      p_username: null as unknown as string,
      p_from_address: sender,
    });
    expect(direct.error?.code).toBe(PERMISSION_DENIED);
    // The password's table and the server's read are nobody's but the server's.
    expect((await member.db.rpc("current_mail_settings")).error?.code).toBe(PERMISSION_DENIED);
    expect((await member.db.from("mail_settings_secret").select()).error).not.toBeNull();
  });
});

describe("the mail server screen", () => {
  it("uses the environment until a server is saved", async () => {
    const read = await readMailSettings(admin.db, env, service);
    if (!read.ok) throw new Error(read.error);
    expect(read.settings).toMatchObject({
      saved: false,
      source: "environment",
      problem: null,
      environment: { host: "127.0.0.1", from: env.AXR_MAIL_FROM },
      publicUrlSet: true,
      canStorePassword: true,
    });
    expect((await resolveMail(service, env)).config?.source).toBe("environment");
    expect((await resolveMail(service, {})).source).toBe("none");
  });

  it("saves nothing when the server does not answer or cannot be reached", async () => {
    const before = ownerSql("select count(*) from public.mail_settings");
    const unreachable = await saveMailSettings(
      admin.db,
      {
        smtp: catcherSettings({ port: closedPort }),
        password: { action: "replace", value: password },
      },
      env,
      service,
    );
    expect(unreachable).toMatchObject({ ok: false, failure: "connection" });
    expect(ownerSql("select count(*) from public.mail_settings")).toBe(before);
  }, 60_000);

  it("asks for a user name with a password", async () => {
    const input = {
      smtp: catcherSettings({ username: null }),
      password: { action: "replace" as const, value: password },
    };
    expect(await saveMailSettings(admin.db, input, env, service)).toEqual({
      ok: false,
      error: "passwordNeedsUsername",
    });
    expect(
      await sendTestMail(admin.db, { id: admin.userId, email: admin.email }, input, "en", env),
    ).toEqual({ ok: false, error: "passwordNeedsUsername" });
  });

  it("refuses a server without encryption beyond this machine", async () => {
    const result = await saveMailSettings(
      admin.db,
      { smtp: catcherSettings({ host: "smtp.example.org" }), password: { action: "keep" } },
      env,
      service,
    );
    expect(result).toEqual({ ok: false, error: "invalid" });
    const direct = await admin.db.rpc("save_mail_settings", {
      p_host: "smtp.example.org",
      p_port: 25,
      p_security: "none",
      p_username: null as unknown as string,
      p_from_address: sender,
    });
    expect(direct.error?.code).toBe("23514");
  });

  it("saves a server that answers, keeps its password encrypted and sends through it", async () => {
    const saved = await saveMailSettings(
      admin.db,
      { smtp: catcherSettings(), password: { action: "replace", value: password } },
      env,
      service,
    );
    expect(saved).toEqual({ ok: true });

    const read = await readMailSettings(admin.db, env, service);
    if (!read.ok) throw new Error(read.error);
    expect(read.settings).toMatchObject({
      saved: true,
      source: "screen",
      host: "127.0.0.1",
      security: "none",
      username: "fabricated-user",
      fromAddress: sender,
      fromName: "AxiomRivet test",
      passwordSet: true,
    });
    expect(read.settings.history[0]).toMatchObject({
      host: "127.0.0.1",
      savedBy: admin.email,
      passwordChanged: true,
    });
    // Never the password, nor what it is encrypted into, on its way to the browser.
    const ciphertext = ownerSql(
      `select k.ciphertext from public.mail_settings_secret k join public.mail_settings s
         on s.id = k.settings_id order by s.seq desc limit 1`,
    );
    expect(ciphertext).not.toContain(password);
    expect(JSON.stringify(read)).not.toContain(password);
    expect(JSON.stringify(read)).not.toContain(ciphertext);

    // The saved server wins over the environment, and the next e-mail goes through it.
    const mail = await resolveMail(service, env);
    expect(mail.source).toBe("screen");
    const to = `recipient-${randomUUID()}@example.test`;
    await send(to, "Saved server", "Plain text.", mail.config ?? undefined);
    const message = (await waitForMessage(to)) as unknown as { From: { Address: string } };
    expect(message.From.Address).toBe(sender);
  });

  it("records each change in the audit chain, with the account that made it", () => {
    const id = ownerSql("select id from public.mail_settings order by seq desc limit 1");
    expect(
      ownerSql(`select actor_id from public.audit_event
        where table_name = 'mail_settings' and row_id = '${z.uuid().parse(id)}'`),
    ).toBe(admin.userId);
    // Insert-only: a saved row is never changed.
    expect(() =>
      ownerSql(`update public.mail_settings set host = 'smtp.example.org' where id = '${id}'`),
    ).toThrow();
  });

  it("keeps the saved password only for the server, port and user name it was saved with", async () => {
    const kept = await saveMailSettings(
      admin.db,
      { smtp: catcherSettings({ fromName: null }), password: { action: "keep" } },
      env,
      service,
    );
    expect(kept).toEqual({ ok: true });
    const read = await readMailSettings(admin.db, env, service);
    expect(read.ok && read.settings.passwordSet).toBe(true);
    expect(read.ok && read.settings.history[0]?.passwordChanged).toBe(false);

    const moved = await saveMailSettings(
      admin.db,
      { smtp: catcherSettings({ host: "localhost" }), password: { action: "keep" } },
      env,
      service,
    );
    expect(moved).toEqual({ ok: false, error: "reenterPassword" });
    const renamed = await sendTestMail(
      admin.db,
      { id: admin.userId, email: admin.email },
      { smtp: catcherSettings({ username: "another-user" }), password: { action: "keep" } },
      "en",
      env,
      service,
    );
    expect(renamed).toEqual({ ok: false, error: "reenterPassword" });
    // The database refuses it too, whatever the server is told.
    const direct = await admin.db.rpc("save_mail_settings", {
      p_host: "localhost",
      p_port: Number(catcher.port),
      p_security: "none",
      p_username: "fabricated-user",
      p_from_address: sender,
      p_password_action: "keep",
    });
    expect(direct.error?.code).toBe("AR260");
  });

  it("sends a test e-mail to the administrator's own address only", async () => {
    const result = await sendTestMail(
      admin.db,
      { id: admin.userId, email: admin.email },
      { smtp: catcherSettings(), password: { action: "keep" } },
      "fr",
      env,
      service,
    );
    expect(result).toEqual({ ok: true, to: admin.email });
    const message = await waitForMessage(admin.email);
    expect(message.Subject).toBe("E-mail de test d’AxiomRivet");
    // The environment's server can be tested too, before choosing it.
    expect(
      await sendTestMail(
        admin.db,
        { id: admin.userId, email: admin.email },
        { smtp: null, password: { action: "keep" } },
        "en",
        env,
        service,
      ),
    ).toEqual({ ok: true, to: admin.email });
    expect(
      await sendTestMail(
        admin.db,
        { id: admin.userId, email: admin.email },
        { smtp: null, password: { action: "keep" } },
        "en",
        {},
        service,
      ),
    ).toEqual({ ok: false, error: "environmentOff" });
  });

  it("stops a test that waits on a server that never answers, and limits the tests", async () => {
    const waiting = await sendTestMail(
      admin.db,
      { id: admin.userId, email: admin.email },
      { smtp: catcherSettings({ port: silentPort, username: null }), password: { action: "keep" } },
      "en",
      env,
      service,
    );
    expect(waiting).toMatchObject({ ok: false, failure: "timeout" });
    const tries = [];
    for (let i = 0; i < 3; i++)
      tries.push(
        await sendTestMail(
          admin.db,
          { id: admin.userId, email: admin.email },
          { smtp: catcherSettings(), password: { action: "keep" } },
          "en",
          env,
          service,
        ),
      );
    // Five in ten minutes: two above, one that waited, and the first two here.
    expect(tries.map((t) => t.ok)).toEqual([true, true, false]);
    expect(tries[2]).toEqual({ ok: false, error: "tooManyTests" });
    expect((await messagesTo(admin.email)).length).toBe(4);
  }, 60_000);

  it("sends nothing when the saved password no longer decrypts, and says so", async () => {
    const otherKey = { ...env, LLM_SETTINGS_KEY: randomBytes(32).toString("base64") };
    const mail = await resolveMail(service, otherKey);
    expect(mail).toEqual({ config: null, source: "screen", problem: "passwordUnreadable" });
    const read = await readMailSettings(admin.db, otherKey, service);
    expect(read.ok && read.settings.problem).toBe("passwordUnreadable");
  });

  it("returns to the environment", async () => {
    expect(
      await saveMailSettings(admin.db, { smtp: null, password: { action: "keep" } }, env, service),
    ).toEqual({ ok: true });
    const read = await readMailSettings(admin.db, env, service);
    if (!read.ok) throw new Error(read.error);
    expect(read.settings).toMatchObject({
      saved: false,
      source: "environment",
      passwordSet: false,
    });
    expect(read.settings.history[0]).toMatchObject({
      host: null,
      savedBy: admin.email,
      passwordChanged: false,
    });
    expect(
      ownerSql(`select count(*) from public.mail_settings_secret k
        join public.mail_settings s on s.id = k.settings_id
        where s.seq = (select max(seq) from public.mail_settings)`),
    ).toBe("0");
  });
});
