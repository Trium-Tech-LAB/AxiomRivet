// The API key of the saved provider is stored encrypted (R1a): AES-256-GCM with a key from the
// server's environment, LLM_SETTINGS_KEY (32 bytes, base64). Never logged, never returned.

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
export function encryptApiKey(apiKey: string, key: Buffer, origin: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad(origin));
  const body = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
  return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}

/** Throws when the ciphertext was not made with this key for this origin, or was tampered with. */
export function decryptApiKey(ciphertext: string, key: Buffer, origin: string): string {
  const [version, payload] = ciphertext.split(".");
  if (version !== VERSION || !payload) throw new Error("unknown API key ciphertext format");
  const raw = Buffer.from(payload, "base64");
  if (raw.length < IV_BYTES + TAG_BYTES) throw new Error("truncated API key ciphertext");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, IV_BYTES), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(aad(origin));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([
    decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]).toString("utf8");
}

/** Keyed, so that the audit trail's fingerprint cannot be used to guess a weak key offline. */
export const apiKeyFingerprint = (apiKey: string, key: Buffer) =>
  createHmac("sha256", key).update(apiKey).digest("hex").slice(0, 16);
