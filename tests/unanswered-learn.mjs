// Learning-loop correction (26 Dec 2026, no licence keys): unknown question
// -> unanswered queue -> owner/client answers in dashboard (Save & learn)
// -> approved FAQ + published indexed memory + resolved + audit -> asking
// again (same/similar) uses the stored answer with answering.kind="faq"
// (the saved-FAQ badge). Tenant isolation + viewer/empty-answer refusals.
// Run AFTER `npx tsc`: node tests/unanswered-learn.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-learn",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.AI_API_KEY;
const shop = http.createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url.includes("/site-settings")) return res.end(JSON.stringify({ success: true, data: { contact_email: "shop@example.com" } }));
  if (req.url.includes("/categories")) return res.end(JSON.stringify({ success: true, data: [] }));
  return res.end(JSON.stringify({ success: true, data: [] }));
}).listen(0, "127.0.0.1");
await new Promise((r) => shop.on("listening", r));
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${shop.address().port}/api`;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

/* ── fake prisma (house pattern, same delegate as phase4-portal) ── */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === "OR") return v.some((w) => match(row, w));
    if (k === "AND") return v.every((w) => match(row, w));
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("contains" in v) return String(row[k] ?? "").toLowerCase().includes(String(v.contains).toLowerCase());
      if ("startsWith" in v) return String(row[k] ?? "").startsWith(v.startsWith);
      if ("in" in v) return v.in.includes(row[k]);
      if ("gt" in v) return row[k] && new Date(row[k]) > new Date(v.gt);
      if ("gte" in v) return row[k] && new Date(row[k]) >= new Date(v.gte);
      if ("some" in v) { // relation some: chatSession.messages
        const rel = name === "chatSession" && k === "messages"
          ? (stores.chatMessage || []).filter((m) => m.sessionId === row.id) : [];
        return rel.some((m) => match(m, v.some));
      }
      if (k === "session") { const s = (stores.chatSession || []).find((x) => x.id === row.sessionId); return s && match(s, v); }
      if (k === "entry") { const e = (stores.knowledgeEntry || []).find((x) => x.id === row.entryId); return e && match(e, v); }
      // compound unique key e.g. channel_externalId
      return Object.entries(v).every(([fk, fv]) => row[fk] === fv);
    }
    return v === null ? row[k] === null || row[k] === undefined : row[k] === v;
  });
  const find = (where) => rows.find((r) => match(r, where)) || null;
  const sortRows = (list, orderBy) => {
    if (!orderBy) return list;
    const [field, dir] = Object.entries(orderBy)[0] || [];
    return [...list].sort((a, b) => (String(a[field] ?? "") < String(b[field] ?? "") ? -1 : 1) * (dir === "desc" ? -1 : 1));
  };
  const decorate = (row, a = {}) => {
    const out = { ...row };
    if (a.include?.user) out.user = (stores.portalUser || []).find((u) => u.id === row.userId) || null;
    if (a.include?._count) out._count = {
      chunks: (stores.knowledgeChunk || []).filter((c) => c.entryId === row.id).length,
      messages: (stores.chatMessage || []).filter((m) => m.sessionId === row.id).length,
    };
    if (a.include?.messages) {
      const inc = a.include.messages;
      let msgs = (stores.chatMessage || []).filter((m) => m.sessionId === row.id && match(m, inc.where || {}));
      msgs = sortRows(msgs, inc.orderBy).slice(0, inc.take || 10000);
      out.messages = msgs.map((m) => ({ ...m }));
    }
    if (a.select) return Object.fromEntries(Object.keys(a.select).filter((k) => a.select[k]).map((k) => [k, out[k]]));
    return out;
  };
  return {
    findMany: async (a = {}) => sortRows(rows.filter((r) => match(r, a.where)), a.orderBy)
      .slice(a.skip || 0, (a.skip || 0) + (a.take || 100000)).map((r) => decorate(r, a)),
    findFirst: async (a = {}) => { const r = sortRows(rows.filter((x) => match(x, a.where)), a.orderBy)[0]; return r ? decorate(r, a) : null; },
    findUnique: async (a = {}) => { const r = find(a.where); return r ? decorate(r, a) : null; },
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw Object.assign(new Error("nf " + name), { code: "P2025" }); Object.assign(row, data); row.updatedAt = new Date(); return { ...row }; },
    updateMany: async ({ where, data }) => { let c = 0; for (const r of rows) if (match(r, where)) { Object.assign(r, data); r.updatedAt = new Date(); c++; } return { count: c }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => match(r, where)); return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
    groupBy: async ({ by, where }) => { const m = new Map(); for (const r of rows.filter((x) => match(x, where))) m.set(r[by[0]], (m.get(r[by[0]]) || 0) + 1); return [...m].map(([k, c]) => ({ [by[0]]: k, _count: { _all: c } })); },
    upsert: async ({ where, create, update }) => { const r = find(where); if (r) { Object.assign(r, update); r.updatedAt = new Date(); return { ...r }; } const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...create }; rows.push(row); return { ...row }; },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "TRIAL", allowedDomains: [], deletedAt: null });
prisma.portalUser = delegate("portalUser", { role: "viewer", status: "invited", mustChangePassword: false });
prisma.portalSession = delegate("portalSession");
prisma.auditLog = delegate("auditLog");
prisma.chatSession = delegate("chatSession", { channel: "web", status: "active", deletedAt: null });
prisma.chatMessage = delegate("chatMessage", { deletedAt: null });
prisma.chatbotSetting = delegate("chatbotSetting");
prisma.knowledgeEntry = delegate("knowledgeEntry", { body: "", language: "auto", visibility: "public", status: "draft", metadata: {}, category: null, deletedAt: null, sourceId: null });
prisma.knowledgeChunk = delegate("knowledgeChunk", {});
prisma.channelConfig = delegate("channelConfig", { config: {}, status: "DISCONNECTED", tokenEncrypted: null, lastError: null, lastCheckedAt: null });
prisma.lead = delegate("lead", { status: "NEW", name: "", phone: "", email: "", channel: "web", optIn: true, deletedAt: null, assignedTo: null, note: null });
prisma.unansweredQuestion = delegate("unansweredQuestion", { resolved: false, status: "open", occurrenceCount: 1, deletedAt: null });
prisma.faqEntry = delegate("faqEntry", { status: "candidate", language: "auto", source: "manual", metadata: {}, deletedAt: null, repeatCount: 0, positiveFeedback: 0, negativeFeedback: 0, sources: [] });
prisma.answerLearningLog = delegate("answerLearningLog", { metadata: {}, sources: [], queries: [] });
prisma.synonymEntry = delegate("synonymEntry", { status: "approved", metadata: {}, deletedAt: null });
prisma.memorySource = delegate("memorySource", { type: "website", config: {}, status: "active", deletedAt: null });
prisma.memoryRun = delegate("memoryRun", { status: "queued", pagesFetched: 0, skipped: 0, createdCount: 0, updatedCount: 0, unchangedCount: 0, errors: [] });
prisma.ssoNonce = delegate("ssoNonce");
prisma.$queryRaw = async () => [{ "?column?": 1 }];

const appMod = await import("../dist/app.js");
const app = appMod.default?.default ?? appMod.default;
const server = http.createServer(app).listen(0, "127.0.0.1");
await new Promise((r) => server.on("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const call = async (method, path, { body, headers = {} } = {}) => {
  const r = await fetch(BASE + path, { method,
    headers: { "content-type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch { /* none */ }
  return { s: r.status, j, text };
};

/* owner + two clients (tenant isolation) + portal staff/viewer */
let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Learn Shop", businessType: "ecommerce", mode: "outsider", licenceKey: "wc-learn-key-123",
  domain: "shop.learn.example.com", features: { chatbot: true },
} });
ok(r.s === 201, "create client A: " + JSON.stringify(r.j).slice(0, 200));
const A = r.j.data; const CK = A.clientId;
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Learn Other", mode: "outsider", licenceKey: "wc-learn-key-456",
  domain: "other.learn.example.com", features: { chatbot: true },
} });
ok(r.s === 201, "create client B");
const B = r.j.data;

async function portalToken(client, username, role) {
  let x = await call("POST", `/api/dev/clients/${client.id}/portal-users`, { headers: T,
    body: { username, role, defaultPassword: "Staff@2026x", name: username } });
  assert.equal(x.s, 201, "portal user " + username + " " + JSON.stringify(x.j).slice(0, 160));
  x = await call("POST", "/api/portal/login", { body: { username, password: "Staff@2026x" } });
  const h = { authorization: "Bearer " + x.j.data.token };
  await call("POST", "/api/portal/change-password", { headers: h, body: { currentPassword: "Staff@2026x", newPassword: "NewPass@2026x" } });
  x = await call("POST", "/api/portal/login", { body: { username, password: "NewPass@2026x" } });
  return { authorization: "Bearer " + x.j.data.token };
}
const PT = await portalToken(A, "learnstaff", "staff");
const VT = await portalToken(A, "learnviewer", "viewer");
const BT = await portalToken(B, "learnother", "staff");

let sessSeq = 0;
const chat = async (message) => {
  const x = await call("POST", "/api/chat/message", {
    headers: { "x-chatbot-client-key": CK, origin: "https://shop.learn.example.com" },
    body: { message, language: "en", sessionId: `learn-${++sessSeq}` },
  });
  assert.equal(x.s, 200, `chat 200 for ${message}: ${JSON.stringify(x.j).slice(0, 300)}`);
  return x.j.data;
};

/* 1. ask unknown -> queued as unanswered, no saved-FAQ answer */
const Q1 = "Do you sell spare batteries for the X200 drone?";
const ANSWER = "Yes, spare batteries for the X200 drone can be ordered from us; each battery gives about 25 minutes of flight time.";
let d = await chat(Q1);
ok(d.answering?.kind !== "faq" && !d.reply.includes("25 minutes of flight"),
  "unknown question not answered from FAQ first time: " + JSON.stringify(d).slice(0, 240));
r = await call("GET", "/api/portal/inbox?tab=unanswered&status=open", { headers: PT });
ok(r.s === 200 && r.j.data.counts.unanswered >= 1, "unanswered queue has the unknown question");
const queued = r.j.data.items.find((i) => i.question === Q1);
ok(!!queued && queued.resolved === false && queued.status === "open",
  "queued row open: " + JSON.stringify(r.j.data.items).slice(0, 240));
const qid = queued.id;

/* refusals: viewer, empty answer, foreign tenant */
r = await call("POST", `/api/portal/unanswered/${qid}/answer`, { headers: VT, body: { answer: ANSWER } });
ok(r.s === 403, "viewer cannot answer-and-learn");
r = await call("POST", `/api/portal/unanswered/${qid}/answer`, { headers: PT, body: { answer: "  " } });
ok(r.s === 400 && r.j.code === "UNANSWERED_ANSWER_REQUIRED" && r.j.messageBn,
  "empty answer refused classified BN: " + JSON.stringify(r.j).slice(0, 200));
r = await call("POST", `/api/portal/unanswered/${qid}/answer`, { headers: BT, body: { answer: ANSWER } });
ok(r.s === 404 && r.j.code === "UNANSWERED_NOT_FOUND", "foreign tenant answer 404 (isolation)");
ok(stores.faqEntry.filter((f) => f.clientKey === B.clientId).length === 0, "nothing learned for foreign tenant");

/* 2. client answers in dashboard -> approved FAQ + published indexed memory */
r = await call("POST", `/api/portal/unanswered/${qid}/answer`, { headers: PT, body: { answer: ANSWER } });
ok(r.s === 201 && r.j.data.learned === true && r.j.data.faq.status === "approved"
  && r.j.data.faq.answer === ANSWER && r.j.data.faq.approvedBy,
  "answer-and-learn creates APPROVED faq immediately: " + JSON.stringify(r.j).slice(0, 300));
ok(r.j.data.memory?.status === "published" && r.j.data.memory?.indexed === true
  && r.j.data.index?.chunks >= 1, "memory entry published + chunks indexed");
ok(r.j.data.unanswered.resolved === true && r.j.data.unanswered.status === "resolved"
  && r.j.data.unanswered.resolvedBy, "queue row resolved with resolver");
const faqId = r.j.data.faq.id; const memId = r.j.data.memory.id;
ok(stores.knowledgeChunk.some((c) => c.entryId === memId && c.clientKey === CK && c.text.includes("X200 drone")),
  "chunk rows stored for the learned memory entry");
r = await call("GET", "/api/portal/inbox?tab=unanswered&status=open", { headers: PT });
ok(!r.j.data.items.some((i) => i.id === qid), "answered question leaves the open queue");

/* 3. ask again similar -> stored answer used, saved-FAQ badge kind */
d = await chat("Spare batteries for the X200 drone — do you sell them?");
ok(d.reply === ANSWER && d.answering?.kind === "faq" && d.faqEntryId === faqId,
  "similar question answered from saved FAQ (badge kind=faq): " + JSON.stringify(d).slice(0, 300));
d = await chat(Q1);
ok(d.reply === ANSWER && d.answering?.kind === "faq", "exact question answered from saved FAQ");

/* 4. owner door: queue list + answer a second question, tenant-scoped */
stores.unansweredQuestion.push({ id: "unans-owner-1", clientKey: CK, sessionId: null,
  question: "Can I pay by bank transfer for bulk orders?", intent: null,
  resolved: false, status: "open", occurrenceCount: 3, deletedAt: null,
  createdAt: new Date(), updatedAt: new Date() });
r = await call("GET", `/api/dev/clients/${A.id}/unanswered?status=open`, { headers: T });
ok(r.s === 200 && r.j.data.items.some((i) => i.id === "unans-owner-1") && r.j.data.counts.open >= 1,
  "owner unanswered queue list");
r = await call("GET", `/api/dev/clients/${B.id}/unanswered?status=open`, { headers: T });
ok(r.s === 200 && !r.j.data.items.some((i) => i.id === "unans-owner-1"), "owner queue tenant-scoped");
const ANSWER2 = "Yes, bank transfer is accepted for bulk orders — we share the bank details after you confirm the order.";
r = await call("POST", `/api/dev/clients/${A.id}/unanswered/unans-owner-1/answer`,
  { headers: T, body: { answer: ANSWER2 } });
ok((r.s === 201 || r.s === 200) /* owner phase5Wrap = 200 */ && r.j.data.faq.status === "approved" && r.j.data.unanswered.resolved === true,
  "owner answer-and-learn s=" + r.s + " created=" + r.j.data.created + ": " + JSON.stringify(r.j).slice(0, 240));
d = await chat("Can I pay by bank transfer for bulk orders?");
ok(d.reply === ANSWER2 && d.answering?.kind === "faq", "owner-taught answer used next time");

/* 5. re-answering updates in place (no duplicate FAQ/memory) */
const faqCount = stores.faqEntry.filter((f) => f.clientKey === CK).length;
const memCount = stores.knowledgeEntry.filter((e) => e.clientKey === CK).length;
const ANSWER1B = "Yes, X200 drone spare batteries can be ordered from us, and each one gives about 30 minutes of flight time.";
r = await call("POST", `/api/portal/unanswered/${qid}/answer`, { headers: PT, body: { answer: ANSWER1B } });
ok(r.s === 200 && r.j.data.created === false && r.j.data.faq.id === faqId && r.j.data.memory.id === memId,
  "re-answer updates same FAQ + memory");
ok(stores.faqEntry.filter((f) => f.clientKey === CK).length === faqCount
  && stores.knowledgeEntry.filter((e) => e.clientKey === CK).length === memCount,
  "no duplicate FAQ/memory rows on re-teach");
d = await chat(Q1);
ok(d.reply === ANSWER1B && d.answering?.kind === "faq", "re-taught answer is the one used");

/* audit trail for both doors */
const actions = stores.auditLog.map((a) => a.action);
ok(actions.includes("portal.unanswered.answer-learn") && actions.includes("owner.unanswered.answer-learn"),
  "audit rows for portal + owner answer-learn: " + actions.join(","));

server.close();
console.log(`unanswered-learn: ${n} checks passed`);
process.exit(0);
