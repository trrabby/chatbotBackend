/**
 * The owner-locked answering process (17 Dec 2026):
 *
 *   human problem
 *     → AI extracts core words / entities and makes several core
 *       product/search queries (Bangla / English / Banglish; keyword
 *       fallback when no AI or the AI fails)
 *     → search the saved quick index: memory chunks + product index +
 *       FAQ (multi-query, merged / deduped / ranked, context capped),
 *       plus live route/connector facts for changing data
 *     → ALL matched saved data goes back to the AI
 *     → ONE unified grounded answer (no invented facts; internal source
 *       citations stored; product cards/actions preserved by caller).
 *
 * No hardcoded/preset answer wording: a stored answer is reused only on
 * a matched stored FAQ question (exact / high-confidence semantic,
 * fresh, live-fact revalidated). Low match confidence → the AI asks ONE
 * clarifying question instead of guessing. Deterministic wording stays
 * only in money/order/security flows (cart/order/gift/lead steps),
 * which never enter this module.
 *
 * Learning: every unified answer is logged (Q/A/sources/confidence);
 * repeated + aged + accurate Q/A becomes candidate FAQ, approval-gated
 * by default, so most answers eventually come from FAQ while a new
 * question runs this same process.
 */
import { aiChat, type AiMessage } from "../Ai/ai.client";
import { buildSopSystemPrompt } from "../Ai/ai.sop";
import { config } from "../../../config";
import { txt, type Lang, type ReplyScript } from "../Language/language";
import { fuzzyExpansions, normaliseFuzzyMessage } from "../Chat/fuzzy";
import { dedupeSources } from "../Mirror/mirror.service";
import { retrieveKnowledge, type RetrievedChunk } from "../KnowledgeBase/knowledgebase.service";
import { ProductIndexService } from "../ProductIndex/productindex.service";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import type { ShopProduct, SourceLink } from "../ShopConnector/shopconnector.types";
import { ConnectorService } from "../Connector/connector.service";
import {
  authHeadersForRoute, loadConnectorRoutes, resolveRouteUrl, type RouteKey,
} from "../Connector/connector.routes-config";
import { catalogByKey } from "../Connector/connector.catalog";
import { getAnsweringSettings, type AnsweringSettings } from "./answering.settings";
import {
  FaqStore, SynonymStore, applySynonyms, coreTokens, detectLiveFacts, faqStaleReason, matchFaq,
  normalizeQuestion, questionSimilarity, recordLearning,
  type LiveFacts, type SynonymMap,
} from "./answering.store";
import { HEALTH_DISCLAIMER, SolutionService } from "../Solution/solution.service";
import { isHealthProblem } from "../Chat/chat.intent";

/* ── types ───────────────────────────────────────────────────────────── */
export interface Extraction {
  coreWords: string[];
  entities: string[];
  queries: string[];
  synonymSuggestions: { term: string; canonical: string }[];
  ambiguous: boolean;
  health: boolean;
  viaAi: boolean;
}
export interface MatchedItem {
  kind: "memory" | "product" | "faq" | "live_route" | "live_fact";
  id: string; title: string; text: string; score: number;
  query?: string; product?: ShopProduct;
}
export interface Citation { kind: string; id: string; title: string; score: number; query?: string }
export interface AnsweringResult {
  kind: "faq" | "answer" | "clarify" | "none";
  reply: string;
  products: ShopProduct[];
  sources: SourceLink[];
  citations: Citation[];
  confidence: number;
  extraction: Extraction | null;
  matched: MatchedItem[];
  faqEntryId?: string;
  faqScore?: number;
  staleFaqRefreshed?: boolean;
  learningLogId?: string;
  solutionKind?: string;
  liveFacts: LiveFacts;
}
export interface AnsweringInput {
  clientKey: string;
  message: string;
  lang: Lang;
  intent?: string;
  sessionId?: string;
  history?: { role: "user" | "assistant"; content: string }[];
  memoryText?: string;
  ownerInstructions?: string;
  replyTo?: { role: "user" | "assistant"; content: string;
    entity?: { type?: string; id?: string | number; slug?: string; productSlug?: string;
      name?: string; nameBn?: string; price?: number | null;
      planType?: string | null; url?: string } };
  verifiedUser?: boolean;
  /** Live facts the caller already fetched deterministically (shipping
   *  quote, offers, policy, contacts, reviews…) — changing data, always
   *  treated as fresh route facts, never learned as stale text alone. */
  extraFacts?: string;
  /** Products the caller already resolved live (details/reviews/etc.). */
  knownProducts?: ShopProduct[];
  /** Skip the FAQ shortcut (caller already knows it must run live). */
  skipFaq?: boolean;
  /** Skip learning-log writes (portal test-bot previews). */
  skipLearning?: boolean;
  /** Facts-derived reply used ONLY when no AI can compose (never a
   *  preset answer when AI is available). */
  fallbackReply?: string;
  /** Correction round: agency/informative/mirror client — never search a
   *  shop catalogue/product index or flash-sale routes for it. */
  nonShop?: boolean;
  /** Business type: school/apartment/generic wording + leak rules. */
  businessType?: string;
  replyScript?: ReplyScript;
}
export interface AnsweringDeps {
  ai?: (messages: AiMessage[]) => Promise<string | null>;
  settings?: AnsweringSettings;
  synonyms?: SynonymMap;
  retrieveMemory?: (clientKey: string, query: string) => Promise<RetrievedChunk[]>;
  productIndex?: (clientKey: string, query: string) => Promise<{ ranked: { product: ShopProduct; score: number }[]; total: number } | null>;
  liveSearch?: (clientKey: string, query: string) => Promise<ShopProduct[]>;
  liveProduct?: (clientKey: string, ref: string) => Promise<ShopProduct | null>;
  routeFacts?: (clientKey: string, message: string, extraction: Extraction) => Promise<MatchedItem[]>;
  solutionSearch?: (clientKey: string, message: string) => Promise<{ kind: string; matches?: { product: ShopProduct; why: string }[]; health?: boolean }>;
}

