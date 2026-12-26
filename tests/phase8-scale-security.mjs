// Phase 8 backend scale/security (26 Dec 2026, LOCAL ONLY, licence keys: none):
// durable webhook/channel dedupe, owner-token revocation, rate buckets and
// login lockouts (DB tables, restart = memory caches cleared, rows remain);
// strict domain default in production; CORS/prod startup warnings; audit
// pagination/filters; client list pagination/search at 500 clients; secret
// redaction in audit/drafts/webhook payloads + secrets grep over samples;
// XFF spoof resistance (trust-proxy 1 hop, trusted req.ip only);
// cross-client isolation (dedupe/rate/secret/audit).
// Run AFTER `npx tsc`: node tests/phase8-scale-security.mjs
import assert from "node:assert";
import http from "node:http";
import fs from "node:fs";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  NODE_ENV: "development",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.DOMAIN_ALLOWLIST_STRICT; delete process.env.CORS_ORIGINS; delete process.env.TRUST_PROXY;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };
const eq = (a, b, m) => { assert.equal(a, b, m); n++; console.log("ok -", m); };
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

/* ── mock Prisma with operator support ── */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {}; const groupByArgs = [];
function matchVal(rowV, v) {
  if (v && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v)) {
    if ("in" in v) return v.in.includes(rowV);
    if ("contains" in v) return String(rowV ?? "").toLowerCase().includes(String(v.contains).toLowerCase());
    if ("array_contains" in v) return Array.isArray(rowV) && rowV.includes(v.array_contains);
    if ("startsWith" in v) return String(rowV ?? "").startsWith(String(v.startsWith));
    if ("gte" in v && !(new Date(rowV) >= new Date(v.gte))) return false;
    if ("lte" in v && !(new Date(rowV) <= new Date(v.lte))) return false;
    if ("gt" in v && !(new Date(rowV) > new Date(v.gt))) return false;
    if ("lt" in v && !(new Date(rowV) < new Date(v.lt))) return false;
    if (Object.keys(v).every((k) => ["gte", "lte", "gt", "lt", "in", "contains", "startsWith", "mode"].includes(k))) return true;
    return Object.entries(v).every(([k, fv]) => rowV?.[k] === fv);
  }
  if (v instanceof Date) return rowV && new Date(rowV).getTime() === v.getTime();
  return rowV === v;
}
const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
  if (k === "OR") return v.some((w) => match(row, w));
  if (k === "AND") return v.every((w) => match(row, w));
  if (k.includes("_") && v && typeof v === "object" && !(v instanceof Date)
      && !["in", "contains", "startsWith", "gte", "lte", "gt", "lt"].some((op) => op in v))
    return Object.entries(v).every(([fk, fv]) => matchVal(row[fk], fv));
  return matchVal(row[k], v);
});
function delegate(name, defaults = {}, uniqueKeys = []) {
  const rows = stores[name] = stores[name] || [];
  const find = (where) => rows.find((r) => match(r, where)) || null;
  const applyData = (row, data) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === "object" && "increment" in v) row[k] = (Number(row[k]) || 0) + v.increment;
      else row[k] = v;
    }
    row.updatedAt = new Date();
  };
  return {
    findMany: async (a = {}) => {
      let out = rows.filter((r) => match(r, a.where));
      const ob = Array.isArray(a.orderBy) ? a.orderBy : a.orderBy ? [a.orderBy] : [];
      for (const o of [...ob].reverse()) {
        const [f, dir] = Object.entries(o)[0];
        out.sort((x, y) => (x[f] < y[f] ? -1 : x[f] > y[f] ? 1 : 0) * (dir === "desc" ? -1 : 1));
      }
      if (a.skip) out = out.slice(a.skip);
      if (a.take !== undefined) out = out.slice(0, a.take);
      return out.map((r) => ({ ...r }));
    },
    findFirst: async (a = {}) => { const r = find(a.where); return r ? { ...r } : null; },
    findUnique: async (a = {}) => { const r = find(a.where); return r ? { ...r } : null; },
    create: async ({ data }) => {
      for (const uk of uniqueKeys) {
        const fields = uk.split("+");
        if (rows.some((r) => fields.every((f) => r[f] === data[f]))) {
          const e = new Error("Unique constraint failed"); e.code = "P2002"; throw e;
        }
      }
      const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data };
      rows.push(row); return { ...row };
    },
    update: async ({ where, data }) => { const r = find(where); if (!r) throw new Error("nf " + name); applyData(r, data); return { ...r }; },
    updateMany: async ({ where, data }) => { let c = 0; for (const r of rows) if (match(r, where)) { applyData(r, data); c++; } return { count: c }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => match(r, where)); return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
    groupBy: async (a) => {
      groupByArgs.push({ ...a, __delegate: name });
      const m = new Map();
      for (const r of rows.filter((x) => match(x, a.where))) {
        const cur = m.get(r[a.by[0]]) || { count: 0, sum: 0 };
        cur.count++; cur.sum += Number(r.messages) || 0; m.set(r[a.by[0]], cur);
      }
      return [...m].map(([k, c]) => ({ [a.by[0]]: k, _count: { _all: c.count }, _sum: { messages: c.sum } }));
    },
    upsert: async ({ where, create, update }) => {
      const r = find(where);
      if (r) { applyData(r, update); return { ...r }; }
      const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...create };
      rows.push(row); return { ...row };
    },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "ACTIVE", allowedDomains: [] }, ["clientKey"]);
