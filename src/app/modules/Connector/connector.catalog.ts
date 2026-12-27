/**
 * Connector route catalog — one entry per route key the connector accepts.
 *
 * Every entry carries:
 *  - kind: "backend" (JSON API route on backendBaseUrl) or "website"
 *    (frontend page on websiteUrl — terms/privacy/faq/about/contact/
 *    sitemap/pagePatterns; never a backend route, never resolved
 *    against backendBaseUrl);
 *  - verified: true only when the exact method+path was checked against
 *    that project's real backend source. Unverified guessed routes ship
 *    enabled:false with a disabledReason — the owner may enable one per
 *    client after confirming it exists, but no preset enables a guess;
 *  - presets: the connector presets this entry belongs to. The catalog
 *    view is filtered by the client's preset, so e.g. the Elite Store
 *    catalog is never returned for a school/apartment client.
 *
 * Preset audit 27 Dec 2026: every project preset (elite-store, school,
 * apartment, webcraft) was re-verified against its actual local backend
 * (store-build, school-management-app, apartment-owner-os-build,
 * webcraft/backend-repo). All four now expose the unified bot route
 * GET /api/bot/public/all (x-chatbot-client-secret header, mounted in
 * each backend) — it is the preferred (first, enabled) preset route.
 * Individual verified routes remain as optional routes: disabled by
 * default where they only duplicate the unified pull (school section
 * routes, apartment public routes, WebCraft CMS routes), while Elite
 * live/customer actions keep their defaults. Paths include /api;
 * backendBaseUrl is the ORIGIN.
 * Admin/secret/callback routes ship enabled:false; test-route dry-runs
 * anything destructive or disabled (never executes it). Modules the
 * chatbot must never call are listed in DISABLED_MODULES with the reason.
 */
export type RouteAuth = "public" | "customer" | "admin" | "secret" | "client-secret";
export type RouteUsage = "live" | "memory" | "both";
export type RouteMethod = "GET" | "POST" | "PATCH" | "DELETE";
export type RouteKind = "backend" | "website";

/** Connector preset names + accepted aliases. Canonical names are stored;
 *  aliases (ecommerce/elite, generic, knowledge, …) normalise onto them
 *  on save/apply/test so either spelling round-trips to one preset. */
export const CONNECTOR_PRESETS = [
  "elite-store", "school", "apartment", "webcraft", "real-estate",
  "generic-rest", "knowledge-only", "custom",
] as const;
export type ConnectorPreset = (typeof CONNECTOR_PRESETS)[number];
export const CONNECTOR_PRESET_ALIASES: Record<string, ConnectorPreset> = {
  elite: "elite-store", ecommerce: "elite-store", "e-commerce": "elite-store",
  generic: "generic-rest", knowledge: "knowledge-only",
  realestate: "real-estate", property: "real-estate", properties: "real-estate",
  "webcraft-agency": "webcraft", agency: "webcraft",
  education: "school", housing: "apartment",
};
/** Canonical preset for a name/alias, or null when unknown. */
export function normaliseConnectorPreset(raw: unknown): ConnectorPreset | null {
  const t = String(raw || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!t) return null;
  if ((CONNECTOR_PRESETS as readonly string[]).includes(t)) return t as ConnectorPreset;
  return CONNECTOR_PRESET_ALIASES[t] || null;
}

export const UNVERIFIED_ROUTE_REASON =
  "Unverified guessed route — disabled by default. Enable only after confirming this exact route exists on the client's backend.";
export const UNVERIFIED_PAGE_REASON =
  "Website page path not verified for this client — disabled by default. Enable after confirming the page exists on websiteUrl; a missing page is skipped, not an error.";
/** Header every project backend expects the connector auth secret in
 *  on the unified bot route (and school section routes). */
export const BOT_CLIENT_SECRET_HEADER = "x-chatbot-client-secret";
export const SCHOOL_CLIENT_SECRET_HEADER = BOT_CLIENT_SECRET_HEADER;
/** Presets whose backend exposes the verified unified bot route. */
export const BOT_PRESETS: ConnectorPreset[] = ["elite-store", "school", "apartment", "webcraft"];
/** Why an optional individual route starts disabled. */
export const OPTIONAL_ROUTE_REASON =
  "Optional individual route — the unified GET /api/bot/public/all pull is preferred and already covers this data. Enable only if this exact route should also be called live.";
/** Frontend page keys: website kind, resolved on websiteUrl only. */
export const WEBSITE_PAGE_KEYS = [
  "delivery", "policy", "faq", "about", "contact", "terms", "privacy", "sitemap",
] as const;
/** Verified school website pages (HTML memory fetch supplement; the
 *  unified bot route is preferred). Verified live 27 Dec 2026 against
 *  https://schoolos.webcraft.com.bd/sitemap.xml — exactly these public
 *  pages exist; there are no /terms, /privacy, /delivery, /policy,
 *  /classes/{slug} or /pages/{slug} school pages. The route keys below
 *  are the catalog website keys; the full concrete page list rides in
 *  the school preset's pagePatterns. */
export const SCHOOL_VERIFIED_PAGE_KEYS = ["faq", "about", "contact", "sitemap"] as const;
export const SCHOOL_VERIFIED_PAGE_PATHS = [
  "/", "/about", "/admission", "/notices", "/achievements",
  "/leaderboard", "/gallery", "/downloads", "/faq", "/contact",
] as const;

export interface CatalogEntry {
  key: string;
  module: string;
  kind: RouteKind;
  /** Presets this entry belongs to; the catalog view filters on this. */
  presets: ConnectorPreset[];
  method: RouteMethod;
  path: string;
  auth: RouteAuth;
  /** Exact header name for secret/client-secret auth, when fixed. */
  authHeaderName?: string;
  usage: RouteUsage;
  /** Default enabled flag for a fresh preset; per-client flag is preserved.
   *  Only verified routes are ever enabled by default. */
  enabled: boolean;
  purpose: string;
  /** Human label for dashboards: the unified bot route is labelled
   *  preferred; website-kind entries are labelled HTML memory fetch so
   *  they are never mistaken for backend API routes. */
  label?: string;
  /** How memory fetch consumes this entry. */
  memorySource?: "unified-bot-route" | "backend-api" | "html-memory-fetch";
  /** The one preferred route of a project preset (botPublicAll). */
  preferred?: boolean;
  fieldMappingHints: Record<string, string>;
  /** Exact list envelope in the response (e.g. data.products), when the
   *  route returns a wrapped list instead of data[] directly. */
  listPath?: string;
  verified: boolean;
  /** Mutating/destructive: test-route dry-runs, never executes. */
  destructive?: boolean;
  disabledReason?: string;
}

