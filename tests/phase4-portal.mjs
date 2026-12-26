// Phase 4 backend (26 Dec 2026): portal inbox tabs + lead detail/patch/export
// + conversation thread + unanswered->FAQ candidate, portal channel
// connect/disconnect/test (mock Graph, encrypted tokens, masked ids, no
// secrets returned, feature gates), memory document upload/list/delete/
// reindex + website sources with progress, backend pagination totals >500,
// canonical install snippet on dashboard/install + owner payloads.
// Run AFTER `npx tsc`: node tests/phase4-portal.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-phase4",
  FB_WEBHOOK_VERIFY_TOKEN: "fb-verify-test", WHATSAPP_VERIFY_TOKEN: "wa-verify-test",
  MEMORY_WEBSITE_ALLOW_PRIVATE: "true",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.CHANNEL_ENCRYPTION_KEY;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

/* ── mock Meta Graph ── */
const graphHits = [];
const graph = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const auth = String(req.headers.authorization || "");
  graphHits.push(`${req.method} ${u.pathname}`);
  res.setHeader("content-type", "application/json");
  if (auth.includes("bad-token")) { res.statusCode = 401; return res.end(JSON.stringify({ error: { message: "Invalid OAuth access token", code: 190 } })); }
  if (u.pathname.endsWith("/subscribed_apps")) return res.end(JSON.stringify({ success: true }));
  if (u.pathname.endsWith("/me")) return res.end(JSON.stringify({ id: "1234567890", name: "Phase4 Page" }));
  if (u.pathname.endsWith("/9876543210"))
    return res.end(JSON.stringify({ display_phone_number: "+880 1712-345678", verified_name: "Phase4 Shop", quality_rating: "GREEN" }));
  res.statusCode = 404; res.end(JSON.stringify({ error: { message: "Unknown path", code: 100 } }));
});
await new Promise((r) => graph.listen(0, "127.0.0.1", r));
process.env.FB_GRAPH_BASE_URL = `http://127.0.0.1:${graph.address().port}/v21.0`;

/* ── local website for crawl ── */
const site = http.createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  if (req.url === "/robots.txt") { res.setHeader("content-type", "text/plain"); return res.end("User-agent: *\nAllow: /\n"); }
  if (req.url === "/sitemap.xml") { res.setHeader("content-type", "application/xml"); return res.end(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`); }
  res.end(`<html><head><title>Phase4 Delivery</title></head><body><h1>Delivery</h1>
    <p>Phase4 quokka delivery takes two days inside Dhaka and three days outside Dhaka for every order placed before noon.</p>
    </body></html>`);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const SITE = `http://127.0.0.1:${site.address().port}`;

/* ── fake prisma (house pattern, extended matchers) ── */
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
prisma.memorySource = delegate("memorySource", { type: "website", config: {}, status: "active", deletedAt: null });
prisma.memoryRun = delegate("memoryRun", { status: "queued", pagesFetched: 0, skipped: 0, createdCount: 0, updatedCount: 0, unchangedCount: 0, errors: [] });
prisma.ssoNonce = delegate("ssoNonce");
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
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch { /* csv */ }
  return { s: r.status, j, text, headers: r.headers };
};

/* owner creates two clients (tenant isolation), portal staff for client A */
let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Phase4 Shop", businessType: "ecommerce", mode: "outsider", licenceKey: "wc-phase4-key-123",
  domain: "shop.phase4.example.com", features: { chatbot: true, chatbotMessenger: true, whatsappChannel: true },
} });
ok(r.s === 201, "create client A: " + JSON.stringify(r.j).slice(0, 200));
const A = r.j.data; const CK = A.clientId;
stores.clientConfig.find((c) => c.clientKey === CK).allowedDomains = ["shop.phase4.example.com", "127.0.0.1"]; // local crawl target
ok(A.installSnippet?.includes(`data-chatbot-key="${CK}"`) && A.installSnippet?.includes(`data-api-url="https://chatbotapi.example.com/api"`),
  "owner create payload canonical snippet: " + A.installSnippet);
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Phase4 Other", mode: "outsider", licenceKey: "wc-phase4-key-456",
  domain: "other.phase4.example.com", features: { chatbot: true },
} });
ok(r.s === 201, "create client B (no channel features)");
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
const PT = await portalToken(A, "phase4staff", "staff");
const VT = await portalToken(A, "phase4viewer", "viewer");
const BT = await portalToken(B, "phase4other", "staff");

