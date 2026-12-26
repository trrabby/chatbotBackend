// Phase 5 finisher LIVE E2E (26 Dec 2026) — run against a fresh DB +
// production backend (5400) + production frontend (3400), NOT in test:*.
// Mocks started here on fixed ports; backend env must point at them:
//   FB_GRAPH_BASE_URL=http://127.0.0.1:5411/v21.0  (mock Meta Graph)
//   SHOP_API_BASE_URL=http://127.0.0.1:5413/api    (mock shop, p7 in stock)
//   SMTP_HOST=127.0.0.1 SMTP_PORT=5414             (mock SMTP, fail@ rejected)
//   VAPID_* set, FB_APP_SECRET=phase5-fb-secret, DEV_USERNAME/PASSWORD set
//   DATABASE_URL=postgresql://…:5401/… (push/stock rows seeded via psql)
// Proves the dashboard alias contract end to end: owner+portal channel
// status, moderation approval queue -> approve(hide)/reject(keep),
// auto hide/delete, audit + restore (deleted 409), push status/test
// scopes, stock status + send success/failure-stays-pending.
import assert from "node:assert";
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const API = process.env.PHASE5_LIVE_API || "http://localhost:5400";
const FRONT = process.env.PHASE5_LIVE_FRONTEND || "http://localhost:3400";
const DB = process.env.DATABASE_URL;
assert.ok(DB, "DATABASE_URL required");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };
const tick = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const psql = (sql) => execFileSync("psql", [DB, "-v", "ON_ERROR_STOP=1", "-tA", "-c", sql],
  { encoding: "utf8" }).trim();

/* ── mocks ── */
const graphHits = [];
const graph = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"); const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let body = null;
    try { body = JSON.parse(Buffer.concat(chunks).toString() || "null"); } catch { /* none */ }
    graphHits.push({ method: req.method, path: u.pathname, body });
    res.setHeader("content-type", "application/json");
    if (u.pathname.endsWith("/messages"))
      return res.end(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: "wamid.1" }], message_id: "mid.1" }));
    res.end(JSON.stringify({ success: true, id: "graph-id", name: "Phase5 Page" }));
  });
});
await new Promise((r) => graph.listen(5411, "127.0.0.1", r));

const pushHits = [];
const push = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => { pushHits.push({ url: req.url, headers: req.headers }); res.statusCode = 201; res.end("{}"); });
});
await new Promise((r) => push.listen(5412, "127.0.0.1", r));

const shop = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  res.setHeader("content-type", "application/json");
  const product = { id: 7, publicId: "p7", name: "Silk Saree", slug: "silk-saree",
    variants: [{ id: 70, price: 4500, stock: 3, isDefault: true }] };
  if (u.pathname.startsWith("/api/products")) return res.end(JSON.stringify({ success: true, data: product }));
  res.statusCode = 404; res.end(JSON.stringify({ success: false }));
});
await new Promise((r) => shop.listen(5413, "127.0.0.1", r));

const smtpReceived = [];
const smtp = net.createServer((socket) => {
  socket.write("220 mock ESMTP\r\n");
  let inData = false; let buf = "";
  socket.on("data", (chunk) => {
    buf += chunk.toString();
    if (inData) {
      if (buf.includes("\r\n.\r\n")) { smtpReceived.push(buf); buf = ""; inData = false; socket.write("250 OK queued\r\n"); }
      return;
    }
    const lines = buf.split("\r\n"); buf = lines.pop();
    for (const line of lines) {
      const cmd = line.split(" ")[0].toUpperCase();
      if (cmd === "EHLO" || cmd === "HELO") socket.write("250-mock\r\n250 OK\r\n");
      else if (cmd === "RCPT" && /fail@/i.test(line)) socket.write("550 recipient rejected\r\n");
      else if (cmd === "DATA") { inData = true; socket.write("354 End with . \r\n"); }
      else if (cmd === "QUIT") { socket.write("221 Bye\r\n"); socket.end(); }
      else socket.write("250 OK\r\n");
    }
  });
});
await new Promise((r) => smtp.listen(5414, "127.0.0.1", r));

const call = async (method, path, { headers = {}, body, raw, rawHeaders } = {}) => {
  const r = await fetch(API + path, { method,
    headers: raw ? rawHeaders : { "content-type": "application/json", ...headers },
    body: raw || (body !== undefined ? JSON.stringify(body) : undefined) });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch { /* plain */ }
  return { s: r.status, j, text };
};
const waitFor = async (fn, label) => {
  for (let i = 0; i < 40; i++) { const v = await fn(); if (v) return v; await tick(200); }
  throw new Error("timeout waiting: " + label);
};

