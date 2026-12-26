/**
 * Answering store — FAQ quick index + learning log + synonym memory.
 *
 * Storage pattern matches the rest of the codebase (ProductIndex):
 * Prisma/PostgreSQL first; if the tables are missing or the DB is
 * unreachable, an in-process memory store keeps chat working (degrade,
 * never crash) until the migration is deployed. Rows are plain objects
 * in both modes so every rule below is identical either way.
 *
 * Locked rules enforced here:
 *  - a stored answer is reusable ONLY for a matched stored question
 *    (exact, or semantic at/above the settings threshold), only while
 *    approved + unexpired + live-fact-fresh;
 *  - expired / revalidate-due FAQ is reported stale so the pipeline
 *    re-runs and refreshes it — the stale text is never reused;
 *  - learning promotes Q/A to FAQ only after repeat + age + confidence
 *    + accuracy thresholds, and (default ON) owner/client approval;
 *  - thumbs feedback feeds the accuracy score used by those thresholds;
 *  - only APPROVED synonyms are applied; learned ones wait as candidates.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { tokeniseForIndex } from "../Embeddings/embeddings";
import type { AnsweringSettings } from "./answering.settings";

const db = prisma as any;

/* ── in-memory fallback (same shapes as the Prisma rows) ─────────────── */
const memFaq = new Map<string, any[]>();
const memLog = new Map<string, any[]>();
const memSyn = new Map<string, any[]>();
let memoryOnlyForTests = false;
export const __resetAnsweringStoreForTests = (): void => {
  memFaq.clear(); memLog.clear(); memSyn.clear(); memoryOnlyForTests = false;
};
export const __setAnsweringMemoryOnlyForTests = (v: boolean): void => { memoryOnlyForTests = v; };

const delegate = (name: string): any | null => {
  if (memoryOnlyForTests) return null;
  const d = db?.[name];
  return d && typeof d.findMany === "function" ? d : null;
};
const memRows = (store: Map<string, any[]>, clientKey: string): any[] => {
  if (!store.has(clientKey)) store.set(clientKey, []);
  return store.get(clientKey)!;
};
async function listRows(name: string, store: Map<string, any[]>, clientKey: string): Promise<any[]> {
  const d = delegate(name);
  if (d) {
    try { return await d.findMany({ where: { clientKey }, orderBy: { createdAt: "desc" }, take: 1000 }); }
    catch { /* fall through to memory */ }
  }
  return [...memRows(store, clientKey)].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
}
async function createRow(name: string, store: Map<string, any[]>, data: any): Promise<any> {
  const d = delegate(name);
  if (d) {
    try { return await d.create({ data }); } catch { /* memory below */ }
  }
  const row = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...data };
  memRows(store, data.clientKey).push(row);
  return row;
}
async function updateRow(name: string, store: Map<string, any[]>, clientKey: string, id: string, data: any): Promise<any | null> {
  const d = delegate(name);
  if (d) {
    try { return await d.update({ where: { id }, data }); }
    catch (e: any) {
      // A real "not found" from Prisma must not silently become a memory row.
      if (String(e?.code || "") === "P2025") return null;
    }
  }
  const row = memRows(store, clientKey).find((r) => r.id === id);
  if (!row) return null;
  Object.assign(row, data, { updatedAt: new Date() });
  return row;
}
async function deleteRow(name: string, store: Map<string, any[]>, clientKey: string, id: string): Promise<boolean> {
  const d = delegate(name);
  if (d) {
    try { await d.delete({ where: { id } }); return true; }
    catch (e: any) { if (String(e?.code || "") === "P2025") return false; }
  }
  const rows = memRows(store, clientKey);
  const i = rows.findIndex((r) => r.id === id);
  if (i < 0) return false;
  rows.splice(i, 1);
  return true;
}

/* ── question normalisation + similarity (pure) ──────────────────────── */
const QUESTION_STOP = new Set((
  "the a an and or of for to in on with my i me is are was were do does did you your yours it its this that " +
  "what which who when where why how much many can could should would will please tell about give show " +
  "ki koto kemon ache ase nai hobe hoba chai lagbe bolen bolun janaben janate chaiye " +
  "কি কী কত কেমন আছে নেই হবে চাই লাগবে বলুন জানাবেন দয়া করে"
).split(/\s+/));
export const coreTokens = (text: string): string[] =>
  [...new Set(tokeniseForIndex(String(text || "")).filter((t) => !QUESTION_STOP.has(t)))];

