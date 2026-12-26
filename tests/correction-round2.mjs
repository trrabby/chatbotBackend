// Correction round 2 — owner transcript (26 Dec 2026, no licence keys).
// Lead name/phone in separate messages after support/yes/take-it, support
// contact, Banglish "chatbot somporke bolo", duplicate card titles/sources,
// and dashboard-editable public API URLs (products, product details, public
// settings, about, terms, policies) each syncing into memory/index with
// refresh + status and used in answering. NO AI. Run AFTER `npx tsc`:
// npm run test:correction2
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-correction2",
  MEMORY_WEBSITE_ALLOW_PRIVATE: "true", MIRROR_ALLOW_PRIVATE_URLS: "true",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.AI_API_KEY;

const hits = [];
const product = (slug, name, price) => ({
  id: slug, slug, name, nameBn: name, tagline: name, // tagline == title (dupe)
  description: `${name} description.`, isPublished: true, sortOrder: 1,
  packages: [{ id: slug + "-p1", planType: "SUBSCRIPTION", name: name + " Starter",
    price, comparePrice: price + 499, features: ["24/7 answers"], isPublished: true, sortOrder: 1 }],
});
const productsPayload = { success: true, data: [
  product("ai-chatbot", "AI Chatbot", 500),
  product("ai-chatbot", "AI Chatbot", 500), // duplicate row/title from source
  product("e-commerce-website", "E-Commerce Website (Elite Store)", 1000),
] };
const siteValues = {
  site_name: "WebCraft",
  about_text: "WebCraft builds custom software for Bangladeshi businesses (about-v1).",
  contact_email: "support@webcraft.com.bd", contact_phone: "+8801707076736",
  whatsapp_number: "+8801707076736", office_address: "Dhaka, Bangladesh",
  faq_items: "How long? | It depends on scope.",
  process_steps: "Discovery | We listen first.",
  terms_title: "Terms of Service", terms_effective_date: "22 December 2026",
  terms_body: "<p>Terms-v1: setup starts after confirmation. Monthly service can be cancelled with notice.</p>",
  privacy_policy_title: "Privacy Policy",
  privacy_policy_body: "<p>Privacy-v1: we use contact details only to reply and provide the service.</p>",
  refund_policy_title: "Refund Policy",
  refund_policy_body: "<p>Refund-v1: unused monthly service is refundable within 7 days.</p>",
  meta_pixel_id: "SHOULD-NOT-MIRROR",
};
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  hits.push(u.pathname);
  res.setHeader("content-type", "application/json");
  const send = (obj) => res.end(JSON.stringify(obj));
  if (u.pathname.endsWith("/cms/products/public")) return send(productsPayload);
  const pd = u.pathname.match(/\/cms\/products\/public\/([a-z0-9-]+)$/);
  if (pd) {
    const base = productsPayload.data.find((p) => p.slug === pd[1]);
    if (!base) { res.statusCode = 404; return send({ success: false, message: "nf" }); }
    return send({ success: true, data: { ...base,
      description: `Detail-only description for ${base.name}: comment moderation and stock alerts.`,
      features: ["Detail feature alpha"],
      packages: base.packages.map((k) => ({ ...k, features: [...k.features, "Detail feature alpha"] })) } });
  }
  if (u.pathname.endsWith("/cms/services/public")) return send({ success: true, data: [
    { id: 1, slug: "web-app-development", title: "Web App Development", tagline: "Web App Development",
      description: "We build web apps.", features: ["Next.js"], isPublished: true, sortOrder: 1 } ] });
  if (/\/cms\/services\/public\/[a-z0-9-]+$/.test(u.pathname)) return send({ success: true, data:
    { id: 1, slug: "web-app-development", title: "Web App Development", tagline: "Custom web apps",
      description: "Service-detail-only: dashboard, API and deployment included.",
      features: ["Next.js", "Service detail feature"], isPublished: true, sortOrder: 1 } });
  if (u.pathname.endsWith("/custom/about/public")) return send({ success: true, data:
    { title: "About WebCraft", body: "About-v2 dedicated endpoint: WebCraft is a Dhaka software studio." } });
  if (u.pathname.endsWith("/custom/terms/public")) return send({ success: true, data:
    { title: "Terms of Service", body: "Terms-v2 dedicated endpoint: payment confirms the project slot." } });
  if (u.pathname.endsWith("/cms/categories/public")) return send({ success: true, data: [
    { id: 1, slug: "e-commerce", name: "E-Commerce", description: "Online shops", isPublished: true },
    { id: 2, slug: "education", name: "Education", description: "Schools", isPublished: true } ] });
  if (u.pathname.endsWith("/site-settings/public")) return send({ success: true, data: { values: siteValues } });
  return send({ success: true, data: [] });
}).listen(0, "127.0.0.1");
await new Promise((r) => mock.on("listening", r));
const MOCK = `http://127.0.0.1:${mock.address().port}`;

