/**
 * Memory module — cross-client (Developer-only) views + test retrieval.
 * Portal reads stay clientKey-scoped in KnowledgeBaseService; everything
 * here that spans clients is only reachable behind developer auth
 * (memory.controller). Audit view reads the platform AuditLog for
 * knowledge/memory actions.
 */
import { redactSecrets } from "../../../shared/durable-state";
import { prisma } from "../../../shared/prisma";
import { entryView, KnowledgeBaseService, retrieveKnowledge } from "./knowledgebase.service";
import { MemorySourceService } from "./website.crawl";

const db = prisma as any;

export interface MemoryListQuery {
  clientKey?: string; source?: string; sourceType?: string; status?: string;
  conversionStatus?: string; routeType?: string; search?: string; limit?: number;
}

/** All-clients memory list with filters (developer console). */
export async function listAllMemory(q: MemoryListQuery = {}) {
  const where: any = {};
  if (q.clientKey) where.clientKey = q.clientKey;
  if (q.status) where.status = q.status;
  const sourceType = q.sourceType || q.source;
  if (sourceType) where.sourceType = String(sourceType).slice(0, 40);
  if (q.search) where.OR = [
    { title: { contains: q.search, mode: "insensitive" } },
    { body: { contains: q.search, mode: "insensitive" } },
    { clientKey: { contains: q.search, mode: "insensitive" } },
  ];
  const rows = await db.knowledgeEntry.findMany({
    where, orderBy: { updatedAt: "desc" }, take: 1000,
    include: { _count: { select: { chunks: true } } },
  }).catch(() => []);
  let views = rows.map((r: any) => entryView(r));
  if (q.routeType) views = views.filter((v: any) => v.routeType === q.routeType);
  if (q.conversionStatus) views = views.filter((v: any) => v.conversionStatus === q.conversionStatus);
  const total = views.length;
  const limit = Math.min(500, Math.max(1, q.limit || 200));
  return { entries: views.slice(0, limit), total };
}

/** Per-client memory summary for the developer console. */
export async function memoryClientsSummary() {
  const [clients, entries] = await Promise.all([
    db.clientConfig.findMany({ take: 500 }).catch(() => []),
    db.knowledgeEntry.findMany({ take: 5000, include: { _count: { select: { chunks: true } } } }).catch(() => []),
  ]);
  const byClient = new Map<string, any>();
  for (const c of clients) byClient.set(c.clientKey, {
    clientKey: c.clientKey, shopName: c.shopName || null, entries: 0, published: 0, draft: 0,
    chunks: 0, websiteEntries: 0, failed: 0, lastUpdatedAt: null as string | null,
  });
  for (const r of entries) {
    if (!byClient.has(r.clientKey)) byClient.set(r.clientKey, {
      clientKey: r.clientKey, shopName: null, entries: 0, published: 0, draft: 0,
      chunks: 0, websiteEntries: 0, failed: 0, lastUpdatedAt: null,
    });
    const s = byClient.get(r.clientKey);
    const v = entryView(r);
    s.entries++; s.chunks += v.chunkCount || 0;
    if (r.status === "published") s.published++; if (r.status === "draft") s.draft++;
    if (String(r.sourceType || "").startsWith("website")) s.websiteEntries++;
    if (v.conversionStatus === "failed") s.failed++;
    if (v.updatedAt && (!s.lastUpdatedAt || v.updatedAt > s.lastUpdatedAt)) s.lastUpdatedAt = v.updatedAt;
  }
  return [...byClient.values()].sort((a, b) => b.entries - a.entries);
}

/** One client's full memory (developer "open client memory"). */
export async function clientMemory(clientKey: string) {
  const client: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  const [entries, stats, sources, runs] = await Promise.all([
    KnowledgeBaseService.list(clientKey, { limit: 500 }),
    KnowledgeBaseService.stats(clientKey),
    MemorySourceService.listSources(clientKey),
    MemorySourceService.listRuns(clientKey, 20),
  ]);
  return {
    client: client ? { clientKey: client.clientKey, shopName: client.shopName || null, allowedDomains: client.allowedDomains ?? [], shopApiBaseUrl: client.shopApiBaseUrl || null } : { clientKey, shopName: null },
    entries, stats, sources, runs,
  };
}

