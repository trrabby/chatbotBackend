// Elite Store catalog (backend): exact verified routes, preset, enabled
// preservation, destructive/disabled dry-run test-route, mock Elite API.
// Run AFTER `npx tsc`: node tests/elite-catalog.mjs
import http from "node:http";
Object.assign(process.env, { LICENSE_MODE: "enforce", MEMORY_WEBSITE_ALLOW_PRIVATE: "true" });
delete process.env.DATABASE_URL;
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + m); };

/* Mock Elite Store backend (origin + /api paths, variant price/stock). */
const hits = [];
const product = { id: 11, publicId: "p11", name: "Silk Saree", slug: "silk-saree",
  shortDescription: "Handloom silk", averageRating: 4.8, reviewCount: 21,
  brand: { name: "Elite" }, vendor: { storeName: "Elite Store" },
  categories: [{ category: { name: "Saree" } }], images: [{ url: "https://img.example/s.jpg" }],
  variants: [{ id: 5, sku: "SS-RED", price: 4500, comparePrice: 6000, stock: 3, isDefault: true }] };
const mock = http.createServer((req, res) => {
  hits.push(`${req.method} ${req.url}`);
  res.setHeader("content-type", "application/json");
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/api/products") return res.end(JSON.stringify({ data: [product] }));
  if (u.pathname === "/api/products/slug/silk-saree") return res.end(JSON.stringify({ data: product }));
  if (u.pathname === "/api/categories/tree") return res.end(JSON.stringify({ data: [{ id: 1, name: "Saree", slug: "saree", children: [] }] }));
  if (u.pathname === "/api/search") return res.end(JSON.stringify({ data: [product] }));
  res.statusCode = 404; res.end(JSON.stringify({ message: "nope" }));
}).listen(0, "127.0.0.1");
await new Promise((r) => mock.on("listening", r));
const ORIGIN = `http://127.0.0.1:${mock.address().port}`;

const { prisma } = await import("../dist/shared/prisma.js");
const rows = [];
prisma.clientConfig = {
  findUnique: async ({ where }) => rows.find((r) => r.clientKey === where.clientKey) || null,
  update: async ({ where, data }) => { const r = rows.find((x) => x.clientKey === where.clientKey); Object.assign(r, data); return r; },
};
rows.push({ clientKey: "elite1", config: {} });

const { ELITE_CATALOG, CONNECTOR_CATALOG, DISABLED_MODULES } = await import("../dist/app/modules/Connector/connector.catalog.js");
const cfg = await import("../dist/app/modules/Connector/connector.routes-config.js");
const byKey = Object.fromEntries(ELITE_CATALOG.map((c) => [c.key, c]));

