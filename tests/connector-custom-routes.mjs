// Custom connector routes (backend): generateRouteTemplate heuristics,
// save/normalise/view (unique slug keys, no catalog collision, max 50),
// preset apply preserves, connector service pass-through, test-route
// custom key (dry-run non-GET/disabled, SSRF), memory crawl of enabled
// custom GET list/object, generate-template endpoint auth/binding.
// Run AFTER `npx tsc`: node tests/connector-custom-routes.mjs
import http from "node:http";
import crypto from "node:crypto";
import express from "express";
Object.assign(process.env, { LICENSE_MODE: "enforce", CHATBOT_ADMIN_KEY: "test-admin" });
delete process.env.DATABASE_URL;
delete process.env.MEMORY_WEBSITE_ALLOW_PRIVATE;
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + m); };
const throwsCode = (fn, code, m) => {
  try { fn(); ok(false, m + " (did not throw)"); }
  catch (e) { ok(e.code === code, `${m} (${e.code}: ${e.message})`); }
};

/* Mock client backend for test-route execution. */
const hits = [];
const mock = http.createServer((req, res) => {
  hits.push(`${req.method} ${req.url}`);
  res.setHeader("content-type", "application/json");
  const u = new URL(req.url, "http://x");
  if (u.pathname.startsWith("/packages/"))
    return res.end(JSON.stringify({ data: { id: 9, name: "Retail POS", slug: u.pathname.split("/")[2],
      description: "Point of sale package", price: 12000, tab: u.searchParams.get("tab") } }));
  res.statusCode = 404; res.end(JSON.stringify({ message: "nope" }));
}).listen(0, "127.0.0.1");
await new Promise((r) => mock.on("listening", r));
const ORIGIN = `http://127.0.0.1:${mock.address().port}`;

/* In-memory prisma delegates. */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function matches(row, where = {}) {
  return Object.entries(where).every(([k, cond]) =>
    cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)
      ? ("in" in cond ? cond.in.includes(row[k]) : true)
      : row[k] === cond);
}
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const view = (row, args = {}) => {
    if (!row) return null;
    const out = { ...row };
    if (args.include?._count) {
      out._count = {};
      for (const rel of Object.keys(args.include._count.select))
        out._count[rel] = rel === "chunks" ? stores.knowledgeChunk.filter((r) => r.entryId === row.id).length : 0;
    }
    return out;
  };
  const find = (where) => rows.find((r) => matches(r, where)) || null;
  return {
    rows,
    findMany: async (args = {}) => { let r = rows.filter((x) => matches(x, args.where)); if (args.take) r = r.slice(0, args.take); return r.map((x) => view(x, args)); },
    findFirst: async (args = {}) => view(find(args.where), args),
    findUnique: async (args = {}) => view(find(args.where), args),
    create: async ({ data }) => { const row = { id: name + "-" + (seq++), createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: name + "-" + (seq++), createdAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("not found " + name); Object.assign(row, data, { updatedAt: new Date() }); return { ...row }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => matches(r, where)); const [row] = rows.splice(i, 1); return row; },
    deleteMany: async ({ where = {} } = {}) => { const before = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1); return { count: before - rows.length }; },
    count: async (args = {}) => rows.filter((r) => matches(r, args.where)).length,
  };
}
prisma.clientConfig = delegate("clientConfig", { config: {}, allowedDomains: [] });
prisma.knowledgeEntry = delegate("knowledgeEntry", { body: "", status: "draft", metadata: {} });
prisma.knowledgeChunk = delegate("knowledgeChunk", {});
prisma.memorySource = delegate("memorySource", { type: "website", config: {}, status: "active" });
prisma.memoryRun = delegate("memoryRun", { status: "queued", errors: [] });
prisma.portalSession = delegate("portalSession", {});
for (const clientKey of ["c1", "c2", "c3"])
  stores.clientConfig.push({ clientKey, businessType: "generic", config: {}, allowedDomains: [] });
stores.portalSession.push({ id: "ps1", clientKey: "c1", role: "owner",
  tokenHash: crypto.createHash("sha256").update("portal-token").digest("hex") });

const cfg = await import("../dist/app/modules/Connector/connector.routes-config.js");
const svc = await import("../dist/app/modules/Connector/connector.service.js");
const crawl = await import("../dist/app/modules/KnowledgeBase/website.crawl.js");
const { generateRouteTemplate } = cfg;