/* ── owner + client + portal users ── */
let r = await call("GET", "/health");
ok(r.s === 200 && /ok/i.test(JSON.stringify(r.j)), "backend health database ok: " + r.text.slice(0, 120));
r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200 && r.j.data.token, "owner login");
const T = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Phase5 Shop", businessType: "ecommerce", mode: "outsider",
  licenceKey: "wc-phase5-live-key-123", domain: "shop.phase5.example.com",
  shopApiBaseUrl: "http://127.0.0.1:5413/api",
  features: { chatbot: true, chatbotMessenger: true, whatsappChannel: true,
    chatbotStockAlerts: true, chatbotMonthlyMessages: 1000 },
} });
ok(r.s === 201, "create client: " + JSON.stringify(r.j).slice(0, 200));
const client = r.j.data; const CK = client.clientId || client.clientKey;
ok(!!client.id && !!CK, `client id=${client.id} clientKey=${CK}`);

async function portalToken(username, role) {
  let x = await call("POST", `/api/dev/clients/${client.id}/portal-users`,
    { headers: T, body: { username, role, defaultPassword: "Staff@2026x", name: username } });
  assert.equal(x.s, 201, "portal user " + username + " " + JSON.stringify(x.j).slice(0, 160));
  x = await call("POST", "/api/portal/login", { body: { username, password: "Staff@2026x" } });
  const h = { authorization: "Bearer " + x.j.data.token };
  await call("POST", "/api/portal/change-password",
    { headers: h, body: { currentPassword: "Staff@2026x", newPassword: "NewPass@2026x" } });
  x = await call("POST", "/api/portal/login", { body: { username, password: "NewPass@2026x" } });
  return { authorization: "Bearer " + x.j.data.token };
}
const PT = await portalToken("phase5staff", "staff");
const VT = await portalToken("phase5viewer", "viewer");
ok(true, "portal staff + viewer sessions (preset -> forced change -> login)");

/* ── connect channels (mock Graph) ── */
r = await call("POST", "/api/portal/channels/facebook/connect", { headers: PT, body: {
  pageId: "pageP5", pageAccessToken: "page-token-p5-1234567890", pageName: "Phase5 Page" } });
ok(r.s === 201 && r.j.data.connected === true, "FB connect via portal (mock Graph subscribe)");
r = await call("POST", "/api/portal/channels/whatsapp/connect", { headers: PT, body: {
  phoneNumberId: "phoneP5", accessToken: "wa-token-p5-1234567890",
  displayPhoneNumber: "+8801700000000" } });
ok(r.s === 201 && r.j.data.connected === true, "WA connect via portal");

/* ── channel live status, both scopes ── */
for (const [label, path, headers] of [
  ["portal", "/api/portal/channels", PT],
  ["owner", `/api/dev/clients/${client.id}/channels`, T],
]) {
  r = await call("GET", path, { headers });
  ok(r.s === 200 && r.j.data.facebook.connected && r.j.data.whatsapp.connected
    && r.j.data.facebook.licensed && r.j.data.whatsapp.licensed && r.j.data.checkedAt
    && !JSON.stringify(r.j.data).includes("page-token-p5"),
    `${label} channel status connected+licensed+checkedAt, no token`);
}

/* ── moderation: approval mode ── */
const rulesBody = (mode) => ({ mode, rules: [
  { key: "spam", enabled: false, action: "hide", keywords: [] },
  { key: "abuse", enabled: false, action: "hide", keywords: [] },
  { key: "external-link", enabled: true, action: "hide", keywords: [] },
  { key: "phone-number", enabled: true, action: "delete", keywords: [] },
  { key: "competitor-mention", enabled: true, action: "hide", keywords: ["rivalshop"] },
] });
r = await call("PUT", "/api/portal/facebook/comment-moderation",
  { headers: PT, body: rulesBody("approval") });
ok(r.s === 200 && r.j.data.mode === "approval" && r.j.data.pageConnected === true
  && r.j.data.licensed === true, "portal PUT approval mode");
r = await call("PUT", "/api/portal/facebook/comment-moderation",
  { headers: VT, body: rulesBody("auto") });
ok(r.s === 403, "viewer cannot change moderation (403)");

const webhookComment = async (commentId, message, senderName = "Visitor") => {
  const payload = JSON.stringify({ object: "page", entry: [{ id: "pageP5", changes: [
    { field: "feed", value: { item: "comment", verb: "add", comment_id: commentId,
      post_id: "postP5", from: { id: "u-" + commentId, name: senderName }, message } }] }] });
  const sig = "sha256=" + crypto.createHmac("sha256", "phase5-fb-secret").update(payload).digest("hex");
  const res = await call("POST", "/api/channels/facebook/webhook",
    { raw: payload, rawHeaders: { "content-type": "application/json", "x-hub-signature-256": sig } });
  assert.equal(res.s, 200, "webhook ack " + commentId);
};
const queueItems = async (headers = PT, base = "/api/portal") =>
  (await call("GET", `${base}/facebook/comment-moderation/queue?page=1&pageSize=20`, { headers })).j.data;