/* ── fake prisma (house pattern, from correction-mirror) ── */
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
    body: { message, language: "bn", sessionId: sessionId || `r2-${++sessSeq}` },
  });
  assert.equal(r.s, 200, `chat 200 for ${message}: ${JSON.stringify(r.j).slice(0, 300)}`);
  return r.j.data;
};
const BN_SCRIPT = /[\u0980-\u09FF]{4,}/;
const leadRow = (phone) => stores.lead.find((l) => String(l.phone || "").includes(phone));

let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
const T = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/dev/own-client/seed", { headers: T, body: {} });
ok(r.s === 200, "own client seeded");
r = await call("GET", "/api/dev/clients", { headers: T });
const OWN_ID = r.j.data.find((c) => c.clientKey === OWN).id;

/* defaults: every URL type present in the dashboard registry, WebCraft paths */
r = await call("GET", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`, { headers: T });
const registryEntries = r.j.data.entries;
const entry = (k) => registryEntries.find((e) => e.key === k);
for (const [k, v] of [
  ["mirror_products_path", "/cms/products/public"],
  ["mirror_product_details_path", "/cms/products/public/{slug}"],
  ["mirror_services_path", "/cms/services/public"],
  ["mirror_service_details_path", "/cms/services/public/{slug}"],
  ["mirror_site_settings_path", "/site-settings/public"],
  ["mirror_about_path", "/site-settings/public"],
  ["mirror_terms_path", "/site-settings/public"],
  ["mirror_policies_path", "/site-settings/public"],
  ["mirror_faq_path", "/site-settings/public"],
]) ok(entry(k) && entry(k).value === v, `registry default ${k}=${v}, got ${entry(k)?.value}`);

r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`,
  { headers: T, body: { values: { mirror_public_api_base: `${MOCK}/api` } } });
ok(r.s === 200, "mirror base -> mock");
r = await call("POST", `/api/dev/clients/${OWN_ID}/mirror/sync`, { headers: T, body: {} });
ok(r.s === 200 && r.j.data.state === "ok", "sync ok: " + JSON.stringify(r.j.data).slice(0, 400));
for (const kind of ["products", "product-details", "services", "service-details",
  "site-settings", "about", "terms", "policies", "faq"]) {
  const e = r.j.data.endpoints[kind];
  ok(e && typeof e.path === "string" && e.path.length > 0 && e.status === "ok"
    && e.count >= 1 && e.lastSyncAt && e.error === null,
    `endpoint status ${kind} {path,status,count,lastSyncAt,error}: ${JSON.stringify(e)}`);
}
ok(entry("mirror_categories_path"), "registry has mirror_categories_path");
ok(r.j.data.sourceUrls?.["product-details"]?.includes("/cms/products/public/{slug}"),
  "status exposes source URLs: " + JSON.stringify(r.j.data.sourceUrls));
ok(hits.some((h) => h.endsWith("/cms/products/public/ai-chatbot")), "product detail URL fetched per slug");
ok(hits.some((h) => h.endsWith("/cms/services/public/web-app-development")), "service detail URL fetched");
/* each type landed in memory + index (chunks), allowlist still holds */
const memText = JSON.stringify(stores.knowledgeEntry.filter((e) => e.clientKey === OWN));
for (const needle of ["Detail-only description", "Service-detail-only", "about-v1", "Terms-v1", "Privacy-v1", "Refund-v1"])
  ok(memText.includes(needle), `memory contains ${needle}`);
ok(!memText.includes("SHOULD-NOT-MIRROR"), "pixel key never mirrored");
ok(stores.knowledgeChunk.some((c) => /Terms-v1/.test(c.text || "")), "terms indexed into chunks");
ok(stores.knowledgeChunk.some((c) => /Detail feature alpha/.test(c.text || "")), "product detail indexed");

/* answering uses each synced type */
let d = await chat("What are your terms of service?");
ok(/Terms-v1/.test(d.reply), "terms answered from synced terms: " + d.reply.slice(0, 200));
d = await chat("What is your privacy policy?");
ok(/Privacy-v1/.test(d.reply), "privacy answered: " + d.reply.slice(0, 200));
d = await chat("What is your refund policy?");
ok(/Refund-v1/.test(d.reply), "refund answered: " + d.reply.slice(0, 200));
d = await chat("tell me about webcraft");
ok(/about-v1/.test(d.reply), "about answered: " + d.reply.slice(0, 200));

