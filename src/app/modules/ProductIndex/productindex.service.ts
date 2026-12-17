import { createHash } from "node:crypto";
import { config } from "../../../config";
import { shopConfig } from "../../../config/shop.config";
import { prisma } from "../../../shared/prisma";
import { aiChat } from "../Ai/ai.client";
import { buildTfidfModel, cosineSimilarity, embedQuery, embedTexts, embeddingBackendFor, LOCAL_EMBEDDING_ID, resolveEmbeddingSettings, tfidfVector, TfidfModel, EmbeddingBackend } from "../Embeddings/embeddings";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { ShopProduct } from "../ShopConnector/shopconnector.types";
/**
 * V5.0 — PRODUCT KNOWLEDGE INDEX. V4.9's solution flow loaded a snapshot
 * of at most ~100 products into the AI's context; that ceiling is now
 * gone. This module keeps a per-shop INDEX in the chatbot's own database
 * (ProductIndexEntry): every product's enriched semantic document +
 * extracted "helps with" phrases + an embedding vector, so a customer's
 * problem statement is matched by MEANING against the whole catalogue —
 * 100 products or 100,000 — and only the top candidates ever reach the
 * AI judge (SolutionService, unchanged).
 *
 * Cost rule (the owner's condition for V5.0): NO new service, NO new
 * key, NO new bill. Embeddings ride the already-configured AI provider
 * (Gemini free tier / the shop's existing OpenAI-compatible key); when
 * no embedding-capable provider exists, the built-in local TF-IDF
 * vectoriser takes over at zero cost. Vectors are stored as plain JSON
 * in the existing PostgreSQL — no pgvector extension needed (a future
 * optimisation for very large catalogues; cosine ranking in-app is
 * exact and fast at any realistic shop size).
 *
 * Grounding rule (unchanged from V4.9): price/stock are NEVER trusted
 * from this index. The stored product evidence has them stripped, and
 * the solution flow re-fetches them live from the shop for the final
 * chosen products before answering.
 */
