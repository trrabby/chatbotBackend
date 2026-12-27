// School/no-memory fallback + memory-add audit (27 Dec 2026, no licence
// keys). Exact transcript prompts per business type with NO memory and
// NO AI: honest no-memory + own topics + lead/contact route, never
// Elite/WebCraft products/packages outside the agency client. Then
// memory added every way (manual/document/website/unified route,
// portal + owner) and the same questions answer from it.
// Run AFTER `npx tsc`: node tests/school-memory-fallback.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-school-memory",
  MEMORY_WEBSITE_ALLOW_PRIVATE: "true", MIRROR_ALLOW_PRIVATE_URLS: "true",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.AI_API_KEY;

/* mock school backend (unified route) + website pages */
let botCalls = 0;
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/api/bot/public/all") {
    botCalls++;
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ success: true, data: {
      school: { name: "Green Valley School", phone: "01711111111", email: "office@greenvalley.example.com", address: "Dhaka" },
      circulars: [{ title: "Admission circular 2027", body: "Admission for 2027 is open until 15 January 2027. Apply at the school office." }],
      notices: [{ title: "Winter vacation notice", body: "The school will remain closed from 25 December to 2 January for winter vacation." }],
      fees: { structures: [{ feeHead: "Monthly tuition", amount: 2500, className: "Class 6", frequency: "monthly" }] },
      classes: { classes: [{ name: "Class 6", section: "A" }, { name: "Class 7", section: "B" }] },
      contact: { phone: "01711111111", email: "office@greenvalley.example.com" },
    } }));
  }
  res.setHeader("content-type", "text/html");
  if (u.pathname === "/contact") return res.end("<html><head><title>Contact Green Valley School</title></head><body><h1>Contact</h1><p>School office phone 01711111111, email office@greenvalley.example.com, open Sunday to Thursday 8am to 4pm.</p></body></html>");
  if (u.pathname === "/robots.txt") { res.setHeader("content-type", "text/plain"); return res.end("User-agent: *\nAllow: /\n"); }
  return res.end("<html><head><title>Green Valley School</title></head><body><h1>Green Valley School</h1><p>Admission, fees, notices and classes information is available from the school office.</p><a href=\"/contact\">Contact</a></body></html>");
}).listen(0, "127.0.0.1");
await new Promise((r) => mock.on("listening", r));
const MOCK = `http://127.0.0.1:${mock.address().port}`;

/* fake prisma (house pattern, extended operators) */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === "OR") return v.some((w) => match(row, w));
    if (k.includes("_") && v && typeof v === "object" && !(v instanceof Date) && !("in" in v) && !("gt" in v) && !("startsWith" in v) && !("contains" in v))
      return Object.entries(v).every(([fk, fv]) => row[fk] === fv);
    if (v && typeof v === "object" && "in" in v) return v.in.includes(row[k]);
    if (v && typeof v === "object" && "gt" in v) return row[k] && new Date(row[k]) > new Date(v.gt);
    if (v && typeof v === "object" && "startsWith" in v) return String(row[k] || "").startsWith(v.startsWith);
    if (v && typeof v === "object" && "contains" in v) return String(row[k] || "").toLowerCase().includes(String(v.contains).toLowerCase());
    if (v && typeof v === "object" && !(v instanceof Date)) return false; // relation filters: no match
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
    findMany: async (a = {}) => rows.filter((r) => match(r, a.where)).slice(a.skip || 0, (a.skip || 0) + (a.take || 10000)).map((r) => decorate(r, a)),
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
prisma.knowledgeEntry = delegate("knowledgeEntry", { body: "", language: "auto", visibility: "public", status: "draft", metadata: {}, expiresAt: null, publishedAt: null, sourceName: null, category: null, deletedAt: null, sourceId: null });
prisma.knowledgeChunk = delegate("knowledgeChunk", {});
prisma.channelConfig = delegate("channelConfig", { config: {}, status: "CONNECTED", tokenEncrypted: null });
prisma.lead = delegate("lead", { status: "NEW" });
prisma.unansweredQuestion = delegate("unansweredQuestion", { resolved: false, status: "open", occurrenceCount: 1, deletedAt: null });
prisma.memorySource = delegate("memorySource", { scheduleHours: null, status: "published" });
prisma.memoryRun = delegate("memoryRun", { errors: [] });
prisma.faqEntry = delegate("faqEntry", { status: "candidate", metadata: {} });
prisma.$queryRaw = async () => [{ "?column?": 1 }];

