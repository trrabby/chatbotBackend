/**
 * Phase 6 — answering quality loop (backend only, no licence keys).
 * The locked answering process is UNCHANGED; this module only measures
 * it and helps owner/portal fix what it gets wrong:
 *  - analytics: thumbs accuracy + confidence, unanswered funnel, FAQ
 *    candidate/approved counts, clarify rate, usage vs cap, own-key AI
 *    cost VISIBILITY (estimated calls/tokens per client; an estimated
 *    amount only when the caller supplies their own provider rates —
 *    never a fake bill, the client's own key is billed by their provider)
 *  - FAQ bulk approve/reject/disable + duplicate warnings (non-blocking)
 *  - synonym search/filter helpers (store-level filters in answering.store)
 *  - golden-set runner (50 seeded questions per business type) through
 *    the same runAnswering pipeline, skipLearning so a run never pollutes
 *    learning/FAQ; wrong answers -> FAQ/synonym/knowledge fix suggestions
 *    (suggestions only; applying one creates a CANDIDATE, never live data)
 */
import { randomUUID } from "node:crypto";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { getAnsweringSettings } from "./answering.settings";
import {
  FaqStore, SynonymStore, faqStaleReason, faqView, learningLogs, questionSimilarity,
  type SynonymMap,
} from "./answering.store";
import { runAnswering, type AnsweringResult } from "./answering.pipeline";
import { goldenCatalog, goldenSetFor, type GoldenQuestion } from "./golden-set";
import { normaliseBusinessType } from "../Presets/preset-lines";
import { LicenseService } from "../License/license.service";
import { monthlyUsed } from "../License/license.usage";
import { SettingsService } from "../Settings/settings.service";

const db = prisma as any;
const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try { return await fn(); } catch { return fallback; }
};
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const rate = (a: number, b: number): number | null => (b > 0 ? round3(a / b) : null);

/* ── raw rows (DB first, store/memory fallback) ──────────────────────── */
async function rowsOf(delegate: string, clientKey: string, take = 5000): Promise<any[]> {
  const d = db?.[delegate];
  if (d?.findMany) {
    const rows = await safe(() => d.findMany({
      where: { clientKey }, orderBy: { createdAt: "desc" }, take,
    }), null as any);
    if (Array.isArray(rows)) return rows.filter((r: any) => !r.deletedAt);
  }
  if (delegate === "answerLearningLog") return learningLogs(clientKey, { limit: 500 });
  if (delegate === "faqEntry") return FaqStore.list(clientKey, { limit: 500 });
  return [];
}
const inPeriod = (rows: any[], since: Date | null) =>
  since ? rows.filter((r) => r.createdAt && +new Date(r.createdAt) >= +since) : rows;

/* ── duplicate FAQ detection ─────────────────────────────────────────── */
export interface DuplicateWarning {
  faqId: string; question: string; status: string;
  similarity: number; exact: boolean; answerSimilarity: number;
  severity: "exact" | "high" | "similar";
  suggestion: string;
}
export function duplicateWarningsFor(
  row: any, all: any[], threshold = 0.82, synonyms: SynonymMap = {},
): DuplicateWarning[] {
  const out: DuplicateWarning[] = [];
  for (const other of all) {
    if (String(other.id) === String(row.id)) continue;
    const exact = !!row.normalizedQuestion
      && row.normalizedQuestion === other.normalizedQuestion;
    const similarity = exact ? 1
      : questionSimilarity(String(row.question || ""), String(other.question || ""), synonyms);
    if (!exact && similarity < threshold) continue;
    out.push({
      faqId: String(other.id), question: other.question, status: other.status,
      similarity, exact,
      answerSimilarity: questionSimilarity(String(row.answer || ""), String(other.answer || "")),
      severity: exact ? "exact" : similarity >= 0.92 ? "high" : "similar",
      suggestion: other.status === "approved" && row.status !== "approved"
        ? "An approved FAQ already covers this question — reject/disable this one or merge the answers."
        : "Merge into one FAQ or disable the older/duplicate entry so answers cannot diverge.",
    });
  }
  return out.sort((a, b) => b.similarity - a.similarity).slice(0, 10);
}
export async function faqDuplicates(clientKey: string, threshold = 0.82) {
  const t = Math.min(1, Math.max(0.5, Number(threshold) || 0.82));
  const [all, synonyms] = await Promise.all([
    FaqStore.list(clientKey, { limit: 500 }),
    SynonymStore.approvedMap(clientKey).catch(() => ({} as SynonymMap)),
  ]);
  const pairs: any[] = []; const seen = new Set<string>();
  for (const row of all) {
    for (const w of duplicateWarningsFor(row, all, t, synonyms)) {
      const key = [String(row.id), w.faqId].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({
        a: { id: String(row.id), question: row.question, status: row.status },
        b: { id: w.faqId, question: w.question, status: w.status },
        similarity: w.similarity, exact: w.exact,
        answerSimilarity: w.answerSimilarity, severity: w.severity,
        suggestion: w.suggestion,
      });
    }
  }
  pairs.sort((a, b) => b.similarity - a.similarity);
  return { threshold: t, total: pairs.length, pairs: pairs.slice(0, 200) };
}

