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
 *
 * Delete audit (2 Jan 2027): remove() used to be a silent no-op for
 * Cloudinary/S3, so expired remote images lived forever while cleanup
 * counted them removed. Now every provider has a real origin delete
 * (Cloudinary signed destroy, S3 SigV4 DeleteObject, local unlink) and
 * failures THROW — callers keep the metadata row and retry, instead of
 * reporting a deletion that never happened.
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

/* ── S3-compatible (SigV4, path-style) ─────────────────────────────────── */
const sha256hex = (data: string | Buffer): string => crypto.createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string): Buffer => crypto.createHmac("sha256", key).update(data).digest();
export function s3SignedHeaders(method: string, url: URL, payloadHash: string, now = new Date()): Record<string, string> {
  const s = imageConfig.s3;
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const canonicalUri = url.pathname.split("/").map((seg) => encodeURIComponent(decodeURIComponent(seg))).join("/");
  const canonical = [method, canonicalUri, url.searchParams.toString(),
    `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`,
    "host;x-amz-content-sha256;x-amz-date", payloadHash].join("\n");
  const scope = `${date}/${s.region}/s3/aws4_request`;
  const toSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256hex(canonical)}`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${s.secretAccessKey}`, date), s.region), "s3"), "aws4_request");
  const signature = crypto.createHmac("sha256", signingKey).update(toSign).digest("hex");
  return {
    Authorization: `AWS4-HMAC-SHA256 Credential=${s.accessKeyId}/${scope}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${signature}`,
    "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate,
  };
}
const s3ObjectUrl = (key: string): URL => {
  const s = imageConfig.s3;
  const base = s.endpoint.replace(/\/+$/, "");
  return new URL(`${base}/${s.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`);
};
const s3Configured = (): boolean => {
  const s = imageConfig.s3;
  return !!(s.endpoint && s.bucket && s.accessKeyId && s.secretAccessKey);
};
async function s3Put(buffer: Buffer, key: string, mime: string): Promise<void> {
  const url = s3ObjectUrl(key);
  const r = await fetch(url, { method: "PUT", headers: { ...s3SignedHeaders("PUT", url, sha256hex(buffer)), "content-type": mime }, body: buffer as any });
  if (!r.ok) throw new Error(`S3 upload failed (HTTP ${r.status})`);
}
async function s3Delete(key: string): Promise<void> {
  const url = s3ObjectUrl(key);
  const r = await fetch(url, { method: "DELETE", headers: s3SignedHeaders("DELETE", url, sha256hex("")) });
  if (r.ok || r.status === 404) return; // 204 deleted; 404 already gone
  throw new Error(`S3 delete failed (HTTP ${r.status}) for key ${key}`);
}

/* ── Cloudinary ────────────────────────────────────────────────────────── */
const cloudinaryConfigured = (): boolean => {
  const c = imageConfig.cloudinary;
  return !!(c.cloudName && c.apiKey && c.apiSecret);
};
async function cloudinaryDestroy(publicId: string): Promise<void> {
  const c = imageConfig.cloudinary;
  const ts = Math.floor(Date.now() / 1000).toString();
  const signature = crypto.createHash("sha1").update(`public_id=${publicId}&timestamp=${ts}${c.apiSecret}`).digest("hex");
  const form = new FormData();
  form.append("public_id", publicId); form.append("api_key", c.apiKey);
  form.append("timestamp", ts); form.append("signature", signature);
  const r = await fetch(`https://api.cloudinary.com/v1_1/${c.cloudName}/image/destroy`, { method: "POST", body: form });
  const j: any = await r.json().catch(() => ({}));
  if (r.ok && (j.result === "ok" || j.result === "not found")) return;
  throw new Error(`Cloudinary delete failed (HTTP ${r.status}${j?.error?.message ? `: ${String(j.error.message).slice(0, 120)}` : ""}) for ${publicId}`);
}

export const ImageStorage = {
  /** Store via the configured adapter; cloudinary/S3 fall back to local when unconfigured. */
  async store(buffer: Buffer, originalName: string, mime: string): Promise<StoredImage> {
    const provider = imageConfig.storageProvider;
    if (provider === "cloudinary" && cloudinaryConfigured()) {
      const c = imageConfig.cloudinary;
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
        console.warn(`[image-storage] Cloudinary upload HTTP ${r.status}; storing locally instead.`);
      } catch (e: any) { console.warn(`[image-storage] Cloudinary upload failed (${String(e?.message || e).slice(0, 120)}); storing locally instead.`); }
    }
    if (provider === "s3" && s3Configured()) {
      try {
        const key = `chatbot-image-search/${Date.now()}-${crypto.randomUUID()}${extFor(mime, originalName)}`;
        await s3Put(buffer, key, mime);
        const s = imageConfig.s3;
        const url = s.publicBaseUrl ? `${s.publicBaseUrl}/${key}` : s3ObjectUrl(key).toString();
        return { provider: "s3", storageKey: key, url, expiresAt: retentionExpiresAt(new Date(), imageConfig.retentionHours) };
      } catch (e: any) { console.warn(`[image-storage] S3 upload failed (${String(e?.message || e).slice(0, 120)}); storing locally instead.`); }
    }
    return storeLocal(buffer, originalName, mime);
  },
  /** Delete the origin object. Already-gone counts as success; every other
   *  failure THROWS so the caller keeps metadata and retries — a deletion
   *  is never reported that did not happen. */
  async remove(storageKey: string, provider: string): Promise<void> {
    if (provider === "cloudinary") {
      if (!cloudinaryConfigured()) throw new Error("Cloudinary image cannot be deleted: CLOUDINARY_* credentials are not configured on this server.");
      return cloudinaryDestroy(storageKey);
    }
    if (provider === "s3") {
      if (!s3Configured()) throw new Error("S3 image cannot be deleted: S3_* credentials are not configured on this server.");
      return s3Delete(storageKey);
    }
    if (provider !== "local") throw new Error(`Unknown image storage provider "${provider}" — origin file not deleted.`);
    try { await fs.unlink(path.join(path.resolve(imageConfig.storageDir), path.basename(storageKey))); }
    catch (e: any) { if (e?.code !== "ENOENT") throw e; }
  },
  /** Delete expired origin files described by metadata rows. Only real
   *  deletions count; failures are listed for retry, never counted. */
  async cleanupExpiredDetailed(
    rows: { storageKey: string; provider?: string; expiresAt: Date }[], now = new Date(),
  ): Promise<{ removed: number; removedKeys: string[]; failed: { storageKey: string; provider: string; message: string }[] }> {
    const removedKeys: string[] = [];
    const failed: { storageKey: string; provider: string; message: string }[] = [];
    for (const r of rows) {
      if (!isExpired(r.expiresAt, now)) continue;
      try { await this.remove(r.storageKey, r.provider || "local"); removedKeys.push(r.storageKey); }
      catch (e: any) { failed.push({ storageKey: r.storageKey, provider: r.provider || "local", message: String(e?.message || e).slice(0, 200) }); }
    }
    return { removed: removedKeys.length, removedKeys, failed };
  },
  async cleanupExpired(rows: { storageKey: string; provider?: string; expiresAt: Date }[], now = new Date()): Promise<number> {
    return (await this.cleanupExpiredDetailed(rows, now)).removed;
  },
};
