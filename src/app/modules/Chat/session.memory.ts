import { prisma } from "../../../shared/prisma";
import { ShopProduct } from "../ShopConnector/shopconnector.types";

/**
 * V4.7 — CONVERSATION MEMORY (docs/AI-SOP.md §5).
 *
 * Before V4.7 the AI received only the current message + this turn's
 * facts: it could not remember what "this product" was two turns ago,
 * forgot the customer's name, and treated a follow-up question as a brand
 * new request. Now every session carries a structured memory:
 *
 *   - contextProduct / lastShown — what "this product / it / এটা" means;
 *   - pendingFlow — a guided flow (gift / return / buy / tracking-ask /
 *     lead) that is waiting for the customer's answer, incl. the exact
 *     question last asked, so a clarifying question can be answered and
 *     the pending question repeated without losing the flow;
 *   - customer — name/phone/email once captured (lead, stock alert);
 *   - language — the customer's language so far;
 *   - cartSummary — last known cart snapshot;
 *   - topics — intents handled so far;
 *   - history — the last ~12 messages (user + assistant), passed into
 *     EVERY AI call so the AI actually converses in context.
 *
 * Storage: an in-process map is authoritative during a turn; the memory
 * is written through to ChatSession.memory (JSON) after each turn and
 * rehydrated from the DB (falling back to the persisted ChatMessage
 * history) when a session is first touched after a restart. Everything
 * is best-effort — a DB outage degrades to in-process memory, never a
 * crashed chat. Keys are `${clientKey}:${sessionId}` — per shop, per
 * customer session; nothing is shared across shops or customers.
 */

export interface MemoryProductRef { id?: string; name: string; price?: number }
export interface PendingFlowMemory {
  kind: "gift" | "return" | "buy" | "tracking" | "order_tracking" | "lead" | "checkout";
  /** Human summary of where the flow stands, e.g. "waiting for the delivery area". */
  summary: string;
  /** The exact question the bot last asked (repeated after a clarification). */
  prompt?: string;
}
export interface SessionMemory {
  contextProduct?: MemoryProductRef;
  lastShown: MemoryProductRef[];
  pendingFlow?: PendingFlowMemory;
  customer?: { name?: string; phone?: string; email?: string };
  language?: string;
  /** Correction round: reply script of the last turn (en/bn/banglish). */
  replyScript?: "en" | "bn" | "banglish";
  /** Correction round: entity in focus for mirror/agency clients
   *  ("elite store only", "tell me more about this"). */
  lastEntity?: { slug?: string; name: string; topic?: string };
  lastTopic?: string;
  /** Correction round: the bot offered a lead/custom-quote/contact
   *  follow-up and is waiting — a bare "yes." continues it. */
  pendingLeadOffer?: { interest?: string; source: string; prompt?: string };
  /** V5.3: the customer ASKED for this language ("write me in Bengali") — it overrides per-message detection until they change it. */
  languagePref?: "bn" | "en";
  cartSummary?: string;
  topics: string[];
  history: { role: "user" | "assistant"; content: string }[];
}

export const HISTORY_LIMIT = 12;
const CONTENT_CAP = 600;
const TOPICS_CAP = 8;
const SHOWN_CAP = 8;

export const emptyMemory = (): SessionMemory => ({ lastShown: [], topics: [], history: [] });

const store = new Map<string, SessionMemory>();
export const __sessionMemoryStore = store;

const keyOf = (clientKey: string, sessionId: string) => `${clientKey}:${sessionId}`;
const cap = (s: string) => (s.length > CONTENT_CAP ? `${s.slice(0, CONTENT_CAP)}…` : s);
const productRef = (p: ShopProduct): MemoryProductRef => ({ id: p.id !== undefined ? String(p.id) : undefined, name: p.name, price: p.price });