const P = { id: "publicId", name: "name", slug: "slug", description: "shortDescription",
  category: "categories.0.category.name", brand: "brand.name", vendor: "vendor.storeName",
  sku: "variants.0.sku", price: "variants.0.price", comparePrice: "variants.0.comparePrice",
  stock: "variants.0.stock", image: "images.0.url", rating: "averageRating", reviewCount: "reviewCount" };
const N = { id: "id", name: "name", slug: "slug" };
const O = { id: "id", orderNumber: "orderNumber", status: "status", total: "total", subtotal: "subtotal", shippingFee: "shippingFee", discount: "discount", createdAt: "createdAt" };

type E = [key: string, module: string, method: RouteMethod, path: string, auth: RouteAuth,
  usage: RouteUsage, purpose: string, hints?: Record<string, string>, extra?: Partial<CatalogEntry>];
const e = ([key, module, method, path, auth, usage, purpose, hints = {}, extra = {}]: E): CatalogEntry => ({
  key, module, kind: "backend", presets: ["elite-store"], method, path, auth, usage, purpose,
  fieldMappingHints: hints,
  enabled: auth === "public" || auth === "customer",
  verified: true,
  ...(method !== "GET" ? { destructive: true } : {}),
  ...extra,
});

export const ELITE_CATALOG: CatalogEntry[] = [
  /* products */
  e(["productList", "products", "GET", "/api/products", "public", "both", "List/search products (live price/stock from variants)", P, { presets: ["elite-store", "generic-rest"] }]),
  e(["productDetail", "products", "GET", "/api/products/slug/{slug}", "public", "both", "Product detail by slug", P, { presets: ["elite-store", "generic-rest"] }]),
  e(["productByPublicId", "products", "GET", "/api/products/publicId/{id}", "public", "live", "Product detail by publicId", P]),
  e(["productById", "products", "GET", "/api/products/productId/{id}", "public", "live", "Product detail by numeric id", P]),
  e(["productOptions", "products", "GET", "/api/products/options", "public", "both", "All product options (size/colour axes; data.options[]: id, name, values[] — no slug)", { id: "id", name: "name", values: "values" }, { listPath: "data.options" }]),
  e(["productOptionsById", "products", "GET", "/api/products/{id}/options", "admin", "live", "Options for one product (vendor/admin in source; data.options[])", { id: "id", name: "name", values: "values" },
    { enabled: false, disabledReason: "Source requires vendor/admin (requireProductMgmt); use productOptions for customers." }]),
  e(["productRelated", "products", "GET", "/api/products/{id}/related", "admin", "live", "Related products (vendor/admin in source)", P,
    { enabled: false, disabledReason: "Source requires vendor/admin auth; enable only with a suitable token." }]),
  /* categories / brands / vendors */
  e(["categoryTree", "categories", "GET", "/api/categories/tree", "public", "both", "Category tree", { ...N, children: "children" }]),
  e(["categoryList", "categories", "GET", "/api/categories", "admin", "both", "Category list (admin-only flat list in source; customers use categoryTree)", N, { presets: ["elite-store", "generic-rest"], enabled: false, disabledReason: "Admin-only in Elite Store (categories view permission) — use categoryTree / botPublicAll for customers. Generic-rest clients may enable after confirming their own /categories is public." }]),
  e(["categoryBySlug", "categories", "GET", "/api/categories/slug/{slug}", "public", "both", "Category by slug", N]),
  e(["categoryById", "categories", "GET", "/api/categories/categoryId/{id}", "admin", "live", "Category by id (admin-only in source)", N,
    { enabled: false, disabledReason: "Admin-only in Elite Store (categories view permission); use categoryBySlug for customers." }]),
  e(["brandFeatured", "brands", "GET", "/api/brands/featured", "public", "both", "Featured brands", { ...N, logo: "logo" }]),
  e(["brandList", "brands", "GET", "/api/brands", "public", "both", "Brand list", { ...N, logo: "logo" }]),
  e(["brandBySlug", "brands", "GET", "/api/brands/slug/{slug}", "public", "both", "Brand by slug", { ...N, logo: "logo" }]),
  e(["brandById", "brands", "GET", "/api/brands/brandId/{id}", "admin", "live", "Brand by id (admin-only in source)", { ...N, logo: "logo" },
    { enabled: false, disabledReason: "Admin-only in Elite Store (brands view permission); use brandBySlug for customers." }]),
  e(["vendorList", "vendors", "GET", "/api/vendors", "public", "both", "Vendor/store list", { id: "publicId", name: "storeName", slug: "slug" }]),
  e(["vendorBySlug", "vendors", "GET", "/api/vendors/{slug}", "public", "both", "Vendor/store by slug", { id: "publicId", name: "storeName", slug: "slug" }]),
  /* flash sales / search */
  e(["flashSaleActive", "flash-sales", "GET", "/api/flash-sales/active", "public", "live", "Currently active flash sale (live prices)", { id: "publicId", name: "title", slug: "slug", endsAt: "endsAt" }]),
  e(["flashSaleList", "flash-sales", "GET", "/api/flash-sales", "public", "both", "Flash sale list", { id: "publicId", name: "title", slug: "slug" }]),
  e(["flashSaleBySlug", "flash-sales", "GET", "/api/flash-sales/{slug}", "public", "live", "Flash sale by slug", { id: "publicId", name: "title", slug: "slug" }]),
  e(["productSearch", "search", "GET", "/api/search?q={query}&log=0", "public", "live", "Unified search (data.hits[] flat hits: type,id,publicId,name/title,slug,url,image,price,comparePrice,salePrice,inStock,stock,rating — not nested variants)", { id: "publicId", name: "name", title: "title", slug: "slug", url: "url", image: "image", price: "price", comparePrice: "comparePrice", salePrice: "salePrice", stock: "stock", inStock: "inStock", rating: "rating", reviewCount: "reviewCount", type: "type" }, { presets: ["elite-store", "generic-rest"] }]),
  e(["searchTrending", "search-insights", "GET", "/api/search-insights/trending", "public", "both", "Trending search terms", { name: "query", query: "query", count: "count" }]),
  /* coupons */
  e(["couponEligibility", "coupons", "GET", "/api/coupons/coupon-eligibility/{couponCode}", "customer", "live", "Check a coupon for the signed-in customer", { eligible: "eligible", message: "message", discount: "totalDiscount", totalDiscount: "totalDiscount", totalOrderAmount: "totalOrderAmount", finalAmount: "finalAmount", discountType: "details.0.discountType", discountValue: "details.0.discountValue" }]),
  e(["couponGuestEligibility", "coupons", "POST", "/api/coupons/guest/coupon-eligibility/{couponCode}", "public", "live", "Check a coupon as guest (cart in body)", { eligible: "eligible", message: "message", discount: "totalDiscount", totalDiscount: "totalDiscount", totalOrderAmount: "totalOrderAmount", finalAmount: "finalAmount", discountType: "details.0.discountType", discountValue: "details.0.discountValue" }, { destructive: false }]),
  e(["myCoupons", "coupons", "GET", "/api/coupons/my-coupons", "admin", "live", "Own coupons (vendor/admin in source, not customer)", { code: "code" },
    { enabled: false, disabledReason: "Source allows vendor/admin only; a customer token is refused." }]),
  e(["couponHistory", "coupons", "GET", "/api/coupons/my-history", "customer", "live", "Customer coupon usage history", { code: "coupon.code", discountAmount: "discountAmount", usedAt: "createdAt" }]),
  /* cart */
  e(["cartGet", "cart", "GET", "/api/cart", "customer", "live", "Customer cart", { items: "items", itemCount: "itemCount", subtotal: "subtotal", savings: "savings" }]),
  e(["cartValidate", "cart", "GET", "/api/cart/validate", "customer", "live", "Validate cart prices/stock (data: isValid, issues[])", { isValid: "isValid", issues: "issues" }]),
  e(["cartAddItems", "cart", "POST", "/api/cart/addItems", "customer", "live", "Add items to cart", { items: "items" }]),
  e(["cartUpdateItem", "cart", "PATCH", "/api/cart/items/{variantId}", "customer", "live", "Change a cart item quantity", {}]),
  e(["cartRemoveItem", "cart", "DELETE", "/api/cart/items/{variantId}", "customer", "live", "Remove a cart item", {}, { enabled: false, disabledReason: "Destructive/money-affecting — off by default; enable only with a confirmed chat flow." }]),
  e(["cartClear", "cart", "DELETE", "/api/cart", "customer", "live", "Clear the whole cart", {}, { enabled: false, disabledReason: "Destructive/money-affecting — off by default; enable only with a confirmed chat flow." }]),
  /* wishlist */
  e(["wishlistList", "wishlist", "GET", "/api/wishlist", "customer", "live", "Customer wishlist (data.items[] each wrapping product)", { id: "product.publicId", name: "product.name", slug: "product.slug", itemCount: "itemCount" }]),
  e(["wishlistCheck", "wishlist", "GET", "/api/wishlist/check/{productId}", "customer", "live", "Is a product wishlisted", { wishlisted: "wishlisted" }]),
  e(["wishlistAdd", "wishlist", "POST", "/api/wishlist/addToWishlist", "customer", "live", "Add to wishlist (productId in body)", {}]),
  e(["wishlistToggle", "wishlist", "POST", "/api/wishlist/toggle", "customer", "live", "Toggle wishlist (productId in body, not in path)", {}]),
  e(["wishlistMoveToCart", "wishlist", "POST", "/api/wishlist/{productId}/move-to-cart", "customer", "live", "Move wishlist item to cart", {}]),
  e(["wishlistRemove", "wishlist", "DELETE", "/api/wishlist/{productId}", "customer", "live", "Remove wishlist item", {}, { enabled: false, disabledReason: "Destructive/money-affecting — off by default; enable only with a confirmed chat flow." }]),
  e(["wishlistClear", "wishlist", "DELETE", "/api/wishlist", "customer", "live", "Clear wishlist", {}, { enabled: false, disabledReason: "Destructive/money-affecting — off by default; enable only with a confirmed chat flow." }]),
  /* orders / guest checkout */
  e(["orderCreate", "orders", "POST", "/api/orders/createOrder", "customer", "live", "Create order for signed-in customer", O]),
  e(["orderManual", "orders", "POST", "/api/orders/manual", "admin", "live", "Manual order (admin in source)", O,
    { enabled: false, disabledReason: "Admin-only manual order creation; never a chatbot default." }]),
  e(["myOrders", "orders", "GET", "/api/orders/my-orders", "customer", "live", "Customer order list", O]),
  e(["myOrderDetail", "orders", "GET", "/api/orders/my-orders/{id}", "customer", "live", "Customer order detail", O]),
  e(["orderTrack", "orders", "GET", "/api/orders/my-orders/track/{orderNumber}", "customer", "live", "Track own order by order number", O, { presets: ["elite-store", "generic-rest"] }]),
  e(["orderCancel", "orders", "PATCH", "/api/orders/my-orders/{id}/cancel", "customer", "live", "Cancel own order", O, { enabled: false, disabledReason: "Destructive/money-affecting — off by default; enable only with a confirmed cancel flow." }]),
  e(["orderPublicStats", "orders", "GET", "/api/orders/public-stats", "public", "both", "Public storefront aggregate stats", { customers: "customers", brands: "brands", activeProducts: "activeProducts", activeVendors: "activeVendors", deliveredOrders: "deliveredOrders", averageRating: "averageRating", reviewCount: "reviewCount" }]),
  e(["guestCheckout", "guest-checkout", "POST", "/api/guest-checkout/place", "public", "live", "Place a guest order (no account)", O]),
  /* payments (callbacks disabled — gateway-to-store only) */
  e(["paymentInitiate", "payments", "POST", "/api/payments/initiate", "customer", "live", "Start a gateway payment for an order", { url: "paymentUrl", redirectUrl: "redirectUrl", status: "status", method: "method", amount: "amount" }]),
  e(["paymentByOrder", "payments", "GET", "/api/payments/order/{orderId}", "customer", "live", "Payment state for an order", { id: "publicId", status: "status", amount: "amount", method: "method", currency: "currency", transactionId: "transactionId", paidAt: "paidAt" }]),
  e(["paymentCallbackSsl", "payment-callbacks", "POST", "/api/payments/ssl/ipn", "secret", "live", "SSLCommerz IPN callback (gateway only)", {},
    { enabled: false, disabledReason: "Gateway callback/IPN endpoint — the chatbot must never call it." }]),
  e(["paymentCallbackBkash", "payment-callbacks", "GET", "/api/payments/bkash/callback", "secret", "live", "bKash callback (gateway only)", {},
    { enabled: false, disabledReason: "Gateway callback endpoint — the chatbot must never call it." }]),
  e(["paymentCallbackNagad", "payment-callbacks", "GET", "/api/payments/nagad/callback", "secret", "live", "Nagad callback (gateway only)", {},
    { enabled: false, disabledReason: "Gateway callback endpoint — the chatbot must never call it." }]),
  /* shipments */
  e(["shipmentTrack", "shipments", "GET", "/api/shipments/track/{trackingNumber}", "public", "live", "Track a shipment by tracking number", { status: "order.status", carrier: "carrier", trackingNumber: "trackingNumber", trackingUrl: "trackingUrl", shippedAt: "shippedAt", estimatedAt: "estimatedAt", deliveredAt: "deliveredAt" }]),
  e(["shipmentByOrder", "shipments", "GET", "/api/shipments/order/{orderId}", "customer", "live", "Shipment for an order", { status: "order.status", carrier: "carrier", trackingNumber: "trackingNumber", trackingUrl: "trackingUrl" }]),
  e(["shipmentCarriers", "shipments", "GET", "/api/shipments/carriers", "admin", "live", "Carrier list (admin in source)", N,
    { enabled: false, disabledReason: "Source requires admin auth." }]),
  /* returns */
  e(["returnCreate", "returns", "POST", "/api/return-requests/create", "customer", "live", "Create a return/exchange request", { id: "id", status: "status" }]),
  e(["myReturns", "returns", "GET", "/api/return-requests/my-requests", "customer", "live", "Customer return requests", { id: "id", status: "status" }]),
  e(["returnDetail", "returns", "GET", "/api/return-requests/{id}", "customer", "live", "Return request detail", { id: "id", status: "status" }]),
  e(["returnCancel", "returns", "PATCH", "/api/return-requests/{id}/cancel", "customer", "live", "Cancel a return request", { id: "id", status: "status" }, { enabled: false, disabledReason: "Destructive — off by default; enable only with a confirmed chat flow." }]),
  /* reviews */
  e(["reviewsByProduct", "reviews", "GET", "/api/reviews/product/{productId}", "public", "both", "Product reviews (real review evidence)", { rating: "rating", title: "title", body: "body", author: "user.accountInfo.firstName", helpfulCount: "helpfulCount", isVerified: "isVerified" }]),
  e(["reviewDetail", "reviews", "GET", "/api/reviews/{id}", "public", "live", "One review", { rating: "rating", title: "title", body: "body" }]),
  e(["reviewsByVendor", "reviews", "GET", "/api/reviews/vendor/{vendorId}", "public", "both", "Vendor reviews", { rating: "rating", title: "title", body: "body" }]),
  e(["reviewCreate", "reviews", "POST", "/api/reviews/create", "customer", "live", "Write a review", { rating: "rating", title: "title", body: "body" }]),
  e(["reviewVote", "reviews", "POST", "/api/reviews/{id}/vote", "customer", "live", "Vote helpful/not on a review", {}]),
  /* notifications */
  e(["notificationList", "notifications", "GET", "/api/notifications", "customer", "live", "Customer notifications", { title: "title", body: "body", read: "isRead", type: "type", link: "link", createdAt: "createdAt" }]),
  e(["notificationUnreadCount", "notifications", "GET", "/api/notifications/unread-count", "customer", "live", "Unread notification count", { count: "count" }]),
  e(["notificationVapidKey", "notifications", "GET", "/api/notifications/vapid-key", "public", "live", "Web-push VAPID public key", { key: "publicKey" }]),
  e(["notificationMarkRead", "notifications", "PATCH", "/api/notifications/{id}/read", "customer", "live", "Mark one notification read", {}]),
  e(["notificationMarkAllRead", "notifications", "PATCH", "/api/notifications/mark-all-read", "customer", "live", "Mark all notifications read", {}]),
  /* site settings / homepage / banners / designs */
  e(["siteSettings", "site-settings", "GET", "/api/site-settings", "public", "both", "Public site settings (delivery/policy/contact source; flat registry keys)", { name: "site_name", tagline: "site_tagline", phone: "contact_phone", whatsapp: "whatsapp_number", email: "contact_email", address: "contact_address" }]),
  e(["siteChatbotConfig", "site-settings", "GET", "/api/site-settings/chatbot-config", "secret", "live", "Server-to-server chatbot config (secret in x-chatbot-config-secret header, same CHATBOT_CONFIG_SECRET as the bot route; returns chatbot_* settings incl. secrets — server only, never memory)", {},
    { enabled: true, authHeaderName: "x-chatbot-config-secret" }]),
  e(["siteSettingsAdminUpdate", "site-settings", "PATCH", "/api/site-settings/admin", "admin", "live", "Update site settings (admin; settings-master write-through only)", {},
    { enabled: false, disabledReason: "Admin settings write; only via verified site ADMIN write-through." }]),
  e(["homepageSections", "homepage", "GET", "/api/homepage-sections", "public", "memory", "Public homepage sections (data[]: key, design, config, bannerSlot)", { name: "key", key: "key", design: "design", title: "config.title", bannerSlot: "bannerSlot" }]),
  e(["siteBanners", "banners", "GET", "/api/site-banners", "public", "memory", "Public site banners grouped by slot (data.{slot}[]: slot, title, subtitle, description, buttonText, buttonLink, imageUrl)", { title: "title", subtitle: "subtitle", description: "description", image: "imageUrl", url: "buttonLink", slot: "slot" }]),
  e(["designLayout", "designs", "GET", "/api/designs/layout", "public", "memory", "Public design layout for a zone", {}]),
  e(["designSite", "designs", "GET", "/api/designs/site", "public", "memory", "Site-wide card designs", {}]),
  /* Website pages — kind "website", resolved on websiteUrl ONLY, never
   * backend routes. Paths are conventions, not source-verified for any
   * client, so they ship disabled; enabling one whose page is missing
   * is a graceful skip during memory fetch, not an error. */
  ...(WEBSITE_PAGE_KEYS).map((key): CatalogEntry => ({
    key, module: "pages", kind: "website",
    // School preset carries ONLY verified school pages (live sitemap
    // 27 Dec 2026: /, /about, /notices, /admission, /achievements,
    // /leaderboard, /gallery, /downloads, /faq, /contact): no
    // delivery/policy (shop pages) and no terms/privacy (no such
    // school pages) — those Elite/shop conventions never leak into a
    // school client. Verified school pages are enabled in the school
    // preset map (presetRoutes), labelled HTML memory fetch; the
    // unified bot route stays preferred.
    presets: key === "delivery" || key === "policy"
      ? ["elite-store", "generic-rest"]
      : key === "terms" || key === "privacy"
        ? ["elite-store", "apartment", "webcraft", "real-estate", "generic-rest", "custom"]
        : ["elite-store", "school", "apartment", "webcraft", "real-estate", "generic-rest", "custom"],
    method: "GET",
    path: key === "sitemap" ? "/sitemap.xml" : key === "policy" ? "/return-policy" : `/${key}`,
    auth: "public", usage: "memory", enabled: false,
    label: `HTML memory fetch — website ${key} page`,
    memorySource: "html-memory-fetch",
    purpose: `HTML memory fetch: website ${key} page on websiteUrl (owner-editable path, not a backend route; the unified bot route is preferred where the preset has one)`,
    fieldMappingHints: {}, verified: false, disabledReason: UNVERIFIED_PAGE_REASON,
  })),
];

