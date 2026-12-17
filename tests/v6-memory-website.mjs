import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  WEBCRAFT_LICENSE_KEY: "shared-key", CHATBOT_ADMIN_KEY: "adminkey",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.MEMORY_WEBSITE_ALLOW_PRIVATE;
const { prisma } = await import("../dist/shared/prisma.js");

/* in-memory delegates (same shape as tests/v6-platform.mjs) */
let seq = 1; const stores = {};
function matchVal(v, cond) {
  if (cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
    if ("in" in cond) return cond.in.includes(v);
    if ("gt" in cond) return v > cond.gt;
    if ("contains" in cond) return String(v || "").toLowerCase().includes(String(cond.contains).toLowerCase());
    return true;
  }
  return v === cond;
}
function matches(row, where = {}) {
  for (const [k, cond] of Object.entries(where)) {
    if (k === "OR") { if (!cond.some((w) => matches(row, w))) return false; continue; }
    if (k === "AND") { if (!cond.every((w) => matches(row, w))) return false; continue; }
    if (k.includes("_") && cond && typeof cond === "object" && !(cond instanceof Date)) {
      for (const [fk, fv] of Object.entries(cond)) if (row[fk] !== fv) return false;
      continue;
    }
    if (!matchVal(row[k], cond)) return false;
  }
  return true;
}
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const withInclude = (row, args = {}) => {
    if (!row) return null;
    const out = { ...row };
    if (args.select) { const sel = {}; for (const k of Object.keys(args.select)) sel[k] = row[k]; return sel; }
    if (args.include?._count) {
      out._count = {};
      for (const rel of Object.keys(args.include._count.select)) {
        out._count[rel] = rel === "chunks" ? stores.knowledgeChunk.filter((r) => r.entryId === row.id).length : 0;
      }
    }
    if (args.include?.user) out.user = stores.portalUser.find((u) => u.id === row.userId) || null;
    return out;
  };
  const find = (where) => rows.find((r) => matches(r, where)) || null;
  return {
    findMany: async (args = {}) => { let r = rows.filter((x) => matches(x, args.where)); if (args.orderBy) { const [k, d] = Object.entries(args.orderBy)[0]; r.sort((a, b) => (a[k] > b[k] ? 1 : -1) * (d === "desc" ? -1 : 1)); } if (args.take) r = r.slice(0, args.take); return r.map((x) => withInclude(x, args)); },
    findFirst: async (args = {}) => withInclude(find(args.where), args),
    findUnique: async (args = {}) => withInclude(find(args.where), args),
    create: async ({ data }) => { const row = { id: name + "-" + (seq++), createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: name + "-" + (seq++), createdAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("not found " + name); Object.assign(row, data, { updatedAt: new Date() }); return { ...row }; },
    updateMany: async ({ where, data }) => { let n = 0; for (const r of rows) if (matches(r, where)) { Object.assign(r, data); n++; } return { count: n }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => matches(r, where)); const [row] = rows.splice(i, 1); return row; },
    deleteMany: async ({ where = {} } = {}) => { const before = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1); return { count: before - rows.length }; },
    count: async (args = {}) => rows.filter((r) => matches(r, args.where)).length,
    upsert: async ({ where, create, update }) => { const row = find(where); if (row) { Object.assign(row, update); return { ...row }; } const r = { id: name + "-" + (seq++), createdAt: new Date(), updatedAt: new Date(), ...create }; rows.push(r); return { ...r }; },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "ACTIVE", allowedDomains: [], connector: null });
prisma.portalUser = delegate("portalUser", { role: "viewer", status: "active" });
prisma.portalSession = delegate("portalSession", {});
prisma.ssoNonce = delegate("ssoNonce", {});
prisma.knowledgeEntry = delegate("knowledgeEntry", { body: "", language: "auto", visibility: "public", status: "draft", metadata: {}, expiresAt: null, publishedAt: null, sourceName: null });
prisma.knowledgeChunk = delegate("knowledgeChunk", {});
prisma.memorySource = delegate("memorySource", { type: "website", config: {}, status: "active" });
prisma.memoryRun = delegate("memoryRun", { status: "queued", errors: [] });
prisma.channelConfig = delegate("channelConfig", { config: {}, status: "disconnected" });
prisma.auditLog = delegate("auditLog", { metadata: {} });
prisma.chatbotSetting = delegate("chatbotSetting", { clientKey: "default" });
prisma.lead = delegate("lead", { status: "NEW" });
prisma.chatSession = delegate("chatSession", { channel: "web" });
prisma.chatMessage = delegate("chatMessage", {});
prisma.unansweredQuestion = delegate("unansweredQuestion", { resolved: false });
prisma.$queryRaw = async () => [{ ok: 1 }];

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };
const crawl = await import("../dist/app/modules/KnowledgeBase/website.crawl.js");
const kb = await import("../dist/app/modules/KnowledgeBase/knowledgebase.service.js");