/* Banglish: Roman Bangla answer, not an English list */
d = await chat("chatbot somporke bolo");
ok(d.replyScript === "banglish", "somporke bolo script banglish, got " + d.replyScript);
ok(!BN_SCRIPT.test(d.reply.replace(/৳[০-৯,]+/g, "")), "no Bengali script: " + d.reply.slice(0, 160));
ok(/somporke|dam|package/i.test(d.reply) && !/^Here (is|are)/m.test(d.reply),
  "Roman Bangla prose, not English list: " + d.reply.slice(0, 240));
ok(d.cards.length >= 1 && d.cards.every((c) => (c.productSlug || c.slug) === "ai-chatbot"),
  "chatbot cards only: " + d.cards.map((c) => c.slug).join(","));
ok(/Detail feature alpha|comment moderation/i.test(d.reply + JSON.stringify(d.cards)),
  "product-detail data used in answer/cards");

/* duplicate card titles + sources deduped in the backend payload */
d = await chat("Show me products");
const titles = d.cards.map((c) => c.name.trim().toLowerCase());
ok(new Set(titles).size === titles.length, "no duplicate card titles: " + titles.join(" | "));
ok(d.cards.every((c) => !c.tagline || c.tagline.trim().toLowerCase() !== c.name.trim().toLowerCase()),
  "no title==tagline cards");
const srcTitles = d.sources.map((s) => s.title.trim().toLowerCase());
const srcUrls = d.sources.map((s) => String(s.url || "").replace(/\/+$/, "").toLowerCase()).filter(Boolean);
ok(new Set(srcTitles).size === srcTitles.length && new Set(srcUrls).size === srcUrls.length,
  "sources deduped by title and url: " + JSON.stringify(d.sources));

/* ── lead transcript sequences ── */
const saved = (d, phone, label) => {
  ok(/saved|save kora/i.test(d.reply) && /Towfiq/.test(d.reply) && d.reply.includes(phone),
    `${label}: confirm saved+name+phone: ${d.reply.slice(0, 220)}`);
  ok(leadRow(phone) && /Towfiq/.test(leadRow(phone).name || ""),
    `${label}: lead persisted name+phone: ${JSON.stringify(stores.lead.map((l) => [l.name, l.phone]))}`);
  ok(!/I can help with our products/i.test(d.reply), `${label}: not generic help`);
};
/* A: support -> "Towfiq, 01681164841" (exact) */
let s = "r2-support-a";
d = await chat("support", s);
ok(/\+8801707076736/.test(d.reply) && /support@webcraft\.com\.bd/.test(d.reply),
  "support gives real contact: " + d.reply.slice(0, 240));
ok(/name and phone|naam o phone/i.test(d.reply), "support offers optional lead: " + d.reply.slice(0, 240));
d = await chat("Towfiq, 01681164841", s);
saved(d, "01681164841", "support->name,phone");
/* B: support -> "Name: Towfiq" -> "Mobile; 016..." (separate messages) */
s = "r2-support-b";
d = await chat("I need support", s);
d = await chat("Name: Towfiq", s);
ok(/Towfiq/.test(d.reply) && /phone|mobile/i.test(d.reply) && !/I can help with our products/i.test(d.reply),
  "support->Name: captured, asks phone: " + d.reply.slice(0, 220));
d = await chat("Mobile; 01681164842", s);
saved(d, "01681164842", "support->Name:/Mobile;");
/* C: offers -> yes. -> Name: -> Mobile; */
s = "r2-yes";
d = await chat("What offers are running?", s);
d = await chat("yes.", s);
ok(/name and phone|phone number/i.test(d.reply), "yes continues lead ask");
d = await chat("Name: Towfiq", s);
ok(/Towfiq/.test(d.reply) && /phone/i.test(d.reply), "yes->Name: captured: " + d.reply.slice(0, 200));
d = await chat("Mobile; 01681164843", s);
saved(d, "01681164843", "yes->Name:/Mobile;");
/* D: take it -> name,phone in one message */
s = "r2-take-a";
d = await chat("Tell me about the chatbot", s);
d = await chat("i want to take it", s);
ok(/phone/i.test(d.reply), "take it asks phone");
d = await chat("Towfiq, 01681164844", s);
saved(d, "01681164844", "take->name,phone");
/* E: take it -> Name: -> Mobile; */
s = "r2-take-b";
d = await chat("chatbot", s);
d = await chat("i want to take it. my name it Towfiq", s);
d = await chat("Mobile; 01681164845", s);
saved(d, "01681164845", "take+name->Mobile;");

