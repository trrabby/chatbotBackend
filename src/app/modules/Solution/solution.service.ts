import { aiChat } from "../Ai/ai.client";
import { config } from "../../../config";
import { shopConfig } from "../../../config/shop.config";
import { ProductIndexService } from "../ProductIndex/productindex.service";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { ShopProduct } from "../ShopConnector/shopconnector.types";
import { isHealthProblem } from "../Chat/chat.intent";
/**
 * V4.9 — PROBLEM → SOLUTION matching. A customer who tells a story
 * ("I have low testosterone — do you have any solution?") uses NONE of
 * the product's own words, so keyword search cannot find the product
 * that exists precisely for that problem. This module instead:
 *   1. reads the shop's WHOLE visible catalogue with FULL evidence
 *      (name, short + full description, tags, attributes, category,
 *      brand, rating — ShopConnectorService.getCatalogueSnapshot);
 *   2. lets the AI pick the genuinely related products from that
 *      evidence and say WHY each may help (strict JSON out, ids
 *      validated against the snapshot — the AI can never name a product
 *      the shop did not return);
 *   3. with no AI configured, falls back to a lexical overlap match over
 *      the same evidence — still grounded, honestly worded as closest
 *      matches by the caller.
 * It never diagnoses, never promises a cure, and never forces a match:
 * an explicit empty selection is a real "no match" answer.
 *
 * V5.0 — the retrieval layer changed, nothing else did. The V4.9
 * snapshot capped at ~100 products in the AI's context; now the
 * ProductIndex (per-shop knowledge index: enriched product documents +
 * embeddings, synced from the whole catalogue with NO cap) ranks every
 * product against the problem and hands the top ~30 candidates —
 * hybrid-merged with the shop's keyword-search hits — to the SAME AI
 * judging and answer composition. When the index has no entries yet
 * (first run, sync failed), the V4.9 snapshot path below still runs, so
 * behaviour never regresses. Grounding rule kept and strengthened: the
 * index stores NO price/stock, and every chosen match is re-fetched
 * LIVE from the shop before the answer is composed.
 */
export interface SolutionMatch { product: ShopProduct; why: string }
export type SolutionResult =
  | { kind: "matches"; matches: SolutionMatch[]; viaAi: boolean; catalogueSize: number; health?: boolean }
  | { kind: "none"; catalogueSize: number; health?: boolean }
  | { kind: "unavailable" }
  | { kind: "empty" };

const stripHtml = (s?: string): string => (s || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
/** One product's evidence block for the matching prompt. Every line is
 *  the shop's own data — the matcher may only reason over what is here. */
export function productEvidence(p: ShopProduct, money: (n?: number) => string): string {
  const lines: string[] = [`[pid: ${p.id}] ${p.name}`];
  const meta: string[] = [];
  if (p.category) meta.push(`Category: ${p.category}`);
  if (p.brand) meta.push(`Brand: ${p.brand}`);
  if (p.tags?.length) meta.push(`Tags: ${p.tags.slice(0, 10).join(", ")}`);
  if (meta.length) lines.push(meta.join(" | "));
  const short = stripHtml(p.shortDescription);
  if (short) lines.push(`Short description: ${short.slice(0, 220)}`);
  const desc = stripHtml(p.description);
  if (desc && desc !== short) lines.push(`Description: ${desc.slice(0, 420)}`);
  if (p.attributes?.length) lines.push(`Attributes: ${p.attributes.slice(0, 8).map(a => `${a.name}: ${a.value}`).join("; ").slice(0, 300)}`);
  if (p.rating !== undefined) lines.push(`Rating: ${p.rating}/5${p.reviewCount ? ` from ${p.reviewCount} reviews` : ""}`);
  lines.push(`Price: ${p.price !== undefined ? money(p.price) : "ask in shop"}${p.stock !== undefined ? ` | Stock: ${p.stock > 0 ? `${p.stock} available (in stock)` : "out of stock"}` : ""}`);
  return lines.join("\n");
}
const STOPWORDS = new Set("the a an and or of for to in on with my i have has had is are was were do does did you your yours me it its this that these those any anything something some please tell about what which who when where why how can could should would shall will just really very much many been being am be been get got getting feel feels feeling suffer suffering problem problems issue issues solution solutions remedy help helps need needs want wants looking search find show give take using use used like low high".split(" "));
export const problemTokens = (problem: string): string[] =>
  [...new Set(problem.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).map(t => t.trim()).filter(t => t.length >= 3 && !STOPWORDS.has(t)))];
