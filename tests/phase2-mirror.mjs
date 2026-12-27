// Phase 2 — WebCraft mirror own-bot, BACKEND (26 Dec 2026, no licence keys).
// Mock WebCraft public API: sync -> memory + structured cards, price-change
// sync, 503 last-snapshot, dashboard URL change (registry section, no raw
// JSON), SSRF/list-only guards, owner+portal status/sync-now, card answers
// BN/EN, FAQ/process/contact from site-settings, master fallback, WebCraft
// presets. Run AFTER `npx tsc`: node tests/phase2-mirror.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-phase2",
  MEMORY_WEBSITE_ALLOW_PRIVATE: "true",
  MIRROR_ALLOW_PRIVATE_URLS: "true", // local mock only; prod = https public
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY;

/* ── mock WebCraft public API (mutable price + kill-switch) ── */
let chatbotPrice = 500;
let killProducts = false;
const hits = [];
const productsPayload = () => ({ success: true, message: "ok", data: [
  { id: 1, slug: "e-commerce-website", name: "E-Commerce Website (Elite Store)",
    nameBn: "ই-কমার্স ওয়েবসাইট (Elite Store)",
    tagline: 'Flagship store. Visit Demo: <a href="https://elitestore.webcraft.com.bd">demo</a>',
    taglineBn: "ফ্ল্যাগশিপ স্টোর।", description: "<p>Online store with POS and courier.</p>",
    imageUrl: "https://res.cloudinary.com/demo/elite.jpg", isPublished: true, sortOrder: 1,
    packages: [
      { id: 11, planType: "ONE_TIME", name: "Basic Project", nameBn: "শুরু করুন — ৩০ দিন পর্যন্ত ট্রায়াল উপভোগ করুন",
        price: 30000, comparePrice: 35000, tagline: "For small shops", taglineBn: "ছোট শপের জন্য",
        features: ["<strong>Catalog</strong><ul><li>Product Management</li><li>Guest Checkout</li></ul>"],
        featuresBn: ["<strong>ক্যাটালগ</strong><ul><li>পণ্য ব্যবস্থাপনা</li></ul>"],
        ctaLabel: "Get Started", isPublished: true, sortOrder: 1 },
      { id: 12, planType: "SUBSCRIPTION", name: "Starter", price: 1000, comparePrice: null,
        tagline: "Managed monthly", features: ["Managed hosting"], featuresBn: ["ম্যানেজড হোস্টিং"],
        isPublished: true, sortOrder: 2 },
      { id: 13, planType: "ONE_TIME", name: "Secret Draft", price: 1, features: [], isPublished: false },
    ] },
  { id: 2, slug: "ai-chatbot", name: "AI Chatbot", nameBn: "AI চ্যাটবট",
    tagline: "Answers customers 24/7", taglineBn: "২৪/৭ উত্তর দেয়",
    description: "Chatbot platform", imageUrl: "https://res.cloudinary.com/demo/bot.jpg",
    isPublished: true, sortOrder: 2,
    packages: [
      { id: 21, planType: "SUBSCRIPTION", name: "CHATBOT_STARTER", price: chatbotPrice,
        comparePrice: 999, tagline: "Start chatting", taglineBn: "শুরু করুন",
        features: ["24/7 answers", "Live price and stock"], featuresBn: ["২৪/৭ উত্তর", "লাইভ দাম ও স্টক"],
        ctaLabel: "Start", isHighlighted: true, isPublished: true, sortOrder: 1 },
      { id: 22, planType: "ONE_TIME", name: "CHATBOT_SETUP", price: 10000, comparePrice: null,
        tagline: "One-time setup", features: ["Setup included"], featuresBn: [],
        isPublished: true, sortOrder: 2 },
    ] },
  { id: 3, slug: "school-management", name: "School Management", nameBn: "স্কুল ম্যানেজমেন্ট",
    tagline: "Safe Arrival and fees", taglineBn: "নিরাপদ আগমন ও বেতন",
    description: "School software", imageUrl: null, isPublished: true, sortOrder: 3,
    packages: [{ id: 31, planType: "SUBSCRIPTION", name: "School Start", nameBn: "স্কুল স্টার্ট",
      price: 700, comparePrice: null, tagline: "For small schools", features: ["Safe Arrival"],
      featuresBn: ["নিরাপদ আগমন"], isPublished: true, sortOrder: 1 }] },
  { id: 9, slug: "unpublished-thing", name: "Unpublished Thing", isPublished: false, packages: [] },
] });
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  hits.push(u.pathname);
  res.setHeader("content-type", "application/json");
  const send = (code, obj) => { res.statusCode = code; res.end(JSON.stringify(obj)); };
  if (u.pathname === "/api/cms/products/public") {
    if (killProducts) return send(503, { success: false, message: "kill switch" });
    return send(200, productsPayload());
  }
  if (u.pathname === "/api2/cms/products/public") { // dashboard-changed base
    const p = productsPayload();
    p.data[1].packages[0].price = 650;
    return send(200, p);
  }
  const pd = u.pathname.match(/\/cms\/products\/public\/([a-z0-9-]+)$/);
  if (pd) { const item = productsPayload().data.find((x) => x.slug === pd[1]);
    if (!item) return send(404, { success: false, message: "nf" });
    const detail = structuredClone(item);
    if (u.pathname.startsWith("/api2/") && detail.slug === "ai-chatbot") detail.packages[0].price = 650;
    return send(200, { success: true, data: detail }); }
  if (/\/cms\/services\/public\/[a-z0-9-]+$/.test(u.pathname)) return send(200, { success: true, data:
    { id: 1, slug: "web-app-development", title: "Web App Development", tagline: "Custom web apps",
      description: "We build web apps.", features: ["Next.js", "TypeScript"], featuresBn: [], isPublished: true, sortOrder: 1 } });
  if (u.pathname.endsWith("/cms/services/public")) return send(200, { success: true, data: [
    { id: 1, slug: "web-app-development", title: "Web App Development", titleBn: null,
      tagline: "Custom web apps", description: "We build web apps.",
      features: ["Next.js", "TypeScript"], featuresBn: [], isPublished: true, sortOrder: 1 },
  ] });
  if (u.pathname.endsWith("/cms/portfolio/public")) return send(200, { success: true, data: [
    { id: 1, slug: "elite-demo", title: "Elite Demo Store", description: "A demo shop.", isPublished: true }] });
  if (u.pathname.endsWith("/cms/testimonials/public")) return send(200, { success: true, data: [
    { id: 1, name: "Happy Client", quote: "Great support.", isPublished: true }] });
  if (u.pathname.endsWith("/team/public")) return send(200, { success: true, data: [
    { id: 1, name: "Team Member", role: "Engineer", isPublished: true }] });
  if (u.pathname.endsWith("/site-settings/public")) return send(200, { success: true, data: { values: {
    site_name: "WebCraft", contact_email: "info@webcraft.com.bd", contact_phone: "01757876495",
    whatsapp_number: "01757876495", office_address: "Dhaka, Bangladesh", office_address_bn: "ঢাকা, বাংলাদেশ",
    process_steps: "Discovery | We listen first.\nBuild | Feature by feature.",
    process_steps_bn: "আবিষ্কার | আমরা প্রথমে শুনি।\nতৈরি | ফিচার ধরে ধরে।",
    faq_items: "How long does a project take? | It depends on scope.\nDo I own my data? | Yes, always.",
    faq_items_bn: "প্রজেক্টে কতদিন লাগে? | পরিধির ওপর নির্ভর করে।",
    why_us_items: "Bengali-first | Bangla first, English too.",
    meta_pixel_id: "SHOULD-NOT-MIRROR", push_vapid_public_key: "SHOULD-NOT-MIRROR",
    privacy_policy_body: "Privacy: contact details are used only to reply.",
  } } });
  return send(404, { success: false, message: "not found" });
}).listen(0, "127.0.0.1");
await new Promise((r) => mock.on("listening", r));
const MOCK = `http://127.0.0.1:${mock.address().port}`;

