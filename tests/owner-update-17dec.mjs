// Owner update 17 Dec 2026 (backend): preset portal users, connector
// routes + test, memory storage/CRUD/routes-fetch, settings registry.
// Run AFTER `npx tsc`: node tests/owner-update-17dec.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  MEMORY_WEBSITE_ALLOW_PRIVATE: "true", // test-only: mock backend on 127.0.0.1
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.WEBCRAFT_AUTO_PROVISION;

// mock client backend + website (different structure: title/salePrice/cat)
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/robots.txt") { res.end("User-agent: *\nAllow: /\n"); return; }
  if (u.pathname === "/sitemap.xml") { res.setHeader("content-type", "application/xml"); res.end(`<?xml version="1.0"?><urlset><url><loc>http://${req.headers.host}/delivery</loc></url></urlset>`); return; }
  if (u.pathname === "/api/items") {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ data: { items: [
      { id: 7, title: "Silk Saree", details: "Handloom silk saree for Eid", salePrice: 4500, qty: 3, cat: { name: "Saree" }, brand: { name: "Elite" } },
      { id: 8, title: "Cotton Panjabi", details: "Breathable cotton panjabi", salePrice: 1800, qty: 9, cat: { name: "Panjabi" } },
    ] } }));
    return;
  }
  if (u.pathname === "/api/groups") {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ data: { items: [{ id: 1, title: "Saree", details: "All sarees" }] } }));
    return;
  }
  if (u.pathname === "/delivery") { res.setHeader("content-type", "text/html"); res.end("<html><head><title>Delivery</title></head><body><main><h1>Delivery</h1><p>Inside Dhaka delivery in 24 hours, outside Dhaka 2-3 days. Cash on delivery available everywhere in Bangladesh.</p></main></body></html>"); return; }
  if (u.pathname === "/") { res.setHeader("content-type", "text/html"); res.end("<html><head><title>Mock Shop</title></head><body><main><p>Welcome to the mock shop with saree and panjabi collections for everyone.</p><a href='/delivery'>Delivery</a></main></body></html>"); return; }
  res.statusCode = 404; res.end("nope");
}).listen(0, "127.0.0.1");
await new Promise((r) => mock.on("listening", r));
const MOCK = `http://127.0.0.1:${mock.address().port}`;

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
    if (a.include?._count) out._count = { chunks: (stores.knowledgeChunk || []).filter((c) => c.entryId === row.id).length };
    if (a.include?.user) out.user = (stores.portalUser || []).find((u) => u.id === row.userId) || null;
    if (a.include?._count?.select?.messages !== undefined) out._count = { messages: 0 };
    return out;
  };
  return {
    findMany: async (a = {}) => rows.filter((r) => match(r, a.where)).slice(0, a.take || 10000).map((r) => decorate(r, a)),
    findFirst: async (a = {}) => { const r = find(a.where); return r ? decorate(r, a) : null; },
    findUnique: async (a = {}) => { const r = find(a.where); return r ? decorate(r, a) : null; },
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return decorate(row); },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: name + "-" + seq++, createdAt: new Date(), ...d }); return { count: data.length }; },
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
prisma.knowledgeEntry = delegate("knowledgeEntry", { status: "draft", language: "auto", visibility: "public", sourceType: "manual", metadata: {} });
prisma.knowledgeChunk = delegate("knowledgeChunk");
prisma.memorySource = delegate("memorySource"); prisma.memoryRun = delegate("memoryRun");
prisma.channelConfig = delegate("channelConfig"); prisma.lead = delegate("lead");
prisma.unansweredQuestion = delegate("unansweredQuestion");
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

let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };

/* OU-02 suggestion */
r = await call("POST", "/api/dev/portal-password-suggestion", { headers: T, body: { domain: "elite.example.com" } });
ok(/^Elite@[A-Z][a-z]+\d{4}[!#$%]$/.test(r.j.data.suggestedPassword), "crypto-random verbal suggestion Elite@Word1234!: " + r.j.data.suggestedPassword);

/* OU-01 wizard preset owner (username, no email) */
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Elite Mock", mode: "outsider", licenceKey: "wc-elite-key-123", domain: "elite.example.com",
  features: { chatbot: true }, monthlyCap: 500, rateLimit: 60,
  ownerUsername: "elite-owner", ownerName: "Elite Owner", ownerDefaultPassword: "Elite@17Dec26",
} });
ok(r.s === 201, "wizard create: " + JSON.stringify(r.j).slice(0, 300));
const C = r.j.data;
ok(C.portalUser?.username === "elite-owner" && C.portalUser.mustChangePassword === true && C.portalUser.email === null, "preset portal user, no email needed");
ok(!JSON.stringify(stores.portalUser).includes("Elite@17Dec26"), "preset hashed at rest");

