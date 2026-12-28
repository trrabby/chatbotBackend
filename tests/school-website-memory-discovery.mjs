// School website memory fetch diagnosis + fallback discovery +
// preset website-page audit (27 Dec 2026, no licence keys).
// Live diagnosis: https://schoolos.webcraft.com.bd pages are Next.js
// streamed shells — <main> holds only a Suspense loading fallback
// (extracted text 0-31 chars), real content streams later in the
// body; every page was skipped yet the run reported ready/0 created.
// Run AFTER `npx tsc`: node tests/school-website-memory-discovery.mjs
import assert from "node:assert";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-school-discovery",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.MEMORY_WEBSITE_ALLOW_PRIVATE;
const { prisma } = await import("../dist/shared/prisma.js");

let seq = 1; const stores = {};
function matches(row, where = {}) {
  return Object.entries(where).every(([k, cond]) => {
    if (k === "OR") return cond.some((w) => matches(row, w));
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(row[k]);
      if ("contains" in cond) return String(row[k] || "").toLowerCase().includes(String(cond.contains).toLowerCase());
      if (k.includes("_")) return Object.entries(cond).every(([fk, fv]) => row[fk] === fv);
      return true;
    }
    return row[k] === cond;
  });
}
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const find = (where) => rows.find((r) => matches(r, where)) || null;
  const decorate = (row, a = {}) => row ? { ...row,
    ...(a.include?._count ? { _count: { chunks: (stores.knowledgeChunk || []).filter((c) => c.entryId === row.id).length } } : {}) } : null;
  return {
    findMany: async (a = {}) => rows.filter((r) => matches(r, a.where)).slice(0, a.take || 10000).map((r) => decorate(r, a)),
    findFirst: async (a = {}) => decorate(find(a.where), a),
    findUnique: async (a = {}) => decorate(find(a.where), a),
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return decorate(row); },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: name + "-" + seq++, createdAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("nf " + name); Object.assign(row, data); row.updatedAt = new Date(); return decorate(row); },
    updateMany: async ({ where, data }) => { let n = 0; for (const r of rows) if (matches(r, where)) { Object.assign(r, data); n++; } return { count: n }; },
    delete: async ({ where }) => rows.splice(rows.findIndex((r) => matches(r, where)), 1)[0],
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => matches(r, a.where)).length,
    upsert: async ({ where, create, update }) => { const row = find(where); if (row) { Object.assign(row, update); return decorate(row); } const r = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...create }; rows.push(r); return decorate(r); },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "ACTIVE", allowedDomains: [], connector: null });
prisma.portalUser = delegate("portalUser", { role: "viewer", status: "active" });
prisma.portalSession = delegate("portalSession");
prisma.knowledgeEntry = delegate("knowledgeEntry", { body: "", language: "auto", visibility: "public", status: "draft", metadata: {}, expiresAt: null, publishedAt: null, sourceName: null });
prisma.knowledgeChunk = delegate("knowledgeChunk");
prisma.memorySource = delegate("memorySource", { type: "website", config: {}, status: "active" });
prisma.memoryRun = delegate("memoryRun", { status: "queued", errors: [] });
prisma.channelConfig = delegate("channelConfig", { config: {}, status: "disconnected" });
prisma.auditLog = delegate("auditLog", { metadata: {} });
prisma.chatbotSetting = delegate("chatbotSetting", { clientKey: "default" });
prisma.lead = delegate("lead", { status: "NEW" });
prisma.chatSession = delegate("chatSession", { channel: "web" });
prisma.chatMessage = delegate("chatMessage");
prisma.unansweredQuestion = delegate("unansweredQuestion", { resolved: false });
prisma.$queryRaw = async () => [{ ok: 1 }];

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };
const crawl = await import("../dist/app/modules/KnowledgeBase/website.crawl.js");
const cfg = await import("../dist/app/modules/Connector/connector.routes-config.js");
const cat = await import("../dist/app/modules/Connector/connector.catalog.js");
const publicResolver = async () => ["93.184.216.34"];

