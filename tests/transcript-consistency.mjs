// Transcript consistency round (28 Dec 2026, no licence keys): exact
// sequence — identity ("tell about yourself") and language typo
// ("can you write in bemgali") answer identity/language, never a
// product dump; package list deterministic grounded selection/order/
// prices/compare (BN 1500 = ৳১,৫০০, never ৳১,১৫০০); links/sources
// reference the right product only; lead buy sentence
// "আমি স্কুল ওএস কিনতে চাই" acknowledged naturally, never echoed as
// the customer's name; identical questions give identical answers.
// NO AI. Run AFTER `npx tsc`: node tests/transcript-consistency.mjs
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


const pkg = (id, planType, name, price, comparePrice, sortOrder, extra = {}) => ({
  id, planType, name, price, comparePrice, isPublished: true, sortOrder,
  features: ["Catalog: Unlimited categories"], featuresBn: ["ক্যাটালগ: সীমাহীন ক্যাটাগরি"], ...extra });
const productsPayload = { success: true, data: [
  { id: 1, slug: "e-commerce-website", name: "E-Commerce Website (Elite Store)",
    nameBn: "ই-কমার্স ওয়েবসাইট (Elite Store)",
    tagline: "A complete online store for Bangladeshi businesses.",
    taglineBn: "বাংলাদেশি ব্যবসার জন্য সম্পূর্ণ অনলাইন স্টোর।",
    description: "Online store with POS and courier. See demo https://elite.example.com",
    features: ["Online storefront with cart"], featuresBn: ["অনলাইন স্টোরফ্রন্ট"],
    isPublished: true, sortOrder: 1,
    packages: [
      pkg(15, "ONE_TIME", "Professional", 40000, null, 1, { isHighlighted: true }),
      pkg(17, "ONE_TIME", "Full Source License", 200000, 250000, 7),
      pkg(12, "SUBSCRIPTION", "Standard", 1500, 2000, 5),
      pkg(11, "SUBSCRIPTION", "Starter", 1000, 1500, 3, {
        features: ["Responsive storefront", "Product catalog with search & filters", "Shopping cart & checkout"],
        featuresBn: ["রেসপন্সিভ স্টোরফ্রন্ট", "অনুসন্ধান ও ফিল্টারসহ পণ্য ক্যাটালগ", "শপিং কার্ট ও চেকআউট"] }),
      pkg(16, "ONE_TIME", "Business", 80000, null, 4),
      pkg(14, "ONE_TIME", "Basic", 30000, 35000, 2),
      pkg(13, "SUBSCRIPTION", "Premium", 2500, null, 6) ] },
  { id: 2, slug: "school-management-software", name: "School Management Software",
    nameBn: "স্কুল ওএস",
    tagline: "School management with safe arrival and pickup.",
    taglineBn: "নিরাপদ আগমন ও পিকআপসহ স্কুল ব্যবস্থাপনা।",
    description: "Admissions, fees, notices. See demo https://schoolos.example.com",
    features: ["Safe arrival"], featuresBn: ["নিরাপদ আগমন"],
    isPublished: true, sortOrder: 2,
    packages: [
      pkg(22, "SUBSCRIPTION", "School Shine", 1500, null, 2),
      pkg(21, "SUBSCRIPTION", "School Start", 700, null, 1),
      pkg(24, "ONE_TIME", "School Shine", 40000, null, 4),
      pkg(23, "ONE_TIME", "School Start", 30000, 35000, 3) ] },
] };
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  res.setHeader("content-type", "application/json");
  const send = (obj) => res.end(JSON.stringify(obj));
  if (u.pathname.endsWith("/cms/products/public")) return send(productsPayload);
  if (u.pathname.endsWith("/cms/services/public")) return send({ success: true, data: [
    { id: 1, slug: "e-commerce", title: "E-commerce", titleBn: "ই-কমার্স",
      tagline: "Scalable E-commerce for Modern Businesses.", taglineBn: "আধুনিক ব্যবসার জন্য স্কেলেবল ই-কমার্স।",
      features: ["Single & Multi-Vendor E-commerce"], featuresBn: ["সিঙ্গেল ও মাল্টি-ভেন্ডর ই-কমার্স"],
      isPublished: true, sortOrder: 1 },
    { id: 2, slug: "maintenance-support", title: "Maintenance & Support", titleBn: "মেইনটেন্যান্স ও সাপোর্ট",
      tagline: "Scalable E-commerce for Modern Businesses.", taglineBn: "",
      features: ["Bug Fixes & Technical Support"], featuresBn: [],
      isPublished: true, sortOrder: 2 },
  ] });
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
const chat = async (message, sessionId) => {
  const r = await call("POST", "/api/chat/message", {
    headers: { "x-chatbot-client-key": OWN, origin: "https://webcraft.com.bd" },
    body: { message, language: "bn", sessionId: sessionId || `tc-${++sessSeq}` },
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

/* ── exact sequence, one session ── */
const S = "tc-main";
let d = await chat("what is elite store", S);
ok(/Monthly packages:/.test(d.reply) && d.reply.includes("৳1,500/month"),
  "elite packages grounded:\n" + d.reply);
ok(d.reply.includes("https://webcraft.com.bd/packages/e-commerce-website")
  && !d.reply.includes("school-management-software") && !d.reply.includes("schoolos.example.com"),
  "elite link/demo only, no school reference:\n" + d.reply);
ok(d.sources.length >= 1 && d.sources.every((x) => x.url.includes("e-commerce-website")),
  "elite sources reference elite only: " + JSON.stringify(d.sources));
const eliteFirst = JSON.stringify({ reply: d.reply, cards: d.cards, sources: d.sources });

d = await chat("tell about yourself", S);
ok(/virtual assistant/i.test(d.reply) && !/৳/.test(d.reply)
  && !/Monthly packages|Starter|School Start/.test(d.reply) && !(d.cards || []).length,
  "identity answered, no product dump:\n" + d.reply);

d = await chat("can you write in bemgali", S);
ok(/হ্যাঁ/.test(d.reply) && /বাংলায়/.test(d.reply) && !/৳/.test(d.reply)
  && !/Starter|School Start|packages:/i.test(d.reply) && !(d.cards || []).length,
  "bemgali typo = language answer in Bangla, no product dump:\n" + d.reply);
ok(d.language === "bn", "language switched to bn");

d = await chat("elite store এর প্যাকেজগুলো বলো", S);
ok(d.reply.includes("৳১,৫০০/মাস") && !d.reply.includes("১,১৫০০"),
  "BN price 1500 formatted ৳১,৫০০, never ৳১,১৫০০:\n" + d.reply);
ok(d.reply.includes("সাধারণ ৳২,০০০") && d.reply.includes("সাধারণ ৳৩৫,০০০"),
  "compare prices grounded + formatted:\n" + d.reply);
ok(d.reply.indexOf("মাসিক প্যাকেজ:") < d.reply.indexOf("এককালীন প্যাকেজ:")
  && d.reply.indexOf("৳১,০০০") < d.reply.indexOf("৳১,৫০০")
  && d.reply.indexOf("৳১,৫০০") < d.reply.indexOf("৳২,৫০০"),
  "monthly group first, price ascending:\n" + d.reply);
ok(!d.reply.includes("school-management-software") && !/School Start/.test(d.reply),
  "elite BN list has no school packages/link:\n" + d.reply);
const eliteBn = JSON.stringify({ reply: d.reply, cards: d.cards, sources: d.sources });
d = await chat("elite store এর প্যাকেজগুলো বলো", S);
ok(JSON.stringify({ reply: d.reply, cards: d.cards, sources: d.sources }) === eliteBn,
  "identical question -> identical answer (no fluctuation)");

/* generic follow-up stays on the discussed entity */
d = await chat("packages?", S);
ok(/Starter/.test(d.reply) && !/School Start/.test(d.reply),
  "generic packages follow-up stays on elite:\n" + d.reply);

/* fresh session: same elite answer byte-for-byte */
d = await chat("what is elite store");
ok(JSON.stringify({ reply: d.reply, cards: d.cards, sources: d.sources }) === eliteFirst,
  "fresh session elite answer identical");

/* school packages: right product, right link */
d = await chat("school management software packages");
ok(/School Start/.test(d.reply) && d.reply.includes("৳700/month")
  && d.reply.includes("https://webcraft.com.bd/packages/school-management-software")
  && !d.reply.includes("e-commerce-website") && !d.reply.includes("elite.example.com"),
  "school packages + school link only:\n" + d.reply);
ok(d.sources.every((x) => x.url.includes("school-management-software")),
  "school sources reference school only: " + JSON.stringify(d.sources));

/* lead echo: natural acknowledgement, sentence never echoed as name */
d = await chat("আমি স্কুল ওএস কিনতে চাই", S);
ok(d.reply.includes("স্কুল ওএস নিয়ে এগিয়ে যেতে") && /নাম ও ফোন নম্বর/.test(d.reply),
  "lead acknowledged naturally around স্কুল ওএস:\n" + d.reply);
ok(!d.reply.includes("আমি স্কুল ওএস কিনতে চাই") && !/ধন্যবাদ, আমি/.test(d.reply),
  "user sentence not repeated / not used as name:\n" + d.reply);
d = await chat("রহিম উদ্দিন", S);
ok(d.reply.includes("রহিম উদ্দিন") && /ফোন নম্বর/.test(d.reply),
  "name half captured, phone asked:\n" + d.reply);
d = await chat("01712345678", S);
ok(/সেভ করা হয়েছে/.test(d.reply) && d.reply.includes("স্কুল ওএস"),
  "lead saved with স্কুল ওএস interest:\n" + d.reply);

/* ── 30 Dec transcript sequence ── */
const S2 = "tc-30dec";
d = await chat("Can you speak bangla", S2);
ok(/বাংলায়/.test(d.reply) && !/এখন থেকে বাংলাতেই/.test(d.reply),
  "language question answered, no sticky lock claim:\n" + d.reply);
d = await chat("Tumi bangla jano", S2);
ok(/Bangla/.test(d.reply) && !/[\u0980-\u09FF]{4,}/.test(d.reply.replace(/৳[০-৯,]+/g, "")),
  "banglish answered in Roman Bangla:\n" + d.reply);
d = await chat("কি কি সার্ভিস আছে?", S2);
ok(/সেবা|সার্ভিস/.test(d.reply) && !/Scalable E-commerce for Modern Businesses/.test(d.reply)
  && (d.cards || []).filter((c) => c.tagline === "Scalable E-commerce for Modern Businesses.").length === 1,
  "BN service reply BN-only, duplicated CMS tagline kept on one card only:\n" + d.reply + JSON.stringify(d.cards));
ok(!(d.cards || []).some((c) => /Bug Fixes/.test(JSON.stringify(c.featuresBn || []))),
  "BN service card features are BN-only");
d = await chat("আমি স্কুল ওএস কিনতে চাই", S2);
ok(d.reply.includes("স্কুল ওএস নিয়ে"), "school buy interest current:\n" + d.reply);
d = await chat("আমি একটি প্যাকেজ কিনতে চাই", S2);
ok(!d.reply.includes("স্কুল ওএস") && !/ধন্যবাদ, আমি/.test(d.reply),
  "generic package buy: no stale school echo:\n" + d.reply);
d = await chat("চ্যাটবট কিনতে চাই", S2);
ok(d.reply.includes("চ্যাটবট নিয়ে") && !d.reply.includes("স্কুল ওএস"),
  "chatbot buy interest is chatbot, not stale school:\n" + d.reply);
d = await chat("Hi", S2);
ok(d.language === "en" && !/[\u0980-\u09FF]{4,}/.test(d.reply),
  "clear English after Bengali answers English:\n" + d.reply);
d = await chat("What packeges do you have", S2);
ok(d.language === "en" && /Monthly packages:/.test(d.reply) && !(d.cards || []).length,
  "English packages in English, no duplicate cards:\n" + d.reply);
d = await chat("What products do you offer?", S2);
ok(d.language === "en" && /E-Commerce Website/.test(d.reply),
  "English products in English:\n" + d.reply);
d = await chat("১০০০ টাকায় ই-কমার্স এর কি কি ফিচার পাব", S2);
ok(d.reply.includes("Starter") && d.reply.includes("রেসপন্সিভ স্টোরফ্রন্ট")
  && d.reply.includes("শপিং কার্ট ও চেকআউট")
  && !/Standard|Premium|Enterprise|Professional|Business Project|Full Source/.test(d.reply)
  && !(d.cards || []).length,
  "1000 feature ask = Starter features only, no dump/card:\n" + d.reply);
d = await chat("কি কি ফিচার পাব ১০০০ টাকায়", S2);
ok(d.reply.includes("Starter") && !/Standard|Premium|Professional/.test(d.reply),
  "1000 feature follow-up stays Starter only:\n" + d.reply);
d = await chat("elite store packages", S2);
ok(/Full Source License/.test(d.reply) && /source-code terms must be confirmed with the team/.test(d.reply)
  && !/My suggestion:[^\n]*Full Source/.test(d.reply) && !(d.cards || []).length,
  "source licence truth-flagged, never recommended, no duplicate card:\n" + d.reply);

/* ── units ── */
const { extractLanguageDirective } = await import("../dist/app/modules/Language/language.js");
const dir = extractLanguageDirective("can you write in bemgali");
ok(dir && dir.lang === "bn" && dir.pure && dir.question, "bemgali directive parsed");
ok(extractLanguageDirective("write in bemgali")?.pure === true, "write in bemgali pure");
const { isIdentityMessage, detectIntent, parseBuyTarget } =
  await import("../dist/app/modules/Chat/chat.intent.js");
for (const m of ["tell about yourself", "tell me about yourself", "who are you",
  "তোমার সম্পর্কে বলো", "আপনি কে", "tomar somporke bolo"])
  ok(isIdentityMessage(m) && detectIntent(m).intent === "about", "identity: " + m);
ok(!isIdentityMessage("tell me about your shop")
  && !isIdentityMessage("tell me about elite store"), "business about is not identity");
ok(parseBuyTarget("আমি স্কুল ওএস কিনতে চাই")?.name === "স্কুল ওএস",
  "buy target is the named product only");
const { parseLeadDetails } = await import("../dist/app/modules/Leads/leads.js");
ok(parseLeadDetails("আমি স্কুল ওএস কিনতে চাই").name === undefined,
  "buy sentence is not a name");
ok(parseLeadDetails("আমি স্কুল ওএস কিনতে চাই, 01712345678").name === undefined
  && parseLeadDetails("আমি স্কুল ওএস কিনতে চাই, 01712345678").phone === "01712345678",
  "buy sentence + phone: phone only");
ok(parseLeadDetails("আমি রহিম উদ্দিন").name === "রহিম উদ্দিন", "BN name still parsed");
ok(parseLeadDetails("Towfiq, 01681164841").name === "Towfiq", "plain name still parsed");
const MS = await import("../dist/app/modules/Mirror/mirror.service.js");
ok(MS.formatTaka(1500, true) === "৳১,৫০০", "formatTaka BN 1500");
const stale = MS.sanitiseCards([{ id: "package:x:1", type: "package", slug: "x",
  productSlug: "x", image: null, name: "Standard", nameBn: "Standard", tagline: "",
  taglineBn: "", price: 1500, comparePrice: 1200, currency: "BDT",
  priceLabel: "৳1,1500/month", priceLabelBn: "৳১,১৫০০/মাস", planType: "SUBSCRIPTION",
  features: [], featuresBn: [], ctaUrl: "https://webcraft.com.bd/packages/x",
  ctaLabel: "View", ctaLabelBn: "View", demoUrl: null, highlighted: false, sortOrder: 0 }])[0];
ok(stale.priceLabel === "৳1,500/month" && stale.priceLabelBn === "৳১,৫০০/মাস"
  && stale.comparePrice === null,
  "stale stored labels recomputed, non-offer compare dropped: " + JSON.stringify(stale));
const mk = (id, slug, name, price, planType) => ({ id, type: "package", slug,
  productSlug: slug, image: null, name, nameBn: name, tagline: "", taglineBn: "",
  price, comparePrice: null, currency: "BDT", priceLabel: "", priceLabelBn: "",
  planType, features: [], featuresBn: [],
  ctaUrl: `https://webcraft.com.bd/packages/${slug}`,
  ctaLabel: "View", ctaLabelBn: "View", demoUrl: null, highlighted: false, sortOrder: 0 });
const setA = [mk("1", "elite", "Starter", 1000, "SUBSCRIPTION"),
  mk("2", "school", "Start", 1000, "SUBSCRIPTION"),
  mk("3", "elite", "Basic", 30000, "ONE_TIME")];
const order1 = MS.orderAdvisorCards(setA).map((c) => c.id).join(",");
const order2 = MS.orderAdvisorCards([...setA].reverse()).map((c) => c.id).join(",");
ok(order1 === order2, "card order independent of input/DB order: " + order1 + " vs " + order2);
const mixed = MS.advisorFallback({ topic: "pricing", script: "en",
  message: "packages", entityName: "Elite Store",
  entityCard: { ...mk("p", "elite", "Elite Store", 1000, "SUBSCRIPTION"),
    type: "product", demoUrl: "https://elite.example.com" },
  cards: [...setA,
    { ...mk("p", "elite", "Elite Store", 1000, "SUBSCRIPTION"), type: "product",
      demoUrl: "https://elite.example.com" }] });
ok(mixed.includes("See packages: https://webcraft.com.bd/packages/elite.")
  && !mixed.includes("packages/school"),
  "mixed list: see-packages link is the entity's only:\n" + mixed);
ok(/School|school/.test(mixed) === false || mixed.includes("— Start"),
  "multi-product packages qualified by product:\n" + mixed);

console.log(`transcript-consistency: ${n} assertions passed`);
server.close(); mock.close();
process.exit(0);
