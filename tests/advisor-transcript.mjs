// Advisor transcript round (27 Dec 2026, no licence keys): exact prompt
// "what is elite store" must NOT push the highlighted one-time
// Professional ৳40,000; it suggests lowest monthly Starter, asks needs +
// monthly vs one-time/installation, cleans feature group prefixes in
// text AND cards, dedupes/orders cards to match text, drops unproven
// "up to 30 days trial", labels gift/image-search future, concise
// greeting. NO AI. Run AFTER `npx tsc`: node tests/advisor-transcript.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-advisor-transcript",
  MEMORY_WEBSITE_ALLOW_PRIVATE: "true", MIRROR_ALLOW_PRIVATE_URLS: "true",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.AI_API_KEY;

const eliteFeatures = [
  "<strong>Storefront &amp; Shopping</strong><ul><li>Online storefront with cart</li><li>Guest checkout</li></ul>",
  "Catalog: Unlimited categories",
  "Chatbot: Gift mode",
  "Chatbot: Image search by photo",
  "Up to 30 days trial included",
];
const productsPayload = { success: true, data: [
  { id: 1, slug: "e-commerce-website", name: "E-Commerce Website (Elite Store)",
    nameBn: "ই-কমার্স ওয়েবসাইট (Elite Store)",
    tagline: "A complete online store for Bangladeshi businesses. Enjoy up to 30 days trial.",
    taglineBn: "বাংলাদেশি ব্যবসার জন্য সম্পূর্ণ অনলাইন স্টোর। ৩০ দিন পর্যন্ত ট্রায়াল উপভোগ করুন।",
    description: "Online store with POS and courier. See demo https://elite.example.com",
    features: eliteFeatures, featuresBn: ["চ্যাটবট: গিফট মোড", "ক্যাটালগ: সীমাহীন ক্যাটাগরি"],
    isPublished: true, sortOrder: 1,
    packages: [
      // Highlighted one-time Professional first in CMS order (the bug).
      { id: 15, planType: "ONE_TIME", name: "Professional", price: 40000, comparePrice: null,
        isHighlighted: true, tagline: "For growing shops — up to 30 days trial",
        ctaLabel: "Start up to 30 days trial", ctaLabelBn: "শুরু করুন — ৩০ দিন পর্যন্ত ট্রায়াল",
        features: eliteFeatures, featuresBn: ["চ্যাটবট: গিফট মোড"],
        isPublished: true, sortOrder: 1 },
      { id: 14, planType: "ONE_TIME", name: "Basic", price: 30000, comparePrice: 35000,
        features: ["Catalog: 250 products", "Storefront & Shopping: Guest checkout"],
        isPublished: true, sortOrder: 2 },
      { id: 11, planType: "SUBSCRIPTION", name: "Starter", price: 1000, comparePrice: null,
        features: ["Catalog: 250 products", "Orders & Delivery: Courier booking"],
        featuresBn: ["ক্যাটালগ: ২৫০ পণ্য"],
        isPublished: true, sortOrder: 3 },
      // Duplicate Starter row (same package+plan) must collapse to one card.
      { id: 111, planType: "SUBSCRIPTION", name: "Starter", price: 1000, comparePrice: null,
        features: ["Catalog: 250 products"], isPublished: true, sortOrder: 3 },
      { id: 16, planType: "ONE_TIME", name: "Business", price: 80000, comparePrice: null,
        features: ["Catalog: Unlimited products", "Chatbot: Image search"],
        isPublished: true, sortOrder: 4 },
      { id: 12, planType: "SUBSCRIPTION", name: "Standard", price: 1500, comparePrice: null,
        features: ["Catalog: 500 products"], isPublished: true, sortOrder: 5 },
      { id: 13, planType: "SUBSCRIPTION", name: "Premium", price: 2500, comparePrice: null,
        features: ["Catalog: Unlimited products"], isPublished: true, sortOrder: 6 } ] },
] };
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  res.setHeader("content-type", "application/json");
  const send = (obj) => res.end(JSON.stringify(obj));
  if (u.pathname.endsWith("/cms/products/public")) return send(productsPayload);
  if (u.pathname.endsWith("/site-settings/public")) return send({ success: true, data: { values: {
    site_name: "WebCraft", about_text: "WebCraft builds custom software.",
    contact_email: "support@webcraft.com.bd", contact_phone: "+8801707076736",
  } } });
  return send({ success: true, data: [] });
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
prisma.unansweredQuestion = delegate("unansweredQuestion", { resolved: false, status: "open", occurrenceCount: 1, deletedAt: null });
prisma.$queryRaw = async () => [{ "?column?": 1 }];