/** Exact Elite list envelopes (verified in service return shapes):
 *  data.products / data.brands / data.vendors / data.sales /
 *  data.categories / data.orders / data.coupons / data.requests /
 *  data.reviews / data.notifications / data.options / data.hits /
 *  data.queries / data.items. Detail/object routes keep data. */
const ELITE_LIST_PATHS: Record<string, string> = {
  productList: "data.products", categoryTree: "data", categoryList: "data.categories",
  brandFeatured: "data", brandList: "data.brands", vendorList: "data.vendors",
  flashSaleList: "data.sales", productSearch: "data.hits", searchTrending: "data.queries",
  couponHistory: "data", myCoupons: "data.coupons", cartGet: "data.items",
  wishlistList: "data.items", myOrders: "data.orders", myReturns: "data.requests",
  reviewsByProduct: "data.reviews", reviewsByVendor: "data.reviews",
  notificationList: "data.notifications", homepageSections: "data",
};
for (const c of ELITE_CATALOG) if (ELITE_LIST_PATHS[c.key]) c.listPath = ELITE_LIST_PATHS[c.key];

/* ── project presets (school / apartment / webcraft / real-estate) ──────
 * Verified 27 Dec 2026 against the actual local backends:
 *  - botPublicAll: GET /api/bot/public/all exists + is mounted in ALL
 *    FOUR project backends (Elite Bot/bot.route.ts, School
 *    Chatbot/chatbot.route.ts, Apartment Bot/bot.routes.ts, WebCraft
 *    Bot/bot.route.ts), auth x-chatbot-client-secret. It is the
 *    preferred preset route (first + enabled) for elite-store, school,
 *    apartment and webcraft.
 *  - Individual routes below are the exact verified routes of each
 *    backend. Where they only duplicate the unified pull they ship
 *    enabled:false (OPTIONAL_ROUTE_REASON) — the owner may enable one
 *    deliberately for a live call, but no preset pulls both by default.
 *  - Real-estate paths remain guesses (no local backend): verified:false
 *    + enabled:false, never enabled by a preset. School classRoutine /
 *    transportInfo likewise have NO route in the school backend (routine
 *    and transport are not published by its bot feed) — kept in the
 *    catalog disabled/unverified with that reason, absent from the
 *    school preset map.
 * Paths carry /api and backendBaseUrl is the ORIGIN. Personal routes
 * (bills, maintenance, notices) are customer-auth and are never used as
 * public live facts / memory sources. */