/* ── FAQ bulk actions ────────────────────────────────────────────────── */
export const FAQ_BULK_ACTIONS = ["approve", "reject", "disable", "enable"] as const;
export async function bulkFaq(
  clientKey: string,
  input: { action?: string; ids?: unknown; where?: any },
  actor: string,
) {
  const action = String(input?.action || "").toLowerCase();
  if (!(FAQ_BULK_ACTIONS as readonly string[]).includes(action))
    throw new ClassifiedError(400,
      `action must be one of ${FAQ_BULK_ACTIONS.join(", ")}.`, "FAQ_BULK_INVALID");
  const status = action === "approve" || action === "enable" ? "approved"
    : action === "reject" ? "rejected" : "disabled";
  let ids: string[] = Array.isArray(input?.ids)
    ? [...new Set(input.ids.map((x: any) => String(x)).filter(Boolean))] : [];
  if (!ids.length && input?.where && typeof input.where === "object") {
    // Filter form, e.g. {status:"candidate", promotionReady:true} —
    // bounded to this client and to candidate/approved sources only.
    const from = String(input.where.status || "candidate");
    if (!["candidate", "approved", "disabled"].includes(from))
      throw new ClassifiedError(400, "where.status must be candidate, approved or disabled.", "FAQ_BULK_INVALID");
    let rows = await FaqStore.list(clientKey, { status: from, limit: 500 });
    if (input.where.promotionReady === true)
      rows = rows.filter((r: any) => r.metadata?.promotionReady);
    if (input.where.search)
      rows = rows.filter((r: any) => String(r.question).toLowerCase()
        .includes(String(input.where.search).toLowerCase()));
    ids = rows.map((r: any) => String(r.id));
  }
  if (!ids.length && input?.where && typeof input.where === "object")
    return { action, status, requested: 0, updated: 0, failed: 0, results: [] };
  if (!ids.length)
    throw new ClassifiedError(400, "ids[] (or where{status}) is required.", "FAQ_BULK_INVALID");
  if (ids.length > 100)
    throw new ClassifiedError(400, "Bulk action is limited to 100 FAQ entries at a time.", "FAQ_BULK_INVALID");
  const settings = await getAnsweringSettings(clientKey);
  const results: any[] = [];
  for (const id of ids) {
    const row = await FaqStore.setStatus(clientKey, id, status, actor, settings)
      .catch(() => null);
    results.push(row
      ? { id, ok: true, status: row.status, faq: faqView(row, settings) }
      : { id, ok: false, error: "FAQ entry not found for this client." });
  }
  return {
    action, status, requested: ids.length,
    updated: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  };
}