/* catalog shape + exact source paths */
ok(ELITE_CATALOG.length >= 75, `catalog size ${ELITE_CATALOG.length}`);
ok(ELITE_CATALOG.every((c) => c.key && c.module && c.method && c.path && c.auth && c.usage && c.purpose && c.fieldMappingHints && typeof c.enabled === "boolean"), "every entry has key/module/method/path/auth/usage/enabled/purpose/hints");
ok(ELITE_CATALOG.filter((c) => c.kind === "backend").every((c) => c.verified === true && c.path.startsWith("/api/") && c.presets.includes("elite-store")), "backend entries verified:true, kind backend, presets include elite-store, paths include /api");
ok(ELITE_CATALOG.filter((c) => c.kind === "website").every((c) => c.verified === false && c.enabled === false && c.disabledReason && !c.path.startsWith("/api/")), "website pages kind website, unverified+disabled with reason, never /api paths");
ok(ELITE_CATALOG.every((c) => (c.kind === "backend" || c.kind === "website") && Array.isArray(c.presets) && c.presets.length && typeof c.verified === "boolean"), "every entry has kind + presets list + verified bool");
ok(ELITE_CATALOG.filter((c) => !c.verified).every((c) => c.enabled === false && c.disabledReason), "unverified entries never enabled by default");
const exact = {
  productList: "GET /api/products", productDetail: "GET /api/products/slug/{slug}",
  productByPublicId: "GET /api/products/publicId/{id}", productOptionsById: "GET /api/products/{id}/options",
  categoryTree: "GET /api/categories/tree", brandFeatured: "GET /api/brands/featured",
  vendorBySlug: "GET /api/vendors/{slug}", flashSaleActive: "GET /api/flash-sales/active",
  productSearch: "GET /api/search?q={query}&log=0", searchTrending: "GET /api/search-insights/trending",
  couponEligibility: "GET /api/coupons/coupon-eligibility/{couponCode}",
  couponGuestEligibility: "POST /api/coupons/guest/coupon-eligibility/{couponCode}",
  cartAddItems: "POST /api/cart/addItems", cartUpdateItem: "PATCH /api/cart/items/{variantId}",
  cartClear: "DELETE /api/cart", wishlistToggle: "POST /api/wishlist/toggle",
  wishlistMoveToCart: "POST /api/wishlist/{productId}/move-to-cart",
  orderCreate: "POST /api/orders/createOrder", orderManual: "POST /api/orders/manual",
  orderTrack: "GET /api/orders/my-orders/track/{orderNumber}", guestCheckout: "POST /api/guest-checkout/place",
  paymentInitiate: "POST /api/payments/initiate", shipmentTrack: "GET /api/shipments/track/{trackingNumber}",
  returnCreate: "POST /api/return-requests/create", reviewsByProduct: "GET /api/reviews/product/{productId}",
  notificationMarkRead: "PATCH /api/notifications/{id}/read",
  siteChatbotConfig: "GET /api/site-settings/chatbot-config",
  siteSettingsAdminUpdate: "PATCH /api/site-settings/admin",
  homepageSections: "GET /api/homepage-sections", siteBanners: "GET /api/site-banners",
  designLayout: "GET /api/designs/layout", designSite: "GET /api/designs/site",
};
for (const [k, v] of Object.entries(exact)) ok(`${byKey[k]?.method} ${byKey[k]?.path}` === v, `exact ${k} = ${v}`);
ok(byKey.siteChatbotConfig.auth === "secret" && byKey.orderManual.auth === "admin" && byKey.cartGet.auth === "customer" && byKey.productList.auth === "public", "auth classes public/customer/admin/secret");
ok(byKey.paymentCallbackSsl.enabled === false && byKey.siteSettingsAdminUpdate.enabled === false && byKey.productList.enabled === true, "admin/callback disabled by default");
const dm = Object.fromEntries(DISABLED_MODULES.map((d) => [d.module, d]));
for (const m of ["auth","users","vendors-admin","vendor-withdrawals","inventory","wallet","facebook","internal-license","fraud","access-roles","tracking-admin","activity-logs","design-admin","homepage-admin","banner-admin","payment-callbacks"])
  ok(dm[m]?.enabled === false && dm[m]?.reason, `disabled module ${m} with reason`);
ok(cfg.ROUTE_KEYS.includes("cartClear") && cfg.ROUTE_KEYS.includes("categoryProducts"), "ROUTE_KEYS expanded + legacy kept");

/* preset: origin base, /api stripped, variant field mapping */
const applied = await cfg.applyConnectorPreset("elite1", "elite-store", { backendBaseUrl: ORIGIN + "/api", websiteUrl: ORIGIN });
ok(applied.backendBaseUrl === ORIGIN, "elite backendBaseUrl is origin (/api stripped)");
ok(applied.routes.productList.path === "/api/products" && applied.routes.cartClear.method === "DELETE" && applied.routes.orderCancel.method === "PATCH", "preset exact routes incl PATCH/DELETE");
ok(applied.fieldMapping.fields.price === "variants.0.price" && applied.fieldMapping.fields.stock === "variants.0.stock" && applied.fieldMapping.fields.id === "publicId", "Elite variant field mapping");
const view = cfg.connectorRoutesView(applied);
ok(Array.isArray(view.catalog) && view.catalog.length === ELITE_CATALOG.length + 2
  && view.catalog.every((c) => c.presets.includes("elite-store"))
  && view.catalog[0].key === "botPublicAll" && !view.catalog.some((c) => ["propertyList", "classList", "serviceList"].includes(c.key))
  && view.disabledModules.length === 16, "elite view catalog = botPublicAll first + elite entries + pagePatterns (no project catalog)");
ok(view.backendCatalog.every((c) => c.kind === "backend") && view.websiteCatalog.every((c) => c.kind === "website")
  && view.websiteCatalog.map((c) => c.key).join(",") === "delivery,policy,faq,about,contact,terms,privacy,sitemap,pagePatterns",
  "view splits backendCatalog/websiteCatalog; pages+pagePatterns are website kind");
ok(view.catalog.find((c) => c.key === "productList").defined === true, "catalog view marks defined routes");

/* enabled flag preserved across save without explicit flag */
const saved = await cfg.saveConnectorRoutes("elite1", { preset: "elite-store", backendBaseUrl: ORIGIN,
  routes: { productList: { path: "/api/products", method: "GET", enabled: false },
            cartClear: { path: "/api/cart", method: "DELETE" } } });
ok(saved.routes.productList.enabled === false, "explicit enabled:false stored");
const saved2 = await cfg.saveConnectorRoutes("elite1", { preset: "elite-store", backendBaseUrl: ORIGIN,
  routes: { productList: "/api/products", paymentCallbackSsl: { path: "/api/payments/ssl/ipn", method: "POST" } } });