/* ── pure: streamed-shell extraction (schoolos shape) ── */
const shellPage = (title, streamed, desc = "Greenfield Model School") => `<html><head><title>${title}</title>
<meta name="description" content="${desc}"></head><body>
<header><nav><a href="/">Home</a><a href="/admission">Admission</a></nav></header>
<main id="main-content"><!--$?--><template id="B:0"></template><section><div role="status" aria-label="লোড হচ্ছে…">লোড হচ্ছে…</div></section></main>
<footer><nav>Footer links</nav><p>Copyright school</p></footer>
<div hidden id="S:0"><section><h1>${title}</h1><p>${streamed}</p></section></div>
<script>self.__next_f.push([1,"stream"])</script></body></html>`;
const ex = crawl.extractPage(shellPage("Admission",
  "Admission for 2027 is open. Application fee is 500 taka. Apply at the school office before 31 January 2027."),
  "https://schoolos.webcraft.com.bd/admission");
ok(ex.extractedFrom === "body-fallback" && ex.text.includes("Application fee is 500 taka")
  && !ex.text.includes("লোড হচ্ছে") && !ex.text.includes("Copyright"),
  "streamed shell: body-fallback extracts real content, drops loading/footer");
const pureShell = crawl.extractPage(
  `<html><head><title>School</title><meta name="description" content="Short"></head><body><main><div>লোড হচ্ছে…</div></main><script>self.__next_f.push([])</script></body></html>`,
  "https://schoolos.webcraft.com.bd/");
ok(pureShell.shellOnly === true && pureShell.text.length < 40, "pure JS shell flagged shellOnly");
const normal = crawl.extractPage(
  `<html><head><title>About</title></head><body><header>Nav junk that is long enough to matter here ok</header><main><p>${"Real main content about the school and its teachers. ".repeat(6)}</p></main><footer>Footer</footer></body></html>`,
  "https://school.example.com/about");
ok(normal.extractedFrom === "main" && !normal.text.includes("Nav junk"), "normal page still prefers <main>");

/* ── pure: backend candidate derivation ── */
const cands = crawl.deriveBackendCandidates("https://schoolos.webcraft.com.bd/", { robotsDisallowsApi: true });
ok(cands[0].url === "https://schoolapi.webcraft.com.bd/api/bot/public/all"
  && cands[0].via === "derived os->api backend host"
  && !cands.some((c) => c.origin === "https://schoolos.webcraft.com.bd"),
  "schoolos -> schoolapi unified route first; same host skipped when robots disallows /api/");
ok(crawl.deriveBackendCandidates("https://www.example.com/")[0].origin === "https://api.example.com",
  "www -> api host");
ok(crawl.deriveBackendCandidates("https://schoolos.webcraft.com.bd/",
  { backendBaseUrl: "https://configured.example.com" })[0].via === "configured backendBaseUrl",
  "configured backendBaseUrl tried first");
/* 28 Dec owner report: discovery invented api.schoolapi… — never again */
const fromBackendHost = crawl.deriveBackendCandidates("https://schoolapi.webcraft.com.bd/");
ok(fromBackendHost.length === 1
  && fromBackendHost[0].url === "https://schoolapi.webcraft.com.bd/api/bot/public/all",
  "schoolapi host preserved exactly, sole candidate, no api.schoolapi");
const configuredOnly = crawl.deriveBackendCandidates("https://schoolapi.webcraft.com.bd/",
  { backendBaseUrl: "https://schoolapi.webcraft.com.bd" });
ok(configuredOnly.length === 1
  && configuredOnly[0].url === "https://schoolapi.webcraft.com.bd/api/bot/public/all",
  "configured schoolapi + schoolapi start: one exact candidate, no invented hosts");
const healedHost = crawl.deriveBackendCandidates("https://api.schoolapi.webcraft.com.bd/");
ok(healedHost.length === 1
  && healedHost[0].url === "https://schoolapi.webcraft.com.bd/api/bot/public/all",
  "stored api.schoolapi self-heals to schoolapi");
const osCands = crawl.deriveBackendCandidates("https://schoolos.webcraft.com.bd/");
ok(osCands[0].url === "https://schoolapi.webcraft.com.bd/api/bot/public/all"
  && !osCands.some((c) => /api\.school|schoolosapi/.test(c.url)),
  "schoolos derives schoolapi only, no api.schoolos/schoolosapi guesses");
