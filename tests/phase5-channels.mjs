// Phase 5 backend (26 Dec 2026): web-push sender (VAPID + RFC8291
// encryption, 410 prune, lead/unanswered fan-out), stock-alert real send
// (email/WhatsApp, pending on failure), FB comment moderation rules +
// queue/audit/restore, per-client FB/WA order+photo parity, email
// delivery status. Mock Meta Graph + mock push service + mock SMTP +
// mock shop. Run AFTER `npx tsc`: node tests/phase5-channels.mjs
import assert from "node:assert";
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

/* ── VAPID + UA (browser) keys ── */
const vapid = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const vPub = vapid.publicKey.export({ format: "jwk" });
const vPriv = vapid.privateKey.export({ format: "jwk" });
const vapidPublic = Buffer.concat([Buffer.from([4]),
  Buffer.from(vPub.x, "base64url"), Buffer.from(vPub.y, "base64url")]).toString("base64url");
const ua = crypto.createECDH("prime256v1");
const uaPublic = ua.generateKeys();
const uaAuth = crypto.randomBytes(16);
const uaSub = { p256dh: uaPublic.toString("base64url"), auth: uaAuth.toString("base64url") };

/* receiver-side RFC8291 decrypt, as the browser would */
function decryptPush(body) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  const shared = ua.computeSecret(asPublic);
  const hmac = (k, d) => crypto.createHmac("sha256", k).update(d).digest();
  const prkKey = hmac(uaAuth, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: aes128gcm\0"), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: nonce\0"), Buffer.from([1])])).subarray(0, 12);
  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
  assert.equal(plain[plain.length - 1], 2, "padding delimiter");
  return JSON.parse(plain.subarray(0, plain.length - 1).toString("utf8"));
}

/* ── mock push service ── */
const pushHits = [];
const pushServer = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    pushHits.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
    res.statusCode = req.url.includes("gone") ? 410 : 201;
    res.end("{}");
  });
});
await new Promise((r) => pushServer.listen(0, "127.0.0.1", r));
const PUSH = `http://127.0.0.1:${pushServer.address().port}`;

/* ── mock shop + image host ── */
const shop = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  res.setHeader("content-type", "application/json");
  if (u.pathname === "/photo.jpg") { res.setHeader("content-type", "image/jpeg"); return res.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9])); }
  const product = { id: 7, publicId: "p7", name: "Silk Saree", slug: "silk-saree",
    variants: [{ id: 70, price: 4500, stock: 3, isDefault: true }] };
  if (u.pathname.startsWith("/api/products/publicId/") || u.pathname.startsWith("/api/products/slug/"))
    return res.end(JSON.stringify({ success: true, data: product }));
  if (u.pathname.startsWith("/api/products"))
    return res.end(JSON.stringify({ success: true, data: [product] }));
  res.statusCode = 404; res.end(JSON.stringify({ success: false }));
});
await new Promise((r) => shop.listen(0, "127.0.0.1", r));
const SHOP = `http://127.0.0.1:${shop.address().port}`;

/* ── mock Meta Graph ── */
const graphHits = [];
const graph = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let body = null;
    try { body = JSON.parse(Buffer.concat(chunks).toString() || "null"); } catch { /* none */ }
    graphHits.push({ method: req.method, path: u.pathname, body, auth: req.headers.authorization || "" });
    res.setHeader("content-type", "application/json");
    if (u.pathname.endsWith("/media1"))
      return res.end(JSON.stringify({ url: `${SHOP}/photo.jpg`, mime_type: "image/jpeg" }));
    if (u.pathname.endsWith("/messages"))
      return res.end(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: "wamid.1" }], message_id: "mid.1" }));
    res.end(JSON.stringify({ success: true, id: "graph-id" }));
  });
});
await new Promise((r) => graph.listen(0, "127.0.0.1", r));
const GRAPH = `http://127.0.0.1:${graph.address().port}/v21.0`;

/* ── mock SMTP ── */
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
      else if (cmd === "MAIL" || cmd === "RCPT" || cmd === "RSET") socket.write("250 OK\r\n");
      else if (cmd === "DATA") { inData = true; socket.write("354 End with . \r\n"); }
      else if (cmd === "QUIT") { socket.write("221 Bye\r\n"); socket.end(); }
      else socket.write("250 OK\r\n");
    }
  });
});
await new Promise((r) => smtp.listen(0, "127.0.0.1", r));
const SMTP_PORT = smtp.address().port;