ok(saved2.routes.productList.enabled === false, "enabled:false preserved when flag omitted");
ok(saved2.routes.paymentCallbackSsl.enabled === false, "catalog default disabled when flag omitted");
let threw = false;
try { cfg.normaliseConnectorRoutes({ preset: "custom", routes: { productList: { path: "/x", method: "PUT" } } }); } catch { threw = true; }
ok(threw, "PUT rejected (GET/POST/PATCH/DELETE only)");

/* test-route against mock Elite: GET executes, mapped variant sample */
await cfg.applyConnectorPreset("elite1", "elite-store", { backendBaseUrl: ORIGIN, websiteUrl: ORIGIN, confirmReplace: true });
let r = await cfg.testConnectorRoute("elite1", { routeKey: "productList" }, { allowPrivate: true });
ok(r.ok && r.count === 1 && r.sample.price === 4500 && r.sample.stock === 3 && r.sample.id === "p11", "mock productList mapped variant price/stock: " + JSON.stringify(r.sample));
r = await cfg.testConnectorRoute("elite1", { routeKey: "productDetail", vars: { slug: "silk-saree" } }, { allowPrivate: true });
ok(r.ok && r.url.endsWith("/api/products/slug/silk-saree"), "productDetail var filled");
r = await cfg.testConnectorRoute("elite1", { routeKey: "categoryTree" }, { allowPrivate: true });
ok(r.ok && r.count === 1, "categoryTree executes");

/* destructive/disabled: dry-run, mock never hit, placeholders for all vars */
const before = hits.length;
for (const key of ["cartClear", "orderCreate", "guestCheckout", "orderCancel", "paymentCallbackSsl", "siteSettingsAdminUpdate", "orderManual"]) {
  r = await cfg.testConnectorRoute("elite1", { routeKey: key }, { allowPrivate: true });
  ok(r.ok && r.dryRun === true && r.executed === false && !r.url.includes("{"), `dry-run ${key}: ${r.method} ${r.url}`);
}
ok(hits.length === before, "dry-run executed nothing on mock Elite");
r = await cfg.testConnectorRoute("elite1", { routeKey: "orderTrack" }, { allowPrivate: true });
ok(r.url.includes("SAMPLE-ORDER"), "placeholder default for orderNumber");
/* disabled GET also dry-runs */
await cfg.saveConnectorRoutes("elite1", { preset: "elite-store", backendBaseUrl: ORIGIN,
  routes: { productList: { path: "/api/products", method: "GET", enabled: false } } });
const b2 = hits.length;
r = await cfg.testConnectorRoute("elite1", { routeKey: "productList" }, { allowPrivate: true });
ok(r.dryRun === true && hits.length === b2, "disabled GET dry-runs, not executed");

/* frontend editor alias keys (71-key ROUTE_DEFS) ↔ canonical backend keys */
const aliasExpect = {
  productDetailSlug: "productDetail", productDetailPublicId: "productByPublicId",
  productDetailId: "productById", categoryDetail: "categoryBySlug",
  brandDetail: "brandBySlug", vendorDetail: "vendorBySlug",
  flashSaleDetail: "flashSaleBySlug", unifiedSearch: "productSearch",
  trendingSearch: "searchTrending", cartAdd: "cartAddItems",
  carriers: "shipmentCarriers", productReviews: "reviewsByProduct",
  vendorReviews: "reviewsByVendor", notifications: "notificationList",
  notificationUnread: "notificationUnreadCount", siteSettingsPublic: "siteSettings",
  chatbotConfig: "siteChatbotConfig",
};
ok(Object.entries(aliasExpect).every(([a, c]) => cfg.ROUTE_KEY_ALIASES[a] === c && cfg.canonicalRouteKey(a) === c),
  "all 17 frontend alias keys canonicalise");
ok(cfg.canonicalRouteKey("categories") === "categoryList" && cfg.canonicalRouteKey("productList") === "productList",
  "legacy categories alias + canonical passthrough");