const MODULE_PRESETS: Record<string, ConnectorPreset[]> = {
  bot: ["elite-store", "school", "apartment", "webcraft"],
  "real-estate": ["real-estate"], school: ["school"],
  apartment: ["apartment"], webcraft: ["webcraft"], "site-settings": ["webcraft"],
};
const p = ([key, module, method, path, auth, usage, purpose, hints = {}, extra = {}]: E): CatalogEntry => {
  const verified = extra.verified === true;
  return {
    key, module, kind: "backend", presets: MODULE_PRESETS[module] || [],
    method, path, auth, usage, purpose, fieldMappingHints: hints,
    // Verified-only-enabled: a guess never starts enabled, whatever its auth.
    enabled: verified && (auth === "public" || auth === "customer" || auth === "client-secret"),
    verified,
    ...(verified ? {} : { disabledReason: UNVERIFIED_ROUTE_REASON }),
    ...(method !== "GET" ? { destructive: true } : {}),
    ...extra,
  };
};
/** Optional individual route: verified, but disabled by default because
 *  the unified bot pull already covers it. */
const opt = { verified: true, enabled: false, disabledReason: OPTIONAL_ROUTE_REASON } as const;
const PROP = { id: "id", title: "title", name: "title", slug: "slug", description: "description",
  price: "price", location: "location", area: "area", bedrooms: "bedrooms", bathrooms: "bathrooms",
  size: "size", status: "status", image: "image", url: "url" };