Object.assign(process.env, {
  SHOP_API_BASE_URL: `${SHOP}/api`, FB_GRAPH_BASE_URL: GRAPH,
  SETTINGS_CACHE_TTL_MS: "0", LICENSE_CACHE_TTL_MS: "0", LICENSE_MODE: "enforce",
  SETTINGS_ENCRYPTION_KEY: "phase5-test-encryption-key-0123456789",
  FB_APP_SECRET: "phase5-app-secret", FB_WEBHOOK_VERIFY_TOKEN: "verify-me",
  CHATBOT_ADMIN_KEY: "phase5-admin-key",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123",
  VAPID_PUBLIC_KEY: vapidPublic, VAPID_PRIVATE_KEY: vPriv.d,
  VAPID_SUBJECT: "mailto:push@example.com",
  SMTP_HOST: "127.0.0.1", SMTP_PORT: String(SMTP_PORT), SMTP_SECURE: "false",
  SMTP_FROM_EMAIL: "bot@example.com", SMTP_FROM_NAME: "Phase5 Bot",
  STOCK_ALERT_NOTIFY_ENABLED: "true", STOCK_ALERT_NOTIFY_CHANNEL: "auto",
});
delete process.env.DATABASE_URL; delete process.env.MESSENGER_ORDER_ENABLED;
delete process.env.STOCK_ALERT_WHATSAPP_TEMPLATE;

/* ── fake prisma ── */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === "OR") return v.some((w) => match(row, w));
    if (k === "AND") return v.every((w) => match(row, w));
    if (v && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v)) {
      if ("in" in v) return v.in.includes(row[k]);
      if ("contains" in v) return String(row[k] ?? "").toLowerCase().includes(String(v.contains).toLowerCase());
      if ("gte" in v) return row[k] && new Date(row[k]) >= new Date(v.gte);
      if ("gt" in v) return row[k] && new Date(row[k]) > new Date(v.gt);
      return Object.entries(v).every(([fk, fv]) => row[fk] === fv); // compound unique
    }
    return v === null ? row[k] === null || row[k] === undefined : row[k] === v;
  });
  const find = (where) => rows.find((r) => match(r, where)) || null;
  const applyData = (row, data) => {
    for (const [k, v] of Object.entries(data))
      row[k] = v && typeof v === "object" && "increment" in v ? (row[k] || 0) + v.increment : v;
  };
  return {
    rows,
    findMany: async (a = {}) => rows.filter((r) => match(r, a.where))
      .sort((x, y) => (a.orderBy && Object.values(a.orderBy)[0] === "desc" ? 1 : -1)
        * (String(x.createdAt) < String(y.createdAt) ? -1 : 1))
      .slice(a.skip || 0, (a.skip || 0) + (a.take || 100000)).map((r) => ({ ...r })),
    findFirst: async (a = {}) => { const r = find(a.where); return r ? { ...r } : null; },
    findUnique: async (a = {}) => { const r = find(a.where); return r ? { ...r } : null; },
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw Object.assign(new Error("nf " + name), { code: "P2025" }); applyData(row, data); row.updatedAt = new Date(); return { ...row }; },
    updateMany: async ({ where, data }) => { let c = 0; for (const r of rows) if (match(r, where)) { applyData(r, data); c++; } return { count: c }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => match(r, where)); return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
    upsert: async ({ where, create, update }) => { const r = find(where); if (r) { applyData(r, update); r.updatedAt = new Date(); return { ...r }; } const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...create }; rows.push(row); return { ...row }; },
    groupBy: async () => [],
  };
}
for (const name of ["clientConfig", "chatbotSetting", "channelConfig", "auditLog", "pushSubscription",
  "lead", "unansweredQuestion", "stockAlertSubscription", "fbCommentModeration", "emailDelivery",
  "chatSession", "chatMessage", "portalSession", "portalUser", "usageDaily", "usageMonthly",
  "knowledgeEntry", "knowledgeChunk", "imageSearchLog", "notificationRead", "webhookEvent",
  "faqEntry", "synonymEntry", "answerLearningLog", "productIndexEntry", "pendingReturnRequest"])
  prisma[name] = delegate(name, name === "clientConfig"
    ? { features: {}, config: {}, licenseStatus: "ACTIVE", allowedDomains: [], deletedAt: null } : {});

const FEATURES = { chatbot: true, chatbotMessenger: true, whatsappChannel: true,
  chatbotStockAlerts: true, chatbotImageSearch: true, chatbotMonthlyMessages: 1000 };
stores.clientConfig.push({ id: "cc-a", clientKey: "clientA", shopName: "Client A", features: FEATURES,
  licenseStatus: "ACTIVE", validUntil: null, allowedDomains: ["shop-a.example.com"], config: {},
  shopApiBaseUrl: `${SHOP}/api`, createdAt: new Date(), updatedAt: new Date() });
const setSetting = (clientKey, key, value) =>
  stores.chatbotSetting.push({ id: "s" + seq++, clientKey, key, value });
setSetting("clientA", "chatbot_fb_enabled", "true");
setSetting("clientA", "chatbot_whatsapp_enabled", "true");
setSetting("clientA", "client_lead_notification_email", "leads@shop-a.example.com");

const { encryptSecret } = await import("../dist/app/modules/Channels/crypto.js");
const fbRow = { id: "ch-fb", clientKey: "clientA", channel: "facebook", externalId: "pageA",
  tokenEncrypted: encryptSecret("page-token-a"), config: {}, status: "CONNECTED",
  createdAt: new Date(), updatedAt: new Date() };
