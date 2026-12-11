import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { classify } from "@/lib/mail-settings/settings.server";
import {
  environmentConfig,
  environmentSummary,
  passwordContext,
  transportOptions,
  transportUrl,
} from "@/lib/mail-settings/transport.server";
import { openSecret, sealSecret } from "@/lib/model-settings/crypto.server";

const base = {
  host: "smtp.example.org",
  port: 465,
  username: "user",
  password: "fabricated-password",
  fromAddress: "noreply@example.org",
  fromName: null,
};

describe("the transport of the mail server screen", () => {
  it("connects with TLS from the first byte, or requires STARTTLS", () => {
    const tls = transportOptions({ ...base, security: "tls" });
    expect(tls).toMatchObject({ secure: true, requireTLS: false, ignoreTLS: false });
    expect(tls.tls).toMatchObject({ rejectUnauthorized: true, minVersion: "TLSv1.2" });
    const starttls = transportOptions({ ...base, port: 587, security: "starttls" });
    expect(starttls).toMatchObject({ secure: false, requireTLS: true, ignoreTLS: false });
  });

  it("sends without encryption to this machine only", () => {
    expect(() => transportOptions({ ...base, security: "none" })).toThrow(/loopback/);
    expect(transportOptions({ ...base, host: "127.0.0.1", security: "none" })).toMatchObject({
      ignoreTLS: true,
    });
  });

  it("logs in only with a user name", () => {
    expect(transportOptions({ ...base, security: "tls" }).auth).toEqual({
      user: "user",
      pass: "fabricated-password",
    });
    expect(transportOptions({ ...base, username: null, security: "tls" }).auth).toBeUndefined();
  });
});

describe("a saved SMTP password", () => {
  const key = randomBytes(32);
  const sealed = sealSecret("secret", key, passwordContext("smtp.example.org", 465, "user"));

  it("decrypts only for the server, port and user name it was saved with", () => {
    expect(openSecret(sealed, key, passwordContext("SMTP.example.org", 465, "user"))).toBe(
      "secret",
    );
    for (const other of [
      passwordContext("smtp.example.net", 465, "user"),
      passwordContext("smtp.example.org", 587, "user"),
      passwordContext("smtp.example.org", 465, "other"),
    ])
      expect(() => openSecret(sealed, key, other)).toThrow();
    expect(() =>
      openSecret(sealed, randomBytes(32), passwordContext("smtp.example.org", 465, "user")),
    ).toThrow();
  });
});

describe("the environment's server", () => {
  const env = {
    AXR_SMTP_URL: "smtp://user:fabricated-secret@smtp.example.org:587",
    AXR_MAIL_FROM: "noreply@example.org",
  };

  it("is shown without its credentials", () => {
    const summary = environmentSummary(env);
    expect(summary).toEqual({ host: "smtp.example.org", port: 587, from: "noreply@example.org" });
    expect(JSON.stringify(summary)).not.toContain("fabricated-secret");
  });

  it("requires STARTTLS beyond the loopback, and needs both variables", () => {
    expect(environmentConfig(env)?.transport).toBe(transportUrl(env.AXR_SMTP_URL));
    expect(String(environmentConfig(env)?.transport)).toContain("requireTLS=true");
    expect(environmentConfig({ AXR_SMTP_URL: env.AXR_SMTP_URL })).toBeNull();
    expect(environmentSummary({})).toBeNull();
  });
});

describe("a failed connection or send", () => {
  it("is told by its class and reply code, never by the server's text", () => {
    expect(classify({ code: "EAUTH", responseCode: 535, response: "535 user@x" })).toEqual({
      failure: "auth",
      responseCode: 535,
    });
    expect(classify({ code: "ECONNECTION" })).toEqual({
      failure: "connection",
      responseCode: null,
    });
    expect(classify({ code: "ETIMEDOUT" }).failure).toBe("timeout");
    expect(classify({ code: "ETLS" }).failure).toBe("tls");
    expect(classify({ code: "EENVELOPE", responseCode: 550 }).failure).toBe("refused");
    expect(classify(new Error("anything")).failure).toBe("failed");
  });
});