const fullUrlBase = cfg.normaliseConnectorRoutes({
  preset: "school",
  backendBaseUrl: "https://schoolapi.webcraft.com.bd/api/bot/public/all",
  websiteUrl: "https://schoolos.webcraft.com.bd" });
ok(fullUrlBase.backendBaseUrl === "https://schoolapi.webcraft.com.bd"
  && cfg.resolveRouteUrl(fullUrlBase, "botPublicAll") === "https://schoolapi.webcraft.com.bd/api/bot/public/all",
  "full unified URL in Backend base URL normalises to origin, path never doubled");
const doubledHostBase = cfg.normaliseConnectorRoutes({
  preset: "school", backendBaseUrl: "https://api.schoolapi.webcraft.com.bd",
  websiteUrl: "https://schoolos.webcraft.com.bd" });
ok(doubledHostBase.backendBaseUrl === "https://schoolapi.webcraft.com.bd"
  && cfg.resolveRouteUrl(doubledHostBase, "botPublicAll") === "https://schoolapi.webcraft.com.bd/api/bot/public/all",
  "api.schoolapi backendBaseUrl self-heals to schoolapi on save/load");

/* pasted secret: encrypted at rest, sent in header, never in view */
const secretCfg = cfg.normaliseConnectorRoutes({
  preset: "school", backendBaseUrl: "https://schoolapi.webcraft.com.bd",
  websiteUrl: "https://schoolos.webcraft.com.bd",
  authHeader: "x-chatbot-client-secret", authEnv: "", authSecret: "school-secret-123" });
ok(secretCfg.auth.secretSet === true && !!secretCfg.auth.secretEncrypted
  && !secretCfg.auth.secretEncrypted.includes("school-secret-123")
  && !secretCfg.auth.envName,
  "pasted secret encrypted, no env name required for school");
ok(cfg.authHeadersForRoute(secretCfg, cat.catalogByKey.get("botPublicAll"))["x-chatbot-client-secret"] === "school-secret-123",
  "pasted secret sent as x-chatbot-client-secret");
const secretView = cfg.connectorRoutesView(secretCfg);
ok(secretView.auth.secretSet === true && !JSON.stringify(secretView).includes("school-secret-123"),
  "secret value never returned in view, only secretSet");

/* ── preset audit: school website pages ── */
const school = cfg.presetRoutes("school");
ok(school.routes.botPublicAll.enabled === true
  && Object.keys(school.routes)[0] === "botPublicAll",
  "school preset: unified bot route first + enabled (preferred)");
ok(!school.routes.terms && !school.routes.privacy && !school.routes.delivery && !school.routes.policy
  && !school.routes.productList,
  "school preset: no terms/privacy/delivery/policy/product routes");
ok(["faq", "about", "contact", "sitemap"].every((k) => school.routes[k]?.enabled === true),
  "school preset: verified HTML pages faq/about/contact/sitemap enabled");
ok(JSON.stringify(school.pagePatterns) === JSON.stringify([...cat.SCHOOL_VERIFIED_PAGE_PATHS])
  && !school.pagePatterns.some((x) => /product|categor|shop|pages|classes/.test(x)),
  "school pagePatterns = verified sitemap pages only, no product/page guesses");
const schoolView = cfg.connectorRoutesView(cfg.normaliseConnectorRoutes({
  preset: "school", backendBaseUrl: "https://schoolapi.webcraft.com.bd",
  websiteUrl: "https://schoolos.webcraft.com.bd", routes: school.routes,
  pagePatterns: school.pagePatterns, fieldMapping: school.fieldMapping }));
ok(schoolView.catalog[0].key === "botPublicAll" && schoolView.catalog[0].preferred === true
  && /Unified bot route \(preferred\)/.test(schoolView.catalog[0].label)
  && !/Elite/.test(schoolView.catalog[0].purpose),
  "school catalog view: botPublicAll labelled preferred, no Elite text");