const stripHtml = (s?: string): string =>
  (s || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const money = (n?: number): string => (n === undefined ? "" : `${n} ${config.currency}`);

/* ── 2. AI query extraction + keyword fallback ───────────────────────── */
const EXTRACT_SYSTEM = `You read a shop customer's message — a human problem, need or question in Bangla, English or Banglish (Bangla written in English letters) — and turn it into search material for the shop's saved index (memory, products, FAQ). Reply with STRICT JSON only, no prose, no code fences:
{"coreWords":["<up to 10 core words: the problem/need/product words, English canonical form>"],"entities":["<named things: product names, brands, categories, places, order/product references>"],"queries":["<up to 6 short search queries a catalogue/index would match: mix English, Bangla and Banglish forms of the same need, product-type and benefit words>"],"synonymSuggestions":[{"term":"<customer word, e.g. dam>","canonical":"<index word, e.g. price>"}],"ambiguous":<true only if the message is too vague to answer without one clarifying question>,"health":<true if a health/body concern>}
Rules: never invent a brand or product; queries are search phrases, not sentences; translate Banglish core words to their English meaning in coreWords but keep one Banglish query as written; synonymSuggestions only for clear word-meaning pairs in this message. Correct obvious typos in coreWords/queries (cahtbot->chatbot, sotre->store, waver->waiver, packege->package) and translate Banglish (ponno=product, seba=service, dam=price, kinte=buy).`;

export function keywordExtraction(message: string, synonyms: SynonymMap = {}, maxQueries = 6): Extraction {
  const canonical = applySynonyms(message, synonyms);
  // Correction round: typo/Banglish core-word expansion (cahtbot->chatbot,
  // sotre->store, waver->waiver, packege->package, ponno->product) so the
  // saved index matches what the customer meant.
  const expanded = fuzzyExpansions(message);
  const core = [...new Set([...coreTokens(canonical), ...expanded])].slice(0, 10);
  const entities = [...new Set([
    ...(message.match(/"([^"]{2,60})"/g) || []).map((s) => s.replace(/"/g, "")),
    ...(message.match(/\b[A-Z][a-zA-Z0-9-]{2,}(?:\s+[A-Z][a-zA-Z0-9-]{2,})*/g) || []),
  ])].slice(0, 6);
  const queries: string[] = [];
  const push = (q: string) => {
    const t = q.replace(/\s+/g, " ").trim();
    if (t.length >= 2 && !queries.some((x) => x.toLowerCase() === t.toLowerCase())) queries.push(t);
  };
  push(core.join(" "));
  if (expanded.length) push(normaliseFuzzyMessage(canonical).replace(/[?!.।]/g, ""));
  push(canonical.replace(/[?!.।]/g, ""));
  for (const e of entities) push(e);
  if (core.length > 2) push(core.slice(0, Math.ceil(core.length / 2)).join(" "));
  if (core.length > 2) push(core.slice(Math.floor(core.length / 2)).join(" "));
  return {
    coreWords: core, entities, queries: queries.slice(0, maxQueries),
    synonymSuggestions: [], ambiguous: core.length <= 1,
    health: isHealthProblem(message), viaAi: false,
  };
}
export function parseExtraction(raw: string | null, fallback: Extraction, maxQueries = 6): Extraction {
  if (!raw) return fallback;
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return fallback;
  try {
    const j = JSON.parse(m[0]);
    const strs = (v: unknown, max: number, len: number): string[] =>
      [...new Set((Array.isArray(v) ? v : []).map((x) => String(x || "").trim())
        .filter((x) => x.length >= 2 && x.length <= len))].slice(0, max);
    const queries = strs(j.queries, maxQueries, 90);
    const coreWords = strs(j.coreWords, 10, 40).map((w) => w.toLowerCase());
    if (!queries.length && !coreWords.length) return fallback;
    const synonymSuggestions = (Array.isArray(j.synonymSuggestions) ? j.synonymSuggestions : [])
      .map((p: any) => ({ term: String(p?.term || "").trim().toLowerCase(), canonical: String(p?.canonical || "").trim().toLowerCase() }))
      .filter((p: any) => p.term && p.canonical && p.term !== p.canonical).slice(0, 6);
    return {
      coreWords: coreWords.length ? coreWords : fallback.coreWords,
      entities: strs(j.entities, 6, 60),
      queries: queries.length ? queries : fallback.queries,
      synonymSuggestions,
      ambiguous: j.ambiguous === true,
      health: j.health === true || fallback.health,
      viaAi: true,
    };
  } catch { return fallback; }
}
export async function extractQueries(
  message: string, settings: AnsweringSettings, synonyms: SynonymMap,
  ai: (m: AiMessage[]) => Promise<string | null>, history: string[] = [],
): Promise<Extraction> {
  const fallback = keywordExtraction(message, synonyms, settings.maxQueries);
  if (!settings.aiExtractionEnabled) return fallback;
  try {
    const raw = await ai([
      { role: "system", content: EXTRACT_SYSTEM },
      { role: "user", content: `${history.length ? `Earlier customer messages:\n${history.slice(-3).map((h) => `- ${h.slice(0, 240)}`).join("\n")}\n\n` : ""}Customer message:\n"${message.slice(0, 1200)}"` },
    ]);
    const out = parseExtraction(raw, fallback, settings.maxQueries);
    // The customer's own canonicalised words always stay searchable.
    if (fallback.queries[0] && !out.queries.some((q) => q.toLowerCase() === fallback.queries[0].toLowerCase()))
      out.queries = [...out.queries.slice(0, Math.max(1, settings.maxQueries - 1)), fallback.queries[0]];
    return out;
  } catch { return fallback; }
}

