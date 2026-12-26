/**
 * V6 K-01..K-05 — per-client knowledge base.
 *
 * Entries (manual text, uploaded txt/md/pdf/docx, or drafted from an
 * unanswered question) are chunked and embedded LOCALLY: a deterministic
 * TF hashing vectoriser (256 dims, sublinear TF, L2-normalised) — no new
 * service, no API key, no per-message cost, works offline. Retrieval is
 * cosine + keyword-overlap over the client's own published chunks only.
 * Honest limit: this is lexical matching, not neural semantics; it finds
 * chunks that share the customer's words (Bangla + English tokenisation).
 *
 * Rules enforced here (not left to callers):
 *  - every query is clientKey-scoped (T-02);
 *  - only status=published, unexpired entries are retrieved (K-03);
 *  - visibility=private chunks are returned ONLY when the caller passes
 *    verifiedUser=true (a verified shop login / authenticated portal test);
 *  - language filter: entry language "auto" matches everyone, otherwise it
 *    must equal the requested language;
 *  - retrieval respects a token budget and is cached briefly per client.
 * The old Knowledge module (product usefulness web cache) is untouched.
 */
import { createHash } from "node:crypto";
import zlib from "node:zlib";
import { prisma } from "../../../shared/prisma";
import { tokeniseForIndex } from "../Embeddings/embeddings";
import { messageBnFor } from "../../../shared/errors";

const db = prisma as any;
export const KB_EMBEDDING_ID = "local:tf-hash-v1";
const DIMS = 256;

export class KbError extends Error {
  public messageBn: string;
  constructor(public status: number, message: string, public code: string = "VALIDATION_ERROR", messageBn?: string) {
    super(message); this.messageBn = messageBn || messageBnFor(code);
  }
}

export const contentHashOf = (text: string): string =>
  createHash("sha256").update(String(text || "")).digest("hex");

/* ── chunking (pure) ────────────────────────────────────────────────────── */
/** Split into ~800-char chunks on paragraph/sentence boundaries, 120-char
 *  overlap so an answer straddling a boundary is still retrievable. */
export function chunkText(raw: string, maxChars = 800, overlap = 120): string[] {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) return [];
  const units = text.split(/\n{2,}/).flatMap((p) => {
    const para = p.trim();
    if (para.length <= maxChars) return para ? [para] : [];
    return para.split(/(?<=[.!?।])\s+/).map((s) => s.trim()).filter(Boolean);
  });
  const chunks: string[] = [];
  let buf = "";
  const push = () => { if (buf.trim()) chunks.push(buf.trim()); };
  for (const u of units) {
    if (u.length > maxChars) { // one huge unit: hard-split with overlap
      push(); buf = "";
      for (let i = 0; i < u.length; i += maxChars - overlap) chunks.push(u.slice(i, i + maxChars).trim());
      continue;
    }
    if (buf && buf.length + 1 + u.length > maxChars) {
      push();
      buf = overlap > 0 ? buf.slice(-overlap) + " " + u : u;
    } else buf = buf ? buf + "\n" + u : u;
  }
  push();
  return chunks.filter(Boolean);
}

/* ── local TF hashing embedding (pure) ──────────────────────────────────── */
const hashToken = (t: string): number => {
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % DIMS;
};
export function embedTextLocal(text: string): number[] {
  const v = new Array<number>(DIMS).fill(0);
  const counts = new Map<string, number>();
  for (const t of tokeniseForIndex(text)) counts.set(t, (counts.get(t) || 0) + 1);
  for (const [t, c] of counts) v[hashToken(t)] += 1 + Math.log(c);
  const norm = Math.sqrt(v.reduce((a, x) => a + x * x, 0));
  return norm > 0 ? v.map((x) => Math.round((x / norm) * 1e4) / 1e4) : v;
}
export const estimateTokens = (text: string): number => Math.ceil(String(text || "").length / 4);

