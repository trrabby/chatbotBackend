// Owner-managed model (locked 17 Dec 2026): wizard create, owner PATCH in all
// modes, push split (never overwrites owner fields), status lock/unlock,
// domain allowlist, cap, per-client rate, insider/outsider, wrong key, secret.
// Run AFTER `npx tsc`: node tests/owner-model.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.WEBCRAFT_AUTO_PROVISION;
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k.includes("_") && v && typeof v === "object" && !(v instanceof Date))
      return Object.entries(v).every(([fk, fv]) => row[fk] === fv);
    if (v && typeof v === "object" && "in" in v) return v.in.includes(row[k]);
    return row[k] === v;
  });
  const find = (where) => rows.find((r) => match(r, where)) || null;
  return {
    findMany: async (a = {}) => rows.filter((r) => match(r, a.where)).map((r) => ({ ...r })),
    findFirst: async (a = {}) => { const r = find(a.where); return r ? { ...r } : null; },
    findUnique: async (a = {}) => { const r = find(a.where); return r ? { ...r } : null; },
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("nf " + name); Object.assign(row, data); return { ...row }; },
    updateMany: async ({ where, data }) => { let n = 0; for (const r of rows) if (match(r, where)) { Object.assign(r, data); n++; } return { count: n }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => match(r, where)); return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
    groupBy: async ({ by, where }) => { const m = new Map(); for (const r of rows.filter((x) => match(x, where))) m.set(r[by[0]], (m.get(r[by[0]]) || 0) + 1); return [...m].map(([k, n]) => ({ [by[0]]: k, _count: { _all: n } })); },
    upsert: async ({ where, create, update }) => { const r = find(where); if (r) { Object.assign(r, update); return { ...r }; } const row = { id: name + "-" + seq++, createdAt: new Date(), ...create }; rows.push(row); return { ...row }; },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "TRIAL", allowedDomains: [] });
prisma.portalUser = delegate("portalUser", { role: "viewer", status: "invited" });
prisma.portalSession = delegate("portalSession");
prisma.auditLog = delegate("auditLog");
prisma.chatSession = delegate("chatSession"); prisma.chatMessage = delegate("chatMessage");
prisma.chatbotSetting = delegate("chatbotSetting");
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
const { LicenseService } = await import("../dist/app/modules/License/license.service.js");
const guard = await import("../dist/app/modules/Platform/public.guard.js");

let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };

// classified create errors
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "No Domain Shop", mode: "outsider", licenceKey: "wc-outsider-key-1" } });
ok(r.s === 400 && r.j.code === "DOMAIN_REQUIRED", "domain required: " + JSON.stringify(r.j));
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "No Key Shop", mode: "outsider", domain: "nokey.example.com" } });
ok(r.s === 400 && r.j.code === "LICENCE_KEY_REQUIRED" && /new licence key issued in WebCraft/.test(r.j.message), "outsider key required");
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "Insider No Key", mode: "insider", domain: "in.example.com" } });
ok(r.s === 400 && r.j.code === "LICENCE_KEY_REQUIRED" && /parent/.test(r.j.message), "insider parent key required");
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "Bad Mode", mode: "partner", licenceKey: "wc-key-123456", domain: "bad.example.com" } });
ok(r.s === 400 && r.j.code === "MODE_INVALID", "mode classified");
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "Bad Domain", mode: "outsider", licenceKey: "wc-key-123456", domain: "not a domain" } });
ok(r.s === 400 && r.j.code === "DOMAIN_INVALID", "domain classified");
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "Bad Feature", mode: "outsider", licenceKey: "wc-key-123456", domain: "bf.example.com", features: { nope: true } } });
ok(r.s === 400 && r.j.code === "UNKNOWN_FEATURE", "feature classified");

// outsider create e2e
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Outsider Shop", businessType: "shop", mode: "outsider", licenceKey: "wc-outsider-key-1",
  domain: "https://Shop.Outsider.example.com/path", features: { chatbot: true, chatbotGift: true, chatbotShopping: false },
  monthlyCap: 500, rateLimit: 5, ownerEmail: "owner@outsider.example.com",
} });
ok(r.s === 201, "outsider create 201: " + JSON.stringify(r.j));
const O = r.j.data;
ok(O.clientId && O.clientId === O.clientKey && /^ck_/.test(O.clientId), "public clientID issued");
ok(O.mode === "outsider" && O.domain === "shop.outsider.example.com" && O.businessType === "shop", "mode/domain/businessType");
ok(O.monthlyCap === 500 && O.rateLimit === 5 && O.features.chatbotGift === true, "cap/rate/features");
ok(typeof O.clientSecret === "string" && O.clientSecret.startsWith("cs_"), "client secret shown once");
ok(O.installSnippet.includes(O.clientId) && O.installSnippet.includes("chatbotapi.example.com/embed/widget.js"), "install snippet");
ok(O.inviteUrl && O.inviteUrl.startsWith("https://chatbot.example.com/portal?invite="), "portal invite url: " + O.inviteUrl);
ok(O.licenceKeySet === true && !JSON.stringify(O).includes("wc-outsider-key-1"), "licence key hashed, never shown");
ok(!JSON.stringify(stores.clientConfig).includes("wc-outsider-key-1") && !JSON.stringify(stores.clientConfig).includes(O.clientSecret), "key+secret hashed at rest");
ok((await LicenseService.isChatbotEnabled(O.clientId)).enabled === true, "owner-created live before first push");
ok(stores.auditLog.some((a) => a.action === "client.create" && a.clientKey === O.clientId), "create audited");
// secret not repeated in list
r = await call("GET", "/api/dev/clients", { headers: T });
const listed = r.j.data.find((c) => c.id === O.id);
ok(listed && !listed.clientSecret && listed.clientSecretSet === true && listed.clientSecretPrefix, "list shows prefix only");