export const PROJECT_CATALOG: CatalogEntry[] = [
  /* ── unified bot route — preferred for every project preset ── */
  p(["botPublicAll", "bot", "GET", "/api/bot/public/all", "client-secret", "both",
    "Unified public information for the chatbot in one pull (preferred preset route). Elite: data.sections.{store,catalogue,delivery,payments,flashSales,banners,homepageSections,vendors,reviews,faq,policies,about}+memoryText. School: data.{school,circulars,notices,fees,classes,achievements,quickMessages}+memoryText. Apartment: data.sections.{apartments,servicesFacilities,pricing,contact}. WebCraft: data.{site,products,packages,services,contact,about,policies,portfolio,testimonials,faq}. Auth: connector auth secret in the x-chatbot-client-secret header.",
    { name: "name", title: "title", slug: "slug", description: "description", summary: "summary",
      body: "body", tagline: "tagline", price: "price", comparePrice: "comparePrice",
      amount: "amount", monthlyRent: "monthlyRent", status: "status", stockStatus: "stockStatus",
      image: "imageUrl", coverImage: "coverImage", url: "url", label: "label",
      clientName: "clientName", firstName: "firstName", lastName: "lastName",
      className: "className", feeHead: "feeHead", question: "question", answer: "answer" },
    { verified: true, authHeaderName: BOT_CLIENT_SECRET_HEADER,
      label: "Unified bot route (preferred)", memorySource: "unified-bot-route", preferred: true }]),
  /* real estate — no local backend, guesses stay disabled/unverified */
  p(["propertyList", "real-estate", "GET", "/api/properties", "public", "both", "List properties (title/price/location/area/bedrooms/bathrooms/size/status)", PROP]),
  p(["propertyDetail", "real-estate", "GET", "/api/properties/{slug}", "public", "both", "Property detail by slug", PROP]),
  p(["propertySearch", "real-estate", "GET", "/api/properties?search={query}", "public", "live", "Search properties by keyword/area", PROP]),
  p(["areaList", "real-estate", "GET", "/api/areas", "public", "both", "Areas/locations with properties", { id: "id", name: "name", slug: "slug", count: "propertyCount" }]),
  p(["visitBooking", "real-estate", "POST", "/api/properties/{id}/visit-booking", "public", "live", "Book a property visit (lead-confirmed; test-route dry-runs it)", { id: "id", status: "status" }]),
  /* school — exact bot section routes (Chatbot/chatbot.route.ts), all
   * client-secret; optional because botPublicAll already includes them. */
  p(["botSchoolInfo", "school", "GET", "/api/bot/public/school", "client-secret", "both",
    "School identity/contact (data.school: name, tagline, address, phone, email, officeHours, admissionOpen, admissionSessionLabel)",
    { name: "name", tagline: "tagline", address: "address", phone: "phone", email: "email", officeHours: "officeHours" },
    { ...opt, authHeaderName: BOT_CLIENT_SECRET_HEADER }]),
  p(["admissionInfo", "school", "GET", "/api/bot/public/admissions", "client-secret", "both",
    "Admission circulars (data.circulars[]: titleBn/titleEn, session, classes[], applicationStart/End, status, seats, applicationFee, eligibilityBn/En, schedules[])",
    { title: "titleEn", titleBn: "titleBn", session: "session", status: "status",
      applicationStart: "applicationStart", applicationEnd: "applicationEnd",
      applicationFee: "applicationFee", amount: "applicationFee", seats: "seats", url: "circularFileUrl" },
    { ...opt, authHeaderName: BOT_CLIENT_SECRET_HEADER }]),
  p(["classList", "school", "GET", "/api/bot/public/classes", "client-secret", "both",
    "Classes and sections (data.classes[]: name, sections[]{name,shift,groupName}; data.session)",
    { name: "name", className: "name" },
    { ...opt, authHeaderName: BOT_CLIENT_SECRET_HEADER }]),
  p(["schoolNoticeList", "school", "GET", "/api/bot/public/notices", "client-secret", "both",
    "Public notices (data.notices[]: title, body, category, pinned, publishAt, expiresAt, attachmentUrl)",
    { title: "title", name: "title", description: "body", body: "body", category: "category", date: "publishAt", url: "attachmentUrl" },
    { ...opt, authHeaderName: BOT_CLIENT_SECRET_HEADER }]),
  p(["feeStructure", "school", "GET", "/api/bot/public/fees", "client-secret", "both",
    "Fee structures (data.structures[]: className, section, shift, feeHead, amount, frequency, currency; data.available)",
    { name: "feeHead", feeHead: "feeHead", className: "className", section: "section", shift: "shift", amount: "amount", fee: "amount", frequency: "frequency" },
    { ...opt, authHeaderName: BOT_CLIENT_SECRET_HEADER }]),
  p(["achievementList", "school", "GET", "/api/bot/public/achievements", "client-secret", "both",
    "Achievements (data.achievements[]: title/titleBn/titleEn, body/bodyBn/bodyEn, imageUrl)",
    { title: "titleEn", name: "titleEn", description: "bodyEn", body: "body", image: "imageUrl" },
    { ...opt, authHeaderName: BOT_CLIENT_SECRET_HEADER }]),
  p(["botQuickMessages", "school", "GET", "/api/bot/quick-messages", "client-secret", "live",
    "Recommended school quick messages (data.quickMessages[]: bn, en)",
    { name: "en", title: "en" },
    { ...opt, authHeaderName: BOT_CLIENT_SECRET_HEADER }]),
  /* No such routes in the school backend — never enabled by the preset. */
  p(["classRoutine", "school", "GET", "/api/class-routines", "public", "both",
    "Class routine — NO route in the school backend (bot feed publishes no routine); disabled unverified",
    { id: "id", name: "name", className: "name" },
    { disabledReason: "No class-routine route exists in the school backend (verified 27 Dec 2026) — disabled. Add the real route as a custom route if the school publishes one." }]),
  p(["transportInfo", "school", "GET", "/api/transport", "public", "both",
    "Transport — NO route in the school backend (bot feed publishes no transport); disabled unverified",
    { id: "id", name: "name", description: "description", amount: "amount" },
    { disabledReason: "No transport route exists in the school backend (verified 27 Dec 2026) — disabled. Add the real route as a custom route if the school publishes one." }]),
  /* apartment — exact public-site + auth routes (PublicSite/Billing/
   * Maintenance/Notice/SiteSettings), optional vs the unified pull. */
  p(["publicApartmentList", "apartment", "GET", "/api/public/apartments", "public", "both",
    "Public apartments (data[]: id, name, slug, address, tagline, logoUrl, themeColor, establishedYear)",
    { id: "id", name: "name", slug: "slug", address: "address", tagline: "tagline", image: "logoUrl" }, { ...opt }]),
  p(["publicApartmentDetail", "apartment", "GET", "/api/public/apartments/{slug}", "public", "both",
    "One public apartment (data.{apartment,content[],vacantUnits[],stats,settings}; content: kind/title/body/imageUrl/mediaUrl)",
    { name: "name", slug: "slug", address: "address", title: "title", body: "body", kind: "kind" }, { ...opt }]),
  p(["publicFlatMap", "apartment", "GET", "/api/public/apartments/{slug}/flat-map", "public", "both",
    "Public buildings/units map (data.buildings[]: name, floors[].units[]{label,floor,sizeSqft,rent,type,status})",
    { name: "name", label: "label", flat: "label", sizeSqft: "sizeSqft", amount: "rent", monthlyRent: "rent", status: "status", type: "type" }, { ...opt }]),
  p(["waitingListSignup", "apartment", "POST", "/api/public/apartments/{slug}/waiting-list", "public", "live",
    "Join the waiting list for a flat (lead-confirmed; test-route dry-runs it)",
    { id: "id", status: "status" }, { ...opt }]),
  p(["apartmentPublicSettings", "apartment", "GET", "/api/settings/public", "public", "both",
    "Public apartment settings (flat registry keys: contact_phone, contact_email, site_address_text, …)",
    { phone: "contact_phone", email: "contact_email", address: "site_address_text" }, { ...opt }]),
  p(["noticeList", "apartment", "GET", "/api/notices", "customer", "live",
    "Resident notices — personal, customer-auth only (data[]: title, body, audience, isUrgent, sentAt)",
    { id: "id", title: "title", name: "title", description: "body", body: "body", date: "sentAt" }, { ...opt }]),
  p(["duesList", "apartment", "GET", "/api/bills", "customer", "live",
    "Resident bills/dues — personal, customer-auth only (data[]: period, lines[], total, paidAmount, lateFee, dueDate, status)",
    { id: "id", name: "period", amount: "total", dueAmount: "total", paidAmount: "paidAmount", status: "status", date: "dueDate" }, { ...opt }]),
  p(["maintenanceList", "apartment", "GET", "/api/maintenance", "customer", "live",
    "Maintenance requests — personal, customer-auth only (data[]: category, description, urgency, status, photoUrl)",
    { id: "id", title: "category", name: "category", description: "description", status: "status", image: "photoUrl" }, { ...opt }]),
  p(["maintenanceRequest", "apartment", "POST", "/api/maintenance", "customer", "live",
    "Create a maintenance request (test-route dry-runs it)",
    { id: "id", status: "status" }, { ...opt }]),
  /* webcraft / agency — exact public CMS routes, optional vs unified. */
  p(["serviceList", "webcraft", "GET", "/api/cms/services/public", "public", "both",
    "Public services (data[]: id, slug, icon, title, tagline, description, features[] — headline is title, not name)",
    { id: "id", name: "title", title: "title", slug: "slug", tagline: "tagline", description: "description", image: "icon" }, { ...opt }]),
  p(["serviceDetail", "webcraft", "GET", "/api/cms/services/public/{slug}", "public", "both",
    "Public service detail by slug (title/tagline/description/features)",
    { id: "id", name: "title", title: "title", slug: "slug", description: "description" }, { ...opt }]),
  p(["packageList", "webcraft", "GET", "/api/cms/products/public", "public", "both",
    "Public products with nested packages (data[]: name, slug, tagline, description, imageUrl, packages[]{name,planType,price,comparePrice,features} — price is nested, not top-level)",
    { id: "id", name: "name", title: "name", slug: "slug", tagline: "tagline", description: "description",
      price: "packages.0.price", comparePrice: "packages.0.comparePrice", packageName: "packages.0.name", image: "imageUrl" }, { ...opt }]),
  p(["packageDetail", "webcraft", "GET", "/api/cms/products/public/{slug}", "public", "both",
    "Public product detail by slug with nested packages[] pricing",
    { id: "id", name: "name", title: "name", slug: "slug", description: "description",
      price: "packages.0.price", comparePrice: "packages.0.comparePrice", image: "imageUrl" }, { ...opt }]),
  p(["portfolioList", "webcraft", "GET", "/api/cms/portfolio/public", "public", "both",
    "Public portfolio (data[]: publicId, slug, title, tagline, category, coverImage, techStack — image is coverImage)",
    { id: "publicId", name: "title", title: "title", slug: "slug", tagline: "tagline", category: "category", image: "coverImage", coverImage: "coverImage" }, { ...opt }]),
  p(["portfolioDetail", "webcraft", "GET", "/api/cms/portfolio/public/{slug}", "public", "both",
    "Public portfolio detail by slug (title, description, coverImage, gallery[], liveUrl)",
    { id: "publicId", name: "title", title: "title", slug: "slug", description: "description", image: "coverImage", url: "liveUrl" }, { ...opt }]),
  p(["testimonialList", "webcraft", "GET", "/api/cms/testimonials/public", "public", "both",
    "Public testimonials (data[]: clientName, clientTitle, company, body, rating, avatar — not author/message)",
    { id: "id", name: "clientName", title: "clientName", author: "clientName", clientName: "clientName",
      description: "body", body: "body", rating: "rating", company: "company", image: "avatar" }, { ...opt }]),
  p(["teamList", "webcraft", "GET", "/api/team/public", "public", "both",
    "Public team (data[]: publicId, firstName, lastName, title, bio, avatar — no name/role/image fields)",
    { id: "publicId", firstName: "firstName", lastName: "lastName", title: "title",
      description: "bio", bio: "bio", image: "avatar", avatar: "avatar" }, { ...opt }]),
  p(["publicSettings", "site-settings", "GET", "/api/site-settings/public", "public", "both",
    "Public site settings (flat registry keys: site_name, tagline, contact_email, contact_phone, whatsapp_number, office_address, working_hours, faq_items, …)",
    { name: "site_name", title: "site_name", tagline: "tagline", email: "contact_email",
      phone: "contact_phone", whatsapp: "whatsapp_number", address: "office_address" }, { ...opt }]),
];
/** Every route key the connector accepts (elite + project presets). */
/** botPublicAll first: the preferred preset route leads every project
 *  preset's catalog view (elite/school/apartment/webcraft). */