/* ── live route facts (connector routes, GET-only, enabled only) ─────── */
const ROUTE_FACT_KEYS: { key: RouteKey; match: RegExp; label: string }[] = [
  // Project presets first (specific), generic pages after. Personal
  // routes (duesList/maintenanceList) are deliberately absent — resident
  // data must never become a public live fact.
  // Unified bot route (preferred, every project preset): one live call
  // covers the project's public information (Elite store/catalogue/
  // delivery, School admission/classes/notices/fees, Apartment
  // apartments/pricing/contact, WebCraft products/packages/services).
  { key: "botPublicAll" as RouteKey, match: /admission|tuition|\bfees?\b|notice|\bclass|school|deliver|shipping|charge|package|pricing|service|portfolio|apartment|flat|rent|maintenance|visitor|gate|contact|phone|whatsapp|address|office|manager|ভর্তি|বেতন|ফি|নোটিশ|শ্রেণি|ডেলিভারি|প্যাকেজ|সেবা|ফ্ল্যাট|ভাড়া|যোগাযোগ|অফিস/i, label: "Public information" },
  { key: "propertyList" as RouteKey, match: /propert|plot|জমি|প্রপার্টি/i, label: "Properties" },
  { key: "areaList" as RouteKey, match: /\barea|এলাকা/i, label: "Areas" },
  { key: "admissionInfo" as RouteKey, match: /admission|ভর্তি/i, label: "Admission" },
  { key: "feeStructure" as RouteKey, match: /tuition|\bfees?\b|বেতন|ফি/i, label: "Fees" },
  { key: "classRoutine" as RouteKey, match: /routine|timetable|রুটিন/i, label: "Class routine" },
  { key: "transportInfo" as RouteKey, match: /transport|school bus|পরিবহন/i, label: "Transport" },
  { key: "schoolNoticeList" as RouteKey, match: /notice|নোটিশ/i, label: "Notices" },
  { key: "classList" as RouteKey, match: /\bclass|শ্রেণি/i, label: "Classes" },
  { key: "publicApartmentList" as RouteKey, match: /apartment|building|বিল্ডিং/i, label: "Apartments" },
  { key: "publicFlatMap" as RouteKey, match: /\bflat|ফ্ল্যাট/i, label: "Flats" },
  { key: "serviceList" as RouteKey, match: /service|সেবা/i, label: "Services" },
  { key: "packageList" as RouteKey, match: /package|pricing|প্যাকেজ/i, label: "Packages" },
  { key: "portfolioList" as RouteKey, match: /portfolio|পোর্টফোলিও/i, label: "Portfolio" },
  { key: "testimonialList" as RouteKey, match: /testimonial|review|মতামত/i, label: "Testimonials" },
  { key: "teamList" as RouteKey, match: /\bteam|টিম/i, label: "Team" },
  { key: "terms" as RouteKey, match: /terms|শর্তাবলি/i, label: "Terms" },
  { key: "privacy" as RouteKey, match: /privacy|গোপনীয়তা/i, label: "Privacy" },
  { key: "delivery" as RouteKey, match: /deliver|shipping|charge|fee|ডেলিভারি|শিপিং/i, label: "Delivery" },
  { key: "policy" as RouteKey, match: /policy|return|refund|exchange|warranty|নীতি|ফেরত|বদলি/i, label: "Policy" },
  { key: "faq" as RouteKey, match: /faq|question|জিজ্ঞাসা/i, label: "FAQ page" },
  { key: "about" as RouteKey, match: /about|who are|সম্পর্কে/i, label: "About" },
  { key: "contact" as RouteKey, match: /contact|phone|email|whatsapp|যোগাযোগ|ফোন/i, label: "Contact" },
  { key: "flashSaleActive" as RouteKey, match: /flash|sale|offer|discount|coupon|অফার|ছাড়/i, label: "Current offers" },
  { key: "categoryTree" as RouteKey, match: /categor|ক্যাটাগরি/i, label: "Categories" },
];
function flattenFacts(json: unknown, depth = 0): string {
  if (json === null || json === undefined || depth > 6) return ""; // unified route nests data>fees>structures[]>{…}
  if (typeof json === "string" || typeof json === "number" || typeof json === "boolean")
    return stripHtml(String(json)).slice(0, 400);
  if (Array.isArray(json)) return json.slice(0, 8).map((x) => flattenFacts(x, depth + 1)).filter(Boolean).join("; ").slice(0, 1200);
  if (typeof json === "object") {
    return Object.entries(json as Record<string, unknown>)
      .filter(([k, v]) => !/^(success|status|message)$|id$|password|secret|token|hash/i.test(k) && v !== null && v !== "")
      .slice(0, 16)
      .map(([k, v]) => `${k}: ${flattenFacts(v, depth + 1)}`)
      .filter((s) => s.length > 4).join("\n").slice(0, 1600);
  }
  return "";
}
export async function fetchRouteFacts(clientKey: string, message: string, extraction: Extraction): Promise<MatchedItem[]> {
  const cfg = await loadConnectorRoutes(clientKey).catch(() => null);
  if (!cfg || cfg.preset === "knowledge-only") return [];
  const hay = `${message} ${extraction.coreWords.join(" ")} ${extraction.queries.join(" ")}`;
  const wanted = ROUTE_FACT_KEYS.filter((r) => r.match.test(hay)
    && cfg.routes[r.key]?.path && cfg.routes[r.key]?.method === "GET"
    && cfg.routes[r.key]?.enabled !== false);
  if (!wanted.length) return [];
  const { assertUrlSafe } = await import("../KnowledgeBase/website.crawl");
  const out: MatchedItem[] = [];
  await Promise.all(wanted.slice(0, 3).map(async (r) => {
    const url = resolveRouteUrl(cfg, r.key);
    if (!url) return;
    try {
      await assertUrlSafe(url);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), Math.min(cfg.timeoutMs || 8000, 10000));
      try {
        const res = await fetch(url, { method: "GET", redirect: "manual", signal: ctrl.signal,
          headers: { accept: "application/json,text/html;q=0.8", ...authHeadersForRoute(cfg, catalogByKey.get(r.key)) } });
        if (!res.ok) return;
        const text = (await res.text()).slice(0, 200_000);
        let facts = "";
        try { facts = flattenFacts(JSON.parse(text)); } catch { facts = stripHtml(text).slice(0, 1600); }
        if (facts.trim().length >= 8)
          out.push({ kind: "live_route", id: `route:${r.key}`, title: `${r.label} (live)`, text: facts, score: 0.9 });
      } finally { clearTimeout(timer); }
    } catch { /* live route unavailable — saved index still answers */ }
  }));
  return out;
}