/* ── own-key cost visibility (estimate only, no fake billing) ────────── */
const estTokens = (text: string) => Math.max(0, Math.ceil(String(text || "").length / 4));
function estimateAiUse(logs: any[]) {
  // Pipeline shape: faq_hit = 0 AI calls; answer = extraction + compose;
  // clarify = extraction + clarify compose; none = extraction only.
  // Token estimate from stored Q/A/queries text (~4 chars/token).
  let calls = 0, tokensIn = 0, tokensOut = 0;
  const byKind: Record<string, number> = {};
  for (const l of logs) {
    const kind = l.status === "faq_hit" ? "faq"
      : l.status === "clarify" ? "clarify"
      : l.status === "none" ? "none" : "answer";
    byKind[kind] = (byKind[kind] || 0) + 1;
    const c = kind === "faq" ? 0 : kind === "none" ? 1 : 2;
    calls += c;
    if (c) {
      tokensIn += estTokens(l.question)
        + estTokens((Array.isArray(l.queries) ? l.queries : []).join(" "))
        + estTokens((Array.isArray(l.sources) ? l.sources : [])
          .map((s: any) => s?.title || "").join(" "));
      tokensOut += estTokens(l.answer);
    }
  }
  return { estimatedAiCalls: calls, estimatedTokensIn: tokensIn,
    estimatedTokensOut: tokensOut, byKind };
}
async function aiKeyVisibility(clientKey: string, clientRow: any) {
  const settingRows: any[] = await safe(() => db.chatbotSetting.findMany({
    where: { key: "chatbot_ai_api_key" },
  }), []);
  const has = (scope: string) => settingRows.some((r) =>
    String(r.clientKey || "") === scope && String(r.value || "").trim().length > 0);
  const overrideKey = String(
    clientRow?.config?.settings?.chatbot_ai_api_key || "").trim();
  const ownKey = has(clientKey) || overrideKey.length > 0;
  const platformKey = has("platform") || has("default")
    || String(process.env.AI_API_KEY || "").trim().length > 0;
  const ai = await safe(() => SettingsService.getAiConfig(clientKey),
    { provider: "", model: "", apiKey: "" } as any);
  return {
    provider: ai.provider || null, model: ai.model || null,
    keySource: ownKey ? "client-own" : platformKey ? "platform" : "none",
    ownKeyConfigured: ownKey,
    note: ownKey
      ? "This client uses its own AI key — the provider bills the client directly. Figures below are usage estimates for visibility, not a bill from us."
      : "No client-own AI key is set (platform key or none). Figures below are usage estimates for visibility, not a bill.",
  };
}

