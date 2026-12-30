// Correction round — live WebCraft mirror failures (26 Dec 2026, no licence keys).
// Exact prompts, mock mirror data, NO AI (AI_API_KEY deleted), widget sends
// language:"bn" (site default) on every message to prove per-message
// language/script detection wins. Run AFTER `npx tsc`: npm run test:correction
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-correction",
  MEMORY_WEBSITE_ALLOW_PRIVATE: "true", MIRROR_ALLOW_PRIVATE_URLS: "true",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.AI_API_KEY;

const productsPayload = { success: true, data: [
  { id: 1, slug: "e-commerce-website", name: "E-Commerce Website (Elite Store)", nameBn: "ই-কমার্স ওয়েবসাইট (Elite Store)",
    tagline: "E-Commerce Website (Elite Store)", description: "Online store with POS and courier.",
    imageUrl: "https://res.cloudinary.com/demo/elite.jpg", isPublished: true, sortOrder: 1,
    packages: [
      { id: 11, planType: "ONE_TIME", name: "Basic Project", price: 30000, comparePrice: 35000,
        tagline: "For small shops", features: ["Product Management", "Guest Checkout"], isPublished: true, sortOrder: 1 },
      { id: 12, planType: "SUBSCRIPTION", name: "Starter", price: 1000, comparePrice: null,
        tagline: "Managed monthly", features: ["Managed hosting"], isPublished: true, sortOrder: 2 } ] },
  { id: 2, slug: "ai-chatbot", name: "AI Chatbot", nameBn: "AI চ্যাটবট", tagline: "Answers customers 24/7",
    description: "Chatbot platform", isPublished: true, sortOrder: 2,
    packages: [
      { id: 21, planType: "SUBSCRIPTION", name: "CHATBOT_STARTER", price: 500, comparePrice: 999,
        features: ["24/7 answers"], isPublished: true, sortOrder: 1 },
      { id: 22, planType: "ONE_TIME", name: "CHATBOT_SETUP", price: 10000, comparePrice: null,
        features: ["Setup included"], isPublished: true, sortOrder: 2 } ] },
  { id: 3, slug: "school-management", name: "School Management", nameBn: "স্কুল ম্যানেজমেন্ট",
    tagline: "Safe Arrival and fees", description: "School software", isPublished: true, sortOrder: 3,
    packages: [{ id: 31, planType: "SUBSCRIPTION", name: "School Start", price: 700, comparePrice: null,
      features: ["Safe Arrival"], isPublished: true, sortOrder: 1 }] },
  { id: 4, slug: "apartment-owner-os", name: "Apartment Owner OS", nameBn: "অ্যাপার্টমেন্ট ওনার OS",
    tagline: "Building management", description: "Apartment software", isPublished: true, sortOrder: 4,
    packages: [{ id: 41, planType: "SUBSCRIPTION", name: "Per Building", price: 1000, comparePrice: null,
      features: ["Rent collection"], isPublished: true, sortOrder: 1 }] },
] };
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  res.setHeader("content-type", "application/json");
  const send = (obj) => res.end(JSON.stringify(obj));
  if (u.pathname.endsWith("/cms/products/public")) return send(productsPayload);
  if (u.pathname.endsWith("/cms/services/public")) return send({ success: true, data: [
    { id: 1, slug: "web-app-development", title: "Web App Development", tagline: "Custom web apps",
      description: "We build web apps.", features: ["Next.js"], isPublished: true, sortOrder: 1 } ] });
  if (u.pathname.endsWith("/site-settings/public")) return send({ success: true, data: { values: {
    site_name: "WebCraft", about_text: "WebCraft builds custom software for Bangladeshi businesses and manages setup, hosting and support.",
    contact_email: "support@webcraft.com.bd", contact_phone: "+8801707076736",
    whatsapp_number: "+8801707076736", office_address: "Dhaka, Bangladesh",
    faq_items: "How long does a project take? | It depends on scope.",
    process_steps: "Discovery | We listen first.\nBuild | Feature by feature.",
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
const OWN = "webcraft-chatbot";
let sessSeq = 0;
const chat = async (message, sessionId) => {
  const r = await call("POST", "/api/chat/message", {
    headers: { "x-chatbot-client-key": OWN, origin: "https://webcraft.com.bd" },
    // Widget site-default language bn on EVERY message (the live bug setup).
    body: { message, language: "bn", sessionId: sessionId || `corr-${++sessSeq}` },
  });
  assert.equal(r.s, 200, `chat 200 for ${message}: ${JSON.stringify(r.j).slice(0, 300)}`);
  return r.j.data;
};
const SHOP_FAIL = /catalogue (is )?(unreachable|unavailable)|couldn'?t load the catalogue|trouble reaching the shop|flash sale|coupon|add to (your )?cart|out of stock|ক্যাটালগ.*(পারছি না|লোড)|ফ্ল্যাশ|কুপন/i;
const noShop = (d, label) => ok(!SHOP_FAIL.test(d.reply), `${label}: no shop language: ${d.reply.slice(0, 200)}`);
const BN_SCRIPT = /[\u0980-\u09FF]{4,}/;
const english = (d, label) => { ok(d.replyScript === "en" && d.language === "en", `${label}: script en, got ${d.replyScript}/${d.language}`);
  ok(!BN_SCRIPT.test(d.reply.replace(/৳[০-৯,]+/g, "")), `${label}: reply English, not Bangla script: ${d.reply.slice(0, 160)}`); };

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
ok(r.s === 200 && r.j.data.state === "ok" && r.j.data.cards >= 8, "mirror synced: " + JSON.stringify(r.j.data).slice(0, 200));

/* 1 — catalogue unreachable / list prompts */
let d = await chat("WebCraft-এর কী কী পণ্য ও সেবা আছে?");
ok(d.cards.some((c) => c.type === "product") && d.cards.some((c) => c.type === "service"),
  "BN products+services cards: " + d.cards.map((c) => c.type + ":" + c.slug).join(","));
ok(d.replyScript === "bn", "BN script reply"); noShop(d, "BN list");
for (const q of ["Show me products", "show me all products"]) {
  d = await chat(q);
  ok(d.cards.length >= 3 && d.cards.every((c) => c.type === "product"), `${q}: product cards`);
  english(d, q); noShop(d, q);
}
d = await chat("ki ki ponno ache");
ok(d.cards.length >= 3 && d.cards.every((c) => c.type === "product"), "banglish list cards");
ok(d.replyScript === "banglish" && !BN_SCRIPT.test(d.reply), "banglish reply in Roman Bangla: " + d.reply.slice(0, 160));
noShop(d, "ki ki ponno ache");
d = await chat("পণ্য দেখান");
ok(d.cards.length >= 3 && d.replyScript === "bn", "পণ্য দেখান cards + BN"); noShop(d, "পণ্য দেখান");
d = await chat("What offers are running?");
ok(d.cards.every((c) => c.type !== "package") && d.cards.length <= 1,
  "offers = text summary, no package cards, at most one product card");
ok(/৳/.test(d.reply) && /See packages:/.test(d.reply), "offers summary prices + see packages in text:\n" + d.reply);
english(d, "offers"); noShop(d, "offers");
ok(/current package offers/i.test(d.reply), "offers wording is package offers");

/* 2/3/4 — English, typo/fuzzy, Banglish understanding */
d = await chat("e-commerce");
ok(d.cards.length >= 1 && d.cards.every((c) => (c.productSlug || c.slug) === "e-commerce-website"),
  "e-commerce: elite cards only: " + d.cards.map((c) => c.slug).join(","));
english(d, "e-commerce"); noShop(d, "e-commerce");
d = await chat("What is the one time price?");
ok(d.cards.every((c) => c.type !== "package") && /one-time/i.test(d.reply) && !/\/month/.test(d.reply),
  "one-time price: text summary one-time only, no package cards:\n" + d.reply);
english(d, "one time price"); noShop(d, "one time price");
d = await chat("tell me about webcraft");
ok(/custom software/i.test(d.reply), "about webcraft from mirror about: " + d.reply.slice(0, 160));
english(d, "about webcraft"); noShop(d, "about webcraft");
d = await chat("chatbot");
ok(d.cards.length >= 1 && d.cards.every((c) => (c.productSlug || c.slug) === "ai-chatbot"), "chatbot cards only");
english(d, "chatbot");
d = await chat("cahtbot");
ok(d.cards.length >= 1 && d.cards.every((c) => (c.productSlug || c.slug) === "ai-chatbot"),
  "cahtbot typo -> chatbot cards: " + d.cards.map((c) => c.slug).join(","));
d = await chat("elite sotre packege price");
ok(d.cards.length === 0 && /Elite Store/.test(d.reply) && /Starter/.test(d.reply),
  "sotre/packege typos -> elite packages text, no duplicate card:\n" + d.reply);
d = await chat("school er jonno kichu ache");
ok(d.cards.length >= 1 && d.cards.every((c) => (c.productSlug || c.slug) === "school-management"),
  "school er jonno: school cards only: " + d.cards.map((c) => c.slug).join(","));
ok(d.replyScript === "banglish" && !BN_SCRIPT.test(d.reply), "school banglish reply Roman: " + d.reply.slice(0, 160));
noShop(d, "school er jonno");

/* 10 — discount negotiation */
d = await chat("Can you give a larger waiver?");
ok(/can't add an extra waiver|current published/i.test(d.reply), "waiver: polite, no unauthorized discount: " + d.reply.slice(0, 200));
ok(d.cards.every((c) => c.type !== "package") && d.cards.length <= 1, "waiver: text summary, no package cards");
english(d, "waiver"); noShop(d, "waiver");
d = await chat("more waver please");
ok(/waiver|published/i.test(d.reply), "waver typo -> waiver answer"); noShop(d, "waver");

/* 7 — domain payer: not in mock data -> honest unknown, no cards */
d = await chat("Who pays for the domain?");
ok(/don't have that in the published package information/i.test(d.reply), "domain: honest unknown: " + d.reply.slice(0, 200));
ok(d.cards.length === 0 && d.sources.length === 0, "domain: no cards/sources dump");
english(d, "domain"); noShop(d, "domain");

/* 6 — number verification against mirror site-settings */
const sNum = "corr-number";
d = await chat("How can I contact you?", sNum);
ok(/\+8801707076736/.test(d.reply) && /support@webcraft\.com\.bd/.test(d.reply), "contact from mirror settings");
d = await chat("Is this number correct?", sNum);
ok(/^Yes/.test(d.reply) && /\+8801707076736/.test(d.reply) && /published on our website/i.test(d.reply),
  "number verified yes with source: " + d.reply.slice(0, 200));
english(d, "number correct");
d = await chat("Is +8801999999999 correct?");
ok(/can't confirm/i.test(d.reply) && /\+8801707076736/.test(d.reply), "wrong number: no + published contact");

/* 5 — context follow-ups */
const sCtx = "corr-context";
d = await chat("What is the pricing of your packages?", sCtx);
ok(d.cards.length <= 1 && d.cards.every((c) => c.type !== "package") && /Monthly packages:/.test(d.reply), "context: generic pricing summary first:\n" + d.reply);
d = await chat("i was saying about elite store only", sCtx);
ok(d.cards.length >= 1 && d.cards.every((c) => (c.productSlug || c.slug) === "e-commerce-website"),
  "elite store only narrows: " + d.cards.map((c) => c.slug).join(","));
english(d, "elite only"); noShop(d, "elite only");
d = await chat("tell me more about this", sCtx);
ok(d.cards.length >= 1 && d.cards.every((c) => (c.productSlug || c.slug) === "e-commerce-website"),
  "tell me more about this uses last entity");
english(d, "tell me more");

/* 5 — yes. after offer question continues lead capture */
const sYes = "corr-yes";
d = await chat("What offers are running?", sYes);
d = await chat("yes.", sYes);
ok(/name and phone|phone number/i.test(d.reply), "yes. continues lead capture: " + d.reply.slice(0, 200));
english(d, "yes."); noShop(d, "yes.");
d = await chat("Towfiq 01712345678", sYes);
ok(/saved/i.test(d.reply), "lead saved with contact: " + d.reply.slice(0, 200));
ok(stores.lead.some((l) => l.clientKey === OWN && /01712345678/.test(l.phone || "")), "lead row created");

/* 5 — take it + name, kinte chai */
const sTake = "corr-take";
d = await chat("Tell me about the chatbot", sTake);
d = await chat("i want to take it. my name it Towfiq", sTake);
ok(/Towfiq/.test(d.reply) && /phone number/i.test(d.reply) && !/optional/i.test(d.reply),
  "take it + name captured, phone ask has no optional wording: " + d.reply.slice(0, 220));
english(d, "take it"); noShop(d, "take it");
d = await chat("01798765432", sTake);
ok(/saved/i.test(d.reply), "take-it lead saved on phone");
ok(stores.lead.some((l) => /01798765432/.test(l.phone || "") && /Towfiq/.test(l.name || "")),
  "lead has name Towfiq + phone: " + JSON.stringify(stores.lead.map((l) => [l.name, l.phone])));
const sKinte = "corr-kinte";
d = await chat("kinte chai", sKinte);
ok(d.replyScript === "banglish" && !BN_SCRIPT.test(d.reply), "kinte chai: Roman Bangla lead ask: " + d.reply.slice(0, 200));
ok(/phone number/i.test(d.reply) && !/optional/i.test(d.reply), "kinte chai asks phone, no optional wording"); noShop(d, "kinte chai");
d = await chat("amar naam Rahim, 01755555555", sKinte);
ok(/save/i.test(d.reply), "kinte chai lead saved");
d = await chat("my email is rahim2@example.com", sKinte);
ok(/save/i.test(d.reply), "later email-only merges into phone lead: " + d.reply.slice(0, 160));
ok(stores.lead.filter((l) => /01755555555/.test(l.phone || "")).length === 1
  && stores.lead.some((l) => /01755555555/.test(l.phone || "") && l.email === "rahim2@example.com" && /Rahim/.test(l.name || "")),
  "one lead row, phone + later email");

/* 8/9 — sources dedupe/cap, card title/subtitle dedupe */
d = await chat("What is the pricing of your packages?");
const srcKeys = d.sources.map((x) => (x.title + "|" + x.url).toLowerCase());
ok(d.sources.length <= 4 && new Set(srcKeys).size === srcKeys.length,
  "sources deduped + capped: " + JSON.stringify(d.sources));
d = await chat("Show me products");
ok(d.cards.every((c) => !c.tagline || (c.tagline !== c.name && c.tagline !== c.nameBn)),
  "no duplicate card title/subtitle: " + JSON.stringify(d.cards.map((c) => [c.name, c.tagline])));
const cardIds = d.cards.map((c) => c.id);
ok(new Set(cardIds).size === cardIds.length, "cards deduped by id");

/* exact-sequence trap: offers lead offer must not swallow next question */
const sSeq = "corr-sequence";
d = await chat("What offers are running?", sSeq);
d = await chat("ki ki ponno ache", sSeq);
ok(d.cards.length >= 3 && d.replyScript === "banglish",
  "offers -> ki ki ponno ache answered with cards, not lead trap: " + d.reply.slice(0, 140));
d = await chat("পণ্য দেখান", sSeq);
ok(d.cards.length >= 3 && d.replyScript === "bn", "sequence continues BN list");

/* project-wise quick messages: no generic e-commerce list on mirror */
d = await chat("Show me products");
ok(!/delivery|track|coupon|flash|cart|shipping/i.test((d.quickReplies || []).join(" ")),
  "mirror quick replies are project-wise: " + JSON.stringify(d.quickReplies));
ok(!(d.actions || []).some((x) => /shop by category|track my|shipping|gift/i.test(x.label || "")),
  "mirror actions carry no shop menu: " + JSON.stringify(d.actions));
d = await chat("ki ki ponno ache");
ok(!/delivery|track|coupon/i.test((d.quickReplies || []).join(" "))
  && (d.quickReplies || []).some((q) => /sob product|package er dam/i.test(q)),
  "banglish quick replies in Roman Bangla: " + JSON.stringify(d.quickReplies));
r = await call("GET", `/api/license/public-config?clientKey=${OWN}&lang=en`);
ok(r.s === 200 && !(r.j.data.menu || []).length,
  "public-config: no e-commerce menu for webcraft project");
ok((r.j.data.presetLines || []).length >= 3
  && !/track my order|delivery charge/i.test(JSON.stringify(r.j.data.presetLines)),
  "public-config preset lines are the project set: "
  + JSON.stringify((r.j.data.presetLines || []).map((l) => l.label)));

/* unit: fuzzy + language + lead name parsing */
const FZ = await import("../dist/app/modules/Chat/fuzzy.js");
ok(FZ.fuzzyCanonical("cahtbot") === "chatbot" && FZ.fuzzyCanonical("sotre") === "store"
  && FZ.fuzzyCanonical("waver") === "waiver" && FZ.fuzzyCanonical("packege") === "package"
  && FZ.fuzzyCanonical("ponno") === "product", "fuzzy canonical map");
const LG = await import("../dist/app/modules/Language/language.js");
ok(LG.detectReplyScript("Show me products") === "en"
  && LG.detectReplyScript("ki ki ponno ache") === "banglish"
  && LG.detectReplyScript("পণ্য দেখান") === "bn"
  && LG.resolveReplyScript("yes.", { previous: "en", supplied: "bn" }) === "en"
  && LG.resolveReplyScript("What offers are running?", { supplied: "bn" }) === "en",
  "per-message script detection beats supplied bn");
const LD = await import("../dist/app/modules/Leads/leads.js");
ok(LD.parseLeadDetails("i want to take it. my name it Towfiq").name === "Towfiq", "name-it parsing");
const AP = await import("../dist/app/modules/Answering/answering.pipeline.js");
const ext = AP.keywordExtraction("cahtbot packege dam koto");
ok(ext.coreWords.includes("chatbot") && ext.coreWords.includes("package") && ext.coreWords.includes("price"),
  "core-word fuzzy expansion: " + ext.coreWords.join(","));

console.log(`correction-mirror: ${n} assertions passed`);
server.close(); mock.close();
process.exit(0);
