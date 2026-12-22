// §18.10 PWA offline queue sync — backend: idempotency dedupe/replay,
// version conflicts, audit, online-only rejection, auth.
// Run AFTER `npx tsc`: node tests/offline-sync.mjs
import assert from "node:assert";
import { createHash, randomUUID } from "node:crypto";
import http from "node:http";
let checks = 0;
const ok = (c, m) => { checks++; assert.ok(c, m); };
const eq = (a, b, m) => { checks++; assert.equal(a, b, m); };
Object.assign(process.env, {
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "open",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-offline-sync", SETTINGS_CACHE_TTL_MS: "0",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;

const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === "OR") return v.some((w) => match(row, w));
    if (v && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v) && !("in" in v) && !("contains" in v))
      return Object.entries(v).every(([fk, fv]) => row[fk] === fv);
    if (v && typeof v === "object" && "in" in v) return v.in.includes(row[k]);
    if (v && typeof v === "object" && "contains" in v) return String(row[k] || "").toLowerCase().includes(String(v.contains).toLowerCase());
    return v === null ? row[k] === null || row[k] === undefined : row[k] === v;
  });
  const find = (where) => rows.find((r) => match(r, where)) || null;
  const withInclude = (r, a) => r ? { ...r,
    ...(a?.include?.user ? { user: (stores.portalUser || []).find((u) => u.id === r.userId) } : {}),
    ...(a?.include?._count ? { _count: { chunks: (stores.knowledgeChunk || []).filter((c) => c.entryId === r.id).length } } : {}),
  } : null;
  return {
    rows,
    findMany: async (a = {}) => rows.filter((r) => match(r, a.where)).slice(0, a.take || 10000).map((r) => withInclude(r, a)),
    findFirst: async (a = {}) => withInclude(find(a.where), a),
    findUnique: async (a = {}) => withInclude(find(a.where), a),
    create: async ({ data }) => {
      if (name === "offlineSyncOperation" && rows.some((r) => r.actorScope === data.actorScope && r.idempotencyKey === data.idempotencyKey)) {
        const e = new Error("unique"); e.code = "P2002"; throw e;
      }
      const row = { id: `${name}-${seq++}`, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(data) };
      rows.push(row); return { ...row };
    },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: `${name}-${seq++}`, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(d) }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) { const e = new Error("nf"); e.code = "P2025"; throw e; } Object.assign(row, structuredClone(data)); row.updatedAt = new Date(); return { ...row }; },
    updateMany: async ({ where, data }) => { let n = 0; for (const r of rows) if (match(r, where)) { Object.assign(r, data); n++; } return { count: n }; },
    upsert: async ({ where, create, update }) => { const row = find(where); if (row) { Object.assign(row, structuredClone(update)); row.updatedAt = new Date(); return { ...row }; } const r = { id: `${name}-${seq++}`, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(create) }; rows.push(r); return { ...r }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => match(r, where)); if (i < 0) { const e = new Error("nf"); e.code = "P2025"; throw e; } return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where } = {}) => { const before = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (!where || match(rows[i], where)) rows.splice(i, 1); return { count: before - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
  };
}
for (const n of ["clientConfig", "chatbotSetting", "portalUser", "portalSession", "auditLog",
  "knowledgeEntry", "knowledgeChunk", "faqEntry", "offlineSyncOperation", "licenceSnapshot", "ownerUser"])
  prisma[n] = delegate(n);
prisma.$queryRaw = async () => [{ "?column?": 1 }];

const CK = "client-offline";
stores.clientConfig.push({ id: "client-row-1", clientKey: CK, shopName: "Offline Shop", allowedDomains: [],
  features: {}, config: {}, status: "active", licenseStatus: "ACTIVE", createdAt: new Date(), updatedAt: new Date() });
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
function portalSession(role) {
  const user = { id: `user-${role}`, clientKey: CK, email: `${role}@offline.test`, username: role,
    name: role, role, status: "active", mustChangePassword: false, createdAt: new Date(), updatedAt: new Date() };
  stores.portalUser.push(user);
  const token = `tok-${role}-${randomUUID()}`;
  stores.portalSession.push({ id: `sess-${role}`, userId: user.id, clientKey: CK, tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + 3600_000), revokedAt: null, createdAt: new Date(), updatedAt: new Date() });
  return { authorization: `Bearer ${token}` };
}
const STAFF = portalSession("staff"), VIEWER = portalSession("viewer");

