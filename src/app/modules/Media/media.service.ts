/**
 * Media library (2 Jan 2027, licence keys: none) — School media pattern
 * adapted multi-client. Every row/file is clientKey-scoped; files are
 * PERMANENT (no expiry, no auto-delete — only an explicit bulk-delete by
 * portal staff / owner removes them).
 *
 * Storage: local volume dir MEDIA_STORAGE_DIR (default <cwd>/storage/media),
 * one subfolder per client: <dir>/<clientKey sanitized>/<uuid>.<ext>.
 * Public URL: MEDIA_PUBLIC_BASE_URL (full base, e.g.
 * https://chatbotapi.webcraft.com.bd/media-files) else
 * BACKEND_PUBLIC_URL + /media-files, served by express.static in app.ts.
 * Files are public by URL (unguessable uuid name) — never upload secrets.
 *
 * Storage cap: client setting `client_storage_cap_mb` (settings registry,
 * Client limits; blank/absent/0 = unlimited). Over-cap uploads are refused
 * 413 STORAGE_CAP_EXCEEDED before anything is written; existing files are
 * never deleted to make room.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "../../../config";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";

const db = prisma as any;
export const MEDIA_MAX_BYTES = 10 * 1024 * 1024;
export const MEDIA_BULK_DELETE_MAX = 200;
export const MEDIA_CHANGE_URL_MAX = 200;
export const MEDIA_CAP_SETTING_KEY = "client_storage_cap_mb";
export const MEDIA_ALLOWED_LABEL = "PNG, JPEG, WebP or GIF image, PDF, .txt, .md, .csv, .json or .docx";

export interface MediaActor { actorType: "portal" | "owner"; actorId?: string | null; ip?: string | null }
export interface MediaUploadFile { buffer: Buffer; originalname?: string; mimetype?: string }

export const mediaStorageDir = (): string =>
  path.resolve(process.env.MEDIA_STORAGE_DIR?.trim() || path.join(process.cwd(), "storage", "media"));

export const mediaPublicBaseUrl = (): string => {
  const explicit = (process.env.MEDIA_PUBLIC_BASE_URL || "").trim().replace(/\/+$/, "");
  if (explicit) return explicit;
  const backend = (config.backendPublicUrl || "").trim().replace(/\/+$/, "");
  return backend ? `${backend}/media-files` : "/media-files";
};

/** Folder-safe client segment; a hash suffix keeps two different clientKeys
 *  that sanitize to the same segment from sharing a folder. */
export function sanitizeClientSegment(clientKey: string): string {
  const raw = String(clientKey || "").trim();
  const clean = raw.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^\.+/, "").slice(0, 80) || "client";
  return clean === raw ? clean : `${clean}-${crypto.createHash("sha256").update(raw).digest("hex").slice(0, 8)}`;
}

const mediaFilePath = (clientKey: string, storedName: string): string => {
  const dir = path.join(mediaStorageDir(), sanitizeClientSegment(clientKey));
  const abs = path.resolve(dir, path.basename(storedName));
  if (!abs.startsWith(path.resolve(dir) + path.sep))
    throw new ClassifiedError(400, "Invalid media file name.", "MEDIA_NOT_FOUND");
  return abs;
};

/* ── magic-byte type detection (§18: never trust the declared type) ────── */
export interface DetectedMediaType { mimeType: string; ext: string; kind: "image" | "document" | "text" }
const startsWith = (buf: Buffer, bytes: number[], offset = 0): boolean =>
  buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);
const asciiAt = (buf: Buffer, text: string, offset = 0): boolean =>
  buf.length >= offset + text.length && buf.subarray(offset, offset + text.length).toString("latin1") === text;

const TEXT_TYPES: Record<string, DetectedMediaType> = {
  txt: { mimeType: "text/plain", ext: ".txt", kind: "text" },
  md: { mimeType: "text/markdown", ext: ".md", kind: "text" },
  csv: { mimeType: "text/csv", ext: ".csv", kind: "text" },
  json: { mimeType: "application/json", ext: ".json", kind: "text" },
};

