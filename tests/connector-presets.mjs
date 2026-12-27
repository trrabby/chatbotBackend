// Connector project presets (backend): school / apartment / webcraft /
// real-estate presets + route keys + field mappings, ecommerce/elite
// alias onto elite-store, generic/knowledge/custom remain, preselect
// helper by businessType, real-estate quick messages, config/view
// businessType+recommendedPreset exposure.
// Run AFTER `npx tsc`: node tests/connector-presets.mjs
import http from "node:http";
Object.assign(process.env, { LICENSE_MODE: "enforce", MEMORY_WEBSITE_ALLOW_PRIVATE: "true" });
delete process.env.DATABASE_URL;
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + m); };

/* Mock project backend (origin + /api paths). */
const hits = [];
const property = { id: 7, title: "3BHK Flat in Uttara", slug: "3bhk-uttara",
  description: "South-facing flat", price: 8500000, location: "Uttara, Dhaka",
  area: "Uttara", bedrooms: 3, bathrooms: 2, size: 1450, status: "available",
  image: "https://img.example/flat.jpg", url: "https://example.com/properties/3bhk-uttara" };
const mock = http.createServer((req, res) => {
  hits.push(`${req.method} ${req.url}`);
  res.setHeader("content-type", "application/json");
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/api/properties") return res.end(JSON.stringify({ data: [property] }));
  if (u.pathname === "/api/areas") return res.end(JSON.stringify({ data: [{ id: 1, name: "Uttara", slug: "uttara", propertyCount: 12 }] }));
  if (u.pathname === "/api/dues") return res.end(JSON.stringify({ data: [{ id: 1, name: "Service charge", amount: 3000, dueAmount: 3000, status: "due" }] }));
  res.statusCode = 404; res.end(JSON.stringify({ message: "nope" }));
}).listen(0, "127.0.0.1");
await new Promise((r) => mock.on("listening", r));
const ORIGIN = `http://127.0.0.1:${mock.address().port}`;

const { prisma } = await import("../dist/shared/prisma.js");
const rows = [
  { clientKey: "re1", businessType: "real-estate", config: {} },
  { clientKey: "school1", businessType: "school", config: {} },
  { clientKey: "apt1", businessType: "apartment", config: {} },
  { clientKey: "wc1", businessType: "webcraft", config: {} },
  { clientKey: "shop1", businessType: "ecommerce", config: {} },
  { clientKey: "fresh1", businessType: "Real Estate", config: {} },
];
prisma.clientConfig = {
  findUnique: async ({ where }) => rows.find((r) => r.clientKey === where.clientKey) || null,
  update: async ({ where, data }) => { const r = rows.find((x) => x.clientKey === where.clientKey); Object.assign(r, data); return r; },
};

const cat = await import("../dist/app/modules/Connector/connector.catalog.js");
const cfg = await import("../dist/app/modules/Connector/connector.routes-config.js");
const P = await import("../dist/app/modules/Presets/preset-lines.js");
const svc = await import("../dist/app/modules/Connector/connector.service.js");

/* preset names + aliases */
ok(cfg.CONNECTOR_PRESETS.join(",") ===
  "elite-store,school,apartment,webcraft,real-estate,generic-rest,knowledge-only,custom",
  "preset list: " + cfg.CONNECTOR_PRESETS.join(","));
for (const [alias, canonical] of [["ecommerce", "elite-store"], ["elite", "elite-store"],
  ["e-commerce", "elite-store"], ["generic", "generic-rest"], ["knowledge", "knowledge-only"],
  ["realestate", "real-estate"], ["property", "real-estate"], ["webcraft-agency", "webcraft"],
  ["school", "school"], ["custom", "custom"]])
  ok(cfg.normaliseConnectorPreset(alias) === canonical, `preset alias ${alias} -> ${canonical}`);
ok(cfg.normaliseConnectorPreset("bogus") === null && cfg.normaliseConnectorPreset("") === null,
  "unknown preset -> null");