const appMod = await import("../dist/app.js");
const app = appMod.default?.default ?? appMod.default;
const server = http.createServer(app).listen(0, "127.0.0.1");
await new Promise((r) => server.on("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
async function call(method, path, { headers = {}, body } = {}) {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  return { s: res.status, j };
}
const tick = () => new Promise((r) => setTimeout(r, 30));
const auditActions = () => stores.auditLog.map((r) => r.action);

/* ── auth ── */
let r = await call("POST", "/api/portal/offline-sync", { body: { idempotencyKey: "k0", kind: "memory-draft", payload: { title: "Xy", body: "z" } } });
eq(r.s, 401, "portal offline-sync unauthenticated 401");
r = await call("POST", "/api/portal/offline-sync", { headers: VIEWER, body: { idempotencyKey: "k0", kind: "memory-draft", payload: { title: "Xy", body: "z" } } });
eq(r.s, 403, "viewer cannot sync drafts");
r = await call("POST", "/api/dev/offline-sync", { body: { idempotencyKey: "k0", kind: "memory-draft", payload: { clientKey: CK, title: "Xy", body: "z" } } });
eq(r.s, 401, "owner offline-sync unauthenticated 401");

/* ── memory-draft: apply + replay dedupe ── */
const memOp = { idempotencyKey: "mem-1", kind: "memory-draft", offlineQueued: true, queuedAt: new Date().toISOString(),
  payload: { title: "Delivery info", body: "Delivery inside Dhaka 60 BDT.", status: "published" } };
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF, body: memOp });
eq(r.s, 200, "memory-draft applied: " + JSON.stringify(r.j));
eq(r.j.data.status, "applied", "status applied");
eq(r.j.data.result.entry.status, "draft", "status forced draft (publish online-only)");
const entryId = r.j.data.entityId, v1 = r.j.data.version;
ok(entryId && v1, "entityId + version returned");
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF, body: memOp });
eq(r.s, 200, "replay 200");
eq(r.j.data.status, "replayed", "replay status");
eq(r.j.data.entityId, entryId, "replay returns same entity");
eq(stores.knowledgeEntry.length, 1, "no duplicate memory entry on replay");

/* same key, different payload */
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF,
  body: { ...memOp, payload: { title: "Other title", body: "changed" } } });
eq(r.s, 409, "key reuse 409"); eq(r.j.code, "IDEMPOTENCY_KEY_REUSED", "key reuse code");
eq(stores.knowledgeEntry.length, 1, "key reuse wrote nothing");

/* memory update: correct baseVersion applies, stale conflicts */
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF,
  body: { idempotencyKey: "mem-2", kind: "memory-draft", baseVersion: v1,
    payload: { entryId, title: "Delivery info", body: "Delivery inside Dhaka 70 BDT." } } });
eq(r.j.data.status, "applied", "memory update with baseVersion applied: " + JSON.stringify(r.j));
const v2 = r.j.data.version; ok(v2 !== v1, "version moved after update");
const conflictOp = { idempotencyKey: "mem-3", kind: "memory-draft", baseVersion: v1,
  payload: { entryId, title: "Delivery info", body: "STALE overwrite attempt" } };
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF, body: conflictOp });
eq(r.s, 409, "stale baseVersion 409"); eq(r.j.code, "VERSION_CONFLICT", "conflict code");
eq(r.j.data.error.serverVersion, v2, "conflict carries serverVersion");
ok(r.j.data.error.serverState?.body?.includes("70 BDT"), "conflict carries server draft");
ok(!stores.knowledgeEntry[0].body.includes("STALE"), "conflict did not overwrite");
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF, body: conflictOp });
eq(r.s, 409, "conflict replay same 409"); eq(r.j.data.status, "conflict", "conflict replay stored");