/** Lexical overlap score of one product's evidence against the problem
 *  tokens. Used to pre-rank the facts the AI sees (large catalogues) and
 *  as the no-AI fallback matcher. Pure. */
export function lexicalScore(problem: string, p: ShopProduct): number {
  const tokens = problemTokens(problem);
  if (!tokens.length) return 0;
  const field = (text: string | undefined, weight: number): number => {
    if (!text) return 0;
    const hay = text.toLowerCase();
    return tokens.reduce((a, t) => a + (hay.includes(t) ? weight : 0), 0);
  };
  return field(p.name, 5)
    + field((p.tags || []).join(" "), 4)
    + field(p.category, 3)
    + field((p.attributes || []).map(a => `${a.name} ${a.value}`).join(" "), 3)
    + field(p.shortDescription, 2)
    + field(p.description, 2)
    + field(p.brand, 1);
}
export function lexicalMatches(problem: string, products: ShopProduct[], limit = 3): SolutionMatch[] {
  return products
    .map(p => ({ p, s: lexicalScore(problem, p) }))
    .filter(x => x.s >= 4)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map(x => ({ product: x.p, why: "Its name, description, tags or attributes mention the concern you described." }));
}
/* ── V5.1: NEED UNDERSTANDING ───────────────────────────────────────────
 * A customer's story rarely shares words with the product made for it, and may not even be in the catalogue's
 * language ("আমার টেস্টোস্টেরন কম" vs an English description of "male vitality, libido, stamina"). ONE small AI call turns
 * the message (+ the last few customer turns, for short follow-ups) into an English search brief: the underlying need,
 * its synonyms and the benefit words a suitable product would claim. That brief — not the raw sentence — drives the
 * keyword searches and the index query (it is what makes TF-IDF mode work at all, and sharpens embeddings). No AI →
 * the salient words of the message are used, exactly as before. Cached; never required. */
export interface NeedUnderstanding { need: string; terms: string[]; health: boolean; viaAi: boolean }
const NEED_SYSTEM = `You turn a shop customer's message into a search brief for a product catalogue. The customer describes a problem, need or goal in their own words, in any language — NOT a product name. Reply with STRICT JSON only, no prose, no code fences:
{"need":"<one short English sentence stating the underlying need>","terms":["<up to 8 short English search terms: the concern itself, its common synonyms, the benefit or effect a suitable product would claim, and ingredient or product-type words>"],"health":<true if the need is a health, medical or body concern, otherwise false>}
Rules: translate everything to English; never invent a brand or product; never diagnose; terms are single words or two-word phrases; use earlier customer messages only to understand a short follow-up.`;
export function parseNeed(raw: string | null, fallback: NeedUnderstanding): NeedUnderstanding {
  if (!raw) return fallback;
  const m = raw.match(/\{[\s\S]*\}/); if (!m) return fallback;
  try {
    const j = JSON.parse(m[0]);
    const terms = [...new Set((Array.isArray(j?.terms) ? j.terms : []).map((t: unknown) => String(t || "").toLowerCase().trim()).filter((t: string) => t.length >= 2 && t.length <= 40))].slice(0, 8) as string[];
    const need = String(j?.need || "").trim().slice(0, 240);
    if (!need && !terms.length) return fallback;
    return { need: need || fallback.need, terms: terms.length ? terms : fallback.terms, health: typeof j?.health === "boolean" ? j.health || fallback.health : fallback.health, viaAi: true };
  } catch { return fallback; }
}
const lru = <T>(max: number) => { const m = new Map<string, { v: T; at: number }>(); return {
  get(k: string, ttl: number): T | undefined { const h = m.get(k); if (!h) return undefined; if (Date.now() - h.at > ttl) { m.delete(k); return undefined; } m.delete(k); m.set(k, h); return h.v; },
  set(k: string, v: T) { m.set(k, { v, at: Date.now() }); if (m.size > max) m.delete(m.keys().next().value as string); },
  clear() { m.clear(); } }; };