/* route keys + catalog entries */
const NEW_KEYS = ["propertyList", "propertyDetail", "propertySearch", "areaList", "visitBooking",
  "botPublicAll", "botSchoolInfo", "admissionInfo", "classList", "schoolNoticeList", "feeStructure",
  "achievementList", "botQuickMessages", "classRoutine", "transportInfo",
  "publicApartmentList", "publicApartmentDetail", "publicFlatMap", "waitingListSignup",
  "apartmentPublicSettings", "noticeList", "duesList", "maintenanceList", "maintenanceRequest",
  "serviceList", "serviceDetail", "packageList", "packageDetail", "portfolioList", "portfolioDetail",
  "testimonialList", "teamList", "publicSettings", "terms", "privacy"];
ok(NEW_KEYS.every((k) => cfg.ROUTE_KEYS.includes(k)), "ROUTE_KEYS has every project key");
const byKey = Object.fromEntries(cat.CONNECTOR_CATALOG.map((c) => [c.key, c]));
ok(NEW_KEYS.every((k) => byKey[k]?.key && byKey[k]?.path && byKey[k]?.purpose),
  "catalog entry for every project key");
ok(byKey.duesList.auth === "customer" && byKey.maintenanceList.auth === "customer"
  && byKey.propertyList.auth === "public" && byKey.admissionInfo.auth === "client-secret"
  && byKey.publicApartmentList.auth === "public",
  "personal routes customer-auth, school bot client-secret, apartment public public");
ok(byKey.visitBooking.method === "POST" && byKey.visitBooking.destructive === true
  && byKey.maintenanceRequest.destructive === true, "booking/maintenance POSTs destructive (dry-run)");
ok(byKey.serviceList.verified === true && byKey.packageList.path === "/api/cms/products/public"
  && byKey.propertyList.verified === false, "webcraft paths verified mirror defaults, others starting points");
/* kind / verified / presets audit across the whole catalog */
ok(cat.CONNECTOR_CATALOG.every((c) => (c.kind === "backend" || c.kind === "website")
  && Array.isArray(c.presets) && c.presets.length && typeof c.verified === "boolean"),
  "every catalog entry has kind + presets list + verified bool");
ok(cat.CONNECTOR_CATALOG.filter((c) => !c.verified).every((c) => c.enabled === false && c.disabledReason),
  "unverified guessed routes/pages disabled by default with reason");
ok(cat.CONNECTOR_CATALOG.filter((c) => c.enabled).every((c) => c.verified),
  "only verified routes enabled by default");
for (const k of ["terms", "privacy", "faq", "about", "contact", "sitemap"])
  ok(byKey[k].kind === "website" && byKey[k].enabled === false, `${k} is website kind, not backend`);
ok(cat.PAGE_PATTERNS_ENTRY.kind === "website" && cat.PAGE_PATTERNS_ENTRY.key === "pagePatterns",
  "pagePatterns is website kind, separate from backend routes");
ok(byKey.botPublicAll.kind === "backend" && byKey.botPublicAll.verified === true
  && byKey.botPublicAll.enabled === true && byKey.botPublicAll.method === "GET"
  && byKey.botPublicAll.path === "/api/bot/public/all"
  && byKey.botPublicAll.auth === "client-secret"
  && byKey.botPublicAll.authHeaderName === "x-chatbot-client-secret"
  && byKey.botPublicAll.presets.join(",") === "elite-store,school,apartment,webcraft",
  "botPublicAll: verified unified route every project preset, client-secret header");
ok(byKey.classList.verified === true && byKey.classList.enabled === false
  && byKey.classList.path === "/api/bot/public/classes"
  && byKey.schoolNoticeList.path === "/api/bot/public/notices"
  && byKey.noticeList.presets.join(",") === "apartment"
  && byKey.classRoutine.verified === false && byKey.transportInfo.verified === false,
  "school exact bot sections optional/disabled; routine/transport unverified");

/* preset route maps + field mappings */
const re = cfg.presetRoutes("real-estate");
ok(re.routes.propertyList.path === "/api/properties"
  && re.routes.propertyDetail.path === "/api/properties/{slug}"
  && re.routes.propertySearch.path === "/api/properties?search={query}"
  && re.routes.areaList.path === "/api/areas"
  && re.routes.visitBooking.method === "POST"
  && re.routes.terms.path === "/terms" && re.routes.privacy.path === "/privacy",
  "real-estate preset paths");