/* ── pure: SSRF IP classification ── */
for (const ip of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.1", "169.254.169.254", "100.64.1.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "2001:db8::1"])
  ok(crawl.isPrivateIp(ip), `private IP blocked ${ip}`);
for (const ip of ["93.184.216.34", "8.8.8.8", "2606:2800:220:1:248:1893:25c8:1946"])
  ok(!crawl.isPrivateIp(ip), `public IP allowed ${ip}`);
const publicResolver = async () => ["93.184.216.34"];
const privateResolver = async () => ["10.1.2.3"];
await assert.rejects(() => crawl.assertUrlSafe("ftp://shop.example.com/x", { resolver: publicResolver }), /http/); n++; console.log("ok - non-http scheme refused");
await assert.rejects(() => crawl.assertUrlSafe("https://localhost/admin", { resolver: publicResolver }), /local\/internal/); n++; console.log("ok - localhost refused");
await assert.rejects(() => crawl.assertUrlSafe("https://169.254.169.254/latest/meta-data/", {}), /private\/internal/); n++; console.log("ok - metadata IP refused");
await assert.rejects(() => crawl.assertUrlSafe("https://shop.example.com/", { resolver: privateResolver }), /private\/internal/); n++; console.log("ok - DNS resolving private refused");
await assert.rejects(() => crawl.assertUrlSafe("https://user:pass@shop.example.com/", { resolver: publicResolver }), /credentials/); n++; console.log("ok - credential URL refused");
ok((await crawl.assertUrlSafe("https://shop.example.com/", { resolver: publicResolver })).hostname === "shop.example.com", "public approved URL passes SSRF check");

/* ── pure: robots / classify / canonical / extract ── */
const robots = crawl.parseRobots("User-agent: *\nDisallow: /private/\nAllow: /private/public\nSitemap: https://shop.example.com/sitemap.xml\n");
ok(!crawl.robotsAllows(robots, "/private/secret") && crawl.robotsAllows(robots, "/private/public") && crawl.robotsAllows(robots, "/product/x"), "robots longest-match allow/disallow");
ok(robots.sitemaps.length === 1, "robots sitemap line parsed");
ok(crawl.classifyRoute("https://s/product/blue-shirt") === "product"
  && crawl.classifyRoute("https://s/category/shirts") === "category"
  && crawl.classifyRoute("https://s/delivery-info") === "delivery"
  && crawl.classifyRoute("https://s/return-policy") === "return-policy"
  && crawl.classifyRoute("https://s/faq") === "faq"
  && crawl.classifyRoute("https://s/contact") === "contact"
  && crawl.classifyRoute("https://s/about-us") === "about"
  && crawl.classifyRoute("https://s/blog/hello") === "page", "route classification");
ok(crawl.canonicalizeUrl("https://SHOP.example.com/product/x/?utm_source=fb&b=2&a=1#frag") === "https://shop.example.com/product/x?a=1&b=2", "canonical strips tracking/hash/sort");
const og = crawl.extractPage(`<html><head><title>OG Shoe</title><meta property="og:type" content="product"><meta property="og:title" content="OG Shoe"><meta property="product:price:amount" content="999"><meta property="product:price:currency" content="BDT"></head><body><main><p>A comfortable running shoe for daily use in Dhaka weather.</p></main></body></html>`, "https://shop.example.com/shoe");
ok(og.routeType === "product" && og.product.priceSnapshot.price === "999", "OpenGraph product detected + snapshot");
ok(!crawl.buildEntryBody(og, "2026-12-17T00:00:00Z").includes("999") && /stale snapshot, not live/.test(crawl.buildEntryBody(og, "2026-12-17T00:00:00Z")), "price never in body, stale disclaimer present");