export type SynonymMap = Record<string, string>;
/** Replace customer words with canonical words (phrase terms first). */
export function applySynonyms(text: string, map: SynonymMap): string {
  let out = ` ${String(text || "").toLowerCase()} `;
  const terms = Object.keys(map).sort((a, b) => b.length - a.length);
  for (const term of terms) {
    if (!term) continue;
    const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${esc}(?=$|[^\\p{L}\\p{N}])`, "giu"), `$1${map[term]}`);
  }
  return out.replace(/\s+/g, " ").trim();
}
export const normalizeQuestion = (text: string, synonyms: SynonymMap = {}): string =>
  coreTokens(applySynonyms(String(text || ""), synonyms)).join(" ");

/** Token similarity 0..1 (Dice + containment). Pure; explainable. */
export function questionSimilarity(a: string, b: string, synonyms: SynonymMap = {}): number {
  const A = new Set(coreTokens(applySynonyms(a, synonyms)));
  const B = new Set(coreTokens(applySynonyms(b, synonyms)));
  if (!A.size || !B.size) return 0;
  const inter = [...A].filter((t) => B.has(t)).length;
  if (!inter) return 0;
  const dice = (2 * inter) / (A.size + B.size);
  const containment = inter / Math.min(A.size, B.size);
  return Math.round((dice * 0.6 + containment * 0.4) * 1000) / 1000;
}

/* ── live-fact detection + freshness (pure) ──────────────────────────── */
export interface LiveFacts {
  containsLiveFacts: boolean;
  kinds: string[]; // price | stock | order | delivery | offer
  productRefs: string[];
  checkedAt?: string;
}
const LIVE_PATTERNS: [string, RegExp][] = [
  ["price", /(৳|\bbdt\b|\btaka\b|\bprice\b|\bdam\b|\bdaam\b|দাম|টাকা|\b\d[\d,]*\s*(?:tk|taka|bdt)\b)/i],
  ["stock", /(\bstock\b|\bavailable\b|\bunavailable\b|\base\b|\bache\b|স্টক|আছে|নেই|out of stock|in stock)/i],
  ["order", /(\border\s*(?:status|number|id|no)\b|\btracking\b|\bshipment\b|অর্ডার\s*(?:স্ট্যাটাস|নম্বর)|পার্সেল)/i],
  ["delivery", /(\bdelivery\s*(?:charge|fee|cost)\b|\bshipping\s*(?:charge|fee|cost)\b|ডেলিভারি\s*(?:চার্জ|খরচ))/i],
  ["offer", /(\bflash sale\b|\bcoupon\b|\bdiscount\b|\boffer\b|ছাড়|অফার|কুপন)/i],
];
export function detectLiveFacts(text: string, productRefs: string[] = []): LiveFacts {
  const kinds = LIVE_PATTERNS.filter(([, re]) => re.test(String(text || ""))).map(([k]) => k);
  return { containsLiveFacts: kinds.length > 0, kinds, productRefs: [...new Set(productRefs.filter(Boolean))].slice(0, 12) };
}
export type FaqStaleReason = "expired" | "revalidate_due" | "live_facts_stale" | null;
export function faqStaleReason(entry: any, settings: AnsweringSettings, now = Date.now()): FaqStaleReason {
  if (entry?.expiresAt && +new Date(entry.expiresAt) <= now) return "expired";
  const live = entry?.liveFacts as LiveFacts | null;
  if (live?.containsLiveFacts) {
    if (entry.revalidateAt && +new Date(entry.revalidateAt) <= now) return "revalidate_due";
    const checked = entry.lastValidatedAt ? +new Date(entry.lastValidatedAt) : 0;
    if (!checked || now - checked > settings.faqRevalidateHours * 3600_000) return "live_facts_stale";
  } else if (entry?.revalidateAt && +new Date(entry.revalidateAt) <= now) return "revalidate_due";
  return null;
}
const ttlExpiry = (settings: AnsweringSettings, from = Date.now()): Date | null =>
  settings.faqTtlDays > 0 ? new Date(from + settings.faqTtlDays * 86400_000) : null;
const revalidateDue = (settings: AnsweringSettings, live: LiveFacts | null, from = Date.now()): Date | null =>
  live?.containsLiveFacts ? new Date(from + settings.faqRevalidateHours * 3600_000) : null;

/* ── views ───────────────────────────────────────────────────────────── */
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);
export const faqView = (r: any, settings?: AnsweringSettings) => ({
  id: String(r.id), clientKey: String(r.clientKey),
  question: r.question, normalizedQuestion: r.normalizedQuestion, answer: r.answer,
  language: r.language || "auto", status: r.status, source: r.source || "manual",
  confidence: r.confidence ?? null, accuracy: r.accuracy ?? null,
  repeatCount: r.repeatCount || 0,
  positiveFeedback: r.positiveFeedback || 0, negativeFeedback: r.negativeFeedback || 0,
  sources: Array.isArray(r.sources) ? r.sources : [],
  liveFacts: r.liveFacts || null,
  containsLiveFacts: !!(r.liveFacts as LiveFacts | null)?.containsLiveFacts,
  expiresAt: iso(r.expiresAt), revalidateAt: iso(r.revalidateAt),
  lastValidatedAt: iso(r.lastValidatedAt), lastUsedAt: iso(r.lastUsedAt),
  useCount: r.useCount || 0,
  expired: !!(r.expiresAt && +new Date(r.expiresAt) <= Date.now()),
  staleReason: settings ? faqStaleReason(r, settings) : null,
  promotionReady: !!(r.metadata as any)?.promotionReady,
  promotionReasons: ((r.metadata as any)?.promotionReasons as string[]) || [],
  approvedBy: r.approvedBy || null, approvedAt: iso(r.approvedAt),
  createdBy: r.createdBy || null, metadata: r.metadata || {},
  createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt),
  // §18.10 offline-sync version token (baseVersion for conflict checks).
  version: `${iso(r.updatedAt) || ""}#${Number((r.metadata as any)?.offlineVersion) || 0}`,
});
export const learningLogView = (r: any) => ({
  id: String(r.id), clientKey: String(r.clientKey), sessionId: r.sessionId || null,
  question: r.question, normalizedQuestion: r.normalizedQuestion, answer: r.answer,
  intent: r.intent || null, language: r.language || null,
  confidence: r.confidence ?? null,
  sources: Array.isArray(r.sources) ? r.sources : [],
  queries: Array.isArray(r.queries) ? r.queries : [],
  feedback: r.feedback || null, feedbackScore: r.feedbackScore ?? null,
  faqEntryId: r.faqEntryId || null, status: r.status || "logged",
  metadata: r.metadata || {}, createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt),
});
export const synonymView = (r: any) => ({
  id: String(r.id), clientKey: String(r.clientKey), term: r.term, canonical: r.canonical,
  language: r.language || "auto", status: r.status, source: r.source || "manual",
  hits: r.hits || 0, createdBy: r.createdBy || null, metadata: r.metadata || {},
  createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt),
});