prisma.portalUser = delegate("portalUser", { role: "viewer", status: "invited" });
prisma.portalSession = delegate("portalSession");
prisma.auditLog = delegate("auditLog");
prisma.chatSession = delegate("chatSession"); prisma.chatMessage = delegate("chatMessage");
prisma.chatbotSetting = delegate("chatbotSetting");
prisma.webhookEvent = delegate("webhookEvent", {}, ["provider+eventId"]);
prisma.rateLimitBucket = delegate("rateLimitBucket", {}, ["bucketKey"]);
prisma.revokedToken = delegate("revokedToken", {}, ["tokenHash"]);
prisma.usageMonthly = delegate("usageMonthly");
prisma.$queryRaw = async () => [{ "?column?": 1 }];

const durable = await import("../dist/shared/durable-state.js");
const { claimChannelEventDurable, __resetChannelDedupe } = await import("../dist/app/modules/Channels/activity.js");
const { claimEventDurable, __resetFbDedupe } = await import("../dist/app/modules/Facebook/facebook.service.js");

/* ── redaction / proxy / strict / warnings (pure) ── */
const red = durable.redactSecrets({
  apiKey: "sk-live-1234567890abcdef", licenceKey: "wc-secret-key-123", ok: "hello",
  nested: { token: "t", note: "Bearer abcdefgh12345678 and sk-abcdefgh12345678" },
  list: [{ password: "p" }, "https://x.example/?access_token=abc123&y=1"],
});
ok(!JSON.stringify(red).includes("sk-live") && !JSON.stringify(red).includes("wc-secret")
  && !JSON.stringify(red).includes("abcdefgh12345678") && !JSON.stringify(red).includes("abc123"),
  "redactSecrets: keys + Bearer/sk-/query-token shapes scrubbed");
eq(red.ok, "hello", "redactSecrets keeps ordinary values");
eq(durable.trustProxySetting({}), 1, "trust proxy default = 1 hop (Dokploy/Traefik)");
eq(durable.trustProxySetting({ TRUST_PROXY: "false" }), false, "TRUST_PROXY=false direct exposure");
eq(durable.trustProxySetting({ TRUST_PROXY: "2" }), 2, "TRUST_PROXY numeric hops");
eq(durable.clientIp({ ip: "203.0.113.9", header: () => "1.1.1.1" }), "203.0.113.9",
  "clientIp uses trusted req.ip, ignores raw XFF header");
eq(durable.domainStrictEnabled({ NODE_ENV: "production" }), true, "domain strict default ON in production");
eq(durable.domainStrictEnabled({ NODE_ENV: "development" }), false, "domain strict default off in development");
eq(durable.domainStrictEnabled({ NODE_ENV: "production", DOMAIN_ALLOWLIST_STRICT: "false" }), false, "explicit false opts out");
const warns = durable.startupSecurityWarnings({ NODE_ENV: "production", LICENSE_MODE: "enforce" });
ok(warns.some((w) => w.includes("CORS_ORIGINS is unset")), "prod CORS warning when CORS_ORIGINS unset");
ok(durable.startupSecurityWarnings({ NODE_ENV: "production", LICENSE_MODE: "enforce", CORS_ORIGINS: "https://chatbot.example.com" })
  .every((w) => !w.includes("CORS_ORIGINS is unset")), "no CORS warning when origins configured");