/** Detect by magic bytes; the extension only disambiguates text formats and
 *  .docx (a zip). A mismatch (e.g. an executable renamed .png, a zip named
 *  .docx is fine but a PNG named .pdf is not) returns null = rejected. */
export function detectMediaType(buffer: Buffer, originalName = ""): DetectedMediaType | null {
  if (!buffer?.length) return null;
  const ext = (path.extname(String(originalName || "")).slice(1) || "").toLowerCase();
  let magic: DetectedMediaType | null = null;
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    magic = { mimeType: "image/png", ext: ".png", kind: "image" };
  else if (startsWith(buffer, [0xff, 0xd8, 0xff]))
    magic = { mimeType: "image/jpeg", ext: ".jpg", kind: "image" };
  else if (asciiAt(buffer, "GIF87a") || asciiAt(buffer, "GIF89a"))
    magic = { mimeType: "image/gif", ext: ".gif", kind: "image" };
  else if (asciiAt(buffer, "RIFF") && asciiAt(buffer, "WEBP", 8))
    magic = { mimeType: "image/webp", ext: ".webp", kind: "image" };
  else if (asciiAt(buffer, "%PDF-"))
    magic = { mimeType: "application/pdf", ext: ".pdf", kind: "document" };
  else if (startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) || startsWith(buffer, [0x50, 0x4b, 0x05, 0x06]) || startsWith(buffer, [0x50, 0x4b, 0x07, 0x08]))
    magic = ext === "docx"
      ? { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: ".docx", kind: "document" }
      : null; // a bare zip (or xlsx/pptx/jar…) is not allowed
  if (magic) {
    // Extension, when present, must agree with the bytes (jpg == jpeg).
    const extOk = !ext || ext === magic.ext.slice(1) || (magic.ext === ".jpg" && ext === "jpeg");
    return extOk ? magic : null;
  }
  // Text formats have no magic: extension + strict UTF-8 + no NUL/control
  // bytes (tab/newline/CR/form-feed allowed); .json must actually parse.
  const text = TEXT_TYPES[ext];
  if (!text) return null;
  let decoded: string;
  try { decoded = new TextDecoder("utf-8", { fatal: true }).decode(buffer); } catch { return null; }
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(decoded)) return null;
  if (ext === "json") { try { JSON.parse(decoded); } catch { return null; } }
  return text;
}

/* ── Change URL helpers (School AF-series, selected media only) ────────── */
export function normalizeChangeBase(value: unknown): string {
  if (typeof value !== "string") return "";
  const raw = value.trim().replace(/\/+$/, "");
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    if (u.username || u.password || u.search || u.hash) return "";
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch { return ""; }
}
/** Replace a URL's base with newBase, preserving the file path. If newBase
 *  carries a path that already prefixes the file path (…/media-files +
 *  /media-files/<client>/…), it is not doubled. Relative stored URLs
 *  (/media-files/…) are supported too. */