const needCache = lru<NeedUnderstanding>(300);
const judgeCache = lru<{ matches: SolutionMatch[]; viaAi: boolean }>(200);
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
export async function understandNeed(message: string, history: string[] = []): Promise<NeedUnderstanding> {
  const fallback: NeedUnderstanding = { need: message.slice(0, 240), terms: problemTokens(message).slice(0, 6), health: isHealthProblem(message), viaAi: false };
  const recent = history.slice(-3).map(h => h.slice(0, 300));
  const key = norm([...recent, message].join(" | "));
  const ttl = shopConfig.productIndex.answerCacheMs;
  const hit = ttl ? needCache.get(key, ttl) : undefined; if (hit) return hit;
  let out = fallback;
  try {
    const raw = await aiChat([{ role: "system", content: NEED_SYSTEM }, { role: "user", content: `${recent.length ? `Earlier customer messages:\n${recent.map(r => `- ${r}`).join("\n")}\n\n` : ""}Customer message:\n"${message.slice(0, 1200)}"` }]);
    out = parseNeed(raw, fallback);
  } catch { out = fallback; }
  if (ttl && out.viaAi) needCache.set(key, out);
  return out;
}
/** Reciprocal-rank fusion: a product ranked well by the index AND by the shop's keyword search outranks one found by only one. */
export function fuseRankings(lists: ShopProduct[][], k = 60): { product: ShopProduct; score: number }[] {
  const acc = new Map<string, { product: ShopProduct; score: number }>();
  for (const list of lists) list.forEach((p, i) => {
    const cur = acc.get(p.id);
    const add = 1 / (k + i + 1);
    // A product found by BOTH keeps the index evidence and gains the keyword hit's live price/stock/image.
    if (cur) { cur.score += add; if (p.price !== undefined) cur.product = { ...cur.product, price: p.price, comparePrice: p.comparePrice, priceMax: p.priceMax, stock: p.stock, image: cur.product.image || p.image }; }
    else acc.set(p.id, { product: p, score: add });
  });
  return [...acc.values()].sort((a, b) => b.score - a.score);
}
const SELECTION_SYSTEM = `You are the product-matching engine of a shop's customer assistant. A customer described a PROBLEM, need or goal in their own words — not a product name. Below is the shop's catalogue evidence: every product's name, category, brand, tags, short description, description, attributes and rating, exactly as the shop publishes them.

Choose the products whose OWN evidence genuinely relates to the customer's problem — a benefit, use, ingredient, attribute or category that addresses it. Rules:
- Judge ONLY from the evidence given. Never use outside knowledge to connect a product to the problem, and never guess at a product that is not listed.
- A vague resemblance is not a match. If nothing genuinely relates, return an empty list — an honest "no match" is far better than forcing an unrelated product.
- At most 3 matches, best first.
- "why" is ONE short line naming the specific evidence (the description point, ingredient, tag or attribute) that relates to the problem. No medical claims, no promises of results.
Reply with STRICT JSON only, no prose, no code fences: {"matches":[{"id":"<the pid from the evidence>","why":"<one line>"}]}`;
/** Parse the matcher's JSON defensively (fences / stray prose tolerated,
 *  unknown ids dropped). Returns null when the reply is unusable — the
 *  caller then falls back to lexical matching; an explicit empty matches
 *  list is a VALID, definitive no-match. */
