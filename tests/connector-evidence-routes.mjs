// Connector evidence-route mismatch fix (backend):
//  - catalog entries carry kind backend|website, verified bool, presets;
//  - school preset = ONLY verified backend route botPublicAll
//    (GET /api/bot/public/all, x-chatbot-client-secret header via the
//    existing connector auth secret), guesses absent/disabled;
//  - unverified routes in every preset disabled by default with reason;
//  - catalog view filtered by preset (no Elite catalog for non-elite);
//  - pull info (memory fetch) errors classified per route, deduped,
//    no garbled duplicate prefix; website pages skipped gracefully.
// Run AFTER `npx tsc`: node tests/connector-evidence-routes.mjs
Object.assign(process.env, { LICENSE_MODE: "enforce" });
delete process.env.DATABASE_URL; delete process.env.MEMORY_WEBSITE_ALLOW_PRIVATE;
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + m); };

const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function matches(row, where = {}) {
  for (const [k, cond] of Object.entries(where)) {
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
      if ("in" in cond) { if (!cond.in.includes(row[k])) return false; continue; }
      continue;
    }
    if (row[k] !== cond) return false;
  }
  return true;
}
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const find = (where) => rows.find((r) => matches(r, where)) || null;
  return {
    findMany: async (args = {}) => {
      let r = rows.filter((x) => matches(x, args.where));
      if (args.orderBy) { const [k, d] = Object.entries(args.orderBy)[0];
        r.sort((a, b) => (a[k] > b[k] ? 1 : -1) * (d === "desc" ? -1 : 1)); }
      if (args.take) r = r.slice(0, args.take);
      return r.map((x) => ({ ...x }));
    },
    findFirst: async (args = {}) => { const r = find(args.where); return r ? { ...r } : null; },
    findUnique: async (args = {}) => { const r = find(args.where); return r ? { ...r } : null; },
    create: async ({ data }) => { const row = { id: name + "-" + (seq++),
      createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data };
      rows.push(row); return { ...row }; },
    createMany: async ({ data }) => { for (const d of data)
      rows.push({ id: name + "-" + (seq++), createdAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where);
      if (!row) throw new Error("not found " + name);
      Object.assign(row, data, { updatedAt: new Date() }); return { ...row }; },
    updateMany: async ({ where, data }) => { let n = 0;
      for (const r of rows) if (matches(r, where)) { Object.assign(r, data); n++; } return { count: n }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => matches(r, where));
      const [row] = rows.splice(i, 1); return row; },
    deleteMany: async ({ where = {} } = {}) => { const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1);
      return { count: before - rows.length }; },
    count: async (args = {}) => rows.filter((r) => matches(r, args.where)).length,
    upsert: async ({ where, create, update }) => { const row = find(where);
      if (row) { Object.assign(row, update); return { ...row }; }
      const r = { id: name + "-" + (seq++), createdAt: new Date(), updatedAt: new Date(), ...create };
      rows.push(r); return { ...r }; },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "ACTIVE", allowedDomains: [], connector: null });
prisma.knowledgeEntry = delegate("knowledgeEntry", { body: "", language: "auto", visibility: "public", status: "draft", metadata: {}, expiresAt: null, publishedAt: null, sourceName: null });
prisma.knowledgeChunk = delegate("knowledgeChunk", {});
prisma.memorySource = delegate("memorySource", { type: "website", config: {}, status: "active" });
prisma.memoryRun = delegate("memoryRun", { status: "queued", errors: [] });
prisma.auditLog = delegate("auditLog", { metadata: {} });
prisma.chatbotSetting = delegate("chatbotSetting", { clientKey: "default" });
prisma.lead = delegate("lead", { status: "NEW" });
prisma.unansweredQuestion = delegate("unansweredQuestion", { resolved: false });

const cat = await import("../dist/app/modules/Connector/connector.catalog.js");
const cfg = await import("../dist/app/modules/Connector/connector.routes-config.js");
const crawl = await import("../dist/app/modules/KnowledgeBase/website.crawl.js");
const publicResolver = async () => ["93.184.216.34"];