/* OU-03 login gate + change + revoke others */
r = await call("POST", "/api/portal/login", { body: { username: "elite-owner", password: "Elite@17Dec26" } });
ok(r.s === 200 && r.j.data.mustChangePassword === true && r.j.data.user.mustChangePassword === true, "login returns mustChangePassword");
const P1 = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/portal/login", { body: { email: "elite-owner", password: "Elite@17Dec26" } });
const P2 = { authorization: "Bearer " + r.j.data.token };
ok(r.s === 200, "second session");
r = await call("GET", "/api/portal/dashboard", { headers: P1 });
ok(r.s === 403 && r.j.code === "MUST_CHANGE_PASSWORD" && r.j.messageBn, "portal API blocked classified bn/en: " + JSON.stringify(r.j));
r = await call("GET", "/api/portal/me", { headers: P1 });
ok(r.s === 200 && r.j.data.mustChangePassword === true, "me allowed while must-change");
r = await call("POST", "/api/portal/change-password", { headers: P1, body: { currentPassword: "wrong-pass", newPassword: "NewPass@2026" } });
ok(r.s === 401 && r.j.code === "CURRENT_PASSWORD_WRONG", "current validated");
r = await call("POST", "/api/portal/change-password", { headers: P1, body: { currentPassword: "Elite@17Dec26", newPassword: "Elite@17Dec26" } });
ok(r.s === 400 && r.j.code === "PASSWORD_UNCHANGED", "must differ from preset");
r = await call("POST", "/api/portal/change-password", { headers: P1, body: { currentPassword: "Elite@17Dec26", newPassword: "NewPass@2026" } });
ok(r.s === 200 && r.j.data.mustChangePassword === false, "changed, flag cleared");
r = await call("GET", "/api/portal/dashboard", { headers: P1 });
ok(r.s === 200, "dashboard opens after change");
r = await call("GET", "/api/portal/dashboard", { headers: P2 });
ok(r.s === 401, "other session revoked");
ok(stores.auditLog.some((a) => a.action === "portal.password.changed"), "change audited");

/* OU-01/03 owner create + duplicate + reset + invite optional */
r = await call("POST", `/api/dev/clients/${C.id}/portal-users`, { headers: T, body: { email: "staff@elite.example.com", name: "Staff", role: "staff", defaultPassword: "short" } });
ok(r.s === 400 && r.j.code === "PASSWORD_TOO_SHORT" && r.j.messageBn, "min length classified");
r = await call("POST", `/api/dev/clients/${C.id}/portal-users`, { headers: T, body: { email: "staff@elite.example.com", name: "Staff", role: "staff", defaultPassword: "Staff@2026x", invite: true } });
ok(r.s === 201 && r.j.data.user.mustChangePassword === true && r.j.data.invitePath, "owner create preset + optional invite");
const staffId = r.j.data.user.id;
r = await call("POST", `/api/dev/clients/${C.id}/portal-users`, { headers: T, body: { email: "staff@elite.example.com", defaultPassword: "Staff@2026x" } });
ok(r.s === 409 && r.j.code === "PORTAL_USER_EXISTS", "duplicate classified");
r = await call("POST", `/api/dev/clients/${C.id}/portal-users/${staffId}/reset-password`, { headers: T, body: { defaultPassword: "Reset@2026x" } });
ok(r.s === 200 && r.j.data.mustChangePassword === true, "owner reset to preset");
r = await call("POST", "/api/portal/login", { body: { email: "staff@elite.example.com", password: "Reset@2026x" } });
ok(r.s === 200 && r.j.data.mustChangePassword === true, "reset preset logs in, must change");
ok(stores.auditLog.some((a) => a.action === "portal.user.create_preset") && stores.auditLog.some((a) => a.action === "portal.user.password_reset_preset"), "create/reset audited");