/** Normalise whatever came back from the DB JSON column into a memory. */
export const sanitiseMemory = (raw: unknown): SessionMemory => {
  const mem = emptyMemory();
  if (!raw || typeof raw !== "object") return mem;
  const r = raw as Record<string, any>;
  if (r.contextProduct && typeof r.contextProduct.name === "string") mem.contextProduct = { id: r.contextProduct.id, name: r.contextProduct.name, price: r.contextProduct.price };
  if (Array.isArray(r.lastShown)) mem.lastShown = r.lastShown.filter((p: any) => p && typeof p.name === "string").slice(0, SHOWN_CAP).map((p: any) => ({ id: p.id, name: p.name, price: p.price }));
  if (r.pendingFlow && typeof r.pendingFlow.kind === "string") mem.pendingFlow = { kind: r.pendingFlow.kind, summary: String(r.pendingFlow.summary || ""), prompt: r.pendingFlow.prompt ? String(r.pendingFlow.prompt) : undefined };
  if (r.customer && typeof r.customer === "object") mem.customer = { name: r.customer.name, phone: r.customer.phone, email: r.customer.email };
  if (typeof r.language === "string") mem.language = r.language;
  if (r.replyScript === "en" || r.replyScript === "bn" || r.replyScript === "banglish") mem.replyScript = r.replyScript;
  if (r.lastEntity && typeof r.lastEntity.name === "string") mem.lastEntity = { slug: r.lastEntity.slug, name: r.lastEntity.name, topic: r.lastEntity.topic };
  if (typeof r.lastTopic === "string") mem.lastTopic = r.lastTopic;
  if (r.pendingLeadOffer && typeof r.pendingLeadOffer.source === "string") mem.pendingLeadOffer = { interest: r.pendingLeadOffer.interest, source: r.pendingLeadOffer.source, prompt: r.pendingLeadOffer.prompt };
  if (r.languagePref === "bn" || r.languagePref === "en") mem.languagePref = r.languagePref;
  if (typeof r.cartSummary === "string") mem.cartSummary = r.cartSummary;
  if (Array.isArray(r.topics)) mem.topics = r.topics.filter((t: any) => typeof t === "string").slice(-TOPICS_CAP);
  if (Array.isArray(r.history)) mem.history = r.history.filter((h: any) => h && (h.role === "user" || h.role === "assistant") && typeof h.content === "string").slice(-HISTORY_LIMIT).map((h: any) => ({ role: h.role, content: cap(h.content) }));
  return mem;
};

/** Compact one-block rendering for the AI system prompt (SOP §5). */
export function renderMemory(mem: SessionMemory): string {
  const lines: string[] = [];
  if (mem.contextProduct) lines.push(`Product in focus ("this product" / "it"): ${mem.contextProduct.name}${mem.contextProduct.price !== undefined ? ` — ${mem.contextProduct.price}` : ""}`);
  if (mem.lastShown.length) lines.push(`Products shown most recently: ${mem.lastShown.map(p => p.name).join("; ")}`);
  if (mem.pendingFlow) lines.push(`In progress: ${mem.pendingFlow.kind} — ${mem.pendingFlow.summary}${mem.pendingFlow.prompt ? `. You last asked the customer: "${mem.pendingFlow.prompt}"` : ""}`);
  const c = mem.customer;
  if (c && (c.name || c.phone || c.email)) lines.push(`Customer details already given: ${[c.name && `name ${c.name}`, c.phone && `phone ${c.phone}`, c.email && `email ${c.email}`].filter(Boolean).join(", ")}`);
  if (mem.languagePref) lines.push(`The customer once asked for replies in ${mem.languagePref === "bn" ? "Bangla" : "English"} — but always answer in the language of their latest message when it is clear`);
  else if (mem.language) lines.push(`Customer's language so far: ${mem.language === "bn" ? "Bangla" : "English"}`);
  if (mem.cartSummary) lines.push(`Cart: ${mem.cartSummary}`);
  if (mem.lastEntity) lines.push(`Topic/entity in focus ("this" / "it" / "only that"): ${mem.lastEntity.name}${mem.lastTopic ? ` (last topic: ${mem.lastTopic})` : ""}`);
  if (mem.pendingLeadOffer) lines.push(`You offered a follow-up (${mem.pendingLeadOffer.source}${mem.pendingLeadOffer.interest ? ` about ${mem.pendingLeadOffer.interest}` : ""}) and are waiting for yes/no or contact details.`);
  if (mem.topics.length) lines.push(`Topics so far: ${mem.topics.join(", ")}`);
  return lines.join("\n");
}

