// Media/image delete audit (2 Jan 2027, licence keys: none) — origin
// delete for local/Cloudinary/S3, partial-failure states, DB-driven
// expiry cleanup, client-delete cleanup. Mocked prisma + fetch, temp dirs.
// Run AFTER `npx tsc`: node tests/media-delete-audit.mjs
import assert from "node:assert";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "chatbot-delete-audit-"));
Object.assign(process.env, {
  MEDIA_STORAGE_DIR: path.join(tmp, "media"),
  IMAGE_STORAGE_DIR: path.join(tmp, "images"),
  IMAGE_STORAGE_PROVIDER: "local",
  CLOUDINARY_CLOUD_NAME: "testcloud", CLOUDINARY_API_KEY: "key123",
  CLOUDINARY_API_SECRET: "secret123",
  S3_ENDPOINT: "https://s3.example.com", S3_BUCKET: "bucket1",
  S3_ACCESS_KEY_ID: "AKID", S3_SECRET_ACCESS_KEY: "s3secret", S3_REGION: "us-east-1",
  LICENSE_MODE: "enforce",
});
delete process.env.DATABASE_URL;

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };

/* ── mocked prisma ─────────────────────────────────────────────────────── */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1;
const mediaRows = [], settingRows = [], auditRows = [], imageLogs = [], clientRows = [];
const match = (row, where = {}) => Object.entries(where).every(([k, c]) => {
  if (c && typeof c === "object" && !(c instanceof Date)) {
    if ("in" in c) return c.in.includes(row[k]);
    if ("lte" in c) return row[k] <= c.lte;
    return true;
  }
  return row[k] === c;
});
const del = (rows) => async ({ where }) => {
  const i = rows.findIndex((r) => r.id === where.id);
  if (i < 0) { const e = new Error("Record to delete does not exist."); e.code = "P2025"; throw e; }
  return rows.splice(i, 1)[0];
};
prisma.mediaFile = {
  findMany: async ({ where = {}, take } = {}) => mediaRows.filter((r) => match(r, where)).slice(0, take),
  findFirst: async ({ where = {} } = {}) => mediaRows.find((r) => match(r, where)) || null,
  count: async ({ where = {} } = {}) => mediaRows.filter((r) => match(r, where)).length,
  aggregate: async ({ where = {} } = {}) => {
    const rows = mediaRows.filter((r) => match(r, where));
    return { _sum: { sizeBytes: rows.reduce((s, r) => s + r.sizeBytes, 0) }, _count: { _all: rows.length } };
  },
  create: async ({ data }) => { const row = { id: `mf-${seq++}`, createdAt: new Date(), ...data }; mediaRows.push(row); return row; },
  update: async ({ where, data }) => { const row = mediaRows.find((r) => r.id === where.id); Object.assign(row, data); return row; },
  delete: del(mediaRows),
};
prisma.chatbotSetting = {
  findUnique: async ({ where }) => settingRows.find((r) =>
    r.clientKey === where.clientKey_key.clientKey && r.key === where.clientKey_key.key) || null,
  findMany: async ({ where = {} } = {}) => settingRows.filter((r) => match(r, where)),
  update: async ({ where, data }) => {
    const row = settingRows.find((r) => r.clientKey === where.clientKey_key.clientKey && r.key === where.clientKey_key.key);
    Object.assign(row, data); return row;
  },
};
prisma.imageSearchLog = {
  findMany: async ({ where = {}, take } = {}) => imageLogs.filter((r) => match(r, where)).slice(0, take),
  create: async ({ data }) => { const row = { id: `il-${seq++}`, createdAt: new Date(), ...data }; imageLogs.push(row); return row; },
  delete: del(imageLogs),
};
prisma.clientConfig = {
  findUnique: async ({ where }) => clientRows.find((r) => r.id === where.id) || null,
  delete: del(clientRows),
};
prisma.auditLog = { create: async ({ data }) => { auditRows.push(data); return data; } };
prisma.$transaction = async (fn) => fn({ mediaFile: prisma.mediaFile, chatbotSetting: prisma.chatbotSetting });

