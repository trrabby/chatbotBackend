// Settings/email round + platform own client (17 Dec 2026):
// registry sections save/load/reset, platform SMTP (mock SMTP server, real
// nodemailer attempt, classified auth/host/port errors, secret set-not-shown
// + encrypted), per-client notification emails + toggles, invite/lead email,
// test AI/channel/webhook classified, own client seed idempotent (admin-only,
// NO licence key, stable clientID webcraft-chatbot, domains, seeded README
// knowledge, lead capture) + chat flow + domain allowlist; other clients
// still require a licence key.
// Run AFTER `npx tsc`: node tests/settings-email-own.mjs
import assert from "node:assert";
import http from "node:http";
import net from "node:net";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-settings-email",
  MEMORY_WEBSITE_ALLOW_PRIVATE: "true", SMTP_TIMEOUT_MS: "4000",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.SMTP_HOST;

/* ── mock SMTP server (real protocol; wrong password = 535) ── */
const mail = [];
const smtp = net.createServer((sock) => {
  let buf = "", state = "greet", authStep = 0, cur = { from: "", to: [], data: "" };
  sock.write("220 mock.local ESMTP ready\r\n");
  sock.on("data", (chunk) => {
    buf += chunk.toString();
    let i;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (state === "data") {
        if (line === ".") { state = "cmd"; mail.push({ ...cur }); cur = { from: "", to: [], data: "" }; sock.write("250 2.0.0 Ok queued\r\n"); }
        else cur.data += line + "\n";
        continue;
      }
      const up = line.toUpperCase();
      if (authStep === 1) { authStep = 2; sock.write("334 UGFzc3dvcmQ6\r\n"); continue; } // Username: -> Password:
      if (authStep === 2) {
        authStep = 0;
        const pw = Buffer.from(line, "base64").toString();
        sock.write(pw === "smtp-secret-pw" ? "235 2.7.0 Authentication successful\r\n" : "535 5.7.8 Error: authentication failed\r\n");
        continue;
      }
      if (up.startsWith("EHLO") || up.startsWith("HELO")) sock.write("250-mock.local\r\n250-AUTH LOGIN PLAIN\r\n250 8BITMIME\r\n");
      else if (up.startsWith("AUTH LOGIN")) { authStep = 1; sock.write("334 VXNlcm5hbWU6\r\n"); }
      else if (up.startsWith("AUTH PLAIN")) {
        const decoded = Buffer.from(line.split(" ")[2] || "", "base64").toString();
        sock.write(decoded.endsWith("smtp-secret-pw") ? "235 2.7.0 Authentication successful\r\n" : "535 5.7.8 Error: authentication failed\r\n");
      }
      else if (up.startsWith("MAIL FROM")) { cur.from = line; sock.write("250 2.1.0 Ok\r\n"); }
      else if (up.startsWith("RCPT TO")) { cur.to.push(line); sock.write("250 2.1.5 Ok\r\n"); }
      else if (up === "DATA") { state = "data"; sock.write("354 End data with <CR><LF>.<CR><LF>\r\n"); }
      else if (up === "RSET") sock.write("250 2.0.0 Ok\r\n");
      else if (up === "QUIT") { sock.write("221 2.0.0 Bye\r\n"); sock.end(); }
      else if (up === "NOOP") sock.write("250 2.0.0 Ok\r\n");
      else sock.write("250 Ok\r\n");
    }
  });
  sock.on("error", () => {});
}).listen(0, "127.0.0.1");
await new Promise((r) => smtp.on("listening", r));
const SMTP_PORT = smtp.address().port;
const closedSrv = net.createServer().listen(0, "127.0.0.1");
await new Promise((r) => closedSrv.on("listening", r));
const CLOSED_PORT = closedSrv.address().port;
await new Promise((r) => closedSrv.close(r));

