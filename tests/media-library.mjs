// Media library (2 Jan 2027, licence keys: none) — School pattern,
// multi-client. Pure helpers + service test with temp MEDIA_STORAGE_DIR and
// mocked prisma (no DB needed); full HTTP only when API_URL + PORTAL_TOKEN set.
// Run AFTER `npx tsc`: node tests/media-library.mjs  (npm run test:media)
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "chatbot-media-test-"));
Object.assign(process.env, {
  MEDIA_STORAGE_DIR: tmp,
  MEDIA_PUBLIC_BASE_URL: "https://media.example.com/media-files",
  LICENSE_MODE: "enforce",
});
delete process.env.DATABASE_URL;

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };
const rejects = async (fn, code, m) => {
  try { await fn(); } catch (e) { ok(e.code === code, `${m} (${code}, got ${e.code}: ${e.message})`); return e; }
  assert.fail(`${m} — expected rejection ${code}`);
};

/* ── mocked prisma (mediaFile / chatbotSetting / auditLog) ─────────────── */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1;
const mediaRows = []; const settingRows = []; const auditRows = [];
const matchWhere = (row, where = {}) => Object.entries(where).every(([k, c]) => {
  if (k === "OR") return c.some((w) => matchWhere(row, w));
  if (c && typeof c === "object" && !(c instanceof Date)) {
    if ("in" in c) return c.in.includes(row[k]);
    if ("contains" in c) return String(row[k] ?? "").toLowerCase().includes(String(c.contains).toLowerCase());
    return true;
  }
  return row[k] === c;
});
prisma.mediaFile = {
  findMany: async ({ where = {}, skip = 0, take } = {}) =>
    mediaRows.filter((r) => matchWhere(r, where))
      .sort((a, b) => b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)))
      .slice(skip, take === undefined ? undefined : skip + take),
  findFirst: async ({ where = {} } = {}) => mediaRows.find((r) => matchWhere(r, where)) || null,
  count: async ({ where = {} } = {}) => mediaRows.filter((r) => matchWhere(r, where)).length,
  aggregate: async ({ where = {} } = {}) => {
    const rows = mediaRows.filter((r) => matchWhere(r, where));
    return { _sum: { sizeBytes: rows.reduce((s, r) => s + r.sizeBytes, 0) }, _count: { _all: rows.length } };
  },
  create: async ({ data }) => { const row = { id: `mf-${seq++}`, createdAt: new Date(Date.now() + seq), ...data }; mediaRows.push(row); return row; },
  update: async ({ where, data }) => { const row = mediaRows.find((r) => r.id === where.id); Object.assign(row, data); return row; },
  delete: async ({ where }) => { const i = mediaRows.findIndex((r) => r.id === where.id); return mediaRows.splice(i, 1)[0]; },
};
prisma.chatbotSetting = {
  findUnique: async ({ where }) => settingRows.find((r) =>
    r.clientKey === where.clientKey_key.clientKey && r.key === where.clientKey_key.key) || null,
  findMany: async ({ where = {} } = {}) => settingRows.filter((r) => matchWhere(r, where)),
  update: async ({ where, data }) => {
    const row = settingRows.find((r) => r.clientKey === where.clientKey_key.clientKey && r.key === where.clientKey_key.key);
    Object.assign(row, data); return row;
  },
};
prisma.auditLog = { create: async ({ data }) => { auditRows.push(data); return data; } };
prisma.$transaction = async (fn) => fn({ mediaFile: prisma.mediaFile, chatbotSetting: prisma.chatbotSetting });

const svc = await import("../dist/app/modules/Media/media.service.js");
const actor = { actorType: "portal", actorId: "user-1", ip: "127.0.0.1" };

/* ── pure: normalizeChangeBase / changeUrlBase (School logic) ──────────── */
ok(svc.normalizeChangeBase(" https://cdn.example.com/media-files/ ") === "https://cdn.example.com/media-files", "normalize trims + strips trailing slash");
ok(svc.normalizeChangeBase("ftp://x.example.com") === "", "normalize rejects non-http(s)");
ok(svc.normalizeChangeBase("https://user:pw@x.example.com") === "", "normalize rejects credentials");
ok(svc.normalizeChangeBase("https://x.example.com/?a=1") === "", "normalize rejects query");
ok(svc.normalizeChangeBase(42) === "" && svc.normalizeChangeBase("") === "", "normalize rejects non-string/empty");
ok(svc.changeUrlBase("https://old.example.com/media-files/client-a/f.png", "https://new.example.com/media-files")
  === "https://new.example.com/media-files/client-a/f.png", "changeUrlBase does not double the base path");
ok(svc.changeUrlBase("https://old.example.com/media-files/client-a/f.png", "https://new.example.com")
  === "https://new.example.com/media-files/client-a/f.png", "changeUrlBase keeps full path on origin-only base");