/* ── mock website + injected fetcher ── */
let productDesc = "Soft cotton panjabi for Eid, breathable fabric, helps with hot weather comfort.";
const pages = () => ({
  "/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /private/\n" },
  "/sitemap.xml": { status: 200, body: `<?xml version="1.0"?><urlset>
    <url><loc>https://shop.example.com/product/cotton-panjabi</loc></url>
    <url><loc>https://shop.example.com/category/panjabi</loc></url>
    <url><loc>https://shop.example.com/delivery</loc></url>
    <url><loc>https://shop.example.com/faq</loc></url>
    <url><loc>https://shop.example.com/private/secret</loc></url>
    <url><loc>https://other.example.com/product/evil</loc></url></urlset>` },
  "/": { status: 200, body: `<html><head><title>Alpha Shop</title></head><body><main><h1>Alpha Shop</h1><p>Welcome to Alpha Shop, quality clothing for Bangladesh.</p><a href="/about-us">About</a> <a href="/contact">Contact</a></main></body></html>` },
  "/product/cotton-panjabi": { status: 200, body: `<html><head><title>Cotton Panjabi</title>
    <link rel="canonical" href="https://shop.example.com/product/cotton-panjabi">
    <script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: "Cotton Panjabi", description: productDesc, category: "Panjabi", brand: { "@type": "Brand", name: "Alpha" }, sku: "PAN-1", color: "White", additionalProperty: [{ "@type": "PropertyValue", name: "Usefulness", value: "breathable for hot weather" }], hasVariant: [{ "@type": "Product", name: "Cotton Panjabi M", size: "M" }, { "@type": "Product", name: "Cotton Panjabi L", size: "L" }], offers: { "@type": "Offer", price: "1250", priceCurrency: "BDT", availability: "https://schema.org/InStock" } })}</script></head>
    <body><main><h1>Cotton Panjabi</h1><p>${productDesc}</p></main></body></html>` },
  "/category/panjabi": { status: 200, body: `<html><head><title>Panjabi collection</title></head><body><main><p>Our panjabi collection includes cotton and silk panjabi for men.</p></main></body></html>` },
  "/delivery": { status: 200, body: `<html><head><title>Delivery</title></head><body><main><p>Delivery charge inside Dhaka is 70 taka. Outside Dhaka 130 taka. Delivery takes 2 to 3 days.</p></main></body></html>` },
  "/faq": { status: 200, body: `<html><head><title>FAQ</title></head><body><main><p>Frequently asked questions: cash on delivery is available everywhere in Bangladesh.</p></main></body></html>` },
  "/about-us": { status: 200, body: `<html><head><title>About Alpha</title></head><body><main><p>Alpha Shop started in Dhaka and sells quality clothing online.</p></main></body></html>` },
  "/contact": { status: 200, body: `<html><head><title>Contact</title></head><body><main><p>Contact Alpha Shop by phone or Messenger any day from 9am to 9pm.</p></main></body></html>` },
  "/private/secret": { status: 200, body: `<html><body><main><p>Secret internal page that must never become memory.</p></main></body></html>` },
});
const fetchedUrls = [];
const mockFetcher = async (url) => {
  fetchedUrls.push(url);
  const path = new URL(url).pathname;
  const hit = pages()[path];
  return hit ? { status: hit.status, contentType: "text/html", body: hit.body, finalUrl: url }
             : { status: 404, contentType: "text/html", body: "not found", finalUrl: url };
};
const deps = { fetcher: mockFetcher, resolver: publicResolver, allowPrivate: false };

stores.clientConfig.push(
  { id: "c-alpha", clientKey: "client-alpha-1", shopName: "Alpha Shop", allowedDomains: ["shop.example.com"], config: {}, features: {}, licenseStatus: "ACTIVE", connector: null, shopApiBaseUrl: null, createdAt: new Date(), updatedAt: new Date() },
  { id: "c-beta", clientKey: "client-beta-22", shopName: "Beta", allowedDomains: [], config: {}, features: {}, licenseStatus: "ACTIVE", connector: null, shopApiBaseUrl: null, createdAt: new Date(), updatedAt: new Date() },
  { id: "c-gamma", clientKey: "client-gamma-3", shopName: "Gamma", allowedDomains: [], config: {}, features: {}, licenseStatus: "ACTIVE", connector: { type: "generic-rest", baseUrl: "https://shop.example.com/api" }, shopApiBaseUrl: null, createdAt: new Date(), updatedAt: new Date() },
);