/* ── FAQ CRUD ────────────────────────────────────────────────────────── */
export const FAQ_STATUSES = ["candidate", "approved", "disabled", "rejected"] as const;
export interface FaqInput {
  question?: string; answer?: string; language?: string; status?: string;
  source?: string; confidence?: number; accuracy?: number;
  sources?: unknown; liveFacts?: LiveFacts | null;
  expiresAt?: string | null; revalidateAt?: string | null;
  metadata?: Record<string, unknown>;
}
function sanitiseFaq(b: FaqInput, creating: boolean, synonyms: SynonymMap = {}): Record<string, any> {
  const out: Record<string, any> = {};
  if (creating || b.question !== undefined) {
    const q = String(b.question || "").trim();
    if (q.length < 2 || q.length > 1000) throw new ClassifiedError(400, "FAQ question must be 2–1000 characters.", "FAQ_INVALID");
    out.question = q; out.normalizedQuestion = normalizeQuestion(q, synonyms);
  }
  if (creating || b.answer !== undefined) {
    const a = String(b.answer || "").trim();
    if (a.length < 1 || a.length > 8000) throw new ClassifiedError(400, "FAQ answer must be 1–8000 characters.", "FAQ_INVALID");
    out.answer = a;
  }
  if (b.language !== undefined) {
    if (!["auto", "en", "bn"].includes(String(b.language))) throw new ClassifiedError(400, "language must be auto, en or bn.", "FAQ_INVALID");
    out.language = String(b.language);
  }
  if (b.status !== undefined) {
    if (!(FAQ_STATUSES as readonly string[]).includes(String(b.status)))
      throw new ClassifiedError(400, `status must be one of ${FAQ_STATUSES.join(", ")}.`, "FAQ_INVALID");
    out.status = String(b.status);
  }
  if (b.source !== undefined) out.source = String(b.source).slice(0, 40);
  for (const k of ["confidence", "accuracy"] as const)
    if (b[k] !== undefined) out[k] = b[k] === null ? null : Math.min(1, Math.max(0, Number(b[k]) || 0));
  if (b.sources !== undefined) out.sources = Array.isArray(b.sources) ? b.sources.slice(0, 24) : [];
  if (b.liveFacts !== undefined) out.liveFacts = b.liveFacts;
  for (const k of ["expiresAt", "revalidateAt"] as const) {
    if (b[k] === undefined) continue;
    if (b[k] === null || b[k] === "") out[k] = null;
    else { const d = new Date(b[k] as string); if (Number.isNaN(+d)) throw new ClassifiedError(400, `${k} is not a valid date.`, "FAQ_INVALID"); out[k] = d; }
  }
  if (b.metadata && typeof b.metadata === "object") out.metadata = b.metadata;
  return out;
}