const appMod = await import("../dist/app.js");
const app = appMod.default?.default ?? appMod.default;
const server = http.createServer(app).listen(0, "127.0.0.1");
await new Promise((r) => server.on("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const call = async (method, path, { body, headers = {} } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch { /* none */ }
  return { s: r.status, j, h: r.headers };
};
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const OWN = "webcraft-chatbot";
let sessSeq = 0;
const chat = async (message) => {
  const r = await call("POST", "/api/chat/message", {
    headers: { "x-chatbot-client-key": OWN, origin: "https://webcraft.com.bd" },
    body: { message, language: "bn", sessionId: `adv-${++sessSeq}` },
  });
  assert.equal(r.s, 200, `chat 200 for ${message}: ${JSON.stringify(r.j).slice(0, 300)}`);
  return r.j.data;
};

/* seed own client + mirror */
let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
const T = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/dev/own-client/seed", { headers: T, body: {} });
ok(r.s === 200, "own client seeded");
r = await call("GET", "/api/dev/clients", { headers: T });
const OWN_ID = r.j.data.find((c) => c.clientKey === OWN).id;
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`,
  { headers: T, body: { values: { mirror_public_api_base: `${MOCK}/api` } } });
ok(r.s === 200, "mirror base -> mock");
r = await call("POST", `/api/dev/clients/${OWN_ID}/mirror/sync`, { headers: T, body: {} });
ok(r.s === 200 && r.j.data.state === "ok", "mirror synced: " + JSON.stringify(r.j.data).slice(0, 160));

const PREFIX = /(storefront(?:\s*&\s*shopping)?|catalog(?:ue)?|chatbot|orders?\s*&\s*delivery|স্টোরফ্রন্ট|ক্যাটালগ|চ্যাটবট)\s*[:：]/i;
const TRIAL = /30\s*days?\s*(free\s*)?trial|ট্রায়াল/i;

/* ── exact prompt ── */
let d = await chat("what is elite store");
ok(/Elite Store/.test(d.reply), "exact prompt answers about Elite Store:\n" + d.reply);
ok(/Monthly packages:/.test(d.reply) && /One-time packages:/.test(d.reply),
  "grouped monthly then one-time:\n" + d.reply);
ok(d.reply.indexOf("Monthly packages:") < d.reply.indexOf("One-time packages:"),
  "monthly group before one-time group in text");
const rec = d.reply.slice(d.reply.lastIndexOf("My suggestion"));
ok(/Starter/.test(rec) && rec.includes("৳1,000/month"),
  "suggestion is lowest monthly Starter, not highlighted Professional:\n" + rec);
ok(!/Professional/.test(rec) && !/highlight/i.test(d.reply),
  "highlighted one-time Professional not pushed:\n" + rec);
ok(/what will you sell/i.test(rec) && /how many products/i.test(rec)
  && /monthly, or one-time\/installation/i.test(rec),
  "asks needs + monthly vs one-time/installation:\n" + rec);
ok(!PREFIX.test(d.reply), "no feature group prefixes in text:\n" + d.reply);
ok(!TRIAL.test(d.reply), "no unproven 30-day trial in text:\n" + d.reply);
ok(!/gift mode(?![^\n]*coming soon)/i.test(d.reply)
  && !/image search(?![^\n]*coming soon)/i.test(d.reply),
  "gift/image search labelled future in text:\n" + d.reply);

/* packages = text summary only: no package cards, one product card */
ok(/See packages: https?:\/\/\S+/.test(d.reply), "concludes see packages link:\n" + d.reply);
ok((d.reply.match(/See packages:/g) || []).length === 1, "packages link stated once");
ok(/find your best pick/i.test(d.reply), "conclude find best pick question");
for (const line of ["Starter", "Standard", "Premium", "Basic", "Professional", "Business"])
  ok(new RegExp("• [^\\n]*" + line + " — ৳").test(d.reply), "summary line for " + line + ":\n" + d.reply);
ok(d.reply.includes("৳80,000 one-time"), "summary includes Business (no card limit cutting text)");
ok(!/250 products|500 products/.test(d.reply), "no package feature dump in summary:\n" + d.reply);
const names = d.cards.map((c) => `${c.type}:${c.name}:${c.price}`);
ok(d.cards.length === 1 && d.cards[0].type === "product",
  "exactly one product card, no package cards: " + names.join(" | "));
const cardText = JSON.stringify(d.cards);
ok(!PREFIX.test(cardText), "no feature group prefixes in card data");
ok(!TRIAL.test(cardText), "no unproven trial in card data (tagline/CTA/features)");
ok(/coming soon|শীঘ্রই আসছে/.test(cardText), "future label present in card data");
ok(d.cards.every((c) => [...(c.features || []), ...(c.featuresBn || [])]
  .every((f) => !/gift|গিফট|image search/i.test(f) || /coming soon|শীঘ্রই/.test(f))),
  "every gift/image feature labelled future in cards");

/* one-time signal: lowest one-time, preference not re-asked */
d = await chat("what is elite store, I want one-time pricing");
const rec2 = d.reply.slice(d.reply.lastIndexOf("My suggestion"));
ok(/Basic/.test(rec2) && rec2.includes("৳30,000 one-time"),
  "one-time signal -> lowest one-time Basic:\n" + rec2);
ok(!/monthly, or one-time/i.test(rec2) && /how many products/i.test(rec2),
  "preference known: asks needs only:\n" + rec2);

/* scale signal: scale package, still asks payment preference */
d = await chat("what is elite store for my big business with unlimited products");
const rec3 = d.reply.slice(d.reply.lastIndexOf("My suggestion"));
ok(/Premium/.test(rec3), "scale signal -> scale monthly Premium:\n" + rec3);
ok(/monthly, or one-time\/installation/i.test(rec3),
  "scale without payment signal still asks preference:\n" + rec3);

/* concise greeting */
d = await chat("hi");
ok(d.reply.trim().length <= 120 && !/\n/.test(d.reply.trim()),
  "greeting is one concise line: " + d.reply);

/* ── unit: cleaning / signals / ordering / trial proof ── */
const MS = await import("../dist/app/modules/Mirror/mirror.service.js");
ok(MS.cleanFeatureText("Storefront & Shopping: Guest checkout") === "Guest checkout", "prefix strip storefront");
ok(MS.cleanFeatureText("Catalog: 250 products") === "250 products", "prefix strip catalog");
ok(MS.cleanFeatureText("Chatbot: 24/7 answers") === "24/7 answers", "prefix strip chatbot");
ok(MS.cleanFeatureText("Chatbot: Gift mode") === "Gift mode (coming soon)", "gift future label");
ok(MS.cleanFeatureText("Image search") === "Image search (coming soon)", "image search future label");
ok(MS.cleanFeatureText("Up to 30 days trial included") === "", "unproven trial dropped");
ok(MS.cleanFeatureText("Up to 30 days trial included", true) === "Up to 30 days trial included",
  "proven trial (trialDays) kept");
ok(MS.cleanClaimText("Great store. Enjoy up to 30 days trial.") === "Great store.",
  "trial clause removed, rest kept");
const flat = MS.flattenFeatures(["<strong>Catalog</strong><ul><li>250 products</li><li>Categories</li></ul>"]);
ok(JSON.stringify(flat) === JSON.stringify(["250 products", "Categories"]),
  "grouped HTML flattens without prefix: " + JSON.stringify(flat));
ok(MS.advisorSignals("what is elite store").oneTime === false
  && MS.advisorSignals("one-time please").oneTime === true
  && MS.advisorSignals("monthly please").monthly === true
  && MS.advisorSignals("1000 products ache").scale === true
  && MS.advisorSignals("amar boro bebsha, onek product").scale === true,
  "advisor signals");
const mk = (id, type, name, price, planType, slug = "elite") => ({ id, type, slug,
  productSlug: type === "package" ? slug : undefined, image: null, name, nameBn: name,
  tagline: "", taglineBn: "", price, comparePrice: null, currency: "BDT",
  priceLabel: "", priceLabelBn: "", planType, features: ["Catalog: X"], featuresBn: [],
  ctaUrl: "https://x.example", ctaLabel: "View", ctaLabelBn: "View", demoUrl: null,
  highlighted: name.includes("Professional"), sortOrder: 0 });
const ordered = MS.orderAdvisorCards([
  mk("p2", "product", "Elite Store", 1000, "SUBSCRIPTION"),
  mk("k5", "package", "Professional", 40000, "ONE_TIME"),
  mk("k1", "package", "Starter", 1000, "SUBSCRIPTION"),
  mk("p1", "product", "Elite Store copy", 1000, "SUBSCRIPTION"),
  mk("k1b", "package", "Starter", 1000, "SUBSCRIPTION"),
  mk("k4", "package", "Basic", 30000, "ONE_TIME"),
]);
ok(JSON.stringify(ordered.map((c) => c.name))
  === JSON.stringify(["Elite Store", "Starter", "Basic", "Professional"]),
  "order+dedupe unit: " + ordered.map((c) => c.name).join(","));
ok(ordered.every((c) => c.features[0] === "X"), "sanitise cleans stored-card prefixes");
const bn = MS.advisorFallback({ topic: "product", script: "bn",
  message: "elite store ki", entityName: "Elite Store",
  cards: [mk("k1", "package", "Starter", 1000, "SUBSCRIPTION"),
    mk("k5", "package", "Professional", 40000, "ONE_TIME")] });
ok(/মাসিক, নাকি এককালীন\/ইনস্টলেশন/.test(bn) && !/হাইলাইট/.test(bn),
  "BN closing asks preference, no highlight push:\n" + bn);
const SOP = await import("../dist/app/modules/Ai/ai.sop.js");
const prompt = SOP.buildSopSystemPrompt({ lang: "en", nonShop: true, facts: "x" });
ok(/never recommend a package merely because it is highlighted/i.test(prompt)
  && /lowest sensible MONTHLY/i.test(prompt) && /coming soon/i.test(prompt),
  "SOP carries recommendation/truth rules");

console.log(`advisor-transcript: ${n} assertions passed`);
server.close(); mock.close();
process.exit(0);