/* ── default live product access (shop connector + generic connector) ── */
async function defaultLiveSearch(clientKey: string, query: string): Promise<ShopProduct[]> {
  const [shop, generic] = await Promise.all([
    ShopConnectorService.searchProducts(query, { limit: 8 }).catch(() => [] as ShopProduct[]),
    ConnectorService.searchProducts(clientKey, query).catch(() => [] as ShopProduct[]),
  ]);
  const seen = new Set<string>(); const out: ShopProduct[] = [];
  for (const p of [...generic, ...shop]) {
    if (!p?.id || seen.has(String(p.id))) continue;
    seen.add(String(p.id)); out.push(p);
  }
  return out;
}
async function defaultLiveProduct(clientKey: string, ref: string): Promise<ShopProduct | null> {
  return (await ConnectorService.productById(clientKey, ref).catch(() => null))
    || (await ShopConnectorService.productById(ref).catch(() => null))
    || (await ShopConnectorService.productBySlug(ref).catch(() => null));
}

/* ── 3. multi-query saved-index search ───────────────────────────────── */
function productText(p: ShopProduct): string {
  const lines = [`Product: ${p.name}`];
  if (p.price !== undefined) lines.push(`Price (live): ${money(p.price)}${p.comparePrice && p.comparePrice > p.price ? ` (regular ${money(p.comparePrice)})` : ""}`);
  if (p.stock !== undefined) lines.push(`Stock (live): ${p.stock > 0 ? `${p.stock} available (in stock)` : "out of stock"}`);
  if (p.category) lines.push(`Category: ${p.category}`);
  if (p.brand) lines.push(`Brand: ${p.brand}`);
  if (p.tags?.length) lines.push(`Tags: ${p.tags.slice(0, 10).join(", ")}`);
  const short = stripHtml(p.shortDescription);
  if (short) lines.push(`Short description: ${short.slice(0, 300)}`);
  const desc = stripHtml(p.description);
  if (desc && desc !== short) lines.push(`Description: ${desc.slice(0, 700)}`);
  if (p.attributes?.length) lines.push(`Attributes: ${p.attributes.slice(0, 8).map((a) => `${a.name}: ${a.value}`).join("; ").slice(0, 400)}`);
  if (p.rating !== undefined) lines.push(`Rating: ${p.rating}/5${p.reviewCount ? ` from ${p.reviewCount} reviews` : ""}`);
  return lines.join("\n");
}
const lexicalOverlap = (core: string[], text: string): number => {
  if (!core.length) return 0;
  const hay = text.toLowerCase();
  return core.filter((w) => hay.includes(w)).length / core.length;
};