/* ── analytics ───────────────────────────────────────────────────────── */
export interface AnalyticsOptions {
  days?: number; // 0 = all time
  inputRatePer1M?: number; outputRatePer1M?: number; currency?: string;
}
export async function answeringAnalytics(clientKey: string, opts: AnalyticsOptions = {}) {
  const days = opts.days === undefined ? 30
    : Math.min(365, Math.max(0, Math.trunc(Number(opts.days) || 0)));
  const since = days > 0 ? new Date(Date.now() - days * 86400_000) : null;
  const settings = await getAnsweringSettings(clientKey);
  const [allLogs, allFaq, synonyms, allUnanswered, clientRow] = await Promise.all([
    rowsOf("answerLearningLog", clientKey),
    rowsOf("faqEntry", clientKey),
    SynonymStore.list(clientKey).catch(() => [] as any[]),
    rowsOf("unansweredQuestion", clientKey),
    safe<any>(() => db.clientConfig.findUnique({ where: { clientKey } }), null),
  ]);
  const logs = inPeriod(allLogs, since);
  const unanswered = inPeriod(allUnanswered, since);

  const pos = logs.filter((l) => l.feedback === "positive").length;
  const neg = logs.filter((l) => l.feedback === "negative").length;
  const confs = logs.map((l) => l.confidence).filter((c) => typeof c === "number") as number[];
  const avgConfidence = confs.length
    ? round3(confs.reduce((a, c) => a + c, 0) / confs.length) : null;
  const buckets = { "0-0.35": 0, "0.35-0.6": 0, "0.6-0.82": 0, "0.82-1": 0 };
  for (const c of confs) {
    if (c < 0.35) buckets["0-0.35"]++;
    else if (c < 0.6) buckets["0.35-0.6"]++;
    else if (c < 0.82) buckets["0.6-0.82"]++;
    else buckets["0.82-1"]++;
  }
  const kindOf = (l: any) => l.status === "faq_hit" ? "faq"
    : l.status === "clarify" ? "clarify" : l.status === "none" ? "none" : "answer";
  const byKind: Record<string, number> = {};
  for (const l of logs) byKind[kindOf(l)] = (byKind[kindOf(l)] || 0) + 1;
  const answered = (byKind.faq || 0) + (byKind.answer || 0);
  const clarify = byKind.clarify || 0;
  const none = byKind.none || 0;

  const faqByStatus: Record<string, number> = {};
  for (const r of allFaq) faqByStatus[r.status] = (faqByStatus[r.status] || 0) + 1;
  const dup = await faqDuplicates(clientKey).catch(() => ({ total: 0, pairs: [] as any[] }));
  const synByStatus: Record<string, number> = {};
  for (const r of synonyms) synByStatus[r.status] = (synByStatus[r.status] || 0) + 1;

  const unByStatus: Record<string, number> = {};
  let unOccurrences = 0;
  for (const r of unanswered) {
    const s = r.status || (r.resolved ? "resolved" : "open");
    unByStatus[s] = (unByStatus[s] || 0) + 1;
    unOccurrences += Number(r.occurrenceCount) || 1;
  }
  const topUnanswered = [...unanswered]
    .sort((a, b) => (Number(b.occurrenceCount) || 1) - (Number(a.occurrenceCount) || 1))
    .slice(0, 10)
    .map((r) => ({ id: String(r.id), question: r.question, intent: r.intent || null,
      status: r.status || (r.resolved ? "resolved" : "open"),
      occurrenceCount: Number(r.occurrenceCount) || 1,
      lastSeenAt: r.lastSeenAt ? new Date(r.lastSeenAt).toISOString() : null }));

  // Daily trend (<= 30 buckets ending today).
  const trendDays = days === 0 ? 30 : Math.min(days, 30);
  const trend: any[] = [];
  for (let i = trendDays - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400_000);
    const key = d.toISOString().slice(0, 10);
    const dayLogs = logs.filter((l) => String(l.createdAt || "").slice(0, 10) === key
      || (l.createdAt && new Date(l.createdAt).toISOString().slice(0, 10) === key));
    const dc = dayLogs.map((l) => l.confidence).filter((c) => typeof c === "number") as number[];
    trend.push({ date: key, total: dayLogs.length,
      answered: dayLogs.filter((l) => ["faq", "answer"].includes(kindOf(l))).length,
      clarify: dayLogs.filter((l) => kindOf(l) === "clarify").length,
      positive: dayLogs.filter((l) => l.feedback === "positive").length,
      negative: dayLogs.filter((l) => l.feedback === "negative").length,
      avgConfidence: dc.length ? round3(dc.reduce((a, c) => a + c, 0) / dc.length) : null });
  }

  const [used, cap, usageDaily] = await Promise.all([
    monthlyUsed(clientKey).catch(() => 0),
    LicenseService.getMessageCap(clientKey).catch(() => null),
    safe(() => db.usageDaily.findMany({ where: { clientKey, channel: "all" },
      orderBy: { day: "desc" }, take: 366 }), [] as any[]),
  ]);
  const rollupRows = inPeriod(
    (usageDaily || []).map((r: any) => ({ ...r, createdAt: r.day })), since);
  const rollup = (f: string) => rollupRows.reduce((a: number, r: any) => a + (Number(r[f]) || 0), 0);
  const estimate = estimateAiUse(logs);
  const keyVis = await aiKeyVisibility(clientKey, clientRow);
  const hasRates = Number(opts.inputRatePer1M) > 0 || Number(opts.outputRatePer1M) > 0;
  const estimatedCost = hasRates ? {
    amount: Math.round(((estimate.estimatedTokensIn / 1e6) * (Number(opts.inputRatePer1M) || 0)
      + (estimate.estimatedTokensOut / 1e6) * (Number(opts.outputRatePer1M) || 0)) * 10000) / 10000,
    currency: String(opts.currency || "USD").slice(0, 8),
    inputRatePer1M: Number(opts.inputRatePer1M) || 0,
    outputRatePer1M: Number(opts.outputRatePer1M) || 0,
    basis: "caller-supplied provider rates x estimated tokens",
  } : null;

  return {
    clientKey,
    businessType: normaliseBusinessType(clientRow?.businessType || clientRow?.config?.businessType),
    period: { days, since: since ? since.toISOString() : null,
      generatedAt: new Date().toISOString() },
    accuracy: {
      thumbsUp: pos, thumbsDown: neg, feedbackTotal: pos + neg,
      thumbsAccuracy: rate(pos, pos + neg),
      feedbackCoverage: rate(pos + neg, logs.length),
      avgConfidence, confidenceSample: confs.length,
      confidenceBuckets: buckets,
      lowConfidence: confs.filter((c) => c < settings.clarifyThreshold).length,
      clarifyThreshold: settings.clarifyThreshold,
      note: "thumbsAccuracy is null until customers rate answers; avgConfidence is the pipeline match confidence, not measured correctness.",
    },
    funnel: {
      asked: logs.length, answered, faqHits: byKind.faq || 0,
      pipelineAnswers: byKind.answer || 0, clarify, none,
      answerRate: rate(answered, logs.length),
      faqHitRate: rate(byKind.faq || 0, logs.length),
      clarifyRate: rate(clarify, logs.length),
      noneRate: rate(none, logs.length),
      feedbackGiven: pos + neg, positive: pos, negative: neg,
      unanswered: { total: unanswered.length, occurrences: unOccurrences,
        byStatus: unByStatus, open: unByStatus.open || 0,
        resolved: unByStatus.resolved || 0, ignored: unByStatus.ignored || 0,
        resolutionRate: rate((unByStatus.resolved || 0) + (unByStatus.ignored || 0),
          unanswered.length),
        top: topUnanswered },
      definitions: "asked/answered/clarify/none count learning-log rows in period (clarify+none logging starts Phase 6, older clarifies were not recorded). unanswered counts UnansweredQuestion rows separately — a none answer can appear in both.",
    },
    clarify: { count: clarify, rate: rate(clarify, logs.length),
      threshold: settings.clarifyThreshold, enabled: settings.clarifyEnabled },
    faq: {
      total: allFaq.length, byStatus: faqByStatus,
      candidates: faqByStatus.candidate || 0,
      approved: faqByStatus.approved || 0,
      disabled: faqByStatus.disabled || 0,
      rejected: faqByStatus.rejected || 0,
      candidatesReady: allFaq.filter((r) => r.status === "candidate"
        && r.metadata?.promotionReady).length,
      stale: allFaq.filter((r) => r.status === "approved"
        && faqStaleReason(r, settings)).length,
      expired: allFaq.filter((r) => r.expiresAt
        && +new Date(r.expiresAt) <= Date.now()).length,
      duplicatePairs: dup.total,
      totalUses: allFaq.reduce((a, r) => a + (Number(r.useCount) || 0), 0),
    },
    synonyms: { total: synonyms.length, byStatus: synByStatus,
      candidates: synByStatus.candidate || 0, approved: synByStatus.approved || 0 },
    usage: {
      messagesThisMonth: used, monthlyMessageCap: cap,
      remaining: cap === null ? null : Math.max(0, cap - used),
      capUsedPercent: cap ? round3((used / cap) * 100) : null,
      periodRollup: { messages: rollup("messages"), aiCalls: rollup("aiCalls"),
        tokensIn: rollup("tokensIn"), tokensOut: rollup("tokensOut"),
        imageSearches: rollup("imageSearches"), leads: rollup("leads"),
        orders: rollup("orders"),
        note: "Recorded usage_daily rollups (channel=all). aiCalls/tokens are recorded only where a writer meters them; see costVisibility for the answering estimate." },
    },
    costVisibility: {
      ...keyVis, ...estimate,
      isEstimate: true, billedByUs: false, estimatedCost,
      note: estimatedCost
        ? `${keyVis.note} Estimated amount uses your supplied rates only.`
        : `${keyVis.note} No amount is shown without your provider rates (pass inputRatePer1M/outputRatePer1M).`,
    },
    trend,
  };
}