/* seed inbox data directly (tenant A + one foreign lead) */
const seedLead = (clientKey, name, extra = {}) => stores.lead.push({
  id: "lead-" + seq++, clientKey, name, phone: "01712345678", email: name.toLowerCase() + "@x.com",
  channel: "web", source: "widget", productInterest: "quokka shoes", optIn: true, status: "NEW",
  assignedTo: null, note: null, deletedAt: null, createdAt: new Date(), updatedAt: new Date(), ...extra });
seedLead(CK, "Rahim"); seedLead(CK, "Karim", { status: "CONTACTED", productInterest: "sandals" });
seedLead(B.clientId, "Foreign");
const leadId = stores.lead[0].id;
stores.chatSession.push({ id: "sess-1", clientKey: CK, channel: "web", visitorId: "vis-1", status: "active", deletedAt: null, createdAt: new Date(), updatedAt: new Date() });
stores.chatMessage.push(
  { id: "msg-2", sessionId: "sess-1", role: "assistant", content: "Quokka shoes are in stock.", intent: null, deletedAt: null, createdAt: new Date(Date.now() + 1000) },
  { id: "msg-1", sessionId: "sess-1", role: "user", content: "Do you have quokka shoes?", intent: null, deletedAt: null, createdAt: new Date() });
stores.unansweredQuestion.push({ id: "unans-1", clientKey: CK, sessionId: "sess-1", question: "Do you deliver to Sylhet on Friday?",
  intent: null, resolved: false, status: "open", occurrenceCount: 2, deletedAt: null, createdAt: new Date(), updatedAt: new Date() });

/* ── inbox ── */
r = await call("GET", "/api/portal/inbox?tab=leads&page=1&pageSize=1", { headers: PT });
ok(r.s === 200 && r.j.data.total === 2 && r.j.data.items.length === 1 && r.j.data.page === 1 && r.j.data.pageSize === 1, "inbox leads paginated");
ok(r.j.data.counts.leads === 2 && r.j.data.counts.conversations === 1 && r.j.data.counts.unanswered === 1, "inbox counts tenant-scoped");
r = await call("GET", "/api/portal/inbox?tab=leads&search=rahim", { headers: PT });
ok(r.j.data.total === 1 && r.j.data.items[0].name === "Rahim", "inbox lead search");
r = await call("GET", "/api/portal/inbox?tab=leads&status=CONTACTED", { headers: PT });
ok(r.j.data.total === 1 && r.j.data.items[0].name === "Karim", "inbox lead status filter");
r = await call("GET", "/api/portal/inbox?tab=leads&status=BOGUS", { headers: PT });
ok(r.s === 400 && r.j.code === "LEAD_STATUS_INVALID" && r.j.messageBn, "inbox bad lead status classified BN");
r = await call("GET", "/api/portal/inbox?tab=nope", { headers: PT });
ok(r.s === 400 && r.j.code === "INBOX_TAB_INVALID" && r.j.messageBn, "inbox bad tab classified");
r = await call("GET", "/api/portal/inbox?tab=conversations&search=quokka", { headers: PT });
ok(r.j.data.total === 1 && r.j.data.items[0].sessionId === "sess-1" && r.j.data.items[0].messageCount === 2, "inbox conversations search in messages");
r = await call("GET", "/api/portal/inbox?tab=unanswered", { headers: PT });
ok(r.j.data.total === 1 && r.j.data.items[0].handled === false, "inbox unanswered tab");
r = await call("GET", "/api/portal/inbox?tab=leads", { headers: BT });
ok(r.j.data.total === 1 && r.j.data.items[0].name === "Foreign", "tenant isolation inbox");