const stripHtml = (s?: string): string => (s || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/* ── Document building (pure, unit-tested) ──────────────────────────── */
const BENEFIT_ATTR = /support|benefit|use|help|good for|indication|purpose|relief/i;
const CUES: RegExp[] = [
  /\bhelps?\s+(?:with\s+|to\s+)?/i, /\bsupports?\s+/i, /\bgood\s+for\s+/i, /\buseful\s+for\s+/i,
  /\brelieves?\s+/i, /\breduces?\s+/i, /\bimproves?\s+/i, /\bideal\s+for\s+/i,
  /\bdesigned\s+(?:for|to)\s+/i, /\bfor\s+(?:men|women|people|anyone|those)\s+(?:with|who|suffering(?:\s+from)?)\s+/i,
];
/**
 * Deterministic "helps with" extraction: benefit phrases a product's OWN
 * data states — the values of benefit-named attributes ("Supports:
 * Testosterone levels, stamina") and the clauses that follow benefit
 * cues in its descriptions ("…to support healthy testosterone levels").
 * No invention: every phrase is a substring of the shop's own text.
 */
export function extractHelpsWith(p: ShopProduct): string[] {
  const out: string[] = [];
  const push = (s: string) => {
    const t = s.replace(/\s+/g, " ").trim().replace(/[\s.।,;]+$/, "");
    if (t.length >= 3 && t.length <= 90 && !out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  for (const a of p.attributes || []) if (BENEFIT_ATTR.test(a.name)) a.value.split(/[,;•]/).forEach(push);
  const text = stripHtml(`${p.shortDescription || ""}. ${p.description || ""}`);
  for (const sentence of text.split(/(?<=[.!?।])\s+/)) {
    for (const cue of CUES) {
      const m = sentence.match(cue);
      if (m && m.index !== undefined) { push(sentence.slice(m.index + m[0].length)); break; }
    }
    if (out.length >= 10) break;
  }
  return out.slice(0, 10);
}
/** The enriched semantic document for one product — everything the
 *  embedding (and the TF-IDF fallback) reasons over. Price/stock are
 *  deliberately absent: they change without changing what a product IS,
 *  and answers never read them from here anyway. */
export function buildIndexDocument(p: ShopProduct, usefulness?: string): string {
  const lines: string[] = [p.name];
  if (p.category) lines.push(`Category: ${p.category}`);
  if (p.brand) lines.push(`Brand: ${p.brand}`);
  if (p.tags?.length) lines.push(`Tags: ${p.tags.join(", ")}`);
  const short = stripHtml(p.shortDescription);
  if (short) lines.push(`Short description: ${short.slice(0, 400)}`);
  const desc = stripHtml(p.description);
  if (desc && desc !== short) lines.push(`Description: ${desc.slice(0, 1500)}`);
  if (p.attributes?.length) lines.push(`Attributes: ${p.attributes.map(a => `${a.name}: ${a.value}`).join("; ").slice(0, 600)}`);
  const helps = extractHelpsWith(p);
  if (helps.length) lines.push(`Helps with: ${helps.join("; ")}`);
  const use = stripHtml(usefulness);
  if (use) lines.push(`What it is good for: ${use.slice(0, 600)}`);
  return lines.join("\n");
}
export const contentHashOf = (document: string): string => createHash("sha256").update(document).digest("hex");
/**
 * V5.1 — a cheap fingerprint of what the shop's LIST payload says about a product (name, slug, short description,
 * tags, category, brand, status, variant labels — never price/stock, which change without changing what the product IS).
 * If it is unchanged since the last sync the product's detail page is NOT fetched again: V5.0 re-read every product's
 * detail on every sync (61 products = 61 requests, even with nothing changed). Description-only edits are still caught
 * by the rolling verification (PRODUCT_INDEX_VERIFY_MS / _BATCH) and by the admin rebuild.
 */
export const listFingerprint = (p: ShopProduct): string => contentHashOf(JSON.stringify([
  p.name, p.slug, p.shortDescription || "", [...(p.tags || [])].sort(), p.category || "", p.brand || "", p.status || "",
  (p.variants || []).map(v => v.label).sort(),
])).slice(0, 24);
/** The product evidence stored in the index: the normalised product with
 *  price/stock STRIPPED (the grounding rule — see module header). */
export const evidenceProduct = (p: ShopProduct, fingerprint?: string): ShopProduct => ({
  ...p, indexFingerprint: fingerprint ?? p.indexFingerprint, price: undefined, comparePrice: undefined, priceMax: undefined, stock: undefined,
  variants: p.variants?.map(v => ({ id: v.id, label: v.label, sku: v.sku })),
});

/* ── Storage: Prisma first, in-process memory as the degradation path ──
 * Every other module in this codebase treats a down/unmigrated DB as
 * "degrade, never crash"; the index follows the same rule. If the
 * product_index_entries table is missing or Postgres is unreachable,
 * the index lives in process memory (rebuilt by sync, lost on restart)
 * and the setup page says so, with the fix. In production with a healthy
 * DB the index is durable in PostgreSQL. */
export interface StoredEntry {
  shopProductId: string; slug?: string; name: string; document: string; helpsWith: string[];
  product: ShopProduct; contentHash: string; embedding: number[] | null; embeddingId: string; indexedAt: number;
}
const memoryStore = new Map<string, Map<string, StoredEntry>>();
let storageMode: "database" | "memory" = "database";
let dbFailedAt = 0;
const dbUsable = (): boolean => storageMode === "database" || Date.now() - dbFailedAt > 60_000;
const noteDbFailure = () => { storageMode = "memory"; dbFailedAt = Date.now(); };
const fromRow = (r: any): StoredEntry => ({
  shopProductId: String(r.shopProductId), slug: r.slug || undefined, name: String(r.name), document: String(r.document),
  helpsWith: Array.isArray(r.helpsWith) ? r.helpsWith.map(String) : [],
  product: r.productJson as ShopProduct, contentHash: String(r.contentHash),
  embedding: Array.isArray(r.embedding) ? (r.embedding as number[]) : null,
  embeddingId: String(r.embeddingId), indexedAt: r.indexedAt instanceof Date ? r.indexedAt.getTime() : Number(r.indexedAt) || Date.now(),
});
async function storeLoad(clientKey: string): Promise<StoredEntry[]> {
  if (dbUsable()) {
    try {
      const rows = await prisma.productIndexEntry.findMany({ where: { clientKey } });
      storageMode = "database";
      return rows.map(fromRow);
    } catch { noteDbFailure(); }
  }
  return [...(memoryStore.get(clientKey)?.values() || [])];
}
async function storeUpsertMany(clientKey: string, entries: StoredEntry[]): Promise<void> {
  if (!entries.length) return;
  if (dbUsable()) {
    try {
      for (let i = 0; i < entries.length; i += 20) {
        await Promise.all(entries.slice(i, i + 20).map(e => prisma.productIndexEntry.upsert({
          where: { clientKey_shopProductId: { clientKey, shopProductId: e.shopProductId } },
          create: { clientKey, shopProductId: e.shopProductId, slug: e.slug, name: e.name, document: e.document, helpsWith: e.helpsWith as any, productJson: e.product as any, contentHash: e.contentHash, embedding: e.embedding as any, embeddingId: e.embeddingId, indexedAt: new Date(e.indexedAt) },
          update: { slug: e.slug, name: e.name, document: e.document, helpsWith: e.helpsWith as any, productJson: e.product as any, contentHash: e.contentHash, embedding: e.embedding as any, embeddingId: e.embeddingId, indexedAt: new Date(e.indexedAt) },
        })));
      }
      storageMode = "database";
      return;
    } catch { noteDbFailure(); }
  }
  const m = memoryStore.get(clientKey) || new Map<string, StoredEntry>();
  for (const e of entries) m.set(e.shopProductId, e);
  memoryStore.set(clientKey, m);
}
async function storeDeleteMany(clientKey: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  if (dbUsable()) {
    try { await prisma.productIndexEntry.deleteMany({ where: { clientKey, shopProductId: { in: ids } } }); storageMode = "database"; return; }
    catch { noteDbFailure(); }
  }
  const m = memoryStore.get(clientKey);
  if (m) for (const id of ids) m.delete(id);
}

/* ── In-memory retrieval mirror ─────────────────────────────────────── */
interface IndexMirror {
  entries: StoredEntry[]; total: number; mode: string;
  providerVectors: Map<string, number[]>;
  tfidf: TfidfModel | null; tfidfVectors: Map<string, number[]>;
  loadedAt: number; lastIndexedAt: number;
}
const mirrors = new Map<string, IndexMirror>();
async function loadMirror(clientKey: string, force = false): Promise<IndexMirror> {
  const hit = mirrors.get(clientKey);
  if (hit && !force) return hit;
  const rows = await storeLoad(clientKey);
  const mirror: IndexMirror = { entries: rows, total: rows.length, mode: LOCAL_EMBEDDING_ID, providerVectors: new Map(), tfidf: null, tfidfVectors: new Map(), loadedAt: Date.now(), lastIndexedAt: rows.reduce((a, r) => Math.max(a, r.indexedAt), 0) };
  // Provider vectors are usable only when EVERY row carries a vector from
  // the SAME backend — cosine scores across models are meaningless.
  const embedded = rows.filter(r => r.embedding && r.embedding.length);
  if (rows.length && embedded.length === rows.length && new Set(embedded.map(r => r.embeddingId)).size === 1) {
    mirror.mode = embedded[0].embeddingId;
    for (const r of embedded) mirror.providerVectors.set(r.shopProductId, r.embedding as number[]);
  }
  mirrors.set(clientKey, mirror);
  return mirror;
}
const ensureTfidf = (mirror: IndexMirror): void => {
  if (mirror.tfidf) return;
  mirror.tfidf = buildTfidfModel(mirror.entries.map(e => e.document));
  for (const e of mirror.entries) mirror.tfidfVectors.set(e.shopProductId, tfidfVector(mirror.tfidf, e.document));
};

/* ── Sync ───────────────────────────────────────────────────────────── */
export interface SyncReport {
  clientKey: string; at: string; total: number; added: number; updated: number; removed: number; unchanged: number;
  mode: string; modeLabel: string; storage: "database" | "memory"; ceilingHit?: boolean; error?: string;
}
const inflight = new Map<string, Promise<SyncReport>>();
const lastReports = new Map<string, SyncReport>();
const building = new Set<string>();
const aiEnrichEnabled = () => String(process.env.PRODUCT_INDEX_AI_ENRICH || "false") === "true";
/** OPTIONAL AI enrichment of helpsWith (PRODUCT_INDEX_AI_ENRICH=true):
 *  grounded ONLY in the product's own document, one call per CHANGED
 *  product. Off by default — the deterministic extraction above is the
 *  baseline, sync stays fast, and no AI is ever required. */
async function enrichHelpsWithAi(document: string, base: string[]): Promise<string[]> {
  if (!aiEnrichEnabled()) return base;
  try {
    const raw = await aiChat([
      { role: "system", content: "From the product document below, list up to 5 short phrases naming problems or needs this product helps with, grounded ONLY in the document. Reply with a strict JSON array of strings and nothing else." },
      { role: "user", content: document.slice(0, 1500) }]);
    const m = raw?.match(/\[[\s\S]*\]/);
    if (!m) return base;
    const arr = JSON.parse(m[0]);
    if (!Array.isArray(arr)) return base;
    const extra = arr.map(x => String(x).trim()).filter(x => x.length >= 3 && x.length <= 90).slice(0, 5);
    return [...new Set([...base, ...extra])].slice(0, 10);
  } catch { return base; }
}
/** V5.1: after an embeddings failure the provider is left alone for `embeddingRetryMs` (a 404 from Groq or a local
 *  LLM server used to be re-called — and every row rewritten — on EVERY sync). */
const embeddingBackoffUntil = new Map<string, number>();
async function runSync(clientKey: string, force = false): Promise<SyncReport> {
  const at = new Date().toISOString();
  const base: SyncReport = { clientKey, at, total: 0, added: 0, updated: 0, removed: 0, unchanged: 0, mode: LOCAL_EMBEDDING_ID, modeLabel: "", storage: storageMode };
  const settings = await resolveEmbeddingSettings();
  let backend: EmbeddingBackend = settings.backend;
  if (backend.kind !== "local" && Date.now() < (embeddingBackoffUntil.get(clientKey) || 0)) backend = embeddingBackendFor({ provider: "", apiKey: "" });
  base.mode = backend.id; base.modeLabel = backend.label;
  const existing = await storeLoad(clientKey);
  const existingById = new Map(existing.map(e => [e.shopProductId, e]));
  // A backend/model/dimension change invalidates every stored vector (cosine across models is meaningless).
  const modeChanged = existing.length > 0 && existing.some(e => e.embeddingId !== backend.id);
  // ── Tier 1: list pages only. Tier 2: a detail fetch ONLY for new / changed / verify-due products. ──
  const now0 = Date.now(); const fp = new Map<string, string>(); const verified = new Set<string>(); let verifyBudget = shopConfig.productIndex.verifyBatch;
  const needsDetail = (p: ShopProduct): boolean => {
    const id = String(p.id || ""); const f = listFingerprint(p); fp.set(id, f);
    const prev = existingById.get(id);
    if (force || !prev || prev.product.indexFingerprint !== f) return true;   // a mode change re-embeds STORED documents; it needs no shop requests
    if (now0 - prev.indexedAt > shopConfig.productIndex.verifyMs && verifyBudget > 0) { verifyBudget--; verified.add(id); return true; }
    return false;
  };
  const snap = await ShopConnectorService.fetchFullCatalogue(shopConfig.productIndex.syncCeiling, needsDetail).catch(() => null);
  if (!snap || snap.unavailable) {
    // An unreachable shop must NEVER prune or empty the index.
    return { ...base, error: "shop unavailable — index left unchanged", total: existing.length };
  }
  const seen = new Set<string>();
  const products = snap.products.filter(p => { const id = String(p.id || ""); if (!id || seen.has(id)) return false; seen.add(id); return true; });
  if (products.length >= shopConfig.productIndex.syncCeiling) {
    base.ceilingHit = true;
    console.warn(`[product-index] sync for ${clientKey} hit the safety ceiling of ${shopConfig.productIndex.syncCeiling} products (PRODUCT_INDEX_SYNC_CEILING).`);
  }
  // Cached usefulness text enriches the document where it already exists (never triggers a web search from a background sync).
  const usefulnessByKey = new Map<string, string>();
  try {
    const rows = await prisma.productUsefulnessCache.findMany({ where: { clientKey }, select: { productKey: true, summary: true } });
    for (const r of rows) usefulnessByKey.set(String(r.productKey).toLowerCase(), String(r.summary));
  } catch { /* no cache readable — documents simply carry no usefulness line */ }
  interface Pending { product: ShopProduct; document: string; hash: string; helpsWith: string[]; isNew: boolean; reembedOnly?: boolean }
  const pending: Pending[] = []; const refreshed: StoredEntry[] = []; const now = Date.now();
  for (const p of products) {
    const id = String(p.id); const prev = existingById.get(id);
    const detailFetched = force || !prev || prev.product.indexFingerprint !== fp.get(id) || verified.has(id);
    if (!detailFetched) {
      // list-level identical → nothing to read. After a provider/model/dimension change the STORED document is re-embedded.
      if (modeChanged && prev) pending.push({ product: prev.product, document: prev.document, hash: prev.contentHash, helpsWith: prev.helpsWith, isNew: false, reembedOnly: true });
      else base.unchanged++;
      continue;
    }
    const usefulness = usefulnessByKey.get(id.toLowerCase()) || usefulnessByKey.get(String(p.slug || "").toLowerCase()) || usefulnessByKey.get(p.name.toLowerCase());
    const document = buildIndexDocument(p, usefulness); const hash = contentHashOf(document);
    if (prev && prev.contentHash === hash && !modeChanged) {   // force re-READS details, but never re-embeds an identical document
      base.unchanged++;
      // Verified and identical: just stamp it so it is not re-verified for another verifyMs.
      refreshed.push({ ...prev, product: evidenceProduct(prev.product, fp.get(id)), indexedAt: now });
      continue;
    }
    pending.push({ product: p, document, hash, helpsWith: extractHelpsWith(p), isNew: !prev });
  }
  // Embed the changed documents (provider) — one failure switches the WHOLE sync to local mode so an index never mixes vector models.
  let vectors: (number[] | null)[] = pending.map(() => null);
  if (backend.kind !== "local" && pending.length) {
    const embedded = await embedTexts(pending.map(x => x.document), settings);
    if (embedded) vectors = embedded;
    else {
      embeddingBackoffUntil.set(clientKey, Date.now() + shopConfig.productIndex.embeddingRetryMs);
      // Nothing to write for rows that were only waiting for a provider vector that will not come.
      for (let i = pending.length - 1; i >= 0; i--) if (pending[i].reembedOnly && existingById.get(String(pending[i].product.id))?.embeddingId === LOCAL_EMBEDDING_ID) { pending.splice(i, 1); vectors.splice(i, 1); }
      backend = embeddingBackendFor({ provider: "", apiKey: "" }); base.mode = backend.id; base.modeLabel = backend.label;
    }
  }
  const upserts: StoredEntry[] = [...refreshed];
  for (let i = 0; i < pending.length; i++) {
    const x = pending[i];
    const helpsWith = await enrichHelpsWithAi(x.document, x.helpsWith);
    upserts.push({ shopProductId: String(x.product.id), slug: x.product.slug, name: x.product.name, document: x.document, helpsWith, product: evidenceProduct(x.product, fp.get(String(x.product.id))), contentHash: x.hash, embedding: vectors[i], embeddingId: backend.id, indexedAt: now });
    if (x.isNew) base.added++; else base.updated++;
  }
  // If the provider failed mid-sync and we fell back to local mode, rows still carrying the old model's vectors are rewritten as local rows.
  if (backend.id === LOCAL_EMBEDDING_ID && existing.some(e => e.embeddingId !== LOCAL_EMBEDDING_ID)) {
    for (const e of existing) {
      if (!seen.has(e.shopProductId) || upserts.some(u => u.shopProductId === e.shopProductId)) continue;
      upserts.push({ ...e, embedding: null, embeddingId: LOCAL_EMBEDDING_ID, indexedAt: now });
    }
  }
  await storeUpsertMany(clientKey, upserts);
  const removedIds = existing.filter(e => !seen.has(e.shopProductId)).map(e => e.shopProductId);
  await storeDeleteMany(clientKey, removedIds);
  base.removed = removedIds.length;
  base.total = products.length;
  base.storage = storageMode;
  mirrors.delete(clientKey); // next retrieval rebuilds the mirror from the store
  return base;
}
async function syncIndex(clientKey: string, force = false): Promise<SyncReport> {
  const pending = inflight.get(clientKey);
  if (pending) return pending;
  building.add(clientKey);
  const run = (async (): Promise<SyncReport> => {
    try { const report = await runSync(clientKey, force); lastReports.set(clientKey, report); return report; }
    catch (e) {
      const report: SyncReport = { clientKey, at: new Date().toISOString(), total: 0, added: 0, updated: 0, removed: 0, unchanged: 0, mode: LOCAL_EMBEDDING_ID, modeLabel: "", storage: storageMode, error: e instanceof Error ? e.message : String(e) };
      lastReports.set(clientKey, report);
      return report;
    } finally { building.delete(clientKey); inflight.delete(clientKey); }
  })();
  inflight.set(clientKey, run);
  return run;
}

/* ── Status (setup page + admin) ────────────────────────────────────── */
export interface ProductIndexStatus {
  state: "ready" | "building" | "empty";
  productCount: number; lastSyncedAt?: string;
  embeddingId: string; embeddingLabel: string;
  storage: "database" | "memory"; tableMissing: boolean; building: boolean;
  lastSync?: SyncReport;
}
const labelForId = (id: string): string => {
  if (id === LOCAL_EMBEDDING_ID) return "built-in local matcher (TF-IDF — no embedding provider)";
  const [kind, model] = id.split(/:(.+)/);
  return kind === "gemini" ? `Gemini embeddings (${model}, existing AI key)` : `OpenAI-compatible embeddings (${model}, existing AI key)`;
};
async function getStatus(clientKey: string): Promise<ProductIndexStatus> {
  let count = 0; let lastAt: number | undefined; let modeId = ""; let tableMissing = false;
  if (dbUsable()) {
    try {
      const [c, latest] = await Promise.all([
        prisma.productIndexEntry.count({ where: { clientKey } }),
        prisma.productIndexEntry.findFirst({ where: { clientKey }, orderBy: { indexedAt: "desc" }, select: { indexedAt: true, embeddingId: true } }),
      ]);
      count = c; lastAt = latest?.indexedAt?.getTime(); modeId = latest?.embeddingId || "";
      storageMode = "database";
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      tableMissing = /product_index_entries/i.test(msg) && /does not exist/i.test(msg);
      noteDbFailure();
    }
  }
  if (storageMode === "memory") {
    const rows = [...(memoryStore.get(clientKey)?.values() || [])];
    // The mirror may hold DB-loaded rows even when the store map is empty.
    const mirror = mirrors.get(clientKey);
    const src = rows.length ? rows : (mirror?.entries || []);
    count = src.length;
    lastAt = src.reduce((a, r) => Math.max(a, r.indexedAt), 0) || undefined;
    modeId = src[0]?.embeddingId || modeId;
  }
  if (!modeId) { const s = await resolveEmbeddingSettings().catch(() => null); modeId = s?.backend.id || LOCAL_EMBEDDING_ID; }
  const isBuilding = building.has(clientKey);
  return {
    state: isBuilding ? "building" : count > 0 ? "ready" : "empty",
    productCount: count,
    lastSyncedAt: lastAt ? new Date(lastAt).toISOString() : lastReports.get(clientKey)?.at,
    embeddingId: modeId, embeddingLabel: labelForId(modeId),
    storage: storageMode, tableMissing, building: isBuilding,
    lastSync: lastReports.get(clientKey),
  };
}

/* ── Retrieval ──────────────────────────────────────────────────────── */
export interface RetrievedCandidates { ranked: { product: ShopProduct; score: number }[]; total: number; mode: string; /** changes whenever the index is rebuilt — part of the answer-cache key */ version: number }
/**
 * Rank the WHOLE index against the customer's problem and return the top
 * candidates (default 30) for the AI judge. Returns null when the index
 * has no entries at all — the caller then uses the V4.9 snapshot path
 * (and a background sync is kicked so the index exists next time). A
 * stale index still answers; its refresh runs in the background.
 */
async function retrieveCandidates(clientKey: string, problem: string, limit: number = shopConfig.productIndex.candidateLimit): Promise<RetrievedCandidates | null> {
  const mirror = await loadMirror(clientKey);
  // V5.1: staleness = time since the last SYNC RUN (V5.0 used the newest *changed* row, which on a stable catalogue
  // is always "old" — so every customer question after 30 min triggered another full sync). A sync that just ran,
  // successful or not, is never re-triggered by chat traffic inside minSyncGapMs.
  const lastRun = lastReports.get(clientKey)?.at ? Date.parse(lastReports.get(clientKey)!.at) : mirror.lastIndexedAt;
  const sinceRun = Date.now() - (lastRun || 0);
  if (!mirror.total) { if (sinceRun > shopConfig.productIndex.minSyncGapMs) kickSync(clientKey); return null; }
  if (sinceRun > shopConfig.productIndex.syncIntervalMs) kickSync(clientKey);
  const settings = await resolveEmbeddingSettings().catch(() => null);
  // Provider path — only when the stored vectors belong to the CURRENT
  // backend and the query embeds successfully with that same backend.
  if (settings && mirror.mode !== LOCAL_EMBEDDING_ID && mirror.mode === settings.backend.id) {
    const qv = await embedQuery(problem, settings).catch(() => null);
    if (qv) {
      const ranked = mirror.entries
        .map(e => ({ product: e.product, score: cosineSimilarity(qv, mirror.providerVectors.get(e.shopProductId) || []) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
      return { ranked, total: mirror.total, mode: mirror.mode, version: mirror.loadedAt };
    }
  }
  // Local TF-IDF path (no provider, provider mismatch, or embed failure).
  ensureTfidf(mirror);
  const qv = tfidfVector(mirror.tfidf as TfidfModel, problem);
  const ranked = mirror.entries
    .map(e => ({ product: e.product, score: cosineSimilarity(qv, mirror.tfidfVectors.get(e.shopProductId) || []) }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return { ranked, total: mirror.total, mode: LOCAL_EMBEDDING_ID, version: mirror.loadedAt };
}

/* ── Background sync ────────────────────────────────────────────────── */
function kickSync(clientKey: string): void {
  if (!clientKey) return;
  syncIndex(clientKey).catch(() => { /* reports carry the error; never throw into chat */ });
}
let timerStarted = false;
/** Periodic refresh for the primary shop (config.clientKey): an initial
 *  warm-up shortly after boot, then every PRODUCT_INDEX_SYNC_INTERVAL_MS
 *  (default 30 min). Multi-store clientKeys sync lazily from the
 *  solution flow itself. Started from server.ts; every run is guarded —
 *  a failed sync is a report line, never a crashed server. */
function startBackgroundSync(): void {
  if (timerStarted) return;
  timerStarted = true;
  const tick = () => { if (config.clientKey) kickSync(config.clientKey); };
  const initial = setTimeout(tick, 15_000);
  (initial as any).unref?.();
  const t = setInterval(tick, shopConfig.productIndex.syncIntervalMs);
  (t as any).unref?.();
}

export const ProductIndexService = {
  syncIndex, kickSync, retrieveCandidates, getStatus, startBackgroundSync,
  /** Test hook: drop mirrors + memory store so a suite can start clean. */
  __resetForTests(): void { mirrors.clear(); memoryStore.clear(); lastReports.clear(); },
};