/* ── generator: the contract example ── */
const t = generateRouteTemplate("https://api.nexasoft.com.bd/packages/retail-pos?tab=YEARLY");
ok(t.baseUrl === "https://api.nexasoft.com.bd", "example baseUrl is origin: " + t.baseUrl);
ok(t.path === "/packages/{slug}", "example path: " + t.path);
ok(t.urlTemplate === "https://api.nexasoft.com.bd/packages/{slug}?tab={tab}",
  "example urlTemplate: " + t.urlTemplate);
ok(t.method === "GET" && t.enabled === true, "example method GET, enabled");
ok(JSON.stringify(t.variables) === JSON.stringify([
  { name: "slug", example: "retail-pos", source: "path" },
  { name: "tab", example: "YEARLY", source: "query" }]),
  "example variables: " + JSON.stringify(t.variables));
ok(JSON.stringify(t.queryParams) === JSON.stringify([
  { name: "tab", value: "YEARLY", placeholder: "{tab}" }]),
  "example queryParams: " + JSON.stringify(t.queryParams));
ok(t.fieldMapping.listPath === "data" && t.fieldMapping.itemPath === "data"
  && t.fieldMapping.fields.name === "name" && t.fieldMapping.fields.price === "price",
  "example fieldMapping defaults");
ok(t.key === "packages-detail" && t.name === "Packages detail" && typeof t.purpose === "string" && t.purpose,
  `example key/name/purpose: ${t.key} / ${t.name}`);

/* ── generator heuristics ── */
let g = generateRouteTemplate("https://api.shop.example.com/api/products/42");
ok(g.path === "/api/products/{id}" && g.variables[0].name === "id" && g.variables[0].example === "42",
  "numeric segment -> {id}: " + g.path);
g = generateRouteTemplate("https://api.shop.example.com/orders/550e8400-e29b-41d4-a716-446655440000?expand=items");
ok(g.path === "/orders/{id}" && g.urlTemplate.endsWith("/orders/{id}?expand={expand}")
  && g.variables.map((v) => v.name).join(",") === "id,expand",
  "uuid -> {id}, query placeholder: " + g.urlTemplate);
g = generateRouteTemplate("https://api.shop.example.com/api/products/slug/blue-shirt");
ok(g.path === "/api/products/slug/{slug}", "segment after literal slug marker -> {slug}: " + g.path);
g = generateRouteTemplate("https://api.shop.example.com/api/cms/products/public");
ok(g.path === "/api/cms/products/public" && g.variables.length === 0,
  "literal public segment stays literal: " + g.path);
g = generateRouteTemplate("https://api.shop.example.com/packages/retail-pos", "Retail POS Package");
ok(g.name === "Retail POS Package" && g.key === "retail-pos-package", "provided name -> slug key");
g = generateRouteTemplate("https://shop.example.com/delivery");
ok(g.key === "delivery-custom", "generated key never shadows catalog: " + g.key);
throwsCode(() => generateRouteTemplate("not a url"), "CONNECTOR_ROUTES_INVALID", "invalid example URL refused");
throwsCode(() => generateRouteTemplate("ftp://shop.example.com/x"), "CONNECTOR_ROUTES_INVALID", "non-http example URL refused");
throwsCode(() => generateRouteTemplate("https://user:pass@shop.example.com/x"), "CONNECTOR_ROUTES_INVALID", "credential example URL refused");

/* ── normalise validation ── */
const reserved = cfg.RESERVED_ROUTE_KEYS;
throwsCode(() => cfg.normaliseCustomRoutes([{ key: "a-route", path: "/a" }, { key: "a-route", path: "/b" }], reserved),
  "CONNECTOR_ROUTES_INVALID", "duplicate custom key refused");
throwsCode(() => cfg.normaliseCustomRoutes([{ key: "delivery", path: "/delivery" }], reserved),
  "CONNECTOR_ROUTES_INVALID", "catalog key collision refused");
throwsCode(() => cfg.normaliseCustomRoutes([{ key: "categories", path: "/categories" }], reserved),
  "CONNECTOR_ROUTES_INVALID", "alias key collision refused");
throwsCode(() => cfg.normaliseCustomRoutes(
  Array.from({ length: 51 }, (_, i) => ({ key: `route-${i}`, path: `/r/${i}` })), reserved),
  "CONNECTOR_ROUTES_INVALID", "51 custom routes refused (max 50)");