/* lead detail / patch / export */
r = await call("GET", `/api/portal/leads/${leadId}`, { headers: PT });
ok(r.s === 200 && r.j.data.name === "Rahim" && r.j.data.note === null, "lead detail");
r = await call("GET", `/api/portal/leads/${leadId}`, { headers: BT });
ok(r.s === 404 && r.j.code === "LEAD_NOT_FOUND" && r.j.messageBn, "foreign lead 404 classified");
r = await call("PATCH", `/api/portal/leads/${leadId}`, { headers: PT, body: { status: "contacted", assignedTo: "phase4staff", note: "Called, wants size 42" } });
ok(r.s === 200 && r.j.data.status === "CONTACTED" && r.j.data.assignedTo === "phase4staff" && r.j.data.note.includes("size 42") && r.j.data.lastContactedAt, "lead patch status/assign/note");
r = await call("PATCH", `/api/portal/leads/${leadId}`, { headers: PT, body: { status: "MAYBE" } });
ok(r.s === 400 && r.j.code === "LEAD_STATUS_INVALID", "lead patch invalid status");
r = await call("PATCH", `/api/portal/leads/${leadId}`, { headers: VT, body: { status: "CLOSED" } });
ok(r.s === 403, "viewer cannot patch lead");
r = await call("GET", "/api/portal/leads/export.csv", { headers: PT });
ok(r.s === 200 && /text\/csv/.test(r.headers.get("content-type")) && r.text.includes("Rahim") && r.text.includes("Called, wants size 42") && !r.text.includes("Foreign"), "leads CSV tenant-scoped with note");
ok(r.text.split("\r\n")[0].startsWith("id,name,phone,email"), "CSV header");

/* conversation thread chronological */
r = await call("GET", "/api/portal/conversations/sess-1", { headers: PT });
ok(r.s === 200 && r.j.data.sessionId === "sess-1" && r.j.data.messages[0].role === "user" && r.j.data.messages[1].role === "assistant", "thread chronological");
r = await call("GET", "/api/portal/conversations/sess-1", { headers: BT });
ok(r.s === 404 && r.j.code === "CONVERSATION_NOT_FOUND", "foreign conversation 404");

/* unanswered -> FAQ candidate, idempotent, handled */
r = await call("POST", "/api/portal/unanswered/unans-1/faq", { headers: PT, body: { answer: "Yes, Friday delivery to Sylhet is available for orders before noon." } });
ok(r.s === 201 && r.j.data.created === true && r.j.data.faq.status === "candidate" && r.j.data.unanswered.resolved === true, "unanswered->FAQ candidate + handled: " + JSON.stringify(r.j).slice(0, 240));
r = await call("POST", "/api/portal/unanswered/unans-1/faq", { headers: PT, body: {} });
ok(r.s === 200 && r.j.data.created === false, "unanswered->FAQ idempotent");
r = await call("GET", "/api/portal/inbox?tab=unanswered", { headers: PT });
ok(r.j.data.counts.unanswered === 0, "unanswered count drops after handled");

/* ── channels ── */
r = await call("GET", "/api/portal/channels", { headers: PT });
ok(r.s === 200 && r.j.data.facebook.connected === false && r.j.data.whatsapp.connected === false
  && r.j.data.facebook.webhookUrl === "https://chatbotapi.example.com/api/channels/facebook/webhook"
  && r.j.data.facebook.webhookStatus === "configured" && r.j.data.licensed.facebook === true, "channels initial status + webhook");