/* ── pure: error classification + prefix cleaning ── */
ok(crawl.cleanRouteErrorMessage(
  "Connector route classList failed: Fetch failed for https://api.example.com/api/classes: socket hang up",
  "https://api.example.com/api/classes") === "socket hang up",
  "garbled duplicate prefix stripped to core message");
ok(crawl.classifyRouteHttpError("botPublicAll", 401, { authHeaderName: "x-chatbot-client-secret" }).code === "ROUTE_AUTH_FAILED"
  && /x-chatbot-client-secret/.test(crawl.classifyRouteHttpError("botPublicAll", 401, { authHeaderName: "x-chatbot-client-secret" }).error),
  "401 classified ROUTE_AUTH_FAILED naming the client-secret header");
ok(crawl.classifyRouteHttpError("buildingList", 404).code === "ROUTE_NOT_FOUND"
  && crawl.classifyRouteThrownError("flatList", new Error("Fetch failed for https://x/api/flats: ECONNREFUSED"), "https://x/api/flats").code === "ROUTE_UNREACHABLE"
  && crawl.classifyRouteThrownError("x", new SyntaxError("Unexpected token < in JSON")).code === "ROUTE_INVALID_RESPONSE",
  "404/unreachable/non-JSON classified per route");

/* ── catalog audit: every preset, verified-only-enabled ── */
for (const preset of cat.CONNECTOR_PRESETS) {
  const entries = cat.catalogForPreset(preset);
  ok(entries.every((c) => c.presets.includes(preset)),
    `catalogForPreset(${preset}) only returns its own entries (${entries.length})`);
  const routes = cfg.presetRoutes(preset).routes;
  const enabledKeys = Object.entries(routes).filter(([, d]) => d.enabled).map(([k]) => k);
  ok(enabledKeys.every((k) => cat.catalogByKey.get(k)?.verified === true),
    `preset ${preset}: enabled routes all verified (${enabledKeys.join(",") || "none"})`);
}
ok(!cat.catalogForPreset("school").some((c) => c.presets.includes("elite-store") && !c.presets.includes("school"))
  && !cat.catalogForPreset("apartment").some((c) => c.key === "productList")
  && !cat.catalogForPreset("custom").some((c) => c.kind === "backend"),
  "elite catalog not returned for school/apartment/custom");
ok(cat.catalogForPreset("school").filter((c) => c.kind === "website").map((c) => c.key).join(",")
  === "faq,about,contact,terms,privacy,sitemap,pagePatterns",
  "school website pages separate kind incl pagePatterns");

/* ── strict kind separation in URL resolution ── */
const schoolCfg = cfg.normaliseConnectorRoutes({ preset: "school",
  backendBaseUrl: "https://api.school.example.com", websiteUrl: "https://school.example.com",
  routes: cfg.presetRoutes("school").routes, pagePatterns: [] });
ok(cfg.resolveRouteUrl(schoolCfg, "botPublicAll") === "https://api.school.example.com/api/bot/public/all"
  && cfg.resolveRouteUrl(schoolCfg, "terms") === "https://school.example.com/terms",
  "backend route on backendBaseUrl, website page on websiteUrl");
const noWebsite = cfg.normaliseConnectorRoutes({ preset: "school",
  backendBaseUrl: "https://api.school.example.com", websiteUrl: "",
  routes: cfg.presetRoutes("school").routes, pagePatterns: [] });
ok(cfg.resolveRouteUrl(noWebsite, "terms") === null,
  "website page never falls back to backendBaseUrl");
const noBackend = cfg.normaliseConnectorRoutes({ preset: "school",
  backendBaseUrl: "", websiteUrl: "https://school.example.com",
  routes: cfg.presetRoutes("school").routes, pagePatterns: [] });
ok(cfg.resolveRouteUrl(noBackend, "botPublicAll") === null,
  "backend route never falls back to websiteUrl");