/* ── mock AI (OpenAI-compatible) + webhook + Graph ── */
const webhookHits = [];
const mockHttp = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  let body = ""; req.on("data", (c) => body += c); req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (u.pathname.endsWith("/chat/completions")) {
      if ((req.headers.authorization || "") !== "Bearer good-ai-key") { res.statusCode = 401; res.end(JSON.stringify({ error: { message: "Incorrect API key provided" } })); return; }
      const j = JSON.parse(body || "{}");
      if (j.model === "no-such-model") { res.statusCode = 404; res.end(JSON.stringify({ error: { message: "model not found" } })); return; }
      res.end(JSON.stringify({ choices: [{ message: { content: "Hello Test, welcome!" } }] })); return;
    }
    if (u.pathname === "/webhook") { webhookHits.push(JSON.parse(body || "{}")); res.end(JSON.stringify({ received: true })); return; }
    if (u.pathname === "/webhook-500") { res.statusCode = 500; res.end(JSON.stringify({ error: "boom" })); return; }
    if (u.pathname === "/me") { res.end(JSON.stringify({ id: "page-1", name: "Mock Page" })); return; }
    res.statusCode = 404; res.end("{}");
  });
}).listen(0, "127.0.0.1");
await new Promise((r) => mockHttp.on("listening", r));
const MOCK = `http://127.0.0.1:${mockHttp.address().port}`;
process.env.FB_GRAPH_BASE_URL = MOCK;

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
  return { s: r.status, j, h: r.headers };
};
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const entry = (reg, key) => reg.entries.find((e) => e.key === key);

let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };

/* ── own client: seed idempotent, no licence key, stable ID, domains ── */
r = await call("POST", "/api/dev/own-client/seed", { headers: T, body: {} });
ok(r.s === 200 && r.j.data.clientKey === "webcraft-chatbot" && r.j.data.clientId === "webcraft-chatbot", "stable public clientID: " + JSON.stringify(r.j));
ok(r.j.data.created === true && r.j.data.licenceKeyRequired === false && r.j.data.licenceCommander === "admin-only", "admin-only, no licence key");
ok(["webcraft.com.bd","www.webcraft.com.bd","chatbot.webcraft.com.bd","localhost"].every((d)=>r.j.data.domains.includes(d)), "own domains: WebCraft site + www + chatbot + localhost");
ok(r.j.data.knowledge.seeded.length === 14 && r.j.data.installSnippet.includes("webcraft-chatbot"), "knowledge seeded + snippet");
const ownRow = stores.clientConfig.find((c) => c.clientKey === "webcraft-chatbot");
ok(ownRow && ownRow.licenseStatus === "ACTIVE" && ownRow.features.chatbot === true, "own client live, chatbot feature on");
ok(!JSON.stringify(ownRow).includes("webcraftKeyHash"), "no licence key hash stored for own client");
ok(stores.knowledgeEntry.filter((e) => e.clientKey === "webcraft-chatbot" && e.status === "published").length === 14, "14 published seeded entries");
ok(stores.knowledgeEntry.some((e) => /never invent/.test(e.body)) && stores.knowledgeEntry.some((e) => e.body.includes("Starter: ৳1,000/month") && e.body.includes("Business: ৳80,000")), "master data truth, verified Elite pricing only");
r = await call("POST", "/api/dev/own-client/seed", { headers: T, body: {} });
ok(r.j.data.created === false && r.j.data.knowledge.seeded.length === 0 && r.j.data.knowledge.skipped.length === 14, "seed idempotent");
ok(stores.clientConfig.filter((c) => c.clientKey === "webcraft-chatbot").length === 1, "one own client row");
r = await call("GET", "/api/dev/own-client", { headers: T });
ok(r.j.data.exists === true && r.j.data.licenceKeyRequired === false && r.j.data.seededKnowledge.length === 14, "own-client status");
r = await call("GET", "/api/dev/clients", { headers: T });
const ownListed = r.j.data.find((c) => c.clientKey === "webcraft-chatbot");
ok(ownListed && ownListed.licenceKeySet === false && ownListed.licenceCommander === "admin-only", "own client in Owner Console list like any client");
const OWN_ID = ownListed.id;
/* version-aware re-seed: v1 entry updates, owner edit preserved, manual untouched */
const faqRow = stores.knowledgeEntry.find((e) => e.metadata?.seedKey === "faq");
faqRow.metadata = { ...faqRow.metadata, seedVersion: 1 }; faqRow.body = "OLD V1 FAQ";
const aboutRow = stores.knowledgeEntry.find((e) => e.metadata?.seedKey === "about-webcraft");
const KB = await import("../dist/app/modules/KnowledgeBase/knowledgebase.service.js");
await KB.KnowledgeBaseService.update("webcraft-chatbot", String(aboutRow.id), { body: "OWNER EDITED ABOUT" });
ok(aboutRow.metadata?.ownerEdited === true, "owner edit marks ownerEdited");
aboutRow.metadata = { ...aboutRow.metadata, seedVersion: 1 };
stores.knowledgeEntry.push({ id: "manual-1", clientKey: "webcraft-chatbot", title: "Manual note", body: "MANUAL KEEP", status: "published", visibility: "public", sourceType: "manual", metadata: {}, createdAt: new Date(), updatedAt: new Date() });
r = await call("POST", "/api/dev/own-client/seed", { headers: T, body: {} });
ok(r.j.data.knowledge.updated.includes("faq") && faqRow.body.includes("Elite Store"), "older seedVersion updated: " + JSON.stringify(r.j.data.knowledge));
ok(r.j.data.knowledge.preserved.includes("about-webcraft") && aboutRow.body === "OWNER EDITED ABOUT", "owner-edited entry preserved");
ok(stores.knowledgeEntry.find((e) => e.id === "manual-1").body === "MANUAL KEEP", "manual entry untouched");
// other clients unchanged: licence key still mandatory
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "No Key", mode: "outsider", domain: "nk.example.com" } });
ok(r.s === 400 && r.j.code === "LICENCE_KEY_REQUIRED", "outsider still needs licence key");
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "Admin Only Wizard", mode: "admin-only", domain: "ao.example.com" } });
ok(r.s === 400 && r.j.code === "MODE_INVALID", "wizard admin-only still refused (own-site exception is seed-only)");