export function changeUrlBase(url: string, newBase: string): string {
  const base = new URL(newBase);
  const basePath = base.pathname.replace(/\/+$/, "");
  let pathname: string; let suffix = "";
  if (/^https?:\/\//i.test(url)) {
    const old = new URL(url);
    pathname = old.pathname; suffix = `${old.search}${old.hash}`;
  } else {
    const m = /^([^?#]*)([?#].*)?$/.exec(url);
    pathname = m?.[1] || url; suffix = m?.[2] || "";
  }
  const rest = basePath && (pathname === basePath || pathname.startsWith(`${basePath}/`))
    ? pathname.slice(basePath.length)
    : pathname;
  return `${newBase}${rest}${suffix}`;
}

/* ── views / cap ────────────────────────────────────────────────────────── */
export const mediaView = (row: any) => ({
  id: String(row.id), clientKey: row.clientKey, name: row.name, storedName: row.storedName,
  url: row.url, mimeType: row.mimeType, sizeBytes: Number(row.sizeBytes) || 0,
  kind: row.kind, uploadedBy: row.uploadedBy || null,
  createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
});

async function capMbFor(clientKey: string): Promise<number | null> {
  const row = await db.chatbotSetting.findUnique({
    where: { clientKey_key: { clientKey, key: MEDIA_CAP_SETTING_KEY } },
  }).catch(() => null);
  const raw = String(row?.value ?? "").trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null; // blank/0/invalid = unlimited
}

export async function storageUsage(clientKey: string) {
  const [agg, capMb] = await Promise.all([
    db.mediaFile.aggregate({ where: { clientKey }, _sum: { sizeBytes: true }, _count: { _all: true } }),
    capMbFor(clientKey),
  ]);
  const usedBytes = Number(agg?._sum?.sizeBytes) || 0;
  const fileCount = Number(agg?._count?._all ?? agg?._count) || 0;
  const capBytes = capMb === null ? null : Math.round(capMb * 1024 * 1024);
  return {
    clientKey, usedBytes, usedMb: Math.round((usedBytes / (1024 * 1024)) * 100) / 100,
    capMb, capBytes,
    percent: capBytes ? Math.round((usedBytes / capBytes) * 1000) / 10 : null,
    fileCount, unlimited: capBytes === null,
  };
}

/* ── CRUD ───────────────────────────────────────────────────────────────── */
export async function listMedia(clientKey: string, q: { page?: unknown; limit?: unknown; search?: unknown } = {}) {
  const page = Math.max(1, Math.floor(Number(q.page) || 1));
  const limit = Math.min(100, Math.max(1, Math.floor(Number(q.limit) || 20)));
  const search = String(q.search || "").trim();
  const where: Record<string, unknown> = { clientKey };
  if (search) where.OR = [
    { name: { contains: search, mode: "insensitive" } },
    { mimeType: { contains: search, mode: "insensitive" } },
    { kind: { contains: search, mode: "insensitive" } },
  ];
  const [rows, total] = await Promise.all([
    db.mediaFile.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit }),
    db.mediaFile.count({ where }),
  ]);
  return {
    items: (rows || []).map(mediaView), total, page, limit,
    totalPages: Math.max(1, Math.ceil(total / limit)), hasMore: page * limit < total,
  };
}