ok(!JSON.stringify(r.j).includes("tokenEncrypted"), "channels never expose token field");
r = await call("POST", "/api/portal/channels/facebook/connect", { headers: PT, body: { pageId: "1234567890", pageName: "Phase4 Page", pageAccessToken: "good-fb-token-1234567890" } });
ok(r.s === 201 && r.j.data.connected === true && r.j.data.pageIdMasked === "••••7890" && r.j.data.webhookSubscribed === true, "FB connect masked + subscribed: " + JSON.stringify(r.j).slice(0, 240));
ok(!JSON.stringify(r.j).includes("good-fb-token"), "FB connect response has no token");
const fbRow = stores.channelConfig.find((c) => c.channel === "facebook");
ok(fbRow.tokenEncrypted && fbRow.tokenEncrypted.startsWith("v1:") && !fbRow.tokenEncrypted.includes("good-fb-token"), "FB token encrypted at rest");
r = await call("POST", "/api/portal/channels/facebook/test", { headers: PT, body: {} });
ok(r.s === 200 && r.j.data.ok === true && r.j.data.identity.pageName === "Phase4 Page" && r.j.data.lastTest.ok === true, "FB test real Graph identity");
ok(graphHits.some((h) => h.includes("/me")), "FB test hit Graph /me");
r = await call("POST", "/api/portal/channels/whatsapp/connect", { headers: PT, body: { phoneNumberId: "9876543210", displayPhoneNumber: "+8801712345678", accessToken: "good-wa-token-1234567890" } });
ok(r.s === 201 && r.j.data.connected === true && r.j.data.phoneNumberIdMasked === "••••3210" && !JSON.stringify(r.j).includes("good-wa-token"), "WA connect masked, no token");
r = await call("POST", "/api/portal/channels/whatsapp/test", { headers: PT, body: {} });
ok(r.s === 200 && r.j.data.ok === true && r.j.data.identity.verifiedName === "Phase4 Shop" && r.j.data.displayPhoneNumberMasked.includes("••"), "WA test Graph identity masked number");
r = await call("GET", "/api/portal/channels", { headers: PT });
ok(r.j.data.facebook.connected && r.j.data.whatsapp.connected && r.j.data.facebook.lastTestAt && r.j.data.cap.monthlyMessageCap !== undefined, "channels connected status + lastTest + cap");
/* blank-token reconnect keeps the saved token for the SAME Page only
   (frontend reconnect form omits the secret), pageName preserved */
r = await call("POST", "/api/portal/channels/facebook/connect", { headers: PT, body: { pageId: "1234567890" } });
ok(r.s === 201 && r.j.data.connected === true && r.j.data.pageName === "Phase4 Page" && r.j.data.webhookSubscribed === true,
  "FB blank-token reconnect keeps saved token + pageName: " + JSON.stringify(r.j).slice(0, 200));
r = await call("POST", "/api/portal/channels/facebook/test", { headers: PT, body: {} });
ok(r.s === 200 && r.j.data.ok === true, "FB test still ok after blank-token reconnect");
r = await call("POST", "/api/portal/channels/facebook/connect", { headers: PT, body: { pageId: "5555555555" } });
ok(r.s === 400 && r.j.code === "CHANNEL_CONNECT_INVALID" && r.j.messageBn, "blank token for a different Page refused classified");
r = await call("POST", "/api/portal/channels/whatsapp/connect", { headers: PT, body: { phoneNumberId: "9876543210" } });
ok(r.s === 201 && r.j.data.connected === true && r.j.data.displayPhoneNumberMasked, "WA blank-token reconnect keeps saved token + display number");
/* bad token: connect stores, test fails classified (no fake success) */
r = await call("POST", "/api/portal/channels/facebook/connect", { headers: PT, body: { pageId: "1234567890", pageAccessToken: "bad-token-1234567890xx" } });
ok(r.s === 201, "FB reconnect with bad token stored");
r = await call("POST", "/api/portal/channels/facebook/test", { headers: PT, body: {} });
ok(r.s === 422 && r.j.code === "CHANNEL_TOKEN_INVALID" && r.j.messageBn, "FB bad token test classified, not fake success");
r = await call("GET", "/api/portal/channels", { headers: PT });
ok(r.j.data.facebook.lastTest.ok === false && r.j.data.facebook.lastError, "failed test persisted lastTest/lastError");
/* feature gate: client B has no channel features */
r = await call("POST", "/api/portal/channels/facebook/connect", { headers: BT, body: { pageId: "5555555555", pageAccessToken: "good-fb-token-1234567890" } });
ok(r.s === 403 && r.j.code === "CHANNEL_FEATURE_NOT_GRANTED" && r.j.messageBn, "channel feature gate");
/* disconnect clears token */
r = await call("POST", "/api/portal/channels/whatsapp/disconnect", { headers: PT, body: {} });
ok(r.s === 200 && r.j.data.connected === false && stores.channelConfig.find((c) => c.channel === "whatsapp").tokenEncrypted === null, "WA disconnect clears token");
r = await call("POST", "/api/portal/channels/whatsapp/test", { headers: PT, body: {} });
ok(r.s === 404 && r.j.code === "CHANNEL_NOT_CONNECTED", "test disconnected classified");
r = await call("POST", "/api/portal/channels/facebook/connect", { headers: VT, body: { pageId: "1234567890", pageAccessToken: "good-fb-token-1234567890" } });
ok(r.s === 403, "viewer cannot connect channel");