const appMod = await import("../dist/app.js");
const app = appMod.default?.default ?? appMod.default;
const server = http.createServer(app).listen(0, "127.0.0.1");
await new Promise((r) => server.on("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const call = async (method, path, { body, headers = {}, raw } = {}) => {
  const r = await fetch(BASE + path, { method,
    headers: raw ? headers : { "content-type": "application/json", ...headers },
    body: raw || (body ? JSON.stringify(body) : undefined) });
  let j = null; try { j = await r.json(); } catch { /* none */ }
  return { s: r.status, j };
};
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };

let clientSeq = 0;
async function makeClient(name, businessType, domain) {
  const x = await call("POST", "/api/dev/clients", { headers: T, body: {
    name, businessType, mode: "outsider", licenceKey: `wc-schoolmem-${++clientSeq}-key`,
    domain, features: { chatbot: true } } });
  assert.equal(x.s, 201, `create ${name}: ${JSON.stringify(x.j).slice(0, 200)}`);
  stores.clientConfig.find((c) => c.clientKey === x.j.data.clientId)
    .allowedDomains = [domain, "127.0.0.1"];
  return x.j.data;
}
async function portalToken(client, username) {
  let x = await call("POST", `/api/dev/clients/${client.id}/portal-users`, { headers: T,
    body: { username, role: "staff", defaultPassword: "Staff@2026x", name: username } });
  assert.equal(x.s, 201, "portal user " + JSON.stringify(x.j).slice(0, 160));
  x = await call("POST", "/api/portal/login", { body: { username, password: "Staff@2026x" } });
  const h = { authorization: "Bearer " + x.j.data.token };
  await call("POST", "/api/portal/change-password", { headers: h, body: { currentPassword: "Staff@2026x", newPassword: "NewPass@2026x" } });
  x = await call("POST", "/api/portal/login", { body: { username, password: "NewPass@2026x" } });
  return { authorization: "Bearer " + x.j.data.token };
}
let sessSeq = 0;
const chat = async (client, domain, message, sessionId, action) => {
  const x = await call("POST", "/api/chat/message", {
    headers: { "x-chatbot-client-key": client.clientId, origin: `https://${domain}` },
    body: { message, language: "en", sessionId: sessionId || `sm-${++sessSeq}`, ...(action ? { action } : {}) } });
  assert.equal(x.s, 200, `chat ${message}: ${JSON.stringify(x.j).slice(0, 300)}`);
  return x.j.data;
};
const LEAK = /\belite\b|\bwebcraft\b|\bproducts?\b|\bpackages?\b|catalogue|flash sale|coupon|\bcart\b/i;
const noLeak = (d, label) => {
  ok(!LEAK.test(d.reply), `${label}: no Elite/WebCraft/products/packages leak:\n${d.reply}`);
  ok(!(d.cards || []).length && !(d.products || []).length, `${label}: no cards/products`);
};

