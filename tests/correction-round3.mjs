// Correction round 3 (26 Dec 2026, no licence keys):
//  1. Advisor tone: mirror/product replies are formal like ChatGPT —
//     warm intro (product + problem it solves) -> packages concise,
//     grouped monthly vs one-time (same package both ways != pay both)
//     -> recommendation + one next question. No "Here is X and its
//     packages:" list dump. Exact prompt + BN + Banglish language match.
//  2. Public home stats: genuine zeros returned available:true (not
//     hidden/decorated), soft-deleted rows excluded, one failing count
//     nulls only itself (never zeroes all), failures never cached.
//  3. Owner client FAQs unanswered queue: DELETE endpoint (tenant
//     scoped, soft delete, audit) + list ?view=tree / ?questionOnly=1.
// NO AI (AI_API_KEY deleted) so the grounded advisor fallback is what
// ships when no AI composes; the AI prompt carries the same format.
// Run AFTER `npx tsc`: npm run test:correction3
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-correction3",
  MEMORY_WEBSITE_ALLOW_PRIVATE: "true", MIRROR_ALLOW_PRIVATE_URLS: "true",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.AI_API_KEY;

const productsPayload = { success: true, data: [
  { id: 3, slug: "school-management", name: "School Management App", nameBn: "স্কুল ম্যানেজমেন্ট অ্যাপ",
    tagline: "Safe Arrival, attendance and fees for schools",
    taglineBn: "স্কুলের জন্য সেফ অ্যারাইভাল, হাজিরা ও ফি ব্যবস্থাপনা",
    description: "School software. See demo https://schoolos.webcraft.com.bd",
    features: ["Safe Arrival & Pickup Guardian", "Attendance", "Fee collection"],
    featuresBn: ["সেফ অ্যারাইভাল ও পিকআপ গার্ডিয়ান", "হাজিরা", "ফি সংগ্রহ"],
    isPublished: true, sortOrder: 1,
    packages: [
      { id: 31, planType: "SUBSCRIPTION", name: "School Start", price: 700, comparePrice: null,
        features: ["Safe Arrival", "300 students"], featuresBn: ["সেফ অ্যারাইভাল", "৩০০ শিক্ষার্থী"],
        isPublished: true, sortOrder: 1 },
      { id: 32, planType: "ONE_TIME", name: "School Start", price: 30000, comparePrice: 35000,
        features: ["Safe Arrival", "300 students"], featuresBn: ["সেফ অ্যারাইভাল", "৩০০ শিক্ষার্থী"],
        isPublished: true, sortOrder: 2 },
      { id: 33, planType: "SUBSCRIPTION", name: "School Shine", price: 1500, comparePrice: null,
        features: ["Unlimited students", "Payments"], featuresBn: ["সীমাহীন শিক্ষার্থী", "পেমেন্ট"],
        isPublished: true, sortOrder: 3 },
      { id: 34, planType: "ONE_TIME", name: "School Shine", price: 40000, comparePrice: null,
        features: ["Unlimited students", "Payments"], featuresBn: ["সীমাহীন শিক্ষার্থী", "পেমেন্ট"],
        isPublished: true, sortOrder: 4 } ] },
  { id: 2, slug: "ai-chatbot", name: "AI Chatbot", nameBn: "AI চ্যাটবট",
    tagline: "Answers customers 24/7", description: "Chatbot platform",
    isPublished: true, sortOrder: 2,
    packages: [{ id: 21, planType: "SUBSCRIPTION", name: "Chatbot Starter", price: 500,
      comparePrice: null, features: ["24/7 answers"], isPublished: true, sortOrder: 1 }] },
] };
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  res.setHeader("content-type", "application/json");
  const send = (obj) => res.end(JSON.stringify(obj));
  if (u.pathname.endsWith("/cms/products/public")) return send(productsPayload);
  if (u.pathname.endsWith("/site-settings/public")) return send({ success: true, data: { values: {
    site_name: "WebCraft", about_text: "WebCraft builds custom software for Bangladeshi businesses.",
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
    body: { message, language: "bn", sessionId: `corr3-${++sessSeq}` },
  });
  assert.equal(r.s, 200, `chat 200 for ${message}: ${JSON.stringify(r.j).slice(0, 300)}`);
  return r.j.data;
};
const BN_SCRIPT = /[\u0980-\u09FF]{4,}/;
const HARSH = /^\s*Here (is|are)\b|and its packages\s*:/im;

/* ── 2. stats: genuine zeros are real, available, not hidden ── */
let r = await call("GET", "/api/public/stats");
ok(r.s === 200 && r.j.data.available === true, "empty DB stats available:true: " + JSON.stringify(r.j.data));
ok(r.j.data.clients === 0 && r.j.data.businesses === 0 && r.j.data.conversations === 0
  && r.j.data.messagesAnswered === 0 && r.j.data.portalUsers === 0,
  "genuine zeros returned as 0 (incl. businesses alias): " + JSON.stringify(r.j.data));

/* seed own client + mirror */
r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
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

/* ── 1. exact prompt: advisor tone, English ── */
let d = await chat("hi, what do you know about school management app");
ok(d.replyScript === "en" && d.language === "en", "exact prompt: English reply, got " + d.replyScript);
ok(!BN_SCRIPT.test(d.reply.replace(/\u09f3[\u09e6-\u09ef,]+/g, "")), "exact prompt: no Bangla script: " + d.reply.slice(0, 160));
ok(!HARSH.test(d.reply), "exact prompt: no harsh list dump: " + d.reply.slice(0, 200));
ok(/^Hello! Glad you asked about School Management App\./.test(d.reply),
  "warm greeting + intro: " + d.reply.slice(0, 200));
ok(/Safe Arrival, attendance and fees/.test(d.reply), "intro says problem it solves (mirrored tagline)");
ok(/Monthly packages:/.test(d.reply) && /One-time packages:/.test(d.reply),
  "packages grouped monthly vs one-time:\n" + d.reply);
ok(d.reply.includes("\u09f3700/month") && d.reply.includes("\u09f330,000 one-time")
  && d.reply.includes("\u09f31,500/month") && d.reply.includes("\u09f340,000 one-time"),
  "accurate prices retained:\n" + d.reply);
ok(/two ways to pay/.test(d.reply) && /never both/.test(d.reply),
  "same package both ways clarified (no double-pay confusion)");
ok(/My suggestion: start with/.test(d.reply) && /\?\s*$/.test(d.reply.trim()),
  "recommendation + next question close: " + d.reply.slice(-260));
ok(/https?:\/\/\S+/.test(d.reply) && d.reply.includes("schoolos.webcraft.com.bd"),
  "links + demo retained");
ok(d.cards.every((c) => (c.productSlug || c.slug) === "school-management"),
  "cards (if any) are school only, no duplicate beside text: " + d.cards.map((c) => c.slug).join(","));
ok(d.cards.length <= 1 && d.cards.every((c) => c.type !== "package"),
  "packages text summary only, at most one product card: " + JSON.stringify(d.cards.map((c) => c.type)));
ok(/See packages:/.test(d.reply) && /find your best pick/i.test(d.reply),
  "conclude see packages + find best pick:\n" + d.reply);

/* BN + Banglish language match, same advisor shape */
d = await chat("স্কুল ম্যানেজমেন্ট অ্যাপ সম্পর্কে জানতে চাই");
ok(d.replyScript === "bn", "BN prompt: bn script, got " + d.replyScript);
ok(!HARSH.test(d.reply) && /মাসিক প্যাকেজ:/.test(d.reply) && /এককালীন প্যাকেজ:/.test(d.reply),
  "BN grouped packages:\n" + d.reply);
ok(/দুটোই নয়/.test(d.reply) && /আমার পরামর্শ:/.test(d.reply), "BN clarification + recommendation");
ok(d.reply.includes("\u09f3\u09ed\u09e6\u09e6/মাস"), "BN price in Bangla digits: " + d.reply.slice(0, 300));
d = await chat("school management app somporke jante chai");
ok(d.replyScript === "banglish" && !BN_SCRIPT.test(d.reply),
  "Banglish prompt: Roman Bangla, got " + d.replyScript + ": " + d.reply.slice(0, 160));
ok(/Masik package:/.test(d.reply) && /Ekkalin package:/.test(d.reply)
  && /dutoi noy/.test(d.reply) && /Amar poramorsho:/.test(d.reply),
  "Banglish grouped + clarified + recommendation:\n" + d.reply);
ok(d.reply.includes("\u09f3700/mash") && d.reply.includes("\u09f330,000 ekkalin"),
  "Banglish prices retained");
d = await chat("What is the pricing of your packages?");
ok(!HARSH.test(d.reply) && /let me walk you through/i.test(d.reply) && /My suggestion:/.test(d.reply),
  "generic pricing advisor tone: " + d.reply.slice(0, 200));

/* AI prompt carries the same advisor format (locked answering intact) */
const SOP = await import("../dist/app/modules/Ai/ai.sop.js");
const prompt = SOP.buildSopSystemPrompt({ lang: "en", nonShop: true, facts: "x" });
ok(/ADVISOR FORMAT/.test(prompt) && /never both|two ways to pay/.test(prompt)
  && /Here is X and its packages/.test(prompt), "SOP non-shop advisor format present");

/* ── 2. stats: live counts, soft-deleted excluded, failure isolation ── */
const statsMod = await import("../dist/app/modules/Public/public.stats.js");
stores.portalUser.push({ id: "pu-active", clientKey: OWN, email: "a@example.com", role: "staff",
  status: "active", deletedAt: null, createdAt: new Date(), updatedAt: new Date() });
statsMod.clearPublicStatsCache();
r = await call("GET", "/api/public/stats");
const live = r.j.data;
ok(live.available === true && live.clients >= 1 && live.businesses === live.clients
  && live.conversations >= 1 && live.messagesAnswered >= 1 && live.portalUsers >= 1,
  "live counts after chats: " + JSON.stringify(live));
stores.clientConfig.push({ id: "dead-client", clientKey: "dead", deletedAt: new Date(), features: {}, config: {}, allowedDomains: [] });
stores.chatSession.push({ id: "dead-session", clientKey: OWN, deletedAt: new Date() });
stores.chatMessage.push({ id: "dead-msg", sessionId: "dead-session", role: "assistant", content: "x", deletedAt: new Date() });
stores.portalUser.push({ id: "pu-dead", clientKey: OWN, email: "d@example.com", role: "staff",
  status: "active", deletedAt: new Date(), createdAt: new Date(), updatedAt: new Date() });
statsMod.clearPublicStatsCache();
r = await call("GET", "/api/public/stats");
ok(r.j.data.clients === live.clients && r.j.data.conversations === live.conversations
  && r.j.data.messagesAnswered === live.messagesAnswered && r.j.data.portalUsers === live.portalUsers,
  "soft-deleted rows excluded: " + JSON.stringify(r.j.data) + " vs " + JSON.stringify(live));
const realCount = prisma.portalUser.count;
prisma.portalUser.count = async () => { throw new Error("delegate lag"); };
statsMod.clearPublicStatsCache();
r = await call("GET", "/api/public/stats");
ok(r.j.data.available === false && r.j.data.portalUsers === null
  && r.j.data.clients === live.clients && r.j.data.messagesAnswered === live.messagesAnswered,
  "one failing count nulls only itself, others stay real: " + JSON.stringify(r.j.data));
ok(/no-store/.test(r.h.get("cache-control") || ""), "unavailable stats not HTTP-cached");
prisma.portalUser.count = realCount;
r = await call("GET", "/api/public/stats");
ok(r.j.data.available === true && r.j.data.portalUsers === live.portalUsers,
  "failure payload was not cached; recovery is immediate");

/* ── 3. unanswered queue: tree/question-only list + DELETE ── */
const mkQ = (id, clientKey, question, intent) => stores.unansweredQuestion.push({
  id, clientKey, sessionId: null, question, intent, resolved: false, status: "open",
  occurrenceCount: 2, deletedAt: null, createdAt: new Date(), updatedAt: new Date() });
mkQ("uq-1", OWN, "Do you offer instalments?", "pricing");
mkQ("uq-2", OWN, "Is there a trial?", "pricing");
mkQ("uq-3", OWN, "Where is your office?", "contact");
mkQ("uq-foreign", "other-client", "Foreign question?", "pricing");
r = await call("GET", `/api/dev/clients/${OWN_ID}/unanswered?status=open&view=tree&questionOnly=1`, { headers: T });
ok(r.s === 200 && Array.isArray(r.j.data.tree), "owner list view=tree");
const openNode = r.j.data.tree.find((t) => t.key === "open");
ok(openNode && openNode.count === 3, "tree open count tenant-scoped: " + JSON.stringify(r.j.data.tree).slice(0, 240));
const pricingNode = openNode.children.find((c) => c.label === "pricing");
ok(pricingNode && pricingNode.count === 2 && pricingNode.children.every((c) => c.question && !("clientKey" in c) && !("sessionId" in c)),
  "tree intent group + question-only children");
ok(r.j.data.items.length === 3 && r.j.data.items.every((i) => i.question && !("clientKey" in i)),
  "questionOnly items are slim");
r = await call("GET", `/api/dev/clients/${OWN_ID}/unanswered?status=open`, { headers: T });
ok(r.j.data.items.some((i) => i.id === "uq-1" && i.clientKey === OWN) && !("tree" in r.j.data),
  "default list shape unchanged");
r = await call("DELETE", `/api/dev/clients/${OWN_ID}/unanswered/uq-foreign`, { headers: T });
ok(r.s === 404 && r.j.code === "UNANSWERED_NOT_FOUND", "foreign tenant delete 404: " + JSON.stringify(r.j).slice(0, 160));
ok(!stores.unansweredQuestion.find((q) => q.id === "uq-foreign").deletedAt, "foreign row untouched");
r = await call("DELETE", `/api/dev/clients/${OWN_ID}/unanswered/uq-1`, { headers: T });
ok(r.s === 200 && r.j.data.deleted === true && r.j.data.id === "uq-1",
  "owner delete succeeds: " + JSON.stringify(r.j).slice(0, 160));
ok(!!stores.unansweredQuestion.find((q) => q.id === "uq-1").deletedAt, "soft-deleted (row kept)");
r = await call("GET", `/api/dev/clients/${OWN_ID}/unanswered?status=all`, { headers: T });
ok(!r.j.data.items.some((i) => i.id === "uq-1") && r.j.data.counts.open === 2,
  "deleted row leaves list + counts");
r = await call("DELETE", `/api/dev/clients/${OWN_ID}/unanswered/uq-1`, { headers: T });
ok(r.s === 404, "re-delete is 404");
await new Promise((res) => setTimeout(res, 30)); // audit is fire-and-forget
ok(stores.auditLog.some((a) => a.action === "owner.unanswered.delete" && a.entityId === "uq-1" && a.clientKey === OWN),
  "delete audited: " + stores.auditLog.map((a) => a.action).join(","));

console.log(`correction3-advisor-stats-unanswered: ${n} assertions passed`);
server.close(); mock.close();
process.exit(0);