/** Owner cross-client summary: one row per client (cost visibility). */
export async function ownerQualityOverview(opts: AnalyticsOptions = {}) {
  const clients: any[] = await safe(() => db.clientConfig.findMany({
    where: { deletedAt: null }, orderBy: { createdAt: "asc" }, take: 200,
  }), []);
  const rows: any[] = [];
  for (const c of clients) {
    const a = await answeringAnalytics(String(c.clientKey), opts).catch(() => null);
    if (!a) continue;
    rows.push({ clientKey: a.clientKey, clientId: String(c.id),
      businessType: a.businessType, asked: a.funnel.asked,
      answerRate: a.funnel.answerRate, clarifyRate: a.funnel.clarifyRate,
      thumbsAccuracy: a.accuracy.thumbsAccuracy,
      avgConfidence: a.accuracy.avgConfidence,
      faqCandidates: a.faq.candidates, faqApproved: a.faq.approved,
      unansweredOpen: a.funnel.unanswered.open,
      messagesThisMonth: a.usage.messagesThisMonth,
      monthlyMessageCap: a.usage.monthlyMessageCap,
      keySource: a.costVisibility.keySource,
      provider: a.costVisibility.provider, model: a.costVisibility.model,
      estimatedAiCalls: a.costVisibility.estimatedAiCalls,
      estimatedTokensIn: a.costVisibility.estimatedTokensIn,
      estimatedTokensOut: a.costVisibility.estimatedTokensOut,
      estimatedCost: a.costVisibility.estimatedCost });
  }
  return { period: { days: opts.days ?? 30 }, clients: rows,
    totals: { clients: rows.length,
      asked: rows.reduce((a, r) => a + r.asked, 0),
      estimatedAiCalls: rows.reduce((a, r) => a + r.estimatedAiCalls, 0),
      estimatedTokensIn: rows.reduce((a, r) => a + r.estimatedTokensIn, 0),
      estimatedTokensOut: rows.reduce((a, r) => a + r.estimatedTokensOut, 0) },
    note: "Per-client estimated AI usage for own-key cost visibility. Not billing; each client's provider bills their own key." };
}