// insider create (parent key)
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Insider Store", mode: "insider", licenceKey: "parent-project-key-9", domain: "store.insider.example.com",
  features: { chatbot: true }, monthlyCap: null, rateLimit: null,
} });
ok(r.s === 201 && r.j.data.mode === "insider" && r.j.data.licenceCommander === "embedded" && r.j.data.licenceKeySource === "parent-project", "insider parent-key bound");
const I = r.j.data;
ok(I.inviteUrl === null, "no ownerEmail = no invite");

// owner PATCH always editable (outsider + insider)
r = await call("PATCH", `/api/dev/clients/${O.id}`, { headers: T, body: { features: { chatbotShopping: true }, monthlyCap: 900, rateLimit: 7, domain: "new.outsider.example.com" } });
ok(r.s === 200 && r.j.data.features.chatbotShopping === true && r.j.data.monthlyCap === 900 && r.j.data.rateLimit === 7 && r.j.data.domain === "new.outsider.example.com", "outsider owner patch: " + JSON.stringify(r.j));
r = await call("PATCH", `/api/dev/clients/${I.id}`, { headers: T, body: { features: { chatbotReturns: true }, monthlyCap: 100 } });
ok(r.s === 200 && r.j.data.features.chatbotReturns === true && r.j.data.monthlyCap === 100, "insider owner patch");
// status is WebCraft-pushed for outsider/insider
r = await call("PATCH", `/api/dev/clients/${O.id}`, { headers: T, body: { licenseStatus: "SUSPENDED" } });
ok(r.s === 403 && r.j.code === "STATUS_MANAGED_BY_WEBCRAFT", "status patch refused classified");

// push: wrong key, then split fields never overwrite owner fields
const push = (key, body) => call("POST", `/api/internal/license-sync/${O.clientId}`, { body, headers: { authorization: "Bearer " + key } });
r = await push("wrong-key-123456", { status: "ACTIVE" });
ok(r.s === 401 && r.j.code === "INVALID_LICENCE_KEY", "wrong key 401 classified");
r = await push("wc-outsider-key-1", { status: "ACTIVE", planType: "SUBSCRIPTION", tier: "PRO",
  validUntil: "2030-01-31T23:59:59Z", chatbot: false, chatbotGift: false, chatbotMonthlyMessages: 1,
  domain: "evil.example.com", rateLimit: 9999, shopName: "Hijacked", billingStatus: "PAID", maintenanceMode: false });
ok(r.s === 200 && r.j.synced === true, "push ok: " + JSON.stringify(r.j));
ok(r.j.appliedFields.includes("status") && r.j.appliedFields.includes("billingStatus"), "applied fields reported");
ok(r.j.ignoredFields.includes("chatbotGift") && r.j.ignoredFields.includes("chatbotMonthlyMessages") && r.j.ignoredFields.includes("domain"), "ignored owner fields reported");
const rowO = stores.clientConfig.find((c) => c.clientKey === O.clientId);
ok(rowO.features.chatbotGift === true && rowO.features.chatbotMonthlyMessages === 900, "push did not overwrite features/cap");
ok(rowO.allowedDomains[0] === "new.outsider.example.com" && rowO.config.rateLimitPerMin === 7 && rowO.shopName === "Outsider Shop", "push did not overwrite domain/rate/name");
ok(rowO.config.license.billing.billingStatus === "PAID" && rowO.licenseStatus === "ACTIVE", "billing/status applied");
ok(stores.auditLog.some((a) => a.action === "licence.push" && a.clientKey === O.clientId), "push audited");