/* ── registry: sections present, email entries, validation ── */
r = await call("GET", "/api/dev/settings-registry?scope=platform", { headers: T });
ok(r.j.data.sections.some((s) => s.id === "email" && s.test === "email"), "email section listed");
ok(entry(r.j.data, "smtp_password").secret === true && entry(r.j.data, "smtp_password").isSet === false && !("value" in entry(r.j.data, "smtp_password")) || entry(r.j.data, "smtp_password").value === undefined, "smtp password set-not-shown");
ok(entry(r.j.data, "email_invite_enabled").value === true, "invite toggle defaults ON");
r = await call("PUT", "/api/dev/settings-registry/sections/email?scope=platform", { headers: T, body: { values: { smtp_port: 99999 } } });
ok(r.s === 400 && r.j.code === "SETTINGS_VALUE_INVALID", "bad port classified: " + JSON.stringify(r.j));
r = await call("PUT", "/api/dev/settings-registry/sections/email?scope=platform", { headers: T, body: { values: { smtp_from_email: "not-an-email" } } });
ok(r.s === 400 && r.j.code === "SETTINGS_VALUE_INVALID", "bad email classified");
r = await call("PUT", "/api/dev/settings-registry/sections/email?scope=platform", { headers: T, body: { values: { chatbot_title: "x" } } });
ok(r.s === 400 && r.j.code === "SETTINGS_KEY_UNKNOWN", "key outside section refused");
r = await call("GET", "/api/dev/settings-registry/sections/nope?scope=platform", { headers: T });
ok(r.s === 404 && r.j.code === "SETTINGS_SECTION_UNKNOWN", "unknown section classified");

/* ── SMTP save / reload / secret encrypted / blank keeps ── */
r = await call("PUT", "/api/dev/settings-registry/sections/email?scope=platform", { headers: T, body: { values: {
  smtp_enabled: true, smtp_host: "127.0.0.1", smtp_port: SMTP_PORT, smtp_secure: false,
  smtp_user: "bot@webcraft.example.com", smtp_password: "smtp-secret-pw",
  smtp_from_name: "WebCraft Chatbot", smtp_from_email: "bot@webcraft.example.com", smtp_reply_to: "support@webcraft.example.com",
} } });
ok(r.s === 200, "smtp section save: " + JSON.stringify(r.j).slice(0, 300));
ok(entry(r.j.data, "smtp_host").value === "127.0.0.1" && entry(r.j.data, "smtp_password").isSet === true, "smtp reload, password isSet");
ok(!JSON.stringify(r.j).includes("smtp-secret-pw"), "password never returned");
const pwRow = stores.chatbotSetting.find((x) => x.clientKey === "platform" && x.key === "smtp_password");
ok(pwRow && pwRow.value.startsWith("enc:v1:") && !pwRow.value.includes("smtp-secret-pw"), "password encrypted at rest");
r = await call("PUT", "/api/dev/settings-registry/sections/email?scope=platform", { headers: T, body: { values: { smtp_password: "", smtp_from_name: "WebCraft Bot" } } });
ok(entry(r.j.data, "smtp_password").isSet === true && entry(r.j.data, "smtp_from_name").value === "WebCraft Bot", "blank password keeps saved one");
r = await call("GET", "/api/dev/settings-registry/email-status", { headers: T });
ok(r.j.data.smtp.configured === true && r.j.data.smtp.passwordSet === true && !JSON.stringify(r.j).includes("smtp-secret-pw"), "email status configured, no secret");