export async function searchSavedIndex(
  input: AnsweringInput, extraction: Extraction, settings: AnsweringSettings,
  synonyms: SynonymMap, deps: AnsweringDeps,
): Promise<{ items: MatchedItem[]; products: ShopProduct[]; solutionKind?: string }> {
  const { clientKey } = input;
  const queries = extraction.queries.slice(0, settings.maxQueries);
  const byKey = new Map<string, MatchedItem>();
  const add = (item: MatchedItem) => {
    const k = `${item.kind}:${item.id}`;
    const prev = byKey.get(k);
    if (!prev || item.score > prev.score) byKey.set(k, item);
    else if (item.product && (item.product.price !== undefined || item.product.stock !== undefined))
      prev.product = { ...prev.product, ...item.product };
  };

  // Memory chunks — every query, merged/deduped by chunk.
  const retrieveMemory = deps.retrieveMemory
    || ((ck: string, q: string) => retrieveKnowledge(ck, q, {
      verifiedUser: input.verifiedUser, language: input.lang, topK: 4, tokenBudget: 1400,
    }));
  const memoryLists = await Promise.all(queries.map((q) =>
    retrieveMemory(clientKey, q).then((chunks) => ({ q, chunks })).catch(() => ({ q, chunks: [] as RetrievedChunk[] }))));
  for (const { q, chunks } of memoryLists)
    for (const c of chunks)
      add({ kind: "memory", id: `${c.entryId}#${c.chunkIndex}`, title: c.title, text: c.text, score: c.score, query: q });

  // FAQ index — approved entries as saved data (direct reuse is the
  // match step's job; here they ground the unified answer).
  const faqRows = await FaqStore.list(clientKey, { status: "approved", limit: 300 }).catch(() => []);
  for (const row of faqRows) {
    if (faqStaleReason(row, settings)) continue; // stale stored text never grounds an answer
    const score = Math.max(
      questionSimilarity(input.message, row.question, synonyms),
      ...queries.map((q) => questionSimilarity(q, row.question, synonyms) * 0.95),
    );
    if (score >= 0.3)
      add({ kind: "faq", id: String(row.id), title: `Saved FAQ: ${row.question}`,
        text: `Q: ${row.question}\nA: ${row.answer}`, score, query: queries[0] });
  }

  // Product index (saved, price/stock stripped) + live search per query.
  const productIndex = input.nonShop && !deps.productIndex
    ? async () => null
    : deps.productIndex || ((ck: string, q: string) => ProductIndexService.retrieveCandidates(ck, q, 12));
  const liveSearch = input.nonShop && !deps.liveSearch
    ? async () => [] as ShopProduct[]
    : deps.liveSearch || defaultLiveSearch;
  const [indexLists, liveLists] = await Promise.all([
    Promise.all(queries.slice(0, 3).map((q) =>
      productIndex(clientKey, q).then((r) => ({ q, ranked: r?.ranked || [] })).catch(() => ({ q, ranked: [] })))),
    Promise.all(queries.slice(0, 4).map((q) =>
      liveSearch(clientKey, q).then((products) => ({ q, products })).catch(() => ({ q, products: [] as ShopProduct[] })))),
  ]);
  const productScores = new Map<string, { product: ShopProduct; score: number; live: boolean; query: string; why?: string }>();
  const noteProduct = (p: ShopProduct, score: number, live: boolean, q: string, why?: string) => {
    if (!p?.id) return;
    const id = String(p.id);
    const prev = productScores.get(id);
    if (!prev) { productScores.set(id, { product: p, score, live, query: q, why }); return; }
    prev.score = Math.max(prev.score, score) + 0.03; // found by several queries = stronger
    if (why && !prev.why) prev.why = why;
    if (live && !prev.live) { prev.product = { ...prev.product, ...p }; prev.live = true; }
  };
  // Problem→solution retrieval (existing SolutionService judge over the
  // product index + catalogue evidence, live-refreshed) feeds the same
  // matched-data pool — the unified answer still comes from the pipeline.
  let solutionKind: string | undefined;
  if (input.intent === "solution" && !input.nonShop) {
    const solutionSearch = deps.solutionSearch
      || ((ck: string, msg: string) => SolutionService.findSolutions(msg, ck, {
        history: (input.history || []).filter((h) => h.role === "user").map((h) => h.content).slice(-3),
      }) as Promise<any>);
    const res: any = await solutionSearch(clientKey, input.message).catch(() => ({ kind: "unavailable" }));
    solutionKind = res?.kind;
    if (res?.kind === "matches")
      for (const m of res.matches || []) noteProduct(m.product, 0.92, true, queries[0] || "", m.why);
    if (res?.health) extraction.health = true;
  }
  for (const { q, ranked } of indexLists)
    ranked.forEach((r, i) => noteProduct(r.product,
      Math.max(0, Math.min(1, r.score)) * 0.85 + lexicalOverlap(extraction.coreWords, `${r.product.name} ${r.product.tags?.join(" ") || ""}`) * 0.15 - i * 0.005,
      false, q));
  for (const { q, products } of liveLists)
    products.forEach((p, i) => noteProduct(p,
      0.45 + lexicalOverlap(extraction.coreWords, `${p.name} ${p.category || ""} ${p.tags?.join(" ") || ""}`) * 0.5 - i * 0.01,
      true, q));
  for (const p of input.knownProducts || []) noteProduct(p, 0.95, true, queries[0] || "");

  // Live revalidation: index-only finalists get price/stock re-fetched
  // live; a failed fetch keeps evidence WITHOUT price/stock (never stale).
  const liveProduct = deps.liveProduct || defaultLiveProduct;
  const rankedProducts = [...productScores.values()].sort((a, b) => b.score - a.score).slice(0, 6);
  await Promise.all(rankedProducts.filter((r) => !r.live).slice(0, 4).map(async (r) => {
    const live = await liveProduct(clientKey, String(r.product.slug || r.product.id)).catch(() => null);
    if (live) {
      r.product = { ...live,
        description: live.description || r.product.description,
        shortDescription: live.shortDescription || r.product.shortDescription,
        tags: live.tags?.length ? live.tags : r.product.tags,
        attributes: live.attributes?.length ? live.attributes : r.product.attributes };
      r.live = true;
    } else {
      r.product = { ...r.product, price: undefined, comparePrice: undefined, stock: undefined };
    }
  }));
  for (const r of rankedProducts)
    if (r.score >= 0.18)
      add({ kind: "product", id: String(r.product.id), title: r.product.name,
        text: productText(r.product) + (r.why ? `\nHow it relates to the customer's problem (from the product's own shop data): ${r.why}` : ""),
        score: Math.min(1, r.score), query: r.query, product: r.product });

  // Live route facts + caller-fetched live facts (changing data).
  // Non-shop too: the unified bot route (GET /api/bot/public/all) and
  // the client's other enabled GET routes are ITS OWN public data —
  // a school with no synced memory must still answer admission/fees/
  // notices/classes/contact live. (Personal routes are absent from
  // ROUTE_FACT_KEYS by design; disabled routes are never fetched.)
  const routeFacts = deps.routeFacts || fetchRouteFacts;
  for (const item of await routeFacts(clientKey, input.message, extraction).catch(() => [])) add(item);
  if (input.extraFacts?.trim())
    add({ kind: "live_fact", id: "caller-live-facts", title: "Live facts for this question",
      text: input.extraFacts.trim().slice(0, 3000), score: 0.95 });

  // Rank, cap items + characters.
  const items: MatchedItem[] = [];
  let chars = 0;
  for (const item of [...byKey.values()].sort((a, b) => b.score - a.score)) {
    if (items.length >= settings.maxContextItems) break;
    const cost = item.text.length;
    if (chars + cost > settings.maxContextChars && items.length) {
      if (item.kind === "product") continue;
      const room = settings.maxContextChars - chars;
      if (room < 200) continue;
      items.push({ ...item, text: item.text.slice(0, room) });
      chars += room;
      continue;
    }
    items.push(item); chars += cost;
  }
  const products = items.filter((i) => i.kind === "product" && i.product)
    .map((i) => i.product as ShopProduct).slice(0, 5);
  return { items, products, solutionKind };
}

/* ── confidence ──────────────────────────────────────────────────────── */
export function matchConfidence(items: MatchedItem[], extraction: Extraction): number {
  if (!items.length) return 0;
  const best = Math.max(...items.map((i) => i.score));
  const kinds = new Set(items.filter((i) => i.score >= 0.3).map((i) => i.kind));
  let conf = best + Math.max(0, kinds.size - 1) * 0.05;
  if (extraction.ambiguous) conf -= 0.15;
  if (items.some((i) => i.kind === "live_fact" || i.kind === "live_route")) conf = Math.max(conf, 0.85);
  return Math.round(Math.min(0.97, Math.max(0, conf)) * 1000) / 1000;
}