export const FaqStore = {
  async list(clientKey: string, q: { status?: string; search?: string; limit?: number } = {}) {
    let rows = (await listRows("faqEntry", memFaq, clientKey)).filter((r) => !r.deletedAt);
    if (q.status) rows = rows.filter((r) => r.status === q.status);
    if (q.search) {
      const s = q.search.toLowerCase();
      rows = rows.filter((r) => String(r.question).toLowerCase().includes(s) || String(r.answer).toLowerCase().includes(s));
    }
    return rows.slice(0, Math.min(500, Math.max(1, q.limit || 100)));
  },
  async get(clientKey: string, id: string) {
    const rows = await listRows("faqEntry", memFaq, clientKey);
    return rows.find((r) => String(r.id) === id && !r.deletedAt) || null;
  },
  async create(clientKey: string, input: FaqInput, actor: string, settings: AnsweringSettings, synonyms: SynonymMap = {}) {
    const data = sanitiseFaq(input, true, synonyms);
    const live: LiveFacts = data.liveFacts || detectLiveFacts(`${data.question} ${data.answer}`);
    const status = data.status || "approved"; // manual owner/portal entry is live unless told otherwise
    const now = new Date();
    return createRow("faqEntry", memFaq, {
      clientKey, language: "auto", source: "manual", repeatCount: 0,
      positiveFeedback: 0, negativeFeedback: 0, sources: [], metadata: {},
      ...data, status, liveFacts: live,
      expiresAt: data.expiresAt !== undefined ? data.expiresAt : status === "approved" ? ttlExpiry(settings) : null,
      revalidateAt: data.revalidateAt !== undefined ? data.revalidateAt : revalidateDue(settings, live),
      lastValidatedAt: now,
      approvedBy: status === "approved" ? actor : null,
      approvedAt: status === "approved" ? now : null,
      createdBy: actor,
    });
  },
  async update(clientKey: string, id: string, input: FaqInput, actor: string, settings: AnsweringSettings, synonyms: SynonymMap = {}) {
    const row = await FaqStore.get(clientKey, id);
    if (!row) return null;
    const data = sanitiseFaq(input, false, synonyms);
    if (data.answer !== undefined && data.liveFacts === undefined)
      data.liveFacts = detectLiveFacts(`${data.question || row.question} ${data.answer}`,
        ((row.liveFacts as LiveFacts | null)?.productRefs) || []);
    // Approving, or re-teaching an approved row with a new answer (the
    // unanswered answer-and-learn path), refreshes the approval/freshness
    // stamps so the new text is immediately reusable, never stale.
    const reteach = data.status === "approved" && row.status === "approved"
      && data.answer !== undefined && data.answer !== row.answer;
    if ((data.status === "approved" && row.status !== "approved") || reteach) {
      data.approvedBy = actor; data.approvedAt = new Date(); data.lastValidatedAt = new Date();
      if (data.expiresAt === undefined && (!row.expiresAt || +new Date(row.expiresAt) <= Date.now()))
        data.expiresAt = ttlExpiry(settings);
      if (data.revalidateAt === undefined)
        data.revalidateAt = revalidateDue(settings, (data.liveFacts || row.liveFacts) as LiveFacts | null);
    }
    return updateRow("faqEntry", memFaq, clientKey, id, data);
  },
  async remove(clientKey: string, id: string): Promise<boolean> {
    const row = await FaqStore.get(clientKey, id);
    if (!row) return false;
    return deleteRow("faqEntry", memFaq, clientKey, id);
  },
  /** Approve / reject / disable with freshness stamps. */
  async setStatus(clientKey: string, id: string, status: string, actor: string, settings: AnsweringSettings) {
    return FaqStore.update(clientKey, id, { status }, actor, settings);
  },
  /** Record a reuse (best-effort; never blocks the answer). */
  async noteUse(clientKey: string, row: any): Promise<void> {
    await updateRow("faqEntry", memFaq, clientKey, String(row.id),
      { useCount: (row.useCount || 0) + 1, lastUsedAt: new Date() }).catch(() => null);
  },
  /** Live revalidation passed: refresh validation timestamps only. */
  async noteValidated(clientKey: string, row: any, settings: AnsweringSettings) {
    const now = Date.now();
    return updateRow("faqEntry", memFaq, clientKey, String(row.id), {
      lastValidatedAt: new Date(now),
      revalidateAt: revalidateDue(settings, row.liveFacts as LiveFacts | null, now),
      liveFacts: row.liveFacts ? { ...(row.liveFacts as any), checkedAt: new Date(now).toISOString() } : row.liveFacts,
    });
  },
  /** Refresh a stale FAQ from a fresh pipeline answer (expiry/revalidate). */
  async refresh(clientKey: string, row: any, fresh: {
    answer: string; sources: unknown[]; confidence?: number; liveFacts: LiveFacts;
  }, settings: AnsweringSettings) {
    const now = Date.now();
    return updateRow("faqEntry", memFaq, clientKey, String(row.id), {
      answer: fresh.answer, sources: fresh.sources.slice(0, 24),
      confidence: fresh.confidence ?? row.confidence ?? null,
      liveFacts: { ...fresh.liveFacts, checkedAt: new Date(now).toISOString() },
      lastValidatedAt: new Date(now),
      expiresAt: ttlExpiry(settings, now),
      revalidateAt: revalidateDue(settings, fresh.liveFacts, now),
      metadata: { ...((row.metadata as any) || {}), refreshedAt: new Date(now).toISOString(), refreshCount: (((row.metadata as any)?.refreshCount as number) || 0) + 1 },
    });
  },
};