/* ── golden-set runner ───────────────────────────────────────────────── */
export interface GoldenFixSuggestion {
  type: "faq" | "synonym" | "knowledge";
  topic: string; question: string; reason: string;
  payload: Record<string, unknown>;
}
export interface GoldenResultRow {
  id: string; topic: string; language: string; question: string;
  expected: GoldenQuestion["expected"];
  kind: string; reply: string; confidence: number;
  citations: { kind: string; title: string; score: number }[];
  passed: boolean; score: number; failures: string[];
  suggestions: GoldenFixSuggestion[];
}
const COMMON = new Set(("what is the a an how do does can i you your my me to of for and or "
  + "koto ki kivabe ache parbo chai lagbe bolun apnader apnara").split(" "));
export function fixSuggestionsFor(
  q: GoldenQuestion, row: { kind: string; reply: string; failures: string[] },
  approvedSynonyms: SynonymMap = {},
): GoldenFixSuggestion[] {
  const out: GoldenFixSuggestion[] = [];
  const reason = row.failures.join("; ") || "golden expectation not met";
  out.push({ type: "faq", topic: q.topic, question: q.question, reason,
    payload: { question: q.question, answer: "", status: "candidate",
      source: "golden-set", needsAnswer: true,
      hint: `Write the correct answer (expected topic keywords: ${q.expected.mustContainAny.join(", ")}), then approve the candidate.` } });
  out.push({ type: "knowledge", topic: q.topic, question: q.question, reason,
    payload: { title: q.topic, needsContent: true,
      hint: `Add/refresh saved knowledge about "${q.topic}" so the pipeline can ground this answer (keywords: ${q.expected.mustContainAny.join(", ")}).` } });
  // Synonym: an unknown customer word in the question -> expected keyword.
  const canonical = q.expected.mustContainAny.find((k) => /^[a-z][a-z-]*$/i.test(k));
  const unknown = q.question.toLowerCase().replace(/[?.,!।]/g, " ").split(/\s+/)
    .filter((w) => w.length >= 4 && !COMMON.has(w) && !(w in approvedSynonyms)
      && !q.expected.mustContainAny.some((k) => k.toLowerCase() === w));
  if (canonical && unknown.length && q.language === "bn")
    out.push({ type: "synonym", topic: q.topic, question: q.question, reason,
      payload: { term: unknown[0], canonical: canonical.toLowerCase(),
        status: "candidate", source: "golden-set",
        hint: "Review: only approve if the customer word really means the canonical word." } });
  return out;
}
export function evaluateGolden(
  q: GoldenQuestion, res: Pick<AnsweringResult, "kind" | "reply" | "confidence" | "citations">,
  approvedSynonyms: SynonymMap = {},
): GoldenResultRow {
  const failures: string[] = [];
  const kindOk = (q.expected.kinds as string[]).includes(res.kind);
  if (!kindOk) failures.push(`expected kind ${q.expected.kinds.join("|")}, got ${res.kind}`);
  const hay = `${res.reply || ""} ${(res.citations || []).map((c) => c.title).join(" ")}`.toLowerCase();
  const keywordOk = q.expected.mustContainAny.some((k) => hay.includes(k.toLowerCase()));
  if (!keywordOk) failures.push(
    `reply/citations contain none of: ${q.expected.mustContainAny.join(", ")}`);
  const bad = q.expected.mustNotContain.find((k) => hay.includes(k.toLowerCase()));
  if (bad) failures.push(`reply contains forbidden phrase: ${bad}`);
  const passed = kindOk && keywordOk && !bad;
  const row: GoldenResultRow = {
    id: q.id, topic: q.topic, language: q.language, question: q.question,
    expected: q.expected, kind: res.kind,
    reply: String(res.reply || "").slice(0, 1000),
    confidence: res.confidence ?? 0,
    citations: (res.citations || []).map((c) => ({ kind: c.kind, title: c.title, score: c.score })),
    passed, score: (kindOk ? 0.5 : 0) + (keywordOk && !bad ? 0.5 : 0),
    failures, suggestions: [],
  };
  if (!passed) row.suggestions = fixSuggestionsFor(q, row, approvedSynonyms);
  return row;
}