/* ── fake prisma (house pattern) ── */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === "OR") return v.some((w) => match(row, w));
    if (k.includes("_") && v && typeof v === "object" && !(v instanceof Date) && !("in" in v) && !("gt" in v))
      return Object.entries(v).every(([fk, fv]) => row[fk] === fv);
    if (v && typeof v === "object" && "in" in v) return v.in.includes(row[k]);
    if (v && typeof v === "object" && "gt" in v) return row[k] && new Date(row[k]) > new Date(v.gt);
    if (v && typeof v === "object" && "contains" in v) return String(row[k] || "").toLowerCase().includes(String(v.contains).toLowerCase());
    return v === null ? row[k] === null || row[k] === undefined : row[k] === v;
  });
  const find = (where) => rows.find((r) => match(r, where)) || null;
  const decorate = (row, a = {}) => {
    const out = { ...row };
    if (a.include?._count) out._count = { chunks: (stores.knowledgeChunk || []).filter((c) => c.entryId === row.id).length, messages: 0 };
    if (a.include?.user) out.user = (stores.portalUser || []).find((u) => u.id === row.userId) || null;
    return out;
  };
  return {
    findMany: async (a = {}) => rows.filter((r) => match(r, a.where)).slice(0, a.take || 10000).map((r) => decorate(r, a)),
    findFirst: async (a = {}) => { const r = find(a.where); return r ? decorate(r, a) : null; },
    findUnique: async (a = {}) => { const r = find(a.where); return r ? decorate(r, a) : null; },
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return decorate(row); },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("nf " + name); Object.assign(row, data); row.updatedAt = new Date(); return decorate(row); },
    updateMany: async ({ where, data }) => { let n = 0; for (const r of rows) if (match(r, where)) { Object.assign(r, data); n++; } return { count: n }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => match(r, where)); return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
    groupBy: async ({ by, where }) => { const m = new Map(); for (const r of rows.filter((x) => match(x, where))) m.set(r[by[0]], (m.get(r[by[0]]) || 0) + 1); return [...m].map(([k, n]) => ({ [by[0]]: k, _count: { _all: n } })); },
    upsert: async ({ where, create, update }) => { const r = find(where); if (r) { Object.assign(r, update); return decorate(r); } const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...create }; rows.push(row); return decorate(row); },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "TRIAL", allowedDomains: [] });