/* ── 1. school, no memory, no routes: exact transcript ── */
const SCHOOL = await makeClient("Green Valley School", "school", "school.example.com");
for (const [q, topic] of [
  ["Tell me about admission", /admission/],
  ["What are the fees?", /fees/],
  ["What are the latest notices?", /notices/],
  ["Which classes are available?", /classes/],
  ["How can I contact the school?", /contact/],
]) {
  const d = await chat(SCHOOL, "school.example.com", q);
  ok(/not in my memory yet|don't have .* in my memory yet/i.test(d.reply), `${q}: honest no-memory:\n${d.reply}`);
  ok(topic.test(d.reply) && /school office/.test(d.reply), `${q}: school topic + office lead:\n${d.reply}`);
  ok(/name and phone/.test(d.reply), `${q}: lead offer`);
  noLeak(d, q);
}
for (const q of ["Hello", "help", "What can you do?", "Who are you?"]) {
  const d = await chat(SCHOOL, "school.example.com", q);
  ok(/admission/.test(d.reply) && /fees/.test(d.reply) && /notices/.test(d.reply) && /classes/.test(d.reply),
    `${q}: school greeting/help topics:\n${d.reply}`);
  noLeak(d, q);
}
for (const q of ["Show me products", "What packages do you offer?", "What is elite store pricing?"]) {
  const d = await chat(SCHOOL, "school.example.com", q);
  ok(/school/.test(d.reply) && /admission/.test(d.reply), `${q}: redirected to school:\n${d.reply}`);
  noLeak(d, q);
}
/* lead transcript: fallback offer -> yes -> name -> phone -> office */
const leadSess = "sm-lead-1";
let d = await chat(SCHOOL, "school.example.com", "Tell me about admission", leadSess);
d = await chat(SCHOOL, "school.example.com", "yes", leadSess);
ok(/name and phone/.test(d.reply) && /school office/.test(d.reply), "yes -> lead ask (office):\n" + d.reply);
d = await chat(SCHOOL, "school.example.com", "Name: Rahim", leadSess);
ok(/phone number/.test(d.reply) && /school office/.test(d.reply), "name -> phone ask (office):\n" + d.reply);
d = await chat(SCHOOL, "school.example.com", "01712345678", leadSess);
ok(/saved/.test(d.reply) && /school office will contact you/.test(d.reply), "phone -> saved, office contacts:\n" + d.reply);
ok(stores.lead.some((l) => l.clientKey === SCHOOL.clientId && l.phone === "01712345678"
  && /admission/.test(l.productInterest || "")), "lead stored with admission interest");

/* ── 2. apartment / agency / generic / real-estate, no memory ── */
const APT = await makeClient("Lake View Apartment", "apartment", "apt.example.com");
for (const q of ["What is my rent and service charge due?", "I need maintenance help", "What is the latest notice?", "What are the visitor and gate rules?"]) {
  const x = await chat(APT, "apt.example.com", q);
  ok(/memory yet/.test(x.reply) && /manager/.test(x.reply), `${q}: apartment no-memory + manager:\n${x.reply}`);
  noLeak(x, q);
}
d = await chat(APT, "apt.example.com", "Hello");
ok(/rent and service charge/.test(d.reply) && /maintenance/.test(d.reply), "apartment greeting:\n" + d.reply); noLeak(d, "apt hello");

const AGENCY = await makeClient("WebCraft", "webcraft", "agency.example.com");
d = await chat(AGENCY, "agency.example.com", "What products and packages do you offer?");
ok(/memory yet/.test(d.reply) && /products/.test(d.reply) && /packages/.test(d.reply) && /team will contact|leave your name/.test(d.reply),
  "agency no-memory keeps products/packages + team lead:\n" + d.reply);
d = await chat(AGENCY, "agency.example.com", "Hello");
ok(/products/.test(d.reply) && /packages/.test(d.reply), "agency greeting:\n" + d.reply);

const GENERIC = await makeClient("City Services", "generic", "generic.example.com");
d = await chat(GENERIC, "generic.example.com", "What services do you offer and what is the pricing?");
ok(/memory yet|services/.test(d.reply) && !/\belite\b|\bwebcraft\b/i.test(d.reply),
  "generic no-memory services/pricing, no Elite/WebCraft:\n" + d.reply);
d = await chat(GENERIC, "generic.example.com", "help");
ok(/services/.test(d.reply) && /contact/.test(d.reply) && !/\belite\b|\bwebcraft\b/i.test(d.reply),
  "generic help:\n" + d.reply);

const RE = await makeClient("Dhaka Properties", "real-estate", "re.example.com");
d = await chat(RE, "re.example.com", "Show me available properties");
ok(/memory yet/.test(d.reply) && /properties/.test(d.reply) && !/\belite\b|\bwebcraft\b/i.test(d.reply),
  "real-estate no-memory:\n" + d.reply);

/* ── 3. contaminated memory on a school client never leaks ── */
const DIRTY = await makeClient("Dirty School", "school", "dirty.example.com");
r = await call("POST", `/api/dev/memory/clients/${DIRTY.clientId}/entries`, { headers: T, body: {
  title: "Elite Store packages", body: "Elite Store products and packages: Professional package price 40000 taka. WebCraft packages pricing for every shop." } });
ok(r.s === 201 && r.j.data.entry.status === "published", "owner manual defaults published");
d = await chat(DIRTY, "dirty.example.com", "What packages do you offer?");
noLeak(d, "contaminated school packages ask");
ok(/admission/.test(d.reply), "contaminated -> school redirect:\n" + d.reply);

/* ── 4. memory added every way, then the same questions answer ── */
const PT = await portalToken(SCHOOL, "schoolstaff");
r = await call("POST", "/api/portal/knowledge", { headers: PT, body: {
  title: "Admission 2027", body: "Admission for 2027 is open until 15 January 2027. Admission forms are available at the school office." } });
ok(r.s === 201 && r.j.data.entry.status === "published", "portal manual defaults published + indexed");
d = await chat(SCHOOL, "school.example.com", "Tell me about admission");
ok(/15 January 2027/.test(d.reply) && !/memory yet/.test(d.reply), "admission answers from manual memory:\n" + d.reply);
noLeak(d, "admission from memory");

const fd = new FormData();
fd.append("file", new Blob(["School fees: monthly tuition fee is 2500 taka for Class 6. Admission fee is 5000 taka."], { type: "text/plain" }), "fees.txt");
r = await call("POST", "/api/portal/memory/documents", { headers: PT, raw: fd });
ok(r.s === 201 && r.j.data.document.searchable === true, "portal document upload searchable: " + JSON.stringify(r.j).slice(0, 200));
d = await chat(SCHOOL, "school.example.com", "What are the fees?");
ok(/2500/.test(d.reply), "fees answer from document:\n" + d.reply);

const fd2 = new FormData();
fd2.append("file", new Blob(["Latest notice: winter vacation from 25 December to 2 January. Classes resume on 3 January."], { type: "text/plain" }), "notice.txt");
r = await call("POST", `/api/dev/memory/clients/${SCHOOL.clientId}/documents`, { headers: T, raw: fd2 });
ok(r.s === 201, "owner document upload (was missing): " + JSON.stringify(r.j).slice(0, 200));
const ownerDocId = r.j.data.document.id;
r = await call("GET", `/api/dev/memory/clients/${SCHOOL.clientId}/documents`, { headers: T });
ok(r.s === 200 && r.j.data.items.some((x) => x.id === ownerDocId), "owner document list");
r = await call("POST", `/api/dev/memory/clients/${SCHOOL.clientId}/documents/${ownerDocId}/reindex`, { headers: T, body: {} });
ok(r.s === 200 && r.j.data.index.chunks >= 1, "owner document reindex");
d = await chat(SCHOOL, "school.example.com", "What are the latest notices?");
ok(/winter vacation/i.test(d.reply), "notices answer from owner document:\n" + d.reply);
r = await call("DELETE", `/api/dev/memory/clients/${SCHOOL.clientId}/documents/${ownerDocId}`, { headers: T });
ok(r.s === 200 && r.j.data.deleted === true, "owner document delete");

r = await call("POST", `/api/dev/memory/clients/${SCHOOL.clientId}/entries`, { headers: T, body: {
  title: "Classes available", body: "Classes available: Class 6, Class 7, Class 8, Class 9 and Class 10, each with sections A and B." } });
ok(r.s === 201 && r.j.data.entry.status === "published", "owner manual classes published");
d = await chat(SCHOOL, "school.example.com", "Which classes are available?");
ok(/Class 6/.test(d.reply) && /Class 10/.test(d.reply), "classes answer from owner manual:\n" + d.reply);

/* website memory (owner run, urls alias) */
r = await call("POST", `/api/dev/memory/clients/${SCHOOL.clientId}/website/run`, { headers: T, body: { urls: [MOCK + "/contact"] } });
ok(r.s === 201 && r.j.data.run.created >= 1, "owner website run via urls alias: " + JSON.stringify(r.j.data?.run).slice(0, 200));
r = await call("GET", `/api/dev/memory/clients/${SCHOOL.clientId}/website/sources`, { headers: T });
ok(r.s === 200 && r.j.data.total >= 1, "owner website sources list");
r = await call("GET", `/api/dev/memory/clients/${SCHOOL.clientId}/website/runs`, { headers: T });
ok(r.s === 200 && r.j.data.length >= 1, "owner website runs list");
d = await chat(SCHOOL, "school.example.com", "How can I contact the school?");
ok(/01711111111/.test(d.reply), "contact answers from website memory:\n" + d.reply);

/* ── 5. unified route: live pull + explicit sync (portal + owner) ── */
const LIVE = await makeClient("Live School", "school", "live.example.com");
r = await call("POST", `/api/dev/clients/${LIVE.id}/connector-routes/preset`, { headers: T,
  body: { preset: "school", backendBaseUrl: MOCK, websiteUrl: MOCK } });
ok(r.s === 200, "school preset applied: " + JSON.stringify(r.j).slice(0, 160));
const before = botCalls;
d = await chat(LIVE, "live.example.com", "What are the fees?");
ok(botCalls > before, "unified route fetched live for non-shop school");
ok(/2500/.test(d.reply) && !/memory yet/.test(d.reply), "fees answer live from botPublicAll:\n" + d.reply);
noLeak(d, "live fees");
const LPT = await portalToken(LIVE, "livestaff");
r = await call("POST", "/api/portal/memory/sync", { headers: LPT, body: {} });
ok(r.s === 201 && r.j.data.run.created >= 3, "portal explicit sync (no URL): " + JSON.stringify(r.j.data?.run).slice(0, 220));
ok(stores.knowledgeEntry.some((e) => e.clientKey === LIVE.clientId && /Admission circular/.test(e.title)),
  "sync memorised admission circular");
d = await chat(LIVE, "live.example.com", "Tell me about admission");
ok(/15 January 2027/.test(d.reply), "admission answers after sync:\n" + d.reply);
r = await call("POST", `/api/dev/memory/clients/${LIVE.clientId}/sync`, { headers: T, body: {} });
ok(r.s === 201 && r.j.data.run.status !== "failed", "owner explicit sync");
r = await call("POST", "/api/portal/knowledge/website/sync", { headers: LPT, body: {} });
ok(r.s === 201, "portal knowledge website/sync alias");

/* sync with nothing defined / knowledge-only: classified, not silent */
const NONE = await makeClient("No Routes Org", "generic", "none.example.com");
r = await call("POST", `/api/dev/memory/clients/${NONE.clientId}/sync`, { headers: T, body: {} });
ok(r.s === 422 && r.j.code === "MEMORY_ROUTES_NOT_DEFINED", "sync no-routes classified: " + JSON.stringify(r.j).slice(0, 160));
r = await call("POST", `/api/dev/clients/${NONE.id}/connector-routes/preset`, { headers: T, body: { preset: "knowledge-only" } });
ok(r.s === 200, "knowledge-only preset");
r = await call("POST", `/api/dev/memory/clients/${NONE.clientId}/sync`, { headers: T, body: {} });
ok(r.s === 422 && r.j.code === "MEMORY_KNOWLEDGE_ONLY", "sync knowledge-only classified");
d = await chat(NONE, "none.example.com", "What services do you offer?");
ok(!/catalogue|couldn't load/i.test(d.reply) && !/\belite\b|\bwebcraft\b/i.test(d.reply),
  "knowledge-only generic never shop-failure:\n" + d.reply);

/* ── 6. unit: chips + SOP per type ── */
const S = await import("../dist/app/modules/Chat/suggest.js");
ok(S.suggestionsFor({ lang: "en", intent: "unknown", productCount: 0, nonShop: true, businessType: "apartment" })
  .join().includes("Rent"), "apartment chips");
ok(!S.suggestionsFor({ lang: "en", intent: "unknown", productCount: 0, nonShop: true, businessType: "generic" })
  .join().match(/products|Package/i), "generic chips no products/packages");
const SOP = await import("../dist/app/modules/Ai/ai.sop.js");
const schoolSop = SOP.buildSopSystemPrompt({ lang: "en", nonShop: true, businessType: "school" });
ok(/THIS CLIENT IS A SCHOOL/.test(schoolSop) && !/ADVISOR FORMAT/.test(schoolSop), "school SOP, no advisor packages format");
const agencySop = SOP.buildSopSystemPrompt({ lang: "en", nonShop: true, businessType: "webcraft" });
ok(/ADVISOR FORMAT/.test(agencySop), "agency SOP keeps advisor format");

console.log(`school-memory-fallback ${n}/${n}`);
server.close(); mock.close();
process.exit(0);