export const SessionMemoryService = {
  /**
   * Load the session's memory: in-process map first; on a cold session
   * (server restart, new process) rehydrate from ChatSession.memory, and
   * if that is empty, from the persisted ChatMessage history.
   */
  async get(clientKey: string, sessionId: string): Promise<SessionMemory> {
    const key = keyOf(clientKey, sessionId);
    const hit = store.get(key);
    if (hit) return hit;
    let mem = emptyMemory();
    try {
      const row = await prisma.chatSession.findUnique({ where: { id: sessionId } });
      if (row?.clientKey === clientKey) {
        mem = sanitiseMemory((row as any).memory);
        if (!mem.history.length) {
          const msgs = await prisma.chatMessage.findMany({ where: { sessionId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: HISTORY_LIMIT });
          /* (createdAt, id) ascending — never a blind reverse: legacy
             question+answer rows share a createdAt and reversing an
             undefined tie order flipped turns. */
          mem.history = msgs
            .map((m, i) => ({ m, i }))
            .sort((a, b) => {
              const ta = a.m.createdAt ? +new Date(a.m.createdAt) : NaN;
              const tb = b.m.createdAt ? +new Date(b.m.createdAt) : NaN;
              if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
              if (a.m.id && b.m.id && a.m.id !== b.m.id) return a.m.id < b.m.id ? -1 : 1;
              return a.i - b.i;
            })
            .map(({ m }) => m)
            .filter(m => m.role === "user" || m.role === "assistant")
            .map(m => ({ role: m.role as "user" | "assistant", content: cap(m.content) }));
        }
      }
    } catch { /* DB unavailable — in-process memory only */ }
    store.set(key, mem);
    return mem;
  },

  /** Synchronous access to the in-process copy (routing helpers). */
  peek(clientKey: string, sessionId: string): SessionMemory | undefined {
    return store.get(keyOf(clientKey, sessionId));
  },

  /** Record the products a reply showed (mirrors the product-context map). */
  noteShown(clientKey: string, sessionId: string, products: ShopProduct[]): void {
    if (!products.length) return;
    const mem = store.get(keyOf(clientKey, sessionId)); if (!mem) return;
    mem.lastShown = products.slice(0, SHOWN_CAP).map(productRef);
  },

  /** Record the product now in focus (card tap / details / buy). */
  noteViewed(clientKey: string, sessionId: string, product: ShopProduct): void {
    const mem = store.get(keyOf(clientKey, sessionId)); if (!mem) return;
    mem.contextProduct = productRef(product);
    if (!mem.lastShown.length) mem.lastShown = [mem.contextProduct];
  },

  /** Append one turn (user message + assistant reply) to the history window. */
  pushTurn(mem: SessionMemory, userMsg: string, assistantReply: string): void {
    mem.history.push({ role: "user", content: cap(userMsg) });
    mem.history.push({ role: "assistant", content: cap(assistantReply) });
    if (mem.history.length > HISTORY_LIMIT) mem.history = mem.history.slice(-HISTORY_LIMIT);
  },

  noteTopic(mem: SessionMemory, topic: string): void {
    if (!topic || mem.topics[mem.topics.length - 1] === topic) return;
    mem.topics.push(topic);
    if (mem.topics.length > TOPICS_CAP) mem.topics = mem.topics.slice(-TOPICS_CAP);
  },

  /**
   * Write-through to ChatSession.memory. Best-effort: the session row is
   * created by ChatService.persist() in the same turn, so this runs after
   * it; failures (no DB, row missing) are ignored — the in-process map
   * still carries the conversation for this process's lifetime.
   */
  async save(clientKey: string, sessionId: string): Promise<void> {
    const mem = store.get(keyOf(clientKey, sessionId));
    if (!mem) return;
    try {
      await prisma.chatSession.update({ where: { id: sessionId }, data: { memory: mem as unknown as object } });
    } catch { /* best-effort persistence */ }
  },
};