ok(cfg.normaliseCustomRoutes(
  Array.from({ length: 50 }, (_, i) => ({ key: `route-${i}`, path: `/r/${i}` })), reserved).length === 50,
  "50 custom routes accepted");
throwsCode(() => cfg.normaliseCustomRoutes([{ key: "x-route", path: "/x", method: "FETCH" }], reserved),
  "CONNECTOR_ROUTES_INVALID", "invalid method refused");
throwsCode(() => cfg.normaliseCustomRoutes([{ key: "x-route", path: "/x/{bad-name}" }], reserved),
  "CONNECTOR_ROUTES_INVALID", "invalid placeholder refused");
throwsCode(() => cfg.normaliseCustomRoutes("nope", reserved),
  "CONNECTOR_ROUTES_INVALID", "non-array customRoutes refused");
const fixed = cfg.normaliseCustomRoutes([{ key: "fixed-route", name: "Fixed", baseUrl: "https://api.example.com",
  path: "/things", queryParams: [{ name: "v", value: "2", placeholder: "" }] }], reserved)[0];
ok(fixed.urlTemplate === "https://api.example.com/things?v=2" && fixed.variables.length === 0,
  "fixed query param stays literal: " + fixed.urlTemplate);
const derived = cfg.normaliseCustomRoutes([
  { name: "Widget List", urlTemplate: "https://api.example.com/widgets?tab={tab}" }], reserved)[0];
ok(derived.key === "widget-list" && derived.baseUrl === "https://api.example.com"
  && derived.path === "/widgets" && derived.queryParams[0].placeholder === "{tab}",
  "urlTemplate-only route derives key/base/path/query: " + JSON.stringify(derived));

/* ── save / view / preserve / preset ── */
const customRoutes = [
  t,
  { key: "widget-list", name: "Widget list", method: "GET", path: "/widgets",
    baseUrl: "https://api.example.com", enabled: true, purpose: "Widgets we sell",
    fieldMapping: { listPath: "data", itemPath: "data", fields: { name: "name", price: "price" } } },
  { key: "secret-thing", name: "Secret thing", method: "GET", path: "/secret",
    baseUrl: "https://api.example.com", enabled: false },
  { key: "make-thing", name: "Make thing", method: "POST", path: "/things",
    baseUrl: "https://api.example.com", enabled: true },
];
let saved = await cfg.saveConnectorRoutes("c1", {
  preset: "custom", backendBaseUrl: "https://api.example.com",
  websiteUrl: "https://shop.example.com", routes: {}, customRoutes });
ok(saved.customRoutes.length === 4 && saved.customRoutes[0].key === "packages-detail",
  "customRoutes saved");
let view = cfg.connectorRoutesView(saved);
ok(view.customRoutes.length === 4 && view.customRouteKeys.join(",") ===
  "packages-detail,widget-list,secret-thing,make-thing"
  && view.customRoutes[0].urlTemplate === t.urlTemplate,
  "view exposes customRoutes + keys");
saved = await cfg.saveConnectorRoutes("c1", {
  preset: "custom", backendBaseUrl: "https://api.example.com",
  websiteUrl: "https://shop.example.com", routes: {} });
ok(saved.customRoutes.length === 4, "omitting customRoutes preserves stored ones");
saved = await cfg.applyConnectorPreset("c1", "generic-rest", {
  backendBaseUrl: "https://api.example.com", websiteUrl: "https://shop.example.com",
  confirmReplace: true });
ok(saved.routes.productList?.path === "/products" && saved.customRoutes.length === 4,
  "preset apply replaces catalog routes, preserves customRoutes");
const loaded = await cfg.loadConnectorRoutes("c1");
ok(loaded.customRoutes.length === 4 && loaded.customRoutes[0].variables.length === 2,
  "customRoutes round-trip through storage");

/* ── connector service pass-through ── */
await cfg.applyConnectorPreset("c2", "generic-rest", { backendBaseUrl: ORIGIN, websiteUrl: ORIGIN });
const svcSaved = await svc.ConnectorService.saveConfig("c2", {
  type: "generic-rest", baseUrl: ORIGIN,
  customRoutes: [{ ...t, baseUrl: ORIGIN, urlTemplate: `${ORIGIN}/packages/{slug}?tab={tab}` }] });