/* ── FAQ live-fact revalidation ──────────────────────────────────────── */
async function verifyFaqLiveFacts(
  clientKey: string, entry: any, deps: AnsweringDeps, input?: AnsweringInput,
): Promise<{ ok: boolean; products: ShopProduct[]; reason?: string }> {
  const live = entry.liveFacts as LiveFacts | null;
  if (!live?.containsLiveFacts) return { ok: true, products: [] };
  const refs = live.productRefs || [];
  if (!refs.length) {
    // Non-product live facts (delivery fee, policy, offers): verify the
    // stored figures against live route facts / caller-fetched facts.
    const routeFacts = deps.routeFacts || fetchRouteFacts;
    const extraction = keywordExtraction(input?.message || entry.question, {});
    const routed = input ? await routeFacts(clientKey, input.message, extraction).catch(() => []) : [];
    const haystack = `${input?.extraFacts || ""}\n${routed.map((r) => r.text).join("\n")}`;
    const figures = [...String(entry.answer).matchAll(/(?:৳|tk|taka|bdt)?\s*(\d[\d,]{1,})/gi)]
      .map((m) => m[1].replace(/,/g, ""));
    // A taught answer whose only "live" signal is a word like
    // "available" carries no figure to re-verify — reuse it as taught
    // (owner/portal Save & learn must answer next time, mirror too).
    if (!figures.length) return { ok: true, products: [] };
    if (!haystack.trim()) return { ok: false, products: [], reason: "live facts could not be re-fetched" };
    const missing = figures.filter((f) => !new RegExp(`(^|[^0-9])${f}([^0-9]|$)`).test(haystack.replace(/,/g, "")));
    return missing.length
      ? { ok: false, products: [], reason: "stored live figure no longer matches live facts" }
      : { ok: true, products: [] };
  }
  const liveProduct = deps.liveProduct || defaultLiveProduct;
  const products: ShopProduct[] = [];
  for (const ref of refs.slice(0, 4)) {
    const p = await liveProduct(clientKey, ref).catch(() => null);
    if (!p) return { ok: false, products: [], reason: `live product ${ref} unreachable` };
    products.push(p);
  }
  const answer = String(entry.answer);
  // Any money figure in the stored answer must still be a current price.
  const figures = [...answer.matchAll(/(?:৳|tk|taka|bdt)?\s*(\d[\d,]{2,})/gi)]
    .map((m) => Number(m[1].replace(/,/g, ""))).filter((n) => n >= 10 && n < 10_000_000);
  const current = new Set(products.flatMap((p) => [p.price, p.comparePrice, p.priceMax]
    .filter((n): n is number => typeof n === "number")));
  if (figures.length && current.size && figures.some((f) => !current.has(f)))
    return { ok: false, products, reason: "stored price no longer matches the live price" };
  const saysOut = /out of stock|স্টকে নেই|stock nai/i.test(answer);
  const saysIn = /\bin stock\b|স্টকে আছে|available/i.test(answer) && !saysOut;
  if (saysOut && products.some((p) => (p.stock ?? 0) > 0))
    return { ok: false, products, reason: "stored stock state is stale" };
  if (saysIn && products.every((p) => p.stock !== undefined && p.stock <= 0))
    return { ok: false, products, reason: "stored stock state is stale" };
  return { ok: true, products };
}

/* ── 4. unified grounded answer / clarifying question ────────────────── */
const quoteLine = (input: AnsweringInput): string => {
  if (!input.replyTo) return "";
  const e = input.replyTo.entity;
  const entityLine = e?.name
    ? `The customer swiped this ${e.type || "product/package"} card: ${e.name}${e.nameBn ? ` (${e.nameBn})` : ""}${e.slug ? ` [slug: ${e.slug}]` : ""}${e.price !== null && e.price !== undefined ? ` [price: ${e.price}]` : ""}${e.planType ? ` [plan: ${e.planType}]` : ""}. Their message is ABOUT THIS EXACT entity — resolve "this / it / that / dam koto" against it, never another product/package.\n`
    : "";
  return `${entityLine}The customer is replying to this earlier ${input.replyTo.role === "assistant" ? "message from you (the assistant)" : "message of theirs"}: «${input.replyTo.content}»\nTheir message below is ABOUT that quoted message.\n\n`;
};
async function composeUnified(
  input: AnsweringInput, extraction: Extraction, items: MatchedItem[],
  ai: (m: AiMessage[]) => Promise<string | null>,
): Promise<string | null> {
  const facts = [
    `Customer's problem/question, in their own words: "${input.message}"`,
    `Core words understood: ${extraction.coreWords.join(", ") || "(none)"}${extraction.entities.length ? ` | Entities: ${extraction.entities.join(", ")}` : ""}`,
    input.nonShop
      ? `ALL matched saved data (memory, FAQ, live public route facts) — this is the ONLY source for facts and prices. ${input.businessType === "school"
          ? "This client is a SCHOOL: answer only about admission, fees, notices, classes and contacting the school office. Never mention products, packages, pricing plans, a shop catalogue, flash sale, coupon, cart, stock, delivery, checkout, Elite Store or WebCraft offers."
          : input.businessType === "apartment"
            ? "This client is an APARTMENT/building: answer only about rent/service charge, maintenance, notices, visitor/gate rules and contacting the manager. Never mention products, packages, pricing plans, a shop catalogue, flash sale, coupon, cart, stock, delivery, checkout, Elite Store or WebCraft offers, and never reveal another resident's personal data."
            : input.businessType === "webcraft"
              ? "This client is a software/agency business, NOT a shop: never mention a shop catalogue, flash sale, coupon, cart, stock, delivery or checkout. Cards are shown below your message, so do not repeat a full price list."
              : "This client is NOT a shop: answer only about its own services, pricing, properties and contact details. Never mention a shop catalogue, flash sale, coupon, cart, stock, delivery, checkout, Elite Store or WebCraft offers."}`
      : `ALL matched saved data from this shop's index (memory, products, FAQ) and live routes — this is the ONLY source for facts, prices, stock, dates and policies. Product cards are shown below your message, so do not repeat a full price list:`,
    ...items.map((i, n) => `[${n + 1}] (${i.kind}) ${i.title}\n${i.text}`),
    `Write ONE unified answer to the customer's actual problem from this data. Never invent a product, price, stock, date, policy or promise that is not above. If the data only partly answers, answer that part plainly and ask ONE short follow-up question. Never mention indexes, queries, citations or internal machinery.`,
    input.intent === "solution" ? `The customer described a problem: acknowledge it warmly, present each genuinely related product as something that may help (based only on its own evidence above), with its live price/stock, and end with ONE next step.` : "",
    extraction.health ? `Health concern: general product information only, never diagnose, never promise a cure.` : "",
  ].filter(Boolean).join("\n\n");
  try {
    const out = await ai([
      { role: "system", content: buildSopSystemPrompt({
        lang: input.lang, facts, memoryText: input.memoryText, replyScript: input.replyScript,
        nonShop: input.nonShop, businessType: input.businessType, ownerInstructions: input.ownerInstructions }) },
      ...(input.history || []).slice(-12).map((h) => ({ role: h.role, content: h.content })),
      { role: "user", content: `${quoteLine(input)}${input.message}` },
    ]);
    const text = (out || "").trim();
    return text.length ? text : null;
  } catch { return null; }
}
async function composeClarify(
  input: AnsweringInput, extraction: Extraction, items: MatchedItem[],
  ai: (m: AiMessage[]) => Promise<string | null>,
): Promise<string> {
  const titles = items.slice(0, 4).map((i) => i.title);
  try {
    const out = await ai([
      { role: "system", content: buildSopSystemPrompt({
        lang: input.lang, memoryText: input.memoryText, replyScript: input.replyScript,
        nonShop: input.nonShop, businessType: input.businessType, ownerInstructions: input.ownerInstructions, conversational: true }) },
      { role: "user", content: `The customer's message is not clear enough to answer without guessing. Core words understood: ${extraction.coreWords.join(", ") || "(none)"}. Closest saved topics found: ${titles.join("; ") || "(none)"}. Ask exactly ONE short clarifying question that would let you answer correctly. Do not answer the original question, do not list products or prices, do not ask for contact details.\n\nCustomer message: ${quoteLine(input)}${input.message}` },
    ]);
    const text = (out || "").trim();
    if (text) return text.split(/\n{2,}/)[0].trim();
  } catch { /* fallback below */ }
  const topic = extraction.coreWords.slice(0, 3).join(" ");
  return txt(input.lang,
    `Just to be sure I help with the right thing${topic ? ` about "${topic}"` : ""} — could you tell me a little more about what you need?`,
    `সঠিকভাবে সাহায্য করতে${topic ? ` "${topic}" সম্পর্কে` : ""} আরেকটু বিস্তারিত বলবেন কি — ঠিক কী দরকার আপনার?`);
}
/** No-AI fallback: the matched saved data itself, never preset wording.
 *  Internal labels never reach the customer: a saved FAQ shows only its
 *  answer, not "Saved FAQ: … Q: … A: …". */