export interface RetrievedChunk {
  entryId: string; title: string; chunkIndex: number; text: string;
  score: number; visibility: string; language: string;
}
/** Pure ranking over candidate chunks (unit-testable without a DB). */
export function rankChunks(
  candidates: { entryId: string; title: string; chunkIndex: number; text: string; embedding?: unknown; visibility?: string; language?: string }[],
  query: string,
  opts: { topK?: number; tokenBudget?: number; minScore?: number } = {},
): RetrievedChunk[] {
  const topK = Math.min(10, Math.max(1, opts.topK ?? 4));
  const budget = Math.max(100, opts.tokenBudget ?? 1200);
  const minScore = opts.minScore ?? 0.05;
  const qTokens = new Set(tokeniseForIndex(query));
  if (!qTokens.size) return [];
  const qVec = embedTextLocal(query);
  const scored = candidates.map((c) => {
    const vec = Array.isArray(c.embedding) && c.embedding.length === DIMS ? (c.embedding as number[]) : embedTextLocal(c.text);
    let dot = 0;
    for (let i = 0; i < DIMS; i++) dot += qVec[i] * (vec[i] || 0);
    const cTokens = new Set(tokeniseForIndex(`${c.title} ${c.text}`));
    const overlap = [...qTokens].filter((t) => cTokens.has(t)).length / qTokens.size;
    return { ...c, visibility: c.visibility || "public", language: c.language || "auto", score: Math.round((dot * 0.7 + overlap * 0.3) * 1000) / 1000 };
  }).filter((c) => c.score >= minScore).sort((a, b) => b.score - a.score);
  const out: RetrievedChunk[] = [];
  let used = 0;
  for (const c of scored) {
    if (out.length >= topK) break;
    const cost = estimateTokens(c.text);
    if (used + cost > budget && out.length) continue;
    const text = used + cost > budget ? c.text.slice(0, Math.max(200, (budget - used) * 4)) : c.text;
    out.push({ entryId: c.entryId, title: c.title, chunkIndex: c.chunkIndex, text, score: c.score, visibility: c.visibility, language: c.language });
    used += estimateTokens(text);
  }
  return out;
}

/* ── upload text extraction (no new dependencies) ───────────────────────── */
export interface ExtractResult { text: string; format: string; partial?: string }
const cleanText = (s: string): string => s.replace(/\u0000/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** Minimal ZIP reader (local file headers) — enough for .docx. */
function unzipEntry(buf: Buffer, wanted: string): Buffer | null {
  let off = 0;
  while (off + 30 <= buf.length) {
    if (buf.readUInt32LE(off) !== 0x04034b50) break;
    const method = buf.readUInt16LE(off + 8);
    const compSize = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.toString("utf8", off + 30, off + 30 + nameLen);
    const dataStart = off + 30 + nameLen + extraLen;
    const data = buf.subarray(dataStart, dataStart + compSize);
    if (name === wanted) {
      try { return method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data); } catch { return null; }
    }
    if (compSize === 0 && method !== 0) break; // data-descriptor zips: stop, honest partial
    off = dataStart + compSize;
  }
  return null;
}
const xmlToText = (xml: string): string => cleanText(
  xml.replace(/<w:p[\s>]/g, "\n<w:p ").replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'"),
);
/** Best-effort PDF text: inflate FlateDecode streams, pull (text) Tj / TJ
 *  strings. Scanned/image PDFs yield nothing — reported honestly. */