ok(svc.changeUrlBase("/media-files/client-a/f.png", "https://new.example.com/media-files")
  === "https://new.example.com/media-files/client-a/f.png", "changeUrlBase handles relative stored URL");
ok(svc.sanitizeClientSegment("client-a") === "client-a" && svc.sanitizeClientSegment("../evil") !== "../evil",
  "client segment sanitized (no traversal)");

/* ── pure: magic-byte detection ────────────────────────────────────────── */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
ok(svc.detectMediaType(PNG, "a.png")?.mimeType === "image/png", "png magic accepted");
ok(svc.detectMediaType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]), "a.jpeg")?.ext === ".jpg", "jpeg magic accepted");
ok(svc.detectMediaType(Buffer.from("GIF89a...."), "a.gif")?.kind === "image", "gif magic accepted");
ok(svc.detectMediaType(Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP")]), "a.webp")?.mimeType === "image/webp", "webp magic accepted");
ok(svc.detectMediaType(Buffer.from("%PDF-1.7\n"), "a.pdf")?.kind === "document", "pdf magic accepted");
ok(svc.detectMediaType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 9]), "a.docx")?.ext === ".docx", "zip magic + .docx accepted");
ok(svc.detectMediaType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 9]), "a.zip") === null, "bare zip rejected");
ok(svc.detectMediaType(Buffer.from("MZ\x90\x00"), "evil.png") === null, "executable renamed .png rejected");
ok(svc.detectMediaType(PNG, "a.pdf") === null, "png named .pdf rejected (mismatch)");
ok(svc.detectMediaType(Buffer.from("hello\n"), "a.txt")?.mimeType === "text/plain", "txt accepted");
ok(svc.detectMediaType(Buffer.from('{"a":1}'), "a.json")?.mimeType === "application/json", "valid json accepted");
ok(svc.detectMediaType(Buffer.from("{nope"), "a.json") === null, "invalid json rejected");
ok(svc.detectMediaType(Buffer.from("<svg onload=1>"), "a.svg") === null, "svg rejected");
ok(svc.detectMediaType(Buffer.from([0x41, 0x00, 0x42]), "a.txt") === null, "binary named .txt rejected");

/* ── service: upload / list / usage / cap / download ───────────────────── */
const up1 = await svc.uploadMedia("client-a", { buffer: PNG, originalname: "logo.png" }, actor);
ok(up1.url.startsWith("https://media.example.com/media-files/client-a/") && up1.url.endsWith(".png"), "upload public URL shape");
ok(fs.existsSync(path.join(tmp, "client-a", up1.storedName)), "upload written under <dir>/<clientKey>/");
const up2 = await svc.uploadMedia("client-a", { buffer: Buffer.from("notes\n"), originalname: "notes.txt" }, actor);
const upB = await svc.uploadMedia("client-b", { buffer: PNG, originalname: "other.png" }, actor);

const list = await svc.listMedia("client-a", { page: 1, limit: 1 });
ok(list.total === 2 && list.items.length === 1 && list.hasMore === true && list.totalPages === 2, "list paginates own client only");
ok((await svc.listMedia("client-a", { search: "logo" })).total === 1, "list search by name");
ok((await svc.listMedia("client-b", {})).total === 1, "other client sees only its own files");

let usage = await svc.storageUsage("client-a");
ok(usage.unlimited === true && usage.capBytes === null && usage.percent === null && usage.fileCount === 2
  && usage.usedBytes === PNG.length + 6, "storageUsage unlimited shape");

settingRows.push({ clientKey: "client-a", key: "client_storage_cap_mb", value: "0.00001" }); // ~10 bytes
usage = await svc.storageUsage("client-a");
ok(usage.unlimited === false && usage.capBytes === 10 && usage.percent > 100, "storageUsage capped shape");
const before = mediaRows.length;
const capErr = await rejects(() => svc.uploadMedia("client-a", { buffer: PNG, originalname: "more.png" }, actor),
  "STORAGE_CAP_EXCEEDED", "over-cap upload refused");
ok(capErr.status === 413 && mediaRows.length === before, "over-cap: 413, nothing written, existing kept");
settingRows.length = 0; // blank/absent = unlimited again
await rejects(() => svc.uploadMedia("client-a", { buffer: Buffer.from("MZ"), originalname: "x.png" }, actor),
  "MEDIA_TYPE_NOT_ALLOWED", "fake png upload refused");
await rejects(() => svc.uploadMedia("client-a", undefined, actor), "MEDIA_FILE_REQUIRED", "missing file refused");