/* ── reply-draft: candidate only + dedupe + conflict ── */
const replyOp = { idempotencyKey: "rep-1", kind: "reply-draft",
  payload: { question: "Delivery charge koto?", answer: "Dhaka inside 70 BDT.", status: "approved" } };
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF, body: replyOp });
eq(r.j.data.status, "applied", "reply-draft applied: " + JSON.stringify(r.j));
eq(r.j.data.result.status, "candidate", "reply forced candidate (approval online-only)");
const faqId = r.j.data.entityId, fv1 = r.j.data.version;
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF, body: replyOp });
eq(r.j.data.status, "replayed", "reply replay deduped");
eq(stores.faqEntry.length, 1, "no duplicate FAQ on replay");
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF,
  body: { idempotencyKey: "rep-2", kind: "reply-draft", baseVersion: "1999-01-01T00:00:00.000Z#0",
    payload: { faqId, question: "Delivery charge koto?", answer: "stale" } } });
eq(r.s, 409, "reply stale version conflict");
ok(stores.faqEntry[0].answer.includes("70"), "reply conflict did not overwrite");

/* ── settings-draft: secrets stripped, version, conflict ── */
const setOp = { idempotencyKey: "set-1", kind: "settings-draft", baseVersion: "0",
  payload: { values: { chatbot_title: "Offline Title", chatbot_ai_api_key: "sk-secret-value" } } };
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF, body: setOp });
eq(r.j.data.status, "applied", "settings-draft applied: " + JSON.stringify(r.j));
eq(r.j.data.version, "1", "settings draft version 1");
ok(r.j.data.result.strippedSecretKeys.includes("chatbot_ai_api_key"), "secret stripped+reported");
ok(!JSON.stringify(stores.clientConfig[0].config).includes("sk-secret-value"), "secret never stored in draft");
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF, body: setOp });
eq(r.j.data.status, "replayed", "settings replay deduped");
eq(stores.clientConfig[0].config.settingsDraft.version, 1, "replay did not re-save draft");
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF,
  body: { idempotencyKey: "set-2", kind: "settings-draft", baseVersion: "0", payload: { values: { chatbot_title: "Stale" } } } });
eq(r.s, 409, "settings stale baseVersion conflict");
eq(r.j.data.error.serverVersion, "1", "settings conflict serverVersion");
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF,
  body: { idempotencyKey: "set-3", kind: "settings-draft", baseVersion: "1", payload: { values: { chatbot_title: "Newer" } } } });
eq(r.j.data.version, "2", "settings draft version increments");

/* ── batch + invalid ops ── */
const batch = { operations: [
  { idempotencyKey: "bat-1", kind: "memory-draft", payload: { title: "Returns", body: "7 day returns." } },
  { idempotencyKey: "bat-2", kind: "reply-draft", payload: { question: "Return policy?", answer: "7 days." } },
  { kind: "memory-draft", payload: { title: "No key", body: "x" } },
  { idempotencyKey: "bat-4", kind: "licence-change", payload: {} },
] };
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF, body: batch });
eq(r.s, 200, "batch 200");
eq(r.j.data.summary.applied, 2, "batch applied 2");
eq(r.j.data.summary.rejected, 2, "batch rejected missing-key + unknown kind");
eq(r.j.data.results[2].error.code, "IDEMPOTENCY_KEY_REQUIRED", "missing key code");
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF, body: { operations: batch.operations.slice(0, 2) } });
eq(r.j.data.summary.replayed, 2, "batch replay all replayed");
eq(stores.knowledgeEntry.length, 2, "batch replay no duplicates (memory)");
eq(stores.faqEntry.length, 2, "batch replay no duplicates (reply)");

/* portal cannot name another client */
r = await call("POST", "/api/portal/offline-sync", { headers: STAFF,
  body: { idempotencyKey: "x-1", kind: "memory-draft", payload: { clientKey: "someone-else", title: "Nope nope", body: "x" } } });