/* ── FAQ matching ────────────────────────────────────────────────────── */
export interface FaqMatch {
  entry: any; score: number; exact: boolean;
  staleReason: FaqStaleReason; fresh: boolean;
}
/**
 * Best approved FAQ for a question. Fresh entries win over stale ones;
 * a stale best match is still returned (fresh=false) so the caller can
 * re-run the pipeline and refresh it instead of reusing stale text.
 */
export async function matchFaq(
  clientKey: string, question: string, settings: AnsweringSettings, synonyms: SynonymMap = {},
): Promise<FaqMatch | null> {
  if (!settings.faqEnabled) return null;
  const rows = (await FaqStore.list(clientKey, { status: "approved", limit: 500 }));
  const norm = normalizeQuestion(question, synonyms);
  let best: FaqMatch | null = null;
  for (const entry of rows) {
    const exact = !!norm && norm === entry.normalizedQuestion;
    const score = exact ? 1 : settings.faqSemanticEnabled
      ? questionSimilarity(question, entry.question, synonyms) : 0;
    if (!exact && score < settings.faqMatchThreshold) continue;
    const staleReason = faqStaleReason(entry, settings);
    const cand: FaqMatch = { entry, score, exact, staleReason, fresh: staleReason === null };
    if (!best
      || (cand.fresh && !best.fresh)
      || (cand.fresh === best.fresh && cand.score > best.score)) best = cand;
  }
  return best;
}

/* ── learning log + promotion ────────────────────────────────────────── */
export interface PromotionStats {
  repeats: number; ageHours: number; avgConfidence: number; accuracy: number;
  positive: number; negative: number; firstSeenAt: string | null;
}
export interface PromotionVerdict { ready: boolean; promoted: boolean; reasons: string[]; stats: PromotionStats }

export async function learningLogs(clientKey: string, q: { status?: string; limit?: number } = {}) {
  let rows = await listRows("answerLearningLog", memLog, clientKey);
  if (q.status) rows = rows.filter((r) => r.status === q.status);
  return rows.slice(0, Math.min(500, Math.max(1, q.limit || 100)));
}

async function promotionStats(clientKey: string, normalized: string, faq: any): Promise<PromotionStats> {
  const logs = (await listRows("answerLearningLog", memLog, clientKey))
    .filter((l) => l.normalizedQuestion === normalized && l.status !== "faq_hit");
  const repeats = Math.max(logs.length, faq?.repeatCount || 0);
  const times = logs.map((l) => +new Date(l.createdAt)).filter(Boolean);
  if (faq?.createdAt) times.push(+new Date(faq.createdAt));
  const first = times.length ? Math.min(...times) : Date.now();
  const confs = logs.map((l) => l.confidence).filter((c) => typeof c === "number") as number[];
  const avgConfidence = confs.length ? confs.reduce((a, c) => a + c, 0) / confs.length
    : (typeof faq?.confidence === "number" ? faq.confidence : 0);
  const positive = logs.filter((l) => l.feedback === "positive").length + (faq?.positiveFeedback || 0);
  const negative = logs.filter((l) => l.feedback === "negative").length + (faq?.negativeFeedback || 0);
  const accuracy = positive + negative > 0 ? positive / (positive + negative) : avgConfidence;
  return {
    repeats, ageHours: Math.round(((Date.now() - first) / 3600_000) * 100) / 100,
    avgConfidence: Math.round(avgConfidence * 1000) / 1000,
    accuracy: Math.round(accuracy * 1000) / 1000,
    positive, negative, firstSeenAt: new Date(first).toISOString(),
  };
}
export function promotionReasons(stats: PromotionStats, settings: AnsweringSettings): string[] {
  const reasons: string[] = [];
  if (stats.repeats < settings.learningMinRepeats)
    reasons.push(`repeats ${stats.repeats}/${settings.learningMinRepeats}`);
  if (stats.ageHours < settings.learningMinAgeHours)
    reasons.push(`age ${stats.ageHours}h/${settings.learningMinAgeHours}h`);
  if (stats.avgConfidence < settings.learningMinConfidence)
    reasons.push(`confidence ${stats.avgConfidence}/${settings.learningMinConfidence}`);
  if (stats.accuracy < settings.learningMinAccuracy)
    reasons.push(`accuracy ${stats.accuracy}/${settings.learningMinAccuracy}`);
  return reasons;
}