prisma.portalUser = delegate("portalUser", { role: "viewer", status: "invited", mustChangePassword: false });
prisma.portalSession = delegate("portalSession");
prisma.auditLog = delegate("auditLog");
prisma.chatSession = delegate("chatSession"); prisma.chatMessage = delegate("chatMessage");
prisma.chatbotSetting = delegate("chatbotSetting");
prisma.knowledgeEntry = delegate("knowledgeEntry", { body: "", language: "auto", visibility: "public", status: "draft", metadata: {}, expiresAt: null, publishedAt: null, sourceName: null, category: null, deletedAt: null });
prisma.knowledgeChunk = delegate("knowledgeChunk", {});
prisma.channelConfig = delegate("channelConfig", { config: {}, status: "CONNECTED", tokenEncrypted: null });
prisma.lead = delegate("lead", { status: "NEW" });
prisma.$queryRaw = async () => [{ "?column?": 1 }];

const appMod = await import("../dist/app.js");
const app = appMod.default?.default ?? appMod.default;
const server = http.createServer(app).listen(0, "127.0.0.1");
await new Promise((r) => server.on("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const call = async (method, path, { body, headers = {} } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch { /* none */ }
  return { s: r.status, j };
};
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const entry = (reg, key) => reg.entries.find((e) => e.key === key);
const OWN = "webcraft-chatbot";
const chat = (message, lang) => call("POST", "/api/chat/message", {
  headers: { "x-chatbot-client-key": OWN, origin: "https://webcraft.com.bd" },
  body: { message, language: lang, sessionId: "p2-" + Math.random().toString(36).slice(2) },
});

let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };

/* own client seed: mirror enabled + WebCraft presets + webcraft type */
r = await call("POST", "/api/dev/own-client/seed", { headers: T, body: {} });
ok(r.s === 200 && r.j.data.clientKey === OWN, "own client seeded");
const ownRow = stores.clientConfig.find((c) => c.clientKey === OWN);
ok(ownRow.businessType === "webcraft", "own businessType webcraft");
const mirrorRows = Object.fromEntries(stores.chatbotSetting
  .filter((x) => x.clientKey === OWN && x.key.startsWith("mirror_")).map((x) => [x.key, x.value]));
ok(mirrorRows.mirror_enabled === "true" && mirrorRows.mirror_public_api_base === "https://api.webcraft.com.bd/api"
  && mirrorRows.mirror_products_path === "/cms/products/public", "mirror defaults seeded: " + JSON.stringify(mirrorRows));
const presetRow = stores.chatbotSetting.find((x) => x.clientKey === OWN && x.key === "chatbot_preset_lines");
const presets = JSON.parse(presetRow.value);
ok(presets.map((p) => p.id).join(",") === "products,pricing,chatbot-demo,school,apartment,contact,callback",
  "WebCraft presets seeded (Phase 3 +callback): " + presets.map((p) => p.id));
ok(presets.find((p) => p.id === "chatbot-demo").action === "open-link"
  && presets.find((p) => p.id === "contact").url === "{websiteUrl}/contact"
  && presets.find((p) => p.id === "callback").action === "lead", "preset URL/lead actions");

/* master fallback before any snapshot: no cards, seed answers */
r = await chat("What is the chatbot pricing?", "en");
ok(r.s === 200 && Array.isArray(r.j.data.cards) && r.j.data.cards.length === 0,
  "no snapshot -> master fallback, no cards: " + JSON.stringify(r.j.data).slice(0, 300));

/* registry mirror section: form fields, defaults, validation, SSRF */
r = await call("GET", "/api/dev/clients", { headers: T });
const OWN_ID = r.j.data.find((c) => c.clientKey === OWN).id;
r = await call("GET", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`, { headers: T });
ok(r.s === 200 && r.j.data.section.id === "mirror" && r.j.data.entries.length >= 13,
  "mirror section entries: " + JSON.stringify(r.j).slice(0, 200));
ok(entry(r.j.data, "mirror_enabled").value === true
  && entry(r.j.data, "mirror_public_api_base").value === "https://api.webcraft.com.bd/api",
  "mirror section shows seeded values");
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`, { headers: T,
  body: { values: { mirror_products_path: "/cms/products/some-slug" } } });
ok(r.s === 400 && r.j.code === "SETTINGS_VALUE_INVALID", "single-item path refused (list only)");
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`, { headers: T,
  body: { values: { mirror_display_name_map: "not a mapping line" } } });
ok(r.s === 400 && r.j.code === "SETTINGS_VALUE_INVALID", "bad display-name line refused");
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`, { headers: T,
  body: { values: { mirror_sync_interval_minutes: 1 } } });
ok(r.s === 400, "sync interval below floor refused");