/* dashboard-editable URLs: custom about path + full terms URL, then refresh */
const hitsBefore = hits.length;
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`,
  { headers: T, body: { values: {
    mirror_about_path: "/custom/about/public",
    mirror_terms_path: `${MOCK}/api/custom/terms/public`,
  } } });
ok(r.s === 200, "custom about path + full terms URL saved: " + JSON.stringify(r.j).slice(0, 200));
r = await call("POST", `/api/dev/clients/${OWN_ID}/mirror/sync`, { headers: T, body: {} });
ok(r.s === 200 && r.j.data.endpoints.about.ok && r.j.data.endpoints.terms.ok,
  "refresh with edited URLs ok: " + JSON.stringify(r.j.data.endpoints).slice(0, 300));
ok(hits.slice(hitsBefore).some((h) => h.endsWith("/custom/about/public"))
  && hits.slice(hitsBefore).some((h) => h.endsWith("/custom/terms/public")),
  "edited URLs actually fetched");
d = await chat("tell me about webcraft");
ok(/About-v2/.test(d.reply), "about answer uses refreshed dedicated URL: " + d.reply.slice(0, 200));
d = await chat("What are your terms of service?");
ok(/Terms-v2/.test(d.reply), "terms answer uses refreshed full URL: " + d.reply.slice(0, 200));

r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`,
  { headers: T, body: { values: { mirror_categories_path: "/cms/categories/public" } } });
ok(r.s === 200, "categories path saved");
r = await call("POST", `/api/dev/clients/${OWN_ID}/mirror/sync`, { headers: T, body: {} });
ok(r.j.data.endpoints.categories?.status === "ok" && r.j.data.endpoints.categories.count === 2
  && r.j.data.endpoints.categories.path === "/cms/categories/public",
  "categories endpoint status: " + JSON.stringify(r.j.data.endpoints.categories));
d = await chat("What categories do you have?");
ok(/E-Commerce/.test(d.reply) && /Education/.test(d.reply), "categories answered from synced memory: " + d.reply.slice(0, 200));

/* SSRF / validation (prod rules: private escape hatch off) */
delete process.env.MIRROR_ALLOW_PRIVATE_URLS;
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`,
  { headers: T, body: { values: { mirror_about_path: "https://169.254.169.254/latest/meta-data" } } });
ok(r.s === 400, "metadata IP about URL refused: " + r.s);
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`,
  { headers: T, body: { values: { mirror_terms_path: "http://api.webcraft.com.bd/api/site-settings/public" } } });
ok(r.s === 400, "http (non-https) terms URL refused");
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`,
  { headers: T, body: { values: { mirror_product_details_path: "/cms/products/admin/{slug}" } } });
ok(r.s === 400, "non-public product-detail template refused");
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/mirror`,
  { headers: T, body: { values: { mirror_products_path: "/cms/products/public?x=1" } } });
ok(r.s === 400, "query-string list path refused");
process.env.MIRROR_ALLOW_PRIVATE_URLS = "true";

/* units: lead parsing, dedupe, language */
const LD = await import("../dist/app/modules/Leads/leads.js");
ok(LD.parseLeadDetails("Towfiq, 01681164841").name === "Towfiq"
  && LD.parseLeadDetails("Towfiq, 01681164841").phone === "01681164841", "parse name,phone");
ok(LD.parseLeadDetails("Name: Towfiq").name === "Towfiq", "parse Name:");
const mob = LD.parseLeadDetails("Mobile; 01681164841");
ok(mob.phone === "01681164841" && !mob.name, "parse Mobile; no fake name: " + JSON.stringify(mob));
const LG = await import("../dist/app/modules/Language/language.js");
ok(LG.detectReplyScript("chatbot somporke bolo") === "banglish", "somporke bolo = banglish");
const MS = await import("../dist/app/modules/Mirror/mirror.service.js");
const card = (id, name, price) => ({ id, type: "product", slug: id, image: null, name, nameBn: name,
  tagline: name, taglineBn: name, price, comparePrice: null, currency: "BDT", priceLabel: "", priceLabelBn: "",
  planType: null, features: [name, "F1", "f1"], featuresBn: [], ctaUrl: "https://x.example/p",
  ctaLabel: "View", ctaLabelBn: "View", demoUrl: null, highlighted: false, sortOrder: 0 });
const deduped = MS.sanitiseCards([card("a", "AI Chatbot", 500), card("b", "ai chatbot ", 500), card("c", "Other", 700)]);
ok(deduped.length === 2 && deduped[0].tagline === "" && deduped[0].features.length === 1,
  "sanitiseCards dedupes titles/tagline/features: " + JSON.stringify(deduped.map((c) => c.name)));
const src = MS.dedupeSources([
  { title: "AI Chatbot", url: "https://webcraft.com.bd/packages/ai-chatbot" },
  { title: "ai chatbot", url: "https://webcraft.com.bd/packages/ai-chatbot/" },
  { title: "Chatbot packages", url: "https://webcraft.com.bd/packages/ai-chatbot" },
  { title: "About", url: "https://webcraft.com.bd" },
], 4);
ok(src.length === 2, "dedupeSources by title or url: " + JSON.stringify(src));

console.log(`correction-round2: ${n} assertions passed`);
server.close(); mock.close();
process.exit(0);