/* approved-domain rule */
await assert.rejects(() => crawl.runWebsiteImport("client-beta-22", { url: "https://shop.example.com/" }, deps), /No website domain is configured/); n++; console.log("ok - no domain configured refused with clear message");
await assert.rejects(() => crawl.runWebsiteImport("client-alpha-1", { url: "https://other.example.com/" }, deps), /not this client's approved website domain/); n++; console.log("ok - other domain refused");
ok(fetchedUrls.length === 0, "refused runs fetch nothing");

/* first run */
let out = await crawl.runWebsiteImport("client-alpha-1", { url: "https://shop.example.com/", scheduleHours: 24, createdBy: "owner@alpha.test" }, deps);
ok(out.run.status === "ready" && out.run.created >= 6, `first run ready, created=${out.run.created} fetched=${out.run.pagesFetched} skipped=${out.run.skipped} errors=${JSON.stringify(out.run.errors)}`);
ok(!fetchedUrls.some((u) => u.includes("/private/")), "robots-disallowed page never fetched");
ok(!stores.knowledgeEntry.some((e) => String(e.body).includes("Secret internal")), "robots page not in memory");
const product = stores.knowledgeEntry.find((e) => e.sourceType === "website-product");
ok(!!product && product.metadata.routeType === "product" && product.metadata.canonicalUrl === "https://shop.example.com/product/cotton-panjabi", "website-product entry with canonical metadata");
ok(product.metadata.priceSnapshot.price === "1250" && /NOT live/.test(product.metadata.priceSnapshot.label) && product.metadata.priceSnapshot.fetchedAt, "price snapshot stale-labelled in metadata");
ok(!product.body.includes("1250") && /stale snapshot, not live/.test(product.body) && /shop API/.test(product.body), "body has no price, states live from shop API");
ok(product.body.includes("Brand: Alpha") && product.body.includes("Cotton Panjabi M") && /Usefulness/.test(product.body), "brand/variants/usefulness extracted");
ok(product.metadata.conversionStatus === "ready" && product.status === "published", "conversion ready + published");
const delivery = stores.knowledgeEntry.find((e) => e.metadata?.routeType === "delivery");
ok(!!delivery && delivery.sourceType === "website", "delivery route classified as website entry");
const sourceId = out.source.id;
ok(out.source.scheduleHours === 24 && out.source.nextRunAt, "schedule stored with nextRunAt");

/* refresh unchanged -> all unchanged, no duplicates */
const entryCount1 = stores.knowledgeEntry.length;
out = await crawl.runWebsiteImport("client-alpha-1", { url: "https://shop.example.com/" }, deps);
ok(out.run.created === 0 && out.run.updated === 0 && out.run.unchanged >= 6, `refresh unchanged counted (${out.run.unchanged})`);
ok(stores.knowledgeEntry.length === entryCount1, "dedupe: no duplicate entries on refresh");

/* changed product -> exactly one updated */
productDesc = "Premium soft cotton panjabi for Eid and weddings, breathable fabric, helps with hot weather comfort.";
out = await crawl.runWebsiteImport("client-alpha-1", { url: "https://shop.example.com/" }, deps);
ok(out.run.updated === 1 && out.run.created === 0, `changed page updated only (updated=${out.run.updated} unchanged=${out.run.unchanged})`);
ok(stores.knowledgeEntry.find((e) => e.id === product.id).body.includes("weddings"), "updated body stored");

/* limits: maxPages respected (gamma via connector domain) */
out = await crawl.runWebsiteImport("client-gamma-3", { url: "https://shop.example.com/", maxPages: 2 }, deps);
ok(out.run.pagesFetched <= 2, `maxPages limit respected (fetched=${out.run.pagesFetched})`);
ok(stores.knowledgeEntry.some((e) => e.clientKey === "client-gamma-3"), "connector/shop domain approved without allowedDomains");

/* scheduled due + runDue */
const srcRow = stores.memorySource.find((s) => String(s.id) === String(sourceId));
srcRow.nextRunAt = new Date(Date.now() - 60_000);
const due = await crawl.MemorySourceService.dueSources();
ok(due.some((s) => String(s.id) === String(sourceId)), "due source listed");
const dueOut = await crawl.runDueSources(deps);
ok(dueOut.ran >= 1 && dueOut.results[0].status === "ready", "run-due refreshes scheduled source");

/* conversion derivation for legacy entries */
stores.knowledgeEntry.push({ id: "legacy-1", clientKey: "client-alpha-1", title: "Legacy", body: "old", sourceType: "manual", status: "published", visibility: "public", language: "auto", metadata: {}, createdAt: new Date(), updatedAt: new Date() });
stores.knowledgeChunk.push({ id: "lc1", entryId: "legacy-1", clientKey: "client-alpha-1", chunkIndex: 0, text: "old", contentHash: "x" });
stores.knowledgeEntry.push({ id: "legacy-2", clientKey: "client-alpha-1", title: "Legacy empty", body: "", sourceType: "manual", status: "draft", visibility: "public", language: "auto", metadata: {}, createdAt: new Date(), updatedAt: new Date() });
const listed = await kb.KnowledgeBaseService.list("client-alpha-1", { limit: 500 });
ok(listed.find((e) => e.id === "legacy-1").conversionStatus === "ready", "legacy entry with chunks derives ready");
ok(listed.find((e) => e.id === "legacy-2").conversionStatus === "queued", "legacy entry without chunks derives queued (not fake ready)");

/* ── HTTP: portal isolation + developer all-clients ── */
const auth = await import("../dist/app/modules/Portal/portal.auth.js");
stores.portalUser.push(
  { id: "u-alpha", clientKey: "client-alpha-1", email: "owner@alpha.test", role: "owner", status: "active", createdAt: new Date(), updatedAt: new Date() },
  { id: "u-beta", clientKey: "client-beta-22", email: "owner@beta.test", role: "owner", status: "active", createdAt: new Date(), updatedAt: new Date() },
);
stores.portalSession.push(
  { id: "s-alpha", userId: "u-alpha", clientKey: "client-alpha-1", tokenHash: auth.sha256("tok-alpha"), expiresAt: new Date(Date.now() + 3600_000), createdAt: new Date() },
  { id: "s-beta", userId: "u-beta", clientKey: "client-beta-22", tokenHash: auth.sha256("tok-beta"), expiresAt: new Date(Date.now() + 3600_000), createdAt: new Date() },
);
const appMod = await import("../dist/app.js"); const app = appMod.default?.default || appMod.default;
const srv = app.listen(0, "127.0.0.1"); await new Promise((r) => srv.on("listening", r));
const BASE = `http://127.0.0.1:${srv.address().port}`;
const req = async (method, path, body, headers = {}) => {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  let j = null; try { j = await r.json(); } catch { /* noop */ }
  return { status: r.status, j };
};
const A = { authorization: "Bearer tok-alpha" }, B = { authorization: "Bearer tok-beta" };
let r = await req("GET", "/api/portal/knowledge?source=website-product", undefined, A);
ok(r.status === 200 && r.j.data.length === 1 && r.j.data[0].routeType === "product" && r.j.data[0].conversionStatus === "ready" && r.j.data[0].chunkCount >= 1, "portal memory list filters + route/index/chunks");
r = await req("GET", "/api/portal/knowledge", undefined, B);
ok(r.status === 200 && r.j.data.length === 0, "portal isolation: beta sees none of alpha memory");
r = await req("POST", "/api/portal/knowledge/test-retrieval", { query: "cotton panjabi hot weather" }, A);
ok(r.status === 200 && r.j.data.grounded && r.j.data.chunks.some((c) => /Panjabi/.test(c.title)), "portal test retrieval finds product memory");
r = await req("POST", "/api/portal/knowledge/test-retrieval", { query: "cotton panjabi hot weather" }, B);
ok(r.status === 200 && !r.j.data.grounded, "test retrieval isolation across clients");
r = await req("POST", "/api/portal/knowledge/website/run", { url: "https://shop.example.com/" }, B);
ok(r.status === 422 && /No website domain is configured/.test(r.j.message), "portal website run refused without domain (clear message)");
r = await req("GET", "/api/portal/knowledge/website/sources", undefined, A);
ok(r.status === 200 && r.j.data.length === 1 && r.j.data[0].domain === "shop.example.com", "portal sources list");
r = await req("GET", "/api/portal/knowledge/website/runs", undefined, A);
ok(r.status === 200 && r.j.data.length >= 3 && r.j.data[0].status === "ready", "portal runs list with status/counts");
/* manual entry conversion lifecycle over HTTP */
r = await req("POST", "/api/portal/knowledge", { title: "Warranty", body: "Every product has a one year warranty from Alpha Shop.", status: "published" }, A);
ok(r.status === 201 && r.j.data.entry.conversionStatus === "ready" && r.j.data.entry.metadata.conversionStatus === "ready", "manual entry conversion queued->processing->ready stored");

/* developer all-clients */
r = await req("GET", "/api/dev/memory", undefined, { "x-chatbot-admin-key": "adminkey" });
ok(r.status === 401, "admin key refused for all-clients memory (developer only)");
r = await req("GET", "/api/admin/memory", undefined, A);
ok(r.status === 401, "portal session refused for all-clients memory");
r = await req("POST", "/api/dev/login", { username: "dev", password: "devpass123" });
const D = { authorization: "Bearer " + r.j.data.token };
r = await req("GET", "/api/dev/memory?source=website-product", undefined, D);
ok(r.status === 200 && r.j.data.entries.length >= 1 && r.j.data.entries.every((e) => e.sourceType === "website-product"), "developer all-clients list + source filter");
r = await req("GET", "/api/dev/memory?clientKey=client-alpha-1&status=published&search=panjabi", undefined, D);
ok(r.status === 200 && r.j.data.entries.length >= 1 && r.j.data.entries.every((e) => e.clientKey === "client-alpha-1"), "developer client/status/search filters");
r = await req("GET", "/api/dev/memory/clients", undefined, D);
ok(r.status === 200 && r.j.data.some((c) => c.clientKey === "client-alpha-1" && c.websiteEntries >= 6), "developer clients summary");
r = await req("GET", "/api/dev/memory/clients/client-alpha-1", undefined, D);
ok(r.status === 200 && r.j.data.entries.length >= 6 && r.j.data.sources.length === 1 && r.j.data.runs.length >= 3, "developer open client memory (entries+sources+runs)");
r = await req("GET", "/api/dev/memory/audit", undefined, D);
ok(r.status === 200 && r.j.data.some((a) => a.action === "knowledge.create"), "developer memory audit view");
r = await req("POST", "/api/dev/memory/clients/client-beta-22/website/run", { url: "https://shop.example.com/" }, D);
ok(r.status === 422 && /No website domain/.test(r.j.message), "developer website run still domain-guarded");
r = await req("POST", "/api/dev/memory/clients/client-alpha-1/test-retrieval", { query: "delivery charge inside Dhaka" }, D);
ok(r.status === 200 && r.j.data.grounded, "developer test retrieval per client");

/* delete source removes entries + chunks */
const chunksBefore = stores.knowledgeChunk.filter((c) => c.clientKey === "client-alpha-1").length;
r = await req("DELETE", `/api/portal/knowledge/website/sources/${sourceId}`, undefined, B);
ok(r.status === 404, "cross-client delete-source blocked");
r = await req("DELETE", `/api/portal/knowledge/website/sources/${sourceId}`, undefined, A);
ok(r.status === 200 && r.j.data.deletedEntries >= 6, `delete source removes entries (${r.j.data.deletedEntries})`);
ok(!stores.knowledgeEntry.some((e) => e.clientKey === "client-alpha-1" && String(e.sourceType).startsWith("website")), "website entries gone after delete-source");
ok(stores.knowledgeChunk.filter((c) => c.clientKey === "client-alpha-1").length < chunksBefore, "chunks removed with source entries");

/* default fetcher: redirect cross-domain + size cap (local mock server) */
process.env.MEMORY_WEBSITE_ALLOW_PRIVATE = "true";
const local = http.createServer((rq, rs) => {
  if (rq.url === "/redir") { rs.writeHead(302, { location: "http://localhost:" + local.address().port + "/x" }); rs.end(); }
  else if (rq.url === "/big") { rs.writeHead(200, { "content-type": "text/html" }); rs.end("x".repeat(50_000)); }
  else { rs.writeHead(200, { "content-type": "text/html" }); rs.end("<html><body>hi</body></html>"); }
});
await new Promise((res) => local.listen(0, "127.0.0.1", res));
const lp = local.address().port;
await assert.rejects(
  () => crawl.defaultFetcher(`http://127.0.0.1:${lp}/redir`, { timeoutMs: 5000, maxBytes: 100000, userAgent: "test" }),
  /different domain/); n++; console.log("ok - redirect to different domain refused");
await assert.rejects(
  () => crawl.defaultFetcher(`http://127.0.0.1:${lp}/big`, { timeoutMs: 5000, maxBytes: 10000, userAgent: "test" }),
  /larger than/); n++; console.log("ok - response size cap enforced");
delete process.env.MEMORY_WEBSITE_ALLOW_PRIVATE;
local.close(); srv.close();
console.log(`\nV6 MEMORY-WEBSITE TEST: ${n} assertions passed`);
process.exit(0);