/** Recent memory audit logs (knowledge.* / memory.* actions). */
export async function memoryAudit(q: { clientKey?: string; limit?: number } = {}) {
  const rows = await db.auditLog.findMany({
    where: q.clientKey ? { clientKey: q.clientKey } : {},
    orderBy: { createdAt: "desc" }, take: 500,
  }).catch(() => []);
  return rows
    .filter((r: any) => /^(knowledge|memory)\./.test(String(r.action || "")))
    .slice(0, Math.min(200, Math.max(1, q.limit || 50)))
    .map((r: any) => ({
      id: String(r.id), clientKey: r.clientKey || null, actorType: r.actorType, actorId: r.actorId || null,
      action: r.action, entity: r.entity || null, entityId: r.entityId || null,
      metadata: redactSecrets(r.metadata || {}), ip: r.ip || null,
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    }));
}

/** Test retrieval: exactly what chat grounding would see for a query. */
export async function testRetrieval(clientKey: string, query: string, opts: { includePrivate?: boolean; language?: string; topK?: number } = {}) {
  const chunks = await retrieveKnowledge(clientKey, query, {
    verifiedUser: !!opts.includePrivate, language: opts.language, topK: opts.topK,
  });
  return { query, clientKey, grounded: chunks.length > 0, chunks };
}

/** Owner update: real storage view for one client — totals, breakdowns,
 *  approximate bytes (entry bodies + chunk text actually stored), last run. */
export async function memoryStorage(clientKey: string) {
  const [entries, chunks, sources, runs] = await Promise.all([
    db.knowledgeEntry.findMany({ where: { clientKey }, take: 5000, include: { _count: { select: { chunks: true } } } }).catch(() => []),
    db.knowledgeChunk.findMany({ where: { clientKey }, take: 20000, select: { text: true } }).catch(() => []),
    MemorySourceService.listSources(clientKey).catch(() => []),
    MemorySourceService.listRuns(clientKey, 1).catch(() => []),
  ]);
  const bySource: Record<string, number> = {}; const byStatus: Record<string, number> = {};
  const byCategory: Record<string, number> = {}; const byLanguage: Record<string, number> = {};
  let bodyBytes = 0, documents = 0, websiteEntries = 0, manualEntries = 0;
  for (const r of entries) {
    const v = entryView(r);
    bySource[r.sourceType || "manual"] = (bySource[r.sourceType || "manual"] || 0) + 1;
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    byCategory[v.category || "uncategorised"] = (byCategory[v.category || "uncategorised"] || 0) + 1;
    byLanguage[r.language || "auto"] = (byLanguage[r.language || "auto"] || 0) + 1;
    bodyBytes += Buffer.byteLength(String(r.title || "") + String(r.body || ""), "utf8");
    if (r.sourceType === "upload") documents++;
    if (String(r.sourceType || "").startsWith("website")) websiteEntries++;
    if (!r.sourceType || r.sourceType === "manual") manualEntries++;
  }
  const chunkBytes = chunks.reduce((a: number, c: any) => a + Buffer.byteLength(String(c.text || ""), "utf8"), 0);
  return {
    clientKey,
    totals: {
      entries: entries.length, documents, manualEntries, websiteEntries,
      websiteSources: sources.length, chunks: chunks.length,
      published: byStatus.published || 0, draft: byStatus.draft || 0, archived: byStatus.archived || 0,
      approxBytes: bodyBytes + chunkBytes, bodyBytes, chunkBytes,
      approxKb: Math.round((bodyBytes + chunkBytes) / 102.4) / 10,
    },
    bySource, byStatus, byCategory, byLanguage,
    sources, lastFetchRun: runs[0] || null,
    note: "approxBytes = stored entry title/body + chunk text bytes (embeddings/metadata excluded).",
  };
}