/** Evaluate a candidate FAQ; auto-promote only when approval is OFF. */
export async function evaluatePromotion(
  clientKey: string, faq: any, settings: AnsweringSettings,
): Promise<PromotionVerdict> {
  const stats = await promotionStats(clientKey, faq.normalizedQuestion, faq);
  const reasons = promotionReasons(stats, settings);
  const ready = reasons.length === 0;
  let promoted = false;
  if (faq.status === "candidate") {
    const metadata = { ...((faq.metadata as any) || {}), promotionReady: ready, promotionReasons: reasons, promotionStats: stats };
    if (ready && !settings.learningApprovalRequired) {
      const now = new Date();
      await updateRow("faqEntry", memFaq, clientKey, String(faq.id), {
        status: "approved", approvedBy: "learning:auto", approvedAt: now,
        lastValidatedAt: now, expiresAt: ttlExpiry(settings),
        revalidateAt: revalidateDue(settings, faq.liveFacts as LiveFacts | null),
        confidence: stats.avgConfidence, accuracy: stats.accuracy, metadata,
      }).catch(() => null);
      promoted = true;
    } else {
      await updateRow("faqEntry", memFaq, clientKey, String(faq.id),
        { confidence: stats.avgConfidence, accuracy: stats.accuracy, metadata }).catch(() => null);
    }
  }
  return { ready, promoted, reasons, stats };
}

export interface RecordLearningInput {
  sessionId?: string; question: string; answer: string; intent?: string;
  language?: string; confidence: number; sources: unknown[]; queries: unknown[];
  liveFacts: LiveFacts; faqHitId?: string;
  /** Phase 6 analytics: log-only outcomes (clarify/none) — recorded for
   *  the quality funnel, never turned into a candidate FAQ. */
  logStatus?: "clarify" | "none";
  metadata?: Record<string, unknown>;
}
/**
 * Log one answered question and feed learning: a candidate FAQ is kept
 * per normalized question (latest answer wins), repeats counted, and
 * promotion evaluated against the settings thresholds.
 */
export async function recordLearning(
  clientKey: string, input: RecordLearningInput, settings: AnsweringSettings, synonyms: SynonymMap = {},
): Promise<{ log: any; faq: any | null; promotion: PromotionVerdict | null }> {
  const normalized = normalizeQuestion(input.question, synonyms);
  const log = await createRow("answerLearningLog", memLog, {
    clientKey, sessionId: input.sessionId || null,
    question: input.question.slice(0, 1000), normalizedQuestion: normalized,
    answer: input.answer.slice(0, 8000), intent: input.intent || null,
    language: input.language || null, confidence: input.confidence,
    sources: (input.sources || []).slice(0, 24), queries: (input.queries || []).slice(0, 12),
    faqEntryId: input.faqHitId || null,
    status: input.logStatus || (input.faqHitId ? "faq_hit" : "logged"),
    metadata: input.metadata || {},
  });
  if (input.logStatus || !settings.learningEnabled || input.faqHitId || !normalized)
    return { log, faq: null, promotion: null };
  const rows = await FaqStore.list(clientKey, { limit: 500 });
  let faq = rows.find((r) => r.normalizedQuestion === normalized
    && ["candidate", "approved"].includes(r.status)) || null;
  if (!faq) {
    faq = await createRow("faqEntry", memFaq, {
      clientKey, question: input.question.slice(0, 1000), normalizedQuestion: normalized,
      answer: input.answer.slice(0, 8000), language: input.language || "auto",
      status: "candidate", source: "learned", confidence: input.confidence,
      repeatCount: 1, positiveFeedback: 0, negativeFeedback: 0,
      sources: (input.sources || []).slice(0, 24),
      liveFacts: { ...input.liveFacts, checkedAt: new Date().toISOString() },
      expiresAt: null, revalidateAt: null, lastValidatedAt: new Date(),
      createdBy: "learning", metadata: {},
    });
  } else if (faq.status === "candidate") {
    faq = await updateRow("faqEntry", memFaq, clientKey, String(faq.id), {
      answer: input.answer.slice(0, 8000),
      repeatCount: (faq.repeatCount || 0) + 1,
      sources: (input.sources || []).slice(0, 24),
      liveFacts: { ...input.liveFacts, checkedAt: new Date().toISOString() },
      lastValidatedAt: new Date(),
    }) || faq;
  } else {
    // Approved FAQ exists but the pipeline ran (stale/live downgrade):
    // count the repeat; refresh is the pipeline's job.
    faq = await updateRow("faqEntry", memFaq, clientKey, String(faq.id),
      { repeatCount: (faq.repeatCount || 0) + 1 }) || faq;
  }
  await updateRow("answerLearningLog", memLog, clientKey, String(log.id),
    { faqEntryId: String(faq.id), status: faq.status === "approved" ? "promoted" : "candidate" }).catch(() => null);
  const promotion = faq.status === "candidate"
    ? await evaluatePromotion(clientKey, faq, settings) : null;
  if (promotion?.promoted)
    await updateRow("answerLearningLog", memLog, clientKey, String(log.id), { status: "promoted" }).catch(() => null);
  const freshFaq = await FaqStore.get(clientKey, String(faq.id));
  return { log: { ...log, faqEntryId: String(faq.id) }, faq: freshFaq || faq, promotion };
}

