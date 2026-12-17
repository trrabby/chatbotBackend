// Owner audit read (17 Dec 2026 gap fix): GET /api/dev/audit is UNFILTERED
// (client/licence/owner/portal/knowledge/memory actions), while
// GET /api/dev/memory/audit stays knowledge/memory-only. The Owner Portal
// audit page previously read the memory audit, so it stayed empty for
// client.create/update/secret/licence.push rows.
// Run AFTER `npx tsc`: node tests/owner-audit.mjs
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
  return { s: r.status, j };
};
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const settle = () => new Promise((r) => setTimeout(r, 60)); // audit() is fire-and-forget

// unauthenticated owner audit is refused
let r = await call("GET", "/api/dev/audit");
ok(r.s === 401, "owner audit requires owner sign-in: " + r.s);
r = await call("GET", "/api/dev/memory/audit");
ok(r.s === 401, "memory audit requires owner sign-in: " + r.s);

r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };

r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Audit Shop", mode: "outsider", licenceKey: "wc-audit-key-123",
  domain: "shop.audit.example.com", features: { chatbot: true }, monthlyCap: 100, rateLimit: 5,
} });
ok(r.s === 201, "client create: " + JSON.stringify(r.j));
const C = r.j.data;
r = await call("PATCH", `/api/dev/clients/${C.id}`, { headers: T, body: { monthlyCap: 200 } });
ok(r.s === 200, "client update");
r = await call("POST", `/api/dev/clients/${C.id}/secret/rotate`, { headers: T });
ok(r.s === 200, "secret rotate");
// rows other actors write (licence push / portal / knowledge / memory / other client)
for (const row of [
  { clientKey: C.clientId, actorType: "webcraft", action: "licence.push", entity: "ClientConfig", entityId: C.id, metadata: { status: "ACTIVE" } },
  { clientKey: C.clientId, actorType: "portal", action: "portal.login", metadata: {} },
  { clientKey: C.clientId, actorType: "portal", action: "knowledge.create", entity: "KnowledgeEntry", metadata: {} },
  { clientKey: C.clientId, actorType: "developer", action: "memory.website.run", entity: "MemoryRun", metadata: {} },
  { clientKey: "ck_other_client", actorType: "owner", action: "client.create", entity: "ClientConfig", metadata: {} },
]) stores.auditLog.push({ id: "seed-" + seq++, createdAt: new Date(), actorId: null, entity: null, entityId: null, ip: null, requestId: null, ...row });
await settle();

// unfiltered: every action family present, incl. owner.login (no clientKey)
r = await call("GET", "/api/dev/audit", { headers: T });
ok(r.s === 200 && Array.isArray(r.j.data), "owner audit 200 array");
const actions = r.j.data.map((a) => a.action);
for (const a of ["owner.login", "client.create", "client.update", "client.secret.rotate", "licence.push", "portal.login", "knowledge.create", "memory.website.run"])
  ok(actions.includes(a), "owner audit includes " + a + " (got " + actions.join(",") + ")");
const loginRow = r.j.data.find((a) => a.action === "owner.login");
ok(loginRow.clientKey === null && loginRow.actorType === "owner" && loginRow.createdAt, "owner.login row shape (null clientKey)");
const createRow = r.j.data.find((a) => a.action === "client.create" && a.clientKey === C.clientId);
ok(createRow && createRow.entity === "ClientConfig" && "metadata" in createRow && "ip" in createRow, "client.create row shape");

// clientKey filter: only that client, owner-level + other-client rows excluded
r = await call("GET", `/api/dev/audit?clientKey=${encodeURIComponent(C.clientId)}`, { headers: T });
ok(r.s === 200 && r.j.data.length > 0 && r.j.data.every((a) => a.clientKey === C.clientId), "clientKey filter scopes rows");
ok(!r.j.data.some((a) => a.action === "owner.login"), "clientKey filter excludes owner.login");
ok(r.j.data.some((a) => a.action === "licence.push"), "clientKey filter keeps licence.push");

// limit honoured + clamped
r = await call("GET", "/api/dev/audit?limit=2", { headers: T });
ok(r.j.data.length === 2, "limit=2 returns 2");
r = await call("GET", "/api/dev/audit?limit=1", { headers: T });
ok(r.j.data.length === 1, "limit=1 returns 1");
r = await call("GET", "/api/dev/audit?limit=9999", { headers: T });
ok(r.j.data.length <= 200 && r.j.data.length === stores.auditLog.length, "limit clamped to 200, all rows under cap");

// memory audit unchanged: knowledge/memory only
r = await call("GET", "/api/dev/memory/audit", { headers: T });
ok(r.s === 200 && r.j.data.length === 2 && r.j.data.every((a) => /^(knowledge|memory)\./.test(a.action)),
  "memory audit still knowledge/memory only: " + JSON.stringify(r.j.data.map((a) => a.action)));
r = await call("GET", `/api/dev/memory/audit?clientKey=${encodeURIComponent(C.clientId)}`, { headers: T });
ok(r.j.data.length === 2, "memory audit clientKey filter unchanged");

server.close();
console.log(`owner-audit: ${n} assertions passed`);
