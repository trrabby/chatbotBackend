/**
 * The platform's OWN chatbot client (owner directive 17 Dec 2026).
 *
 * chatbot.webcraft.com.bd runs the same chatbot as every client — same
 * widget, knowledge/memory, lead capture and Owner Console settings — as an
 * ordinary client row, with ONE exception: it is admin-only and needs NO
 * licence key (it is WebCraft's own site; there is nobody to bill). Every
 * other client still requires a licence key at create (insider = parent
 * project key, outsider = newly issued WebCraft key); the wizard is
 * unchanged.
 *
 * Stable public clientID: `webcraft-chatbot` (override only via
 * CHATBOT_OWN_CLIENT_KEY before first seed). It is public by design — the
 * domain allowlist (chatbot.webcraft.com.bd + localhost dev) is the guard,
 * exactly like any client. Seeding is idempotent: re-running never
 * duplicates the client or the knowledge, never overwrites owner edits to
 * settings/knowledge, and never resurrects a licence key for this client.
 * Runs at server startup (CHATBOT_OWN_CLIENT_SEED=false disables) and via
 * POST /api/dev/own-client/seed (owner only).
 */
import { prisma } from "../../../shared/prisma";
import { config } from "../../../config";
import { audit } from "./platform.audit";
import { invalidateAllowedDomains, normaliseDomain } from "./public.guard";
import { invalidateLicenseCache } from "../License/license.service";
import { KnowledgeBaseService } from "../KnowledgeBase/knowledgebase.service";
import { loadConnectorRoutes, saveConnectorRoutes } from "../Connector/connector.routes-config";

const db = prisma as any;
export const OWN_CLIENT_KEY = (): string =>
  String(process.env.CHATBOT_OWN_CLIENT_KEY || "webcraft-chatbot").trim() || "webcraft-chatbot";
export const OWN_CLIENT_DOMAINS = (): string[] => {
  const extra = String(process.env.CHATBOT_OWN_CLIENT_DOMAINS || "")
    .split(",").map(normaliseDomain).filter(Boolean);
  return [...new Set(["chatbot.webcraft.com.bd", "localhost", "127.0.0.1", ...extra])];
};
export const OWN_KNOWLEDGE_SEED_VERSION = 1;

/** Seeded knowledge — README truth only: no invented pricing, no feature
 *  claimed beyond what the README documents (licence-gated where it says so). */