/* ── thumbs feedback → accuracy ──────────────────────────────────────── */
export async function applyFeedback(
  clientKey: string,
  input: { logId?: string; faqEntryId?: string; sessionId?: string; rating: string },
  settings: AnsweringSettings,
): Promise<{ log: any | null; faq: any | null; promotion: PromotionVerdict | null }> {
  const rating = ["up", "positive", "thumbs_up", "like"].includes(String(input.rating).toLowerCase())
    ? "positive"
    : ["down", "negative", "thumbs_down", "dislike"].includes(String(input.rating).toLowerCase())
      ? "negative" : null;
  if (!rating) throw new ClassifiedError(400, "rating must be up/down (or positive/negative).", "FEEDBACK_INVALID");
  const logs = await listRows("answerLearningLog", memLog, clientKey);
  let log = input.logId ? logs.find((l) => String(l.id) === input.logId) || null : null;
  if (!log && input.sessionId)
    log = logs.find((l) => l.sessionId === input.sessionId) || null; // latest first
  if (!log && !input.faqEntryId)
    throw new ClassifiedError(404, "No answered question found for this feedback (send logId from the chat reply, or sessionId).", "FEEDBACK_NOT_FOUND");
  const previous = log?.feedback as string | undefined;
  if (log) {
    log = await updateRow("answerLearningLog", memLog, clientKey, String(log.id),
      { feedback: rating, feedbackScore: rating === "positive" ? 1 : 0 }) || log;
  }
  const faqId = input.faqEntryId || log?.faqEntryId;
  let faq = faqId ? await FaqStore.get(clientKey, String(faqId)) : null;
  let promotion: PromotionVerdict | null = null;
  if (faq && previous !== rating) {
    const pos = Math.max(0, (faq.positiveFeedback || 0)
      + (rating === "positive" ? 1 : 0) - (previous === "positive" ? 1 : 0));
    const neg = Math.max(0, (faq.negativeFeedback || 0)
      + (rating === "negative" ? 1 : 0) - (previous === "negative" ? 1 : 0));
    const accuracy = pos + neg > 0 ? pos / (pos + neg) : faq.accuracy ?? null;
    faq = await updateRow("faqEntry", memFaq, clientKey, String(faq.id),
      { positiveFeedback: pos, negativeFeedback: neg, accuracy }) || faq;
    if (faq.status === "candidate") promotion = await evaluatePromotion(clientKey, faq, settings);
    faq = await FaqStore.get(clientKey, String(faq.id)) || faq;
  }
  return { log, faq, promotion };
}

