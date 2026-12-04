// The API key of the saved provider is stored encrypted (R1a): AES-256-GCM with a key from the
// server's environment, LLM_SETTINGS_KEY (32 bytes, base64). Never logged, never returned.

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

const VERSION = "v1";
const AAD = Buffer.from("axiomrivet/llm-api-key/v1");

/** The settings key, or null when LLM_SETTINGS_KEY is unset or is not 32 bytes of base64. */
export function settingsKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const raw = env.LLM_SETTINGS_KEY?.trim();
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null;
  const key = Buffer.from(raw, "base64");
  return key.length === 32 ? key : null;
}

/** "v1.<base64 of iv | tag | ciphertext>". */
export function encryptApiKey(apiKey: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(AAD);
  const body = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
  return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}

/** Throws when the ciphertext was not made with this key (wrong key, or tampered). */
export function decryptApiKey(ciphertext: string, key: Buffer): string {
  const [version, payload] = ciphertext.split(".");
  if (version !== VERSION || !payload) throw new Error("unknown API key ciphertext format");
  const raw = Buffer.from(payload, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAAD(AAD);
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

/** Keyed, so that the audit trail's fingerprint cannot be used to guess a weak key offline. */
export const apiKeyFingerprint = (apiKey: string, key: Buffer) =>
  createHmac("sha256", key).update(apiKey).digest("hex").slice(0, 16);
