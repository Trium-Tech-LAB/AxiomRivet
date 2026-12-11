// The API key of the saved provider is stored encrypted (R1a): AES-256-GCM with a key from the
// server's environment, LLM_SETTINGS_KEY (32 bytes, base64). Never logged, never returned. The
// SMTP password of the e-mail settings is stored the same way, with associated data of its own.

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

// v2 binds the ciphertext to the provider's origin (associated data), so that a saved key never
// decrypts for another host. A v1 ciphertext (no origin) is refused: the key is entered again.
const VERSION = "v2";
const aad = (origin: string) => Buffer.from(`axiomrivet/llm-api-key/v2 ${origin}`);
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The origin a key is bound to: scheme, host and port of the provider's base URL. */
export const keyOrigin = (baseUrl: string) => new URL(baseUrl).origin;

/** The settings key, or null when LLM_SETTINGS_KEY is unset or is not 32 bytes of base64. */
export function settingsKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const raw = env.LLM_SETTINGS_KEY?.trim();
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null;
  const key = Buffer.from(raw, "base64");
  return key.length === 32 ? key : null;
}

/** "v2.<base64 of iv | tag | ciphertext>", bound to `origin` (see keyOrigin). */
export const encryptApiKey = (apiKey: string, key: Buffer, origin: string) =>
  sealSecret(apiKey, key, aad(origin));

/** Throws when the ciphertext was not made with this key for this origin, or was tampered with. */
export const decryptApiKey = (ciphertext: string, key: Buffer, origin: string) =>
  openSecret(ciphertext, key, aad(origin));

/**
 * A secret encrypted with the settings key, bound to `associated` (what it may be used for): it
 * decrypts only with the same associated data. Used for the model's API key and the SMTP password.
 */
export function sealSecret(secret: string, key: Buffer, associated: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(associated);
  const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}

/** Throws when the ciphertext was not made with this key for this associated data. */
export function openSecret(ciphertext: string, key: Buffer, associated: Buffer): string {
  const [version, payload] = ciphertext.split(".");
  if (version !== VERSION || !payload) throw new Error("unknown ciphertext format");
  const raw = Buffer.from(payload, "base64");
  if (raw.length < IV_BYTES + TAG_BYTES) throw new Error("truncated ciphertext");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, IV_BYTES), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(associated);
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([
    decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]).toString("utf8");
}

/** Keyed, so that the audit trail's fingerprint cannot be used to guess a weak key offline. */
export const apiKeyFingerprint = (apiKey: string, key: Buffer) =>
  createHmac("sha256", key).update(apiKey).digest("hex").slice(0, 16);

/** The same keyed fingerprint, for any secret saved with the settings key. */
export const secretFingerprint = apiKeyFingerprint;
