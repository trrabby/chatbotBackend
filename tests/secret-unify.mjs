// One client secret everywhere (28 Dec 2026, licence keys: none).
// Generated secret auto-sets Backend Routes connector; regenerate rotates
// both; manual paste (bot preset) rebinds hash; revoke clears connector.
// Run AFTER `npx tsc`: node tests/secret-unify.mjs
import assert from "node:assert";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-secret-unify",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
const matches = (row, where = {}) => Object.entries(where).every(([k, c]) =>
  c && typeof c === "object" && !(c instanceof Date)
    ? ("in" in c ? c.in.includes(row[k]) : true) : row[k] === c);
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const find = (w) => rows.find((r) => matches(r, w)) || null;
  return {
    findMany: async (a = {}) => rows.filter((r) => matches(r, a.where)),
    findFirst: async (a = {}) => find(a.where),
    findUnique: async (a = {}) => find(a.where),
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return row; },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: name + "-" + seq++, ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("nf " + name); Object.assign(row, data); return row; },
    updateMany: async () => ({ count: 0 }), delete: async () => ({}), deleteMany: async () => ({ count: 0 }),
    count: async () => 0,
    upsert: async ({ where, create, update }) => { const row = find(where); if (row) { Object.assign(row, update); return row; } const r = { id: name + "-" + seq++, ...create }; rows.push(r); return r; },
  };
}
for (const n of ["clientConfig", "portalUser", "portalSession", "auditLog", "chatbotSetting",
  "knowledgeEntry", "knowledgeChunk", "memorySource", "memoryRun", "channelConfig",
  "lead", "chatSession", "chatMessage", "unansweredQuestion", "ownerUser", "ownerSession"])
  prisma[n] = delegate(n, n === "clientConfig" ? { features: {}, config: {}, licenseStatus: "ACTIVE", allowedDomains: [], connector: null } : {});
prisma.$queryRaw = async () => [{ ok: 1 }];

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };
const { DevService } = await import("../dist/app/modules/Developer/dev.service.js");
const routes = await import("../dist/app/modules/Connector/connector.routes-config.js");
const { decryptSecret } = await import("../dist/app/modules/Platform/platform.crypto.js");
const { hashClientSecret } = await import("../dist/app/modules/Platform/public.guard.js");
const rowOf = (key) => stores.clientConfig.find((r) => r.clientKey === key);

/* create school client -> connector auto-set with generated secret */
const created = await DevService.createClient({
  name: "School Clerk", mode: "insider", licenceKey: "school-parent-licence-key-123",
  domain: "schoolos.webcraft.com.bd", businessType: "school",
  shopApiBaseUrl: "https://schoolapi.webcraft.com.bd",
});
ok(created.clientSecret?.startsWith("cs_"), "create shows generated client secret once");
ok(created.connectorSecretSet === true && created.secretUnified === true, "create reports connector auto-set + unified");
let row = rowOf(created.clientKey);
let cr = row.config.connectorRoutes;
ok(cr?.preset === "school", "recommended school preset seeded at create");
ok(cr?.backendBaseUrl === "https://schoolapi.webcraft.com.bd", "backend base seeded, never api.schoolapi");
ok(cr?.routes?.botPublicAll?.path === "/api/bot/public/all" && cr.routes.botPublicAll.enabled, "unified route present+enabled");
ok(cr?.auth?.headerName === "x-chatbot-client-secret", "header name x-chatbot-client-secret");
ok(cr?.auth?.secretSource === "generated", "secret source generated");
ok(decryptSecret(cr.auth.secretEncrypted) === created.clientSecret, "connector secret === generated client secret");
ok(row.config.clientSecret.hash === hashClientSecret(created.clientSecret), "client secret hash matches same value");
const view1 = routes.connectorRoutesView(await routes.loadConnectorRoutes(created.clientKey));
ok(view1.auth.secretSet && view1.auth.secretSource === "generated" && !JSON.stringify(view1).includes(created.clientSecret), "routes view secretSet+source, value never shown");
ok(routes.authHeadersForRoute(await routes.loadConnectorRoutes(created.clientKey),
  { authHeaderName: "x-chatbot-client-secret" })["x-chatbot-client-secret"] === created.clientSecret,
  "unified pull sends generated secret header");

/* regenerate -> both rotate together */
const rotated = await DevService.rotateSecret(created.id);
ok(rotated.clientSecret && rotated.clientSecret !== created.clientSecret, "regenerate issues new secret shown once");
ok(rotated.connectorSecretSet && rotated.secretUnified, "regenerate reports connector updated");
row = rowOf(created.clientKey); cr = row.config.connectorRoutes;
ok(decryptSecret(cr.auth.secretEncrypted) === rotated.clientSecret, "connector secret rotated to new value");
ok(row.config.clientSecret.hash === hashClientSecret(rotated.clientSecret), "hash rotated to same new value");
ok(cr.backendBaseUrl === "https://schoolapi.webcraft.com.bd" && cr.routes.botPublicAll, "routes/URLs preserved on regenerate");

/* existing-client shape: connector secret empty -> regenerate fixes it */
row.config = { ...row.config, connectorRoutes: { ...cr, auth: { headerName: "x-chatbot-client-secret", secretSet: false } } };
const rotated2 = await DevService.rotateSecret(created.id);
row = rowOf(created.clientKey);
ok(decryptSecret(row.config.connectorRoutes.auth.secretEncrypted) === rotated2.clientSecret,
  "regenerate auto-sets connector even when it was empty (School 403 case)");

/* manual paste in Backend Routes (bot preset) becomes the client secret */
await routes.saveConnectorRoutes(created.clientKey, {
  ...(await routes.loadConnectorRoutes(created.clientKey)),
  auth: { headerName: "x-chatbot-client-secret", secret: "manual-school-secret-999", envName: "" },
});
row = rowOf(created.clientKey);
ok(row.config.clientSecret.hash === hashClientSecret("manual-school-secret-999"), "manual paste rebinds client-secret hash (no divergence)");
ok(row.config.connectorRoutes.auth.secretSource === "manual", "manual source recorded");
ok(routes.connectorSecretMatchesClientSecret(row.config.connectorRoutes, row.config.clientSecret.hash), "unified check true after manual paste");

/* revoke clears connector too */
await DevService.revokeSecret(created.id);
row = rowOf(created.clientKey);
ok(!row.config.connectorRoutes.auth.secretEncrypted && !row.config.clientSecret.hash, "revoke clears client + connector secret");

console.log(`\nsecret-unify: ${n} assertions passed`);