export const CONNECTOR_CATALOG: CatalogEntry[] = [
  ...PROJECT_CATALOG.filter((c) => c.key === "botPublicAll"),
  ...ELITE_CATALOG,
  ...PROJECT_CATALOG.filter((c) => c.key !== "botPublicAll"),
];
export const catalogByKey = new Map(CONNECTOR_CATALOG.map((c) => [c.key, c]));

/** pagePatterns is a website-kind hint list, not a backend route: it is
 *  exposed in the catalog view as its own website entry (separate from
 *  backend routes) but is not a ROUTE_KEY — patterns are stored in the
 *  top-level pagePatterns array and only ever resolved on websiteUrl. */
export const PAGE_PATTERNS_ENTRY: CatalogEntry = {
  key: "pagePatterns", module: "pages", kind: "website",
  presets: ["elite-store", "school", "apartment", "webcraft", "real-estate", "generic-rest", "custom"],
  method: "GET", path: "/pages/{slug}", auth: "public", usage: "memory", enabled: false,
  label: "HTML memory fetch — website page patterns", memorySource: "html-memory-fetch",
  purpose: "HTML memory fetch: website page URL patterns on websiteUrl (classification/discovery hints, not a backend route; a missing concrete page is skipped, not an error; the unified bot route is preferred where the preset has one)",
  fieldMappingHints: {}, verified: false, disabledReason: UNVERIFIED_PAGE_REASON,
};