const memRuns = new Map<string, any[]>();
async function saveRun(clientKey: string, report: any, actor: string): Promise<any> {
  const row = { id: randomUUID(), clientKey, businessType: report.businessType,
    total: report.total, passed: report.passed, failed: report.failed,
    accuracy: report.accuracy, report, createdBy: actor,
    createdAt: new Date(), updatedAt: new Date() };
  const d = db?.goldenSetRun;
  if (d?.create) {
    const saved = await safe(() => d.create({ data: row }), null);
    if (saved) return saved;
  }
  if (!memRuns.has(clientKey)) memRuns.set(clientKey, []);
  memRuns.get(clientKey)!.unshift(row);
  return row;
}
export async function listGoldenRuns(clientKey: string, limit = 20) {
  const d = db?.goldenSetRun;
  let rows: any[] = [];
  if (d?.findMany)
    rows = await safe(() => d.findMany({ where: { clientKey },
      orderBy: { createdAt: "desc" }, take: Math.min(100, Math.max(1, limit)) }), []);
  if (!rows.length) rows = (memRuns.get(clientKey) || []).slice(0, limit);
  return rows.map((r) => ({ id: String(r.id), clientKey: r.clientKey,
    businessType: r.businessType, total: r.total, passed: r.passed,
    failed: r.failed, accuracy: r.accuracy, createdBy: r.createdBy || null,
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null }));
}
export async function getGoldenRun(clientKey: string, id: string) {
  const d = db?.goldenSetRun;
  let row: any = null;
  if (d?.findFirst)
    row = await safe(() => d.findFirst({ where: { id, clientKey } }), null);
  if (!row) row = (memRuns.get(clientKey) || []).find((r) => String(r.id) === id) || null;
  if (!row) return null;
  return { id: String(row.id), clientKey: row.clientKey,
    businessType: row.businessType, total: row.total, passed: row.passed,
    failed: row.failed, accuracy: row.accuracy,
    createdBy: row.createdBy || null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    report: row.report };
}

export type GoldenAnswerFn = (q: GoldenQuestion) => Promise<
  Pick<AnsweringResult, "kind" | "reply" | "confidence" | "citations">>;
