/**
 * V6 (C-01) — channel token encryption at rest.
 *
 * AES-256-GCM with a per-value random IV. Key material comes from
 * CHANNEL_ENCRYPTION_KEY, falling back to SETTINGS_ENCRYPTION_KEY (the
 * platform-wide settings key), so an install that already set the latter
 * needs no new secret. Accepted key forms:
 *   - 64 hex chars (32 raw bytes) — preferred
 *   - base64 / base64url decoding to exactly 32 bytes
 *   - any other non-empty string: SHA-256 of it is used as the key
 *     (so a passphrase-style value still works, deterministically).
 *
 * Stored format:  v1:<iv b64url>:<authTag b64url>:<ciphertext b64url>
 * The "v1:" prefix lets a future rotation scheme coexist with old rows.
 *
 * Fail closed: encrypting without a configured key throws — a Page /
 * WhatsApp token must never be written to the DB in plaintext.
 */
import crypto from "node:crypto";

const keyMaterial = (): string =>
  process.env.CHANNEL_ENCRYPTION_KEY || process.env.SETTINGS_ENCRYPTION_KEY || "";

export const isChannelEncryptionConfigured = (): boolean => !!keyMaterial();

function deriveKey(): Buffer {
  const raw = keyMaterial().trim();
  if (!raw) {
    throw new Error(
      "Channel token encryption is not configured: set CHANNEL_ENCRYPTION_KEY (or SETTINGS_ENCRYPTION_KEY) — tokens are never stored in plaintext.",
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  try {
    const b = Buffer.from(raw, "base64url");
    if (b.length === 32) return b;
  } catch { /* fall through to hash */ }
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

export function encryptSecret(plain: string): string {
  const key = deriveKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${ct.toString("base64url")}`;
}

/** Decrypt a value written by encryptSecret. Throws on tamper / wrong key / bad format. */
export function decryptSecret(stored: string): string {
  const parts = String(stored || "").split(":");
  if (parts.length !== 4 || parts[0] !== "v1") throw new Error("Unrecognised encrypted channel token format");
  const key = deriveKey();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64url"));
  decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]).toString("utf8");
}

/** Non-throwing decrypt for health checks: null when undecryptable. */
export function tryDecryptSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;
  try { return decryptSecret(stored); } catch { return null; }
}