export const OWN_KNOWLEDGE_SEED: { seedKey: string; title: string; category: string; body: string }[] = [
  {
    seedKey: "what-is", title: "What is WebCraft Chatbot?", category: "Product",
    body: `WebCraft Chatbot is one chatbot platform that serves many clients — each shop, school, apartment or other business gets its own portal, knowledge base, settings, channels and licence on one deployment, fully isolated from every other client.

Customers ask in Bangla or English — on the website widget, Facebook Messenger / Page comments, or WhatsApp — and the bot answers from live client data first (for a shop: products, price, stock, shipping, flash sales, orders), the client's own knowledge base second, and cached web facts only where allowed. The AI composes the answer from those facts alone; it never invents prices, stock, dates or reviews.

Current core strengths: 24/7 chatbot answers with live price, stock, delivery and flash-sale information; product search by photo; and problem/need-to-product suggestion — a customer describes their problem or need and the bot suggests matching products from the shop's real catalogue.

বাংলা: WebCraft Chatbot একটি প্ল্যাটফর্ম যেখানে প্রতিটি ব্যবসার নিজের পোর্টাল, নলেজ বেস, সেটিংস ও চ্যানেল থাকে। গ্রাহক বাংলা বা ইংরেজিতে প্রশ্ন করলেই লাইভ তথ্য থেকে উত্তর পান — দাম, স্টক বা ডেলিভারির তথ্য কখনো বানিয়ে বলা হয় না।`,
  },
  {
    seedKey: "how-it-works", title: "How does it work? (process)", category: "Process",
    body: `How WebCraft Chatbot works, step by step:

1. Your client is created in the Owner Console with your domain — the chatbot only answers on your approved domain, so a copied client ID on another site is refused.
2. Knowledge/memory is added: manual entries, file upload (TXT/MD/PDF/DOCX), or website memory that reads your own website (including product routes) into the chatbot's memory. Price and stock are always re-fetched live before answering; memory only holds a dated snapshot for context.
3. Channels are connected per client: the website widget, your Facebook Page, and/or WhatsApp — each with its own encrypted tokens.
4. Install is easy: a script embed, an npm/React package, an SDK/CLI, a generic REST connector for non-shop businesses, or knowledge-only mode with no backend at all.
5. You manage everything from the client portal: dashboard with monthly usage vs cap, knowledge, settings within your licence, leads, conversations, unanswered questions (one click turns one into knowledge), channel status and a test-bot simulator.

Nothing about a client is hardcoded — endpoints and connection details are configuration-driven, so the same platform fits a shop, a school, an apartment business or any other business.`,
  },
  {
    seedKey: "channels-features", title: "Channels and features", category: "Product",
    body: `Channels: website widget (served by the chatbot itself, so every site always runs the deployed version), Facebook Messenger and Page comments per client, and WhatsApp per client (with template support and the 24-hour customer-service window guard). Channel tokens are encrypted at rest.

Features depend on the client's licence. The platform supports, where licensed: search by picture, shopping in chat (cart, totals including shipping, coupons, checkout link), answers from real reviews, paid gift wrapping charged by the shop server as an order line (never free), returns and size/variant exchange after order verification, back-in-stock alerts, value-first optional lead capture that never blocks chat, and data exports per client.

Every client is isolated by its client key: settings, knowledge, leads, conversations, channel tokens and usage caps are per-client, the public widget key is protected by a domain allowlist and rate limiting, and secrets are never returned to a browser — only whether a secret is set.`,
  },
  {
    seedKey: "licence-modes", title: "Licence modes: embedded, standalone, admin-only", category: "Process",
    body: `Each client has exactly one licence commander — never two:

- Embedded: the chatbot is sold as a feature inside a product project (for example Elite Store, School or Apartment software); the chatbot keys live in that project's licence and there is no separate chatbot project. The parent project's licence key is used.
- WebCraft standalone: the chatbot is sold as its own product; one WebCraft project handles billing and accountability, with licence push and a portal invite. A newly issued WebCraft licence key is used.
- Admin-only: no WebCraft billing at all; the client, licence, cap and invite are managed in the Owner Console. This site's own chatbot runs this way.

The Owner Portal wholly manages client features, monthly cap, rate limit, domain, channels, memory and settings in every mode. A WebCraft licence push applies only status, billing, expiry and suspend — it never overwrites the owner's features, cap, domain or rate limit.`,
  },
  {
    seedKey: "faq", title: "Frequently asked questions", category: "FAQ",
    body: `Q: Which languages does it answer in?
A: Bangla and English. The portal and public site are Bengali-first with an English toggle, and the bot replies in the customer's language.

Q: Will it invent prices or stock?
A: No. Prices, stock, dates and reviews are read live from the client's own data and quoted verbatim; if a fact is not available, the bot says so honestly and can offer optional lead capture.

Q: Can one client's data leak into another's?
A: No. Settings, knowledge, leads, conversations, channel tokens and usage caps are isolated per client, and tenant queries are filtered by client key.

Q: What if my business is not a shop?
A: Use the generic REST connector to connect any API by configuration, or run knowledge-only mode purely on your knowledge base and website memory.

Q: How is it installed on my website?
A: Script embed, React/Next package, or CLI scaffold. The widget is served by the chatbot itself, and the public client ID only works from your approved domain.

Q: Who controls the settings?
A: For a WebCraft website client, the site's own settings are the master and chatbot settings write through to the site; standalone clients manage settings in their portal. The owner manages platform defaults and every client's cap, rate and features in the Owner Console.

Q: What does it cost?
A: Pricing depends on your setup — please contact WebCraft through webcraft.com.bd for a quote. This chatbot does not quote prices that are not confirmed.`,
  },
  {
    seedKey: "contact-lead", title: "Talk to WebCraft / leave your details", category: "Contact",
    body: `Want this chatbot for your own shop or business, or need a person from WebCraft? Contact WebCraft through webcraft.com.bd, or leave your name, phone and email right here in the chat and the team will contact you. Leaving your details is completely optional and never blocks the chat — we can keep chatting either way.

বাংলা: আপনার ব্যবসার জন্য এই চ্যাটবটটি চাইলে webcraft.com.bd-তে যোগাযোগ করুন, অথবা এখানেই নাম, ফোন ও ইমেইল রেখে যান — টিম আপনার সঙ্গে যোগাযোগ করবে। তথ্য দেওয়া সম্পূর্ণ ঐচ্ছিক।`,
  },
];