for (const f of ["title", "price", "location", "area", "bedrooms", "bathrooms", "size", "status", "image", "url"])
  ok(re.fieldMapping.fields[f] === f, `real-estate field mapping ${f}`);
ok(re.fieldMapping.fields.name === "title", "real-estate name mirrors title");
const school = cfg.presetRoutes("school");
ok(school.routes.botPublicAll.path === "/api/bot/public/all" && school.routes.botPublicAll.enabled === true
  && school.routes.admissionInfo.path === "/api/bot/public/admissions" && school.routes.admissionInfo.enabled === false
  && school.routes.classList.path === "/api/bot/public/classes"
  && school.routes.schoolNoticeList.path === "/api/bot/public/notices"
  && school.routes.feeStructure.path === "/api/bot/public/fees"
  && !school.routes.noticeList && !school.routes.publicSettings
  && school.fieldMapping.fields.amount === "amount",
  "school preset: botPublicAll preferred, exact sections optional/disabled");
ok(Object.entries(school.routes).filter(([, d]) => d.enabled).map(([k]) => k).join(",")
    === "botPublicAll,faq,about,contact,sitemap"
  && !school.routes.terms && !school.routes.privacy
  && school.routes.sitemap.path === "/sitemap.xml"
  && JSON.stringify(school.pagePatterns) === JSON.stringify(
    ["/", "/about", "/admission", "/notices", "/achievements", "/leaderboard", "/gallery", "/downloads", "/faq", "/contact"]),
  "school preset: botPublicAll preferred + verified HTML pages enabled; no terms/privacy/product patterns");
const apt = cfg.presetRoutes("apartment");
ok(apt.routes.botPublicAll.enabled === true
  && apt.routes.publicApartmentList.path === "/api/public/apartments" && apt.routes.publicApartmentList.enabled === false
  && apt.routes.publicFlatMap.path === "/api/public/apartments/{slug}/flat-map"
  && apt.routes.duesList.path === "/api/bills"
  && apt.routes.maintenanceList.path === "/api/maintenance"
  && apt.routes.maintenanceRequest.method === "POST"
  && !apt.routes.publicSettings
  && Object.entries(apt.routes).filter(([,d]) => d.enabled).map(([k]) => k).join(",") === "botPublicAll"
  && apt.fieldMapping.fields.monthlyRent === "monthlyRent",
  "apartment preset: botPublicAll only enabled, exact routes optional/disabled");
const wc = cfg.presetRoutes("webcraft");
ok(wc.routes.serviceList.path === "/api/cms/services/public"
  && wc.routes.packageList.path === "/api/cms/products/public"
  && wc.routes.portfolioList.path === "/api/cms/portfolio/public"
  && wc.routes.testimonialList.path === "/api/cms/testimonials/public"
  && wc.routes.teamList.path === "/api/team/public"
  && wc.routes.publicSettings.path === "/api/site-settings/public"
  && wc.routes.terms.path === "/terms" && wc.routes.privacy.path === "/privacy",
  "webcraft preset paths");
ok(Object.values(re.routes).every((d) => d.enabled === false) && !re.routes.publicSettings,
  "real-estate preset: unverified guesses ALL disabled");
ok(wc.routes.botPublicAll.enabled === true && wc.routes.serviceList.enabled === false
  && wc.routes.packageList.enabled === false && wc.routes.publicSettings.enabled === false
  && wc.routes.terms.enabled === false
  && wc.fieldMapping.fields.price === "packages.0.price",
  "webcraft preset: botPublicAll only enabled, CMS optional, nested package price");
ok(Object.values(cfg.presetRoutes("generic-rest").routes).every((d) => d.enabled === false),
  "generic-rest preset: every guessed route disabled by default");
ok(JSON.stringify(cfg.presetRoutes("ecommerce").routes) === JSON.stringify(cfg.presetRoutes("elite-store").routes)
  && JSON.stringify(cfg.presetRoutes("elite").routes) === JSON.stringify(cfg.presetRoutes("elite-store").routes),
  "ecommerce/elite alias = elite-store routes");