/* OU-04/05 connector routes preset + custom + secret + test */
r = await call("POST", `/api/dev/clients/${C.id}/connector-routes/preset`, { headers: T, body: { preset: "elite-store", backendBaseUrl: MOCK + "/api", websiteUrl: MOCK } });
ok(r.s === 200 && r.j.data.connectorRoutes.routes.productList && r.j.data.connectorRoutes.auth.secretSet === false, "elite-store preset applied");
r = await call("PUT", `/api/dev/clients/${C.id}/connector-routes`, { headers: T, body: { connectorRoutes: {
  preset: "custom", backendBaseUrl: MOCK + "/api", websiteUrl: MOCK,
  routes: { productList: { path: "/items", method: "GET" }, categoryList: "/groups",
    productSearch: "/items?search={query}", delivery: "/delivery", sitemap: "/sitemap.xml" },
  pagePatterns: ["/product/{slug}", "/delivery"],
  fieldMapping: { listPath: "data.items", itemPath: "data", fields: { id: "id", name: "title", description: "details", category: "cat.name", brand: "brand.name", price: "salePrice", stock: "qty" } },
  auth: { headerName: "x-api-key", secret: "route-secret-123" }, timeoutMs: 5000,
} } });
ok(r.s === 200 && r.j.data.connectorRoutes.auth.secretSet === true && !JSON.stringify(r.j).includes("route-secret-123"), "secret set-not-shown");
ok(!JSON.stringify(stores.clientConfig).includes("route-secret-123"), "route secret encrypted at rest");
r = await call("POST", `/api/dev/clients/${C.id}/connector-routes/test`, { headers: T, body: { routeKey: "productList" } });
ok(r.s === 200 && r.j.data.ok === true && r.j.data.count === 2 && r.j.data.sampleKeys.includes("title") && r.j.data.sample.name === "Silk Saree", "test-route status/count/sampleKeys/mapped: " + JSON.stringify(r.j.data));
r = await call("POST", `/api/dev/clients/${C.id}/connector-routes/test`, { headers: T, body: { routeKey: "faq" } });
ok(r.j.data.ok === false && r.j.data.error.code === "ROUTE_NOT_DEFINED" && r.j.data.error.messageBn, "undefined route classified");
const { testConnectorRoute } = await import("../dist/app/modules/Connector/connector.routes-config.js");
const ssrf = await testConnectorRoute(C.clientId, { routeKey: "productList", config: {
  preset: "custom", backendBaseUrl: "http://169.254.169.254", routes: { productList: "/latest/meta-data" } } }, { allowPrivate: false });
ok(ssrf.ok === false && ssrf.error.code === "ROUTE_SSRF_BLOCKED", "SSRF guard blocks metadata IP");

/* OU-08 manual CRUD owner+portal, category/publish */
r = await call("POST", `/api/dev/memory/clients/${C.clientId}/entries`, { headers: T, body: {
  title: "Return policy", body: "Customers can return unused products within 7 days with the invoice for a full refund.",
  category: "policy", language: "en", publish: true } });
ok(r.s === 201 && r.j.data.entry.category === "policy" && r.j.data.entry.status === "published", "owner manual create category+publish");
const manualId = r.j.data.entry.id;
r = await call("PATCH", `/api/dev/memory/clients/${C.clientId}/entries/${manualId}`, { headers: T, body: { category: "returns", publish: false } });
ok(r.s === 200 && r.j.data.entry.category === "returns" && r.j.data.entry.status === "draft", "owner edit category+unpublish");
r = await call("PATCH", `/api/portal/knowledge/${manualId}`, { headers: P1, body: { publish: true } });
ok(r.s === 200 && r.j.data.entry.status === "published", "portal publish");
r = await call("POST", `/api/portal/knowledge/test-retrieval`, { headers: P1, body: { query: "return unused products refund" } });
ok(r.s === 200 && r.j.data.grounded === true, "test retrieval grounded");

/* OU-06 memory fetch uses defined routes (no URL typed) */
r = await call("POST", `/api/portal/knowledge/website/run`, { headers: P1, body: {} });
ok(r.s === 201 && r.j.data.run.created >= 2, "routes-driven fetch created entries: " + JSON.stringify(r.j.data?.run));
const productEntry = stores.knowledgeEntry.find((e) => e.sourceType === "website-product" && /Silk Saree/.test(e.title));
ok(productEntry && !/4500/.test(productEntry.body) && productEntry.metadata.priceSnapshot?.price === "4500", "price stale-snapshot metadata only, never body");
ok(stores.knowledgeEntry.some((e) => /Delivery/.test(e.title)), "page route crawled");
const createdBefore = stores.knowledgeEntry.length;
r = await call("POST", `/api/portal/knowledge/website/run`, { headers: P1, body: {} });
ok(r.s === 201 && stores.knowledgeEntry.length === createdBefore, "re-run dedupes (unchanged)");