/* SSRF guard unit-level (production rules, escape hatch off) */
const MS = await import("../dist/app/modules/Mirror/mirror.settings.js");
delete process.env.MIRROR_ALLOW_PRIVATE_URLS;
ok(MS.mirrorUrlError("http://api.webcraft.com.bd/api") !== null, "http refused in prod rules");
ok(MS.mirrorUrlError("https://127.0.0.1/api") !== null, "loopback refused");
ok(MS.mirrorUrlError("https://169.254.169.254/latest") !== null, "metadata IP refused");
ok(MS.mirrorUrlError("https://10.0.0.5/api") !== null, "private IP refused");
ok(MS.mirrorUrlError("https://user:pass@api.webcraft.com.bd/api") !== null, "credentials refused");
ok(MS.mirrorUrlError("https://api.webcraft.com.bd/api") === null, "public https allowed");
ok(MS.mirrorPathError("/cms/products/public") === null
  && MS.mirrorPathError("/cms/products/{slug}") !== null
  && MS.mirrorPathError("https://api.webcraft.com.bd/api/cms/products/public") === null
  && MS.mirrorPathError("https://169.254.169.254/cms/products/public") !== null
  && MS.mirrorDetailPathError("/cms/products/public/{slug}") === null
  && MS.mirrorDetailPathError("/cms/products/admin/{slug}") !== null, "path guards (list/detail/full-URL SSRF)");
process.env.MIRROR_ALLOW_PRIVATE_URLS = "true";