ok(schoolView.websiteCatalog.every((c) => c.memorySource === "html-memory-fetch"
    && /^HTML memory fetch/.test(c.label))
  && !schoolView.websiteCatalog.some((c) => ["terms", "privacy", "delivery", "policy"].includes(c.key))
  && schoolView.websiteCatalog.filter((c) => ["faq", "about", "contact", "sitemap"].includes(c.key))
    .every((c) => c.verified === true),
  "school website catalog: HTML-memory-fetch labelled, verified pages only");
ok(!("products" in schoolView.endpoints) && !("packages" in schoolView.endpoints)
  && schoolView.endpoints.botPublicAll === "/api/bot/public/all",
  "school view endpoints carry no product/package keys");
const healed = cfg.normaliseConnectorRoutes({
  preset: "school", backendBaseUrl: "https://schoolapi.webcraft.com.bd",
  websiteUrl: "https://schoolos.webcraft.com.bd",
  routes: { botPublicAll: { path: "/api/bot/public/all", method: "GET", enabled: true },
    terms: { path: "/terms", method: "GET", enabled: false },
    privacy: { path: "/privacy", method: "GET", enabled: false } },
  pagePatterns: ["/admission", "/notices/{slug}", "/classes/{slug}", "/pages/{slug}"] });
ok(!healed.routes.terms && !healed.routes.privacy
  && JSON.stringify(healed.pagePatterns) === JSON.stringify([...cat.SCHOOL_VERIFIED_PAGE_PATHS])
  && healed.routes.faq?.enabled === true,
  "saved school config self-heals: invalid pages/patterns replaced with verified list");

/* ── mock runs ── */
function addClient(clientKey, extra = {}) {
  stores.clientConfig.push({ id: "id-" + clientKey, clientKey, businessType: "school",
    allowedDomains: ["schoolos.example.com"], config: {}, features: {},
    licenseStatus: "ACTIVE", connector: null, shopApiBaseUrl: null,
    createdAt: new Date(), updatedAt: new Date(), ...extra });
}
const botJson = JSON.stringify({ success: true, data: {
  school: { name: "Greenfield Model School", phone: "01710000002", email: "office@greenfield.example.com", address: "Dhaka" },
  circulars: [{ titleEn: "Admission circular 2027", body: "Admission for 2027 is open until 31 January 2027." }],
  notices: [{ title: "Winter break notice", body: "School reopens after winter break on Sunday." }],
  fees: { structures: [{ feeHead: "Monthly tuition", amount: 2500, className: "Class 6", frequency: "monthly" }] },
} });
function makeFetcher(handler) {
  const calls = [];
  const fetcher = async (url, opts = {}) => {
    calls.push({ url, headers: opts.headers || {} });
    const u = new URL(url);
    const hit = handler(u, opts);
    return hit || { status: 404, contentType: "text/html", body: "not found", finalUrl: url };
  };
  return { fetcher, calls };
}
const robotsBody = "User-agent: *\nAllow: /\nDisallow: /dashboard/\nDisallow: /api/\nSitemap: https://schoolos.example.com/sitemap.xml\n";