// status lock / unlock enforcement
r = await push("wc-outsider-key-1", { status: "SUSPENDED", chatbot: true });
ok(r.s === 200 && (await LicenseService.isChatbotEnabled(O.clientId)).enabled === false, "suspend locks");
r = await call("GET", `/api/license/public-config?clientKey=${O.clientId}`, { headers: { origin: "https://new.outsider.example.com" } });
ok(r.j.data.licenceState.locked === true, "public config locked");
r = await push("wc-outsider-key-1", { status: "ACTIVE" });
ok(r.s === 200 && (await LicenseService.isChatbotEnabled(O.clientId)).enabled === true, "active unlocks, owner features intact");
ok((await LicenseService.isFeatureEnabled(O.clientId, "chatbotGift")).enabled === true, "gift still on after pushes");

// unknown client push refused (create in Owner Portal first)
r = await call("POST", "/api/internal/license-sync/unknown-client-99", { body: { status: "ACTIVE" }, headers: { authorization: "Bearer wc-outsider-key-1" } });
ok(r.s === 401 || r.s === 404, "unknown client push refused: " + r.s);

// domain allowlist: copied clientID on wrong domain rejected
guard.__resetPublicGuard();
r = await call("GET", `/api/license/public-config?clientKey=${O.clientId}`, { headers: { origin: "https://copied.example.net" } });
ok(r.s === 403 && r.j.code === "DOMAIN_NOT_ALLOWED", "copied ID wrong domain 403");
r = await call("GET", `/api/license/public-config?clientKey=${O.clientId}`, { headers: { origin: "https://new.outsider.example.com" } });
ok(r.s === 200, "approved domain ok");

// per-client rate limit (owner set 7/min; fresh bucket via new client)
r = await call("PATCH", `/api/dev/clients/${I.id}`, { headers: T, body: { rateLimit: 2 } });
ok(r.s === 200 && r.j.data.rateLimit === 2, "rate patch");
guard.__resetPublicGuard();
let last;
for (let i = 0; i < 3; i++) last = await call("GET", `/api/license/public-config?clientKey=${I.clientId}`, { headers: { origin: "https://store.insider.example.com" } });
ok(last.s === 429 && last.j.code === "RATE_LIMIT_EXCEEDED" && last.j.rateLimitPerMin === 2, "per-client rate 429: " + JSON.stringify(last.j));

// cap enforcement via owner cap (0 = blocked)
r = await call("PATCH", `/api/dev/clients/${I.id}`, { headers: T, body: { monthlyCap: 0, rateLimit: null } });
ok(r.s === 200 && r.j.data.monthlyCap === 0, "cap patch");
guard.__resetPublicGuard();
r = await call("POST", "/api/chat/message", { body: { message: "hello", sessionId: "s-cap" }, headers: { "x-chatbot-client-key": I.clientId, origin: "https://store.insider.example.com" } });
ok(r.s === 200 && r.j.data.limitReached === true, "cap 0 blocks chat: " + JSON.stringify(r.j).slice(0, 200));

// client secret: wrong rejected, correct ok, rotate, revoke
guard.__resetPublicGuard();
r = await call("GET", `/api/license/public-config?clientKey=${O.clientId}`, { headers: { origin: "https://new.outsider.example.com", "x-chatbot-client-secret": "cs_wrong" } });
ok(r.s === 401 && r.j.code === "CLIENT_SECRET_INVALID", "wrong secret 401");
r = await call("GET", `/api/license/public-config?clientKey=${O.clientId}`, { headers: { origin: "https://new.outsider.example.com", "x-chatbot-client-secret": O.clientSecret } });
ok(r.s === 200, "correct secret ok");
r = await call("POST", `/api/dev/clients/${O.id}/secret/rotate`, { headers: T, body: {} });
ok(r.s === 200 && r.j.data.clientSecret && r.j.data.clientSecret !== O.clientSecret, "secret rotate shown once");
const newSecret = r.j.data.clientSecret;
guard.__resetPublicGuard();
r = await call("GET", `/api/license/public-config?clientKey=${O.clientId}`, { headers: { origin: "https://new.outsider.example.com", "x-chatbot-client-secret": O.clientSecret } });
ok(r.s === 401, "old secret dead after rotate");
r = await call("POST", `/api/dev/clients/${O.id}/secret/revoke`, { headers: T, body: {} });
ok(r.s === 200 && r.j.data.clientSecretSet === false && r.j.data.clientSecretRevokedAt, "secret revoke");
guard.__resetPublicGuard();
r = await call("GET", `/api/license/public-config?clientKey=${O.clientId}`, { headers: { origin: "https://new.outsider.example.com", "x-chatbot-client-secret": newSecret } });
ok(r.s === 401 && r.j.code === "CLIENT_SECRET_REVOKED", "revoked secret 401 classified");
ok(stores.auditLog.some((a) => a.action === "client.secret.rotate") && stores.auditLog.some((a) => a.action === "client.secret.revoke"), "secret audited");
ok(stores.auditLog.some((a) => a.action === "client.update"), "update audited");

server.close();
console.log(`owner-model: ${n} assertions pass`);
process.exit(0);