/* ── synonym memory ──────────────────────────────────────────────────── */
export const DEFAULT_SYNONYMS: { term: string; canonical: string; language: string }[] = [
  { term: "dam", canonical: "price", language: "banglish" },
  { term: "daam", canonical: "price", language: "banglish" },
  { term: "ase", canonical: "available", language: "banglish" },
  { term: "ache", canonical: "available", language: "banglish" },
  { term: "nai", canonical: "unavailable", language: "banglish" },
  { term: "kinbo", canonical: "buy", language: "banglish" },
  { term: "kinte", canonical: "buy", language: "banglish" },
  { term: "ferot", canonical: "return", language: "banglish" },
  { term: "bodli", canonical: "exchange", language: "banglish" },
  { term: "chhar", canonical: "discount", language: "banglish" },
  { term: "দাম", canonical: "price", language: "bn" },
  { term: "আছে", canonical: "available", language: "bn" },
  { term: "নেই", canonical: "unavailable", language: "bn" },
  { term: "কিনবো", canonical: "buy", language: "bn" },
  { term: "ফেরত", canonical: "return", language: "bn" },
  { term: "বদলি", canonical: "exchange", language: "bn" },
  { term: "ছাড়", canonical: "discount", language: "bn" },
  { term: "ডেলিভারি", canonical: "delivery", language: "bn" },
];
async function ensureSeedSynonyms(clientKey: string): Promise<any[]> {
  const rows = (await listRows("synonymEntry", memSyn, clientKey)).filter((r) => !r.deletedAt);
  if (rows.length) return rows.filter((r) => r.term !== "__seeded__");
  const created: any[] = [];
  // Tombstone marker: deleting every synonym must not re-seed defaults.
  await createRow("synonymEntry", memSyn, {
    clientKey, term: "__seeded__", canonical: "__seeded__", language: "auto",
    status: "disabled", source: "seed", hits: 0, createdBy: "seed", metadata: {},
  }).catch(() => null);
  for (const s of DEFAULT_SYNONYMS) {
    created.push(await createRow("synonymEntry", memSyn, {
      clientKey, term: s.term, canonical: s.canonical, language: s.language,
      status: "approved", source: "seed", hits: 0, createdBy: "seed", metadata: {},
    }).catch(() => null));
  }
  return created.filter(Boolean);
}
export const SynonymStore = {
  async list(clientKey: string, q: {
    status?: string; search?: string; language?: string; source?: string; canonical?: string;
  } = {}) {
    let rows = (await ensureSeedSynonyms(clientKey)).filter((r) => r.term !== "__seeded__");
    if (q.status) rows = rows.filter((r) => r.status === q.status);
    if (q.language) rows = rows.filter((r) => (r.language || "auto") === q.language);
    if (q.source) rows = rows.filter((r) => (r.source || "manual") === q.source);
    if (q.canonical) rows = rows.filter((r) =>
      String(r.canonical).toLowerCase() === q.canonical!.toLowerCase());
    if (q.search) {
      const needle = q.search.toLowerCase();
      rows = rows.filter((r) => String(r.term).toLowerCase().includes(needle)
        || String(r.canonical).toLowerCase().includes(needle));
    }
    return rows.sort((a, b) => String(a.term).localeCompare(String(b.term)));
  },
  async approvedMap(clientKey: string): Promise<SynonymMap> {
    const rows = await SynonymStore.list(clientKey, { status: "approved" });
    const map: SynonymMap = {};
    for (const r of rows) map[String(r.term).toLowerCase()] = String(r.canonical).toLowerCase();
    return map;
  },
  async create(clientKey: string, input: { term?: string; canonical?: string; language?: string; status?: string; source?: string }, actor: string) {
    const term = String(input.term || "").trim().toLowerCase();
    const canonical = String(input.canonical || "").trim().toLowerCase();
    if (term.length < 1 || term.length > 60 || canonical.length < 1 || canonical.length > 60)
      throw new ClassifiedError(400, "term and canonical are required (max 60 characters each).", "SYNONYM_INVALID");
    if (term === canonical) throw new ClassifiedError(400, "term and canonical must differ.", "SYNONYM_INVALID");
    const status = input.status || "approved";
    if (!["approved", "candidate", "disabled", "rejected"].includes(status))
      throw new ClassifiedError(400, "status must be approved, candidate, disabled or rejected.", "SYNONYM_INVALID");
    const rows = await SynonymStore.list(clientKey);
    const existing = rows.find((r) => String(r.term).toLowerCase() === term
      && String(r.canonical).toLowerCase() === canonical);
    if (existing) {
      if (existing.status === status) return existing;
      return updateRow("synonymEntry", memSyn, clientKey, String(existing.id), { status });
    }
    return createRow("synonymEntry", memSyn, {
      clientKey, term, canonical,
      language: ["auto", "en", "bn", "banglish"].includes(String(input.language)) ? String(input.language) : "auto",
      status, source: String(input.source || "manual").slice(0, 40),
      hits: 0, createdBy: actor, metadata: {},
    });
  },
  async update(clientKey: string, id: string, input: { term?: string; canonical?: string; language?: string; status?: string }) {
    const rows = await SynonymStore.list(clientKey);
    const row = rows.find((r) => String(r.id) === id);
    if (!row) return null;
    const data: Record<string, any> = {};
    if (input.term !== undefined) data.term = String(input.term).trim().toLowerCase().slice(0, 60);
    if (input.canonical !== undefined) data.canonical = String(input.canonical).trim().toLowerCase().slice(0, 60);
    if (input.language !== undefined) data.language = String(input.language);
    if (input.status !== undefined) {
      if (!["approved", "candidate", "disabled", "rejected"].includes(String(input.status)))
        throw new ClassifiedError(400, "status must be approved, candidate, disabled or rejected.", "SYNONYM_INVALID");
      data.status = String(input.status);
    }
    if ((data.term || row.term) === (data.canonical || row.canonical))
      throw new ClassifiedError(400, "term and canonical must differ.", "SYNONYM_INVALID");
    return updateRow("synonymEntry", memSyn, clientKey, id, data);
  },
  async remove(clientKey: string, id: string): Promise<boolean> {
    const rows = await SynonymStore.list(clientKey);
    if (!rows.some((r) => String(r.id) === id)) return false;
    return deleteRow("synonymEntry", memSyn, clientKey, id);
  },
  /** Learned suggestions: stored as candidates, never auto-applied. */
  async suggest(clientKey: string, pairs: { term: string; canonical: string }[], source: string) {
    const out: any[] = [];
    for (const p of (pairs || []).slice(0, 8)) {
      const term = String(p?.term || "").trim().toLowerCase();
      const canonical = String(p?.canonical || "").trim().toLowerCase();
      if (!term || !canonical || term === canonical || term.length > 60 || canonical.length > 60) continue;
      const rows = await SynonymStore.list(clientKey);
      if (rows.some((r) => String(r.term).toLowerCase() === term
        && String(r.canonical).toLowerCase() === canonical)) continue;
      out.push(await SynonymStore.create(clientKey,
        { term, canonical, status: "candidate", source }, source));
    }
    return out;
  },
};