/* point dashboard at mock + sync-now (owner) */
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`, { headers: T,
  body: { values: { mirror_public_api_base: `${MOCK}/api`, mirror_sync_interval_minutes: 30 } } });
ok(r.s === 200 && entry(r.j.data, "mirror_public_api_base").value === `${MOCK}/api`, "dashboard base URL saved");
r = await call("GET", `/api/dev/clients/${OWN_ID}/mirror/status`, { headers: T });
ok(r.j.data.enabled === true && r.j.data.state === "never" && r.j.data.cards === 0, "status before sync");
r = await call("POST", `/api/dev/clients/${OWN_ID}/mirror/sync`, { headers: T, body: {} });
ok(r.s === 200 && r.j.data.state === "ok" && r.j.data.created >= 10,
  "sync ok, entries created: " + JSON.stringify(r.j.data).slice(0, 400));
ok(r.j.data.counts.products >= 7 && r.j.data.cards >= 7 && r.j.data.lastSuccessAt, "counts + cards in status");
ok(hits.every((h) => /\/public(\/[a-z0-9-]+)?$/.test(h)), "public endpoints only fetched (list + public detail): " + hits.join(","));
const mirrorEntries = stores.knowledgeEntry.filter((e) => e.clientKey === OWN && e.metadata?.mirror);
ok(mirrorEntries.length >= 10 && mirrorEntries.every((e) => e.status === "published" && e.sourceType === "mirror"),
  "mirror memory entries published");
ok(!mirrorEntries.some((e) => /Unpublished|Secret Draft/.test(e.title + e.body)), "unpublished items never mirrored");
ok(!JSON.stringify(mirrorEntries).includes("SHOULD-NOT-MIRROR"), "site-settings allowlist: no pixel/VAPID");
ok(mirrorEntries.some((e) => e.metadata.sourceKind === "policies" && /Privacy:/.test(e.body)),
  "privacy policy mirrored via its own policies source");
const starter = mirrorEntries.find((e) => e.metadata.mirrorKey === "package:ai-chatbot:21");
ok(starter?.metadata.card.name === "Chatbot Starter" && starter.metadata.card.nameBn === "চ্যাটবট স্টার্টার",
  "display-name mapping applied");
const basicPkg = mirrorEntries.find((e) => e.metadata?.card?.name?.includes("Basic Project"));
ok(basicPkg && !basicPkg.metadata.card.nameBn.includes("ট্রায়াল"),
  "CTA-sentence nameBn rejected, EN package name stands in BN card", basicPkg?.metadata?.card?.nameBn);
ok(starter.metadata.card.price === 500 && starter.metadata.card.comparePrice === 999
  && starter.metadata.card.planType === "SUBSCRIPTION"
  && starter.metadata.card.ctaUrl === "https://webcraft.com.bd/packages/ai-chatbot"
  && starter.metadata.card.image.includes("cloudinary"), "card contract fields");
ok(starter.metadata.card.features.includes("24/7 answers"), "card features flattened");
const elite = mirrorEntries.find((e) => e.metadata.mirrorKey === "product:e-commerce-website");
ok(elite.metadata.card.demoUrl === "https://elitestore.webcraft.com.bd", "demo URL extracted from tagline HTML");
ok(stores.knowledgeChunk.some((c) => c.entryId === starter.id), "mirror entry indexed into chunks");

/* hash diff: re-sync unchanged */
r = await call("POST", `/api/dev/clients/${OWN_ID}/mirror/sync`, { headers: T, body: {} });
ok(r.j.data.created === 0 && r.j.data.updated === 0 && r.j.data.unchanged >= 10,
  "hash diff: unchanged sync rewrites nothing: " + JSON.stringify(r.j.data).slice(0, 300));

/* card answer EN + BN */
r = await chat("What is the chatbot pricing?", "en");
let cards = r.j.data.cards || [];
ok(cards.length <= 1 && cards.every((c) => c.type !== "package"),
  "EN pricing: text summary, no package cards: " + JSON.stringify(cards).slice(0, 300));
ok(/500/.test(r.j.data.reply) && /See packages: \S+\/packages\//.test(r.j.data.reply),
  "EN reply quotes synced price + see-packages link:\n" + r.j.data.reply);
ok(r.j.data.mirror?.topic === "pricing" && r.j.data.mirror.snapshotServed === false, "mirror meta internal");
r = await chat("চ্যাটবটের মূল্য কত?", "bn");
cards = r.j.data.cards || [];
ok(cards.length <= 1 && cards.every((c) => c.type !== "package") && /চ্যাটবট স্টার্টার/.test(r.j.data.reply),
  "BN pricing summary with Bn names, no package cards:\n" + r.j.data.reply);
ok(/৫০০|500/.test(r.j.data.reply), "BN reply quotes price: " + r.j.data.reply.slice(0, 200));
r = await chat("What products do you offer?", "en");
ok((r.j.data.cards || []).every((c) => c.type === "product") && r.j.data.cards.length === 3,
  "product cards: " + JSON.stringify(r.j.data.cards?.map((c) => c.slug)));
r = await chat("School software pricing?", "en");
ok((r.j.data.cards || []).length <= 1
  && (r.j.data.cards || []).every((c) => c.type !== "package")
  && /700/.test(r.j.data.reply),
  "school pricing text summary, no package card:\n" + r.j.data.reply);

/* FAQ / process / contact from site-settings snapshot */
r = await chat("How long does a project take? FAQ", "en");
ok(/depends on scope/i.test(r.j.data.reply), "FAQ from snapshot: " + r.j.data.reply.slice(0, 200));
r = await chat("What is your implementation process?", "en");
ok(/Discovery/.test(r.j.data.reply), "process from snapshot");
r = await chat("How can I contact you? phone and email", "en");
ok(/01757876495|info@webcraft/.test(r.j.data.reply), "contact from snapshot: " + r.j.data.reply.slice(0, 200));

/* price change -> sync -> new price quoted */
chatbotPrice = 550;
r = await call("POST", `/api/dev/clients/${OWN_ID}/mirror/sync`, { headers: T, body: {} });
ok(r.j.data.updated >= 1, "price change detected as update");
r = await chat("Chatbot package price?", "en");
ok((r.j.data.cards || []).some((c) => c.price === 550) && /550/.test(r.j.data.reply),
  "bot quotes NEW price with card: " + r.j.data.reply.slice(0, 200));

/* 503 kill-switch -> last snapshot served, status degraded internally */
killProducts = true;
r = await call("POST", `/api/dev/clients/${OWN_ID}/mirror/sync`, { headers: T, body: {} });
ok(r.j.data.state === "degraded" && r.j.data.snapshotServed === true
  && r.j.data.endpoints.products.ok === false && r.j.data.endpoints.products.status === "error" && r.j.data.endpoints.products.statusCode === 503 && r.j.data.endpoints.products.path === "/cms/products/public" && r.j.data.endpoints.products.lastSyncAt,
  "503 -> degraded + snapshot: " + JSON.stringify(r.j.data).slice(0, 400));
r = await chat("Chatbot pricing?", "en");
ok((r.j.data.cards || []).some((c) => c.price === 550) && r.j.data.mirror.snapshotServed === true,
  "last snapshot cards still served on 503");
killProducts = false;

/* dashboard URL change -> bot uses it without redeploy */
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`, { headers: T,
  body: { values: { mirror_public_api_base: `${MOCK}/api2` } } });
