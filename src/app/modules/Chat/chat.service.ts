import { prisma } from "../../../shared/prisma";
import { config } from "../../../config";
import { shopConfig } from "../../../config/shop.config";
import { aiChat } from "../Ai/ai.client";
import { buildSopSystemPrompt } from "../Ai/ai.sop";
import { AdminService } from "../Admin/admin.service";
import { KnowledgeService } from "../Knowledge/knowledge.service";
import { extractLanguageDirective, aiLanguageHint, detectLanguage, detectReplyScript, Lang, quickRepliesFor, resolveLanguage, resolveReplyScript, scriptToLang, txt, txt3, type ReplyScript } from "../Language/language";
import { ProductFilters, ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { describeOrder, describeShipment, trackingFallback } from "./tracking.format";
import { suggestionsFor } from "./suggest";
import { pickRelevant } from "./relevance";
import { ShopOffer, ShopProduct, SourceLink } from "../ShopConnector/shopconnector.types";
import { ReturnsService } from "../Returns/returns.service";
import { StockAlertsService } from "../StockAlerts/stockalerts.service";
import { parseContact } from "../StockAlerts/stockalerts";
import { isVerified, phoneVerificationAttemptedButUnavailable, phoneVerificationUnavailable } from "../Verification/verification";
import { detectIntent, extractAmount, isIdentityMessage, extractOrderNumber, extractProductFilters, isConversationalQuery, isHealthProblem, isPriceQuestion, looksLikeClarifyingQuestion, parseBuyTarget, parseProductInfo, plausibleProductQuery, stripSearchFiller, usefulnessProductQuery } from "./chat.intent";
import { LISTING_FETCH_LIMIT, clearListing, nextListingBatch, startListing } from "./listing";
import { SessionMemoryService, renderMemory, SessionMemory } from "./session.memory";
// V4 modules
import { ContactService } from "../Contact/contact.service";
import { contactFacts, formatContactReply, hasAnyContact, SupportContacts } from "../Contact/contact.service";
import { GiftService } from "../Gift/gift.service";
import { LeadsService } from "../Leads/leads.service";
import { hasLeadNameLabel, isLeadDecline, parseLeadDetails, plausibleLeadName } from "../Leads/leads";
import { MenuAction, menuFor } from "../Menu/menu";
import { ReviewsService } from "../Reviews/reviews.service";
import { SettingsService } from "../Settings/settings.service";
import { ShoppingResult, ShoppingService } from "../Shopping/shopping.service";
import { runAnswering, type AnsweringResult } from "../Answering/answering.pipeline";
import { advisorSignals, dedupeSources, getClientRouting, hasTrialClaim, mirrorAnswerFor, sanitiseCards, type MirrorCard } from "../Mirror/mirror.service";
import { contactParty, fallbackTopic, greetingReply, helpReply, identityFacts, isCrossBusinessLeak, noMemoryReply } from "./business-fallback";
export interface ChatReply { sessionId: string; reply: string; intent: string; language: Lang; products: ShopProduct[]; recommendations: ShopProduct[]; sources: SourceLink[]; quickReplies: string[];
  /** V4: tap-to-shop menu actions for this reply (widget buttons / Messenger quick replies). */
  actions: MenuAction[]; /** V4: cart snapshot after a shopping action. */ cart?: ShoppingResult["cart"];
  /** V5.2: the product listing behind this reply has MORE pages — the
   *  widget renders its "See more" button; typed "see more" works too. */
  hasMore?: boolean;
  /** Answering process: learning-log id for thumbs feedback
   *  (POST /api/chat/feedback {logId, rating:"up"|"down"}). */
  answerLogId?: string; feedbackId?: string; faqEntryId?: string;
  answering?: { kind: string; confidence: number; faqEntryId?: string; staleFaqRefreshed?: boolean };
  /** Phase 2 mirror: structured product/package/service cards (image, name
   *  bn/en, price/compare, plan type, features, CTA link) for mirror-enabled
   *  clients. Empty for ordinary shop clients. */
  cards: MirrorCard[];
  /** Correction round: en / bn (Bengali script) / banglish (Roman Bangla). */
  replyScript?: ReplyScript;
  /** Phase 2 mirror internal state (snapshot served on source failure). */
  mirror?: { topic: string; snapshotServed: boolean; lastSuccessAt: string | null } }
/** Swiped product/package card entity carried with a quoted reply. */
export interface ReplyEntity { type?: string; id?: string | number; slug?: string;
  productSlug?: string; name?: string; nameBn?: string;
  price?: number | null; planType?: string | null; url?: string }
export interface ReplyQuote { role: "user" | "assistant"; content: string;
  entity?: ReplyEntity }
export interface ChatInput { sessionId?: string; visitorId?: string; message: string; area?: "inside" | "outside"; subtotal?: number; shopJwt?: string; phone?: string; orderNumber?: string; language?: Lang;
  /** V4 */ channel?: "web" | "messenger";
  /** Page the widget is embedded on (lead-summary source page). */
  pageUrl?: string;
  action?: { type: "add_to_cart" | "apply_coupon" | "product_details" | "see_more" | "track_shipment" | "track_order" | "offers" | "shipping" | "gift" | "support" | "browse" | "menu" | "about" | "lead"; productId?: string; variantId?: number; quantity?: number; code?: string; presetId?: string;
  /** V4.3: guest cart items for coupon eligibility (guests have no shop cart). */
  cartItems?: { productId: number; variantId: number; quantity: number }[] };
  /** V5.2: WhatsApp-style quoted reply — the earlier message (the
   *  customer's or the bot's) this message is replying TO. Sanitised in
   *  handle(): whitespace-collapsed, capped at 300 chars. */
  replyTo?: ReplyQuote;
  /** V6 K-04: INTERNAL ONLY — set by trusted server-side callers (never from
   *  the public widget payload; the zod schema does not accept it). Unlocks
   *  private-tier knowledge. A verified shopJwt also counts. */
  verifiedUser?: boolean }
/**
 * V4.5: widget chip / menu ROUTE actions → intents. The widget sends these
 * for its built-in suggestions and menu items so routing never depends on
 * the display label's wording or language.
 */
const CHIP_ACTION_INTENTS: Record<string, string> = {
  track_shipment: "tracking", track_order: "order_tracking", offers: "offers",
  shipping: "shipping", gift: "gift", support: "human", browse: "browse",
  menu: "menu", about: "about",
};
/**
 * V4.5: pending "which number?" state. When a customer taps "Track my
 * shipment" (or types it) with no number, the bot asks for the number and
 * remembers — the NEXT message in the session is consumed as that number
 * instead of being routed as a fresh request. Keyed like the lead asks.
 */
const pendingNumberAsk = new Map<string, "tracking" | "order_tracking">();
export const __pendingNumberAsk = pendingNumberAsk;
const money = (n?: number) => n === undefined ? "" : `${n} ${config.currency}`;
const fmtOffer = (o: ShopOffer) => {
  const bits = [o.title];
  if (o.code) bits.push(`code: ${o.code}`);
  if (o.discount) bits.push(`discount: ${o.discount}`);
  if (o.validFrom) bits.push(`from ${o.validFrom}`);
  if (o.validUntil) bits.push(`valid until ${o.validUntil}`);
  return bits.join(" — ");
};
/**
 * V4.4 — AI-first conversational answering. Before V4.4 almost every reply
 * was a fixed template and anything the intent rules didn't recognise was
 * forced through a literal product search ("could not find a product
 * matching 'are you a chat bot'"). Now, when an AI provider is configured,
 * conversational / browse / about / unrecognised messages are answered BY
 * THE AI, grounded in live shop facts (real products, prices, categories,
 * shipping fees) fetched through the ShopConnector — the AI may phrase and
 * reason, but prices/stock/fees only ever come from those facts. When no
 * AI is configured (or the call fails) callers fall back to templates.
 *
 * V4.7 — the one-line persona is REPLACED by the SOP (docs/AI-SOP.md,
 * implemented in Ai/ai.sop.ts): every composition below builds its system
 * prompt via buildSopSystemPrompt() — SOP core + the owner's additional
 * instructions (chatbot_ai_instructions) + the conversation memory — and
 * passes the recent message HISTORY into the call (AiCtx), so the AI
 * converses with context instead of answering each message cold.
 */
export interface AiCtx {
  script?: ReplyScript;
  nonShop?: boolean;
  businessType?: string;
  history?: { role: "user" | "assistant"; content: string }[];
  memoryText?: string;
  ownerInstructions?: string;
  /** V5.2: the quoted message this turn replies to (WhatsApp-style). */
  replyTo?: ReplyQuote;
}
const aiMessages = (lang: Lang, message: string, facts: string, ctx?: AiCtx, conversational = false) => {
  // V5.2: a quoted reply rides at the TOP of the customer's message, so
  // the AI reads the follow-up ("and its price?") against the exact
  // earlier message it answers — not against the whole history at once.
  const quoteLine = ctx?.replyTo
    ? `${ctx.replyTo.entity?.name ? `The customer swiped this ${ctx.replyTo.entity.type || "product/package"} card: ${ctx.replyTo.entity.name}${ctx.replyTo.entity.slug ? ` [slug: ${ctx.replyTo.entity.slug}]` : ""}${ctx.replyTo.entity.price !== null && ctx.replyTo.entity.price !== undefined ? ` [price: ${ctx.replyTo.entity.price}]` : ""}. Their message is ABOUT THIS EXACT entity — resolve "this / it / that / dam koto" against it, never another product/package.\n` : ""}The customer is replying to this earlier ${ctx.replyTo.role === "assistant" ? "message from you (the assistant)" : "message of theirs"}: «${ctx.replyTo.content}»\nTheir message below is ABOUT that quoted message — resolve "this / it / that" against it first.\n\n`
    : "";
  return [
  // Factual answers (aiCompose): the facts ride INSIDE the system prompt
  // (the V4.6 "FACTS FOR THIS ANSWER" shape — the grounding contract).
  // Conversational answers (aiConverse): the facts are DATA, not
  // instructions, so they travel as a user-role context block (the V4.6
  // shape) — the model then talks ABOUT the shop instead of reading the
  // catalogue out as a list next to the product cards.
  { role: "system" as const, content: buildSopSystemPrompt({ lang, facts: conversational ? undefined : facts, memoryText: ctx?.memoryText, ownerInstructions: ctx?.ownerInstructions, conversational, replyScript: ctx?.script, nonShop: ctx?.nonShop, businessType: ctx?.businessType }) },
  ...(ctx?.history || []).map(h => ({ role: h.role, content: h.content })),
  { role: "user" as const, content: conversational && facts ? `Context from the shop's real data:\n${facts}\n\nCustomer message: ${quoteLine}${message}` : `${quoteLine}${message}` },
  ];
};
async function shopFactsForAi(): Promise<{ facts: string; top: ShopProduct[]; categories: string[] }> {
  const [top, categories, qIn, qOut, contacts] = await Promise.all([
    ShopConnectorService.searchProducts("").catch(() => [] as ShopProduct[]),
    ShopConnectorService.listCategories().catch(() => [] as string[]),
    ShopConnectorService.shippingQuote("inside", 0).catch(() => null),
    ShopConnectorService.shippingQuote("outside", 0).catch(() => null),
    ContactService.getContacts().catch(() => null as SupportContacts | null),
  ]);
  const lines: string[] = [];
  if (categories.length) lines.push(`Categories in this shop: ${categories.join(", ")}`);
  if (top.length) lines.push(`Some products currently in the shop:\n${top.slice(0, 6).map(p => `• ${p.name} - ${money(p.price)}${p.stock !== undefined ? ` (${p.stock > 0 ? "in stock" : "out of stock"})` : ""}`).join("\n")}`);
  if (qIn) lines.push(`Delivery inside the city: ${money(qIn.fee)}, estimated ${qIn.eta}.`);
  if (qOut) lines.push(`Delivery outside the city: ${money(qOut.fee)}, estimated ${qOut.eta}.`);
  // V4.6: the "talk to a person" facts are the shop's REAL contact
  // channels (Contact module) — the old line quoted the generic
  // SUPPORT_CONTACT_TEXT template instead.
  const cf = contacts ? contactFacts(contacts) : "";
  lines.push(cf || `For anything else, customers can ${config.supportText.toLowerCase()}`);
  return { facts: lines.join("\n"), top, categories };
}
async function aiConverse(lang: Lang, message: string, facts: string, ctx?: AiCtx): Promise<string | null> {
  try {
    const out = await aiChat(aiMessages(lang, message, facts, ctx, true));
    const text = (out || "").trim();
    return text.length ? text : null;
  } catch { return null; }
}
/**
 * V4.6 — AI-FIRST replies. The user's verdict on V4.5 was that answers
 * still "come from the quick response" (fixed templates). From V4.6,
 * every non-guided-flow answer is COMPOSED BY THE AI from backend facts
 * gathered first (products, shipping quotes, flash-sale dates, tracking
 * status, contacts…): the facts block below is the only source the AI may
 * use for prices, dates, stock and statuses, and it must reproduce those
 * figures verbatim. Templates survive ONLY as the fallback when no AI is
 * configured / the call fails, and inside guided flows (gift / returns /
 * checkout steps) where exact wording matters. Streaming is unchanged —
 * the controller chunks the composed reply as before.
 */
async function aiCompose(lang: Lang, message: string, facts: string, fallback: string, ctx?: AiCtx): Promise<string> {
  try {
    const out = await aiChat(aiMessages(lang, message, facts, ctx));
    const text = (out || "").trim();
    return text.length ? text : fallback;
  } catch { return fallback; }
}
/** V4.6: shop date/time for customers — Asia/Dhaka by default (the shop's
 *  home timezone), formatted for the chat language. */
export function formatShopDateTime(iso: string | undefined, lang: Lang): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", { timeZone: process.env.CHATBOT_TIMEZONE || "Asia/Dhaka", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(d);
  } catch { return d.toISOString(); }
}
const stripHtml = (s?: string): string => (s || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
/**
 * V4.6 — per-session product context. "Tell me about THIS product" only
 * works if the bot remembers what it just showed: every reply that
 * attaches product cards records them here (last shown list), and opening
 * one product's details records it as last viewed. Context references
 * ("this", "it", "এটা") resolve to lastViewed ?? lastShown[0].
 */
export interface SessionProductContext { lastShown: ShopProduct[]; lastViewed?: ShopProduct }
const sessionProducts = new Map<string, SessionProductContext>();
export const __sessionProducts = sessionProducts;
export const rememberShownProducts = (key: string, products: ShopProduct[]) => {
  if (!products.length) return;
  const cur = sessionProducts.get(key) || { lastShown: [] };
  cur.lastShown = products.slice(0, 8);
  sessionProducts.set(key, cur);
};
export const rememberViewedProduct = (key: string, product: ShopProduct) => {
  const cur = sessionProducts.get(key) || { lastShown: [] };
  cur.lastViewed = product;
  if (!cur.lastShown.length) cur.lastShown = [product];
  sessionProducts.set(key, cur);
};
export const contextProduct = (key: string): ShopProduct | undefined => {
  const cur = sessionProducts.get(key);
  return cur?.lastViewed || cur?.lastShown?.[0];
};
/** Facts block for a product-details answer (fix 4): everything comes
 *  from the shop backend (detail payload + reviews summary) — the AI only
 *  words it. Usefulness text is appended by the caller when available. */
export function productFacts(p: ShopProduct, detail?: ShopProduct | null, reviews?: { count: number; average?: number } | null, usefulness?: string): string {
  const d = detail || p;
  const lines: string[] = [`Product: ${d.name}`];
  if (d.price !== undefined) lines.push(`Price: ${money(d.price)}${d.comparePrice && d.comparePrice > d.price ? ` (regular price ${money(d.comparePrice)})` : ""}`);
  if (d.stock !== undefined) lines.push(`Stock: ${d.stock > 0 ? `${d.stock} available (in stock)` : "out of stock"}`);
  if (d.category) lines.push(`Category: ${d.category}`);
  if (d.brand) lines.push(`Brand: ${d.brand}`);
  if (d.variants?.length) lines.push(`Variants: ${d.variants.map(v => `${v.label}${v.price !== undefined ? ` — ${money(v.price)}` : ""}${v.stock !== undefined ? ` (${v.stock > 0 ? "in stock" : "out of stock"})` : ""}`).join("; ")}`);
  const desc = stripHtml(d.description);
  if (desc) lines.push(`Description from the shop: ${desc.slice(0, 900)}`);
  if (reviews && reviews.count > 0) lines.push(`Customer rating: ${reviews.average !== undefined ? `${reviews.average}/5` : "rated"} from ${reviews.count} review${reviews.count === 1 ? "" : "s"}.`);
  if (usefulness) lines.push(`What it is good for: ${usefulness.slice(0, 700)}`);
  return lines.join("\n");
}
/**
 * V4.6: the product-DETAILS answer (fix 4). Facts are fetched from the
 * shop backend — the detail payload (description, variants), the reviews
 * summary, and the usefulness text (DB cache → web, via KnowledgeService)
 * — then the AI words them (fix 1); the fallback lists the same facts.
 */
async function productDetailsContext(clientKey: string, product: ShopProduct, lang: Lang) {
  const detail = (product.slug ? await ShopConnectorService.productBySlug(product.slug).catch(() => null) : null)
    || (product.id ? await ShopConnectorService.productById(product.id).catch(() => null) : null)
    || product;
  const reviews = await ShopConnectorService.getProductReviews(detail).catch(() => null);
  const use = await KnowledgeService.getUsefulness(clientKey, detail.name).catch(() => null);
  const facts = productFacts(product, detail, reviews, use?.found ? use.summary : undefined);
  const fallback = `${txt(lang, `Here are the details for ${detail.name}:`, `${detail.name}-এর বিবরণ:`)}\n${facts.split("\n").slice(1).join("\n")}`;
  return { detail, facts, fallback };
}
async function composeProductDetails(clientKey: string, product: ShopProduct, lang: Lang, message: string, ctx?: AiCtx): Promise<string> {
  const { facts, fallback } = await productDetailsContext(clientKey, product, lang);
  return aiCompose(lang, message, facts, fallback, ctx);
}
/**
 * V4.7 — the BUY flow's pending state + the last question any guided flow
 * asked. "i want to buy this" starts a purchase: confirm the product,
 * then ask the delivery area; the answer completes it (real cart for
 * logged-in customers, an honest total + checkout route for guests).
 * lastFlowPrompt powers the clarifying-question interception (SOP §5):
 * when a flow is waiting and the customer asks a QUESTION instead
 * ("which city?"), the bot answers it in context and repeats this prompt
 * — the flow's state is never consumed by the question.
 */
export interface PendingBuy { product: ShopProduct; step: "area"; cityName: string }
const pendingBuy = new Map<string, PendingBuy>();
export const __pendingBuy = pendingBuy;
const lastFlowPrompt = new Map<string, string>();
export const __lastFlowPrompt = lastFlowPrompt;
/** Parse a delivery-area answer: the shop's business-city name, "inside",
 *  "ঢাকা" etc. → inside; "outside" / another city / "বাইরে" → outside. */
export function parseAreaAnswer(msg: string, cityName?: string): "inside" | "outside" | null {
  const t = msg.trim().toLowerCase();
  if (!t || t.length > 60) return null;
  if (looksLikeClarifyingQuestion(msg)) return null; // a question is never an answer (SOP §5)
  if (/\boutside\b|বাইরে|শহরের বাইরে/.test(t)) return "outside";
  if (/\binside\b|ভিতরে|শহরের ভিতরে|ইনসাইড/.test(t)) return "inside";
  if (cityName && t.replace(/[?!.।\s]/g, "") === cityName.toLowerCase().replace(/\s/g, "")) return "inside";
  if (/\bdhaka\b|ঢাকা/.test(t) && (!cityName || /dhaka|ঢাকা/i.test(cityName))) return "inside";
  // Any OTHER place name while a business city is known means outside it
  // ("chattogram", "Sylhet") — but stay conservative: a short, word-only
  // answer with a real place-length token; anything else is a re-ask.
  if (cityName && !/[?]/.test(t)) {
    const words = t.replace(/[.,।]/g, "").split(/\s+/).filter(Boolean);
    if (words.length >= 1 && words.length <= 3 && words.every(w => /^[a-z\u0980-\u09FF-]+$/.test(w)) && words.some(w => w.length >= 4)) return "outside";
  }
  return null;
}
/**
 * V4.6 (fix 6, step c): when even the relaxed retries find nothing, ask
 * the AI for up to 2 likely-intended search terms (a misspelling fix).
 * GROUNDED: the terms are only ever re-searched against the shop — the
 * AI never names a product the shop didn't return. Junk/prose lines are
 * filtered out; no AI configured → no suggestions.
 */
async function suggestSearchTerms(query: string): Promise<string[]> {
  try {
    const out = await aiChat([
      { role: "system", content: "A customer searched a shop catalogue for the term below and found nothing — it may be misspelled. Reply with up to 2 alternative search terms (the most likely intended product names), one per line, and NOTHING else. If the term already looks correct, reply with nothing." },
      { role: "user", content: query }]);
    if (!out) return [];
    return out.split(/\n/).map(s => s.replace(/^[-*\d.)\s]+/, "").replace(/^["']|["']$/g, "").trim())
      .filter(s => s.length >= 3 && s.length <= 60 && !/AI-ANSWER|happy to help|search term/i.test(s)).slice(0, 2);
  } catch { return []; }
}
/* Monotonic per-process turn clock: question and answer must never
   share a createdAt (one createMany gave both the same timestamp, so
   history ordering by createdAt alone could reverse a turn on reopen). */
let lastTurnTs = 0;
async function persist(sessionId: string | undefined, clientKey: string, visitorId: string | undefined, userMsg: string, reply: ChatReply, channel: string = "web", replyTo?: ReplyQuote) {
  try {
    const session = sessionId
      ? await prisma.chatSession.upsert({ where: { id: sessionId }, create: { id: sessionId, clientKey, visitorId, channel }, update: {} })
      : await prisma.chatSession.create({ data: { clientKey, visitorId, channel } });
    const turnTs = Math.max(Date.now(), lastTurnTs + 2);
    lastTurnTs = turnTs + 1;
    await prisma.chatMessage.createMany({ data: [
      // V5.2: the quote rides in the user row's metadata JSON (the column
      // already exists — no migration), so transcripts keep WHICH message
      // was replied to, not just the follow-up text.
      { sessionId: session.id, role: "user", content: userMsg, createdAt: new Date(turnTs), ...(replyTo ? { metadata: { replyTo } as any } : {}) },
      { sessionId: session.id, role: "assistant", content: reply.reply, intent: reply.intent, createdAt: new Date(turnTs + 1),
        ...(reply.answerLogId || reply.cards?.length ? { metadata: { answerLogId: reply.answerLogId || null, faqEntryId: reply.faqEntryId || null, answering: reply.answering || null, cards: reply.cards || [], mirror: reply.mirror || null } as any } : {}) } ] });
    return session.id;
  } catch { return sessionId || "ephemeral-session"; }
}
/** V5.3: the "this shop doesn't carry X — want me to note it down?" pitch is made at most twice per session and never
 *  twice within 15 minutes (V5.2 repeated it after every unmatched message, which read as a generic canned reply). */
const leadPitches = new Map<string, { n: number; at: number }>();
const canPitch = (k: string): boolean => { const p = leadPitches.get(k); return !p || (p.n < 2 && Date.now() - p.at > 15 * 60_000); };
const notePitch = (k: string): void => { const p = leadPitches.get(k); leadPitches.set(k, { n: (p?.n || 0) + 1, at: Date.now() }); };
export const ChatService = {
  async handle(clientKey: string, rawInput: ChatInput): Promise<ChatReply> {
    // V3: ensure a stable session id up-front so the multi-step return flow
    // can key its state to this conversation from the very first message.
    const dir = extractLanguageDirective(rawInput.message);   // V5.3: "write me in Bengali" / "…details in English"
    const base: ChatInput = rawInput.sessionId ? rawInput : { ...rawInput, sessionId: rawInput.visitorId || `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` };
    // A message that is ONLY the instruction stays whole (it becomes the `language` intent); one that carries a real request
    // ("write me <product> details in English") is routed on the request with the instruction removed.
    const input: ChatInput = dir && !dir.pure ? { ...base, message: dir.stripped } : base;
    let lang: Lang = input.language || detectLanguage(input.message);
    const channel: "web" | "messenger" = input.channel || "web";
    const detected = detectIntent(input.message);
    let { intent, trackingNumber, orderNumber, exchange } = detected;
    if (dir?.pure) intent = "language";
    let reply = ""; let products: ShopProduct[] = []; let recommendations: ShopProduct[] = []; let sources: SourceLink[] = []; let unanswered = false;
    let flowQuickReplies: string[] | undefined; let handledByFlow = false;
    let shopUnavailable = false; let hadNoResults = false;
    let cart: ShoppingResult["cart"]; let replyIntent = intent as string;
    let cards: MirrorCard[] = []; let mirrorMeta: ChatReply["mirror"];
    // V5.2: does the listing behind this reply have another page? Drives
    // ChatReply.hasMore → the widget's "See more" button.
    let listingHasMore = false;
    // V5.2: sanitise the quoted reply (WhatsApp-style): collapse
    // whitespace, cap at 300 chars, drop it entirely when empty. The
    // role is coerced to the enum — anything else becomes "assistant".
    const replyTo: ReplyQuote | undefined = (() => {
      const c = typeof rawInput.replyTo?.content === "string" ? rawInput.replyTo.content.replace(/\s+/g, " ").trim().slice(0, 300) : "";
      if (!c) return undefined;
      const rawE: any = rawInput.replyTo?.entity;
      const str = (v: unknown, cap: number) => typeof v === "string" && v.trim()
        ? v.replace(/\s+/g, " ").trim().slice(0, cap) : undefined;
      const entity: ReplyEntity | undefined = rawE && typeof rawE === "object" ? {
        type: str(rawE.type, 40),
        id: rawE.id !== undefined && rawE.id !== null ? String(rawE.id).slice(0, 120) : undefined,
        slug: str(rawE.slug, 160), productSlug: str(rawE.productSlug, 160),
        name: str(rawE.name, 200), nameBn: str(rawE.nameBn, 200),
        price: typeof rawE.price === "number" && Number.isFinite(rawE.price) && rawE.price >= 0
          ? rawE.price : undefined,
        planType: str(rawE.planType, 60),
        url: str(rawE.url, 500),
      } : undefined;
      return { role: rawInput.replyTo?.role === "user" ? "user" as const : "assistant" as const,
        content: c, ...(entity?.name || entity?.slug ? { entity } : {}) };
    })();
    // V4 settings-driven toggles (resolved shop > DB > .env; best-effort).
    const resolved = await SettingsService.getResolved(clientKey).catch(() => null);   // V5.4: per-client overrides
    const menuEnabled = resolved ? resolved.menuEnabled !== false : true;
    const leadCaptureEnabled = resolved ? resolved.leadCaptureEnabled !== false : true;
    const sessionKey = `${clientKey}:${input.sessionId}`;
    // V4.7 CONVERSATION MEMORY: load the session's structured memory
    // (rehydrated from the DB after a restart) and build the AI context
    // for this turn — recent history + memory rendering + the owner's
    // additional SOP instructions. Every aiCompose/aiConverse below
    // receives it, so the AI answers WITH the conversation, not cold.
    const mem: SessionMemory = await SessionMemoryService.get(clientKey, input.sessionId as string).catch(() => ({ lastShown: [], topics: [], history: [] }));
    // Stored sentence-as-name from older sessions never echoes again.
    if (mem.customer?.name && !plausibleLeadName(mem.customer.name))
      mem.customer = { ...mem.customer, name: undefined };
    // Correction round: per-message language/script. A CLEAR signal in
    // THIS message (English words / Bengali script / Banglish markers)
    // beats the widget-supplied language (live bug: site default "bn"
    // forced Bangla replies to English questions) and the sticky
    // language. Ambiguous messages ("yes.", a name, a number) keep the
    // previous script. An explicit directive ("reply in English") is a
    // standing preference; Banglish still answers in Roman Bangla.
    // Swiped product/package card: that entity is now in focus, so
    // "dam koto?" / "tell me more" / lead interest resolve to it.
    if (replyTo?.entity?.name) {
      mem.lastEntity = { slug: replyTo.entity.productSlug || replyTo.entity.slug,
        name: replyTo.entity.name, topic: replyTo.entity.type || "product" };
      mem.contextProduct = { id: replyTo.entity.id !== undefined ? String(replyTo.entity.id) : undefined, name: replyTo.entity.name,
        price: replyTo.entity.price ?? undefined };
    }
    const script: ReplyScript = dir
      ? (dir.lang === "bn" && detectReplyScript(input.message) === "banglish" ? "banglish" : dir.lang)
      : resolveReplyScript(input.message, {
          previous: mem.replyScript || (mem.language as Lang | undefined),
          supplied: input.language, pref: mem.languagePref });
    lang = scriptToLang(script);
    // Business-type routing guard: agency/informative/mirror clients are
    // NOT shops — no catalogue/flash/coupon/cart/stock routing for them.
    const routing = await getClientRouting(clientKey).catch(() => null);
    const nonShop = routing?.nonShop === true;
    const bizType = routing?.businessType;
    // Who contacts the visitor after a lead, per business type
    // (school office / manager / team) — never a generic "team" for a
    // school, never "confirm the package" outside the agency.
    const partyEn = contactParty(bizType, "en");
    const partyEnCap = partyEn.charAt(0).toUpperCase() + partyEn.slice(1);
    const partyBn = contactParty(bizType, "bn");
    const partyBanglish = contactParty(bizType, "banglish");
    const partyBanglishCap = partyBanglish.charAt(0).toUpperCase() + partyBanglish.slice(1);
    const aiCtx: AiCtx = {
      script, nonShop, businessType: bizType,
      history: mem.history.slice(-12),
      memoryText: renderMemory(mem),
      ownerInstructions: resolved?.aiInstructions || "",
      replyTo,
    };
    // Lead summary context (portal note + own-client WebCraft forward):
    // recent turns incl. this message, language/script, channel, source
    // page and the entity in focus. Sanitised/capped in the Leads module.
    const leadContextFor = (interest?: string, source?: string) => ({
      interest, source, channel, language: script, intent: String(intent),
      landingPage: input.pageUrl,
      conversation: [...mem.history.slice(-7),
        { role: "user" as const, content: input.message }],
    });
    // ── ANSWERING PROCESS (owner-locked): informational / problem /
    // product questions run problem → AI core words+queries → saved
    // quick index (memory+product+FAQ) → ALL matched data → AI unified
    // answer. Stored FAQ answer only on a matched stored question;
    // low confidence → one clarifying question. Money/order/security
    // flows (cart/order/gift/lead/tracking steps) never enter it.
    let answeringLogId: string | undefined;
    let answeringFaqId: string | undefined;
    let answeringMeta: ChatReply["answering"];
    let verifiedUserCache: boolean | undefined;
    const pipelineAnswer = async (opts: {
      extraFacts?: string; knownProducts?: ShopProduct[]; skipFaq?: boolean; fallbackReply?: string;
    } = {}): Promise<AnsweringResult | null> => {
      try {
        if (verifiedUserCache === undefined)
          verifiedUserCache = input.verifiedUser === true
            || (input.shopJwt ? !!(await SettingsService.verifyShopUser(input.shopJwt).catch(() => null)) : false);
        const result = await runAnswering({
          clientKey, message: input.message, lang, intent: String(intent),
          sessionId: input.sessionId, history: aiCtx.history,
          memoryText: aiCtx.memoryText, ownerInstructions: aiCtx.ownerInstructions,
          replyTo, verifiedUser: verifiedUserCache, nonShop, businessType: bizType, replyScript: script,
          extraFacts: opts.extraFacts, knownProducts: opts.knownProducts, skipFaq: opts.skipFaq, fallbackReply: opts.fallbackReply,
        });
        if (result.kind !== "none") {
          reply = result.reply;
          if (result.products.length) products = result.products;
          else if (opts.knownProducts?.length && result.kind !== "clarify") products = opts.knownProducts;
          if (result.sources.length) sources = result.sources;
          answeringLogId = result.learningLogId;
          answeringFaqId = result.faqEntryId;
          answeringMeta = { kind: result.kind, confidence: result.confidence,
            faqEntryId: result.faqEntryId, staleFaqRefreshed: result.staleFaqRefreshed };
        }
        return result;
      } catch { return null; }
    };
    // ── PHASE 2 MIRROR: mirror-enabled clients (own WebCraft bot) answer
    // product/pricing/package/feature/service + FAQ/process/contact from
    // the synced public snapshot: unified answer via the answering pipeline
    // (stale stored FAQ skipped — prices must be the synced ones) + cards[].
    // No snapshot / mirror off / other topic -> null -> master fallback below.
    // Guided flows and structured actions always win.
    // ── LEAD INTENT + "yes." CONTINUATION (non-shop/mirror clients):
    // "kinte chai" / "i want to take it. my name it Towfiq" starts a lead
    // (name captured, phone optional, lead created when contact given);
    // a bare "yes." after an offer/custom-quote question continues it.
    // Never a catalogue failure, never a cart/delivery flow.
    const isYesEarly = (msg: string) =>
      /^(yes|yeah|yep|sure|ok|okay|ji|ha|hmm|ঠিক আছে|হ্যাঁ|জি)[.!\s]*$/i.test(msg.trim());
    const pendingAskNow = LeadsService.getPendingLeadAsk(sessionKey);
    // A pending lead ask must never trap a clear new question: only a
    // phone/email, a bare yes, or a plausible name-only answer belongs
    // to the ask; anything else clears it and is answered normally.
    const plausibleNameOnly = (msg: string): boolean => {
      const d = parseLeadDetails(msg);
      if (!d.name || d.phone || d.email) return false;
      if (hasLeadNameLabel(msg)) return true;
      // A clear request ("পণ্য দেখান", browse/search/offers…) is never a name.
      // A short Bengali name ("রহিম উদ্দিন") classifies as product_search
      // (any Bengali words look product-like) — in a pending lead ask
      // it is the name half, so product_search is allowed through the
      // word/request guards below instead of clearing the ask.
      if (!["unknown", "buy", "human", "product_search"].includes(intent)) return false;
      if (/পণ্য|সেবা|দেখান|দাম|প্যাকেজ|অফার|কী|কি|চাই|আছে|স্কুল|এলিট|চ্যাটবট|ওয়েবক্রাফট|ভর্তি|বেতন|ফি|নোটিশ|ক্লাস|অফিস|কথা|যোগাযোগ|কল করুন/.test(d.name)) return false;
      // Topic words are questions, never a person's name ("Fees" was
      // captured as a name after a lead ask).
      if (/^(fees?|admission|notices?|classes|contact|office|tuition|routine|call( me)?|talk to (the )?office)$/i.test(msg.trim())) return false;
      // A bare yes/no/thanks is a continuation, never a person's name
      // ("yes" after a lead offer was captured as the name "yes").
      if (/^(yes|yeah|yep|sure|ok|okay|ji|ha|hmm|no|thanks|thank you|ঠিক আছে|হ্যাঁ|জি|না|ধন্যবাদ)[.!\s]*$/i.test(msg.trim())) return false;
      const words = d.name.trim().split(/\s+/);
      return words.length <= 3
        && !/(ki|koto|ache|chai|ponno|product|package|price|dam|offer|what|show|tell|school|chatbot|elite|webcraft|domain|number|correct|more|about|jonno|kichu)/i.test(d.name);
    };
    if (pendingAskNow && !isYesEarly(input.message)
        && !parseLeadDetails(input.message).phone
        && !parseLeadDetails(input.message).email
        && !plausibleNameOnly(input.message)
        && !hasLeadNameLabel(input.message)
        && !/my name|i am|i'm|call me|naam|নাম/i.test(input.message)) {
      LeadsService.clearPendingLeadAsk(sessionKey);
    }
    const isYes = /^(yes|yeah|yep|sure|ok|okay|ji|ha|hmm|ঠিক আছে|হ্যাঁ|জি)[.!\s]*$/i.test(input.message.trim());
    const lastAssistant = [...mem.history].reverse().find((h) => h.role === "assistant")?.content || "";
    const offerWasAsked = Boolean(mem.pendingLeadOffer || pendingAskNow)
      || /(leave your name|custom quote|shall i|want me to|contact you|নাম ও ফোন|কাস্টম কোট)/i.test(lastAssistant);
    if (nonShop && leadCaptureEnabled && !dir?.pure && !input.action?.type
        && !GiftService.hasFlow(sessionKey) && !ReturnsService.hasFlow(sessionKey)) {
      const leadDetails = parseLeadDetails(input.message);
      const leadContext = pendingAskNow || mem.pendingLeadOffer;
      if (leadContext && (leadDetails.phone || leadDetails.email) && !isLeadDecline(input.message)) {
        // Name/phone after support/yes/take-it/offer — one message
        // ("Towfiq, 01681164841") or the phone half of separate messages
        // ("Name: Towfiq" then "Mobile; 016…"): capture + persist + confirm,
        // never generic help. Name may already be in session memory.
        const interest = pendingAskNow?.productInterest || mem.pendingLeadOffer?.interest || mem.lastEntity?.name;
        const name = leadDetails.name || mem.customer?.name;
        const leadSource = pendingAskNow?.source || mem.pendingLeadOffer?.source || "offer_followup";
        const lead = await LeadsService.upsertLead(clientKey, {
          name: pendingAskNow?.phone && pendingAskNow?.name ? pendingAskNow.name : (name || pendingAskNow?.name),
          phone: leadDetails.phone || pendingAskNow?.phone,
          email: leadDetails.email || pendingAskNow?.email, channel,
          source: leadSource,
          productInterest: interest, optIn: true,
          context: leadContextFor(interest, leadSource) });
        // Phone-only save: keep the ask open (carrying name+phone) so a
        // later email-only message merges into this lead — the WebCraft
        // forward stays queued until then. A clear new question still
        // clears the ask above, so chat is never trapped.
        if (lead && !lead.email && lead.phone)
          LeadsService.setPendingLeadAsk(sessionKey, {
            productInterest: interest, channel, source: leadSource,
            name: lead.name || name, phone: lead.phone });
        else LeadsService.clearPendingLeadAsk(sessionKey);
        mem.pendingLeadOffer = undefined;
        if (lead) mem.customer = { name, phone: leadDetails.phone || mem.customer?.phone,
          email: leadDetails.email || mem.customer?.email };
        const contactShown = leadDetails.phone || leadDetails.email || "";
        reply = lead
          ? txt3(script,
            `Thank you${name ? `, ${name}` : ""} — saved (${contactShown}). ${partyEnCap} will contact you${interest ? ` about ${interest}` : ""}. Anything else I can help with?`,
            `ধন্যবাদ${name ? `, ${name}` : ""} — সেভ করা হয়েছে (${contactShown})। ${partyBn} যোগাযোগ করবে${interest ? ` (${interest} সম্পর্কে)` : ""}। আর কিছু জানতে চান?`,
            `Dhonnobad${name ? `, ${name}` : ""} — save kora hoyeche (${contactShown}). ${partyBanglishCap} jogajog korbe${interest ? ` (${interest} somporke)` : ""}. Ar kichu jante chan?`)
          : txt3(script, "I couldn't save those details — please check the phone number or email and try again, or just keep chatting.",
            "তথ্যগুলো সেভ করতে পারিনি — ফোন নম্বর বা ইমেইল মিলিয়ে আবার চেষ্টা করুন, অথবা শুধু কথা চালিয়ে যান।",
            "Totthogulo save korte parini — phone number ba email miliye abar chesta korun, othoba shudhu kotha chaliye jan.");
        handledByFlow = true; replyIntent = "lead_capture";
      } else if (mem.pendingLeadOffer && !pendingAskNow && plausibleNameOnly(input.message)) {
        // Name half first after an offer/support answer: keep it, ask phone.
        const interest = mem.pendingLeadOffer.interest || mem.lastEntity?.name;
        if (leadDetails.name) mem.customer = { ...mem.customer, name: leadDetails.name };
        LeadsService.setPendingLeadAsk(sessionKey, {
          productInterest: interest, channel, source: mem.pendingLeadOffer.source });
        mem.pendingLeadOffer = undefined;
        reply = txt3(script,
          `Thank you${leadDetails.name ? `, ${leadDetails.name}` : ""}. Please share your phone number (or email) so ${partyEn} can contact you${interest ? ` about ${interest}` : ""}.`,
          `ধন্যবাদ${leadDetails.name ? `, ${leadDetails.name}` : ""}। ${partyBn} যাতে যোগাযোগ করতে পারে${interest ? ` (${interest} সম্পর্কে)` : ""}, আপনার ফোন নম্বর (অথবা ইমেইল) দিন।`,
          `Dhonnobad${leadDetails.name ? `, ${leadDetails.name}` : ""}. ${partyBanglishCap} jate jogajog korte pare${interest ? ` (${interest} somporke)` : ""}, apnar phone number (othoba email) din.`);
        handledByFlow = true; replyIntent = "lead_capture";
      } else if (isYes && offerWasAsked) {
        const interest = mem.pendingLeadOffer?.interest || pendingAskNow?.productInterest || mem.lastEntity?.name;
        LeadsService.setPendingLeadAsk(sessionKey, {
          productInterest: interest, channel,
          source: mem.pendingLeadOffer?.source || pendingAskNow?.source || "offer_followup" });
        mem.pendingLeadOffer = undefined;
        reply = mem.customer?.name
          ? txt3(script,
            `Thank you, ${mem.customer.name}. Please share your phone number (or email) so ${partyEn} can contact you${interest ? ` about ${interest}` : ""}.`,
            `ধন্যবাদ, ${mem.customer.name}। ${partyBn} যাতে যোগাযোগ করতে পারে${interest ? ` (${interest} সম্পর্কে)` : ""}, আপনার ফোন নম্বর (অথবা ইমেইল) দিন।`,
            `Dhonnobad, ${mem.customer.name}. ${partyBanglishCap} jate jogajog korte pare${interest ? ` (${interest} somporke)` : ""}, apnar phone number (othoba email) din.`)
          : txt3(script,
            `Of course. Please leave your name and phone number (or email) here and ${partyEn} will contact you${interest ? ` about ${interest}` : ""}.`,
            `অবশ্যই। আপনার নাম ও ফোন নম্বর (অথবা ইমেইল) এখানে দিন, ${partyBn} যোগাযোগ করবে${interest ? ` (${interest} সম্পর্কে)` : ""}।`,
            `Obosshoi. Apnar naam o phone number (othoba email) ekhane din, team jogajog korbe${interest ? ` (${interest} somporke)` : ""}.`);
        handledByFlow = true; replyIntent = "lead_capture";
      } else if (intent === "buy") {
        // A fresh buy message replaces any pending ask (cleared above
        // when it was a clear new request) with CURRENT interest.
        const details = parseLeadDetails(input.message);
        // The product NAMED in this message wins ("আমি স্কুল ওএস
        // কিনতে চাই" → interest "স্কুল ওএস"), never a stale remembered
        // entity and never the visitor's whole sentence echoed back.
        // School/apartment interest is their own topic (admission,
        // maintenance…), never a remembered product/package entity.
        const buyTarget = parseBuyTarget(input.message);
        const namedInterest = buyTarget?.name || undefined;
        // Current message wins: a generic "একটি প্যাকেজ কিনতে চাই"
        // names nothing, so interest stays generic — never the stale
        // remembered স্কুল ওএস. Only an explicit context reference
        // ("এটা কিনতে চাই" / "buy this") resolves to the last entity.
        const interest = bizType === "school" || bizType === "apartment"
          ? fallbackTopic(bizType, input.message) || undefined
          : namedInterest || (buyTarget?.contextRef ? mem.lastEntity?.name : undefined);
        if (interest && bizType !== "school" && bizType !== "apartment"
            && mem.lastEntity?.name?.toLowerCase() !== interest.toLowerCase())
          mem.lastEntity = { name: interest, topic: "buy" };
        if (details.name) mem.customer = { ...mem.customer, name: details.name };
        if (details.phone || details.email) {
          const lead = await LeadsService.upsertLead(clientKey, {
            name: details.name || mem.customer?.name, phone: details.phone, email: details.email,
            channel, source: "buy_intent", productInterest: interest, optIn: true,
            context: leadContextFor(interest, "buy_intent") });
          mem.customer = { name: details.name || mem.customer?.name,
            phone: details.phone || mem.customer?.phone, email: details.email || mem.customer?.email };
          if (lead && !lead.email && lead.phone)
            LeadsService.setPendingLeadAsk(sessionKey, {
              productInterest: interest, channel, source: "buy_intent",
              name: lead.name || details.name, phone: lead.phone });
          reply = lead
            ? txt3(script,
              `Thank you${details.name || mem.customer?.name ? `, ${details.name || mem.customer?.name}` : ""} — saved (${details.phone || details.email}). ${partyEnCap} will contact you${interest ? ` about ${interest}` : ""} ${bizType === "webcraft" ? " to confirm the package and next steps" : ""}. Anything else I can help with?`,
              `ধন্যবাদ${details.name || mem.customer?.name ? `, ${details.name || mem.customer?.name}` : ""} — সেভ করা হয়েছে (${details.phone || details.email})। ${partyBn} যোগাযোগ করবে${interest ? ` (${interest})` : ""}। আর কিছু জানতে চান?`,
              `Dhonnobad${details.name || mem.customer?.name ? `, ${details.name || mem.customer?.name}` : ""} — save kora hoyeche (${details.phone || details.email}). ${partyBanglishCap} jogajog korbe${interest ? ` (${interest})` : ""}. Ar kichu jante chan?`)
            : txt3(script, "I couldn't save those details — please check the phone number or email and try again, or just keep chatting.",
              "তথ্যগুলো সেভ করতে পারিনি — ফোন নম্বর বা ইমেইল মিলিয়ে আবার চেষ্টা করুন, অথবা শুধু কথা চালিয়ে যান।",
              "Totthogulo save korte parini — phone number ba email miliye abar chesta korun, othoba shudhu kotha chaliye jan.");
        } else {
          LeadsService.setPendingLeadAsk(sessionKey, { productInterest: interest, channel, source: "buy_intent" });
          // Natural acknowledgement of the interest — improvised
          // around the named product, never the visitor's sentence
          // repeated back at them.
          const knownName = details.name || mem.customer?.name;
          reply = txt3(script,
            `${knownName ? `Thank you, ${knownName}. ` : "Great choice! "}${interest ? `To get you started with ${interest}, ` : "To get you started, "}please share ${knownName ? "your phone number (or email)" : "your name and phone number (or email)"} so ${partyEn} can contact you${bizType === "webcraft" ? " and confirm the package and next steps" : ""}.`,
            `${knownName ? `ধন্যবাদ, ${knownName}। ` : "দারুণ সিদ্ধান্ত! "}${interest ? `${interest} নিয়ে এগিয়ে যেতে ` : "এগিয়ে যেতে "}আপনার ${knownName ? "ফোন নম্বর (অথবা ইমেইল)" : "নাম ও ফোন নম্বর (অথবা ইমেইল)"} দিন — ${partyBn} যোগাযোগ করে ${bizType === "webcraft" ? "প্যাকেজ ও পরের ধাপ নিশ্চিত করবে" : "বিস্তারিত জানাবে"}।`,
            `${knownName ? `Dhonnobad, ${knownName}. ` : "Darun siddhanto! "}${interest ? `${interest} niye egiye jete ` : "Egiye jete "}apnar ${knownName ? "phone number (othoba email)" : "naam o phone number (othoba email)"} din — ${partyBanglish} jogajog kore ${bizType === "webcraft" ? "package o porer dhap nishchit korbe" : "bistarito janabe"}.`);
        }
        handledByFlow = true; replyIntent = "lead_capture";
      }
    }
    // ── PHASE 2 MIRROR (correction round): mirror-first for list/offers/
    // pricing/entity/domain/contact topics, incl. chip browse/offers.
    const mirrorActionOk = !input.action?.type
      || ["browse", "offers", "about", "support", "menu"].includes(input.action.type);
    if (!handledByFlow && !dir?.pure && !isIdentityMessage(input.message) && mirrorActionOk
        && !GiftService.hasFlow(sessionKey) && !ReturnsService.hasFlow(sessionKey)
        && !pendingBuy.has(sessionKey) && !pendingNumberAsk.has(sessionKey)
        && !LeadsService.getPendingLeadAsk(sessionKey)) {
      const mirror = await mirrorAnswerFor(clientKey, input.message, lang, {
        script, contextEntity: mem.lastEntity, lastTopic: mem.lastTopic,
        quotedEntity: replyTo?.entity,
        historyTexts: mem.history.map((h) => h.content),
      }).catch(() => null);
      if (mirror) {
        if (mirror.deterministic) reply = mirror.fallback;
        else {
          const res = await pipelineAnswer({ extraFacts: mirror.facts, skipFaq: true, fallbackReply: mirror.fallback });
          if (!res || res.kind === "none" || res.kind === "clarify")
            reply = await aiCompose(lang, input.message, mirror.facts, mirror.fallback, aiCtx);
          // Reply guard: an AI rewrite that slips into shop-failure
          // language or the wrong script is replaced by the grounded
          // fallback (cards/prices identical either way).
          const shopFail = /(catalogue|catalog) (is )?(unreachable|unavailable)|couldn'?t load the catalogue|trouble reaching the shop|flash sale|coupon code|add to (your )?cart|out of stock|ক্যাটালগ.*(পারছি না|লোড)|ফ্ল্যাশ সেল|কুপন/i.test(reply);
          const wrongScript = (script === "en" && /[\u0980-\u09FF]/.test(reply.replace(/\u09f3[\u09e6-\u09ef,]+/g, "")))
            || (script === "banglish" && /[\u0980-\u09FF]{4,}/.test(reply.replace(/\u09f3[\u09e6-\u09ef,]+/g, "")));
          const englishList = script === "banglish" && /^Here (is|are)\b/m.test(reply);
          // Advisor tone guard: a harsh list-dump opening ("Here is X
          // and its packages:", "Here are our products…") is replaced
          // by the grounded advisor fallback (same prices/links/cards).
          const harshDump = /^\s*Here (is|are)\b[^\n]{0,80}\b(packages?|products?|services?|pricing|offers?)\b[^\n]*:/im.test(reply)
            || /\band its packages\s*:/i.test(reply);
          // Transcript guard: highlighted-push, unproven trial, feature
          // group prefixes, or future features claimed current in an AI
          // rewrite -> grounded fallback (same cards/prices).
          const sig = advisorSignals(input.message);
          const recAt = Math.max(reply.toLowerCase().lastIndexOf("suggest"),
            reply.toLowerCase().lastIndexOf("recommend"), reply.lastIndexOf("পরামর্শ"),
            reply.toLowerCase().lastIndexOf("poramorsho"));
          const recSegment = recAt >= 0 ? reply.slice(recAt) : "";
          const highlightedPush = /highlighted package|হাইলাইট করা প্যাকেজ|highlight kora package/i.test(reply)
            || (!sig.oneTime && !sig.scale && mirror.cards.some((c) =>
              c.highlighted && c.type === "package"
              && !/SUBSCRIPTION|MONTHLY|RECURRING/i.test(c.planType || "")
              && recSegment.toLowerCase().includes(
                (c.name.split("—").pop() || c.name).trim().toLowerCase())));
          const trialSlip = hasTrialClaim(reply)
            && !mirror.cards.some((c) => (c.trialDays ?? 0) > 0);
          const prefixSlip = /(?:^|[•\-\n]\s*)(?:storefront(?:\s*&\s*shopping)?|catalog(?:ue)?|chatbot|স্টোরফ্রন্ট|ক্যাটালগ|চ্যাটবট)\s*[:：]/im.test(reply);
          const futureSlip = reply.split(/(?<=[.!?।])\s+|\n+/).some((seg) =>
            /\bgift\s*(?:mode|wrapping|wrap)\b|\b(?:image|photo|picture)\s+search\b|গিফট/i.test(seg)
            && !/coming soon|শীঘ্রই|future|আসছে/i.test(seg));
          if (shopFail || wrongScript || englishList || harshDump || highlightedPush
            || trialSlip || prefixSlip || futureSlip || !reply.trim()) reply = mirror.fallback;
        }
        products = []; // structured mirror cards replace shop product cards
        cards = sanitiseCards(mirror.cards);
        mirrorMeta = { topic: mirror.topic, snapshotServed: mirror.snapshotServed, lastSuccessAt: mirror.lastSuccessAt };
        sources = dedupeSources(mirror.sources, 4);
        if (mirror.topic === "domain" && mirror.deterministic && !mirror.sources.length)
          unanswered = true; // honest unknown -> learning queue
        if (mirror.entity) mem.lastEntity = { ...mirror.entity, topic: mirror.topic };
        mem.lastTopic = mirror.topic;
        if (mirror.leadOffer && leadCaptureEnabled) {
          if (mirror.topic === "contact") {
            // Support: the reply already asks for name/phone, so the ask
            // is live — separate "Name: …" / "Mobile; …" messages capture.
            // A clear new question still clears it (early guard above).
            LeadsService.setPendingLeadAsk(sessionKey, {
              productInterest: mirror.leadOffer.interest, channel, source: "support" });
            mem.pendingLeadOffer = mirror.leadOffer;
          } else {
            // Offer only — a bare "yes." converts it to an ask above;
            // setting the ask here would trap the next real question.
            mem.pendingLeadOffer = mirror.leadOffer;
          }
        }
        handledByFlow = true; replyIntent = `mirror_${mirror.topic}`;
      }
    }
    // ── NON-SHOP GUARD: whatever the intent rules called it, a non-shop
    // client (school/apartment/agency/informative/generic/real-estate/
    // mirror) is answered from ITS OWN memory + live unified route, or
    // an honest business-type no-memory reply with a lead/contact
    // route — never shop catalogue/flash/coupon/cart/stock/delivery
    // language, never a shop search, and for school/apartment never
    // Elite/WebCraft products or packages. Greeting/help(menu)/about
    // have their own per-type branches below; human/contact too.
    const guardIntent = input.action?.type
      ? CHIP_ACTION_INTENTS[input.action.type] || intent : intent;
    if (!handledByFlow && nonShop && !dir?.pure
        && !GiftService.hasFlow(sessionKey) && !ReturnsService.hasFlow(sessionKey)
        && !pendingBuy.has(sessionKey) && !pendingNumberAsk.has(sessionKey)
        && !LeadsService.getPendingLeadAsk(sessionKey)
        && !["lead", "add_to_cart", "apply_coupon", "see_more"].includes(input.action?.type || "")
        && !["greeting", "smalltalk", "language", "human", "menu", "about"].includes(guardIntent)) {
      const knowledgeFirst = ["unknown", "solution", "product_search",
        "product_details", "usefulness", "browse", "offers",
        "recommend", "reviews"].includes(guardIntent)
        || ["browse", "offers"].includes(input.action?.type || "");
      let answered = false;
      if (knowledgeFirst) {
        const res = await pipelineAnswer({});
        if (res && (res.kind === "answer" || res.kind === "faq" || res.kind === "clarify")
            && !isCrossBusinessLeak(bizType, reply)) {
          products = []; cards = [];
          sources = dedupeSources(sources, 4);
          answered = true;
        }
      }
      if (!answered) {
        unanswered = true; // learning queue: owner/client answers in dashboard
        products = []; cards = []; sources = [];
        reply = noMemoryReply({ businessType: bizType, script, message: input.message,
          leadCaptureEnabled,
          entityName: bizType === "webcraft" ? mem.lastEntity?.name : undefined });
        if (leadCaptureEnabled) {
          mem.pendingLeadOffer = {
            interest: fallbackTopic(bizType, input.message)
              || (bizType === "webcraft" ? mem.lastEntity?.name : undefined),
            source: "nonshop_guard" };
        }
      }
      handledByFlow = true; replyIntent = answered ? "knowledge" : "lead_capture";
    }
    // V4.7 guard: a "product search" whose text is ALL filler (the search
    // regexes stripped the nouns, e.g. "give me products") is a browse
    // request, never a named search for the filler itself.
    // V4.8: parse the sentence into product words + budget + sort ONCE. A "search" with no product words and no
    // filters is a browse request; "products under 500" / "cheapest products" is a FILTERED listing, not a named search.
    const pf = extractProductFilters(input.message);
    if (intent === "product_search" && !pf.terms && !pf.hasFilters) intent = "browse";
    // V5.3: a sentence TO the assistant ("do you write in bengali", "can you speak english") is a conversation even when its words look like a product.
    const searchable = !isConversationalQuery(pf.terms) && (plausibleProductQuery(input.message) || pf.hasFilters || (isPriceQuestion(input.message.toLowerCase()) && !!pf.terms));
    // V4.7: context-product resolution — the live in-process map first;
    // after a restart, the PERSISTED memory's product-in-focus name is
    // re-resolved against the shop, so "this product" survives restarts.
    const resolveContextProduct = async (): Promise<ShopProduct | undefined> => {
      const live = contextProduct(sessionKey);
      if (live) return live;
      const name = mem.contextProduct?.name || mem.lastShown[0]?.name;
      if (!name) return undefined;
      const found = (await ShopConnectorService.searchProducts(name).catch(() => [] as ShopProduct[]))[0];
      if (found) rememberViewedProduct(sessionKey, found);
      return found;
    };
    // V5.2 QUOTED-REPLY CONTEXT: the customer replied TO a bot message.
    // When that message names one of the products the bot showed (a
    // details answer, a "Great choice!" buy confirm, …), THAT product
    // becomes the session's product in focus — so "and its price?" /
    // "buy this one" resolve to the quoted product, not merely the most
    // recent card. Live shown products are matched first; the persisted
    // memory's names are the restart fallback (re-resolved via the shop).
    // No name match → the existing context simply stands (the most
    // recent shown product stays in focus), which is the sane default.
    if (replyTo?.role === "assistant") {
      const q = replyTo.content.toLowerCase();
      const liveCtx = sessionProducts.get(sessionKey);
      const pool = [liveCtx?.lastViewed, ...(liveCtx?.lastShown || [])].filter(Boolean) as ShopProduct[];
      const hit = pool.find(p => p.name && p.name.length >= 3 && q.includes(p.name.toLowerCase()));
      if (hit) rememberViewedProduct(sessionKey, hit);
      else {
        const ref = [mem.contextProduct, ...mem.lastShown].find(r => r?.name && r.name.length >= 3 && q.includes(r.name.toLowerCase()));
        if (ref) {
          const found = (await ShopConnectorService.searchProducts(ref.name).catch(() => [] as ShopProduct[]))[0];
          if (found) rememberViewedProduct(sessionKey, found);
        }
      }
    }
    // V5.2 SEE-MORE: serve the NEXT page of the session's current
    // listing (search / browse / solution / recommend / picture results).
    // Returns false when there is no listing left to page through.
    const serveSeeMore = (): boolean => {
      const next = nextListingBatch(sessionKey);
      if (!next) return false;
      products = next.batch;
      listingHasMore = next.hasMore;
      reply = next.hasMore
        ? txt(lang, "Here are more — tap a product for details:", "আরো দেখুন — বিবরণের জন্য পণ্যে চাপ দিন:")
        : txt(lang, "Here are the last ones — that's everything in this list:", "শেষেরগুলো — এই তালিকার সবই দেখানো হলো:");
      return true;
    };
    // V3 guided return flow: starts on the return_request intent, then owns
    // follow-up messages for this session until it finishes.
    const returnKey = sessionKey;
    // V4.5 routing overrides — only when no guided flow owns the session:
    // (1) a widget chip/menu ROUTE action routes directly by identifier;
    // (2) a pending "which number?" ask consumes the reply as the number.
    const chipIntent = input.action?.type ? CHIP_ACTION_INTENTS[input.action.type] : undefined;
    if (chipIntent && !ReturnsService.hasFlow(returnKey) && !GiftService.hasFlow(sessionKey)) {
      intent = chipIntent as typeof intent;
    }
    // V4.7 CLARIFYING-QUESTION INTERCEPTION (SOP §5): a guided/purchase
    // flow is waiting for an answer and the customer asks a QUESTION
    // instead ("which city?" during the buy flow's area ask). The
    // question is answered by the AI in the flow's context and the
    // pending question is repeated — the flow state is NOT consumed and
    // NOT lost, and the question is never routed as a product search.
    const buyState = pendingBuy.get(sessionKey);
    const flowWaiting = GiftService.hasFlow(sessionKey) ? "gift"
      : ReturnsService.hasFlow(returnKey) ? "return"
      : buyState ? "buy"
      : pendingNumberAsk.get(sessionKey) ? pendingNumberAsk.get(sessionKey)
      : undefined;
    // A strong NEW intent ("What offers are running?" mid-flow) is not a
    // clarification — it routes normally and the pending flow survives.
    const strongNewIntent = !["product_search", "unknown", "buy"].includes(intent);
    if (!handledByFlow && !chipIntent && !strongNewIntent && flowWaiting && looksLikeClarifyingQuestion(input.message)) {
      const isAnswer = flowWaiting === "buy" ? parseAreaAnswer(input.message, buyState?.cityName) !== null
        : flowWaiting === "tracking" || flowWaiting === "order_tracking" ? /^[A-Za-z0-9][A-Za-z0-9-_]{3,}$/.test(input.message.trim().replace(/\s+/g, ""))
        : false;
      if (!isAnswer) {
        const pendingPrompt = lastFlowPrompt.get(sessionKey) || mem.pendingFlow?.prompt || "";
        const { facts } = await shopFactsForAi();
        const flowFacts = [
          `The customer is in the middle of a ${flowWaiting} flow and was asked: "${pendingPrompt}". They replied with a QUESTION instead of an answer. Answer their question briefly from the facts, then repeat the pending question exactly so the flow can continue.`,
        ];
        if (buyState) {
          const shopSettings = await ShopConnectorService.settings().catch(() => ({} as Record<string, unknown>));
          const cityName = buyState.cityName || String(shopSettings["shipping_business_city"] || shopSettings["contact_city"] || "the shop's home city");
          const qIn2 = await ShopConnectorService.shippingQuote("inside", buyState.product.price || 0).catch(() => null);
          const qOut2 = await ShopConnectorService.shippingQuote("outside", buyState.product.price || 0).catch(() => null);
          flowFacts.push(`"Inside the city" means delivery within ${cityName} (the shop's business city)${qIn2 ? ` — fee ${money(qIn2.fee)}, estimated ${qIn2.eta}` : ""}. "Outside the city" means everywhere else in the country${qOut2 ? ` — fee ${money(qOut2.fee)}, estimated ${qOut2.eta}` : ""}. The product being bought: ${buyState.product.name}${buyState.product.price !== undefined ? ` — ${money(buyState.product.price)}` : ""}.`);
        }
        const fallback = buyState
          ? txt(lang, `Good question — "inside the city" means within ${buyState.cityName} (our home city), and "outside the city" means everywhere else. ${pendingPrompt}`, `ভালো প্রশ্ন — "শহরের ভিতরে" মানে ${buyState.cityName}-এর ভিতরে (আমাদের নিজের শহর), আর "শহরের বাইরে" মানে অন্য সব জায়গা। ${pendingPrompt}`)
          : `${txt(lang, "Let me answer that, and then we'll continue right where we left off.", "আগে এটার উত্তর দিচ্ছি, তারপর আমরা যেখানে ছিলাম সেখান থেকেই চালিয়ে যাব।")}${pendingPrompt ? `\n\n${pendingPrompt}` : ""}`;
        const composed = await aiCompose(lang, input.message, [...flowFacts, facts].join("\n"), fallback, aiCtx);
        reply = pendingPrompt && !composed.includes(pendingPrompt) ? `${composed}\n\n${pendingPrompt}` : composed;
        if (buyState) flowQuickReplies = lang === "bn" ? ["শহরের ভিতরে", "শহরের বাইরে"] : ["Inside the city", "Outside the city"];
        handledByFlow = true; replyIntent = flowWaiting === "buy" ? "buy" : flowWaiting;
      }
    }
    // V4.7 BUY flow consumption: the customer answered the delivery-area
    // question — complete the purchase step (real cart when logged in,
    // honest total + checkout route for guests).
    if (!handledByFlow && buyState && !chipIntent) {
      const area = parseAreaAnswer(input.message, buyState.cityName);
      if (area) {
        pendingBuy.delete(sessionKey);
        const p = buyState.product;
        products = [p];
        const q = await ShopConnectorService.shippingQuote(area, p.price || 0);
        const totalLine = txt(lang,
          `Delivery ${area === "inside" ? "inside" : "outside"} the city: ${money(q.fee)}${q.freeShipping ? " (free shipping applied)" : ""}, estimated ${q.eta}. Total for "${p.name}": ${money((p.price || 0) + q.fee)}.`,
          `ডেলিভারি ${area === "inside" ? "শহরের ভিতরে" : "শহরের বাইরে"}: ${money(q.fee)}${q.freeShipping ? " (ফ্রি শিপিং প্রযোজ্য)" : ""}, আনুমানিক সময় ${q.eta}। "${p.name}"-এর মোট: ${money((p.price || 0) + q.fee)}।`);
        if (input.shopJwt) {
          const r = await ShoppingService.addToCart(clientKey, { sessionId: input.sessionId, shopJwt: input.shopJwt, productRef: p.id, area, language: lang });
          cart = r.cart;
          reply = `${r.reply}\n${totalLine}`;
        } else {
          const url = shopConfig.storefrontUrl && (p.slug || p.id) ? `${shopConfig.storefrontUrl}/products/${p.slug || p.id}` : "";
          reply = `${txt(lang, `Great — here's your total for "${p.name}":`, `দারুণ — "${p.name}"-এর মোট হিসাব:`)}\n${totalLine}\n${txt(lang, `To place the order, check out on the shop${url ? ` — the product page is ${url}` : ""}. If you log in to the shop first, I can add it to your cart right here.`, `অর্ডার করতে শপে চেকআউট করুন${url ? ` — পণ্যের পেজ: ${url}` : ""}। শপে লগইন করলে আমি এখানেই কার্টে যোগ করে দিতে পারি।`)}`;
        }
        handledByFlow = true; replyIntent = "buy";
      } else if (!looksLikeClarifyingQuestion(input.message)) {
        reply = txt(lang, `Just to confirm the delivery area for "${buyState.product.name}": inside ${buyState.cityName} city, or outside it?`, `"${buyState.product.name}"-এর ডেলিভারি এলাকা নিশ্চিত করুন: ${buyState.cityName} শহরের ভিতরে, নাকি বাইরে?`);
        flowQuickReplies = lang === "bn" ? ["শহরের ভিতরে", "শহরের বাইরে"] : ["Inside the city", "Outside the city"];
        handledByFlow = true; replyIntent = "buy";
      }
    }
    if (!ReturnsService.hasFlow(returnKey) && !GiftService.hasFlow(sessionKey) && !buyState) {
      const pendingKind = pendingNumberAsk.get(sessionKey);
      if (pendingKind && !chipIntent) {
        pendingNumberAsk.delete(sessionKey);
        // V5.3: V5.2 removed ALL whitespace first, so any sentence of letters ("Write me testosterone booster details in
        // English") became the "order number" WritemetestosteroneboosterdetailsinEnglish. Now: ONE token that contains a
        // digit, or an order number found inside the sentence ("my order is ORD-1042").
        const raw1 = input.message.trim();
        const candidate = (/^[A-Za-z0-9][A-Za-z0-9-_]{3,39}$/.test(raw1) && /\d/.test(raw1)) ? raw1 : (extractOrderNumber(input.message) || "");
        const strongIntent = intent !== "product_search" && intent !== "unknown";
        if (!strongIntent && candidate) {
          if (pendingKind === "tracking") { intent = "tracking"; trackingNumber = candidate; }
          else { intent = "order_tracking"; orderNumber = candidate; }
        }
      }
    }
    if (intent === "return_request" || ReturnsService.hasFlow(returnKey)) {
      const r = await ReturnsService.handle(clientKey, returnKey, { message: input.message, shopJwt: input.shopJwt, phone: input.phone, orderNumber: input.orderNumber || orderNumber, language: lang, exchangePreset: exchange });
      reply = r.reply; flowQuickReplies = r.quickReplies; handledByFlow = true; replyIntent = "return_request";
      lastFlowPrompt.set(sessionKey, reply); // V4.7: for the clarification interception
    }
    // V4 guided gift flow (same ownership pattern as returns).
    if (!handledByFlow && (intent === "gift" || GiftService.hasFlow(sessionKey))) {
      const g = await GiftService.handle(clientKey, sessionKey, { message: input.message, shopJwt: input.shopJwt, phone: input.phone, language: lang });
      reply = g.reply; flowQuickReplies = g.quickReplies; handledByFlow = true; replyIntent = "gift";
      lastFlowPrompt.set(sessionKey, reply); // V4.7: for the clarification interception
    }
    // V4 structured shopping actions (widget product-card buttons).
    if (!handledByFlow && input.action?.type === "add_to_cart" && input.action.productId) {
      const r = await ShoppingService.addToCart(clientKey, { sessionId: input.sessionId, shopJwt: input.shopJwt, productRef: input.action.productId, variantId: input.action.variantId, quantity: input.action.quantity, area: input.area, language: lang });
      reply = r.reply; cart = r.cart; handledByFlow = true; replyIntent = "add_to_cart";
    }
    if (!handledByFlow && input.action?.type === "apply_coupon" && input.action.code) {
      const r = await ShoppingService.applyCoupon(clientKey, { sessionId: input.sessionId, code: input.action.code, subtotal: input.subtotal, shopJwt: input.shopJwt, cartItems: input.action.cartItems, language: lang });
      reply = r.reply; handledByFlow = true; replyIntent = "coupons";
    }
    // V4.6: structured product-details action — the widget sends it when a
    // product CARD is tapped. The tapped product becomes the session's
    // last-viewed product (so a following "what is it good for?" resolves
    // to it) and its details are answered from the shop backend.
    if (!handledByFlow && input.action?.type === "product_details" && input.action.productId) {
      const product = await ShopConnectorService.productById(input.action.productId).catch(() => null)
        || (await ShopConnectorService.searchProducts(input.message.replace(/^tell me about\s*/i, "")).catch(() => [] as ShopProduct[]))[0];
      if (product) {
        rememberViewedProduct(sessionKey, product);
        const dc = await productDetailsContext(clientKey, product, lang);
        const res = await pipelineAnswer({ extraFacts: dc.facts, knownProducts: [dc.detail], fallbackReply: dc.fallback });
        if (!res || res.kind === "none") reply = await aiCompose(lang, input.message, dc.facts, dc.fallback, aiCtx);
        products = [dc.detail]; handledByFlow = true; replyIntent = "product_details";
      }
    }
    // V5.2: the widget's "See more" button — the NEXT page of the current
    // listing. (Typed "see more" lands in the intent chain further down.)
    if (!handledByFlow && input.action?.type === "see_more") {
      if (!serveSeeMore()) {
        reply = txt(lang, "That's everything from the last list — there's nothing more to show. Tell me a product name or a category and I'll search again.", "আগের তালিকার সবই দেখানো হয়েছে — আর কিছু নেই। পণ্যের নাম বা ক্যাটাগরি বলুন, আবার খুঁজে দেব।");
      }
      handledByFlow = true; replyIntent = "see_more";
    }
    // Orbit/preset round: a preset line with action "lead" — ask for
    // contact details (optional, never blocks chat); the pending ask is
    // consumed by the value-first capture below on the next message.
    if (!handledByFlow && input.action?.type === "lead") {
      if (leadCaptureEnabled) {
        LeadsService.setPendingLeadAsk(sessionKey, {
          productInterest: input.message.slice(0, 200), channel,
          source: input.action.presetId ? `preset:${input.action.presetId}` : "preset",
        });
        reply = txt(lang,
          "Of course — leave your name and phone number (or email) here and we'll contact you.",
          "অবশ্যই — আপনার নাম ও ফোন নম্বর (অথবা ইমেইল) এখানে দিন, আমরা যোগাযোগ করব।");
      } else {
        reply = txt(lang,
          "Callback requests are turned off right now — please use the contact details on the website, or keep chatting and I'll help here.",
          "এখন কলব্যাকের অনুরোধ বন্ধ আছে — ওয়েবসাইটের যোগাযোগের তথ্য ব্যবহার করুন, অথবা এখানেই কথা চালিয়ে যান, আমি সাহায্য করছি।");
      }
      handledByFlow = true; replyIntent = "lead_capture";
    }
    // V4 value-first lead capture: a previous message offered something
    // concrete (stock alert / notify-when-carried / gift follow-up) and the
    // customer is now answering with their details — or declining, which is
    // always fine and never blocks the chat.
    if (!handledByFlow && leadCaptureEnabled) {
      const ask = LeadsService.getPendingLeadAsk(sessionKey);
      if (ask) {
        if (isLeadDecline(input.message)) {
          LeadsService.clearPendingLeadAsk(sessionKey);
          reply = txt(lang, "No problem at all — let's keep chatting. What else can I help with?", "কোনো সমস্যা নেই — চলুন কথা চালিয়ে যাই। আর কী সাহায্য করতে পারি?");
          handledByFlow = true; replyIntent = "lead_capture";
        } else {
          const details = parseLeadDetails(input.message);
          if (details.phone || details.email) {
            const lead = await LeadsService.upsertLead(clientKey, { name: ask.phone && ask.name ? ask.name : (details.name || ask.name || mem.customer?.name), phone: details.phone || ask.phone, email: details.email || ask.email, channel: ask.channel, source: ask.source, productInterest: ask.productInterest, optIn: true,
              context: leadContextFor(ask.productInterest, ask.source) });
            if (lead && !lead.email && lead.phone)
              LeadsService.setPendingLeadAsk(sessionKey, { ...ask, name: lead.name, phone: lead.phone });
            else if (lead) LeadsService.clearPendingLeadAsk(sessionKey);
            LeadsService.clearPendingLeadAsk(sessionKey);
            // V4.8: "I'll let you know the moment it's back" must actually be TRUE — V4.7 only saved a lead for the
            // out-of-stock offer, so no alert ever fired. Subscribe the real stock alert with the same contact.
            if ((ask.source === "stock_alert" || ask.source === "out_of_stock") && ask.productInterest && (details.phone || details.email)) {
              await StockAlertsService.subscribe(clientKey, { productRef: ask.productInterest, productName: ask.productInterest, contact: (details.phone || details.email) as string, sessionId: input.sessionId }).catch(() => null);
            }
            // V4.7: captured details join the conversation memory — the
            // bot never asks for them twice (SOP §5).
            if (lead) mem.customer = { name: details.name || mem.customer?.name, phone: details.phone || mem.customer?.phone, email: details.email || mem.customer?.email };
            reply = lead ? txt3(script,
              `Thank you${details.name || mem.customer?.name ? `, ${details.name || mem.customer?.name}` : ""} — saved (${details.phone || details.email}). ${partyEnCap} will contact you${ask.productInterest ? ` about "${ask.productInterest}"` : ""}. Anything else I can help with?`,
              `ধন্যবাদ${details.name || mem.customer?.name ? `, ${details.name || mem.customer?.name}` : ""} — সেভ করা হয়েছে (${details.phone || details.email})। ${partyBn} যোগাযোগ করবে${ask.productInterest ? ` ("${ask.productInterest}" সম্পর্কে)` : ""}। আর কিছু জানতে চান?`,
              `Dhonnobad${details.name || mem.customer?.name ? `, ${details.name || mem.customer?.name}` : ""} — save kora hoyeche (${details.phone || details.email}). ${partyBanglishCap} jogajog korbe${ask.productInterest ? ` ("${ask.productInterest}" somporke)` : ""}. Ar kichu jante chan?`)
              : txt(lang, "I couldn't save those details — please check the phone number or email and try again, or just keep chatting.", "তথ্যগুলো সেভ করতে পারিনি — ফোন নম্বর বা ইমেইল মিলিয়ে আবার চেষ্টা করুন, অথবা শুধু কথা চালিয়ে যান।");
            handledByFlow = true; replyIntent = "lead_capture";
          } else if (isYes || (details.name && (
            hasLeadNameLabel(input.message)
            || /my name|i am|i'm|call me|naam|নাম/i.test(input.message)
            || plausibleNameOnly(input.message)
            || /^[A-Z][a-z]+( [A-Z][a-z]+){0,2}[.!]?$/.test(input.message.trim())
            || ["buy_intent", "offer_followup", "custom_quote", "domain_question", "nonshop_guard", "support"].includes(ask.source || "")))) {
            // Name-only (or "yes") answer: capture the name, keep the ask
            // open for the optional phone/email — never drop it, never
            // route the name as a product search.
            if (details.name) mem.customer = { ...mem.customer, name: details.name };
            reply = txt3(script,
              `${details.name ? `Thank you, ${details.name}. ` : "Of course. "}Please share your phone number (or email) so ${partyEn} can contact you${ask.productInterest ? ` about ${ask.productInterest}` : ""}.`,
              `${details.name ? `ধন্যবাদ, ${details.name}। ` : "অবশ্যই। "}${partyBn} যাতে যোগাযোগ করতে পারে${ask.productInterest ? ` (${ask.productInterest} সম্পর্কে)` : ""}, আপনার ফোন নম্বর (অথবা ইমেইল) দিন।`,
              `${details.name ? `Dhonnobad, ${details.name}. ` : "Obosshoi. "}${partyBanglishCap} jate jogajog korte pare${ask.productInterest ? ` (${ask.productInterest} somporke)` : ""}, apnar phone number (othoba email) din.`);
            handledByFlow = true; replyIntent = "lead_capture";
          } else {
            // Unrelated message: don't trap the customer in the ask.
            LeadsService.clearPendingLeadAsk(sessionKey);
          }
        }
      }
    }
    if (handledByFlow) { /* return flow answered above */ }
    else if (intent === "language") {
      // "Write me in Bengali" / "can you write in bemgali" — a
      // question about LANGUAGE: answer that, deterministically, in
      // the requested script, and switch (standing preference,
      // already applied). Never re-dump/rewrite the previous product
      // answer — that read as a product list answering a language
      // question, with AI-fluctuated prices.
      const bn = lang === "bn";
      reply = dir?.question
        ? txt3(script,
            `Yes — I can reply in ${bn ? "Bengali" : "English"}. Write in whichever language you prefer and I'll answer in that language. What would you like to know?`,
            "জি, হ্যাঁ — আমি বাংলায় উত্তর দিতে পারি। আপনি যে ভাষায় লিখবেন, আমি সেই ভাষাতেই উত্তর দেব। আপনি কী জানতে চান?",
            "Ji, ha — ami Banglay uttor dite pari. Apni je bhashay likhben, ami sei bhashatei uttor debo. Apni ki jante chan?")
        : txt3(script,
            `Sure — I'll reply in ${bn ? "Bengali" : "English"}. What would you like to know?`,
            "অবশ্যই! আমি বাংলায় উত্তর দিচ্ছি। আপনি কী জানতে চান?",
            "Obosshoi! Ami Banglay uttor dichhi. Apni ki jante chan?");
      products = []; cards = []; sources = [];
    }
    else if (intent === "smalltalk") {
      // V4.8: thanks / goodbye / praise — one warm line. V4.7 sent "ok thank you" to product search
      // ("we don't carry ok thank you" + a lead pitch) and answered "thanks" with the capabilities blurb.
      const bye = /\b(bye|goodbye|good ?bye|see you|see ya|good night|take care)\b|বাই|হাফেজ/i.test(input.message);
      // Deterministic courtesy line — no AI fluctuation, no dump.
      reply = (bye
        ? txt(lang, "Goodbye! Come back any time — we're always happy to help.", "ধন্যবাদ! যে কোনো সময় আবার আসবেন — সাহায্য করতে পেরে খুশি হব।")
        : txt(lang, "You're welcome! Is there anything else I can help you with?", "আপনাকে স্বাগতম! আর কিছুতে সাহায্য করতে পারি?"));
    }
    else if (intent === "greeting") {
      // Non-shop clients greet as what they are (school: admission/
      // fees/notices/classes; apartment: rent/maintenance/notices;
      // agency: products/packages; generic: services/contact).
      const { facts } = nonShop
        ? { facts: `Greet back in ONE short sentence. ${identityFacts(bizType)}` }
        : await shopFactsForAi();
      const greetFallback = nonShop
        ? greetingReply(bizType, script)
        : txt(lang, "Hello! What are you looking for today?", "হ্যালো! আজ কী খুঁজছেন?");
      if (nonShop) {
        // Deterministic identity greeting: the pipeline/AI turned
        // greetings into fluctuating capability/product dumps.
        reply = greetFallback; products = []; cards = []; sources = [];
      } else {
        const res = await pipelineAnswer({ extraFacts: facts, fallbackReply: greetFallback });
        if (!res || res.kind === "none") reply = await aiCompose(lang, input.message, facts, greetFallback, aiCtx);
        // Concise greeting: a long AI capability dump becomes the short line.
        if (reply.trim().length > 220) reply = greetFallback;
      }
      if (nonShop && (/(catalogue|flash sale|coupon|cart|stock|delivery|track)/i.test(reply)
        || isCrossBusinessLeak(bizType, reply))) reply = greetFallback;
    }
    else if (intent === "human") {
      // V4.6 (fix 3): a person asked for a person — answer with the shop's
      // REAL contact channels (Contact module: chatbot support overrides >
      // the shop's public contact_email / contact_phone / contact_whatsapp
      // / social_facebook). The bare "Please contact our support team"
      // template is gone whenever any channel exists; with none at all,
      // point at the shop's contact page and offer optional lead capture.
      const contacts = await ContactService.getContacts().catch(() => ({} as SupportContacts));
      if (hasAnyContact(contacts)) {
        const res = await pipelineAnswer({ extraFacts: contactFacts(contacts), fallbackReply: formatContactReply(contacts, lang) });
        if (!res || res.kind === "none")
          reply = await aiCompose(lang, input.message, contactFacts(contacts), formatContactReply(contacts, lang), aiCtx);
        if (nonShop && leadCaptureEnabled) {
          // Agency/support: optional lead ask stays live for the next
          // name/phone messages (separate messages included).
          const supportInterest = fallbackTopic(bizType, input.message)
            || (bizType === "webcraft" ? mem.lastEntity?.name : undefined);
          LeadsService.setPendingLeadAsk(sessionKey, { productInterest: supportInterest, channel, source: "support" });
          mem.pendingLeadOffer = { interest: supportInterest, source: "support" };
          reply += `\n\n${txt3(script,
            "Or leave your name and phone number (or email) here and ${partyEn} will contact you.",
            "অথবা আপনার নাম ও ফোন নম্বর (অথবা ইমেইল) এখানে দিন, ${partyBn} যোগাযোগ করবে।",
            `Othoba apnar naam o phone number (othoba email) ekhane din, ${partyBanglish} jogajog korbe.`)}`;
        }
      } else if (nonShop) {
        // No saved contact channels: the client's own memory / live
        // unified route may still carry its contact details.
        const res = await pipelineAnswer({});
        if (res && (res.kind === "answer" || res.kind === "faq") && !isCrossBusinessLeak(bizType, reply)) {
          products = []; cards = [];
          if (leadCaptureEnabled) {
            const supportInterest = fallbackTopic(bizType, input.message) || "contact";
            LeadsService.setPendingLeadAsk(sessionKey, { productInterest: supportInterest, channel, source: "support" });
            mem.pendingLeadOffer = { interest: supportInterest, source: "support" };
            reply += `\n\n${txt3(script,
              `Or leave your name and phone number (or email) here and ${partyEn} will contact you.`,
              `অথবা আপনার নাম ও ফোন নম্বর (অথবা ইমেইল) এখানে দিন, ${partyBn} যোগাযোগ করবে।`,
              `Othoba apnar naam o phone number (othoba email) ekhane din, ${partyBanglish} jogajog korbe.`)}`;
          }
        } else {
          unanswered = true;
          if (leadCaptureEnabled)
            LeadsService.setPendingLeadAsk(sessionKey, { productInterest: "contact", channel, source: "support" });
          reply = txt3(script,
            `I don't have a phone, email or WhatsApp number for ${partyEn} in my memory yet, so I won't guess one.${leadCaptureEnabled ? ` Leave your name and phone number (or email) here and ${partyEn} will contact you.` : ` Please contact ${partyEn} directly.`}`,
            `${partyBn}-এর ফোন, ইমেইল বা হোয়াটসঅ্যাপ নম্বর এখনো আমার মেমোরিতে নেই, তাই অনুমান করে বলব না।${leadCaptureEnabled ? ` আপনার নাম ও ফোন নম্বর (অথবা ইমেইল) এখানে দিন, ${partyBn} যোগাযোগ করবে।` : ` সরাসরি ${partyBn}-এর সাথে যোগাযোগ করুন।`}`,
            `${partyBanglishCap} er phone, email ba WhatsApp number ekhono amar memory te nei, tai onuman kore bolbo na.${leadCaptureEnabled ? ` Apnar naam o phone number (othoba email) ekhane din, ${partyBanglish} jogajog korbe.` : ` Sorasori ${partyBanglish} er sathe jogajog korun.`}`);
        }
      } else if (leadCaptureEnabled) {
        LeadsService.setPendingLeadAsk(sessionKey, { productInterest: undefined, channel, source: "support" });
        reply = txt(lang,
          "I don't have a direct phone, email or WhatsApp number for the shop saved here — the fastest way to reach a person is the contact page on the shop's website. Or, if you'd like, leave your name, phone and email here and the shop will contact you.",
          "শপের সরাসরি ফোন, ইমেইল বা হোয়াটসঅ্যাপ নম্বর আমার কাছে সেভ করা নেই — কারো সাথে যোগাযোগের দ্রুততম উপায় শপের ওয়েবসাইটের যোগাযোগ পেজ। অথবা চাইলে আপনার নাম, ফোন ও ইমেইল এখানে দিন, শপ আপনার সাথে যোগাযোগ করবে।");
      } else {
        reply = txt(lang,
          "You can reach a person at the shop through the contact page on the shop's website — they'll be happy to help you directly.",
          "শপের ওয়েবসাইটের যোগাযোগ পেজ দিয়ে শপের কারো সাথে যোগাযোগ করতে পারবেন — তারা সরাসরি সাহায্য করবেন।");
      }
    }
    else if (intent === "order_tracking") {
      // V2 SAFETY RULE: order data is returned ONLY with verification -
      // the shop user's JWT forwarded by the widget, or phone+orderNumber
      // checked by the shop's verify endpoint. Order number alone = refused.
      const ord = input.orderNumber || orderNumber;
      if (!ord) { pendingNumberAsk.set(sessionKey, "order_tracking"); reply = shopConfig.phoneVerificationEnabled
        ? txt(lang, "Please tell me your order number, and either log in or give the phone number used for the order so I can verify it.", "আপনার অর্ডার নম্বরটি বলুন, এবং যাচাইয়ের জন্য লগইন করুন অথবা অর্ডারে ব্যবহৃত ফোন নম্বরটি দিন।")
        : txt(lang, "Please tell me your order number and log in to the shop so I can verify it.", "আপনার অর্ডার নম্বরটি বলুন এবং যাচাইয়ের জন্য শপে লগইন করুন।"); }
      else if (!input.shopJwt && !input.phone) {
        reply = shopConfig.phoneVerificationEnabled ? txt(lang,
          `For order ${ord}, I need verification before I can show order details: please log in to the shop, or tell me the phone number used for this order. I cannot look up an order from the order number alone.`,
          `অর্ডার ${ord}-এর বিবরণ দেখাতে যাচাই দরকার: দয়া করে শপে লগইন করুন, অথবা এই অর্ডারে ব্যবহৃত ফোন নম্বরটি বলুন। শুধু অর্ডার নম্বর দিয়ে আমি অর্ডার দেখতে পারি না।`)
        : txt(lang,
          `For order ${ord}, I need verification before I can show order details: please log in to the shop. I cannot look up an order from the order number alone.`,
          `অর্ডার ${ord}-এর বিবরণ দেখাতে যাচাই দরকার: দয়া করে শপে লগইন করুন। শুধু অর্ডার নম্বর দিয়ে আমি অর্ডার দেখতে পারি না।`);
      } else if (phoneVerificationAttemptedButUnavailable({ shopJwt: input.shopJwt, phone: input.phone, orderNumber: ord })) {
        // V3.1 (§1a): plain message, not "could not verify, check your number".
        reply = phoneVerificationUnavailable(lang);
      } else {
        const o = await ShopConnectorService.trackOrder(ord, { shopJwt: input.shopJwt, phone: input.phone });
        if (o) {
          // V4.6 (fix 1): AI words the status; the status itself comes
          // verbatim from the shop's verified tracking response.
          const sheet = describeOrder(o, lang, ord, config.currency);
          const facts = `Verified order status from the shop (customer-safe summary):\n${sheet}`;
          reply = await aiCompose(lang, input.message, facts, trackingFallback("order", ord, sheet, lang), aiCtx);
        }
        else { reply = txt(lang, `I could not verify or find order ${ord} with the details given. Please check the order number, or log in and try again.`, `প্রদত্ত তথ্য দিয়ে অর্ডার ${ord} যাচাই বা খুঁজে পাইনি। অর্ডার নম্বর মিলিয়ে আবার চেষ্টা করুন, অথবা লগইন করে চেষ্টা করুন।`); unanswered = true; }
      }
    }
    else if (intent === "tracking") {
      // V4.5: no number yet — ASK for it and remember the ask, so the
      // customer's next message is consumed as the tracking number.
      // (Before V4.5 a bare "Track my shipment" never reached this branch.)
      if (!trackingNumber) {
        pendingNumberAsk.set(sessionKey, "tracking");
        reply = txt(lang,
          "Sure — please send me the tracking number from your shipping confirmation, and I'll check its status right away.",
          "অবশ্যই — আপনার শিপিং কনফার্মেশন থেকে ট্র্যাকিং নম্বরটি পাঠান, আমি এখনই এর অবস্থা দেখে দিচ্ছি।");
      } else {
        const t = await ShopConnectorService.trackShipment(trackingNumber);
        if (t) {
          // V4.6 (fix 1): AI words it; number + status verbatim from the
          // shop's public tracking endpoint.
          const sheet = describeShipment(t, lang, trackingNumber);
          const facts = `Shipment status from the courier/shop (customer-safe summary):\n${sheet}`;
          reply = await aiCompose(lang, input.message, facts, trackingFallback("shipment", trackingNumber!, sheet, lang), aiCtx);
        } else {
          reply = txt(lang, `I could not find a shipment with tracking number ${trackingNumber}. Please check the number, or ${config.supportText.toLowerCase()}`, `ট্র্যাকিং নম্বর ${trackingNumber} দিয়ে কোনো পার্সেল পাইনি। নম্বরটি মিলিয়ে দেখুন।`);
          unanswered = true;
        }
      }
    }
    else if (intent === "reorder") {
      // V3 reorder — VERIFIED customers only, same rule as order tracking.
      const ord = input.orderNumber || orderNumber;
      if (phoneVerificationAttemptedButUnavailable({ shopJwt: input.shopJwt, phone: input.phone, orderNumber: ord })) {
        // V3.1 (§1a): plain message, not a verification failure.
        reply = phoneVerificationUnavailable(lang);
      } else if (!isVerified({ shopJwt: input.shopJwt, phone: input.phone, orderNumber: ord })) {
        reply = shopConfig.phoneVerificationEnabled ? txt(lang,
          "I can show your previous order to reorder, but first I need verification: please log in to the shop, or tell me the order number AND the phone number used for the order.",
          "আগের অর্ডার আবার অর্ডার করতে দেখাতে পারি, তবে আগে যাচাই দরকার: শপে লগইন করুন, অথবা অর্ডার নম্বর এবং ফোন নম্বর দুটোই বলুন।")
        : txt(lang,
          "I can show your previous order to reorder, but first I need verification: please log in to the shop.",
          "আগের অর্ডার আবার অর্ডার করতে দেখাতে পারি, তবে আগে যাচাই দরকার: শপে লগইন করুন।");
      } else {
        const order = await ShopConnectorService.getPreviousOrder({ shopJwt: input.shopJwt, phone: input.phone, orderNumber: ord });
        if (order && order.items.length) {
          for (const it of order.items.slice(0, 5)) {
            const found = it.productId ? await ShopConnectorService.productById(it.productId).catch(() => null) : null;
            const prod = found || (await ShopConnectorService.searchProducts(it.name).catch(() => []))[0];
            if (prod) products.push(prod);
          }
          const list = order.items.map(i => `• ${i.name} × ${i.quantity}${i.price !== undefined ? ` — ${money(i.price)}` : ""}${i.url ? ` (${i.url})` : ""}`).join("\n");
          const fallback = `${txt(lang, `Here is your previous order ${order.orderNumber} — you can reorder these items from their product pages:`, `আপনার আগের অর্ডার ${order.orderNumber} — পণ্যের পেজ থেকে আবার অর্ডার করতে পারেন:`)}\n${list}${shopConfig.cartActionsEnabled ? "" : txt(lang, "\nI cannot add them to your cart directly yet — open a product to add it, then check out as usual.", "\nআমি সরাসরি কার্টে যোগ করতে পারি না — পণ্যটি খুলে কার্টে যোগ করে আগের মতো চেকআউট করুন।")}`;
          // V4.6 (fix 1): AI words the reorder answer from the verified
          // order's own items; prices stay the shop's.
          reply = await aiCompose(lang, input.message, `Previous order number: ${order.orderNumber}\nItems in that order:\n${list}`, fallback, aiCtx);
        } else { reply = txt(lang, "I could not find a previous order with items for this verified account.", "যাচাই করা অ্যাকাউন্টে পণ্যসহ আগের অর্ডার পাইনি।"); unanswered = true; }
      }
    }
    else if (intent === "stock_alert") {
      // V3 back-in-stock: "notify me when <product> is back, phone 01..." in one message subscribes directly.
      // V4.8: the term used to be built with an UNBOUNDED /is/ replace, which ate letters out of product names
      // ("Moisturizer" → "Moturizer", "Wristwatch" → "Wrtwatch"), so alerts were saved for products that do not
      // exist. Whole words only; "notify me when it's back" now uses the product in focus; and a missing
      // contact is ASKED for (and consumed on the next message) instead of dumping an instruction.
      const typed = input.phone || parseContact(input.message);
      const contact = typed || mem.customer?.phone || mem.customer?.email;
      let term = input.message.replace(typed || "###", " ")
        .replace(/\b(?:is |are |it'?s )?back(?: in stock)?\b\s*[.!?]*$/i, " ")
        .replace(/\b(?:back in stock|in stock|notify me|let me know|stock alert|when|if|is|are|arrives?|available|again|please|it'?s|it|phone|email|number|my|me)\b/gi, " ")
        .replace(/স্টকে এলে|জানিয়ে দিন|জানান/g, " ").replace(/[,.:;!?]/g, " ").replace(/\s+/g, " ").trim();
      if (!term || /^(this|that|this product|that product|this one|that one|the product|এটা|এটি)$/i.test(term)) term = contextProduct(sessionKey)?.name || mem.contextProduct?.name || term;
      if (contact && term.length >= 2) {
        const sub = await StockAlertsService.subscribe(clientKey, { productRef: term, productName: term, contact, sessionId: input.sessionId });
        // V4: a stock-alert contact also becomes a lead (same person, one
        // record — LeadsService dedupes by phone/email per shop).
        if (sub) await LeadsService.upsertLead(clientKey, { name: mem.customer?.name, phone: contact.includes("@") ? undefined : contact, email: contact.includes("@") ? contact : undefined, channel, source: "stock_alert", productInterest: term, optIn: true,
          context: leadContextFor(term, "stock_alert") }).catch(() => null);
        if (sub) mem.customer = { ...mem.customer, phone: contact.includes("@") ? mem.customer?.phone : contact, email: contact.includes("@") ? contact : mem.customer?.email };
        reply = sub ? txt(lang, `Done — we will let you know at ${contact} when "${term}" is back in stock.`, `হয়ে গেছে — "${term}" স্টকে এলেই ${contact}-এ জানিয়ে দেব।`)
                    : txt(lang, "I could not save that stock alert. Please check the phone number or email and try again.", "স্টক অ্যালার্টটি সেভ করতে পারিনি। ফোন নম্বর বা ইমেইল মিলিয়ে আবার চেষ্টা করুন।");
      } else if (term.length >= 2) {
        LeadsService.setPendingLeadAsk(sessionKey, { productInterest: term, channel, source: "stock_alert" });
        reply = txt(lang, `Happy to — what phone number or email should I use to let you know when "${term}" is back in stock?`, `অবশ্যই — "${term}" স্টকে এলে কোন ফোন নম্বর বা ইমেইলে জানাব?`);
      } else {
        reply = txt(lang, "I can alert you when an out-of-stock product returns. Tell me the product and your phone or email in one message, for example: \"Notify me when Wireless Earbuds is back in stock, phone 01XXXXXXXXX\". You can also tap \"Notify me\" on an out-of-stock product card.",
                          "স্টক শেষ পণ্য ফিরে এলে জানাতে পারি। এক মেসেজে পণ্যের নাম ও ফোন বা ইমেইল বলুন। স্টক-শেষ পণ্যের কার্ডে \"Notify me\" বোতামও ব্যবহার করতে পারেন।");
      }
    }
    else if (intent === "shipping") {
      const q = await ShopConnectorService.shippingQuote(input.area || "inside", input.subtotal || 0);
      const other = await ShopConnectorService.shippingQuote(input.area === "outside" ? "inside" : "outside", input.subtotal || 0);
      const fallback = lang === "bn"
        ? `ডেলিভারি ${q.area === "inside" ? "শহরের ভিতরে" : "শহরের বাইরে"} খরচ ${money(q.fee)}${q.freeShipping ? " (ফ্রি শিপিং প্রযোজ্য)" : ""}, আনুমানিক সময় ${q.eta}। অন্য এলাকায় ${money(other.fee)}, আনুমানিক সময় ${other.eta}।${q.codExtra ? ` ক্যাশ অন ডেলিভারিতে অতিরিক্ত ${money(q.codExtra)} লাগবে।` : ""} সঠিক হিসাবের জন্য আপনার এলাকা বলুন।`
        : `Delivery ${q.area === "inside" ? "inside" : "outside"} the city costs ${money(q.fee)}${q.freeShipping ? " (free shipping applied)" : ""}, estimated ${q.eta}. For the other area it is ${money(other.fee)}, estimated ${other.eta}.${q.codExtra ? ` Cash-on-delivery adds ${money(q.codExtra)}.` : ""} Tell me your area if you want an exact quote.`;
      // V4.6 (fix 1): AI words the quote; fees/ETAs verbatim from the
      // shop's settings via the connector.
      const facts = [
        `Delivery inside the city: ${money(q.area === "inside" ? q.fee : other.fee)}, estimated ${q.area === "inside" ? q.eta : other.eta}.`,
        `Delivery outside the city: ${money(q.area === "outside" ? q.fee : other.fee)}, estimated ${q.area === "outside" ? q.eta : other.eta}.`,
        q.freeShipping ? "Free shipping applies at this order value." : "",
        q.codExtra ? `Cash-on-delivery adds ${money(q.codExtra)}.` : "",
      ].filter(Boolean).join("\n");
      const res = await pipelineAnswer({ extraFacts: facts, fallbackReply: fallback });
      if (!res || res.kind === "none") reply = await aiCompose(lang, input.message, facts, fallback, aiCtx);
    }
    else if (intent === "return_policy") {
      const policy = await ShopConnectorService.returnPolicy();
      const facts = `The shop's return / refund / exchange policy (verbatim — do not add terms that are not here):\n${policy}`;
      const res = await pipelineAnswer({ extraFacts: facts, fallbackReply: policy });
      if (!res || res.kind === "none") reply = await aiCompose(lang, input.message, facts, policy, aiCtx);
    }
    else if (intent === "cart_help") {
      const total = input.subtotal ?? extractAmount(input.message);
      const q = total !== undefined ? await ShopConnectorService.shippingQuote(input.area || "inside", total) : null;
      const steps = txt(lang,
        "To finish your order: 1) open your cart and check the items and quantities, 2) go to checkout, 3) add your name, phone and delivery address, 4) choose cash on delivery or online payment, 5) confirm the order. You will get an order number you can track here.",
        "অর্ডার শেষ করতে: ১) কার্ট খুলে পণ্য ও পরিমাণ মিলিয়ে নিন, ২) চেকআউটে যান, ৩) নাম, ফোন ও ডেলিভারি ঠিকানা দিন, ৪) ক্যাশ অন ডেলিভারি বা অনলাইন পেমেন্ট বেছে নিন, ৫) অর্ডার নিশ্চিত করুন। আপনি একটি অর্ডার নম্বর পাবেন, যা এখানে ট্র্যাক করা যাবে।");
      const fallback = q ? `${steps} ${txt(lang, `For a cart total of ${money(total)}, delivery ${q.area === "inside" ? "inside" : "outside"} the city is ${money(q.fee)}${q.freeShipping ? " (free shipping applied)" : ""}, estimated ${q.eta}.`, `কার্টের মোট ${money(total)} হলে, ডেলিভারি ${q.area === "inside" ? "শহরের ভিতরে" : "শহরের বাইরে"} ${money(q.fee)}${q.freeShipping ? " (ফ্রি শিপিং প্রযোজ্য)" : ""}, আনুমানিক সময় ${q.eta}।`)}`
                : steps;
      // V4.6 (fix 1): AI words the checkout help from the same steps/quote.
      const facts = [`Checkout steps: ${steps}`, q ? `For a cart total of ${money(total)}, delivery ${q.area === "inside" ? "inside" : "outside"} the city is ${money(q.fee)}${q.freeShipping ? " (free shipping applied)" : ""}, estimated ${q.eta}.` : ""].filter(Boolean).join("\n");
      reply = await aiCompose(lang, input.message, facts, fallback, aiCtx);
      // No cart mutation: no verified shop cart API contract (see shop.config cartActionsEnabled).
    }
    else if (intent === "coupons" || intent === "flash_sale" || intent === "offers") {
      // V4.3: there is NO public coupon list (GET /coupons is admin-only)
      // — never claim "no coupons" from a list call that cannot work.
      // Invite a code instead; applyCoupon checks it against the shop's
      // eligibility endpoints.
      // V4.6 (fix 5): flash sales are read WITH their schedule. Before
      // V4.6 the connector wrapped the shop's {total,page,limit,sales}
      // payload as ONE fake sale, so "when will the next flash sale
      // start?" got "Flash sales: Flash sale" — a title, no dates. Now
      // the sales are classified active vs upcoming and answered with the
      // actual start/end date-times from the backend.
      const schedule = await ShopConnectorService.flashSaleSchedule().catch(() => ({ active: [] as ShopOffer[], upcoming: [] as ShopOffer[], next: undefined as ShopOffer | undefined }));
      const showFlash = intent !== "coupons"; const showCoupons = intent !== "flash_sale";
      const factLines: string[] = [];
      const parts: string[] = [];
      if (showFlash) {
        for (const o of schedule.active.slice(0, 5)) {
          factLines.push(`Flash sale RUNNING NOW: "${o.title}"${o.discount ? ` (discount: ${o.discount})` : ""}${o.validUntil ? ` — ends ${formatShopDateTime(o.validUntil, lang)}` : ""}.`);
          parts.push(`${txt(lang, "Flash sale running now", "এখন চলছে ফ্ল্যাশ সেল")}: ${o.title}${o.validUntil ? ` — ${txt(lang, "ends", "শেষ হবে")} ${formatShopDateTime(o.validUntil, lang)}` : ""}`);
        }
        if (schedule.next) {
          const o = schedule.next;
          factLines.push(`NEXT flash sale: "${o.title}"${o.discount ? ` (discount: ${o.discount})` : ""} — starts ${formatShopDateTime(o.validFrom, lang)}${o.validUntil ? `, ends ${formatShopDateTime(o.validUntil, lang)}` : ""}.`);
          parts.push(`${txt(lang, "Next flash sale", "পরের ফ্ল্যাশ সেল")}: ${o.title} — ${txt(lang, "starts", "শুরু হবে")} ${formatShopDateTime(o.validFrom, lang)}${o.validUntil ? `, ${txt(lang, "ends", "শেষ হবে")} ${formatShopDateTime(o.validUntil, lang)}` : ""}`);
        }
        if (!schedule.active.length && !schedule.next) {
          factLines.push("There is no flash sale running now, and the shop's public flash-sale list has no upcoming sale scheduled.");
          parts.push(txt(lang, "There are no flash sales running right now, and none is scheduled in the shop's public list. Ask me to find a product and I will show you the best current price.", "এখন কোনো ফ্ল্যাশ সেল চলছে না, এবং শপের পাবলিক তালিকায় আসন্ন কোনো সেলও নির্ধারিত নেই। পণ্য খুঁজতে বলুন, আমি সেরা বর্তমান দাম দেখিয়ে দেব।"));
        }
      }
      if (showCoupons) {
        factLines.push("Coupon codes cannot be listed publicly; if the customer sends a code, it is checked against their cart with the shop's eligibility endpoint.");
        parts.push(txt(lang,
          "Have a coupon code? Send it to me and I'll check it with the shop right away — codes are validated against your cart, so I can't list them here.",
          "কুপন কোড আছে? আমাকে পাঠান, আমি এখনই শপে যাচাই করে দিচ্ছি — কোড আপনার কার্টের বিপরীতে যাচাই হয়, তাই এখানে তালিকা দেখানো যায় না।"));
      }
      const fallback = parts.join("\n");
      const res = await pipelineAnswer({ extraFacts: factLines.join("\n"), fallbackReply: fallback });
      if (!res || res.kind === "none") reply = await aiCompose(lang, input.message, factLines.join("\n"), fallback, aiCtx);
    }
    else if (intent === "add_to_cart") {
      // V4 text form of the product-card button: "add <product> to cart".
      const term = input.message.replace(/add (this|it|that|them)? ?to (my )?cart|add to cart|কার্টে যোগ|কার্টে দিন/gi, "").trim();
      const found = term ? (await ShopConnectorService.searchProductsWithRetry(term).catch(() => ({ products: [] as ShopProduct[] }))).products : [];
      if (found[0]) {
        const r = await ShoppingService.addToCart(clientKey, { sessionId: input.sessionId, shopJwt: input.shopJwt, productRef: found[0].id, area: input.area, language: lang });
        reply = r.reply; cart = r.cart; products = [found[0]];
      } else {
        reply = txt(lang, "Which product should I add? Tell me its name — for example: \"Add Wireless Earbuds to cart\". You can also tap \"Add to cart\" on any product card.",
                          "কোন পণ্যটি কার্টে যোগ করব? নামটি বলুন — যেমন: \"Add Wireless Earbuds to cart\"। পণ্যের কার্ডে \"Add to cart\" বোতামও চাপতে পারেন।");
      }
    }
    else if (intent === "buy") {
      // V4.7 BUY: "i want to buy this / it / <product>" — uniform for
      // every reference form (V4.6: "buy it" worked only because the AI
      // improvised in the unknown branch, "buy this" was product-searched).
      // Resolve the target (named → search; "this/it" → the context
      // product), confirm it with price/stock, then ask the delivery
      // area — the pendingBuy state completed by the consumption block
      // at the top of handle() (and protected by the SOP §5 clarifying-
      // question interception: "which city?" gets an answer + a re-ask).
      const buyTarget = parseBuyTarget(input.message);
      let product: ShopProduct | undefined;
      if (buyTarget?.name) product = (await ShopConnectorService.searchProductsWithRetry(buyTarget.name).catch(() => ({ products: [] as ShopProduct[] }))).products[0];
      if (!product) product = await resolveContextProduct();
      if (!product) {
        const shown = sessionProducts.get(sessionKey)?.lastShown || [];
        products = shown.slice(0, 5);
        const { facts } = await shopFactsForAi();
        reply = await aiCompose(lang, input.message, facts, txt(lang,
          "I'd be happy to help you buy — which product would you like? Tell me its name, or tap one of the products I've shown you.",
          "আপনাকে কিনতে সাহায্য করতে পারলে খুশি হব — কোন পণ্যটি চান? নাম বলুন, অথবা দেখানো পণ্যগুলোর একটিতে চাপ দিন।"), aiCtx);
      } else {
        rememberViewedProduct(sessionKey, product);
        products = [product];
        const shopSettings = await ShopConnectorService.settings().catch(() => ({} as Record<string, unknown>));
        const cityName = String(shopSettings["shipping_business_city"] || shopSettings["contact_city"] || "the city");
        const [qIn, qOut] = await Promise.all([
          ShopConnectorService.shippingQuote("inside", product.price || 0),
          ShopConnectorService.shippingQuote("outside", product.price || 0),
        ]);
        const areaPrompt = txt(lang,
          `To help you place your order, could you let me know if you need delivery inside the city (${money(qIn.fee)}, taking ${qIn.eta}) or outside the city (${money(qOut.fee)}, taking ${qOut.eta})?`,
          `অর্ডার করতে সাহায্যের জন্য জানাবেন কি — ডেলিভারি শহরের ভিতরে (${money(qIn.fee)}, সময় ${qIn.eta}) নাকি শহরের বাইরে (${money(qOut.fee)}, সময় ${qOut.eta}) দরকার?`);
        pendingBuy.set(sessionKey, { product, step: "area", cityName });
        lastFlowPrompt.set(sessionKey, areaPrompt);
        flowQuickReplies = lang === "bn" ? ["শহরের ভিতরে", "শহরের বাইরে"] : ["Inside the city", "Outside the city"];
        const facts = [
          productFacts(product),
          `Delivery inside the city (${cityName}): ${money(qIn.fee)}, estimated ${qIn.eta}.`,
          `Delivery outside the city: ${money(qOut.fee)}, estimated ${qOut.eta}.`,
          `The customer wants to buy this product. Confirm the choice warmly with its price and stock, then ask the delivery-area question.`,
        ].join("\n");
        const fallback = `${txt(lang, `Great choice! The ${product.name} is ${product.stock !== undefined ? (product.stock > 0 ? "currently in stock" : "currently out of stock") : "available"} and costs ${money(product.price)}.`, `দারুণ পছন্দ! ${product.name} ${product.stock !== undefined ? (product.stock > 0 ? "এখন স্টকে আছে" : "এখন স্টকে নেই") : "পাওয়া যাচ্ছে"} এবং দাম ${money(product.price)}।`)}\n${areaPrompt}`;
        reply = await aiCompose(lang, input.message, facts, fallback, aiCtx);
        // The area question must survive AI rewording — it is the flow's
        // pending question (also stored in lastFlowPrompt above).
        if (!/inside the city|outside the city|শহরের ভিতরে|শহরের বাইরে/i.test(reply)) reply = `${reply}\n${areaPrompt}`;
      }
    }
    else if (intent === "reviews") {
      // V4: answers from REAL customer reviews only (Reviews module).
      const term = input.message.replace(/reviews?|ratings?|রিভিউ|রেটিং|what do (customers|buyers) (say|think)|how is the quality of|quality of/gi, "")
        .replace(/\b(what|are|the|is|show|me|tell|about|of|for|on|do|does|people|say)\b/gi, "").replace(/[?]/g, "").replace(/\s+/g, " ").trim() || input.message;
      const r = await ReviewsService.answerForProduct(clientKey, term, lang);
      if (r.product) products = [r.product]; if (!r.found) unanswered = true;
      if (r.found && r.digest && r.product) {
        // V4.6 (fix 1): AI words the review summary — the ratings and the
        // pros/cons phrases are the customers' own, from the digest.
        const d = r.digest;
        const facts = [
          `Product: ${r.product.name}`,
          `Customer reviews: ${d.count} review${d.count === 1 ? "" : "s"}${d.average !== undefined ? `, average rating ${d.average}/5` : ""}.`,
          `Rating breakdown: ${[5, 4, 3, 2, 1].map(k => `${k} stars: ${d.breakdown[k] || 0}`).join(", ")}.`,
          d.pros.length ? `Things customers liked (their own words): ${d.pros.map(p => `"${p}"`).join("; ")}.` : "",
          d.cons.length ? `Things customers criticised (their own words): ${d.cons.map(p => `"${p}"`).join("; ")}.` : "",
        ].filter(Boolean).join("\n");
        const res = await pipelineAnswer({ extraFacts: facts, knownProducts: r.product ? [r.product] : [], fallbackReply: r.reply });
        if (!res || res.kind === "none") reply = await aiCompose(lang, input.message, facts, r.reply, aiCtx);
        if (r.product) products = [r.product];
      } else reply = r.reply;
    }
    else if (intent === "see_more") {
      // V5.2: typed "see more" / "আরো দেখান" (the widget button sends the
      // structured action handled above; Messenger users type it).
      if (!serveSeeMore()) {
        reply = txt(lang, "There's nothing more to show from the last list — tell me a product name or a category and I'll search again.", "আগের তালিকা থেকে আর কিছু দেখানোর নেই — পণ্যের নাম বা ক্যাটাগরি বলুন, আবার খুঁজে দেব।");
      }
    }
    else if (intent === "menu") {
      if (nonShop && leadCaptureEnabled)
        mem.pendingLeadOffer = { interest: fallbackTopic(bizType, input.message) || undefined, source: "help" };
      const items = menuEnabled && !nonShop ? menuFor(lang) : [];
      reply = items.length
        ? `${txt(lang, "Here's what I can do — tap one, or just type:", "আমি যা করতে পারি — একটিতে চাপ দিন, অথবা লিখুন:")}\n${items.map(i => `• ${i.label}`).join("\n")}`
        : nonShop
          ? helpReply({ businessType: bizType, script, leadCaptureEnabled })
          : txt(lang, "Just type what you need — a product name, a shipping question, or your tracking number.", "আপনার যা দরকার লিখুন — পণ্যের নাম, শিপিংয়ের প্রশ্ন, অথবা ট্র্যাকিং নম্বর।");
    }
    else if (intent === "browse") {
      // V4.4: "Show me products" means SHOW THE CATALOGUE — top products as
      // cards + the category list — never a literal search for the phrase.
      // V5.2: the listing is fetched WIDE (up to LISTING_FETCH_LIMIT) and
      // paged 5 at a time behind "See more"; NO "You may also like"
      // recommendations are attached anymore (the user's verdict: related
      // products shown unasked feel pushy — they appear only on the
      // explicit recommend/similar path).
      const { facts, top, categories } = await shopFactsForAi();
      const wide = await ShopConnectorService.searchProducts("", { limit: LISTING_FETCH_LIMIT }).catch(() => [] as ShopProduct[]);
      const page = startListing(sessionKey, "browse", wide.length ? wide : top);
      products = page.batch; listingHasMore = page.hasMore;
      // V4.5: the products ride along as CARDS (widget) / a carousel
      // (Messenger) — the reply text is the intro line + categories ONLY.
      // Before V4.5 the same products were ALSO printed as a text bullet
      // list, so customers saw every product twice.
      const catLine = categories.length ? `\n${txt(lang, "Categories", "ক্যাটাগরি")}: ${categories.join(", ")}` : "";
      const browseRes = products.length || categories.length
        ? await pipelineAnswer({ extraFacts: facts, knownProducts: products.slice(0, 5), fallbackReply: txt(lang, "Here's a look at what we have — tap a product for details, or tell me a category or product name and I'll narrow it down.", "আমাদের পণ্যগুলো দেখুন — কোনো পণ্যে চাপ দিলে বিবরণ পাবেন, অথবা ক্যাটাগরি বা পণ্যের নাম বললে আমি খুঁজে দেব।") }) : null;
      const ai = browseRes && browseRes.kind !== "none" ? browseRes.reply : await aiConverse(lang, input.message, facts, aiCtx);
      if (browseRes && browseRes.kind !== "none") { products = page.batch; listingHasMore = page.hasMore; }
      if (products.length) {
        reply = `${ai || txt(lang, "Here's a look at what we have — tap a product for details, or tell me a category or product name and I'll narrow it down.", "আমাদের পণ্যগুলো দেখুন — কোনো পণ্যে চাপ দিলে বিবরণ পাবেন, অথবা ক্যাটাগরি বা পণ্যের নাম বললে আমি খুঁজে দেব।")}${catLine}`;
      } else if (categories.length) {
        reply = `${ai || txt(lang, "Here's what we sell — tell me a category and I'll show you its products.", "আমরা যা বিক্রি করি — ক্যাটাগরি বলুন, সেই ক্যাটাগরির পণ্য দেখিয়ে দেব।")}${catLine}`;
      } else {
        reply = ai || txt(lang, "I couldn't load the catalogue just now. Tell me what you're looking for — a product name or a category — and I'll search for it directly.", "ক্যাটালগটি এখন লোড করতে পারিনি। আপনি কী খুঁজছেন — পণ্যের নাম বা ক্যাটাগরি — বলুন, আমি সরাসরি খুঁজে দেব।");
        if (!ai) unanswered = true;
      }
    }
    else if (intent === "about") {
      // Identity/capability question. Non-shop: identity facts only
      // (never shop catalogue facts) + the client's own memory; the
      // fallback is the per-type help line.
      const aboutFallback = nonShop
        ? helpReply({ businessType: bizType, script, leadCaptureEnabled })
        : txt(lang,
          "I'm this shop's virtual assistant — a chatbot here to make shopping easier. I can show you products and categories, check prices and stock, quote shipping costs, track a parcel or your order, help with returns and exchanges, check coupon codes and offers, and explain what a product is good for. Just tell me what you need!",
          "আমি এই শপের ভার্চুয়াল অ্যাসিস্ট্যান্ট — কেনাকাটা সহজ করতে এখানে আছি। আমি পণ্য ও ক্যাটাগরি দেখাতে, দাম ও স্টক জানাতে, শিপিং খরচ বলতে, পার্সেল বা অর্ডার ট্র্যাক করতে, রিটার্ন ও এক্সচেঞ্জে সাহায্য করতে, কুপন ও অফার যাচাই করতে এবং পণ্য কী কাজে লাগে তা বোঝাতে পারি। আপনার যা দরকার শুধু বলুন!");
      if (isIdentityMessage(input.message) || nonShop) {
        // Identity (and non-shop about generally): deterministic
        // identity/help line only. The pipeline matched product
        // memory on "tell about yourself" and dumped products.
        reply = aboutFallback; products = []; cards = []; sources = [];
      } else {
        const facts = (await shopFactsForAi()).facts;
        const res = await pipelineAnswer({
          extraFacts: `${facts}\nAssistant identity and capabilities: ${aboutFallback}`,
          fallbackReply: aboutFallback,
        });
        if (!res || res.kind === "none" || res.kind === "clarify") {
          const ai = await aiConverse(lang, input.message, facts, aiCtx);
          reply = ai || aboutFallback;
        } else if (res.matched.some((m) => m.kind === "memory")) intent = "knowledge" as typeof intent;
      }
      if (nonShop && leadCaptureEnabled && !mem.pendingLeadOffer)
        mem.pendingLeadOffer = { source: "help" };
    }
    else if (intent === "usefulness") {
      // V4.6 (fix 4): resolve WHAT the customer means first — a named
      // product (searched with the fix-6 retries), or the product just
      // shown/viewed when they say "this product" / "এটা". Before V4.6
      // the filler text itself ("tell me usefullness of this") was
      // searched as a product name and answered with the not-carried
      // template + a lead pitch.
      const info = parseProductInfo(input.message);
      let target: ShopProduct | undefined;
      if (info?.name) target = pickRelevant(info.name, (await ShopConnectorService.searchProductsWithRetry(info.name).catch(() => ({ products: [] as ShopProduct[] }))).products);   // V5.3: relevance-gated
      if (!target && !info?.name) target = await resolveContextProduct();   // V5.3: only for "this product" — a NAMED lookup that found nothing must not silently become the last product
      const useQuery = target ? target.name : usefulnessProductQuery(input.message);
      const r = await KnowledgeService.getUsefulness(clientKey, useQuery);
      if (target) { rememberViewedProduct(sessionKey, target); products = [target]; }
      const res = await pipelineAnswer({
        extraFacts: r.found ? `What "${useQuery}" is good for (usefulness knowledge):\n${r.summary}` : undefined,
        knownProducts: target ? [target] : [], fallbackReply: r.found ? r.summary : undefined,
      });
      if (!res || res.kind === "none") {
        reply = r.summary; sources = r.sources; if (!r.found) unanswered = true;
        if (r.found && r.sources.length) reply += `\n\n${txt(lang, "Sources", "সূত্র")}: ${r.sources.map(s => s.url).join(" , ")}`;
      } else {
        if (target) products = [target];
        if (r.found && r.sources.length) sources = r.sources;
        if (!r.found && !res.matched.length) unanswered = true;
      }
    }
    else if (intent === "product_details") {
      // V4.6 (fix 4): "tell me about / details of <product>" — or "…of
      // this product" after a card was shown. The answer is built from
      // the shop backend (detail payload + reviews + usefulness), worded
      // by the AI (composeProductDetails). With no name and nothing
      // shown yet, say so honestly instead of searching the filler.
      const info = parseProductInfo(input.message);
      let target: ShopProduct | undefined;
      if (info?.name) target = pickRelevant(info.name, (await ShopConnectorService.searchProductsWithRetry(info.name).catch(() => ({ products: [] as ShopProduct[] }))).products);   // V5.3: relevance-gated
      if (!target && !info?.name) target = await resolveContextProduct();   // V5.3: only for "this product" — a NAMED lookup that found nothing must not silently become the last product
      if (target) {
        rememberViewedProduct(sessionKey, target);
        const dc = await productDetailsContext(clientKey, target, lang);
        const res = await pipelineAnswer({ extraFacts: dc.facts, knownProducts: [dc.detail], fallbackReply: dc.fallback });
        if (!res || res.kind === "none") reply = await aiCompose(lang, input.message, dc.facts, dc.fallback, aiCtx);
        products = [dc.detail];
      } else if (info?.name) {
        reply = txt(lang, `I could not find a product matching "${info.name}" in this shop, so I can't show its details. Try the exact name, or ask me to show you products.`, `এই শপে "${info.name}" মিলিয়ে কোনো পণ্য পাইনি, তাই বিবরণ দেখাতে পারছি না। সঠিক নামটি বলুন, অথবা পণ্য দেখাতে বলুন।`);
        unanswered = true;
        if (leadCaptureEnabled && plausibleProductQuery(info.name) && canPitch(sessionKey)) {
          notePitch(sessionKey);
          LeadsService.setPendingLeadAsk(sessionKey, { productInterest: info.name, channel, source: "not_listed" });
          reply += `\n\n${txt(lang,
            `This shop doesn't carry "${info.name}" yet. If you'd like, I can note it down and let you know if it arrives — just share your name, phone and email.`,
            `এই শপে এখনো "${info.name}" পাওয়া যায় না। আপনি চাইলে নোট করে রাখব এবং এলে জানিয়ে দেব — আপনার নাম, ফোন ও ইমেইল দিন।`)}`;
        }
      } else {
        const { facts } = await shopFactsForAi();
        reply = await aiCompose(lang, input.message, facts, txt(lang,
          "I haven't shown you a product yet in this chat — tell me a product name, or ask me to show you products, and I'll pull up its full details.",
          "এই চ্যাটে এখনো কোনো পণ্য দেখাইনি — পণ্যের নাম বলুন, অথবা পণ্য দেখাতে বলুন, আমি পুরো বিবরণ এনে দেব।"), aiCtx);
      }
    }
    else if (intent === "solution") {
      // ANSWERING PROCESS for a human problem: AI core words/queries →
      // saved quick index (memory + product index incl. the existing
      // problem→solution judge + FAQ) → ALL matched data → AI unified
      // answer. Low confidence → one clarifying question, never a guess.
      // No match stays honest (no forced product) + value-first lead.
      const problem = input.message;
      const res = await pipelineAnswer({});
      if (res && (res.kind === "answer" || res.kind === "faq")) {
        const solPage = startListing(sessionKey, "solution", products.length ? products : res.products, problem.slice(0, 80));
        products = solPage.batch; listingHasMore = solPage.hasMore;
        const first = products[0];
        if (leadCaptureEnabled && first && products.every(p => p.stock !== undefined && p.stock <= 0)) {
          LeadsService.setPendingLeadAsk(sessionKey, { productInterest: first.name, channel, source: "out_of_stock" });
          reply += `\n\n${txt(lang, `It's out of stock right now, though — if you'd like, I can let you know the moment "${first.name}" is back. Just share a phone number or email.`, `তবে এটি এখন স্টকে নেই — চাইলে "${first.name}" স্টকে এলেই জানিয়ে দেব। শুধু একটি ফোন নম্বর বা ইমেইল দিন।`)}`;
        }
      } else if (res && res.kind === "clarify") {
        // reply already holds the ONE clarifying question; no cards, no pitch.
        products = [];
      } else if (res?.solutionKind === "unavailable") {
        shopUnavailable = true;
        reply = txt(lang, `I'm having trouble reaching the shop's catalogue right now, so I can't check what might help with that. Please try again in a moment — or ${config.supportText.toLowerCase()}`, `এই মুহূর্তে শপের ক্যাটালগে পৌঁছাতে পারছি না, তাই এর জন্য কী সাহায্য করতে পারে তা দেখতে পারছি না। একটু পরে আবার চেষ্টা করুন।`);
      } else {
        hadNoResults = true; unanswered = true;
        const cats = await ShopConnectorService.listCategories().catch(() => [] as string[]);
        reply = txt(lang,
          `Thank you for explaining. I searched our whole catalogue — descriptions, tags and attributes included — and I couldn't find a product that genuinely relates to that, so I won't pretend something unrelated will help. ${cats.length ? `Our categories are: ${cats.join(", ")} — if your need fits one of those, tell me and I'll look closely. ` : ""}Or you can ask me for our support contact details and talk it through with a person.`,
          `বুঝিয়ে বলার জন্য ধন্যবাদ। আমি পুরো ক্যাটালগ — বিবরণ, ট্যাগ ও বৈশিষ্ট্যসহ — খুঁজেছি, কিন্তু এর সাথে সত্যিকারভাবে মিলে এমন কোনো পণ্য পাইনি, তাই অপ্রাসঙ্গিক কিছু জোর করে সাজেস্ট করব না। ${cats.length ? `আমাদের ক্যাটাগরি: ${cats.join(", ")} — আপনার প্রয়োজন এর কোনোটির সাথে মিললে বলুন, ভালো করে খুঁজে দেব। ` : ""}অথবা আমাদের সাপোর্টের যোগাযোগ চাইলে কারো সাথে সরাসরি কথা বলতে পারবেন।`);
        if (leadCaptureEnabled) {
          LeadsService.setPendingLeadAsk(sessionKey, { productInterest: problem.slice(0, 80), channel, source: "not_listed" });
          reply += `\n\n${txt(lang,
            `If you'd like, I can note this need down and let you know if the shop brings in something for it — just share your name and a phone number or email.`,
            `চাইলে এই প্রয়োজনটি নোট করে রাখব — শপে এর জন্য কিছু এলে জানিয়ে দেব। আপনার নাম এবং একটি ফোন নম্বর বা ইমেইল দিন।`)}`;
        }
      }
    }
    else if (intent === "recommend") {
      // V5.2: this intent IS the customer's explicit ask for suggestions
      // ("recommend / similar / related") — the one place extra products
      // are welcome. They now arrive as the paged MAIN list (5 at a
      // time, "See more" for the rest); the separate recommendations /
      // "You may also like" block is gone everywhere, including here.
      const term = input.message.replace(/recommend|suggest|similar|related|like this|show me/gi, "").trim();
      const found = term ? await ShopConnectorService.searchProducts(term, { limit: LISTING_FETCH_LIMIT }) : await ShopConnectorService.searchProducts("", { limit: LISTING_FETCH_LIMIT });
      const page = startListing(sessionKey, "recommend", found, term || undefined);
      products = page.batch; listingHasMore = page.hasMore;
      if (products.length) {
        const pageBatch = products;
        const res = await pipelineAnswer({
          extraFacts: `Products the customer asked to be recommended (cards shown below):\n${pageBatch.map(p => `• ${p.name} — ${money(p.price)}${p.stock !== undefined ? ` (${p.stock > 0 ? "in stock" : "out of stock"})` : ""}`).join("\n")}`,
          knownProducts: pageBatch,
          fallbackReply: txt(lang, "You may like these — tap any card for details:", "আপনার পছন্দ হতে পারে — বিবরণের জন্য যেকোনো কার্ডে চাপ দিন:"),
        });
        products = pageBatch; listingHasMore = page.hasMore;
        if (!res || res.kind === "none")
          reply = txt(lang, "You may like these — tap any card for details:", "আপনার পছন্দ হতে পারে — বিবরণের জন্য যেকোনো কার্ডে চাপ দিন:");
      } else { reply = txt(lang, `I could not find anything to recommend for "${term}". Tell me a product or category you like.`, `"${term}"-এর জন্য কিছু সাজেস্ট করতে পারিনি। কোন পণ্য বা ক্যাটাগরি পছন্দ, বলুন।`); unanswered = true; }
    }
    else if (intent === "unknown" || !searchable) {
      // ANSWERING PROCESS: extraction → saved index (memory/product/FAQ)
      // → unified answer; low confidence → one clarifying question.
      // Only when nothing at all matched does the conversational
      // capabilities reply remain (never a fake product-not-found).
      const res = await pipelineAnswer({});
      if (!res || res.kind === "none") {
        // Learning loop: a real question nothing matched joins the
        // unanswered queue so owner/client can answer it in the dashboard
        // and teach the bot (conversational filler never queues).
        if (!isConversationalQuery(input.message) && input.message.trim().length >= 8)
          unanswered = true;
        const { facts } = await shopFactsForAi();
        const ai = await aiConverse(lang, input.message, facts, aiCtx);
        reply = ai || txt(lang,
          "Happy to help! I can find products and check prices and stock, quote shipping costs, track a parcel or your order, help with returns and exchanges, or check offers and coupon codes. Could you tell me a little more about what you're looking for?",
          "খুশি মনে সাহায্য করছি! আমি পণ্য খুঁজে দাম ও স্টক জানাতে, শিপিং খরচ বলতে, পার্সেল বা অর্ডার ট্র্যাক করতে, রিটার্ন ও এক্সচেঞ্জে সাহায্য করতে, অফার ও কুপন যাচাই করতে পারি। আপনি কী খুঁজছেন, আরেকটু বিস্তারিত বলবেন?");
      } else if (res.matched.some((m) => m.kind === "memory")) intent = "knowledge" as typeof intent;
    }
    else {
      // V4.8 STRUCTURED SEARCH. V4.7 searched the shop for the customer's whole sentence minus "show me/find/
      // search/products" ("i'm looking for a red running shoe under 3000 taka"). Now: product words only, with
      // the budget / sort sent to the shop as real filters; a budget with nothing inside it falls back to the
      // closest options (and says so); a shop OUTAGE is reported as an outage — never as "not carried" + lead pitch.
      // V5.2: fetch WIDE (LISTING_FETCH_LIMIT, not the shop's default 12)
      // so the listing pager has real pages to serve; only the first
      // page of 5 is shown (see the startListing call below).
      const filters: ProductFilters = { minPrice: pf.minPrice, maxPrice: pf.maxPrice, sort: pf.sort, limit: LISTING_FETCH_LIMIT };
      const query = pf.terms;
      const budgetText = [pf.minPrice !== undefined ? txt(lang, `from ${money(pf.minPrice)}`, `${money(pf.minPrice)} থেকে`) : "", pf.maxPrice !== undefined ? txt(lang, `up to ${money(pf.maxPrice)}`, `${money(pf.maxPrice)} পর্যন্ত`) : ""].filter(Boolean).join(" ");
      const found = await ShopConnectorService.searchProductsWithRetry(query, filters);
      products = found.products;
      let relaxedBudget = false;
      if (!products.length && !found.unavailable) {
        if (query) for (const term of await suggestSearchTerms(query)) {
          const hits = await ShopConnectorService.searchProducts(term, filters).catch(() => [] as ShopProduct[]);
          if (hits.length) { products = hits; break; }
        }
        if (!products.length && query && (pf.maxPrice !== undefined || pf.minPrice !== undefined)) {
          const wider = await ShopConnectorService.searchProductsWithRetry(query, { sort: pf.maxPrice !== undefined ? "price_asc" : "price_desc", limit: LISTING_FETCH_LIMIT });
          if (wider.products.length) { products = wider.products; relaxedBudget = true; }
        }
      }
      if (!products.length && found.unavailable) {
        shopUnavailable = true;
        reply = txt(lang, `I'm having trouble reaching the shop's catalogue right now, so I can't check ${query ? `"${query}"` : "products"} reliably. Please try again in a moment — or ${config.supportText.toLowerCase()}`, `এই মুহূর্তে শপের ক্যাটালগে পৌঁছাতে পারছি না, তাই ${query ? `"${query}"` : "পণ্য"} নিশ্চিতভাবে দেখাতে পারছি না। একটু পরে আবার চেষ্টা করুন।`);
      } else if (products.length) {
        const sortText = pf.sort ? { price_asc: txt(lang, "lowest price first", "কম দাম আগে"), price_desc: txt(lang, "highest price first", "বেশি দাম আগে"), rating: txt(lang, "top rated", "সেরা রেটিং"), popular: txt(lang, "most popular", "জনপ্রিয়"), newest: txt(lang, "newest first", "নতুন আগে"), sale: txt(lang, "on sale", "ছাড়ে") }[pf.sort] : "";
        const list = products.slice(0, 5).map(p => `• ${p.name} — ${money(p.price)}${p.flashSale ? txt(lang, " (flash sale price", " (ফ্ল্যাশ সেল মূল্য") + (p.comparePrice ? txt(lang, `, regular ${money(p.comparePrice)})`, `, সাধারণ ${money(p.comparePrice)})`) : ")") : ""}${p.priceMax ? txt(lang, ` (up to ${money(p.priceMax)} by variant)`, ` (ভেরিয়েন্ট অনুযায়ী ${money(p.priceMax)} পর্যন্ত)`) : ""}${p.stock !== undefined ? ` (${p.stock > 0 ? txt(lang, "in stock", "স্টকে আছে") : txt(lang, "out of stock", "স্টকে নেই")})` : ""}`).join("\n");
        const facts = [
          `Customer's request: "${input.message}"`,
          query ? `Searched the shop for: ${query}` : "Browsing the catalogue by the filters below",
          budgetText ? `Budget the customer stated: ${budgetText}` : "", sortText ? `Ordered: ${sortText}` : "",
          relaxedBudget ? "NOTE: nothing matched inside that budget — these are the CLOSEST options outside it. Say so plainly; do not pretend they fit the budget." : "",
          `Products found (verified from the shop; cards with photos are shown right below your message, so do not repeat the whole list):`, list,
        ].filter(Boolean).join("\n");
        const fallback = relaxedBudget
          ? txt(lang, `Nothing matched ${budgetText} for "${query}" — here are the closest options:`, `${budgetText} এর মধ্যে "${query}" পাইনি — সবচেয়ে কাছাকাছি অপশনগুলো:`)
          : budgetText ? txt(lang, `Here are options ${budgetText}${query ? ` for "${query}"` : ""} — tap a product for details:`, `${budgetText}${query ? ` "${query}"` : ""} — বিবরণের জন্য পণ্যে চাপ দিন:`)
          : txt(lang, "Here is what I found — tap a product for details:", "যা পেয়েছি — বিবরণের জন্য পণ্যে চাপ দিন:");
        const foundProducts = products;
        const res = await pipelineAnswer({ extraFacts: facts, knownProducts: foundProducts.slice(0, 5), fallbackReply: fallback });
        if (!res || res.kind === "none") reply = await aiCompose(lang, input.message, facts, fallback, aiCtx);
        products = foundProducts;
        // V5.2: NO "You may also like" recommendations on a search reply
        // anymore, and only the first PAGE of the results is shown —
        // the rest wait behind "See more" (the all-out-of-stock check
        // below still reads the FULL result set, before paging).
        const allOutOfStock = products.every(p => p.stock !== undefined && p.stock <= 0);
        const page = startListing(sessionKey, "search", products, query || undefined);
        products = page.batch; listingHasMore = page.hasMore;
        // V4 value-first lead capture: everything found is out of stock — offer the alert FIRST (the benefit).
        if (leadCaptureEnabled && allOutOfStock) {
          LeadsService.setPendingLeadAsk(sessionKey, { productInterest: products[0].name, channel, source: "out_of_stock" });
          reply += `\n\n${txt(lang,
            `Everything matching is out of stock right now. If you'd like, I can let you know the moment "${products[0].name}" is back — just share a phone number or email and I'll set the alert for you.`,
            `মিলে যাওয়া সব পণ্যই এখন স্টকে নেই। চাইলে "${products[0].name}" স্টকে এলেই জানিয়ে দেব — শুধু একটি ফোন নম্বর বা ইমেইল দিন, আমি অ্যালার্ট সেট করে রাখব।`)}`;
        }
      } else {
        hadNoResults = true;
        clearListing(sessionKey); // V5.2: a failed search retires the previous listing — "see more" must never resurrect a stale list.
        const what = query || txt(lang, "that", "এটি");
        reply = budgetText && query
          ? txt(lang, `I couldn't find "${query}" ${budgetText} in this shop. Try a different budget or name, or ${config.supportText.toLowerCase()}`, `এই শপে ${budgetText} এর মধ্যে "${query}" পাইনি। অন্য বাজেট বা নাম দিয়ে চেষ্টা করুন।`)
          : txt(lang, `I could not find a product matching "${what}" in this shop. Try a different name or category, or ${config.supportText.toLowerCase()}`, `এই শপে "${what}" মিলিয়ে কোনো পণ্য পাইনি। অন্য নাম বা ক্যাটাগরি দিয়ে চেষ্টা করুন।`);
        unanswered = true;
        // Saved index first: memory/FAQ may answer even when live product
        // search found nothing. Otherwise the honest not-found reply.
        const res = await pipelineAnswer({});
        if (res && res.kind !== "none" && res.kind !== "clarify") {
          unanswered = false;
        } else {
          const { facts: nfFacts } = await shopFactsForAi();
          reply = await aiCompose(lang, input.message, `${nfFacts}\nNo product in this shop matched "${what}"${budgetText ? ` ${budgetText}` : ""}. Say so plainly in ONE sentence (never claim the shop will not or cannot get it), then point to the closest categories listed above or ask ONE short clarifying question. Do not ask for contact details.`, reply, aiCtx);
          answeringLogId = undefined; answeringMeta = undefined;
        }
        // V4 value-first lead capture + demand log — only for a real product word, never filler/gibberish, and not repeatedly (V5.3).
        if (unanswered && leadCaptureEnabled && query && plausibleProductQuery(query) && !isConversationalQuery(query) && canPitch(sessionKey)) {
          notePitch(sessionKey);
          LeadsService.setPendingLeadAsk(sessionKey, { productInterest: query, channel, source: "not_listed" });
          reply += `\n\n${txt(lang,
            `This shop doesn't carry "${query}" yet. If you'd like, I can note it down and let you know if it arrives — just share your name and a phone number or email.`,
            `এই শপে এখনো "${query}" পাওয়া যায় না। চাইলে নোট করে রাখব এবং এলে জানিয়ে দেব — আপনার নাম এবং ফোন বা ইমেইল দিন।`)}`;
        }
      }
    }
    // V4.6: remember what this reply showed — "tell me about this
    // product" in the NEXT message resolves against these cards.
    if (products.length) rememberShownProducts(sessionKey, products);
    // V4.7 MEMORY SYNC: fold this turn into the structured session memory
    // (products in focus, flow in progress + its pending question,
    // language, topic, cart snapshot) and append the turn to the history
    // window the AI receives next time. Written through to
    // ChatSession.memory after persist() has the session row in place.
    // Correction round final hygiene: deduped/capped sources, deduped
    // cards with no duplicate title/subtitle, script remembered.
    sources = dedupeSources(sources, 4);
    cards = sanitiseCards(cards);
    if (nonShop && (/(catalogue|catalog) (is )?(unreachable|unavailable)|couldn'?t load the catalogue|trouble reaching the shop|ক্যাটালগ.*(পারছি না|লোড করতে পারিনি)/i.test(reply)
        || isCrossBusinessLeak(bizType, reply))) {
      // Final hygiene: a shop-failure line or another business's
      // products/packages (contaminated memory/FAQ/AI) never reaches
      // a school/apartment/generic visitor.
      products = []; cards = []; sources = [];
      reply = noMemoryReply({ businessType: bizType, script, message: input.message,
        leadCaptureEnabled,
        entityName: bizType === "webcraft" ? mem.lastEntity?.name : undefined });
      if (leadCaptureEnabled && !LeadsService.getPendingLeadAsk(sessionKey))
        mem.pendingLeadOffer = { interest: fallbackTopic(bizType, input.message) || undefined,
          source: "nonshop_guard" };
    }
    mem.language = lang;
    mem.replyScript = script;
    // A language QUESTION ("can you speak bangla") is not a standing
    // instruction; only an explicit directive sets the tie-break pref,
    // and clear per-message language always wins over it.
    if (dir && !dir.question) mem.languagePref = dir.lang;
    SessionMemoryService.noteTopic(mem, handledByFlow ? replyIntent : intent);
    if (products.length) SessionMemoryService.noteShown(clientKey, input.sessionId as string, products);
    // The memory's "product in focus" mirrors the routing context
    // exactly: last viewed, else the first of the last shown.
    const viewedNow = contextProduct(sessionKey);
    if (viewedNow) SessionMemoryService.noteViewed(clientKey, input.sessionId as string, viewedNow);
    if (cart) mem.cartSummary = `${cart.lines.map(l => `${l.quantity} × ${l.name}`).join(", ")} — total ${money(cart.grandTotal)}`;
    if (GiftService.hasFlow(sessionKey)) mem.pendingFlow = { kind: "gift", summary: "gift flow in progress", prompt: lastFlowPrompt.get(sessionKey) };
    else if (ReturnsService.hasFlow(returnKey)) mem.pendingFlow = { kind: "return", summary: "return/exchange flow in progress", prompt: lastFlowPrompt.get(sessionKey) };
    else if (pendingBuy.has(sessionKey)) mem.pendingFlow = { kind: "buy", summary: `buying "${pendingBuy.get(sessionKey)?.product.name}" — waiting for the delivery area (inside/outside the city)`, prompt: lastFlowPrompt.get(sessionKey) };
    else if (pendingNumberAsk.has(sessionKey)) mem.pendingFlow = { kind: pendingNumberAsk.get(sessionKey) === "tracking" ? "tracking" : "order_tracking", summary: "waiting for the tracking/order number", prompt: reply };
    else if (leadCaptureEnabled && LeadsService.getPendingLeadAsk(sessionKey)) mem.pendingFlow = { kind: "lead", summary: "offered to save the customer's name/phone/email for a follow-up", prompt: reply };
    else mem.pendingFlow = undefined;
    // V5.2: the history copy of a quoted turn carries its quote, so the
    // NEXT turns' AI context still knows what the follow-up referred to
    // (the persisted ChatMessage keeps the clean text + metadata).
    SessionMemoryService.pushTurn(mem, replyTo ? `[replying to ${replyTo.role === "assistant" ? "the assistant" : "themselves"}: "${replyTo.content.slice(0, 160)}"] ${input.message}` : input.message, reply);
    // V4: tap-to-shop menu rides along on greeting / menu replies (and on
    // Messenger, where it renders as quick replies).
    const actions: MenuAction[] = menuEnabled && !nonShop && (replyIntent === "greeting" || replyIntent === "menu" || intent === "about") ? menuFor(lang) : [];
    const out: ChatReply = { sessionId: input.sessionId || "", reply, intent: handledByFlow ? replyIntent : intent, language: lang, replyScript: script, products, recommendations, sources,
      answerLogId: answeringLogId, feedbackId: answeringLogId, faqEntryId: answeringFaqId, answering: answeringMeta, quickReplies: flowQuickReplies ?? suggestionsFor({ lang, intent: handledByFlow ? replyIntent : intent, productCount: products.length, firstProductOutOfStock: products.length > 0 && products[0].stock !== undefined && products[0].stock <= 0, pending: mem.pendingFlow?.kind === "checkout" ? undefined : mem.pendingFlow?.kind, shoppingEnabled: shopConfig.cartActionsEnabled, hadNoResults, shopUnavailable, nonShop, businessType: bizType, script, topic: fallbackTopic(bizType, input.message) || (replyIntent === "human" ? "contact" : null) }), actions, cart, cards, mirror: mirrorMeta, hasMore: listingHasMore || undefined };
    out.sessionId = await persist(input.sessionId, clientKey, input.visitorId, input.message, out, channel, replyTo);
    await SessionMemoryService.save(clientKey, out.sessionId).catch(() => undefined);
    if (unanswered) await AdminService.logUnanswered(clientKey, input.message, intent, out.sessionId);
    return out;
  },
};
export { shopConfig };