/* save with frontend keys only (editor payload shape) → stored canonical */
await cfg.applyConnectorPreset("elite1", "elite-store", { backendBaseUrl: ORIGIN, websiteUrl: ORIGIN, confirmReplace: true });
const aliasSaved = await cfg.saveConnectorRoutes("elite1", { preset: "elite", baseUrl: ORIGIN, routes: {
  productList: { path: "/api/products", method: "GET", enabled: true },
  productDetailSlug: { path: "/api/products/slug/{slug}", method: "GET", enabled: false },
  unifiedSearch: { path: "/api/search?q={query}&log=0", method: "GET", enabled: true },
  cartAdd: { path: "/api/cart/addItems", method: "POST", enabled: false },
  notifications: { path: "/api/notifications", method: "GET", enabled: true },
  notificationUnread: { path: "/api/notifications/unread-count", method: "GET", enabled: true },
  siteSettingsPublic: { path: "/api/site-settings", method: "GET", enabled: true },
  homepageSections: { path: "/api/homepage-sections", method: "GET", enabled: false },
  siteBanners: { path: "/api/site-banners", method: "GET", enabled: true },
  pagePatterns: { path: "/product/{slug}", method: "GET", enabled: true },
} });
ok(aliasSaved.routes.productDetail?.enabled === false && aliasSaved.routes.productSearch?.path.includes("log=0")
  && aliasSaved.routes.cartAddItems?.enabled === false && aliasSaved.routes.notificationList?.enabled === true
  && aliasSaved.routes.notificationUnreadCount?.enabled === true && aliasSaved.routes.siteSettings?.enabled === true
  && aliasSaved.routes.homepageSections?.enabled === false && !("productDetailSlug" in aliasSaved.routes),
  "alias save stored under canonical keys, enabled preserved");
ok(aliasSaved.pagePatterns.includes("/product/{slug}"), "pagePatterns route key → pagePatterns array");
/* view exposes frontend alias keys (same def/enabled) for editor round-trip */
const aliasView = cfg.connectorRoutesView(aliasSaved);
ok(aliasView.routes.productDetailSlug?.enabled === false && aliasView.routes.unifiedSearch?.path.includes("log=0")
  && aliasView.routes.cartAdd?.method === "POST" && aliasView.routes.notifications?.enabled === true
  && aliasView.routes.siteSettingsPublic?.path === "/api/site-settings"
  && aliasView.routes.productDetail?.enabled === false && aliasView.routes.pagePatterns?.path === "/product/{slug}",
  "view routes expose frontend alias keys + canonical");
ok(!("categories" in aliasView.routes), "legacy categories not exposed in view (editor remap trap)");
const viewKeys = Object.keys(aliasView.routes);
ok(viewKeys.indexOf("productList") > viewKeys.indexOf("productSearch"),
  "view order: productList re-asserted after legacy-mapped productSearch");
/* round-trip: saving the view routes back keeps canonical + enabled */
const roundTrip = await cfg.saveConnectorRoutes("elite1", { preset: "elite-store", backendBaseUrl: ORIGIN,
  routes: aliasView.routes, pagePatterns: aliasView.pagePatterns });
ok(roundTrip.routes.productDetail?.enabled === false && roundTrip.routes.cartAddItems?.enabled === false
  && roundTrip.routes.productSearch?.path.includes("log=0") && roundTrip.pagePatterns.length === aliasSaved.pagePatterns.length,
  "view round-trip save preserves routes/enabled, no duplicate pagePatterns");
/* alias re-save without enabled keeps stored toggle */
const aliasResave = await cfg.saveConnectorRoutes("elite1", { preset: "elite-store", backendBaseUrl: ORIGIN,
  routes: { productDetailSlug: { path: "/api/products/slug/{slug}", method: "GET" } } });
ok(aliasResave.routes.productDetail?.enabled === false, "alias save without enabled preserves stored enabled:false");
/* test-route by alias key: GET executes canonical, destructive dry-runs */
await cfg.applyConnectorPreset("elite1", "elite-store", { backendBaseUrl: ORIGIN, websiteUrl: ORIGIN, confirmReplace: true });
r = await cfg.testConnectorRoute("elite1", { routeKey: "productDetailSlug", vars: { slug: "silk-saree" } }, { allowPrivate: true });
ok(r.ok && r.routeKey === "productDetail" && r.url.endsWith("/api/products/slug/silk-saree"), "test-route alias productDetailSlug executes canonical");
r = await cfg.testConnectorRoute("elite1", { routeKey: "unifiedSearch", vars: { query: "saree" } }, { allowPrivate: true });
ok(r.ok && r.routeKey === "productSearch" && r.count === 1, "test-route alias unifiedSearch executes canonical");
const b3 = hits.length;
r = await cfg.testConnectorRoute("elite1", { routeKey: "cartAdd" }, { allowPrivate: true });
ok(r.ok && r.dryRun === true && r.executed === false && r.routeKey === "cartAddItems" && hits.length === b3,
  "test-route alias cartAdd dry-runs, not executed");
r = await cfg.testConnectorRoute("elite1", { routeKey: "carriers" }, { allowPrivate: true });
ok(r.ok && r.dryRun === true && r.routeKey === "shipmentCarriers", "test-route alias carriers (disabled) dry-runs");

mock.close();
console.log(`\nelite-catalog: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