const auditItems = async (headers = PT, base = "/api/portal") =>
  (await call("GET", `${base}/facebook/comment-moderation/audit?page=1&pageSize=20`, { headers })).j.data;

await webhookComment("cmtP5queue", "buy here www.evil-shop.com", "Linker");
const q1 = await waitFor(async () => (await queueItems()).items.find((i) => i.commentId === "cmtP5queue"),
  "approval queue item");
ok(q1.ruleKey === "external-link" && q1.proposedAction === "hide" && q1.authorName === "Linker",
  "webhook comment queued for approval (no auto action)");
ok(!graphHits.some((h) => h.path.includes("cmtP5queue")), "queued comment untouched on Graph");

graphHits.length = 0;
r = await call("POST", `/api/portal/facebook/comment-moderation/queue/${q1.id}/approve`,
  { headers: PT, body: { action: "hide" } });
ok(r.s === 200 && r.j.data.status === "hidden" && r.j.data.restorable === true
  && graphHits.some((h) => h.method === "POST" && h.path.endsWith("/cmtP5queue") && h.body.is_hidden === true),
  "queue approve{hide} -> Graph is_hidden=true");
let audit = await auditItems(T, `/api/dev/clients/${client.id}`);
const a1 = audit.items.find((i) => i.commentId === "cmtP5queue");
ok(a1 && a1.action === "hide" && a1.actor === "portal" && a1.restorable === true,
  "owner audit shows hide + actor portal + restorable");
r = await call("POST", `/api/dev/clients/${client.id}/facebook/comment-moderation/audit/${a1.id}/restore`,
  { headers: T, body: {} });
ok(r.s === 200 && r.j.data.status === "restored"
  && graphHits.some((h) => h.path.endsWith("/cmtP5queue") && h.body.is_hidden === false),
  "audit restore -> Graph is_hidden=false");

await webhookComment("cmtP5keep", "rivalshop is cheaper");
const q2 = await waitFor(async () => (await queueItems()).items.find((i) => i.commentId === "cmtP5keep"),
  "keep queue item");
r = await call("POST", `/api/portal/facebook/comment-moderation/queue/${q2.id}/reject`,
  { headers: PT, body: {} });
ok(r.s === 200 && r.j.data.status === "approved" && r.j.data.action === "keep",
  "queue reject keeps comment");

/* ── moderation: auto mode hide + delete ── */
r = await call("PUT", `/api/dev/clients/${client.id}/facebook/comment-moderation`,
  { headers: T, body: rulesBody("auto") });
ok(r.s === 200 && r.j.data.mode === "auto", "owner PUT auto mode");
graphHits.length = 0;
await webhookComment("cmtP5autohide", "see www.evil-shop.com now");
const ah = await waitFor(async () => (await auditItems()).items.find((i) => i.commentId === "cmtP5autohide"),
  "auto-hide audit");
ok(ah.status === "hidden" && ah.actor === "system"
  && graphHits.some((h) => h.path.endsWith("/cmtP5autohide") && h.body.is_hidden === true),
  "auto-hide executed + audited (actor system)");
await webhookComment("cmtP5autodel", "call me 01712345678");
const ad = await waitFor(async () => (await auditItems()).items.find((i) => i.commentId === "cmtP5autodel"),
  "auto-delete audit");
ok(ad.status === "deleted" && ad.restorable === false
  && graphHits.some((h) => h.method === "DELETE" && h.path.endsWith("/cmtP5autodel")),
  "auto-delete executed + audited, not restorable");
r = await call("POST", `/api/portal/facebook/comment-moderation/audit/${ad.id}/restore`,
  { headers: PT, body: {} });
ok(r.s === 409 && r.j.code === "MODERATION_STATE_CONFLICT", "deleted restore 409 classified");
r = await call("GET", "/api/portal/facebook/comment-moderation", { headers: PT });
ok(r.j.data.counts.hidden >= 1 && r.j.data.counts.deleted === 1 && r.j.data.counts.restored === 1,
  "moderation counts hidden/deleted/restored: " + JSON.stringify(r.j.data.counts));
const auditRows = psql(`select count(*) from audit_logs where "clientKey"='${CK}' and action like 'fb.moderation.%'`);
ok(Number(auditRows) >= 5, `platform audit rows fb.moderation.* = ${auditRows}`);