eq(r.s, 403, "portal cross-client sync rejected");

/* ── owner sync: platform settings draft + client memory draft ── */
r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
eq(r.s, 200, "owner login"); const OWNER = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/dev/offline-sync", { headers: OWNER,
  body: { idempotencyKey: "own-1", kind: "settings-draft", payload: { scope: "platform", values: { chatbot_title: "Platform Draft" } } } });
eq(r.j.data.status, "applied", "owner platform settings-draft: " + JSON.stringify(r.j));
r = await call("POST", "/api/dev/offline-sync", { headers: OWNER,
  body: { idempotencyKey: "own-2", kind: "memory-draft", payload: { clientKey: CK, title: "Owner note", body: "from owner queue" } } });
eq(r.j.data.status, "applied", "owner client memory-draft");
r = await call("POST", "/api/dev/offline-sync", { headers: OWNER,
  body: { idempotencyKey: "own-2", kind: "memory-draft", payload: { clientKey: CK, title: "Owner note", body: "from owner queue" } } });
eq(r.j.data.status, "replayed", "owner replay deduped (actor-scoped key)");

/* ── online-only rejection ── */
const onlineOnly = async (method, path, opts, category, label) => {
  const rr = await call(method, path, opts);
  eq(rr.s, 409, `${label} 409: ` + JSON.stringify(rr.j));
  eq(rr.j.code, "OFFLINE_QUEUED_NOT_ALLOWED", `${label} code`);
  eq(rr.j.category, category, `${label} category=${category}`);
  ok(rr.j.messageBn, `${label} messageBn`);
};
await onlineOnly("POST", "/api/portal/test-bot", { headers: STAFF, body: { message: "hi", offlineQueued: true } }, "test", "portal test-bot");
await onlineOnly("POST", "/api/portal/settings-registry/test-email", { headers: STAFF, body: { offlineQueued: true } }, "test", "portal test-email");
await onlineOnly("POST", "/api/dev/clients", { headers: { ...OWNER, "x-offline-queued": "1" }, body: { name: "Queued Shop" } }, "client", "owner create client");
await onlineOnly("PATCH", "/api/dev/clients/client-row-1", { headers: OWNER, body: { offlineQueued: true, monthlyCap: 5 } }, "billing", "owner client cap/billing");
await onlineOnly("POST", "/api/internal/license-sync", { body: { offlineQueued: true } }, "licence", "licence sync");
await onlineOnly("POST", "/api/channels/config", { body: { offlineQueued: true, channel: "facebook" } }, "channel", "channel config");
await onlineOnly("POST", "/api/portal/users", { headers: STAFF, body: { offlineQueued: true, email: "a@b.test" } }, "client", "portal users");
await onlineOnly("PUT", "/api/portal/settings-registry", { headers: STAFF, body: { offlineQueued: true, values: { chatbot_title: "live save" } } }, "other", "live settings save (not draft)");
/* reads + unflagged + draft door unaffected */
r = await call("GET", "/api/portal/me", { headers: { ...STAFF, "x-offline-queued": "1" } });
eq(r.s, 200, "GET with flag unaffected");
r = await call("PUT", "/api/portal/settings-registry/draft", { headers: { ...STAFF, "x-offline-queued": "1" }, body: { values: { chatbot_title: "Draft Door" } } });
eq(r.s, 200, "registry draft door allowed with flag: " + JSON.stringify(r.j));

/* ── audit ── */
await tick();
for (const a of ["offline_sync.applied", "offline_sync.replayed", "offline_sync.conflict",
  "offline_sync.key_reused", "offline_sync.rejected", "offline_sync.online_only_rejected"])
  ok(auditActions().includes(a), `audit has ${a}`);
ok(!JSON.stringify(stores.auditLog).includes("sk-secret-value"), "audit carries no secret values");
ok(stores.offlineSyncOperation.length >= 10, "processed keys stored");
ok(stores.offlineSyncOperation.every((o) => o.requestHash && o.expiresAt), "stored keys carry hash+expiry");

server.close();
console.log(`offline-sync: ${checks} checks passed`);