/* OU-07 storage view */
r = await call("GET", `/api/dev/clients/${C.id}/memory/storage`, { headers: T });
ok(r.s === 200 && r.j.data.totals.entries >= 3 && r.j.data.totals.chunks >= 3 && r.j.data.totals.approxBytes > 0
  && r.j.data.totals.websiteSources >= 1 && r.j.data.byCategory.returns === 1 && r.j.data.lastFetchRun, "storage totals/breakdowns/last run: " + JSON.stringify(r.j.data.totals));
r = await call("GET", "/api/portal/memory/storage", { headers: P1 });
ok(r.s === 200 && r.j.data.totals.entries >= 3, "portal storage view");

/* OU-06 no-routes + knowledge-only explanations */
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "No Routes Shop", mode: "outsider", licenceKey: "wc-noroutes-123", domain: "noroutes.example.com", features: { chatbot: true } } });
const NR = r.j.data;
r = await call("POST", `/api/dev/memory/clients/${NR.clientId}/website/run`, { headers: T, body: {} });
ok(r.s === 422 && r.j.code === "MEMORY_ROUTES_NOT_DEFINED" && r.j.messageBn, "no routes/no URL classified: " + JSON.stringify(r.j));
r = await call("POST", `/api/dev/clients/${NR.id}/connector-routes/preset`, { headers: T, body: { preset: "knowledge-only" } });
ok(r.s === 200 && r.j.data.connectorRoutes.preset === "knowledge-only", "knowledge-only preset");
r = await call("POST", `/api/dev/memory/clients/${NR.clientId}/website/run`, { headers: T, body: {} });
ok(r.s === 422 && r.j.code === "MEMORY_KNOWLEDGE_ONLY", "knowledge-only run explained");
r = await call("POST", `/api/dev/memory/clients/${NR.clientId}/entries`, { headers: T, body: { title: "Manual note", body: "Manual memory works without any routes defined at all.", publish: true } });
ok(r.s === 201, "manual memory works knowledge-only");

/* OU-09/10 settings registry */
r = await call("PUT", "/api/dev/settings-registry", { headers: T, body: { scope: "platform", values: {
  platform_default_monthly_cap: 777, platform_default_rate_limit: 33,
  platform_default_features: { chatbot: true, chatbotGift: true },
  chatbot_ai_provider: "gemini", chatbot_ai_api_key: "platform-ai-secret",
  chatbot_greeting: "Assalamu alaikum!", platform_channel_whatsapp_enabled: true,
} } });
ok(r.s === 200, "platform registry save: " + JSON.stringify(r.j).slice(0, 200));
const aiEntry = r.j.data.entries.find((e) => e.key === "chatbot_ai_api_key");
ok(aiEntry.isSet === true && !("value" in aiEntry) && !JSON.stringify(r.j).includes("platform-ai-secret"), "platform secret set-not-shown");
ok(!JSON.stringify(stores.chatbotSetting).includes("platform-ai-secret"), "registry secret encrypted at rest");
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "Defaults Shop", mode: "outsider", licenceKey: "wc-defaults-123", domain: "defaults.example.com" } });
ok(r.s === 201 && r.j.data.monthlyCap === 777 && r.j.data.rateLimit === 33 && r.j.data.features.chatbotGift === true, "platform defaults applied to new client");
r = await call("PUT", `/api/dev/clients/${C.id}/settings-registry`, { headers: T, body: { values: {
  chatbot_title: "Elite Assistant", chatbot_ai_api_key: "client-ai-secret", client_monthly_cap: 900 } } });
ok(r.s === 200 && r.j.data.entries.find((e) => e.key === "chatbot_title").value === "Elite Assistant"
  && r.j.data.entries.find((e) => e.key === "client_monthly_cap").value === 900, "per-client registry incl cap");