/* ── push status/test ── */
const ua = crypto.createECDH("prime256v1");
const uaPublic = ua.generateKeys().toString("base64url");
const uaAuth = crypto.randomBytes(16).toString("base64url");
psql(`insert into push_subscriptions (id,endpoint,p256dh,auth,audience,"clientKey","actorId","lastSeenAt","createdAt","updatedAt") values
 ('p5sub-portal','http://127.0.0.1:5412/push/portal','${uaPublic}','${uaAuth}','portal','${CK}','phase5staff',now(),now(),now()),
 ('p5sub-owner','http://127.0.0.1:5412/push/owner','${uaPublic}','${uaAuth}','owner',null,'dev',now(),now(),now())`);
r = await call("GET", "/api/push/status?audience=portal", { headers: PT });
ok(r.s === 200 && r.j.data.configured === true && r.j.data.subscriptions === 1
  && r.j.data.events.lead === true && r.j.data.events.unanswered === true,
  "push status portal: configured, 1 device, events on");
r = await call("GET", `/api/push/status?audience=owner&clientId=${client.id}`, { headers: T });
ok(r.s === 200 && r.j.data.subscriptions === 2 && r.j.data.clientKey === CK,
  "push status owner+client: 2 devices");
pushHits.length = 0;
r = await call("POST", "/api/push/test", { headers: PT, body: { audience: "portal" } });
ok(r.s === 200 && r.j.data.ok === true && r.j.data.sentCount === 1
  && pushHits.length === 1 && pushHits[0].url.includes("/push/portal")
  && /^vapid t=.+, k=/.test(pushHits[0].headers.authorization || ""),
  "portal push test delivered to portal device only (VAPID)");
r = await call("GET", "/api/push/status?audience=portal", { headers: PT });
ok(!!r.j.data.lastTestAt && !!r.j.data.lastSentAt, "push status lastTestAt + lastSentAt stamped");
pushHits.length = 0;
r = await call("POST", "/api/push/test", { headers: T, body: { audience: "owner", clientId: client.id } });
ok(r.s === 200 && r.j.data.ok === true && r.j.data.sentCount === 2 && pushHits.length === 2,
  "owner+client push test delivered to owner + portal devices");

/* ── stock alerts: send success + failure stays pending ── */
psql(`insert into stock_alert_subscriptions (id,"clientKey","productRef","productName",contact,"readyToNotify",notified,status,"attemptCount","createdAt","updatedAt") values
 ('p5stock-ok','${CK}','p7','Silk Saree','buyer@example.com',false,false,'WAITING',0,now(),now()),
 ('p5stock-fail','${CK}','p7','Silk Saree','fail@example.com',false,false,'WAITING',0,now(),now())`);
r = await call("GET", "/api/portal/stock-alerts/status", { headers: PT });
ok(r.s === 200 && r.j.data.licensed === true && r.j.data.pending === 2 && r.j.data.sent === 0
  && r.j.data.delivery.email === true && r.j.data.delivery.whatsapp === true
  && r.j.data.delivery.messenger === true,
  "stock status before check: pending 2, delivery email/WA/messenger on");
r = await call("POST", "/api/admin/stock-alerts/check", { headers: T, body: { clientKey: CK } });
ok(r.s === 200 && r.j.data.notified.includes("p5stock-ok")
  && r.j.data.pending.some((p) => p.id === "p5stock-fail"),
  "stock check: email sent notified, rejected stays pending: " + JSON.stringify(r.j.data));
ok(smtpReceived.some((m) => /buyer@example\.com|Back in stock/i.test(m)), "mock SMTP received stock email");
r = await call("GET", `/api/dev/clients/${client.id}/stock-alerts/status`, { headers: T });
ok(r.s === 200 && r.j.data.sent === 1 && r.j.data.pending === 1 && r.j.data.failed === 1
  && r.j.data.total === 2 && r.j.data.recentFailures.length === 1
  && /reject/i.test(r.j.data.recentFailures[0].error) && !!r.j.data.lastRunAt,
  "stock status after: sent 1, pending 1 (failed subset), failure listed");
const stockRow = psql(`select notified || '/' || "attemptCount" from stock_alert_subscriptions where id='p5stock-fail'`);
ok(stockRow.startsWith("false/"), "failed stock row still notified=false in DB: " + stockRow);

/* ── frontend prod pages ── */
for (const path of ["/", "/owner", "/portal"]) {
  const res = await fetch(FRONT + path);
  ok(res.status === 200, `frontend ${path} 200`);
}

console.log(`\nphase5-dashboard-live: ${n} checks passed (client ${client.id} / ${CK})`);
graph.close(); push.close(); shop.close(); smtp.close();
process.exit(0);
