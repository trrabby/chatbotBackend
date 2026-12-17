/**
 * V6 — secret encryption at rest (channel tokens, connector secrets).
 *
 * AES-256-GCM. Key material, first set wins:
 *   SETTINGS_ENCRYPTION_KEY, then CHANNEL_ENCRYPTION_KEY.
 * A 64-char hex or base64 32-byte value is used raw; anything else is
 * SHA-256-derived so a passphrase-style key still works. In production with
 * NO key configured, encrypting throws (fail closed — never store a channel
 * token in plaintext); outside production a fixed dev key is used so local
 * work and tests run without setup. Decrypting a value written under a
 * different key throws — callers must treat that as "reconnect the channel".
 *
 * Format: enc:v1:<iv b64url>:<authTag b64url>:<ciphertext b64url>
 * Worker B (Facebook/WhatsApp) imports encryptSecret/decryptSecret from here.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const PREFIX = "enc:v1:";
const DEV_KEY = "chatbot-v6-dev-only-encryption-key";

export const encryptionConfigured = (): boolean =>
  !!(process.env.SETTINGS_ENCRYPTION_KEY || process.env.CHANNEL_ENCRYPTION_KEY);

function keyBytes(): Buffer {
  const raw = process.env.SETTINGS_ENCRYPTION_KEY || process.env.CHANNEL_ENCRYPTION_KEY || "";
  if (!raw) {
    if (process.env.NODE_ENV === "production")
      throw new Error("SETTINGS_ENCRYPTION_KEY (or CHANNEL_ENCRYPTION_KEY) must be set in production to store channel secrets.");
    return createHash("sha256").update(DEV_KEY).digest();
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw.trim())) return Buffer.from(raw.trim(), "hex");
  try {
    const b = Buffer.from(raw.trim(), "base64");
    if (b.length === 32) return b;
  } catch { /* fall through to derivation */ }
  return createHash("sha256").update(raw).digest();
}

export const isEncrypted = (v: unknown): boolean =>
  typeof v === "string" && v.startsWith(PREFIX);

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(), iv);
  const ct = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ct.toString("base64url")}`;
}

/** Returns the plaintext. A non-encrypted value is returned as-is (legacy /
 *  hand-entered rows) so reads never crash; writes always encrypt. */
export function decryptSecret(stored: string | null | undefined): string {
  if (!stored) return "";
  if (!isEncrypted(stored)) return String(stored);
  const [, , ivB64, tagB64, ctB64] = String(stored).split(":");
  if (!ivB64 || !tagB64 || !ctB64) throw new Error("Stored secret is malformed.");
  const decipher = createDecipheriv("aes-256-gcm", keyBytes(), Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]).toString("utf8");
}

/** Masked display form — the only shape an API may ever return for a secret. */
export const maskSecret = (plain: string | null | undefined): string =>
  plain ? `••••${String(plain).slice(-4)}` : "";