export function parseSelection(raw: string | null, products: ShopProduct[]): SolutionMatch[] | null {
  if (!raw) return null;
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let parsed: any;
  try { parsed = JSON.parse(m[0]); } catch { return null; }
  if (!parsed || !Array.isArray(parsed.matches)) return null;
  const byId = new Map(products.map(p => [p.id, p]));
  const out: SolutionMatch[] = [];
  for (const item of parsed.matches) {
    const p = byId.get(String(item?.id ?? item?.pid ?? ""));
    if (p && !out.some(x => x.product.id === p.id)) out.push({ product: p, why: String(item?.why || "").slice(0, 220) || "Its description relates to the concern you described." });
    if (out.length >= 3) break;
  }
  return out;
}
/** The AI judging step, shared by both retrieval paths: strict-JSON
 *  selection over the candidates' evidence, ids validated against the
 *  candidate set; lexical matching when no AI answers. An explicit empty
 *  AI selection is a definitive no-match (viaAi true, matches []). */
async function judgeCandidates(problem: string, candidates: ShopProduct[], total: number, need?: NeedUnderstanding): Promise<{ matches: SolutionMatch[]; viaAi: boolean }> {
  let selection: SolutionMatch[] | null = null;
  try {
    const money = (n?: number) => (n === undefined ? "" : `${n}`);
    const evidence = candidates.map(p => productEvidence(p, money)).join("\n\n");
    const raw = await aiChat([
      { role: "system", content: SELECTION_SYSTEM },
      { role: "user", content: `Customer's problem, in their own words:\n"${problem}"\n${need?.viaAi ? `Understood need (English): ${need.need}\nRelated terms: ${need.terms.join(", ")}\n` : ""}\nShop catalogue evidence (${candidates.length} of ${total} products):\n\n${evidence}` },
    ]);
    selection = parseSelection(raw, candidates);
  } catch { selection = null; }
  if (selection) return { matches: selection, viaAi: true };
  return { matches: lexicalMatches(`${problem} ${(need?.terms || []).join(" ")}`, candidates), viaAi: false };
}
/**
 * V5.0 grounding step: the chosen matches are re-fetched LIVE from the
 * shop (detail payload) so the answer's price/stock — and the product
 * cards — are the shop's current truth, never the index's copy (the
 * index stores none). Evidence fields the live payload lacks fall back
 * to the matched candidate's. A failed live fetch keeps the candidate
 * as-is (its price/stock stay whatever retrieval had — for index
 * candidates that is "not listed", never a stale number).
 */