const dl = await svc.downloadMedia(up1.id, "client-a");
ok(dl.buffer.equals(PNG) && dl.filename === "logo.png" && dl.contentType === "image/png", "download returns bytes + original name");
await rejects(() => svc.downloadMedia(up1.id, "client-b"), "MEDIA_NOT_FOUND", "cross-client download blocked (404)");

/* ── change-urls: preview, selected-only apply, settings copies ────────── */
settingRows.push(
  { clientKey: "client-a", key: "chatbot_greeting", value: `see ${up1.url} and ${up1.url}` },
  { clientKey: "client-a", key: "chatbot_api_key", value: up1.url },
  { clientKey: "client-b", key: "chatbot_greeting", value: up1.url },
);
const preview = await svc.changeMediaUrls("client-a",
  { ids: [up1.id], newBase: "https://cdn.example.com/media-files", preview: true }, actor);
ok(preview.preview === true && preview.applied === false && preview.changed === 1
  && preview.oldBases[0].base === "https://media.example.com"
  && preview.examples[0].after === `https://cdn.example.com/media-files/client-a/${up1.storedName}`,
  "change-urls preview counts/examples/oldBases");
ok(preview.settings.records === 1 && preview.settings.occurrences === 2, "preview counts exact settings copies (secret + other client excluded)");
ok(mediaRows.find((r) => r.id === up1.id).url === up1.url, "preview changes nothing");

const applied = await svc.changeMediaUrls("client-a",
  { ids: [up1.id], newBase: "https://cdn.example.com/media-files", preview: false }, actor);
ok(applied.applied === true && mediaRows.find((r) => r.id === up1.id).url.startsWith("https://cdn.example.com/"),
  "change-urls apply updates selected row");
ok(mediaRows.find((r) => r.id === up2.id).url === up2.url, "unselected file untouched (no global rewrite)");
ok(settingRows[0].value.includes("https://cdn.example.com/") && !settingRows[0].value.includes("media.example.com"),
  "exact settings copies updated");
ok(settingRows[1].value === up1.url && settingRows[2].value === up1.url, "secret + other-client settings untouched");
await rejects(() => svc.changeMediaUrls("client-a", { ids: [up1.id], newBase: "not-a-url" }, actor),
  "MEDIA_URL_BASE_INVALID", "invalid newBase refused");

/* ── bulk delete: partial failures, max 200 ────────────────────────────── */
const bulk = await svc.bulkDeleteMedia("client-a", [up2.id, "missing-id", upB.id], actor);
ok(bulk.deletedCount === 1 && bulk.failedCount === 2 && bulk.requested === 3, "bulk delete partial failures reported");
ok(!fs.existsSync(path.join(tmp, "client-a", up2.storedName)), "bulk delete removes bytes");
ok(mediaRows.some((r) => r.id === upB.id), "cross-client id not deleted");
await rejects(() => svc.bulkDeleteMedia("client-a", Array.from({ length: 201 }, (_, i) => `id-${i}`), actor),
  "MEDIA_SELECTION_TOO_LARGE", "bulk delete max 200 enforced");
ok(auditRows.some((a) => a.action === "media.changeUrls") && auditRows.some((a) => a.action === "media.bulkDelete"),
  "change-urls + bulk-delete audited");

/* ── static wiring assertions ──────────────────────────────────────────── */
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
ok(read("prisma/schema.prisma").includes("model MediaFile"), "schema has MediaFile");
ok(fs.existsSync(path.join(root, "prisma/migrations/20270102000000_media_library/migration.sql")), "additive migration exists");
ok(read("src/app/modules/Portal/portal.route.ts").includes("registerPortalMediaRoutes"), "portal media routes registered");
ok(read("src/app/modules/Developer/dev.route.ts").includes("registerOwnerMediaRoutes"), "owner media routes registered");
ok(read("src/app.ts").includes('"/media-files"') && read("src/app.ts").includes("express.static"), "app serves /media-files static");
ok(read("src/app/modules/Settings/settings.registry.ts").includes('"client_storage_cap_mb"'), "cap registered in settings registry");
ok(JSON.parse(read("package.json")).scripts["test:media"] === "node tests/media-library.mjs", "package.json test:media");

/* ── optional live HTTP (API_URL + PORTAL_TOKEN) ───────────────────────── */
if (process.env.API_URL && process.env.PORTAL_TOKEN) {
  const res = await fetch(`${process.env.API_URL.replace(/\/+$/, "")}/api/portal/media/storage-usage`,
    { headers: { authorization: `Bearer ${process.env.PORTAL_TOKEN}` } });
  const body = await res.json().catch(() => ({}));
  ok(res.ok && body.success === true && "usedBytes" in (body.data || {}), "live HTTP storage-usage shape");
} else {
  console.log("skip - live HTTP (set API_URL + PORTAL_TOKEN to run)");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nmedia-library: ${n} checks passed`);