const media = await import("../dist/app/modules/Media/media.service.js");
const { ImageStorage } = await import("../dist/app/modules/ImageSearch/storage.js");
const imgSvc = await import("../dist/app/modules/ImageSearch/imagesearch.service.js");
const actor = { actorType: "portal", actorId: "user-1", ip: "127.0.0.1" };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

/* ── media bulk-delete partial states ──────────────────────────────────── */
const up1 = await media.uploadMedia("client-a", { buffer: PNG, originalname: "logo.png" }, actor);
settingRows.push({ clientKey: "client-a", key: "brand_logo_url", value: up1.url });
const r1 = await media.bulkDeleteMedia("client-a", [up1.id], actor);
ok(r1.deletedCount === 1 && r1.referencedInSettings === 1,
  "delete reports settings still referencing the deleted URL");
ok(!fs.existsSync(path.join(tmp, "media", "client-a")), "empty client folder cleaned up");

// DB delete fails after unlink: fileRemoved=true, row remains, retry clears.
const up2 = await media.uploadMedia("client-a", { buffer: PNG, originalname: "b.png" }, actor);
const realDelete = prisma.mediaFile.delete;
let failOnce = true;
prisma.mediaFile.delete = async (args) => {
  if (failOnce) { failOnce = false; throw new Error("db down"); }
  return realDelete(args);
};
const r2 = await media.bulkDeleteMedia("client-a", [up2.id], actor);
ok(r2.deletedCount === 0 && r2.failedCount === 1 && r2.failed[0].fileRemoved === true
  && /Delete it again/.test(r2.failed[0].message), "DB failure after unlink: fileRemoved state + retry message");
ok(mediaRows.some((r) => r.id === up2.id), "row remains for retry (not silently orphaned bytes)");
const r3 = await media.bulkDeleteMedia("client-a", [up2.id], actor);
ok(r3.deletedCount === 1 && !mediaRows.some((r) => r.id === up2.id), "retry clears the entry (missing bytes tolerated)");

// Concurrent delete: row already gone (P2025) counts as deleted.
const up3 = await media.uploadMedia("client-a", { buffer: PNG, originalname: "c.png" }, actor);
prisma.mediaFile.delete = async () => { const e = new Error("gone"); e.code = "P2025"; throw e; };
const r4 = await media.bulkDeleteMedia("client-a", [up3.id], actor);
ok(r4.deletedCount === 1 && r4.failedCount === 0, "concurrent already-deleted counts as success");
prisma.mediaFile.delete = realDelete;
mediaRows.splice(0, mediaRows.length);

/* ── Cloudinary / S3 origin delete (mock fetch) ────────────────────────── */
const calls = [];
let fetchMode = "ok";
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), method: opts.method || "GET", headers: opts.headers || {}, body: opts.body });
  if (fetchMode === "fail") return { ok: false, status: 500, json: async () => ({ error: { message: "boom" } }) };
  if (String(url).includes("cloudinary")) return { ok: true, status: 200, json: async () => ({ result: "ok" }) };
  return { ok: true, status: opts.method === "DELETE" ? 204 : 200, json: async () => ({}) };
};
await ImageStorage.remove("chatbot-image-search/abc", "cloudinary");
const destroy = calls.at(-1);
ok(destroy.url === "https://api.cloudinary.com/v1_1/testcloud/image/destroy" && destroy.method === "POST",
  "cloudinary remove calls signed destroy endpoint");
const form = destroy.body;
const expectSig = crypto.createHash("sha1")
  .update(`public_id=chatbot-image-search/abc&timestamp=${form.get("timestamp")}secret123`).digest("hex");
ok(form.get("signature") === expectSig && form.get("public_id") === "chatbot-image-search/abc",
  "cloudinary destroy signature correct");