ok(!JSON.stringify(r.j).includes("client-ai-secret"), "per-client AI secret not shown");
r = await call("PUT", "/api/portal/settings-registry", { headers: P1, body: { values: { chatbot_ai_api_key: "portal-try" } } });
ok(r.s === 403 && r.j.code === "SETTINGS_SECRET_PORTAL_FORBIDDEN", "portal secret write refused");
r = await call("PUT", "/api/portal/settings-registry", { headers: P1, body: { values: { chatbot_greeting: "Hello from Elite" } } });
ok(r.s === 200, "portal non-secret registry write");
r = await call("PUT", "/api/portal/settings-registry/draft", { headers: P1, body: { values: { chatbot_title: "Draft title", chatbot_ai_api_key: "draft-secret" } } });
ok(r.s === 200 && r.j.data.strippedSecretKeys.includes("chatbot_ai_api_key") && !JSON.stringify(stores.clientConfig).includes("draft-secret"), "draft autosave strips secrets");
r = await call("GET", "/api/portal/settings-registry/draft", { headers: P1 });
ok(r.j.data.values.chatbot_title === "Draft title", "draft readable");
/* site-master: shopApiBaseUrl makes it a site client */
r = await call("PATCH", `/api/dev/clients/${C.id}`, { headers: T, body: { shopApiBaseUrl: "https://elite.example.com/api" } });
ok(r.s === 200, "site api set");
r = await call("PUT", "/api/portal/settings-registry", { headers: P1, body: { values: { chatbot_greeting: "Should refuse" } } });
ok(r.s === 403 && r.j.code === "SETTINGS_SITE_MASTER" && r.j.messageBn, "site-master read-only in registry");
r = await call("PUT", `/api/dev/clients/${C.id}/settings-registry`, { headers: T, body: { values: { client_rate_limit_per_min: 44 } } });
ok(r.s === 200, "owner cap/rate extras stay editable for site client");
ok(stores.auditLog.some((a) => a.action === "settings.registry.update"), "registry audited");

/* Frontend c799b4fe exact-contract alignment */
r = await call("POST", `/api/admin/clients/${C.id}/portal-users/${staffId}/reset-password`, { headers: T, body: { defaultPassword: "AdminReset@26" } });
ok(r.s === 200 && r.j.data.mustChangePassword === true, "admin reset-password exact path");
r = await call("POST", "/api/connector/config", { headers: T, body: { clientKey: C.clientId, connector: {
  preset: "elite", type: "webcraft-app", baseUrl: MOCK, authHeader: "Authorization", authEnv: "",
  routes: { productList: { method: "GET", path: "/api/items" }, categories: { method: "GET", path: "/api/groups" },
    productSearch: { method: "GET", path: "/api/items?search={query}" }, pagePatterns: { method: "GET", path: "/product/{slug}" } },
  endpoints: { products: "/api/items?search={query}", product: "/api/items/{id}", order: "/api/orders" },
  fieldMap: { id: "id", name: "title", price: "salePrice" }, listPath: "data.items", itemPath: "data",
} } });
ok(r.s === 200 && r.j.data.connector.preset && r.j.data.connector.routes?.productList && r.j.data.connector.endpoints?.products, "connector config preserve preset+routes+endpoints mirror: " + JSON.stringify(r.j.data.connector).slice(0, 300));
r = await call("GET", `/api/connector/config?clientKey=${C.clientId}`, { headers: T });
ok(r.j.data.connector.routes?.categoryList && r.j.data.connector.fieldMap?.name === "title", "connector config round-trip frontend keys (categories alias canonicalised to categoryList by elite catalog)");
r = await call("POST", "/api/connector/test-route", { headers: T, body: { clientKey: C.clientId, route: "categories",
  connector: { preset: "elite", type: "webcraft-app", baseUrl: MOCK, routes: { categories: { method: "GET", path: "/api/groups" } },
    endpoints: { products: "/api/items" }, fieldMap: { id: "id", name: "title" }, listPath: "data.items" },
  query: "", sampleId: "1" } });
ok(r.s === 200 && r.j.data.ok === true && r.j.data.routeKey === "categoryList" && r.j.data.dryRun === true,
  "test-route exact contract; admin categoryList disabled by default dry-runs: " + JSON.stringify(r.j.data));
r = await call("GET", "/api/portal/settings", { headers: P1 });
ok(r.s === 200 && Array.isArray(r.j.data.catalog) && r.j.data.catalog.length > 0, "portal settings includes catalog");
r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
const T2 = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/dev/logout", { headers: T2, body: {} });
ok(r.s === 200 && r.j.data.loggedOut === true && r.j.data.revoked === true, "dev logout revokes session");
r = await call("GET", "/api/dev/me", { headers: T2 });
ok(r.s === 401, "revoked dev token refused");

server.close(); mock.close();
console.log(`owner-update-17dec: ${n} assertions pass`);
process.exit(0);