ok(cfg.presetRoutes("generic").routes.productList.path === "/products"
  && cfg.presetRoutes("generic").routes.terms.path === "/terms"
  && Object.keys(cfg.presetRoutes("knowledge").routes).length === 0
  && Object.keys(cfg.presetRoutes("custom").routes).length === 0,
  "generic/knowledge/custom remain");

/* businessType normalise + preselect helper */
for (const [raw, type] of [["real-estate", "real-estate"], ["Real Estate", "real-estate"],
  ["realestate", "real-estate"], ["property", "real-estate"], ["flat sale", "real-estate"],
  ["housing developer", "real-estate"], ["housing", "apartment"], ["apartment", "apartment"],
  ["school", "school"], ["ecommerce", "ecommerce"], ["webcraft-agency", "webcraft"]])
  ok(P.normaliseBusinessType(raw) === type, `normaliseBusinessType ${raw} -> ${type}`);
for (const [bt, preset] of [["ecommerce", "elite-store"], ["shop", "elite-store"],
  ["school", "school"], ["apartment", "apartment"], ["webcraft", "webcraft"],
  ["real-estate", "real-estate"], ["Real Estate", "real-estate"],
  ["informative", "generic-rest"], ["generic", "generic-rest"], [undefined, "generic-rest"]])
  ok(cfg.recommendedConnectorPreset(bt) === preset
    && cfg.preselectConnectorPreset(bt) === preset, `preselect ${bt} -> ${preset}`);

/* real-estate quick messages */
const lines = P.defaultPresetLines("real-estate");
ok(lines.map((l) => l.id).join(",") === "properties,areas,price,book-visit,support,visit-website",
  "real-estate quick messages: " + lines.map((l) => l.id).join(","));
ok(lines.find((l) => l.id === "book-visit").action === "lead"
  && lines.find((l) => l.id === "visit-website").action === "open-link"
  && lines.find((l) => l.id === "visit-website").url === "{websiteUrl}/properties"
  && lines.every((l) => l.labelEn && l.labelBn && l.queryEn && l.queryBn)
  && P.validatePresetLines(lines).length === lines.length,
  "real-estate set: lead + open-link + BN/EN, validates");
ok(P.presetBusinessTypeCatalog().some((c) => c.type === "real-estate"
  && c.defaults.some((l) => l.id === "book-visit")), "business-type catalog carries real-estate");
const { goldenSetFor } = await import("../dist/app/modules/Answering/golden-set.js");
ok(goldenSetFor("real-estate").length === 50, "golden set real-estate = 50");

/* apply presets: origin base, /api stripped, view exposure */
let applied = await cfg.applyConnectorPreset("re1", "real-estate",
  { backendBaseUrl: ORIGIN + "/api", websiteUrl: ORIGIN });
ok(applied.preset === "real-estate" && applied.backendBaseUrl === ORIGIN
  && applied.businessType === "real-estate", "real-estate applied, origin base, businessType mirrored");
let view = cfg.connectorRoutesView(applied);
ok(view.businessType === "real-estate" && view.recommendedPreset === "real-estate"
  && view.presets.includes("school") && view.presetAliases.ecommerce === "elite-store"
  && view.catalog.find((c) => c.key === "propertyList").defined === true
  && view.endpoints.properties === "/api/properties",
  "view exposes businessType+recommendedPreset+presets+catalog");
ok(view.catalog.every((c) => c.presets.includes("real-estate"))
  && !view.catalog.some((c) => ["productList", "cartGet", "botPublicAll", "serviceList"].includes(c.key))
  && view.disabledModules.length === 0,
  "non-elite view: NO elite catalog, NO elite disabledModules");
ok(view.websiteCatalog.map((c) => c.key).join(",") === "faq,about,contact,terms,privacy,sitemap,pagePatterns"
  && view.backendCatalog.every((c) => c.kind === "backend" && c.verified === false && c.enabled === false && c.disabledReason),
  "real-estate view: backend guesses unverified+disabled, website pages separate");