/* ── school pull info: botPublicAll + secret header, pages skipped ── */
stores.clientConfig.push(
  { id: "c-school", clientKey: "school-evidence", businessType: "school",
    allowedDomains: ["school.example.com", "api.school.example.com"], config: {} },
  { id: "c-apt", clientKey: "apt-evidence", businessType: "apartment",
    allowedDomains: ["apt.example.com", "api.apt.example.com"], config: {} },
  { id: "c-school2", clientKey: "school-auth-fail", businessType: "school",
    allowedDomains: ["school.example.com", "api.school.example.com"], config: {} },
);
let applied = await cfg.applyConnectorPreset("school-evidence", "school",
  { backendBaseUrl: "https://api.school.example.com", websiteUrl: "https://school.example.com" });
// Owner sets the connector auth secret + enables website pages to prove
// missing pages skip gracefully instead of erroring.
await cfg.saveConnectorRoutes("school-evidence", { preset: "school",
  backendBaseUrl: "https://api.school.example.com", websiteUrl: "https://school.example.com",
  routes: { ...applied.routes,
    terms: { path: "/terms", method: "GET", enabled: true },
    privacy: { path: "/privacy", method: "GET", enabled: true },
    faq: { path: "/faq", method: "GET", enabled: true } },
  pagePatterns: ["/admission", "/pages/{slug}"],
  fieldMapping: applied.fieldMapping,
  auth: { headerName: "x-chatbot-client-secret", secret: "school-secret-123" } });

const fetched = [];
const schoolFetcher = async (url, opts = {}) => {
  fetched.push({ url, headers: opts.headers || {} });
  const u = new URL(url);
  const json = (body) => ({ status: 200, contentType: "application/json",
    body: JSON.stringify(body), finalUrl: url });
  if (u.hostname === "api.school.example.com" && u.pathname === "/api/bot/public/all")
    return json({ data: {
      schoolName: "Green Valley School", admissionOpen: true,
      contact: { phone: "01700000000", email: "office@school.example.com" },
      classes: [{ id: 1, name: "Class Six", description: "Morning shift, science and arts" }],
      notices: [{ id: 9, title: "Admission notice 2027", description: "Admission open for class six" }],
      fees: [{ id: 3, name: "Monthly fee", amount: 1500, className: "Class Six" }],
    } });
  if (u.pathname === "/")
    return { status: 200, contentType: "text/html", finalUrl: url,
      body: `<html><head><title>Green Valley School</title></head><body><main><h1>Green Valley School</h1><p>A caring school in Dhaka with morning and day shifts for every class.</p></main></body></html>` };
  return { status: 404, contentType: "text/html", body: "not found", finalUrl: url };
};
let out = await crawl.runWebsiteImport("school-evidence", {},
  { fetcher: schoolFetcher, resolver: publicResolver });
const botCall = fetched.find((f) => f.url.includes("/api/bot/public/all"));
ok(!!botCall && botCall.headers["x-chatbot-client-secret"] === "school-secret-123"
  && !botCall.headers.Authorization,
  "botPublicAll called with connector secret in x-chatbot-client-secret header");
ok(!fetched.some((f) => /\/(api\/(classes|notices|admissions|fees|class-routines|transport))/.test(f.url)),
  "guessed school backend routes never fetched");
ok(!fetched.some((f) => f.url.startsWith("https://api.school.example.com/terms")
    || f.url.startsWith("https://school.example.com/api/")),
  "website pages never on backend host, backend routes never on website host");
const schoolEntries = stores.knowledgeEntry.filter((e) => e.clientKey === "school-evidence");
ok(schoolEntries.some((e) => e.title === "Class Six" && e.metadata.connectorRoute === "botPublicAll")
  && schoolEntries.some((e) => e.title === "Admission notice 2027")
  && schoolEntries.some((e) => /01700000000/.test(e.body))
  && schoolEntries.some((e) => /Green Valley School/.test(e.body)),
  "botPublicAll sections memorised (classes/notices/contact/school info): "
  + schoolEntries.map((e) => e.title).join(" | "));