const OWN_SETTINGS_DEFAULTS: Record<string, string> = {
  chatbot_show: "true",
  chatbot_title: "WebCraft Chatbot",
  chatbot_greeting: "আসসালামু আলাইকুম! WebCraft Chatbot সম্পর্কে জানতে চাইলে জিজ্ঞেস করুন — দাম, ফিচার, কীভাবে কাজ করে, সব বলতে পারি। / Ask me anything about WebCraft Chatbot.",
  chatbot_primary_color: "#dc0050",
  chatbot_default_language: "bn",
  chatbot_menu_enabled: "true",
  chatbot_lead_capture_enabled: "true",
  chatbot_fb_enabled: "false",
  chatbot_whatsapp_enabled: "false",
};

export interface OwnClientSeedResult {
  clientKey: string; clientId: string; created: boolean; licenceKeyRequired: false;
  licenceCommander: "admin-only"; domains: string[]; features: Record<string, unknown>;
  knowledge: { seeded: string[]; skipped: string[]; total: number };
  settingsSeeded: string[]; installSnippet: string;
}

export async function ensureOwnClient(opts: { forceKnowledge?: boolean; actor?: { actorType?: string; actorId?: string } } = {}): Promise<OwnClientSeedResult> {
  const clientKey = OWN_CLIENT_KEY();
  const domains = OWN_CLIENT_DOMAINS();
  let row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  const created = !row;
  if (!row) {
    row = await db.clientConfig.create({
      data: {
        clientKey, shopName: "WebCraft Chatbot", businessType: "platform",
        features: { chatbot: true },
        licenseStatus: "ACTIVE", validUntil: null,
        licenceCommander: "admin-only", allowedDomains: domains,
        config: {
          active: true, ownerManaged: true, ownClient: true,
          domain: "chatbot.webcraft.com.bd", businessType: "platform",
          rateLimitPerMin: 120, createdBy: "system-seed",
          notes: "Platform's own chatbot client (admin-only, no licence key). Managed like any client in the Owner Console.",
          license: { managedBy: "manual", licenceKeySource: "none" },
        },
      },
    });
  } else {
    // Idempotent repair: admin-only + no licence key + domains present.
    // Owner edits (features/cap/rate/status/settings/knowledge) are kept.
    const cfg = (row.config && typeof row.config === "object") ? { ...row.config } : {};
    const lic = { ...((cfg.license && typeof cfg.license === "object") ? cfg.license : {}) };
    delete lic.webcraftKeyHash;
    lic.managedBy = "manual"; lic.licenceKeySource = "none";
    const existingDomains: string[] = (Array.isArray(row.allowedDomains) ? row.allowedDomains : []).map(normaliseDomain).filter(Boolean);
    const mergedDomains = [...new Set([...domains, ...existingDomains])];
    const features = { ...((row.features && typeof row.features === "object") ? row.features : {}), chatbot: true };
    row = await db.clientConfig.update({
      where: { clientKey },
      data: {
        licenceCommander: "admin-only", allowedDomains: mergedDomains, features,
        config: { ...cfg, ownClient: true, ownerManaged: true, license: lic },
      },
    });
  }
  invalidateLicenseCache(clientKey); invalidateAllowedDomains(clientKey);

  // Knowledge-only connector (no shop backend) unless the owner set routes.
  if (!(await loadConnectorRoutes(clientKey).catch(() => null))) {
    await saveConnectorRoutes(clientKey, { preset: "knowledge-only", websiteUrl: "https://chatbot.webcraft.com.bd" }).catch(() => null);
  }

  // Settings defaults — only where the owner has not saved a value.
  const existingSettings: any[] = await db.chatbotSetting.findMany({ where: { clientKey } }).catch(() => []);
  const have = new Set(existingSettings.map((r) => r.key));
  const settingsSeeded: string[] = [];
  for (const [key, value] of Object.entries(OWN_SETTINGS_DEFAULTS)) {
    if (have.has(key)) continue;
    await db.chatbotSetting.upsert({
      where: { clientKey_key: { clientKey, key } },
      create: { clientKey, key, value, source: "own-client-seed", updatedBy: "system" },
      update: {},
    }).catch(() => null);
    settingsSeeded.push(key);
  }

  // Seeded knowledge — create-if-missing (force re-seeds the text).
  const entries: any[] = await db.knowledgeEntry.findMany({ where: { clientKey }, take: 500 }).catch(() => []);
  const bySeedKey = new Map(entries.filter((e) => e?.metadata?.seedKey).map((e) => [String(e.metadata.seedKey), e]));
  const seeded: string[] = []; const skipped: string[] = [];
  for (const item of OWN_KNOWLEDGE_SEED) {
    const existing = bySeedKey.get(item.seedKey);
    if (existing && !opts.forceKnowledge) { skipped.push(item.seedKey); continue; }
    const metadata = { seedKey: item.seedKey, seeded: true, seedVersion: OWN_KNOWLEDGE_SEED_VERSION, source: "README" };
    if (existing) {
      await KnowledgeBaseService.update(clientKey, String(existing.id),
        { title: item.title, body: item.body, category: item.category, status: "published", visibility: "public", metadata } as any);
    } else {
      await KnowledgeBaseService.create(clientKey,
        { title: item.title, body: item.body, category: item.category, status: "published", visibility: "public",
          sourceType: "seed", sourceName: "README", metadata } as any, "system-seed");
    }
    seeded.push(item.seedKey);
  }

  void audit({ clientKey, actorType: (opts.actor?.actorType || "system") as any, actorId: opts.actor?.actorId || null,
    action: created ? "own-client.create" : "own-client.seed",
    metadata: { domains, knowledgeSeeded: seeded, settingsSeeded, licenceKeyRequired: false } });
  const base = (config.backendPublicUrl || "https://chatbotapi.webcraft.com.bd").replace(/\/+$/, "");
  return {
    clientKey, clientId: clientKey, created, licenceKeyRequired: false,
    licenceCommander: "admin-only", domains: (row.allowedDomains as string[]) || domains,
    features: (row.features as Record<string, unknown>) || { chatbot: true },
    knowledge: { seeded, skipped, total: OWN_KNOWLEDGE_SEED.length },
    settingsSeeded,
    installSnippet: `<script src="${base}/embed/widget.js" data-client-key="${clientKey}" async></script>`,
  };
}

export async function ownClientStatus() {
  const clientKey = OWN_CLIENT_KEY();
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (!row) return { clientKey, clientId: clientKey, exists: false, licenceKeyRequired: false as const };
  const entries: any[] = await db.knowledgeEntry.findMany({ where: { clientKey }, take: 500 }).catch(() => []);
  const base = (config.backendPublicUrl || "https://chatbotapi.webcraft.com.bd").replace(/\/+$/, "");
  return {
    clientKey, clientId: clientKey, exists: true, licenceKeyRequired: false as const,
    licenceCommander: row.licenceCommander || "admin-only", licenseStatus: row.licenseStatus,
    domains: row.allowedDomains || [], features: row.features || {},
    knowledgeEntries: entries.length,
    seededKnowledge: entries.filter((e) => e?.metadata?.seedKey).map((e) => String(e.metadata.seedKey)),
    installSnippet: `<script src="${base}/embed/widget.js" data-client-key="${clientKey}" async></script>`,
  };
}
