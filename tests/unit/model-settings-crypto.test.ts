import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  apiKeyFingerprint,
  decryptApiKey,
  encryptApiKey,
  keyOrigin,
  settingsKey,
} from "@/lib/model-settings/crypto.server";
import { plainBaseUrl } from "@/lib/model-settings/tasks";

const key = randomBytes(32);
const secret = "sk-fabricated-0123456789";
const origin = keyOrigin("https://api.example/v1");

describe("encryption of the saved API key (R1a)", () => {
  it("round-trips, with a fresh IV each time, and never holds the key in clear", () => {
    const a = encryptApiKey(secret, key, origin);
    const b = encryptApiKey(secret, key, origin);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^v2\./);
    expect(a).not.toContain(secret);
    expect(Buffer.from(a.slice(3), "base64").toString("latin1")).not.toContain(secret);
    expect(decryptApiKey(a, key, origin)).toBe(secret);
  });

  it("refuses another key, another origin, a tampered or truncated ciphertext", () => {
    const sealed = encryptApiKey(secret, key, origin);
    expect(() => decryptApiKey(sealed, randomBytes(32), origin)).toThrow();
    // Bound to its origin: the same ciphertext does not open for another host or port.
    for (const other of [
      "https://evil.example/v1",
      "http://api.example/v1",
      "https://api.example:8443/v1",
    ])
      expect(() => decryptApiKey(sealed, key, keyOrigin(other))).toThrow();
    // The same origin, however the base URL is written.
    expect(decryptApiKey(sealed, key, keyOrigin("https://API.example:443/other/path"))).toBe(
      secret,
    );
    const raw = Buffer.from(sealed.slice(3), "base64");
    raw[raw.length - 1] = (raw.at(-1) ?? 0) ^ 1;
    expect(() => decryptApiKey(`v2.${raw.toString("base64")}`, key, origin)).toThrow();
    // Shorter than an IV and a full tag: refused before any decryption.
    expect(() =>
      decryptApiKey(`v2.${raw.subarray(0, 20).toString("base64")}`, key, origin),
    ).toThrow(/truncated/);
    // A v1 ciphertext (bound to no origin) is no longer read: the key is entered again.
    expect(() => decryptApiKey(`v1.${raw.toString("base64")}`, key, origin)).toThrow(/format/);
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

describe("the base URL of a provider (R1a)", () => {
  it("carries no credentials and no query string; private addresses stay allowed", () => {
    for (const url of [
      "https://openrouter.ai/api/v1",
      "http://127.0.0.1:11434/v1",
      "http://192.168.1.20:8000/v1",
    ])
      expect(plainBaseUrl(url)).toBe(true);
    for (const url of [
      "https://user:pass@api.example/v1",
      "https://user@api.example/v1",
      "https://api.example/v1?key=x",
      "https://api.example/v1?",
    ])
      expect(plainBaseUrl(url)).toBe(false);
  });
});
