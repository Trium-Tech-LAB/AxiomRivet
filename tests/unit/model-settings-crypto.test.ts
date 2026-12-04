import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  apiKeyFingerprint,
  decryptApiKey,
  encryptApiKey,
  settingsKey,
} from "@/lib/model-settings/crypto.server";

const key = randomBytes(32);
const secret = "sk-fabricated-0123456789";

describe("encryption of the saved API key (R1a)", () => {
  it("round-trips, with a fresh IV each time, and never holds the key in clear", () => {
    const a = encryptApiKey(secret, key);
    const b = encryptApiKey(secret, key);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^v1\./);
    expect(a).not.toContain(secret);
    expect(Buffer.from(a.slice(3), "base64").toString("latin1")).not.toContain(secret);
    expect(decryptApiKey(a, key)).toBe(secret);
  });

  it("refuses another key and a tampered ciphertext", () => {
    const sealed = encryptApiKey(secret, key);
    expect(() => decryptApiKey(sealed, randomBytes(32))).toThrow();
    const raw = Buffer.from(sealed.slice(3), "base64");
    raw[raw.length - 1] = (raw.at(-1) ?? 0) ^ 1;
    expect(() => decryptApiKey(`v1.${raw.toString("base64")}`, key)).toThrow();
  });

  it("reads LLM_SETTINGS_KEY only as 32 bytes of base64", () => {
    expect(settingsKey({})).toBeNull();
    expect(settingsKey({ LLM_SETTINGS_KEY: randomBytes(16).toString("base64") })).toBeNull();
    expect(settingsKey({ LLM_SETTINGS_KEY: "not base64!" })).toBeNull();
    expect(settingsKey({ LLM_SETTINGS_KEY: key.toString("base64") })?.equals(key)).toBe(true);
  });

  it("fingerprints with the settings key: 16 hex digits, different under another key", () => {
    const print = apiKeyFingerprint(secret, key);
    expect(print).toMatch(/^[0-9a-f]{16}$/);
    expect(apiKeyFingerprint(secret, randomBytes(32))).not.toBe(print);
  });
});