applied = await cfg.applyConnectorPreset("shop1", "ecommerce",
  { backendBaseUrl: ORIGIN + "/api", websiteUrl: ORIGIN });
ok(applied.preset === "elite-store" && applied.routes.productList.path === "/api/products",
  "apply ecommerce alias stores elite-store");
applied = await cfg.applyConnectorPreset("school1", "school",
  { backendBaseUrl: ORIGIN, websiteUrl: ORIGIN });
ok(applied.routes.botPublicAll.path === "/api/bot/public/all" && applied.routes.botPublicAll.enabled === true
  && applied.routes.feeStructure.enabled === false && applied.routes.classList.enabled === false
  && applied.auth.headerName === "x-chatbot-client-secret"
  && cfg.connectorRoutesView(applied).recommendedPreset === "school",
  "school applied: botPublicAll enabled, sections optional + client-secret header ensured");
ok(cfg.connectorRoutesView(applied).catalog.every((c) => c.presets.includes("school"))
  && !cfg.connectorRoutesView(applied).catalog.some((c) => c.key === "productList"),
  "school view catalog has no elite entries");
applied = await cfg.applyConnectorPreset("apt1", "apartment",
  { backendBaseUrl: ORIGIN, websiteUrl: ORIGIN });
ok(applied.routes.duesList.path === "/api/bills"
  && cfg.connectorRoutesView(applied).businessType === "apartment", "apartment applied");
applied = await cfg.applyConnectorPreset("wc1", "webcraft-agency",
  { backendBaseUrl: ORIGIN + "/api", websiteUrl: ORIGIN });
ok(applied.preset === "webcraft" && applied.backendBaseUrl === ORIGIN
  && applied.routes.packageList.path === "/api/cms/products/public", "webcraft alias applied, /api stripped");
let threw = false;
try { await cfg.applyConnectorPreset("re1", "bogus", {}); } catch (e) { threw = e.code === "CONNECTOR_PRESET_UNKNOWN"; }
ok(threw, "unknown preset refused on apply");
threw = false;
try { await cfg.applyConnectorPreset("re1", "school", {}); } catch (e) { threw = e.code === "CONNECTOR_PRESET_CONFIRM_REQUIRED"; }
ok(threw, "preset replace over saved routes still needs confirmReplace");

/* shorthand route aliases save canonical, view stays canonical */
const saved = await cfg.saveConnectorRoutes("school1", { preset: "school", backendBaseUrl: ORIGIN,
  routes: { admission: "/api/admissions", fees: "/api/fees", routine: "/api/class-routines",
    notice: "/api/notices", transport: "/api/transport", class: "/api/classes" } });
ok(!saved.routes.admissionInfo && !saved.routes.feeStructure && !saved.routes.classList
  && !saved.routes.noticeList
  && saved.routes.botPublicAll.path === "/api/bot/public/all"
  && saved.auth.headerName === "x-chatbot-client-secret"
  && !("admission" in saved.routes),
  "school save: exact guessed paths dropped, botPublicAll + header ensured");
const savedCustom = await cfg.saveConnectorRoutes("school1", { preset: "school", backendBaseUrl: ORIGIN,
  routes: { classList: { path: "/api/v2/classes", method: "GET", enabled: true } } });
ok(savedCustom.routes.classList.path === "/api/v2/classes" && savedCustom.routes.classList.enabled === true,
  "owner-customised school path kept (only exact guesses dropped)");
view = cfg.connectorRoutesView(saved);
ok(view.routes.botPublicAll && !("admission" in view.routes) && !("fees" in view.routes),
  "view exposes canonical keys only (no shorthand duplicates)");
ok(cfg.canonicalRouteKey("dues") === "duesList" && cfg.canonicalRouteKey("properties") === "propertyList"
  && cfg.canonicalRouteKey("maintenance") === "maintenanceList", "canonicalRouteKey shorthand");

/* test-route: unverified guess dry-runs until owner enables it, then
 * executes + maps; booking always dry-runs */
await cfg.applyConnectorPreset("re1", "real-estate",
  { backendBaseUrl: ORIGIN, websiteUrl: ORIGIN, confirmReplace: true });