ok(svcSaved.customRoutes?.length === 1 && svcSaved.customRoutes[0].key === "packages-detail",
  "saveConfig customRoutes-only returns normalised customRoutes");
ok(svcSaved.routes?.productList?.path === "/products",
  "saveConfig customRoutes-only preserves catalog routes");
const svcGot = await svc.ConnectorService.getConfig("c2");
ok(svcGot.customRoutes?.length === 1 && svcGot.customRoutes[0].path === "/packages/{slug}",
  "getConfig exposes customRoutes");
let threw = false;
try {
  await svc.ConnectorService.saveConfig("c2", { type: "generic-rest", baseUrl: ORIGIN,
    customRoutes: [{ key: "dup-route", path: "/a" }, { key: "dup-route", path: "/b" }] });
} catch (e) { threw = e.code === "CONNECTOR_ROUTES_INVALID"; }
ok(threw && (await cfg.loadConnectorRoutes("c2")).customRoutes.length === 1,
  "saveConfig invalid customRoutes refused, stored routes unchanged");

/* ── test-route custom key ── */
await cfg.saveConnectorRoutes("c3", {
  preset: "custom", backendBaseUrl: ORIGIN, websiteUrl: ORIGIN, routes: {},
  customRoutes: [
    { ...t, baseUrl: ORIGIN, urlTemplate: `${ORIGIN}/packages/{slug}?tab={tab}` },
    { key: "off-route", name: "Off route", method: "GET", path: "/packages/off", baseUrl: ORIGIN, enabled: false },
    { key: "post-route", name: "Post route", method: "POST", path: "/packages", baseUrl: ORIGIN, enabled: true },
    { key: "ssrf-route", name: "SSRF route", method: "GET", path: "/admin", baseUrl: "http://127.0.0.1:9", enabled: true },
  ] });
let r = await cfg.testConnectorRoute("c3", { routeKey: "packages-detail" }, { allowPrivate: true });
ok(r.ok && r.custom === true && r.name === "Packages detail"
  && r.url === `${ORIGIN}/packages/retail-pos?tab=YEARLY`
  && r.sample.name === "Retail POS" && r.sample.price === 12000,
  "custom GET executes with example vars + own fieldMapping: " + JSON.stringify(r.sample));
r = await cfg.testConnectorRoute("c3", { routeKey: "packages-detail", vars: { slug: "cafe-pos", tab: "MONTHLY" } },
  { allowPrivate: true });
ok(r.ok && r.url === `${ORIGIN}/packages/cafe-pos?tab=MONTHLY`, "custom vars override examples: " + r.url);
const hitsBefore = hits.length;
r = await cfg.testConnectorRoute("c3", { routeKey: "off-route" }, { allowPrivate: true });
ok(r.ok && r.dryRun === true && r.executed === false && hits.length === hitsBefore,
  "disabled custom route dry-runs, never executed");
r = await cfg.testConnectorRoute("c3", { routeKey: "post-route" }, { allowPrivate: true });
ok(r.ok && r.dryRun === true && r.executed === false && r.method === "POST" && hits.length === hitsBefore,
  "non-GET custom route dry-runs, never executed");
r = await cfg.testConnectorRoute("c3", { routeKey: "ssrf-route" });
ok(!r.ok && r.error?.code === "ROUTE_SSRF_BLOCKED", "custom route SSRF blocked: " + r.error?.code);
r = await cfg.testConnectorRoute("c3", { routeKey: "no-such-route" }, { allowPrivate: true });
ok(!r.ok && /packages-detail/.test(r.error?.message || ""), "unknown key error lists custom keys");