/* A: streamed shell site with sitemap -> body-fallback memory */
addClient("school-a");
{
  const pages = {
    "/": shellPage("Home", "Greenfield Model School is a caring school in Dhaka serving Kindergarten to Class 10 since 1998."),
    "/admission": shellPage("Admission", "Admission for 2027 is open. Application fee is 500 taka. Apply at the school office."),
    "/notices": shellPage("Notices", "First term examination starts on 10 March. Collect admit cards from the class teacher."),
  };
  const { fetcher, calls } = makeFetcher((u) => {
    if (u.hostname !== "schoolos.example.com") return null;
    if (u.pathname === "/robots.txt") return { status: 200, contentType: "text/plain", body: robotsBody, finalUrl: u.href };
    if (u.pathname === "/sitemap.xml") return { status: 200, contentType: "application/xml",
      body: `<urlset>${Object.keys(pages).map((p) => `<url><loc>https://schoolos.example.com${p}</loc></url>`).join("")}</urlset>`, finalUrl: u.href };
    return pages[u.pathname] ? { status: 200, contentType: "text/html", body: pages[u.pathname], finalUrl: u.href } : null;
  });
  const out = await crawl.runWebsiteImport("school-a", { url: "https://schoolos.example.com/" },
    { fetcher, resolver: publicResolver });
  ok(out.run.status === "ready" && out.summary.total >= 3 && out.summary.sitemapDiscovered === 3
    && out.summary.discovery.length === 0,
    `streamed shell + sitemap: ready total=${out.summary.total} sitemap=${out.summary.sitemapDiscovered}`);
  ok(stores.knowledgeEntry.some((e) => e.clientKey === "school-a" && /Application fee is 500/.test(e.body)
    && e.metadata.extractedFrom === "body-fallback"),
    "admission memory created from streamed body text");
  ok(!calls.some((c) => c.url.includes("schoolapi")), "no backend discovery needed when HTML memory works");
}

/* B: pure shell, no connector -> discovered schoolapi unified route */
addClient("school-b");
{
  const { fetcher } = makeFetcher((u) => {
    if (u.hostname === "schoolapi.example.com" && u.pathname === "/api/bot/public/all")
      return { status: 200, contentType: "application/json", body: botJson, finalUrl: u.href };
    if (u.hostname === "schoolos.example.com" && u.pathname === "/robots.txt")
      return { status: 200, contentType: "text/plain", body: robotsBody, finalUrl: u.href };
    if (u.hostname === "schoolos.example.com" && u.pathname === "/")
      return { status: 200, contentType: "text/html", body: shellPage("Home", "", "Short"), finalUrl: u.href };
    return null;
  });
  const out = await crawl.runWebsiteImport("school-b", { url: "https://schoolos.example.com/" },
    { fetcher, resolver: publicResolver });
  ok(out.run.status === "ready" && out.summary.total >= 3
    && out.summary.discovery.some((d) => d.code === "DISCOVERED" && d.url.includes("schoolapi.example.com")),
    `pure shell: discovered unified route memorised total=${out.summary.total}`);
  ok(out.summary.warnings.some((w) => /Save it as the connector backendBaseUrl/.test(w)),
    "discovery warning tells owner to save backendBaseUrl");
  ok(stores.knowledgeEntry.some((e) => e.clientKey === "school-b" && /Monthly tuition/.test(e.body)),
    "fee memory from discovered bot route");
}

/* C: pure shell, schoolapi 403 -> failed, meaningful, never silent zero */
addClient("school-c");
{
  const { fetcher } = makeFetcher((u) => {
    if (u.hostname === "schoolapi.example.com")
      return { status: 403, contentType: "application/json", body: '{"success":false,"message":"Forbidden"}', finalUrl: u.href };
    if (u.hostname === "schoolos.example.com" && u.pathname === "/robots.txt")
      return { status: 200, contentType: "text/plain", body: robotsBody, finalUrl: u.href };
    if (u.hostname === "schoolos.example.com" && u.pathname === "/")
      return { status: 200, contentType: "text/html", body: shellPage("Home", "", "Short"), finalUrl: u.href };
    return null;
  });
  const out = await crawl.runWebsiteImport("school-c", { url: "https://schoolos.example.com/" },
    { fetcher, resolver: publicResolver });
  ok(out.run.status === "failed" && out.summary.total === 0
    && out.run.errors.some((e) => e.code === "BOT_ROUTE_AUTH_REQUIRED"
      && /schoolapi\.example\.com/.test(e.error) && /client secret/.test(e.error)
      && /0|No memory created/.test(e.error)),
    "403 bot route: run FAILED with classified auth guidance + counts");
  ok(/No memory created/.test(out.summary.message) && out.summary.shellPages >= 1,
    "summary message/counts meaningful on zero");
}

/* D: unified 404 on derived backend -> school section routes */
addClient("school-d");
{
  const { fetcher } = makeFetcher((u) => {
    if (u.hostname === "schoolapi.example.com" && u.pathname === "/api/bot/public/notices")
      return { status: 200, contentType: "application/json",
        body: JSON.stringify({ success: true, data: { notices: [{ title: "Exam routine", body: "First term exam routine published for all classes." }] } }), finalUrl: u.href };
    if (u.hostname === "schoolapi.example.com" && u.pathname === "/api/bot/public/fees")
      return { status: 200, contentType: "application/json",
        body: JSON.stringify({ success: true, data: { structures: [{ feeHead: "Admission fee", amount: 5000, className: "Class 1" }] } }), finalUrl: u.href };
    if (u.hostname === "schoolos.example.com" && u.pathname === "/robots.txt")
      return { status: 200, contentType: "text/plain", body: robotsBody, finalUrl: u.href };
    if (u.hostname === "schoolos.example.com" && u.pathname === "/")
      return { status: 200, contentType: "text/html", body: shellPage("Home", "", "Short"), finalUrl: u.href };
    return null;
  });
  const out = await crawl.runWebsiteImport("school-d", { url: "https://schoolos.example.com/" },
    { fetcher, resolver: publicResolver });
  ok(out.run.status === "ready" && out.summary.total >= 2
    && out.summary.discovery.some((d) => d.via === "school section route" && d.code === "DISCOVERED"),
    `unified 404: school section routes memorised total=${out.summary.total}`);
}

/* E: connector configured (wrong backend + secret) -> discovery sends secret */
addClient("school-e");
await cfg.saveConnectorRoutes("school-e", {
  preset: "school", backendBaseUrl: "https://wrongapi.example.com",
  websiteUrl: "https://schoolos.example.com",
  routes: cfg.presetRoutes("school").routes,
  pagePatterns: cfg.presetRoutes("school").pagePatterns,
  fieldMapping: cfg.presetRoutes("school").fieldMapping,
  auth: { headerName: "x-chatbot-client-secret", secret: "school-secret-123" },
});
{
  const { fetcher, calls } = makeFetcher((u, opts) => {
    if (u.hostname === "schoolapi.example.com" && u.pathname === "/api/bot/public/all"
        && opts.headers?.["x-chatbot-client-secret"] === "school-secret-123")
      return { status: 200, contentType: "application/json", body: botJson, finalUrl: u.href };
    if (u.hostname === "schoolapi.example.com")
      return { status: 403, contentType: "application/json", body: "{}", finalUrl: u.href };
    if (u.hostname === "schoolos.example.com" && u.pathname === "/robots.txt")
      return { status: 200, contentType: "text/plain", body: robotsBody, finalUrl: u.href };
    if (u.hostname === "schoolos.example.com")
      return { status: 200, contentType: "text/html", body: shellPage("Page", "", "Short"), finalUrl: u.href };
    return null;
  });
  const out = await crawl.runWebsiteImport("school-e", { url: "https://schoolos.example.com/" },
    { fetcher, resolver: publicResolver });
  ok(out.run.status === "ready" && out.summary.total >= 3
    && calls.some((c) => c.url.includes("schoolapi.example.com")
      && c.headers["x-chatbot-client-secret"] === "school-secret-123"),
    "configured secret sent to discovered backend host; memory created");
  ok(out.run.errors.some((e) => e.routeKey === "botPublicAll"),
    "wrong configured backend still reported as its own classified route error");
}

/* F: meta-only shell + discovery blocked -> ready but flagged */
addClient("school-f");
{
  const { fetcher } = makeFetcher((u) => {
    if (u.hostname === "schoolapi.example.com")
      return { status: 403, contentType: "application/json", body: "{}", finalUrl: u.href };
    if (u.hostname === "schoolos.example.com" && u.pathname === "/robots.txt")
      return { status: 200, contentType: "text/plain", body: robotsBody, finalUrl: u.href };
    if (u.hostname === "schoolos.example.com" && u.pathname === "/")
      return { status: 200, contentType: "text/html",
        body: shellPage("Home", "", "Greenfield Model School in Dhaka: admission, notices, classes and contact information for parents."),
        finalUrl: u.href };
    return null;
  });
  const out = await crawl.runWebsiteImport("school-f", { url: "https://schoolos.example.com/" },
    { fetcher, resolver: publicResolver });
  ok(out.run.status === "ready" && out.summary.total >= 1 && out.summary.metaOnlyPages >= 1
    && out.run.errors.some((e) => e.code === "WEBSITE_META_ONLY"),
    "meta-only memory flagged WEBSITE_META_ONLY, not silent");
}

console.log(`\n${n}/${n} school website memory discovery checks passed`);