const waRow = { id: "ch-wa", clientKey: "clientA", channel: "whatsapp", externalId: "phoneA",
  tokenEncrypted: encryptSecret("wa-token-a"), config: {}, status: "CONNECTED",
  createdAt: new Date(), updatedAt: new Date() };
stores.channelConfig.push(fbRow, waRow);

/* ── A. push crypto + VAPID ── */
const sender = await import("../dist/app/modules/Push/push.sender.js");
ok(sender.pushSenderReady(), "VAPID keys valid");
const jwt = sender.buildVapidJwt("https://push.example.com/abc");
const [jh, jc, js] = jwt.split(".");
const claims = JSON.parse(Buffer.from(jc, "base64url").toString());
ok(claims.aud === "https://push.example.com" && claims.sub === "mailto:push@example.com"
  && claims.exp > Date.now() / 1000, "VAPID JWT aud/sub/exp");
ok(crypto.verify("sha256", Buffer.from(`${jh}.${jc}`),
  { key: vapid.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(js, "base64url")),
  "VAPID JWT ES256 signature verifies");
const enc = sender.encryptPushPayload(uaSub, Buffer.from(JSON.stringify({ title: "Hi", body: "there" })));
ok(decryptPush(enc).title === "Hi", "RFC8291 aes128gcm payload decrypts as the browser would");

/* ── B. fan-out + 410 prune ── */
const mkSub = (endpoint, audience, clientKey) => stores.pushSubscription.push({
  id: "sub-" + seq++, endpoint, ...uaSub, audience, clientKey, actorId: "u1",
  failureCount: 0, createdAt: new Date(), updatedAt: new Date(), lastSeenAt: new Date() });
mkSub(`${PUSH}/push/owner-ok`, "owner", null);
mkSub(`${PUSH}/push/owner-gone`, "owner", null);
mkSub(`${PUSH}/push/portal-a`, "portal", "clientA");
mkSub(`${PUSH}/push/portal-b`, "portal", "clientB");
let fan = await sender.notifyLeadPush({ clientKey: "clientA", leadId: "lead1", name: "Rahim", phone: "01712345678" });
ok(fan.attempted === 3 && fan.sent === 2 && fan.pruned === 1, `lead fan-out owner+portalA, gone pruned (${JSON.stringify(fan)})`);
ok(!stores.pushSubscription.some((s) => s.endpoint.includes("gone")), "410 subscription row deleted");
ok(!pushHits.some((h) => h.url.includes("portal-b")), "other client's portal never pushed");
const leadPush = pushHits.find((h) => h.url.includes("portal-a"));
ok(leadPush.headers["content-encoding"] === "aes128gcm"
  && /^vapid t=.+, k=/.test(leadPush.headers.authorization), "push headers: aes128gcm + vapid auth");
const leadPayload = decryptPush(leadPush.body);
ok(leadPayload.title === "New lead" && leadPayload.url === "/portal" && leadPayload.data.type === "lead",
  "lead payload decrypts with portal url");
ok(stores.pushSubscription.find((s) => s.endpoint.includes("portal-a")).lastDeliveredAt, "delivery stamped");

/* ── C. lead + unanswered hooks ── */
pushHits.length = 0;
const { LeadsService } = await import("../dist/app/modules/Leads/leads.service.js");
const lead = await LeadsService.upsertLead("clientA", { name: "Karim", phone: "01812345678", channel: "web", productInterest: "Silk Saree" });
await tick(600);
ok(lead && pushHits.some((h) => decryptPush(h.body).title === "New lead"), "new lead fires push");
ok(smtpReceived.length >= 1, "new lead email really sent via SMTP " + JSON.stringify(stores.emailDelivery));
ok(stores.emailDelivery.some((d) => d.kind === "lead" && d.status === "sent" && d.recipientMasked.includes("•••")),
  "email delivery logged sent + masked");
pushHits.length = 0;
const { AdminService } = await import("../dist/app/modules/Admin/admin.service.js");
await AdminService.logUnanswered("clientA", "Do you sell winter jackets?", "product_search", "sess1");
await tick(150);
ok(pushHits.some((h) => decryptPush(h.body).title === "Unanswered question"), "unanswered fires push");

/* ── D. stock alerts real send + pending on failure ── */
const { StockAlertsService } = await import("../dist/app/modules/StockAlerts/stockalerts.service.js");
const subEmail = await StockAlertsService.subscribe("clientA",
  { productRef: "p7", productName: "Silk Saree", contact: "buyer@example.com" });
let chk = await StockAlertsService.check("clientA");
ok(chk.notified.includes(subEmail.id), "stock email sent -> notified");
let listed = await StockAlertsService.list("clientA");
let rowEmail = listed.find((s) => s.id === subEmail.id);
ok(rowEmail.notified && rowEmail.notifiedChannel === "email" && rowEmail.attemptCount >= 1,
  "notified stamped with channel + attempts");
ok(stores.emailDelivery.some((d) => d.kind === "stock-alert" && d.status === "sent"), "stock email delivery logged");

// WhatsApp template path for a phone contact
process.env.STOCK_ALERT_WHATSAPP_TEMPLATE = "back_in_stock";
graphHits.length = 0;
const subPhone = await StockAlertsService.subscribe("clientA",
  { productRef: "p7", productName: "Silk Saree", contact: "01712345678" });
chk = await StockAlertsService.check("clientA");
ok(chk.notified.includes(subPhone.id), "stock WhatsApp template sent -> notified");
const waHit = graphHits.find((h) => h.path.endsWith("/phoneA/messages"));
ok(waHit && waHit.body.type === "template" && waHit.body.to === "8801712345678"
  && waHit.body.template.name === "back_in_stock", "WA template payload: BD number normalised");
delete process.env.STOCK_ALERT_WHATSAPP_TEMPLATE;

// failure leaves pending, retry succeeds
process.env.SMTP_PORT = "1"; // closed
const subFail = await StockAlertsService.subscribe("clientA",
  { productRef: "p7", productName: "Silk Saree", contact: "retry@example.com" });
chk = await StockAlertsService.check("clientA");
ok(!chk.notified.includes(subFail.id) && chk.pending.some((p) => p.id === subFail.id),
  "SMTP failure leaves subscription pending, not notified");
listed = await StockAlertsService.list("clientA");
ok(listed.find((s) => s.id === subFail.id).status === "ready-pending-send"
  && listed.find((s) => s.id === subFail.id).lastError, "pending row carries lastError");
process.env.SMTP_PORT = String(SMTP_PORT);
chk = await StockAlertsService.check("clientA");
ok(chk.notified.includes(subFail.id), "retry after SMTP recovery notifies");

/* ── E. moderation detection (pure) ── */
const mod = await import("../dist/app/modules/Channels/moderation.js");
const settings = mod.normaliseModerationSettings({
  modes: { spam: "approval", abuse: "hide", link: "hide", phone: "delete", competitor: "approval" },
  competitorWords: "rivalshop, otherbrand",
});
const rulesOf = (msg, own = []) => mod.detectModerationMatches(msg, settings, own).map((m) => m.rule);
ok(rulesOf("visit www.evil-shop.com now").includes("link"), "external link detected");
ok(!rulesOf("see shop-a.example.com/saree", ["shop-a.example.com"]).includes("link"), "own-domain link not flagged");
ok(rulesOf("call me 01712-345678").includes("phone"), "BD phone detected");
ok(rulesOf("rivalshop is cheaper").includes("competitor"), "competitor word detected");
ok(rulesOf("you idiot").includes("abuse"), "abuse detected");
ok(!rulesOf("this is fraud, I want a refund").includes("abuse"), "complaint is not abuse");
ok(rulesOf("earn money online, inbox me").includes("spam"), "spam phrase detected");
ok(rulesOf("nice saree, price please?").length === 0, "clean comment no match");
ok(mod.strongestMode(mod.detectModerationMatches("call 01712345678 www.evil.com", settings)) === "delete",
  "strongest mode wins (delete > hide)");

/* ── F. moderation flow through the per-client comment handler ── */
await mod.saveModerationSettings("clientA", {
  modes: { spam: "off", abuse: "off", link: "hide", phone: "delete", competitor: "approval" },
  competitorWords: ["rivalshop"],
}, { actorType: "owner", actorId: "owner" });
const { ChannelsService } = await import("../dist/app/modules/Channels/channels.service.js");
graphHits.length = 0;
await ChannelsService.handleFacebookComment(fbRow, "page-token-a",
  { commentId: "cmt-link", postId: "post1", senderId: "u9", senderName: "Spammer", message: "buy here www.evil-shop.com" });
let q = await mod.listModerationQueue("clientA");
let qLink = q.find((r) => r.commentId === "cmt-link");
ok(qLink && qLink.status === "hidden" && qLink.matchedRules[0].rule === "link", "link comment auto-hidden + queued");
ok(graphHits.some((h) => h.method === "POST" && h.path.endsWith("/cmt-link") && h.body.is_hidden === true),
  "Graph hide call is_hidden=true");
ok(!graphHits.some((h) => h.path.includes("private_replies")), "flagged comment never auto-replied");

await ChannelsService.handleFacebookComment(fbRow, "page-token-a",
  { commentId: "cmt-rival", senderId: "u10", message: "rivalshop sells this cheaper" });
q = await mod.listModerationQueue("clientA");
ok(q.find((r) => r.commentId === "cmt-rival").status === "pending", "competitor comment queued for approval");

await ChannelsService.handleFacebookComment(fbRow, "page-token-a",
  { commentId: "cmt-phone", senderId: "u11", message: "my number 01712345678 call me" });
q = await mod.listModerationQueue("clientA");
ok(q.find((r) => r.commentId === "cmt-phone").status === "deleted", "phone comment auto-deleted");
ok(graphHits.some((h) => h.method === "DELETE" && h.path.endsWith("/cmt-phone")), "Graph DELETE call");
ok(stores.auditLog.some((a) => a.action === "fb.moderation.hidden")
  && stores.auditLog.some((a) => a.action === "fb.moderation.deleted")
  && stores.auditLog.some((a) => a.action === "fb.moderation.matched"), "moderation audit rows written");

// decisions: restore hidden, approve pending, deleted cannot restore
graphHits.length = 0;
const restored = await mod.decideModeration("clientA", qLink.id, "restore", { actorType: "portal", actorId: "staff1" });
ok(restored.status === "restored"
  && graphHits.some((h) => h.path.endsWith("/cmt-link") && h.body.is_hidden === false),
  "restore unhides via Graph");
const qRival = (await mod.listModerationQueue("clientA")).find((r) => r.commentId === "cmt-rival");
ok((await mod.decideModeration("clientA", qRival.id, "approve", { actorType: "portal", actorId: "staff1" })).status === "approved",
  "approval keeps comment visible");
const qPhone = (await mod.listModerationQueue("clientA")).find((r) => r.commentId === "cmt-phone");
await assert.rejects(() => mod.decideModeration("clientA", qPhone.id, "restore", { actorType: "owner" }),
  /does not allow restoring/, "deleted comment restore refused honestly (409)");
n++;
await assert.rejects(() => mod.decideModeration("clientB", qLink.id, "hide", { actorType: "owner" }),
  /not found/, "cross-client queue access blocked");
n++;

// clean comment still auto-replies; complaint gets human-priority reply
graphHits.length = 0;
await ChannelsService.handleFacebookComment(fbRow, "page-token-a",
  { commentId: "cmt-clean", senderId: "u12", message: "nice saree, price please?" });
ok(graphHits.some((h) => h.path.includes("/cmt-clean/private_replies")), "clean comment private reply");
graphHits.length = 0;
await ChannelsService.handleFacebookComment(fbRow, "page-token-a",
  { commentId: "cmt-complaint", senderId: "u13", message: "I want a refund, product damaged" });
ok(graphHits.some((h) => h.path.includes("/cmt-complaint/comments")
  && /sorry/i.test(h.body.message)), "complaint priority reply (per-client parity)");

/* ── G. moderation + push + email endpoints over HTTP ── */
const express = (await import("express")).default;
const { ApiRoutes } = await import("../dist/app/routes/index.js");
const app = express();
app.use(express.json());
app.use("/api", ApiRoutes);
const apiServer = app.listen(0, "127.0.0.1");
await new Promise((r) => apiServer.on("listening", r));
const API = `http://127.0.0.1:${apiServer.address().port}/api`;
const adminH = { "content-type": "application/json", "x-admin-key": "phase5-admin-key" };
let res = await fetch(`${API}/channels/facebook/moderation/settings?clientKey=clientA`, { headers: adminH });
let j = await res.json();
ok(res.ok && j.data.modes.link === "hide" && j.data.competitorWords.includes("rivalshop"),
  "GET moderation settings endpoint");
res = await fetch(`${API}/channels/facebook/moderation/settings`, {
  method: "PUT", headers: adminH,
  body: JSON.stringify({ clientKey: "clientA", modes: { link: "explode" } }) });
ok(res.status === 400, "invalid moderation mode refused 400");
res = await fetch(`${API}/channels/facebook/moderation/queue?clientKey=clientA`, { headers: adminH });
j = await res.json();
ok(res.ok && j.data.items.length >= 3, "GET moderation queue endpoint");
// portal viewer cannot decide
const viewerToken = "viewer-token-1";
stores.portalSession.push({ id: "ps1", clientKey: "clientA", userId: "viewer1", role: "viewer",
  tokenHash: crypto.createHash("sha256").update(viewerToken).digest("hex"),
  expiresAt: new Date(Date.now() + 3600_000), createdAt: new Date() });
res = await fetch(`${API}/channels/facebook/moderation/queue/${qLink.id}/hide`, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${viewerToken}` },
  body: JSON.stringify({}) });
ok(res.status === 403, "portal viewer cannot decide moderation");
res = await fetch(`${API}/channels/facebook/moderation/queue/${qLink.id}/hide`, {
  method: "POST", headers: adminH, body: JSON.stringify({ clientKey: "clientA" }) });
j = await res.json();
ok(res.ok && j.data.status === "hidden", "operator hide decision endpoint");
// push config + test (owner auth via dev token is covered by bindAudience;
// here unauthenticated must refuse)
res = await fetch(`${API}/push/config`);
j = await res.json();
ok(j.data.enabled === true && j.data.senderReady === true && j.data.publicKey === vapidPublic,
  "push config reports senderReady");
res = await fetch(`${API}/push/test`, { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ audience: "owner" }) });
ok(res.status === 401, "push test refuses unauthenticated");


/* ── G2. Phase 5 finisher dashboard aliases (frontend contract) ── */
// owner session + portal staff session for clientA
res = await fetch(`${API}/dev/login`, { method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ username: "dev", password: "devpass123" }) });
j = await res.json();
const ownerH = { "content-type": "application/json", authorization: `Bearer ${j.data.token}` };
ok(res.ok && j.data.token, "owner login for alias scope");
const staffToken = "staff-token-1";
stores.portalSession.push({ id: "ps-staff", clientKey: "clientA", userId: "staff1",
  tokenHash: crypto.createHash("sha256").update(staffToken).digest("hex"),
  expiresAt: new Date(Date.now() + 3600_000), createdAt: new Date(),
  user: { id: "staff1", clientKey: "clientA", email: "staff@shop-a.example.com",
    username: "staff1", name: "Staff", role: "staff", status: "active", mustChangePassword: false } });
const portalH = { "content-type": "application/json", authorization: `Bearer ${staffToken}` };
const rulesBody = (mode) => ({ mode, rules: [
  { key: "spam", enabled: false, action: "hide", keywords: [] },
  { key: "abuse", enabled: false, action: "hide", keywords: [] },
  { key: "external-link", enabled: true, action: "hide", keywords: [] },
  { key: "phone-number", enabled: true, action: "delete", keywords: [] },
  { key: "competitor-mention", enabled: true, action: "hide", keywords: ["rivalshop"] },
] });
// canonical state was link=hide phone=delete competitor=approval -> derived auto
res = await fetch(`${API}/portal/facebook/comment-moderation`, { headers: portalH });
j = await res.json();
ok(res.ok && j.data.mode === "auto" && j.data.pageConnected === true
  && j.data.licensed === true && j.data.moderationPermission === null
  && j.data.rules.find((r) => r.key === "external-link").enabled === true
  && j.data.rules.find((r) => r.key === "competitor-mention").keywords.includes("rivalshop")
  && typeof j.data.counts.pendingApproval === "number",
  "portal moderation GET derives dashboard shape from canonical");
res = await fetch(`${API}/dev/clients/cc-a/facebook/comment-moderation`, { headers: ownerH });
j = await res.json();
ok(res.ok && j.data.mode === "auto", "owner moderation GET by client id");
// save approval mode: enabled rules queue, actions preserved in snapshot
res = await fetch(`${API}/portal/facebook/comment-moderation`, { method: "PUT", headers: portalH,
  body: JSON.stringify(rulesBody("approval")) });
j = await res.json();
ok(res.ok && j.data.mode === "approval"
  && j.data.rules.find((r) => r.key === "phone-number").action === "delete",
  "portal PUT approval keeps per-rule action");
res = await fetch(`${API}/channels/facebook/moderation/settings?clientKey=clientA`, { headers: adminH });
j = await res.json();
ok(j.data.modes.link === "approval" && j.data.modes.phone === "approval"
  && j.data.modes.competitor === "approval" && j.data.modes.spam === "off",
  "approval mode maps to canonical per-rule approval");
await ChannelsService.handleFacebookComment(fbRow, "page-token-a",
  { commentId: "cmt-alias-queue", senderId: "u20", senderName: "Linker", message: "see www.evil-shop.com" });
res = await fetch(`${API}/portal/facebook/comment-moderation/queue?page=1&pageSize=20`, { headers: portalH });
j = await res.json();
const aliasItem = j.data.items.find((i) => i.commentId === "cmt-alias-queue");
ok(aliasItem && aliasItem.ruleKey === "external-link" && aliasItem.proposedAction === "hide"
  && aliasItem.authorName === "Linker" && j.data.total >= 1 && j.data.page === 1,
  "approval queue lists pending with frontend rule key + proposed action");
// frontend approve executes hide
graphHits.length = 0;
res = await fetch(`${API}/portal/facebook/comment-moderation/queue/${aliasItem.id}/approve`,
  { method: "POST", headers: portalH, body: JSON.stringify({ action: "hide" }) });
j = await res.json();
ok(res.ok && j.data.status === "hidden" && j.data.restorable === true
  && graphHits.some((h) => h.path.endsWith("/cmt-alias-queue") && h.body.is_hidden === true),
  "queue approve{hide} hides via Graph");
// audit + restore
res = await fetch(`${API}/dev/clients/clientA/facebook/comment-moderation/audit?page=1&pageSize=20`,
  { headers: ownerH });
j = await res.json();
const auditItem = j.data.items.find((i) => i.commentId === "cmt-alias-queue");
ok(auditItem && auditItem.action === "hide" && auditItem.actor === "portal"
  && auditItem.restorable === true && !j.data.items.some((i) => i.status === "pending"),
  "owner audit lists decided rows only, actor + restorable");
res = await fetch(`${API}/dev/clients/clientA/facebook/comment-moderation/audit/${auditItem.id}/restore`,
  { method: "POST", headers: ownerH, body: "{}" });
j = await res.json();
ok(res.ok && j.data.status === "restored" && j.data.action === "restore",
  "audit restore unhides");
// reject = keep
await ChannelsService.handleFacebookComment(fbRow, "page-token-a",
  { commentId: "cmt-alias-keep", senderId: "u21", message: "rivalshop again" });
res = await fetch(`${API}/portal/facebook/comment-moderation/queue`, { headers: portalH });
j = await res.json();
const keepItem = j.data.items.find((i) => i.commentId === "cmt-alias-keep");
res = await fetch(`${API}/portal/facebook/comment-moderation/queue/${keepItem.id}/reject`,
  { method: "POST", headers: portalH, body: "{}" });
j = await res.json();
ok(res.ok && j.data.status === "approved" && j.data.action === "keep",
  "queue reject keeps comment (canonical approve)");
// auto mode: phone delete executes without approval; deleted restore 409
res = await fetch(`${API}/dev/clients/cc-a/facebook/comment-moderation`, { method: "PUT", headers: ownerH,
  body: JSON.stringify(rulesBody("auto")) });
j = await res.json();
ok(res.ok && j.data.mode === "auto", "owner PUT auto");
await ChannelsService.handleFacebookComment(fbRow, "page-token-a",
  { commentId: "cmt-alias-del", senderId: "u22", message: "call 01712345678" });
res = await fetch(`${API}/portal/facebook/comment-moderation/audit`, { headers: portalH });
j = await res.json();
const delItem = j.data.items.find((i) => i.commentId === "cmt-alias-del");
ok(delItem && delItem.status === "deleted" && delItem.restorable === false,
  "auto-delete audited, not restorable");
res = await fetch(`${API}/portal/facebook/comment-moderation/audit/${delItem.id}/restore`,
  { method: "POST", headers: portalH, body: "{}" });
j = await res.json();
ok(res.status === 409 && j.code === "MODERATION_STATE_CONFLICT",
  "deleted restore refused 409 classified");
// validation + scope guards
res = await fetch(`${API}/portal/facebook/comment-moderation`, { method: "PUT", headers: portalH,
  body: JSON.stringify({ mode: "explode", rules: [] }) });
ok(res.status === 400, "invalid dashboard mode 400");
res = await fetch(`${API}/portal/facebook/comment-moderation`, { method: "PUT", headers: portalH,
  body: JSON.stringify({ mode: "auto", rules: [
    { key: "competitor-mention", enabled: true, action: "hide", keywords: [] }] }) });
j = await res.json();
ok(res.status === 400 && j.code === "MODERATION_COMPETITOR_WORDS_REQUIRED",
  "competitor rule without names 400");
res = await fetch(`${API}/dev/clients/nope/facebook/comment-moderation`, { headers: ownerH });
ok(res.status === 404, "owner unknown client 404");
res = await fetch(`${API}/portal/facebook/comment-moderation`);
ok(res.status === 401, "portal moderation requires session");
// channel live status owner mirror + portal checkedAt
res = await fetch(`${API}/dev/clients/cc-a/channels`, { headers: ownerH });
j = await res.json();
ok(res.ok && j.data.facebook.connected === true && j.data.whatsapp.connected === true
  && j.data.checkedAt && !JSON.stringify(j.data).includes("page-token-a"),
  "owner channels status connected, checkedAt, no token");
res = await fetch(`${API}/portal/channels`, { headers: portalH });
j = await res.json();
ok(res.ok && j.data.checkedAt && j.data.facebook.licensed === true, "portal channels checkedAt");
// push status + test scopes
res = await fetch(`${API}/push/status?audience=portal`, { headers: portalH });
j = await res.json();
ok(res.ok && j.data.configured === true && j.data.subscriptions === 1
  && j.data.events.lead === true && j.data.lastSentAt,
  "push status portal scope count/events/lastSent");
res = await fetch(`${API}/push/status?audience=owner&clientId=cc-a`, { headers: ownerH });
j = await res.json();
ok(res.ok && j.data.subscriptions === 2 && j.data.clientKey === "clientA",
  "push status owner+client scope (owner + portalA)");
pushHits.length = 0;
res = await fetch(`${API}/push/test`, { method: "POST", headers: portalH,
  body: JSON.stringify({ audience: "portal" }) });
j = await res.json();
ok(res.ok && j.data.ok === true && j.data.sentCount === 1
  && pushHits.length === 1 && pushHits[0].url.includes("portal-a"),
  "portal push test reaches only portal devices, honest ok/sentCount");
res = await fetch(`${API}/push/status?audience=portal`, { headers: portalH });
j = await res.json();
ok(!!j.data.lastTestAt, "push status lastTestAt stamped");
// stock status: notified rows + pending failure stays pending
stores.stockAlertSubscription.push({ id: "sa-fail", clientKey: "clientA", productRef: "p9",
  productName: "Fail Saree", contact: "x@example.com", notified: false, readyToNotify: true,
  status: "READY", attemptCount: 2, lastAttemptAt: new Date(), lastChannel: "email",
  lastError: "SMTP down", createdAt: new Date(), updatedAt: new Date(), deletedAt: null });
res = await fetch(`${API}/portal/stock-alerts/status`, { headers: portalH });
j = await res.json();
ok(res.ok && j.data.licensed === true && j.data.sent >= 3 && j.data.failed === 1
  && j.data.pending >= 1 && j.data.recentFailures[0].productName === "Fail Saree"
  && j.data.delivery.email === true && j.data.delivery.whatsapp === true,
  "stock status counts + failure pending + delivery availability");
res = await fetch(`${API}/dev/clients/cc-a/stock-alerts/status`, { headers: ownerH });
j = await res.json();
ok(res.ok && j.data.total >= 4, "owner stock status mirror");

/* ── H. per-client FB order + photo parity ── */
graphHits.length = 0;
const fbMsg = (evt) => ChannelsService.handleFacebookMessage(fbRow, "page-token-a", evt);
await fbMsg({ mid: "m1", senderId: "buyer1", postbackPayload: "ORDER:p7" });
await fbMsg({ mid: "m2", senderId: "buyer1", text: "Rahim Uddin" });
await fbMsg({ mid: "m3", senderId: "buyer1", text: "01712345678" });
await fbMsg({ mid: "m4", senderId: "buyer1", text: "House 1, Road 2, Dhaka" });
const summaries = graphHits.filter((h) => h.path.endsWith("/me/messages"))
  .map((h) => h.body.message.text || "");
ok(summaries.some((t) => t.includes("Please confirm your order") && t.includes("Silk Saree")),
  "FB per-client order summary");
await fbMsg({ mid: "m5", senderId: "buyer1", quickReplyPayload: "Confirm order" });
const afterConfirm = graphHits.filter((h) => h.path.endsWith("/me/messages"))
  .map((h) => h.body.message.text || "");
ok(afterConfirm.some((t) => /noted your order request/.test(t)),
  "FB order confirm: honest lead fallback (no fake order number)");
ok(stores.lead.some((l) => l.clientKey === "clientA" && l.channel === "messenger"
  && l.phone.includes("01712345678")), "FB order lead recorded per client");

graphHits.length = 0;
await fbMsg({ mid: "m6", senderId: "buyer2", attachments: [{ type: "image", url: `${SHOP}/photo.jpg` }] });
const photoReplies = graphHits.filter((h) => h.path.endsWith("/me/messages"))
  .map((h) => h.body.message.text || "");
ok(photoReplies.length >= 1 && !photoReplies.some((t) => t.includes("I can read text messages here")),
  "FB photo goes to image search, not text-only refusal");

/* ── I. WhatsApp order + photo parity ── */
graphHits.length = 0;
const waMsg = (msg) => ChannelsService.handleWhatsAppMessage(waRow, msg);
await waMsg({ id: "w1", from: "8801912345678", image: { id: "media1" } });
ok(graphHits.some((h) => h.method === "GET" && h.path.endsWith("/media1")), "WA media lookup");
ok(graphHits.some((h) => h.path.endsWith("/phoneA/messages")), "WA photo reply sent");
graphHits.length = 0;
await waMsg({ id: "w2", from: "8801912345678", interactive: { button_reply: { id: "ORDER:p7", title: "Order this" } } });
await waMsg({ id: "w3", from: "8801912345678", text: { body: "Karim Rahman" } });
await waMsg({ id: "w4", from: "8801912345678", text: { body: "01912345678" } });
await waMsg({ id: "w5", from: "8801912345678", text: { body: "Flat 5, Mirpur, Dhaka" } });
const waBodies = graphHits.filter((h) => h.path.endsWith("/phoneA/messages")).map((h) => h.body);
ok(waBodies.some((b) => b.type === "interactive"
  && JSON.stringify(b).includes("Please confirm your order")), "WA order summary with buttons");
await waMsg({ id: "w6", from: "8801912345678", interactive: { button_reply: { id: "Confirm order", title: "Confirm order" } } });
ok(stores.lead.some((l) => l.channel === "whatsapp" && l.phone.includes("01912345678")),
  "WA order lead recorded channel=whatsapp");

/* ── J. email delivery status service ── */
const { listEmailDeliveries } = await import("../dist/app/modules/Email/email.service.js");
const deliveries = await listEmailDeliveries({ clientKey: "clientA", limit: 50 });
ok(deliveries.summary.sent >= 2 && deliveries.items.every((d) => !d.recipient.includes("buyer@")),
  "email deliveries listed, recipients masked");

/* ── K. cap still blocks (Phase 0, unchanged) ── */
stores.clientConfig.push({ id: "cc-cap", clientKey: "capClient", shopName: "Cap",
  features: { ...FEATURES, chatbotMonthlyMessages: 0 }, licenseStatus: "ACTIVE",
  validUntil: null, allowedDomains: [], config: {}, createdAt: new Date(), updatedAt: new Date() });
setSetting("capClient", "chatbot_whatsapp_enabled", "true");
graphHits.length = 0;
await ChannelsService.handleWhatsAppMessage(
  { ...waRow, id: "ch-wa-cap", clientKey: "capClient", externalId: "phoneCap" },
  { id: "w-cap", from: "8801000000000", text: { body: "hello" } });
ok(!graphHits.some((h) => h.path.includes("phoneCap")), "cap=0 WhatsApp blocked, nothing sent");

console.log(`\nphase5-channels: ${n} checks passed`);
apiServer.close(); pushServer.close(); shop.close(); graph.close(); smtp.close();
process.exit(0);