export async function runGoldenSet(
  clientKey: string,
  input: { businessType?: unknown; limit?: number; questions?: unknown } = {},
  actor = "owner",
  answerFn?: GoldenAnswerFn,
) {
  const clientRow = await safe<any>(() => db.clientConfig.findUnique({ where: { clientKey } }), null);
  const type = normaliseBusinessType(input.businessType
    || clientRow?.businessType || clientRow?.config?.businessType);
  let questions = goldenSetFor(type);
  if (Array.isArray(input.questions) && input.questions.length) {
    // Caller-supplied golden questions (same expectation shape).
    questions = input.questions.slice(0, 50).map((raw: any, i: number) => {
      const question = String(raw?.question || "").trim();
      if (question.length < 2)
        throw new ClassifiedError(400, `questions[${i}].question is required.`, "GOLDEN_INVALID");
      const kw = Array.isArray(raw?.mustContainAny) ? raw.mustContainAny.map(String)
        : Array.isArray(raw?.expected?.mustContainAny) ? raw.expected.mustContainAny.map(String) : [];
      return { id: String(raw?.id || `custom:${i}`), businessType: type,
        topic: String(raw?.topic || "custom"), language: raw?.language === "bn" ? "bn" : "en",
        question, expected: { kinds: ["faq", "answer"] as ("faq" | "answer")[],
          mustContainAny: kw, mustNotContain: [] } } as GoldenQuestion;
    });
  }
  const limit = Math.min(questions.length,
    Math.max(1, Math.trunc(Number(input.limit) || questions.length)));
  questions = questions.slice(0, limit);
  const synonyms = await SynonymStore.approvedMap(clientKey).catch(() => ({} as SynonymMap));
  const answer: GoldenAnswerFn = answerFn || (async (q) => runAnswering({
    clientKey, message: q.question, lang: q.language === "bn" ? "bn" : "en",
    intent: "golden-set", skipLearning: true, // a test run never learns
  }));
  const results: GoldenResultRow[] = new Array(questions.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < questions.length) {
      const i = cursor++;
      const q = questions[i];
      const res = await answer(q).catch((e: any) => ({
        kind: "none" as const, reply: "", confidence: 0, citations: [],
        error: String(e?.message || e),
      }));
      results[i] = evaluateGolden(q, res as any, synonyms);
    }
  };
  await Promise.all([worker(), worker(), worker()]); // bounded concurrency
  const passed = results.filter((r) => r.passed).length;
  const byTopic: Record<string, { total: number; passed: number }> = {};
  for (const r of results) {
    byTopic[r.topic] = byTopic[r.topic] || { total: 0, passed: 0 };
    byTopic[r.topic].total++; if (r.passed) byTopic[r.topic].passed++;
  }
  const suggestions = results.flatMap((r) => r.suggestions);
  const report = {
    clientKey, businessType: type, total: results.length, passed,
    failed: results.length - passed,
    accuracy: results.length ? round3(passed / results.length) : null,
    avgScore: results.length
      ? round3(results.reduce((a, r) => a + r.score, 0) / results.length) : null,
    avgConfidence: results.length
      ? round3(results.reduce((a, r) => a + (r.confidence || 0), 0) / results.length) : null,
    byTopic, results, suggestions,
    suggestionCounts: {
      faq: suggestions.filter((s) => s.type === "faq").length,
      synonym: suggestions.filter((s) => s.type === "synonym").length,
      knowledge: suggestions.filter((s) => s.type === "knowledge").length,
    },
    note: "Run through the locked answering pipeline with learning skipped. Wrong answers produce fix suggestions only — nothing is auto-applied or auto-approved.",
    ranAt: new Date().toISOString(),
  };
  const saved = await saveRun(clientKey, report, actor);
  return { runId: String(saved.id), ...report };
}

/** Apply reviewed fix suggestions: creates CANDIDATES only. */
export async function applyFixSuggestions(
  clientKey: string, input: { suggestions?: unknown }, actor: string,
) {
  const list = Array.isArray(input?.suggestions) ? input.suggestions : [];
  if (!list.length || list.length > 100)
    throw new ClassifiedError(400, "suggestions[] (1–100) is required.", "GOLDEN_INVALID");
  const settings = await getAnsweringSettings(clientKey);
  const synonyms = await SynonymStore.approvedMap(clientKey).catch(() => ({} as SynonymMap));
  const results: any[] = [];
  for (const raw of list as any[]) {
    const type = String(raw?.type || "");
    const payload = (raw?.payload && typeof raw.payload === "object") ? raw.payload : raw;
    try {
      if (type === "faq") {
        const answer = String(payload.answer || raw?.answer || "").trim();
        if (!answer) {
          results.push({ type, ok: false,
            error: "FAQ suggestion needs a written answer before it can be saved as a candidate." });
          continue;
        }
        const row = await FaqStore.create(clientKey,
          { question: String(payload.question || raw?.question || ""), answer,
            status: "candidate", source: "golden-set" }, actor, settings, synonyms);
        results.push({ type, ok: true, faq: faqView(row, settings) });
      } else if (type === "synonym") {
        const row = await SynonymStore.create(clientKey,
          { term: payload.term, canonical: payload.canonical,
            status: "candidate", source: "golden-set" }, actor);
        results.push({ type, ok: true, synonym: { id: String(row.id),
          term: row.term, canonical: row.canonical, status: row.status } });
      } else if (type === "knowledge") {
        results.push({ type, ok: false,
          error: "Knowledge suggestions are guidance only — add the content in Memory, then re-run the golden set." });
      } else {
        results.push({ type, ok: false, error: `Unknown suggestion type: ${type || "(missing)"}` });
      }
    } catch (e: any) {
      results.push({ type, ok: false, error: String(e?.message || e) });
    }
  }
  return { requested: list.length, applied: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length, results };
}

export { goldenCatalog, goldenSetFor };