ok(durable.startupSecurityWarnings({ NODE_ENV: "production", TRUST_PROXY: "true" }).some((w) => w.includes("TRUST_PROXY=true")),
  "prod warning for TRUST_PROXY=true");
eq(durable.startupSecurityWarnings({ NODE_ENV: "development" }).length, 0, "no prod warnings in development");

/* ── durable dedupe: restart simulation + cross-client + failed reclaim ── */
let c = await claimChannelEventDurable("fb:ck_a:mid:m1", "ck_a");
ok(c === true, "channel event first claim wins");
__resetChannelDedupe(); durable.__resetDurableMemory(); // restart: memory gone, DB row remains
c = await claimChannelEventDurable("fb:ck_a:mid:m1", "ck_a");
ok(c === false, "channel dedupe survives restart (DB row)");
c = await claimChannelEventDurable("fb:ck_b:mid:m1", "ck_b");
ok(c === true, "same Meta id under another client is independent (isolation)");
ok(await claimEventDurable("comment:c9") === true, "legacy FB first claim");
__resetFbDedupe(); durable.__resetDurableMemory();
ok(await claimEventDurable("comment:c9") === false, "legacy FB dedupe survives restart");
const env1 = await durable.claimDurableEvent("facebook", "evt-fail", { payload: { token: "sekret-value", text: "hi" } });
ok(env1.claimed && env1.persisted, "webhook envelope claimed+persisted");
const stored = stores.webhookEvent.find((r) => r.eventId === "evt-fail");
ok(!JSON.stringify(stored.payload).includes("sekret-value"), "stored webhook payload secret-redacted");
ok((await durable.claimDurableEvent("facebook", "evt-fail")).claimed === false, "envelope duplicate refused");
stored.status = "failed";
ok((await durable.claimDurableEvent("facebook", "evt-fail")).claimed === true, "failed envelope reclaimable on Meta retry");
ok((await durable.claimDurableEvent("facebook", "evt-fail")).claimed === false, "reclaimed envelope dedupes again");

/* ── durable rate buckets ── */
let hit = await durable.hitRateBucket("chat", "ck_a|203.0.113.1", 2, 60_000, { clientKey: "ck_a" });
ok(hit.allowed && hit.persisted && hit.remaining === 1, "rate bucket hit 1 persisted");
hit = await durable.hitRateBucket("chat", "ck_a|203.0.113.1", 2, 60_000, { clientKey: "ck_a" });
ok(hit.allowed && hit.remaining === 0, "rate bucket hit 2 at limit");
durable.__resetDurableMemory(); // restart
hit = await durable.hitRateBucket("chat", "ck_a|203.0.113.1", 2, 60_000, { clientKey: "ck_a" });
ok(!hit.allowed && hit.persisted && hit.retryAfterSec > 0, "rate bucket survives restart, 429 semantics");
hit = await durable.hitRateBucket("chat", "ck_b|203.0.113.1", 2, 60_000, { clientKey: "ck_b" });
ok(hit.allowed, "other client bucket unaffected (isolation)");
hit = await durable.hitRateBucket("chat", "ck_a|203.0.113.1", 2, 60_000, { clientKey: "ck_a", now: Date.now() + 61_000 });
ok(hit.allowed, "rate bucket window rollover allows again");