/* ── generate-template endpoint ── */
const { ConnectorRoutes } = await import("../dist/app/modules/Connector/connector.route.js");
const app = express();
app.use(express.json());
app.use("/api/connector", ConnectorRoutes);
const server = app.listen(0, "127.0.0.1");
await new Promise((res) => server.on("listening", res));
const API = `http://127.0.0.1:${server.address().port}/api/connector/routes/generate-template`;
const post = (headers, body) => fetch(API, { method: "POST",
  headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
let res = await post({}, { url: "https://api.nexasoft.com.bd/packages/retail-pos?tab=YEARLY" });
ok(res.status === 401 || res.status === 503, "generate-template requires auth: " + res.status);
res = await post({ "x-admin-key": "test-admin" },
  { url: "https://api.nexasoft.com.bd/packages/retail-pos?tab=YEARLY" });
let body = await res.json();
ok(res.status === 200 && body.data.template.path === "/packages/{slug}"
  && body.data.template.urlTemplate === "https://api.nexasoft.com.bd/packages/{slug}?tab={tab}",
  "generate-template operator: " + JSON.stringify(body.data?.template?.urlTemplate));
res = await post({ authorization: "Bearer portal-token" },
  { url: "https://api.example.com/widgets/7", clientKey: "c2" });
ok(res.status === 403, "generate-template portal bound to own client: " + res.status);
res = await post({ authorization: "Bearer portal-token" },
  { url: "https://api.example.com/widgets/7", name: "Widget detail" });
body = await res.json();
ok(res.status === 200 && body.data.template.key === "widget-detail"
  && body.data.template.path === "/widgets/{id}",
  "generate-template portal own client ok");
res = await post({ "x-admin-key": "test-admin" }, { url: "not a url" });
ok(res.status === 400, "generate-template invalid URL -> 400: " + res.status);
server.close();

/* ── memory crawl: enabled custom GET list/object ── */
const fetchedUrls = [];
const fetcher = async (url) => {
  fetchedUrls.push(url);
  const u = new URL(url);
  const json = (obj) => ({ status: 200, contentType: "application/json", body: JSON.stringify(obj), finalUrl: url });
  if (u.pathname === "/robots.txt" || u.pathname === "/sitemap.xml")
    return { status: 404, contentType: "text/plain", body: "", finalUrl: url };
  if (u.hostname === "api.nexasoft.com.bd" && u.pathname === "/packages/retail-pos")
    return json({ data: { id: 9, name: "Retail POS", description: "Point of sale package",
      price: 12000, stock: 4, billingCycle: u.searchParams.get("tab"), users: 5 } });
  if (u.hostname === "api.example.com" && u.pathname === "/widgets")
    return json({ data: [
      { id: 1, name: "Widget A", description: "First widget", price: 500, stock: 3, color: "red" },
      { id: 2, name: "Widget B", description: "Second widget", price: 700, stock: 0, color: "blue" }] });
  if (u.hostname === "shop.example.com" && u.pathname === "/")
    return { status: 200, contentType: "text/html", finalUrl: url,
      body: "<html><head><title>Shop</title></head><body><main><p>Welcome to our shop in Dhaka, we sell widgets and packages for small businesses.</p></main></body></html>" };
  return { status: 404, contentType: "text/plain", body: "nope", finalUrl: url };
};
const deps = { fetcher, resolver: async () => ["93.184.216.34"] };
let out = await crawl.runWebsiteImport("c1", { url: "https://shop.example.com/" }, deps);
const entries = stores.knowledgeEntry.filter((e) => e.clientKey === "c1");
const pkg = entries.find((e) => e.metadata?.connectorRoute === "packages-detail");
ok(!!pkg && pkg.title === "Retail POS"
  && pkg.body.includes("Packages detail: Retail POS")
  && pkg.body.includes("billingCycle: YEARLY") && pkg.body.includes("users: 5"),
  "custom object memorised under generic route label");
ok(pkg && !pkg.body.includes("12000") && pkg.metadata.priceSnapshot?.price === "12000"
  && pkg.metadata.customRoute === true && pkg.metadata.customRouteName === "Packages detail",
  "custom price snapshot-only, never in body");
const widgets = entries.filter((e) => e.metadata?.connectorRoute === "widget-list");
ok(widgets.length === 2 && widgets.every((e) => e.body.includes("Widget list: Widget")),
  "custom list memorised item by item: " + widgets.length);
ok(!fetchedUrls.some((u) => u.includes("/secret")) && !fetchedUrls.some((u) => u.endsWith("/things")),
  "disabled + non-GET custom routes never fetched in crawl");
ok(out.connectorRoutes.customRouteKeys.includes("packages-detail"),
  "crawl result reports custom route keys");
out = await crawl.runWebsiteImport("c1", { url: "https://shop.example.com/" }, deps);
ok(out.run.unchanged >= 3 && stores.knowledgeEntry.filter((e) => e.clientKey === "c1").length === entries.length,
  `second crawl unchanged, no duplicates (unchanged=${out.run.unchanged})`);

mock.close();
console.log(`\nconnector-custom-routes: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