export async function uploadMedia(clientKey: string, file: MediaUploadFile | undefined, actor: MediaActor) {
  if (!file?.buffer?.length)
    throw new ClassifiedError(400, `Attach a file as form field "file" (${MEDIA_ALLOWED_LABEL}).`, "MEDIA_FILE_REQUIRED");
  if (file.buffer.length > MEDIA_MAX_BYTES)
    throw new ClassifiedError(413, `File is too large (${(file.buffer.length / (1024 * 1024)).toFixed(1)} MB). Maximum is 10 MB per file.`, "MEDIA_FILE_TOO_LARGE");
  const detected = detectMediaType(file.buffer, file.originalname || "");
  if (!detected)
    throw new ClassifiedError(400,
      `This file type is not allowed, or the file contents do not match its name. Allowed: ${MEDIA_ALLOWED_LABEL} (max 10 MB).`,
      "MEDIA_TYPE_NOT_ALLOWED");
  const usage = await storageUsage(clientKey);
  if (usage.capBytes !== null && usage.usedBytes + file.buffer.length > usage.capBytes)
    throw new ClassifiedError(413,
      `Storage limit reached: this client uses ${usage.usedMb} MB of its ${usage.capMb} MB media storage, so this ${(file.buffer.length / (1024 * 1024)).toFixed(2)} MB file does not fit. Delete some media files or ask the owner to raise the storage cap (client_storage_cap_mb). Existing files were not touched.`,
      "STORAGE_CAP_EXCEEDED");
  const storedName = `${crypto.randomUUID()}${detected.ext}`;
  const abs = mediaFilePath(clientKey, storedName);
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  await fs.promises.writeFile(abs, file.buffer, { flag: "wx" });
  const name = (path.basename(String(file.originalname || "")).replace(/[\r\n"]/g, "_").trim() || storedName).slice(0, 255);
  const url = `${mediaPublicBaseUrl()}/${sanitizeClientSegment(clientKey)}/${storedName}`;
  let row: any;
  try {
    row = await db.mediaFile.create({
      data: {
        clientKey, name, storedName, url, mimeType: detected.mimeType,
        sizeBytes: file.buffer.length, kind: detected.kind, uploadedBy: actor.actorId || null,
      },
    });
  } catch (e) {
    await fs.promises.unlink(abs).catch(() => undefined);
    throw e;
  }
  void audit({ clientKey, actorType: actor.actorType, actorId: actor.actorId || null, ip: actor.ip || null,
    action: "media.upload", entity: "MediaFile", entityId: String(row.id),
    metadata: { name, url, mimeType: detected.mimeType, sizeBytes: file.buffer.length } });
  return mediaView(row);
}

export async function downloadMedia(id: string, clientKey: string) {
  const row = await db.mediaFile.findFirst({ where: { id: String(id), clientKey } });
  if (!row) throw new ClassifiedError(404, "Media file not found for this client.", "MEDIA_NOT_FOUND");
  let buffer: Buffer;
  try { buffer = await fs.promises.readFile(mediaFilePath(clientKey, row.storedName)); }
  catch {
    throw new ClassifiedError(404,
      `"${row.name}" is in the media list but its file is missing from storage (the storage volume may not be mounted). Check MEDIA_STORAGE_DIR / the Dokploy volume mount, then try again.`,
      "MEDIA_FILE_MISSING");
  }
  return { row: mediaView(row), buffer, contentType: row.mimeType, filename: row.name };
}

const parseIds = (raw: unknown, max: number, verb: string): string[] => {
  if (!Array.isArray(raw) || raw.length === 0)
    throw new ClassifiedError(400, `Select at least one file first, then choose ${verb}.`, "MEDIA_SELECTION_REQUIRED");
  const ids = [...new Set(raw.map((v) => String(v ?? "").trim()).filter(Boolean))];
  if (!ids.length)
    throw new ClassifiedError(400, `Select at least one file first, then choose ${verb}.`, "MEDIA_SELECTION_REQUIRED");
  if (ids.length > max)
    throw new ClassifiedError(400, `Too many files selected at once (${ids.length}). Please ${verb.toLowerCase()} at most ${max} files at a time.`, "MEDIA_SELECTION_TOO_LARGE");
  return ids;
};

export interface MediaDeleteFailure { id: string; name?: string; message: string; fileRemoved: boolean }

/** Delete one row + its origin bytes. Order is deliberate: bytes first, row
 *  second — if the DB delete then fails, the row remains and a retry clears
 *  it (missing bytes are tolerated), so nothing is silently orphaned. The
 *  reverse order would strand bytes with no row left to retry from. */
async function deleteOneMedia(clientKey: string, row: any): Promise<void> {
  await fs.promises.unlink(mediaFilePath(clientKey, row.storedName)).catch((e: any) => {
    if (e?.code !== "ENOENT") throw e; // already-missing bytes: still remove the row
  });
  try {
    await db.mediaFile.delete({ where: { id: row.id } });
  } catch (e: any) {
    if (e?.code === "P2025") return; // concurrent delete already removed the row
    const err: any = new Error(
      `The file bytes of "${row.name}" were removed, but its library entry could not be deleted (${String(e?.message || e).slice(0, 160)}). Delete it again to clear the entry.`);
    err.fileRemoved = true;
    throw err;
  }
}

/** Exact copies of these URLs still referenced from this client's settings
 *  (logo/greeting/etc.) — reported so a delete never silently breaks them. */
async function settingsReferenceCount(clientKey: string, urls: string[]): Promise<number> {
  if (!urls.length) return 0;
  const rows = await db.chatbotSetting.findMany({ where: { clientKey } }).catch(() => []);
  let n = 0;
  for (const r of rows || []) {
    if (typeof r.value !== "string") continue;
    for (const u of urls) if (u && r.value.includes(u)) n++;
  }
  return n;
}

export async function bulkDeleteMedia(clientKey: string, rawIds: unknown, actor: MediaActor) {
  const ids = parseIds(rawIds, MEDIA_BULK_DELETE_MAX, "Delete");
  const deleted: { id: string; name: string; url: string }[] = [];
  const failed: MediaDeleteFailure[] = [];
  for (const id of ids) {
    const row = await db.mediaFile.findFirst({ where: { id, clientKey } }).catch(() => null);
    if (!row) { failed.push({ id, fileRemoved: false, message: "File not found for this client — it may have been deleted. Refresh the Media Library." }); continue; }
    try {
      await deleteOneMedia(clientKey, row);
      deleted.push({ id: String(row.id), name: row.name, url: row.url });
    } catch (e: any) {
      failed.push({ id, name: row.name, fileRemoved: e?.fileRemoved === true,
        message: e?.fileRemoved ? String(e.message) : `Could not delete "${row.name}": ${String(e?.message || e).slice(0, 200)}` });
    }
  }
  // Best-effort: drop the client folder when its last file is gone.
  if (deleted.length)
    await fs.promises.rmdir(path.join(mediaStorageDir(), sanitizeClientSegment(clientKey))).catch(() => undefined);
  const referencedInSettings = await settingsReferenceCount(clientKey, deleted.map((d) => d.url));
  const result = { requested: ids.length, deletedCount: deleted.length, failedCount: failed.length, deleted, failed, referencedInSettings };
  void audit({ clientKey, actorType: actor.actorType, actorId: actor.actorId || null, ip: actor.ip || null,
    action: "media.bulkDelete", entity: "MediaFile",
    metadata: { requested: ids.length, deletedCount: deleted.length, failedCount: failed.length, deletedIds: deleted.map((d) => d.id), failed, referencedInSettings } });
  return result;
}

/** Remove EVERY media row + origin file of a client (client deletion).
 *  No 200 cap; chunked. Partial failures are returned, never hidden — the
 *  caller must not proceed as if the client were fully cleaned. */
export async function deleteAllMediaForClient(clientKey: string):
  Promise<{ deletedCount: number; failed: MediaDeleteFailure[] }> {
  let deletedCount = 0;
  const failed: MediaDeleteFailure[] = [];
  for (;;) {
    const rows = await db.mediaFile.findMany({ where: { clientKey }, take: 200 }).catch(() => []);
    if (!rows?.length) break;
    let progressed = false;
    for (const row of rows) {
      try { await deleteOneMedia(clientKey, row); deletedCount++; progressed = true; }
      catch (e: any) {
        if (!failed.some((f) => f.id === String(row.id)))
          failed.push({ id: String(row.id), name: row.name, fileRemoved: e?.fileRemoved === true,
            message: String(e?.message || e).slice(0, 200) });
      }
    }
    if (!progressed) break; // remaining rows all failed; retry is caller's call
  }
  await fs.promises.rmdir(path.join(mediaStorageDir(), sanitizeClientSegment(clientKey))).catch(() => undefined);
  return { deletedCount, failed };
}

/** Change URL for SELECTED files only (School AF pattern): preview counts +
 *  examples and changes nothing; apply updates the selected rows plus exact
 *  copies of those URLs in this client's ChatbotSetting values (counted
 *  separately). Unselected files/settings are never touched; there is no
 *  global rewrite. Files themselves do not move — this is for a domain/CDN
 *  change where the same path is served from the new base. */
export async function changeMediaUrls(
  clientKey: string,
  input: { ids?: unknown; newBase?: unknown; preview?: unknown },
  actor: MediaActor,
) {
  const ids = parseIds(input.ids, MEDIA_CHANGE_URL_MAX, "Change URL");
  const newBase = normalizeChangeBase(input.newBase);
  if (!newBase)
    throw new ClassifiedError(400,
      "Please enter the new base URL, e.g. https://chatbotapi.webcraft.com.bd/media-files (https:// and domain; the file path after the domain is kept as it is).",
      "MEDIA_URL_BASE_INVALID");
  const rows = await db.mediaFile.findMany({ where: { id: { in: ids }, clientKey } });
  const byId = new Map<string, any>((rows || []).map((r: any) => [String(r.id), r] as [string, any]));
  const failed: { id: string; message: string }[] = [];
  const changes: { id: string; name: string; before: string; after: string }[] = [];
  let unchanged = 0;
  const oldBaseCounts = new Map<string, number>();
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) { failed.push({ id, message: "File not found for this client — it may have been deleted. Refresh the Media Library." }); continue; }
    let oldBase = "(relative)";
    if (/^https?:\/\//i.test(row.url)) {
      try { oldBase = new URL(row.url).origin; }
      catch { failed.push({ id, message: `"${row.name}" does not have a valid web URL (${row.url}), so its URL cannot be changed this way.` }); continue; }
    } else if (!String(row.url).startsWith("/")) {
      failed.push({ id, message: `"${row.name}" does not have a web URL (${row.url}), so its URL cannot be changed this way.` }); continue;
    }
    oldBaseCounts.set(oldBase, (oldBaseCounts.get(oldBase) || 0) + 1);
    const after = changeUrlBase(row.url, newBase);
    if (after === row.url) { unchanged++; continue; }
    changes.push({ id: String(row.id), name: row.name, before: row.url, after });
  }

  // Exact copies of these same URLs in this client's settings values.
  const mapping = new Map(changes.map((c) => [c.before, c.after]));
  const exactReplace = (text: string) => {
    let out = text; let occurrences = 0;
    for (const [before, after] of mapping) {
      const parts = out.split(before);
      if (parts.length > 1) { occurrences += parts.length - 1; out = parts.join(after); }
    }
    return { text: out, occurrences };
  };
  const snippet = (v: string) => (v.length > 300 ? `${v.slice(0, 300)}…` : v);
  const settings = { records: 0, occurrences: 0, samples: [] as Record<string, unknown>[] };
  const settingUpdates: { key: string; value: string }[] = [];
  if (mapping.size) {
    const settingRows = await db.chatbotSetting.findMany({ where: { clientKey } }).catch(() => []);
    for (const row of settingRows || []) {
      if (/secret|password|token|api[_-]?key/i.test(String(row.key))) continue; // never rewrite secrets
      if (typeof row.value !== "string" || !row.value) continue;
      const r = exactReplace(row.value);
      if (!r.occurrences) continue;
      settings.records++; settings.occurrences += r.occurrences;
      if (settings.samples.length < 5)
        settings.samples.push({ key: row.key, before: snippet(row.value), after: snippet(r.text) });
      settingUpdates.push({ key: row.key, value: r.text });
    }
  }

  const result = {
    newBase, selected: ids.length, changed: changes.length, unchanged, failed,
    oldBases: [...oldBaseCounts.entries()].map(([base, count]) => ({ base, count })),
    examples: changes.slice(0, 5), settings,
  };
  if (input.preview === true) return { ...result, preview: true, applied: false };

  const apply = async (tx: any) => {
    for (const c of changes) await tx.mediaFile.update({ where: { id: c.id }, data: { url: c.after } });
    for (const u of settingUpdates)
      await tx.chatbotSetting.update({ where: { clientKey_key: { clientKey, key: u.key } }, data: { value: u.value } });
  };
  if (typeof db.$transaction === "function") await db.$transaction(apply);
  else await apply(db);
  void audit({ clientKey, actorType: actor.actorType, actorId: actor.actorId || null, ip: actor.ip || null,
    action: "media.changeUrls", entity: "MediaFile",
    metadata: { newBase, selected: ids.length, changed: changes.length, unchanged,
      failedCount: failed.length, settingsRecords: settings.records, settingsOccurrences: settings.occurrences,
      files: changes.map((c) => ({ id: c.id, before: c.before, after: c.after })) } });
  return { ...result, preview: false, applied: true };
}