/* ── test email: real send via mock SMTP ── */
r = await call("POST", "/api/dev/settings-registry/test-email?scope=platform", { headers: T, body: { to: "owner@example.com" } });
ok(r.j.data.ok === true && r.j.data.code === "EMAIL_SENT" && r.j.data.accepted.length === 1, "test email sent: " + JSON.stringify(r.j.data).slice(0, 300));
ok(mail.length === 1 && /owner@example\.com/.test(mail[0].to.join(" ")) && /test email/i.test(mail[0].data), "mock SMTP received test mail");
r = await call("POST", "/api/dev/settings-registry/test-email?scope=platform", { headers: T, body: { verifyOnly: true } });
ok(r.j.data.ok === true && r.j.data.code === "SMTP_VERIFIED", "verify-only ok");
r = await call("POST", "/api/dev/settings-registry/test-email?scope=platform", { headers: T, body: { to: "owner@example.com", values: { smtp_password: "wrong-pw" } } });
ok(r.j.data.ok === false && r.j.data.code === "SMTP_AUTH_FAILED" && r.j.data.messageBn, "auth failure classified, no fake success");
r = await call("POST", "/api/dev/settings-registry/test-email?scope=platform", { headers: T, body: { to: "owner@example.com", values: { smtp_host: "no-such-host.invalid" } } });
ok(r.j.data.ok === false && ["SMTP_HOST_NOT_FOUND","SMTP_SEND_FAILED","SMTP_CONNECTION_DROPPED"].includes(r.j.data.code), "host failure classified, no fake success: " + r.j.data.code);
{ const { classifySmtpError } = await import("../dist/app/modules/Email/email.service.js");
  ok(classifySmtpError({ code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND x" }).code === "SMTP_HOST_NOT_FOUND", "DNS classify unit");
  ok(classifySmtpError({ code: "ETIMEDOUT", message: "timed out" }).code === "SMTP_TIMEOUT", "timeout classify unit");
  ok(classifySmtpError({ message: "self signed certificate" }).code === "SMTP_TLS_FAILED", "TLS classify unit"); }
r = await call("POST", "/api/dev/settings-registry/test-email?scope=platform", { headers: T, body: { to: "owner@example.com", values: { smtp_port: CLOSED_PORT } } });
ok(r.j.data.ok === false && r.j.data.code === "SMTP_PORT_CLOSED", "port failure classified: " + r.j.data.code);
r = await call("POST", "/api/dev/settings-registry/test-email?scope=platform", { headers: T, body: { to: "bad" } });
ok(r.j.data.ok === false && r.j.data.code === "EMAIL_RECIPIENT_INVALID", "bad recipient classified");

/* ── per-client notification emails + invite/lead email + toggles ── */
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/email`, { headers: T, body: { values: {
  client_notification_email: "notify@webcraft.example.com",
  client_lead_notification_email: "leads@webcraft.example.com",
  client_alert_email: "alerts@webcraft.example.com",
} } });
ok(r.s === 200 && entry(r.j.data, "client_lead_notification_email").value === "leads@webcraft.example.com", "client notification emails saved");
const mailBefore = mail.length;
r = await call("POST", `/api/dev/clients/${OWN_ID}/portal-users`, { headers: T, body: {
  email: "staff@webcraft.example.com", name: "Staff", role: "staff", defaultPassword: "Preset@123", invite: true } });
ok(r.s === 201 && r.j.data.inviteEmail?.ok === true, "invite email sent: " + JSON.stringify(r.j.data.inviteEmail));
ok(mail.length === mailBefore + 1 && /staff@webcraft\.example\.com/.test(mail.at(-1).to.join(" ")) && /invite/.test(mail.at(-1).data), "invite mail has link");
const { LeadsService } = await import("../dist/app/modules/Leads/leads.service.js");
await LeadsService.upsertLead("webcraft-chatbot", { name: "Lead One", phone: "01700000001", email: "lead@example.com", channel: "web", productInterest: "chatbot" });
await new Promise((res) => setTimeout(res, 300));
ok(mail.some((m) => /leads@webcraft\.example\.com/.test(m.to.join(" ")) && /Lead One/.test(m.data)), "lead email to lead inbox");
const leadMailCount = mail.filter((m) => /leads@/.test(m.to.join(" "))).length;
await LeadsService.upsertLead("webcraft-chatbot", { name: "Lead One", phone: "01700000001", channel: "web" });
await new Promise((res) => setTimeout(res, 300));
ok(mail.filter((m) => /leads@/.test(m.to.join(" "))).length === leadMailCount, "duplicate lead does not re-email");
// toggle off -> invite skipped honestly
r = await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/email`, { headers: T, body: { values: { email_invite_enabled: false } } });
ok(entry(r.j.data, "email_invite_enabled").value === false, "invite toggle off saved");
r = await call("POST", `/api/dev/clients/${OWN_ID}/portal-users`, { headers: T, body: {
  email: "staff2@webcraft.example.com", role: "viewer", defaultPassword: "Preset@123", invite: true } });
ok(r.j.data.inviteEmail?.code === "EMAIL_TOGGLE_OFF" && r.j.data.inviteEmail.skipped === true, "invite email skipped when toggle off");
await call("PUT", `/api/dev/clients/${OWN_ID}/settings-registry/sections/email`, { headers: T, body: { values: { email_invite_enabled: true } } });

/* ── reset section / keys ── */
r = await call("POST", "/api/dev/settings-registry/reset?scope=platform", { headers: T, body: { keys: ["smtp_reply_to"] } });
ok(r.j.data.resetKeys.includes("smtp_reply_to") && entry(r.j.data, "smtp_reply_to").value === "", "reset by keys");
r = await call("POST", `/api/dev/clients/${OWN_ID}/settings-registry/sections/email/reset`, { headers: T, body: {} });
ok(r.j.data.resetKeys.includes("client_lead_notification_email"), "client email section reset");
r = await call("GET", `/api/dev/clients/${OWN_ID}/settings-registry/sections/email`, { headers: T });
ok(entry(r.j.data, "client_lead_notification_email").value === "" && entry(r.j.data, "email_lead_enabled").value === true, "reset reload: cleared + defaults back");

/* ── test AI classified (mock provider) ── */
r = await call("POST", "/api/dev/settings-registry/test-ai?scope=platform", { headers: T, body: { values: {
  chatbot_ai_provider: "openai-compatible", chatbot_ai_model: "mock-1", chatbot_ai_api_key: "good-ai-key", chatbot_ai_base_url: MOCK + "/v1" } } });
ok(r.j.data.ok === true && r.j.data.code === "AI_TEST_OK" && /Hello Test/.test(r.j.data.reply), "AI test ok: " + JSON.stringify(r.j.data).slice(0, 200));
ok(!JSON.stringify(r.j).includes("good-ai-key"), "AI key never returned");
r = await call("POST", "/api/dev/settings-registry/test-ai?scope=platform", { headers: T, body: { values: {
  chatbot_ai_provider: "openai-compatible", chatbot_ai_model: "mock-1", chatbot_ai_api_key: "bad", chatbot_ai_base_url: MOCK + "/v1" } } });
ok(r.j.data.ok === false && r.j.data.code === "AI_AUTH_FAILED", "AI auth classified");
r = await call("POST", "/api/dev/settings-registry/test-ai?scope=platform", { headers: T, body: { values: {
  chatbot_ai_provider: "openai-compatible", chatbot_ai_model: "no-such-model", chatbot_ai_api_key: "good-ai-key", chatbot_ai_base_url: MOCK + "/v1" } } });
ok(r.j.data.ok === false && r.j.data.code === "AI_MODEL_NOT_FOUND", "AI model classified");
// save AI platform settings, then test with saved key (blank override keeps)
r = await call("PUT", "/api/dev/settings-registry/sections/ai?scope=platform", { headers: T, body: { values: {
  chatbot_ai_provider: "openai-compatible", chatbot_ai_model: "mock-1", chatbot_ai_api_key: "good-ai-key", chatbot_ai_base_url: MOCK + "/v1" } } });
ok(r.s === 200, "AI section save");
r = await call("POST", "/api/dev/settings-registry/test-ai?scope=platform", { headers: T, body: {} });
ok(r.j.data.ok === true, "AI test uses saved key: " + JSON.stringify(r.j.data).slice(0, 200));

/* ── test channel + webhook classified ── */
r = await call("POST", `/api/dev/clients/${OWN_ID}/settings-registry/test-channel`, { headers: T, body: { channel: "facebook" } });
ok(r.j.data.ok === false && r.j.data.code === "CHANNEL_NOT_CONNECTED", "channel not connected classified");
const { encryptSecret } = await import("../dist/app/modules/Channels/crypto.js");
stores.channelConfig.push({ id: "ch-1", clientKey: "webcraft-chatbot", channel: "facebook", externalId: "page-1",
  tokenEncrypted: encryptSecret("page-token"), config: {}, status: "CONNECTED", createdAt: new Date(), updatedAt: new Date() });
r = await call("POST", `/api/dev/clients/${OWN_ID}/settings-registry/test-channel`, { headers: T, body: { channel: "facebook" } });
ok(r.j.data.ok === true && r.j.data.code === "CHANNEL_TEST_OK" && r.j.data.channels[0].probe.identity.name === "Mock Page", "channel probe ok: " + JSON.stringify(r.j.data).slice(0, 250));
r = await call("POST", "/api/dev/settings-registry/test-webhook", { headers: T, body: { url: MOCK + "/webhook" } });
ok(r.j.data.ok === true && r.j.data.code === "WEBHOOK_TEST_OK" && webhookHits.length === 1 && webhookHits[0].test === true, "webhook delivered");
r = await call("POST", "/api/dev/settings-registry/test-webhook", { headers: T, body: { url: MOCK + "/webhook-500" } });
ok(r.j.data.ok === false && r.j.data.code === "WEBHOOK_HTTP_ERROR" && r.j.data.status === 500, "webhook HTTP error classified");
r = await call("POST", "/api/dev/settings-registry/test-webhook", { headers: T, body: { url: "not a url" } });
ok(r.j.data.ok === false && r.j.data.code === "WEBHOOK_URL_INVALID", "webhook URL classified");

/* ── own client chat flow + domain allowlist ── */
const guard = await import("../dist/app/modules/Platform/public.guard.js");
guard.__resetPublicGuard();
r = await call("POST", "/api/chat/message", { headers: { "x-chatbot-client-key": "webcraft-chatbot", origin: "https://chatbot.webcraft.com.bd" },
  body: { message: "What is WebCraft Chatbot and how does it work?", sessionId: "own-1", language: "en" } });
ok(r.s === 200 && r.j.data.reply && r.j.data.reply.length > 10, "own chat answers on own domain: " + JSON.stringify(r.j).slice(0, 300));
guard.__resetPublicGuard();
r = await call("POST", "/api/chat/message", { headers: { "x-chatbot-client-key": "webcraft-chatbot", origin: "http://localhost:3400" },
  body: { message: "hello", sessionId: "own-2", language: "en" } });
ok(r.s === 200, "own chat answers on localhost dev");
guard.__resetPublicGuard();
r = await call("POST", "/api/chat/message", { headers: { "x-chatbot-client-key": "webcraft-chatbot", origin: "https://evil.example.com" },
  body: { message: "hello", sessionId: "own-3" } });
ok(r.s === 403 && r.j.code === "DOMAIN_NOT_ALLOWED", "copied own clientID on wrong domain refused");
// lead capture setting on for own client
r = await call("GET", `/api/dev/clients/${OWN_ID}/settings-registry/sections/appearance`, { headers: T });
ok(entry(r.j.data, "chatbot_lead_capture_enabled").value === true || entry(r.j.data, "chatbot_lead_capture_enabled").value === "true", "own lead capture on");
ok(stores.auditLog.some((a) => a.action === "settings.test.email") && stores.auditLog.some((a) => a.action === "own-client.create"), "tests + own seed audited");
ok(!JSON.stringify(stores.auditLog).includes("smtp-secret-pw"), "no secret in audit");

console.log(`settings-email-own: ${n} checks passed`);
server.close(); smtp.close(); mockHttp.close();
process.exit(0);