async function refreshLiveMatches(matches: SolutionMatch[]): Promise<SolutionMatch[]> {
  // V5.1: in parallel (V5.0 awaited each product's detail fetch in turn).
  return Promise.all(matches.map(async (m): Promise<SolutionMatch> => {
    const live = (m.product.slug ? await ShopConnectorService.productBySlug(m.product.slug).catch(() => null) : null)
      || (m.product.id ? await ShopConnectorService.productById(m.product.id).catch(() => null) : null);
    if (!live) return m;
    return { why: m.why, product: { ...live,
      description: live.description || m.product.description,
      shortDescription: live.shortDescription || m.product.shortDescription,
      tags: live.tags?.length ? live.tags : m.product.tags,
      attributes: live.attributes?.length ? live.attributes : m.product.attributes,
      rating: live.rating !== undefined ? live.rating : m.product.rating,
      reviewCount: live.reviewCount !== undefined ? live.reviewCount : m.product.reviewCount } };
  }));
}
export const SolutionService = {
  /** The full problem→solution pipeline for one customer message. */
  async findSolutions(problem: string, clientKey?: string, ctx?: { history?: string[] }): Promise<SolutionResult> {
    const key = clientKey || config.clientKey || "";
    const need = await understandNeed(problem, ctx?.history);
    const lexProblem = `${problem} ${need.terms.join(" ")}`;
    const health = need.health;
    if (key) {
      // The brief — not the raw story — is what the index is asked and what the shop's keyword search is given.
      const retrievalText = need.viaAi ? `${need.need}. ${need.terms.join(", ")}. ${problem}` : problem;
      const idx = await ProductIndexService.retrieveCandidates(key, retrievalText).catch(() => null);
      if (idx) {
        // V5.1: up to 4 brief terms searched IN PARALLEL (V5.0 walked a sequential retry ladder over the story's words:
        // 21 shop searches for one question).
        const kwTerms = (need.terms.length ? need.terms : problemTokens(problem)).slice(0, 4);
        const kwLists = await Promise.all(kwTerms.map(t => ShopConnectorService.searchProducts(t, { limit: 6, noOutOfStockFallback: true }).catch(() => [] as ShopProduct[])));
        const fused = fuseRankings([idx.ranked.map(r => r.product), ...kwLists]).slice(0, shopConfig.productIndex.judgeLimit).map(x => x.product);
        if (!fused.length) return { kind: "none", catalogueSize: idx.total, health };
        const ck = `${key}|${idx.version}|${norm(need.need)}|${kwTerms.join(",")}`;
        const ttl = shopConfig.productIndex.answerCacheMs;
        let judged = ttl ? judgeCache.get(ck, ttl) : undefined;
        if (!judged) { judged = await judgeCandidates(problem, fused, idx.total, need); if (ttl && judged.viaAi) judgeCache.set(ck, judged); }
        if (!judged.matches.length) return { kind: "none", catalogueSize: idx.total, health };
        return { kind: "matches", matches: await refreshLiveMatches(judged.matches), viaAi: judged.viaAi, catalogueSize: idx.total, health };
      }
    }
    // V4.9 SNAPSHOT PATH (index empty — first run before the first sync, or a failed sync).
    const snap = await ShopConnectorService.getCatalogueSnapshot().catch(() => null);
    if (!snap || snap.unavailable) return { kind: "unavailable" };
    if (!snap.products.length) return { kind: "empty" };
    const all = snap.products;
    const factsProducts = all.length > shopConfig.solution.factsLimit
      ? [...all].sort((a, b) => lexicalScore(lexProblem, b) - lexicalScore(lexProblem, a)).slice(0, shopConfig.solution.factsLimit)
      : all;
    const judged = await judgeCandidates(problem, factsProducts, all.length, need);
    if (judged.viaAi) {
      return judged.matches.length
        ? { kind: "matches", matches: await refreshLiveMatches(judged.matches), viaAi: true, catalogueSize: all.length, health }
        : { kind: "none", catalogueSize: all.length, health };
    }
    const lex = lexicalMatches(lexProblem, all);
    return lex.length
      ? { kind: "matches", matches: await refreshLiveMatches(lex), viaAi: false, catalogueSize: all.length, health }
      : { kind: "none", catalogueSize: all.length, health };
  },
  /** Test hook: drop the in-process need/judge caches. */
  __resetForTests(): void { needCache.clear(); judgeCache.clear(); },
};
/** V4.9: the gentle honesty line for health-related problems — appended
 *  by the caller in code (never left to the AI to remember). */
export const HEALTH_DISCLAIMER = {
  en: "One honest note: what I've shared is general product information from the shop's own descriptions — it isn't medical advice. For a health concern like this, a doctor's advice matters most, especially before starting any supplement.",
  bn: "একটি সৎ নোট: আমি যা জানালাম তা শপের নিজস্ব বিবরণ থেকে নেওয়া সাধারণ পণ্য-তথ্য — এটি চিকিৎসা পরামর্শ নয়। এমন স্বাস্থ্য সমস্যার জন্য ডাক্তারের পরামর্শই সবচেয়ে গুরুত্বপূর্ণ, বিশেষ করে কোনো সাপ্লিমেন্ট শুরু করার আগে।",
};
export { isHealthProblem };