await ImageStorage.remove("chatbot-image-search/x.png", "s3");
const s3del = calls.at(-1);
ok(s3del.method === "DELETE" && s3del.url === "https://s3.example.com/bucket1/chatbot-image-search/x.png"
  && /^AWS4-HMAC-SHA256 Credential=AKID\//.test(s3del.headers.Authorization),
  "s3 remove sends SigV4 DeleteObject");

fetchMode = "fail";
await assert.rejects(() => ImageStorage.remove("chatbot-image-search/abc", "cloudinary"), /Cloudinary delete failed/,
  "cloudinary failure throws (never silent)"); n++; console.log("ok - cloudinary failure throws");
await assert.rejects(() => ImageStorage.remove("k.png", "s3"), /S3 delete failed/);
n++; console.log("ok - s3 failure throws");
await assert.rejects(() => ImageStorage.remove("k.png", "ftp"), /Unknown image storage provider/);
n++; console.log("ok - unknown provider throws");
fetchMode = "ok";

// cleanupExpiredDetailed honest counts
const past = new Date(Date.now() - 1000);
const det = await ImageStorage.cleanupExpiredDetailed([
  { storageKey: "a/b", provider: "cloudinary", expiresAt: past },
  { storageKey: "gone.png", provider: "local", expiresAt: past },
  { storageKey: "future.png", provider: "local", expiresAt: new Date(Date.now() + 3600_000) },
]);
ok(det.removed === 2 && det.failed.length === 0, "cleanup counts only expired + really removed");

/* ── DB-driven expiry cleanup: failure keeps row for retry ─────────────── */
imageLogs.push(
  { id: "il-old-cloud", clientKey: "client-a", storageProvider: "cloudinary", storageKey: "folder/old", expiresAt: past },
  { id: "il-future", clientKey: "client-a", storageProvider: "local", storageKey: "future.png", expiresAt: new Date(Date.now() + 3600_000) },
);
fetchMode = "fail";
const c1 = await imgSvc.cleanupExpiredImageLogs();
ok(c1.removed === 0 && c1.failed.length === 1 && imageLogs.some((r) => r.id === "il-old-cloud"),
  "failed origin delete keeps DB row for retry, not counted removed");
fetchMode = "ok";
const c2 = await imgSvc.cleanupExpiredImageLogs();
ok(c2.removed === 1 && !imageLogs.some((r) => r.id === "il-old-cloud")
  && imageLogs.some((r) => r.id === "il-future"), "retry deletes origin + row; unexpired kept");
imageLogs.splice(0, imageLogs.length);

/* ── client delete cleans media + image origin, aborts on partial ─────── */
const { DevService } = await import("../dist/app/modules/Developer/dev.service.js");
clientRows.push({ id: "cl-1", clientKey: "client-del", config: {}, features: {} });
const upD = await media.uploadMedia("client-del", { buffer: PNG, originalname: "d.png" }, actor);
imageLogs.push({ id: "il-del", clientKey: "client-del", storageProvider: "cloudinary", storageKey: "folder/del", expiresAt: new Date(Date.now() + 3600_000) });
fetchMode = "fail";
await assert.rejects(() => DevService.deleteClient("cl-1"),
  (e) => e.code === "CLIENT_DELETE_STORAGE_FAILED" && e.status === 409);
n++; console.log("ok - partial storage failure aborts client delete with 409");
ok(clientRows.some((r) => r.id === "cl-1"), "client NOT deleted on partial failure");
ok(!mediaRows.some((r) => r.id === upD.id), "already-removed media stays removed");
ok(imageLogs.some((r) => r.id === "il-del"), "failed image log kept for retry");
fetchMode = "ok";
await DevService.deleteClient("cl-1");
ok(!clientRows.length && !imageLogs.length && !mediaRows.length,
  "retry deletes client + remaining image origin/rows, nothing orphaned");

console.log(`\nmedia-delete-audit: ${n} checks passed`);
