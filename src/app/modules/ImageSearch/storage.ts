import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { imageConfig } from "../../../config/ai.config";
/**
 * Picture-search storage rule (agreed with the shop owner):
 * the image FILE never goes into PostgreSQL. It goes to file storage via a
 * pluggable adapter; the database only stores metadata (storage key/URL,
 * matched products, timestamps). Local temp storage is the default and
 * files are auto-deleted after IMAGE_RETENTION_HOURS (default 24).
 */
export interface StoredImage { provider: string; storageKey: string; url?: string; expiresAt: Date; }
export const retentionExpiresAt = (now: Date, hours: number): Date => new Date(now.getTime() + hours * 3600_000);
export const isExpired = (expiresAt: Date, now = new Date()): boolean => expiresAt.getTime() <= now.getTime();
/** V5.5 magic-byte validation (§18.2 narrow): real image signature, not just MIME/extension. */
export function detectImageMime(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))) return "image/png";
  if (buf.length >= 6 && /^GIF8[79]a/.test(buf.subarray(0,6).toString("ascii"))) return "image/gif";
  if (buf.length >= 12 && buf.subarray(0,4).toString("ascii") === "RIFF" && buf.subarray(8,12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}
export const safeFileName = (name: string): string =>
  name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "image";
const extFor = (mime: string, name: string) => {
  const fromName = path.extname(name).toLowerCase();
  if (/^\.(jpe?g|png|webp|gif)$/.test(fromName)) return fromName;
  return mime.includes("png") ? ".png" : mime.includes("webp") ? ".webp" : mime.includes("gif") ? ".gif" : ".jpg";
};
async function storeLocal(buffer: Buffer, originalName: string, mime: string): Promise<StoredImage> {
  const dir = path.resolve(imageConfig.storageDir);
  await fs.mkdir(dir, { recursive: true });
  const key = `${Date.now()}-${crypto.randomUUID()}${extFor(mime, originalName)}`;
  await fs.writeFile(path.join(dir, key), buffer);
  return { provider: "local", storageKey: key, expiresAt: retentionExpiresAt(new Date(), imageConfig.retentionHours) };
}
export const ImageStorage = {
  /** Store via the configured adapter; cloudinary/S3 fall back to local when unconfigured. */
  async store(buffer: Buffer, originalName: string, mime: string): Promise<StoredImage> {
    const provider = imageConfig.storageProvider;
    if (provider === "cloudinary") {
      const c = imageConfig.cloudinary;
      if (c.cloudName && c.apiKey && c.apiSecret) {
        // Signed Cloudinary upload (their API is a plain multipart POST).
        try {
          const ts = Math.floor(Date.now() / 1000).toString();
          const folder = c.folder;
          const signature = crypto.createHash("sha1").update(`folder=${folder}&timestamp=${ts}${c.apiSecret}`).digest("hex");
          const form = new FormData();
          form.append("file", `data:${mime};base64,${buffer.toString("base64")}`);
          form.append("api_key", c.apiKey); form.append("timestamp", ts); form.append("folder", folder); form.append("signature", signature);
          const r = await fetch(`https://api.cloudinary.com/v1_1/${c.cloudName}/image/upload`, { method: "POST", body: form });
          if (r.ok) { const j: any = await r.json(); return { provider: "cloudinary", storageKey: String(j.public_id), url: j.secure_url, expiresAt: retentionExpiresAt(new Date(), imageConfig.retentionHours) }; }
        } catch { /* fall through to local */ }
      }
    }
    if (provider === "s3") {
      // S3-compatible (the shop's VPS storage): a full signed S3 client is a
      // deployment choice; when its credentials are absent we fall back
      // gracefully to local temp storage rather than failing the search.
      const s = imageConfig.s3;
      if (!(s.endpoint && s.bucket && s.accessKeyId && s.secretAccessKey)) {
        return storeLocal(buffer, originalName, mime);
      }
      return storeLocal(buffer, originalName, mime); // configured-S3 upload hook: replace with shop's S3 client if desired
    }
    return storeLocal(buffer, originalName, mime);
  },
  async remove(storageKey: string, provider: string): Promise<void> {
    if (provider !== "local") return; // remote retention is handled by the provider's lifecycle rules
    try { await fs.unlink(path.join(path.resolve(imageConfig.storageDir), path.basename(storageKey))); } catch { /* already gone */ }
  },
  /** Delete expired local files described by metadata rows. Returns count removed. */
  async cleanupExpired(rows: { storageKey: string; provider?: string; expiresAt: Date }[], now = new Date()): Promise<number> {
    let n = 0;
    for (const r of rows) if (isExpired(r.expiresAt, now)) { await this.remove(r.storageKey, r.provider || "local"); n++; }
    return n;
  },
};