/** Clean customer-facing text from matched data when AI is
 *  unavailable: never a raw public-info dump (no generatedAt, JSON
 *  keys, "Bot public information", Section:/Description: labels,
 *  duplicate lines). Lines relevant to the question lead. */
export function cleanFallbackText(items: MatchedItem[], message = ""): string {
  const seen = new Set<string>(); const lines: string[] = [];
  for (const i of items.slice(0, 4)) {
    const raw = i.kind === "faq" ? i.text.replace(/^Q:[\s\S]*?\nA:\s*/, "") : i.text;
    for (let line of raw.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").split(/\n|;\s+(?=[A-Z][a-z]+:)/)) {
      line = line.trim()
        .replace(/^(data|section|description|memory ?text|bot public information|public information \(live\))\s*:\s*/i, "")
        .replace(/^generatedAt\s*:.*$/i, "")
        .replace(/^(titleBn|titleEn|publishAt|createdAt|updatedAt|pinned|category|session|groupNames|circularFileUrl|admissionSessionLabel|admissionOpen|establishedYear)\s*:\s*/i, (m) => m.toLowerCase().startsWith("category") ? "" : "\u0000")
        .replace(/^(applicationStart|applicationEnd|examDate|vivaDate|resultDate|applicationFee|seats|contactName|contactPhone|officeHours|tagline|name|body|title)\s*:\s*/i, "")
        .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z\b/g, (d) => d.slice(0, 10))
        .trim();
      if (!line || line.includes("\u0000") || line.length < 3) continue;
      const k = line.toLowerCase().replace(/\s+/g, " ");
      if (seen.has(k)) continue; seen.add(k); lines.push(line);
    }
  }
  const words = message.toLowerCase().split(/[^a-z\u0980-\u09ff]+/).filter((w) => w.length > 3);
  const ranked = lines.map((l, i) => ({ l, i,
    score: words.filter((w) => l.toLowerCase().includes(w)).length }))
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const picked = (ranked.some((r) => r.score > 0) ? ranked.filter((r) => r.score > 0) : ranked)
    .slice(0, 6).sort((a, b) => a.i - b.i).map((r) => r.l);
  return picked.join("\n").slice(0, 1400);
}
function dataFallback(items: MatchedItem[], message = ""): string {
  return cleanFallbackText(items, message);
}