/** Catalog for one preset: only entries whose presets list includes it
 *  (plus the website pagePatterns entry). A non-elite client therefore
 *  never receives the Elite Store catalog, and vice versa. */
export function catalogForPreset(presetIn: ConnectorPreset | string): CatalogEntry[] {
  const preset = normaliseConnectorPreset(presetIn) ?? "custom";
  const entries = CONNECTOR_CATALOG.filter((c) => c.presets.includes(preset));
  if (PAGE_PATTERNS_ENTRY.presets.includes(preset)) entries.push(PAGE_PATTERNS_ENTRY);
  return entries;
}

/** Modules present in Elite Store that the chatbot must never call. */
export const DISABLED_MODULES: { module: string; kind: "backend"; presets: ConnectorPreset[]; enabled: false; verified: true; reason: string }[] = [
  ["auth", "Login/password/OAuth endpoints — customer identity is the store's, never handled by the chatbot."],
  ["users", "User administration and profiles — personal data, admin/customer-account surface."],
  ["vendors-admin", "Vendor verify/ban/commission admin actions."],
  ["vendor-withdrawals", "Vendor payout requests — money movement."],
  ["inventory", "Inventory/stock logs — internal operations (live stock comes from product variants)."],
  ["wallet", "Wallet balance/transfer/withdraw — money movement, dropped from chatbot scope."],
  ["facebook", "Facebook event ingestion (CAPI) — tracking pipeline, not a data source."],
  ["internal-license", "Internal licence sync/status — WebCraft-to-store only, secret-guarded."],
  ["fraud", "Fraud checks/blacklist — admin risk tooling with personal data."],
  ["access-roles", "RBAC role administration."],
  ["tracking-admin", "Behaviour analytics/CRM admin reads — internal analytics."],
  ["activity-logs", "Admin activity/audit logs."],
  ["design-admin", "Design studio admin (placements/drafts/AI) — public layout/site reads stay enabled."],
  ["homepage-admin", "Homepage builder admin — public sections read stays enabled."],
  ["banner-admin", "Banner admin — public banners read stays enabled."],
  ["payment-callbacks", "Gateway success/fail/IPN callbacks — gateway-to-store only, never chatbot-called."],
].map(([module, reason]) => ({ module, kind: "backend" as const, presets: ["elite-store"] as ConnectorPreset[], enabled: false as const, verified: true as const, reason }));