ok(out.run.errors.length === 0 && out.run.skipped >= 3,
  `missing website pages skipped gracefully, no error spam (errors=${JSON.stringify(out.run.errors)} skipped=${out.run.skipped})`);

/* ── failing enabled routes: one classified error each, deduped ── */
applied = await cfg.applyConnectorPreset("apt-evidence", "apartment",
  { backendBaseUrl: "https://api.apt.example.com", websiteUrl: "https://apt.example.com" });
await cfg.saveConnectorRoutes("apt-evidence", { preset: "apartment",
  backendBaseUrl: "https://api.apt.example.com", websiteUrl: "https://apt.example.com",
  routes: { ...applied.routes,
    publicApartmentList: { path: "/api/public/apartments", method: "GET", enabled: true },
    publicFlatMap: { path: "/api/public/apartments/{slug}/flat-map", method: "GET", enabled: true } },
  pagePatterns: [], fieldMapping: applied.fieldMapping });
const aptFetcher = async (url) => {
  const u = new URL(url);
  if (u.pathname === "/api/bot/public/all")
    return { status: 200, contentType: "application/json", finalUrl: url,
      body: JSON.stringify({ data: { sections: { apartments: [{ name: "Lakeview", slug: "lakeview", address: "Dhaka" }] } } }) };
  if (u.pathname === "/api/public/apartments")
    return { status: 404, contentType: "application/json", body: "{}", finalUrl: url };
  if (u.pathname.includes("flat-map"))
    throw new Error(`Connector route publicFlatMap failed: Fetch failed for ${url}: ECONNREFUSED`);
  if (u.pathname === "/")
    return { status: 200, contentType: "text/html", finalUrl: url,
      body: `<html><head><title>Apartment</title></head><body><main><p>Residents portal for the apartment building society office.</p></main></body></html>` };
  return { status: 404, contentType: "text/html", body: "nf", finalUrl: url };
};
out = await crawl.runWebsiteImport("apt-evidence", {},
  { fetcher: aptFetcher, resolver: publicResolver });
ok(out.run.errors.length === 2, "exactly one error per failing route: " + JSON.stringify(out.run.errors));
const bErr = out.run.errors.find((e) => e.routeKey === "publicApartmentList");
const fErr = out.run.errors.find((e) => e.routeKey === "publicFlatMap");
ok(bErr?.code === "ROUTE_NOT_FOUND" && bErr.kind === "backend" && bErr.status === 404
  && (bErr.error.match(/publicApartmentList/g) || []).length === 1,
  "publicApartmentList classified ROUTE_NOT_FOUND, route named once");
ok(fErr?.code === "ROUTE_UNREACHABLE" && !/Connector route|Fetch failed/.test(fErr.error)
  && (fErr.error.match(/publicFlatMap/g) || []).length === 1,
  "publicFlatMap classified ROUTE_UNREACHABLE, no garbled duplicate prefix: " + fErr?.error);

/* ── school auth failure names the header ── */
await cfg.applyConnectorPreset("school-auth-fail", "school",
  { backendBaseUrl: "https://api.school.example.com", websiteUrl: "https://school.example.com" });
out = await crawl.runWebsiteImport("school-auth-fail", {}, {
  resolver: publicResolver,
  fetcher: async (url) => {
    const u = new URL(url);
    if (u.pathname === "/api/bot/public/all")
      return { status: 401, contentType: "application/json", body: "{}", finalUrl: url };
    if (u.pathname === "/")
      return { status: 200, contentType: "text/html", finalUrl: url,
        body: `<html><head><title>School</title></head><body><main><p>School website home page with admission information for parents.</p></main></body></html>` };
    return { status: 404, contentType: "text/html", body: "nf", finalUrl: url };
  },
});
ok(out.run.errors.length === 1 && out.run.errors[0].routeKey === "botPublicAll"
  && out.run.errors[0].code === "ROUTE_AUTH_FAILED"
  && /x-chatbot-client-secret/.test(out.run.errors[0].error),
  "botPublicAll 401 = one ROUTE_AUTH_FAILED naming x-chatbot-client-secret");

console.log(`\nconnector-evidence-routes: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