let r = await cfg.testConnectorRoute("re1", { routeKey: "propertyList" }, { allowPrivate: true });
ok(r.ok && r.dryRun === true && r.executed === false && r.kind === "backend" && r.verified === false,
  "unverified propertyList disabled by default: test-route dry-runs");
await cfg.saveConnectorRoutes("re1", { preset: "real-estate", backendBaseUrl: ORIGIN, websiteUrl: ORIGIN,
  routes: { ...cfg.presetRoutes("real-estate").routes,
    propertyList: { path: "/api/properties", method: "GET", enabled: true },
    areaList: { path: "/api/areas", method: "GET", enabled: true } },
  pagePatterns: cfg.presetRoutes("real-estate").pagePatterns,
  fieldMapping: cfg.presetRoutes("real-estate").fieldMapping });
r = await cfg.testConnectorRoute("re1", { routeKey: "propertyList" }, { allowPrivate: true });
ok(r.ok && r.count === 1 && r.sample.title === "3BHK Flat in Uttara" && r.sample.price === 8500000
  && r.sample.location === "Uttara, Dhaka" && r.sample.area === "Uttara"
  && r.sample.bedrooms === 3 && r.sample.bathrooms === 2 && r.sample.size === 1450
  && r.sample.status === "available" && r.sample.image && r.sample.url,
  "mock propertyList mapped sample: " + JSON.stringify(r.sample));
r = await cfg.testConnectorRoute("re1", { routeKey: "areas" }, { allowPrivate: true });
ok(r.ok && r.routeKey === "areaList" && r.count === 1, "test-route alias areas executes areaList");
const before = hits.length;
r = await cfg.testConnectorRoute("re1", { routeKey: "visitBooking" }, { allowPrivate: true });
ok(r.ok && r.dryRun === true && r.executed === false && hits.length === before,
  "visitBooking dry-runs, mock never hit: " + r.method + " " + r.url);
r = await cfg.testConnectorRoute("re1", { routeKey: "terms" }, { allowPrivate: true });
ok(r.url === ORIGIN + "/terms", "terms page route resolves on websiteUrl");

/* recommendation before first save + connector config surface */
const rec = await cfg.connectorRecommendation("fresh1");
ok(rec.businessType === "real-estate" && rec.recommendedPreset === "real-estate"
  && rec.presets.length === 8, "recommendation for unconfigured client");
ok(svc.normaliseConnectorConfig({ type: "school", baseUrl: ORIGIN })?.preset === "school"
  && svc.normaliseConnectorConfig({ type: "ecommerce", baseUrl: ORIGIN })?.type === "webcraft-app"
  && svc.normaliseConnectorConfig({ type: "knowledge" })?.type === "knowledge-only"
  && svc.normaliseConnectorConfig({ type: "bogus", baseUrl: ORIGIN }) === null,
  "connector config type accepts preset names/aliases");
const savedCfg = await svc.ConnectorService.saveConfig("fresh1",
  { type: "real-estate", baseUrl: ORIGIN, websiteUrl: ORIGIN });
ok(savedCfg.preset === "real-estate" && savedCfg.businessType === "real-estate"
  && savedCfg.recommendedPreset === "real-estate"
  && savedCfg.routes?.propertyList?.path === "/api/properties",
  "saveConfig preset seeds routes + exposes businessType/recommendedPreset");
const gotCfg = await svc.ConnectorService.getConfig("fresh1");
ok(gotCfg.businessType === "real-estate" && gotCfg.recommendedPreset === "real-estate"
  && gotCfg.preset === "real-estate", "getConfig exposes businessType+recommendedPreset");
threw = false;
try {
  await svc.ConnectorService.saveConfig("fresh1",
    { type: "generic-rest", baseUrl: ORIGIN, preset: "bogus", routes: {} });
} catch (e) { threw = e.code === "CONNECTOR_PRESET_UNKNOWN" || /preset must be/.test(e.message); }
ok(threw, "saveConfig unknown preset still refused");

mock.close();
console.log(`\nconnector-presets: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