/* ── memory documents ── */
const form = new FormData();
form.append("file", new Blob(["Quokka warranty lasts two years with free first service at any Phase4 outlet."], { type: "text/plain" }), "warranty.txt");
r = await call("POST", "/api/portal/memory/documents", { headers: PT, raw: form });
ok(r.s === 201 && r.j.data.document.searchable === true && r.j.data.index.chunks >= 1, "document upload indexed+searchable: " + JSON.stringify(r.j).slice(0, 240));
const docId = r.j.data.document.id;
const { retrieveKnowledge } = await import("../dist/app/modules/KnowledgeBase/knowledgebase.service.js");
const hits = await retrieveKnowledge(CK, "quokka warranty years");
ok(hits.length >= 1 && hits[0].entryId === docId, "uploaded document retrievable");
const badForm = new FormData();
badForm.append("file", new Blob(["MZ"], { type: "application/octet-stream" }), "evil.exe");
r = await call("POST", "/api/portal/memory/documents", { headers: PT, raw: badForm });
ok(r.s === 400 && r.j.code === "DOCUMENT_TYPE_UNSUPPORTED" && r.j.messageBn, "document type classified");
r = await call("POST", "/api/portal/memory/documents", { headers: PT, raw: new FormData() });
ok(r.s === 400 && r.j.code === "DOCUMENT_REQUIRED", "document missing classified");
const csvForm = new FormData();
csvForm.append("file", new Blob(["item,price\nquokka shoes,2500"], { type: "text/csv" }), "prices.csv");
r = await call("POST", "/api/portal/memory/documents", { headers: PT, raw: csvForm });
ok(r.s === 201 && r.j.data.document.format === "csv", "csv document supported");
r = await call("GET", "/api/portal/memory/documents?page=1&pageSize=1", { headers: PT });
ok(r.j.data.total === 2 && r.j.data.items.length === 1 && r.j.data.counts.documents === 2 && r.j.data.counts.chunks >= 2, "documents paginated + counts");
r = await call("POST", `/api/portal/memory/documents/${docId}/reindex`, { headers: PT, body: {} });
ok(r.s === 200 && r.j.data.index.chunks >= 1, "document reindex");
r = await call("DELETE", `/api/portal/memory/documents/${docId}`, { headers: BT });
ok(r.s === 404 && r.j.code === "DOCUMENT_NOT_FOUND", "foreign document delete 404");

/* counts correct >500 (row 53) */
for (let i = 0; i < 520; i++) stores.knowledgeEntry.push({
  id: "bulk-" + i, clientKey: CK, title: "Bulk " + i, body: "bulk body " + i, sourceType: "manual",
  sourceName: null, category: null, language: "auto", visibility: "public", status: "published",
  contentHash: "", metadata: {}, deletedAt: null, sourceId: null, createdAt: new Date(), updatedAt: new Date() });