/* ── HTTP app ── */
const appMod = await import("../dist/app.js");
const app = appMod.default?.default ?? appMod.default;
const server = http.createServer(app).listen(0, "127.0.0.1");
await new Promise((r) => server.on("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const call = async (method, path, { body, headers = {} } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch { /* none */ }
  return { s: r.status, j, headers: r.headers };
};
const settle = () => new Promise((r) => setTimeout(r, 60));

/* XFF spoof: trust-proxy=1 => identity is the RIGHTMOST XFF entry (the one
   the proxy appended); varying the spoofed prefix must not mint a new
   login identity, so the lockout still applies. */
for (let i = 0; i < 5; i++) {
  const r = await call("POST", "/api/dev/login", {
    body: { username: "dev", password: "wrong" },
    headers: { "x-forwarded-for": `198.51.100.${i}, 203.0.113.77` },
  });
  eq(r.s, 401, `wrong login ${i + 1} refused`);
}
let r = await call("POST", "/api/dev/login", {
  body: { username: "dev", password: "devpass123" },
  headers: { "x-forwarded-for": "10.0.0.99, 203.0.113.77" },
});
eq(r.s, 429, "correct password still locked; spoofed XFF prefix does not escape lockout");
eq(r.j.code, "DEV_LOGIN_LOCKED", "lockout code");
const devAuth = await import("../dist/app/modules/Developer/dev.auth.js");
devAuth.__resetLoginGuard(); durable.__resetDurableMemory(); // restart
r = await call("POST", "/api/dev/login", {
  body: { username: "dev", password: "devpass123" },
  headers: { "x-forwarded-for": "203.0.113.77" },
});
eq(r.s, 429, "login lockout survives restart (durable bucket)");

/* owner login (different IP) + revocation durability */
r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" }, headers: { "x-forwarded-for": "203.0.113.78" } });
eq(r.s, 200, "owner login from unlocked IP");
const T = { authorization: "Bearer " + r.j.data.token, "x-forwarded-for": "203.0.113.78" };
r = await call("GET", "/api/dev/clients", { headers: T });
eq(r.s, 200, "owner token works before logout");
r = await call("POST", "/api/dev/logout", { headers: T, body: {} });
ok(r.s === 200 && r.j.data.revoked === true, "logout revokes token");
ok(stores.revokedToken.length === 1 && !JSON.stringify(stores.revokedToken).includes(T.authorization.slice(7)),
  "revocation persisted as hash only");
r = await call("GET", "/api/dev/clients", { headers: T });
eq(r.s, 401, "revoked token refused");
devAuth.__resetRevokedCache(); // restart: cache empty
eq(await devAuth.refreshRevokedTokens(), true, "revocation cache refresh from DB");
r = await call("GET", "/api/dev/clients", { headers: T });
eq(r.s, 401, "revoked token still refused after restart");
ok(!devAuth.verifyDeveloperToken(T.authorization.slice(7)), "verifyDeveloperToken sees durable revocation");

/* fresh owner token for list/audit sections */
r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" }, headers: { "x-forwarded-for": "203.0.113.79" } });
const T2 = { authorization: "Bearer " + r.j.data.token };

/* ── 500-client list: pagination/search/filter/perf ── */
const t0 = Date.now();
for (let i = 0; i < 500; i++) {
  stores.clientConfig.push({
    id: "client-" + i, clientKey: "ck_" + String(i).padStart(4, "0"),
    shopName: (i === 499 ? "Needle Unique Shop" : "Shop Number " + i),
    shopApiBaseUrl: null, businessType: i % 2 ? "school" : "ecommerce",
    features: i < 10 ? { chatbot: true, chatbotMonthlyMessages: 100 } : { chatbot: true },
    licenseStatus: i % 10 === 0 ? "SUSPENDED" : "ACTIVE",
    validUntil: null, licenceCommander: i % 3 === 0 ? "embedded" : i % 3 === 1 ? "webcraft-standalone" : "admin-only",
    allowedDomains: i < 5 ? [] : [`shop${i}.example.com`],
    config: { ownerManaged: true, ...(i < 5 ? {} : { domain: `shop${i}.example.com` }), rateLimitPerMin: 60,
      clientSecret: { hash: "hash-should-never-leak-" + i, prefix: "cs_abc", createdAt: "2026-01-01", revokedAt: null } },
    createdAt: new Date(Date.now() - (500 - i) * 1000), updatedAt: new Date(),
  });
}
for (let i = 0; i < 30; i++) stores.chatSession.push({ id: "sess-" + i, clientKey: "ck_0499", createdAt: new Date() });
/* cap-risk seed: ck_0000..0007 at 90/100 used, ck_0008/0009 at 10/100 */
const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
for (let i = 0; i < 10; i++) stores.usageMonthly.push({ id: "um-" + i,
  clientKey: "ck_" + String(i).padStart(4, "0"), month: monthStart, channel: "all",
  messages: i < 8 ? 90 : 10, createdAt: new Date(), updatedAt: new Date() });
stores.portalUser.push({ id: "pu-needle", clientKey: "ck_0499", email: "needle-owner@example.com",
  username: "needleowner", role: "owner", status: "active", createdAt: new Date(), updatedAt: new Date() });
/* service guards raw/email/usage queries on DATABASE_URL (mock delegates
   above answer them; the raw domain query fails over to array_contains) */
process.env.DATABASE_URL = "postgresql://mock:mock@127.0.0.1:1/mock";
const listStart = Date.now();
r = await call("GET", "/api/dev/clients", { headers: T2 });
const listMs = Date.now() - listStart;
eq(r.s, 200, "client list 200 at 500 clients");
eq(r.j.data.length, 100, "default limit 100");
eq(r.j.pagination.total, 500, "pagination total 500");
eq(r.j.pagination.totalPages, 5, "pagination totalPages");
ok(r.j.pagination.hasMore === true, "hasMore on page 1");
ok(listMs < 2000, `500-client list page fast (${listMs}ms)`);
ok(!JSON.stringify(r.j).includes("hash-should-never-leak"), "client secret hash never in list response");
const gb = [...groupByArgs].reverse().find((g) => g.__delegate === "chatSession");
ok(Array.isArray(gb?.where?.clientKey?.in) && gb.where.clientKey.in.length <= 100,
  "session count groupBy scoped to page clientKeys only");
r = await call("GET", "/api/dev/clients?page=5&limit=100", { headers: T2 });
eq(r.j.data.length, 100, "page 5 full");
ok(r.j.pagination.hasMore === false, "no hasMore on last page");
r = await call("GET", "/api/dev/clients?search=Needle%20Unique", { headers: T2 });
eq(r.j.pagination.total, 1, "search narrows to 1");
eq(r.j.data[0].clientKey, "ck_0499", "search finds the needle client");
eq(r.j.data[0].stats.sessions, 30, "session stats for searched client");
r = await call("GET", "/api/dev/clients?status=SUSPENDED&limit=500", { headers: T2 });
eq(r.j.pagination.total, 50, "status filter (50 suspended)");
r = await call("GET", "/api/dev/clients?mode=insider&limit=500", { headers: T2 });
ok(r.j.data.every((c) => c.mode === "insider") && r.j.pagination.total === 167, "mode filter insider");
r = await call("GET", "/api/dev/clients?businessType=school&limit=500", { headers: T2 });
eq(r.j.pagination.total, 250, "businessType filter");
r = await call("GET", "/api/dev/clients?page=2&pageSize=10&q=Shop%20Number&status=ACTIVE&mode=outsider", { headers: T2 });
ok(r.j.data.length === 10 && r.j.pagination.pageSize === 10 && r.j.pagination.page === 2
  && r.j.total === r.j.pagination.total && r.j.counts.total === r.j.total && r.j.counts.returned === 10
  && r.j.data.every((c) => c.mode === "outsider" && c.licenseStatus === "ACTIVE"),
  "canonical frontend params page/pageSize/q/status/mode + total/counts");
r = await call("GET", "/api/dev/clients?pageSize=20", { headers: T2 });
ok(r.j.counts.total === 500 && r.j.counts.returned === 20 && r.j.counts.active === 450
  && r.j.counts.insider === 167 && r.j.counts.outsider === 167 && r.j.counts.legacy === 166
  && r.j.counts.capRisk === 8 && r.j.counts.missingDomain === 5
  && r.j.page === 1 && r.j.pageSize === 20,
  "counts KPI over filtered set: active/insider/outsider/legacy/capRisk/missingDomain");
r = await call("GET", "/api/dev/clients?mode=legacy&limit=500", { headers: T2 });
ok(r.j.pagination.total === 166 && r.j.data.every((c) => c.mode === "admin-only" && c.licenceCommander === "admin-only"),
  "mode=legacy maps to admin-only (frontend canonical)");
r = await call("GET", "/api/dev/clients?mode=all&status=all&limit=5", { headers: T2 });
eq(r.j.pagination.total, 500, "mode=all/status=all mean no filter");
r = await call("GET", "/api/dev/clients?q=shop499.example.com", { headers: T2 });
ok(r.j.pagination.total === 1 && r.j.data[0].clientKey === "ck_0499", "q matches exact domain");
r = await call("GET", "/api/dev/clients?q=needle-owner@example.com", { headers: T2 });
ok(r.j.pagination.total === 1 && r.j.data[0].clientKey === "ck_0499", "q matches portal owner email");
r = await call("GET", "/api/dev/clients?q=Needle%20Unique&search=Shop%20Number&pageSize=7&limit=3", { headers: T2 });
ok(r.j.pagination.total === 1 && r.j.pagination.pageSize === 7,
  "canonical q/pageSize win over legacy search/limit when both sent");
r = await call("GET", "/api/dev/clients?search=Needle%20Unique&limit=3", { headers: T2 });
ok(r.j.pagination.total === 1 && r.j.pagination.pageSize === 3, "legacy search/limit aliases still work");
r = await call("GET", "/api/dev/clients?q=ck_0000", { headers: T2 });
ok(r.j.data[0].usage?.messagesThisMonth === 90 && r.j.data[0].messagesThisMonth === 90
  && r.j.data[0].monthlyCap === 100, "row carries usage.messagesThisMonth vs cap");
r = await call("GET", "/api/dev/clients?limit=9999", { headers: T2 });
eq(r.j.pagination.limit, 500, "limit clamped to 500");
console.log(`seed+list section ${Date.now() - t0}ms`);

/* ── audit pagination/filters + redaction ── */
const { audit } = await import("../dist/app/modules/Platform/platform.audit.js");
await audit({ clientKey: "ck_0001", actorType: "owner", action: "client.secret.rotate",
  metadata: { clientSecret: "cs_should-not-store", note: "Bearer abcdefgh12345678" } });
await settle();
const secretRow = stores.auditLog.find((x) => x.action === "client.secret.rotate");
ok(secretRow && !JSON.stringify(secretRow.metadata).includes("cs_should-not-store")
  && !JSON.stringify(secretRow.metadata).includes("abcdefgh12345678"),
  "audit metadata secret-redacted before storage");
for (let i = 0; i < 60; i++) {
  stores.auditLog.push({ id: "audit-seed-" + i, clientKey: i % 2 ? "ck_0001" : "ck_0002",
    actorType: i % 3 ? "owner" : "portal", actorId: "actor-" + i,
    action: i % 4 ? "client.update" : "licence.push", entity: "ClientConfig", entityId: "e" + i,
    metadata: { apiKey: "sk-seeded-secret-123456" }, ip: "203.0.113.1", requestId: null,
    createdAt: new Date(Date.now() - i * 60_000) });
}
r = await call("GET", "/api/dev/audit?pageSize=10&page=2&action=client.update&actorType=owner&clientKey=ck_0001", { headers: T2 });
ok(r.j.pagination.pageSize === 10 && r.j.total === r.j.counts.total
  && r.j.data.every((a) => a.action === "client.update" && a.actorType === "owner" && a.clientKey === "ck_0001"),
  "canonical audit params page/pageSize/action/actorType/clientKey + total/counts");
r = await call("GET", "/api/dev/audit?limit=10&page=2", { headers: T2 });
eq(r.j.data.length, 10, "audit page 2 size");
ok(r.j.pagination.total >= 60 && r.j.pagination.hasMore, "audit pagination meta");
ok(!JSON.stringify(r.j).includes("sk-seeded-secret"), "audit metadata redacted on read (pre-existing rows)");
r = await call("GET", "/api/dev/audit?clientKey=ck_0001&limit=200", { headers: T2 });
ok(r.j.data.every((a) => a.clientKey === "ck_0001"), "audit clientKey filter isolates client");
r = await call("GET", "/api/dev/audit?actionPrefix=licence.&limit=200", { headers: T2 });
ok(r.j.data.length > 0 && r.j.data.every((a) => a.action.startsWith("licence.")), "audit actionPrefix filter");
r = await call("GET", "/api/dev/audit?actorType=portal&limit=200", { headers: T2 });
ok(r.j.data.every((a) => a.actorType === "portal"), "audit actorType filter");
r = await call("GET", "/api/dev/audit?search=actor-7&limit=200", { headers: T2 });
ok(r.j.data.length >= 1 && r.j.data.every((a) => JSON.stringify(a).includes("actor-7")), "audit search filter");
r = await call("GET", "/api/dev/audit?q=actor-7&search=licence.push&pageSize=200&limit=5", { headers: T2 });
ok(r.j.pagination.pageSize === 200 && r.j.data.length >= 1
  && r.j.data.every((a) => JSON.stringify(a).includes("actor-7")),
  "audit canonical q/pageSize win over legacy search/limit");
r = await call("GET", "/api/dev/audit?q=portal&pageSize=200", { headers: T2 });
ok(r.j.data.length > 0 && r.j.data.every((a) => a.actorType === "portal"), "audit q searches actorType");
r = await call("GET", "/api/dev/audit?action=all&actorType=all&limit=5", { headers: T2 });
ok(r.j.pagination.total >= 60 && r.j.page === 1 && r.j.pageSize === 5,
  "audit action=all/actorType=all mean no filter + top-level page/pageSize");
const from = new Date(Date.now() - 5 * 60_000).toISOString();
r = await call("GET", `/api/dev/audit?from=${encodeURIComponent(from)}&limit=200`, { headers: T2 });
ok(r.j.data.every((a) => new Date(a.createdAt) >= new Date(from)), "audit from-date filter");

/* ── strict domain default + cross-client secret isolation ── */
const { publicClientGuard, hashClientSecret, invalidateAllowedDomains } =
  await import("../dist/app/modules/Platform/public.guard.js");
stores.clientConfig.push(
  { id: "guard-a", clientKey: "ck_guard_a", shopName: "A", features: {}, licenseStatus: "ACTIVE",
    allowedDomains: ["a.example.com"], config: { clientSecret: { hash: hashClientSecret("cs_a_secret"), revokedAt: null } },
    createdAt: new Date(), updatedAt: new Date() },
  { id: "guard-b", clientKey: "ck_guard_b", shopName: "B", features: {}, licenseStatus: "ACTIVE",
    allowedDomains: ["b.example.com"], config: { clientSecret: { hash: hashClientSecret("cs_b_secret"), revokedAt: null } },
    createdAt: new Date(), updatedAt: new Date() },
);
async function guard(headers) {
  invalidateAllowedDomains();
  let status = 0, body = null, nexted = false;
  const req = { header: (h) => headers[h.toLowerCase()], query: {}, body: {}, ip: "203.0.113.50" };
  const res = { setHeader() {}, status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  await publicClientGuard(req, res, () => { nexted = true; });
  return { status, body, nexted };
}
process.env.NODE_ENV = "production"; delete process.env.DOMAIN_ALLOWLIST_STRICT;
let g = await guard({ "x-chatbot-client-key": "ck_guard_a" });
eq(g.status, 403, "production default: no-Origin call refused (strict)");
g = await guard({ "x-chatbot-client-key": "ck_guard_a", "x-chatbot-client-secret": "cs_a_secret" });
ok(g.nexted, "production strict: verified secret still passes (SDK)");
g = await guard({ "x-chatbot-client-key": "ck_guard_b", origin: "https://b.example.com", "x-chatbot-client-secret": "cs_a_secret" });
eq(g.status, 401, "client A secret does not authenticate client B (isolation)");
g = await guard({ "x-chatbot-client-key": "ck_guard_a", origin: "https://b.example.com" });
eq(g.status, 403, "client A key on client B domain refused");
process.env.DOMAIN_ALLOWLIST_STRICT = "false";
g = await guard({ "x-chatbot-client-key": "ck_guard_a" });
ok(g.nexted, "explicit DOMAIN_ALLOWLIST_STRICT=false opts out in production");
process.env.NODE_ENV = "development"; delete process.env.DOMAIN_ALLOWLIST_STRICT;

/* ── secrets grep over samples/docs ── */
const sampleFiles = ["README.md", "API-CONTRACT.md", ".env.example", "WEBCRAFT-CONNECT.md", "FB-SETUP.md", "SCHEMA.md"];
const secretPatterns = [/\bsk-[A-Za-z0-9_-]{20,}/, /\bAIza[0-9A-Za-z_-]{30,}/, /\bEAAB[A-Za-z0-9]{30,}/,
  /\bghp_[A-Za-z0-9]{30,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
for (const f of sampleFiles) {
  const text = read(f);
  ok(!secretPatterns.some((re) => re.test(text)), `no real-looking secret in ${f}`);
}
ok(read("src/app.ts").includes("trustProxySetting()"), "app uses trust-proxy setting (not trust-all)");
ok(!/header\("x-forwarded-for"\)/.test(read("src/app/modules/Platform/public.guard.ts")), "guard never reads raw XFF");
const readme = read("README.md");
ok(readme.includes("Phase 8") && readme.includes("revoked_tokens"), "README Phase 8 durable-state section");
ok(readme.includes("TRUST_PROXY"), "README documents TRUST_PROXY");
ok(read("FEATURE-CHECKLIST.md").includes("Phase 8"), "checklist Phase 8 rows");
ok(read("API-CONTRACT.md").includes("pagination"), "API contract pagination documented");
ok(fs.existsSync(new URL("../prisma/migrations/20261229000000_phase8_scale_security/migration.sql", import.meta.url)),
  "phase8 additive migration exists");

server.close();
console.log(`phase8-scale-security: ${n} assertions passed`);
process.exit(0);