function pdfToText(buf: Buffer): string {
  const parts: string[] = [];
  const raw = buf.toString("latin1");
  let idx = 0;
  while (true) {
    const s = raw.indexOf("stream", idx);
    if (s < 0) break;
    const start = s + 6 + (raw[s + 6] === "\r" ? 2 : 1);
    const e = raw.indexOf("endstream", start);
    if (e < 0) break;
    idx = e + 9;
    let content = "";
    try { content = zlib.inflateSync(buf.subarray(start, e)).toString("latin1"); }
    catch { content = raw.slice(start, e); }
    for (const m of content.matchAll(/\((?:\\.|[^()\\])*\)\s*(?:Tj|')/g))
      parts.push(m[0].slice(1, m[0].lastIndexOf(")")).replace(/\\([()\\])/g, "$1").replace(/\\n/g, "\n"));
    for (const m of content.matchAll(/\[((?:\s*\((?:\\.|[^()\\])*\)\s*-?[\d.]*)+)\]\s*TJ/g)) {
      const seg = [...m[1].matchAll(/\((?:\\.|[^()\\])*\)/g)].map((x) => x[0].slice(1, -1).replace(/\\([()\\])/g, "$1")).join("");
      if (seg) parts.push(seg);
    }
    if (parts.length) parts.push("\n");
  }
  return cleanText(parts.join(" "));
}

export function extractUploadText(filename: string, buf: Buffer): ExtractResult {
  const ext = String(filename || "").toLowerCase().split(".").pop() || "";
  if (["txt", "md", "markdown", "csv", "json", "text"].includes(ext))
    return { text: cleanText(buf.toString("utf8")), format: ext };
  if (ext === "docx") {
    const xml = unzipEntry(buf, "word/document.xml");
    if (!xml) throw new KbError(422, "Could not read this .docx file. Please export it as .txt/.md and upload again.", "DOCUMENT_NO_TEXT");
    return { text: xmlToText(xml.toString("utf8")), format: "docx", partial: "Text extracted from document.xml; tables/images are not included." };
  }
  if (ext === "pdf") {
    const text = pdfToText(buf);
    if (!text) throw new KbError(422, "No extractable text in this PDF (it may be scanned images). Please upload a text PDF, .docx, .txt or .md.", "DOCUMENT_NO_TEXT");
    return { text, format: "pdf", partial: "Best-effort text extraction without OCR; layout/tables may be imperfect." };
  }
  throw new KbError(400, `Unsupported file type ".${ext}". Upload .txt, .md, .csv, .json, .pdf or .docx.`, "DOCUMENT_TYPE_UNSUPPORTED");
}

/* ── entry CRUD + indexing ──────────────────────────────────────────────── */
export interface KnowledgeInput {
  title?: string; body?: string; content?: string; language?: string;
  visibility?: string; status?: string; publish?: boolean; published?: boolean;
  category?: string | null; expiresAt?: string | null;
  sourceType?: string; sourceName?: string; metadata?: Record<string, unknown>;
}
const LANGS = ["auto", "en", "bn"];
const VIS = ["public", "private"];
const STATUSES = ["draft", "published", "archived"];
export function sanitiseKnowledgeInput(b: KnowledgeInput, creating: boolean): Record<string, any> {
  const out: Record<string, any> = {};
  if (creating || b.title !== undefined) {
    const t = String(b.title || "").trim();
    if (t.length < 2 || t.length > 200) throw new KbError(400, "Title must be 2–200 characters.");
    out.title = t;
  }
  const body = b.body !== undefined ? b.body : b.content;
  if (creating || body !== undefined) {
    const text = String(body || "");
    if (text.length > 200_000) throw new KbError(400, "Knowledge text is too large (max 200,000 characters). Split it into entries.");
    out.body = text;
  }
  if (b.language !== undefined) { if (!LANGS.includes(String(b.language))) throw new KbError(400, `language must be one of ${LANGS.join(", ")}.`); out.language = String(b.language); }
  if (b.visibility !== undefined) { if (!VIS.includes(String(b.visibility))) throw new KbError(400, "visibility must be public or private."); out.visibility = String(b.visibility); }
  if (b.status !== undefined) { if (!STATUSES.includes(String(b.status))) throw new KbError(400, `status must be one of ${STATUSES.join(", ")}.`); out.status = String(b.status); }
  const publish = b.publish !== undefined ? b.publish : b.published;
  if (publish !== undefined && b.status === undefined) out.status = publish ? "published" : "draft";
  if (b.category !== undefined) out.category = b.category ? String(b.category).trim().slice(0, 80) || null : null;
  if (b.expiresAt !== undefined) {
    if (b.expiresAt === null || b.expiresAt === "") out.expiresAt = null;
    else { const d = new Date(b.expiresAt); if (Number.isNaN(d.getTime())) throw new KbError(400, "expiresAt is not a valid date."); out.expiresAt = d; }
  }
  if (b.sourceType !== undefined) out.sourceType = String(b.sourceType).slice(0, 40);
  if (b.sourceName !== undefined) out.sourceName = b.sourceName ? String(b.sourceName).slice(0, 200) : null;
  if (b.metadata !== undefined && b.metadata && typeof b.metadata === "object") out.metadata = b.metadata;
  return out;
}

/* Conversion/index status (memory module): honest lifecycle stored in
 * metadata.conversionStatus — queued → processing → ready | failed.
 * Entries created before this existed have no stored value: they derive
 * "ready" when they already have chunks, otherwise "queued" (never a
 * fabricated "ready" with zero chunks). */
export const CONVERSION_STATUSES = ["queued", "processing", "ready", "failed"] as const;
export type ConversionStatus = (typeof CONVERSION_STATUSES)[number];
export function deriveConversionStatus(row: any, chunkCount?: number): ConversionStatus {
  const stored = String(row?.metadata?.conversionStatus || "");
  if ((CONVERSION_STATUSES as readonly string[]).includes(stored)) return stored as ConversionStatus;
  const chunks = chunkCount ?? row?._count?.chunks;
  return typeof chunks === "number" && chunks > 0 ? "ready" : "queued";
}
export const entryView = (row: any, chunkCount?: number) => {
  const metadata = (row.metadata && typeof row.metadata === "object") ? row.metadata : {};
  const chunks = chunkCount ?? row._count?.chunks ?? undefined;
  const conversionStatus = deriveConversionStatus(row, chunks);
  return {
    id: String(row.id), clientKey: String(row.clientKey), title: row.title, body: row.body,
    sourceType: row.sourceType, sourceName: row.sourceName || null,
    category: row.category || metadata.category || null, language: row.language,
    visibility: row.visibility, status: row.status, contentHash: row.contentHash,
    metadata, publishedAt: row.publishedAt ? new Date(row.publishedAt).toISOString() : null,
    expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
    expired: !!(row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now()),
    chunkCount: chunks,
    conversionStatus, indexStatus: conversionStatus,
    conversionError: metadata.conversionError || null,
    indexedAt: metadata.indexedAt || null,
    routeType: metadata.routeType || null,
    sourceUrl: metadata.sourceUrl || metadata.canonicalUrl || null,
    canonicalUrl: metadata.canonicalUrl || metadata.sourceUrl || null,
    sourceDomain: metadata.sourceDomain || null,
    sourceId: metadata.sourceId || null,
    runId: metadata.runId || null,
    fetchedAt: metadata.fetchedAt || null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : undefined,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : undefined,
    // §18.10 offline-sync version token (baseVersion for conflict checks).
    version: `${row.updatedAt ? new Date(row.updatedAt).toISOString() : ""}#${Number(metadata.offlineVersion) || 0}`,
  };
};

/** Persist a conversion-status transition (metadata merge, never clobber). */
export async function setConversionStatus(row: any, status: ConversionStatus, extra: Record<string, unknown> = {}): Promise<any> {
  const metadata = { ...((row.metadata && typeof row.metadata === "object") ? row.metadata : {}), ...extra, conversionStatus: status };
  if (status !== "failed") delete metadata.conversionError;
  try {
    return await db.knowledgeEntry.update({ where: { id: row.id }, data: { metadata } });
  } catch { return { ...row, metadata }; }
}

/** (Re)build an entry's chunks. K-02: a chunk whose content hash is unchanged
 *  keeps its stored embedding (reused, not re-embedded) — stats prove it. */
export async function indexEntry(entry: any): Promise<{ chunks: number; reembedded: number; reused: number }> {
  const texts = chunkText(`${entry.title}\n\n${entry.body || ""}`);
  const existing = await db.knowledgeChunk.findMany({ where: { entryId: entry.id } }).catch(() => []);
  const byHash = new Map<string, any>(existing.map((c: any) => [c.contentHash, c]));
  let reembedded = 0, reused = 0;
  const rows = texts.map((text, i) => {
    const hash = contentHashOf(text);
    const prev = byHash.get(hash);
    if (prev?.embedding) reused++; else reembedded++;
    return {
      entryId: entry.id, clientKey: entry.clientKey, chunkIndex: i, text,
      tokenCount: estimateTokens(text), contentHash: hash,
      embedding: prev?.embedding ?? embedTextLocal(text), embeddingId: KB_EMBEDDING_ID,
    };
  });
  await db.knowledgeChunk.deleteMany({ where: { entryId: entry.id } });
  if (rows.length) await db.knowledgeChunk.createMany({ data: rows });
  invalidateRetrievalCache(entry.clientKey);
  return { chunks: rows.length, reembedded, reused };
}

export const KnowledgeBaseService = {
  async list(clientKey: string, q: { status?: string; visibility?: string; search?: string; limit?: number; sourceType?: string; source?: string; routeType?: string; conversionStatus?: string; category?: string } = {}) {
    const where: any = { clientKey };
    if (q.status && STATUSES.includes(q.status)) where.status = q.status;
    if (q.visibility && VIS.includes(q.visibility)) where.visibility = q.visibility;
    const sourceType = q.sourceType || q.source;
    if (sourceType) where.sourceType = String(sourceType).slice(0, 40);
    if (q.search) where.OR = [{ title: { contains: q.search, mode: "insensitive" } }, { body: { contains: q.search, mode: "insensitive" } }];
    const rows = await db.knowledgeEntry.findMany({
      where, orderBy: { updatedAt: "desc" }, take: Math.min(500, Math.max(1, q.limit || 100)),
      include: { _count: { select: { chunks: true } } },
    });
    let views = rows.map((r: any) => entryView(r));
    if (q.routeType) views = views.filter((v: any) => v.routeType === q.routeType);
    if (q.conversionStatus) views = views.filter((v: any) => v.conversionStatus === q.conversionStatus);
    if (q.category) views = views.filter((v: any) => String(v.category || "").toLowerCase() === String(q.category).toLowerCase());
    return views.slice(0, Math.min(500, Math.max(1, q.limit || 100)));
  },
  async get(clientKey: string, id: string) {
    const row = await db.knowledgeEntry.findFirst({ where: { id, clientKey }, include: { _count: { select: { chunks: true } } } });
    return row ? entryView(row) : null;
  },
  async create(clientKey: string, input: KnowledgeInput, createdBy?: string) {
    const data = sanitiseKnowledgeInput(input, true);
    let row = await db.knowledgeEntry.create({
      data: {
        clientKey, language: "auto", visibility: "public", status: "draft", sourceType: "manual",
        ...data, metadata: { ...((data.metadata as any) || {}), ...(data.category ? { category: data.category } : {}), conversionStatus: "queued" },
        contentHash: contentHashOf(data.body || ""), createdBy: createdBy || null,
        // Phase 4: normalise metadata.sourceId into the column so source
        // entry/chunk counts are exact queries, not metadata scans.
        sourceId: (data.metadata as any)?.sourceId ? String((data.metadata as any).sourceId) : null,
        publishedAt: data.status === "published" ? new Date() : null,
      },
    });
    row = await setConversionStatus(row, "processing");
    try {
      const index = await indexEntry(row);
      row = await setConversionStatus(row, "ready", { indexedAt: new Date().toISOString(), chunkCount: index.chunks });
      return { entry: entryView(row, index.chunks), index };
    } catch (e) {
      await setConversionStatus(row, "failed", { conversionError: String((e as Error)?.message || e).slice(0, 500) });
      throw e;
    }
  },
  async update(clientKey: string, id: string, input: KnowledgeInput) {
    const row = await db.knowledgeEntry.findFirst({ where: { id, clientKey } });
    if (!row) return null;
    const data = sanitiseKnowledgeInput(input, false);
    if (data.category !== undefined && data.metadata === undefined)
      data.metadata = { ...((row.metadata && typeof row.metadata === "object") ? row.metadata : {}), category: data.category };
    // Seeded-entry owner-edit guard: a human edit to a seeded entry marks
    // metadata.ownerEdited so version-aware re-seeding never overwrites it.
    // The seeder itself passes metadata.ownerEdited=false explicitly.
    const prevMeta = (row.metadata && typeof row.metadata === "object") ? row.metadata : {};
    if ((prevMeta.seedKey || prevMeta.mirrorKey) && (input as any)?.metadata?.ownerEdited === undefined &&
        ((data.title !== undefined && data.title !== row.title) ||
         (data.body !== undefined && data.body !== row.body) ||
         (data.category !== undefined && data.category !== row.category))) {
      data.metadata = { ...prevMeta, ...((data.metadata as any) || {}), ownerEdited: true };
    }
    if (data.body !== undefined) data.contentHash = contentHashOf(data.body);
    if ((data.metadata as any)?.sourceId) data.sourceId = String((data.metadata as any).sourceId);
    if (data.status === "published" && row.status !== "published") data.publishedAt = new Date();
    let next = await db.knowledgeEntry.update({ where: { id: row.id }, data });
    if (data.body === undefined && data.title === undefined) {
      const chunks = await db.knowledgeChunk.count({ where: { entryId: id } }).catch(() => 0);
      invalidateRetrievalCache(clientKey);
      return { entry: entryView(next, chunks), index: { chunks, reembedded: 0, reused: 0 } };
    }
    next = await setConversionStatus(next, "processing");
    try {
      const index = await indexEntry(next);
      next = await setConversionStatus(next, "ready", { indexedAt: new Date().toISOString(), chunkCount: index.chunks });
      invalidateRetrievalCache(clientKey);
      return { entry: entryView(next, index.chunks), index };
    } catch (e) {
      await setConversionStatus(next, "failed", { conversionError: String((e as Error)?.message || e).slice(0, 500) });
      throw e;
    }
  },
  async remove(clientKey: string, id: string): Promise<boolean> {
    const row = await db.knowledgeEntry.findFirst({ where: { id, clientKey } });
    if (!row) return false;
    await db.knowledgeChunk.deleteMany({ where: { entryId: row.id } }).catch(() => null);
    await db.knowledgeEntry.delete({ where: { id: row.id } }); // chunks also cascade in DB
    invalidateRetrievalCache(clientKey);
    return true;
  },
  async stats(clientKey: string) {
    try {
      const group = async (by: string) => {
        const rows = await db.knowledgeEntry.groupBy({ by: [by], where: { clientKey }, _count: { _all: true } }).catch(() => []);
        return Object.fromEntries(rows.map((r: any) => [String(r[by] || "manual"), r._count._all]));
      };
      const [entries, published, chunks, bySource, byStatus] = await Promise.all([
        db.knowledgeEntry.count({ where: { clientKey } }),
        db.knowledgeEntry.count({ where: { clientKey, status: "published" } }),
        db.knowledgeChunk.count({ where: { clientKey } }),
        group("sourceType"), group("status"),
      ]);
      // Conversion/route breakdowns live in metadata; derive from a bounded
      // sample but never present them as totals (entries/chunks above are exact).
      const rows = await db.knowledgeEntry.findMany({ where: { clientKey }, take: 1000, include: { _count: { select: { chunks: true } } } }).catch(() => []);
      const byConversion: Record<string, number> = {}; const byRouteType: Record<string, number> = {};
      for (const r of rows) {
        const cs = deriveConversionStatus(r); byConversion[cs] = (byConversion[cs] || 0) + 1;
        const rt = r.metadata?.routeType; if (rt) byRouteType[rt] = (byRouteType[rt] || 0) + 1;
      }
      return { entries, published, draft: byStatus.draft || 0, chunks, embeddingId: KB_EMBEDDING_ID, bySource, byStatus, byConversion, byRouteType };
    } catch { return { entries: 0, published: 0, draft: 0, chunks: 0, embeddingId: KB_EMBEDDING_ID, bySource: {}, byStatus: {}, byConversion: {}, byRouteType: {} }; }
  },
  /** Phase 4 row 53: paginated list with backend total (correct >500). */
  async listPaged(clientKey: string, q: { page?: number; pageSize?: number; status?: string; search?: string; sourceType?: string } = {}) {
    const page = Math.max(1, Math.floor(Number(q.page) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(q.pageSize) || 20)));
    const where: any = { clientKey, deletedAt: null };
    if (q.status && STATUSES.includes(q.status)) where.status = q.status;
    if (q.sourceType) where.sourceType = String(q.sourceType).slice(0, 40);
    if (q.search) where.OR = [{ title: { contains: q.search, mode: "insensitive" } }, { body: { contains: q.search, mode: "insensitive" } }];
    const [total, rows] = await Promise.all([
      db.knowledgeEntry.count({ where }),
      db.knowledgeEntry.findMany({ where, orderBy: { updatedAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize,
        include: { _count: { select: { chunks: true } } } }),
    ]);
    return { items: rows.map((r: any) => entryView(r)), total, page, pageSize };
  },
};

/* ── retrieval (K-04) ───────────────────────────────────────────────────── */
const retrievalCache = new Map<string, { at: number; v: RetrievedChunk[] }>();
export const invalidateRetrievalCache = (clientKey?: string): void => {
  if (!clientKey) { retrievalCache.clear(); return; }
  for (const k of retrievalCache.keys()) if (k.startsWith(`${clientKey}|`)) retrievalCache.delete(k);
};

export async function retrieveKnowledge(
  clientKey: string, query: string,
  opts: { verifiedUser?: boolean; language?: string; topK?: number; tokenBudget?: number; minScore?: number } = {},
): Promise<RetrievedChunk[]> {
  if (!clientKey || !String(query || "").trim()) return [];
  const cacheKey = `${clientKey}|${opts.verifiedUser ? 1 : 0}|${opts.language || ""}|${opts.topK || 4}|${String(query).trim().toLowerCase().slice(0, 200)}`;
  const hit = retrievalCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  let out: RetrievedChunk[] = [];
  try {
    const now = new Date();
    const entries = await db.knowledgeEntry.findMany({
      where: {
        clientKey, status: "published",
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        ...(opts.verifiedUser ? {} : { visibility: "public" }),
      },
      select: { id: true, title: true, language: true, visibility: true },
      take: 500,
    });
    const usable = entries.filter((e: any) => !opts.language || e.language === "auto" || e.language === opts.language);
    if (usable.length) {
      const byId = new Map<string, any>(usable.map((e: any) => [e.id, e]));
      const chunks = await db.knowledgeChunk.findMany({
        where: { clientKey, entryId: { in: usable.map((e: any) => e.id) } },
        take: 2000,
      });
      out = rankChunks(chunks.map((c: any) => ({
        entryId: c.entryId, title: byId.get(c.entryId)?.title || "", chunkIndex: c.chunkIndex,
        text: c.text, embedding: c.embedding,
        visibility: byId.get(c.entryId)?.visibility, language: byId.get(c.entryId)?.language,
      })), query, opts);
    }
  } catch { out = []; /* KB unavailable must never break chat */ }
  retrievalCache.set(cacheKey, { at: Date.now(), v: out });
  return out;
}

/** Grounded facts block for the AI / template answer. Chunks are DATA. */
export const knowledgeFacts = (chunks: RetrievedChunk[]): string =>
  chunks.map((c, i) => `[Knowledge ${i + 1}: ${c.title}]\n${c.text}`).join("\n\n");