r = await call("GET", "/api/portal/memory?page=1&pageSize=5", { headers: PT });
ok(r.j.data.total >= 522 && r.j.data.items.length === 5 && r.j.data.counts.entries >= 522, "memory totals correct >500: total=" + r.j.data.total);
r = await call("GET", "/api/portal/knowledge?page=2&pageSize=5", { headers: PT });
ok(r.j.data.total >= 522 && r.j.data.items.length === 5 && r.j.data.page === 2, "knowledge list pagination params");
r = await call("DELETE", `/api/portal/memory/documents/${docId}`, { headers: PT });
ok(r.s === 200 && r.j.data.deleted === true, "document delete");

/* ── website sources ── */
r = await call("POST", "/api/portal/memory/sources", { headers: PT, body: { url: "https://not-ours.example.com/" } });
ok(r.s === 403, "crawl unapproved domain refused: " + r.s + " " + JSON.stringify(r.j).slice(0, 160));
r = await call("POST", "/api/portal/memory/sources", { headers: PT, body: { url: SITE + "/", wait: true } });
ok(r.s === 201 && r.j.data.run.pagesFetched >= 1, "source crawl wait: " + JSON.stringify(r.j).slice(0, 240));
r = await call("GET", "/api/portal/memory/sources", { headers: PT });
ok(r.j.data.total === 1 && r.j.data.items[0].pages >= 1 && r.j.data.items[0].chunks >= 1
  && r.j.data.items[0].progress && r.j.data.items[0].lastFetch, "sources progress pages/chunks/lastFetch: " + JSON.stringify(r.j.data.items[0]).slice(0, 300));
const sourceId = r.j.data.items[0].id;
r = await call("POST", `/api/portal/memory/sources/${sourceId}/refresh`, { headers: PT, body: { wait: true } });
ok(r.s === 200 && r.j.data.run.pagesFetched >= 1, "source refresh");
r = await call("POST", "/api/portal/memory/sources", { headers: PT, body: { url: SITE + "/" } });
ok(r.s === 202 && r.j.data.status === "queued", "source crawl async start 202");
await new Promise((res) => setTimeout(res, 800)); // let async crawl settle before delete
r = await call("DELETE", `/api/portal/memory/sources/${sourceId}`, { headers: PT });
ok(r.s === 200 && r.j.data.deleted === true, "source delete");
r = await call("DELETE", `/api/portal/memory/sources/${sourceId}`, { headers: PT });
ok(r.s === 404 && r.j.code === "MEMORY_SOURCE_NOT_FOUND", "source delete again 404 classified");

/* ── install snippet canonical everywhere ── */
r = await call("GET", "/api/portal/dashboard", { headers: PT });
ok(r.j.data.install?.snippet?.includes(`data-chatbot-key="${CK}"`)
  && r.j.data.install.snippet.includes(`data-api-url="https://chatbotapi.example.com/api"`)
  && r.j.data.installSnippet === r.j.data.install.snippet, "dashboard canonical snippet always present");
r = await call("GET", "/api/portal/install-snippet", { headers: PT });
ok(r.j.data.snippet === r.j.data.script && r.j.data.clientId === CK && r.j.data.apiUrl.endsWith("/api"), "install-snippet endpoint canonical");
const { buildInstallSnippet } = await import("../dist/shared/install-snippet.js");
ok(buildInstallSnippet(CK, "https://chatbotapi.example.com").snippet === r.j.data.snippet, "single snippet generator matches portal");

/* audit trail for writes */
const actions = stores.auditLog.map((a) => a.action);
for (const a of ["portal.lead.update", "portal.leads.export", "portal.unanswered.to-faq",
  "portal.channel.facebook.connect", "portal.channel.facebook.test", "portal.channel.whatsapp.disconnect",
  "portal.memory.document.upload", "portal.memory.document.reindex", "portal.memory.source.crawl"])
  ok(actions.includes(a), "audit " + a);

server.close(); graph.close(); site.close();
console.log(`phase4-portal: ${n} assertions passed`);
process.exit(0);