/* ── the pipeline ────────────────────────────────────────────────────── */
export async function runAnswering(input: AnsweringInput, deps: AnsweringDeps = {}): Promise<AnsweringResult> {
  const ai = deps.ai || aiChat;
  const settings = deps.settings || await getAnsweringSettings(input.clientKey);
  const synonyms = deps.synonyms || await SynonymStore.approvedMap(input.clientKey).catch(() => ({}));
  const emptyLive: LiveFacts = { containsLiveFacts: false, kinds: [], productRefs: [] };
  if (!settings.enabled)
    return { kind: "none", reply: "", products: [], sources: [], citations: [],
      confidence: 0, extraction: null, matched: [], liveFacts: emptyLive };

  // 1. Stored FAQ answer — only on a matched stored question, only fresh,
  //    live facts re-fetched/verified or downgraded to the pipeline.
  let staleFaq: any = null;
  if (!input.skipFaq) {
    const match = await matchFaq(input.clientKey, input.message, settings, synonyms).catch(() => null);
    if (match?.fresh) {
      let products: ShopProduct[] = [];
      let reusable = true;
      if ((match.entry.liveFacts as LiveFacts | null)?.containsLiveFacts) {
        if (!settings.liveRevalidationEnabled) reusable = false;
        else {
          const verdict = await verifyFaqLiveFacts(input.clientKey, match.entry, deps, input);
          reusable = verdict.ok; products = verdict.products;
          if (verdict.ok) await FaqStore.noteValidated(input.clientKey, match.entry, settings).catch(() => null);
        }
      }
      if (reusable) {
        await FaqStore.noteUse(input.clientKey, match.entry).catch(() => null);
        const citations: Citation[] = [{ kind: "faq", id: String(match.entry.id),
          title: match.entry.question, score: match.score }];
        let logId: string | undefined;
        if (!input.skipLearning) {
          const rec = await recordLearning(input.clientKey, {
            sessionId: input.sessionId, question: input.message, answer: match.entry.answer,
            intent: input.intent, language: input.lang, confidence: match.score,
            sources: citations, queries: [], liveFacts: match.entry.liveFacts || emptyLive,
            faqHitId: String(match.entry.id),
          }, settings, synonyms).catch(() => null);
          logId = rec?.log?.id ? String(rec.log.id) : undefined;
        }
        return { kind: "faq", reply: String(match.entry.answer),
          products: products.length ? products : (input.knownProducts || []),
          sources: [], citations, confidence: match.score, extraction: null,
          matched: [], faqEntryId: String(match.entry.id), faqScore: match.score,
          learningLogId: logId, liveFacts: match.entry.liveFacts || emptyLive };
      }
      staleFaq = match.entry; // live facts unverifiable → pipeline, then refresh
    } else if (match && !match.fresh) {
      staleFaq = match.entry; // expired / revalidate-due → pipeline, then refresh
    }
  }

  // 2. AI extraction (core words / entities / queries), keyword fallback.
  const history = (input.history || []).filter((h) => h.role === "user").map((h) => h.content);
  const extraction = await extractQueries(input.message, settings, synonyms, ai, history);
  if (settings.synonymLearningEnabled && extraction.synonymSuggestions.length)
    await SynonymStore.suggest(input.clientKey, extraction.synonymSuggestions, "learned").catch(() => null);

  // 3. Multi-query saved-index search + live facts.
  const { items, products, solutionKind } = await searchSavedIndex(input, extraction, settings, synonyms, deps);
  const confidence = matchConfidence(items, extraction);
  const citations: Citation[] = items.map((i) => ({
    kind: i.kind, id: i.id, title: i.title, score: Math.round(i.score * 1000) / 1000, query: i.query,
  }));
  const sources: SourceLink[] = dedupeSources(items
    .filter((i) => i.kind === "memory" && i.score >= 0.3
      && !/^(bot public information|public information|memory ?text)$/i.test(i.title.trim()))
    .map((i) => ({ title: i.title, url: "", snippet: i.text.slice(0, 200) })), 4);

  // Confidence gate: weak/ambiguous match → ONE clarifying question.
  const clarifyBar = extraction.ambiguous
    ? Math.max(settings.clarifyThreshold, 0.55) : settings.clarifyThreshold;
  // A strong exact match (e.g. chip query "admission"/"fees" hitting
  // that memory entry) is not ambiguous just because it is one topic
  // word — answer it instead of clarifying.
  const bestScore = items.length ? Math.max(...items.map((i) => i.score)) : 0;
  if (settings.clarifyEnabled && items.length && confidence < clarifyBar
      && bestScore < 0.5 && !input.extraFacts) {
    const reply = await composeClarify(input, extraction, items, ai);
    // Phase 6: log-only clarify outcome for the quality funnel (reply
    // process unchanged; never becomes a candidate FAQ).
    if (!input.skipLearning)
      await recordLearning(input.clientKey, {
        sessionId: input.sessionId, question: input.message, answer: reply,
        intent: input.intent, language: input.lang, confidence,
        sources: citations, queries: extraction.queries, liveFacts: emptyLive,
        logStatus: "clarify", metadata: { kind: "clarify" },
      }, settings, synonyms).catch(() => null);
    return { kind: "clarify", reply, products: [], sources: [], citations,
      confidence, extraction, matched: items, solutionKind, liveFacts: emptyLive };
  }
  if (!items.length) {
    if (!input.skipLearning)
      await recordLearning(input.clientKey, {
        sessionId: input.sessionId, question: input.message, answer: "",
        intent: input.intent, language: input.lang, confidence: 0,
        sources: [], queries: extraction.queries, liveFacts: emptyLive,
        logStatus: "none", metadata: { kind: "none" },
      }, settings, synonyms).catch(() => null);
    return { kind: "none", reply: "", products: [], sources: [], citations,
      confidence: 0, extraction, matched: [], solutionKind, liveFacts: emptyLive };
  }

  // 4. Unified grounded answer from ALL matched data.
  const composed = await composeUnified(input, extraction, items, ai);
  let reply = composed || input.fallbackReply || dataFallback(items, input.message);
  const healthContext = input.intent === "solution"
    || (!["product_search", "product_details", "reviews", "browse", "recommend"].includes(String(input.intent))
      && (extraction.health || isHealthProblem(input.message)));
  if (healthContext && !/medical advice|চিকিৎসা পরামর্শ/i.test(reply))
    reply += `\n\n${txt(input.lang, HEALTH_DISCLAIMER.en, HEALTH_DISCLAIMER.bn)}`;
  const liveFacts = detectLiveFacts(`${input.message} ${reply}`, products.map((p) => String(p.slug || p.id)));
  if (items.some((i) => i.kind === "live_fact" || i.kind === "live_route") && !liveFacts.containsLiveFacts)
    liveFacts.containsLiveFacts = true;

  // 5. Learning log + candidate promotion; stale FAQ refreshed in place.
  let logId: string | undefined; let faqEntryId: string | undefined;
  let staleFaqRefreshed = false;
  if (staleFaq) {
    const refreshed = await FaqStore.refresh(input.clientKey, staleFaq,
      { answer: reply, sources: citations, confidence, liveFacts }, settings).catch(() => null);
    staleFaqRefreshed = !!refreshed;
    faqEntryId = String(staleFaq.id);
  }
  if (!input.skipLearning) {
    const rec = await recordLearning(input.clientKey, {
      sessionId: input.sessionId, question: input.message, answer: reply,
      intent: input.intent, language: input.lang, confidence,
      sources: citations, queries: extraction.queries, liveFacts,
    }, settings, synonyms).catch(() => null);
    logId = rec?.log?.id ? String(rec.log.id) : undefined;
    faqEntryId = faqEntryId || (rec?.faq?.id ? String(rec.faq.id) : undefined);
  }
  return { kind: "answer", reply, products, sources, citations, confidence,
    extraction, matched: items, faqEntryId, staleFaqRefreshed: staleFaqRefreshed || undefined,
    learningLogId: logId, solutionKind, liveFacts };
}

export { normalizeQuestion };