ok(r.s === 200, "dashboard URL change saved");
r = await call("POST", `/api/dev/clients/${OWN_ID}/mirror/sync`, { headers: T, body: {} });
ok(r.j.data.state === "ok" && r.j.data.publicApiBase === `${MOCK}/api2`, "sync uses new base");
r = await chat("Chatbot pricing?", "en");
ok((r.j.data.cards || []).some((c) => c.price === 650), "card price from NEW dashboard URL (650)");

/* portal: staff sync-now + status, own client only */
r = await call("POST", `/api/dev/clients/${OWN_ID}/portal-users`, { headers: T,
  body: { email: "mirror-staff@webcraft.example.com", name: "Mirror Staff", role: "staff", defaultPassword: "Staff@2026x" } });
ok(r.s === 201 || r.s === 200, "portal staff created: " + JSON.stringify(r.j).slice(0, 200));
r = await call("POST", "/api/portal/login", { body: { email: "mirror-staff@webcraft.example.com", password: "Staff@2026x" } });
ok(r.s === 200 && r.j.data.token, "portal login");
let P = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/portal/change-password", { headers: P,
  body: { currentPassword: "Staff@2026x", newPassword: "StaffNew@2026" } });
ok(r.s === 200, "portal forced password change: " + JSON.stringify(r.j));
r = await call("GET", "/api/portal/mirror/status", { headers: P });
ok(r.s === 200 && r.j.data.clientKey === OWN && r.j.data.cards >= 7, "portal mirror status");
r = await call("POST", "/api/portal/mirror/sync", { headers: P, body: {} });
ok(r.s === 200 && r.j.data.state === "ok", "portal sync-now");
r = await call("GET", "/api/portal/settings-registry/sections/mirror", { headers: P });
ok(r.s === 200 && entry(r.j.data, "mirror_public_api_base").value === `${MOCK}/api2`,
  "portal sees mirror settings section");

/* poll due-check: nextSyncAt in future -> not due; past -> due */
const SVC = await import("../dist/app/modules/Mirror/mirror.service.js");
let due = await SVC.runDueMirrorSyncs(new Date());
ok(!due.due.includes(OWN), "poll: not due before interval");
due = await SVC.runDueMirrorSyncs(new Date(Date.now() + 61 * 60_000));
ok(due.due.includes(OWN) && due.synced.includes(OWN), "poll: due after interval, synced");

/* presets by business type */
const PL = await import("../dist/app/modules/Presets/preset-lines.js");
ok(PL.normaliseBusinessType("webcraft") === "webcraft"
  && PL.defaultPresetLines("webcraft").length === 7, "webcraft preset type (Phase 3: +callback lead)");
ok(PL.validatePresetLines(PL.defaultPresetLines("webcraft")).length === 7, "webcraft presets valid");

ok(stores.auditLog.some((a) => a.action === "mirror.sync"), "mirror sync audited");

console.log(`phase2-mirror: ${n} assertions passed`);
server.close(); mock.close();
process.exit(0);