/** Elite field mapping: price/stock live on the default variant, not the
 *  product (individual routes); bot-section fields ride along so the
 *  unified pull maps summary/stockStatus/imageUrl/label/question etc. */
export const ELITE_FIELD_MAPPING = {
  listPath: "data", itemPath: "data",
  fields: { ...P, url: "slug", shortDescription: "shortDescription", description: "description",
    summary: "summary", stockStatus: "stockStatus", imageUrl: "imageUrl", storeName: "storeName",
    label: "label", heading: "heading", question: "question", answer: "answer", body: "body",
    title: "title", tagline: "tagline", phone: "phone", email: "email", address: "address" },
};

/** Preset field mappings (owner-editable starting points), exact against
 *  each backend's bot/CMS shapes. One mapping cannot name every section's
 *  headline (service title vs product name vs testimonial clientName),
 *  so the memory pull also falls back across title/clientName/
 *  firstName+lastName/label/storeName/question — these fields carry the
 *  primary + section-specific paths. */
export const REAL_ESTATE_FIELD_MAPPING = { listPath: "data", itemPath: "data", fields: { ...PROP } };
export const SCHOOL_FIELD_MAPPING = {
  listPath: "data", itemPath: "data",
  fields: { id: "id", name: "titleEn", title: "titleEn", titleBn: "titleBn",
    description: "body", body: "body", className: "className", feeHead: "feeHead",
    amount: "amount", fee: "amount", applicationFee: "applicationFee",
    category: "category", date: "publishAt", status: "status",
    session: "session", section: "section", frequency: "frequency",
    phone: "phone", email: "email", address: "address", officeHours: "officeHours",
    question: "en", answer: "bn", url: "attachmentUrl", image: "imageUrl" },
};
export const APARTMENT_FIELD_MAPPING = {
  listPath: "data", itemPath: "data",
  fields: { id: "id", name: "name", title: "title", slug: "slug",
    description: "body", body: "body", kind: "kind", tagline: "tagline",
    apartmentName: "apartmentName", apartmentSlug: "apartmentSlug",
    building: "buildingName", buildingName: "buildingName",
    flat: "label", label: "label", floor: "floor", type: "type",
    sizeSqft: "sizeSqft", bedrooms: "bedrooms",
    amount: "monthlyRent", monthlyRent: "monthlyRent", rent: "rent",
    phone: "phone", email: "email", address: "address",
    status: "status", image: "imageUrl", mediaUrl: "mediaUrl" },
};
export const WEBCRAFT_FIELD_MAPPING = {
  listPath: "data", itemPath: "data",
  fields: { id: "id", name: "name", title: "title", slug: "slug",
    tagline: "tagline", description: "description", body: "body",
    price: "packages.0.price", comparePrice: "packages.0.comparePrice",
    packageName: "packages.0.name", planType: "planType",
    author: "clientName", clientName: "clientName", company: "company",
    firstName: "firstName", lastName: "lastName", bio: "bio",
    rating: "rating", category: "category", status: "status",
    question: "question", answer: "answer",
    phone: "phone", email: "email", whatsapp: "whatsapp", address: "address",
    url: "url", image: "imageUrl", coverImage: "coverImage", avatar: "avatar" },
};

/** Placeholder values so test-route can resolve every {var} in a path. */
export const ROUTE_VAR_DEFAULTS: Record<string, string> = {
  query: "sample", q: "sample", id: "1", slug: "sample-slug", productId: "1",
  variantId: "1", couponCode: "SAMPLE", code: "SAMPLE", orderId: "1",
  orderNumber: "SAMPLE-ORDER", trackingNumber: "SAMPLE-TRACKING", vendorId: "1",
  categoryId: "1", brandId: "1", publicId: "sample",
  propertyId: "1", area: "sample-area", buildingId: "1", flatId: "1", classId: "1",
};
export const routeVarDefaults = (path: string): Record<string, string> =>
  Object.fromEntries([...path.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => [m[1], ROUTE_VAR_DEFAULTS[m[1]] || "sample"]));
