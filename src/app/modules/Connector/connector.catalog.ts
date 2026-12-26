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
 * Elite Store backend entries were verified 17 Dec 2026 against the exact
 * Elite Store backend source (mounted under /api; backendBaseUrl is the
 * ORIGIN, so paths include /api). WebCraft public CMS paths mirror the
 * verified mirror defaults. The school preset's only verified backend
 * route is botPublicAll (GET /api/bot/public/all, client-secret header).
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
/** Header the school backend expects the connector auth secret in. */
export const SCHOOL_CLIENT_SECRET_HEADER = "x-chatbot-client-secret";
/** Frontend page keys: website kind, resolved on websiteUrl only. */
export const WEBSITE_PAGE_KEYS = [
  "delivery", "policy", "faq", "about", "contact", "terms", "privacy", "sitemap",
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
  fieldMappingHints: Record<string, string>;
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
const O = { id: "id", orderNumber: "orderNumber", status: "status", total: "totalAmount", createdAt: "createdAt" };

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
  e(["productOptions", "products", "GET", "/api/products/options", "public", "both", "All product options (size/colour axes)", N]),
  e(["productOptionsById", "products", "GET", "/api/products/{id}/options", "public", "live", "Options for one product", N]),
  e(["productRelated", "products", "GET", "/api/products/{id}/related", "admin", "live", "Related products (vendor/admin in source)", P,
    { enabled: false, disabledReason: "Source requires vendor/admin auth; enable only with a suitable token." }]),
  /* categories / brands / vendors */
  e(["categoryTree", "categories", "GET", "/api/categories/tree", "public", "both", "Category tree", { ...N, children: "children" }]),
  e(["categoryList", "categories", "GET", "/api/categories", "public", "both", "Category list", N, { presets: ["elite-store", "generic-rest"] }]),
  e(["categoryBySlug", "categories", "GET", "/api/categories/slug/{slug}", "public", "both", "Category by slug", N]),
  e(["categoryById", "categories", "GET", "/api/categories/categoryId/{id}", "public", "live", "Category by id", N]),
  e(["brandFeatured", "brands", "GET", "/api/brands/featured", "public", "both", "Featured brands", { ...N, logo: "logo" }]),
  e(["brandList", "brands", "GET", "/api/brands", "public", "both", "Brand list", { ...N, logo: "logo" }]),
  e(["brandBySlug", "brands", "GET", "/api/brands/slug/{slug}", "public", "both", "Brand by slug", { ...N, logo: "logo" }]),
  e(["brandById", "brands", "GET", "/api/brands/brandId/{id}", "public", "live", "Brand by id", { ...N, logo: "logo" }]),
  e(["vendorList", "vendors", "GET", "/api/vendors", "public", "both", "Vendor/store list", { id: "publicId", name: "storeName", slug: "slug" }]),
  e(["vendorBySlug", "vendors", "GET", "/api/vendors/{slug}", "public", "both", "Vendor/store by slug", { id: "publicId", name: "storeName", slug: "slug" }]),
  /* flash sales / search */
  e(["flashSaleActive", "flash-sales", "GET", "/api/flash-sales/active", "public", "live", "Currently active flash sale (live prices)", { id: "publicId", name: "title", slug: "slug", endsAt: "endsAt" }]),
  e(["flashSaleList", "flash-sales", "GET", "/api/flash-sales", "public", "both", "Flash sale list", { id: "publicId", name: "title", slug: "slug" }]),
  e(["flashSaleBySlug", "flash-sales", "GET", "/api/flash-sales/{slug}", "public", "live", "Flash sale by slug", { id: "publicId", name: "title", slug: "slug" }]),
  e(["productSearch", "search", "GET", "/api/search?q={query}", "public", "live", "Unified search (q, types, limit)", P, { presets: ["elite-store", "generic-rest"] }]),
  e(["searchTrending", "search-insights", "GET", "/api/search-insights/trending", "public", "both", "Trending search terms", { name: "term", count: "count" }]),
  /* coupons */
  e(["couponEligibility", "coupons", "GET", "/api/coupons/coupon-eligibility/{couponCode}", "customer", "live", "Check a coupon for the signed-in customer", { code: "code", discount: "discountValue" }]),
  e(["couponGuestEligibility", "coupons", "POST", "/api/coupons/guest/coupon-eligibility/{couponCode}", "public", "live", "Check a coupon as guest (cart in body)", { code: "code", discount: "discountValue" }, { destructive: false }]),
  e(["myCoupons", "coupons", "GET", "/api/coupons/my-coupons", "admin", "live", "Own coupons (vendor/admin in source, not customer)", { code: "code" },
    { enabled: false, disabledReason: "Source allows vendor/admin only; a customer token is refused." }]),
  e(["couponHistory", "coupons", "GET", "/api/coupons/my-history", "customer", "live", "Customer coupon usage history", { code: "coupon.code", usedAt: "createdAt" }]),
  /* cart */
  e(["cartGet", "cart", "GET", "/api/cart", "customer", "live", "Customer cart", { items: "items", total: "total" }]),
  e(["cartValidate", "cart", "GET", "/api/cart/validate", "customer", "live", "Validate cart prices/stock", { items: "items" }]),
  e(["cartAddItems", "cart", "POST", "/api/cart/addItems", "customer", "live", "Add items to cart", { items: "items" }]),
  e(["cartUpdateItem", "cart", "PATCH", "/api/cart/items/{variantId}", "customer", "live", "Change a cart item quantity", {}]),
  e(["cartRemoveItem", "cart", "DELETE", "/api/cart/items/{variantId}", "customer", "live", "Remove a cart item", {}]),
  e(["cartClear", "cart", "DELETE", "/api/cart", "customer", "live", "Clear the whole cart", {}]),
  /* wishlist */
  e(["wishlistList", "wishlist", "GET", "/api/wishlist", "customer", "live", "Customer wishlist", P]),
  e(["wishlistCheck", "wishlist", "GET", "/api/wishlist/check/{productId}", "customer", "live", "Is a product wishlisted", { wishlisted: "isWishlisted" }]),
  e(["wishlistAdd", "wishlist", "POST", "/api/wishlist/addToWishlist", "customer", "live", "Add to wishlist (productId in body)", {}]),
  e(["wishlistToggle", "wishlist", "POST", "/api/wishlist/toggle", "customer", "live", "Toggle wishlist (productId in body, not in path)", {}]),
  e(["wishlistMoveToCart", "wishlist", "POST", "/api/wishlist/{productId}/move-to-cart", "customer", "live", "Move wishlist item to cart", {}]),
  e(["wishlistRemove", "wishlist", "DELETE", "/api/wishlist/{productId}", "customer", "live", "Remove wishlist item", {}]),
  e(["wishlistClear", "wishlist", "DELETE", "/api/wishlist", "customer", "live", "Clear wishlist", {}]),
  /* orders / guest checkout */
  e(["orderCreate", "orders", "POST", "/api/orders/createOrder", "customer", "live", "Create order for signed-in customer", O]),
  e(["orderManual", "orders", "POST", "/api/orders/manual", "admin", "live", "Manual order (admin in source)", O,
    { enabled: false, disabledReason: "Admin-only manual order creation; never a chatbot default." }]),
  e(["myOrders", "orders", "GET", "/api/orders/my-orders", "customer", "live", "Customer order list", O]),
  e(["myOrderDetail", "orders", "GET", "/api/orders/my-orders/{id}", "customer", "live", "Customer order detail", O]),
  e(["orderTrack", "orders", "GET", "/api/orders/my-orders/track/{orderNumber}", "customer", "live", "Track own order by order number", O, { presets: ["elite-store", "generic-rest"] }]),
  e(["orderCancel", "orders", "PATCH", "/api/orders/my-orders/{id}/cancel", "customer", "live", "Cancel own order", O]),
  e(["orderPublicStats", "orders", "GET", "/api/orders/public-stats", "public", "both", "Public storefront aggregate stats", { orders: "totalOrders", customers: "totalCustomers" }]),
  e(["guestCheckout", "guest-checkout", "POST", "/api/guest-checkout/place", "public", "live", "Place a guest order (no account)", O]),
  /* payments (callbacks disabled — gateway-to-store only) */
  e(["paymentInitiate", "payments", "POST", "/api/payments/initiate", "customer", "live", "Start a gateway payment for an order", { url: "paymentUrl", status: "status" }]),
  e(["paymentByOrder", "payments", "GET", "/api/payments/order/{orderId}", "customer", "live", "Payment state for an order", { status: "status", amount: "amount" }]),
  e(["paymentCallbackSsl", "payment-callbacks", "POST", "/api/payments/ssl/ipn", "secret", "live", "SSLCommerz IPN callback (gateway only)", {},
    { enabled: false, disabledReason: "Gateway callback/IPN endpoint — the chatbot must never call it." }]),
  e(["paymentCallbackBkash", "payment-callbacks", "GET", "/api/payments/bkash/callback", "secret", "live", "bKash callback (gateway only)", {},
    { enabled: false, disabledReason: "Gateway callback endpoint — the chatbot must never call it." }]),
  e(["paymentCallbackNagad", "payment-callbacks", "GET", "/api/payments/nagad/callback", "secret", "live", "Nagad callback (gateway only)", {},
    { enabled: false, disabledReason: "Gateway callback endpoint — the chatbot must never call it." }]),
  /* shipments */
  e(["shipmentTrack", "shipments", "GET", "/api/shipments/track/{trackingNumber}", "public", "live", "Track a shipment by tracking number", { status: "status", carrier: "carrier" }]),
  e(["shipmentByOrder", "shipments", "GET", "/api/shipments/order/{orderId}", "customer", "live", "Shipment for an order", { status: "status", trackingNumber: "trackingNumber" }]),
  e(["shipmentCarriers", "shipments", "GET", "/api/shipments/carriers", "admin", "live", "Carrier list (admin in source)", N,
    { enabled: false, disabledReason: "Source requires admin auth." }]),
  /* returns */
  e(["returnCreate", "returns", "POST", "/api/return-requests/create", "customer", "live", "Create a return/exchange request", { id: "id", status: "status" }]),
  e(["myReturns", "returns", "GET", "/api/return-requests/my-requests", "customer", "live", "Customer return requests", { id: "id", status: "status" }]),
  e(["returnDetail", "returns", "GET", "/api/return-requests/{id}", "customer", "live", "Return request detail", { id: "id", status: "status" }]),
  e(["returnCancel", "returns", "PATCH", "/api/return-requests/{id}/cancel", "customer", "live", "Cancel a return request", { id: "id", status: "status" }]),
  /* reviews */
  e(["reviewsByProduct", "reviews", "GET", "/api/reviews/product/{productId}", "public", "both", "Product reviews (real review evidence)", { rating: "rating", body: "comment", author: "user.name" }]),
  e(["reviewDetail", "reviews", "GET", "/api/reviews/{id}", "public", "live", "One review", { rating: "rating", body: "comment" }]),
  e(["reviewsByVendor", "reviews", "GET", "/api/reviews/vendor/{vendorId}", "public", "both", "Vendor reviews", { rating: "rating", body: "comment" }]),
  e(["reviewCreate", "reviews", "POST", "/api/reviews/create", "customer", "live", "Write a review", { rating: "rating", body: "comment" }]),
  e(["reviewVote", "reviews", "POST", "/api/reviews/{id}/vote", "customer", "live", "Vote helpful/not on a review", {}]),
  /* notifications */
  e(["notificationList", "notifications", "GET", "/api/notifications", "customer", "live", "Customer notifications", { title: "title", body: "message", read: "isRead" }]),
  e(["notificationUnreadCount", "notifications", "GET", "/api/notifications/unread-count", "customer", "live", "Unread notification count", { count: "count" }]),
  e(["notificationVapidKey", "notifications", "GET", "/api/notifications/vapid-key", "public", "live", "Web-push VAPID public key", { key: "publicKey" }]),
  e(["notificationMarkRead", "notifications", "PATCH", "/api/notifications/{id}/read", "customer", "live", "Mark one notification read", {}]),
  e(["notificationMarkAllRead", "notifications", "PATCH", "/api/notifications/mark-all-read", "customer", "live", "Mark all notifications read", {}]),
  /* site settings / homepage / banners / designs */
  e(["siteSettings", "site-settings", "GET", "/api/site-settings", "public", "both", "Public site settings (delivery/policy/contact source)", { name: "siteName" }]),
  e(["siteChatbotConfig", "site-settings", "GET", "/api/site-settings/chatbot-config", "secret", "live", "Server-to-server chatbot config (shared-secret header)", {},
    { enabled: true }]),
  e(["siteSettingsAdminUpdate", "site-settings", "PATCH", "/api/site-settings/admin", "admin", "live", "Update site settings (admin; settings-master write-through only)", {},
    { enabled: false, disabledReason: "Admin settings write; only via verified site ADMIN write-through." }]),
  e(["homepageSections", "homepage", "GET", "/api/homepage-sections", "public", "memory", "Public homepage sections", { title: "title" }]),
  e(["siteBanners", "banners", "GET", "/api/site-banners", "public", "memory", "Public site banners", { title: "title", image: "imageUrl" }]),
  e(["designLayout", "designs", "GET", "/api/designs/layout", "public", "memory", "Public design layout for a zone", {}]),
  e(["designSite", "designs", "GET", "/api/designs/site", "public", "memory", "Site-wide card designs", {}]),
  /* Website pages — kind "website", resolved on websiteUrl ONLY, never
   * backend routes. Paths are conventions, not source-verified for any
   * client, so they ship disabled; enabling one whose page is missing
   * is a graceful skip during memory fetch, not an error. */
  ...(WEBSITE_PAGE_KEYS).map((key): CatalogEntry => ({
    key, module: "pages", kind: "website",
    presets: key === "delivery" || key === "policy"
      ? ["elite-store", "generic-rest"]
      : ["elite-store", "school", "apartment", "webcraft", "real-estate", "generic-rest", "custom"],
    method: "GET",
    path: key === "sitemap" ? "/sitemap.xml" : key === "policy" ? "/return-policy" : `/${key}`,
    auth: "public", usage: "memory", enabled: false,
    purpose: `Website ${key} page on websiteUrl (owner-editable path, not a backend route)`,
    fieldMappingHints: {}, verified: false, disabledReason: UNVERIFIED_PAGE_REASON,
  })),
];

/* ── project presets (school / apartment / webcraft / real-estate) ──────
 * Only two project backend surfaces are source-verified: the WebCraft
 * public CMS paths (verified mirror defaults, hanging off /api) and the
 * school botPublicAll route. Every other project path below is a guess
 * about a client's backend shape, so it ships verified:false +
 * enabled:false with UNVERIFIED_ROUTE_REASON and no preset enables it —
 * the owner enables a route per client only after confirming it exists.
 * Paths carry /api and backendBaseUrl is the ORIGIN, same convention as
 * elite-store. Personal routes (dues, maintenance) are customer-auth and
 * are never used as public live facts / memory sources. */
const MODULE_PRESETS: Record<string, ConnectorPreset[]> = {
  "real-estate": ["real-estate"], school: ["school"], notices: ["school", "apartment"],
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
const PROP = { id: "id", title: "title", name: "title", slug: "slug", description: "description",
  price: "price", location: "location", area: "area", bedrooms: "bedrooms", bathrooms: "bathrooms",
  size: "size", status: "status", image: "image", url: "url" };
export const PROJECT_CATALOG: CatalogEntry[] = [
  /* real estate */
  p(["propertyList", "real-estate", "GET", "/api/properties", "public", "both", "List properties (title/price/location/area/bedrooms/bathrooms/size/status)", PROP]),
  p(["propertyDetail", "real-estate", "GET", "/api/properties/{slug}", "public", "both", "Property detail by slug", PROP]),
  p(["propertySearch", "real-estate", "GET", "/api/properties?search={query}", "public", "live", "Search properties by keyword/area", PROP]),
  p(["areaList", "real-estate", "GET", "/api/areas", "public", "both", "Areas/locations with properties", { id: "id", name: "name", slug: "slug", count: "propertyCount" }]),
  p(["visitBooking", "real-estate", "POST", "/api/properties/{id}/visit-booking", "public", "live", "Book a property visit (lead-confirmed; test-route dry-runs it)", { id: "id", status: "status" }]),
  /* school — botPublicAll is the ONLY verified school backend route;
   * the guessed paths below stay in the catalog disabled/unverified so
   * an owner who confirms one exists can enable it deliberately, but
   * the school preset never includes or enables them. */
  p(["botPublicAll", "school", "GET", "/api/bot/public/all", "client-secret", "both",
    "All public school information for the chatbot (admission, classes, notices, fees, routine, transport, contact — as the school backend publishes it). Auth: connector auth secret in the x-chatbot-client-secret header.",
    { id: "id", name: "name", title: "title", description: "description", className: "className", amount: "amount", date: "date", status: "status", url: "url", image: "image" },
    { verified: true, authHeaderName: SCHOOL_CLIENT_SECRET_HEADER }]),
  p(["admissionInfo", "school", "GET", "/api/admissions", "public", "both", "Admission information, dates and requirements", { id: "id", title: "title", name: "title", description: "description", date: "date", status: "status" }]),
  p(["classList", "school", "GET", "/api/classes", "public", "both", "Classes/sections offered", { id: "id", name: "name", title: "name", className: "name", description: "description" }]),
  p(["noticeList", "notices", "GET", "/api/notices", "public", "both", "Latest notices (school / apartment)", { id: "id", title: "title", name: "title", description: "description", date: "date", url: "url" }]),
  p(["feeStructure", "school", "GET", "/api/fees", "public", "both", "Fee structure (admission/monthly/other fees)", { id: "id", name: "name", title: "name", amount: "amount", fee: "amount", className: "className", description: "description" }]),
  p(["classRoutine", "school", "GET", "/api/class-routines", "public", "both", "Class routine / timetable", { id: "id", name: "name", title: "name", className: "className", description: "description", date: "date" }]),
  p(["transportInfo", "school", "GET", "/api/transport", "public", "both", "Transport routes and charges", { id: "id", name: "name", title: "name", description: "description", amount: "amount", status: "status" }]),
  /* apartment */
  p(["buildingList", "apartment", "GET", "/api/buildings", "public", "both", "Buildings in the project/society", { id: "id", name: "name", title: "name", description: "description", image: "image", status: "status" }]),
  p(["flatList", "apartment", "GET", "/api/flats", "public", "both", "Flats (availability/size/status)", { id: "id", name: "flatNumber", title: "flatNumber", flat: "flatNumber", building: "building.name", size: "size", status: "status", image: "image" }]),
  p(["duesList", "apartment", "GET", "/api/dues", "customer", "live", "Resident dues (rent/service charge) — personal, customer-auth only", { id: "id", name: "name", amount: "amount", dueAmount: "dueAmount", status: "status", date: "date" }]),
  p(["maintenanceList", "apartment", "GET", "/api/maintenance-requests", "customer", "live", "Maintenance requests — personal, customer-auth only", { id: "id", title: "title", name: "title", description: "description", status: "status", date: "date" }]),
  p(["maintenanceRequest", "apartment", "POST", "/api/maintenance-requests", "customer", "live", "Create a maintenance request (test-route dry-runs it)", { id: "id", status: "status" }]),
  /* webcraft / agency (public CMS paths = verified mirror defaults) */
  p(["serviceList", "webcraft", "GET", "/api/cms/services/public", "public", "both", "Public services list", { id: "id", name: "name", title: "name", slug: "slug", description: "description", image: "image", url: "slug" }, { verified: true }]),
  p(["serviceDetail", "webcraft", "GET", "/api/cms/services/public/{slug}", "public", "both", "Public service detail by slug", { id: "id", name: "name", title: "name", slug: "slug", description: "description" }, { verified: true }]),
  p(["packageList", "webcraft", "GET", "/api/cms/products/public", "public", "both", "Public products/packages with pricing", { id: "id", name: "name", title: "name", slug: "slug", description: "description", price: "price", image: "image", url: "slug" }, { verified: true }]),
  p(["packageDetail", "webcraft", "GET", "/api/cms/products/public/{slug}", "public", "both", "Public product/package detail by slug", { id: "id", name: "name", title: "name", slug: "slug", description: "description", price: "price" }, { verified: true }]),
  p(["portfolioList", "webcraft", "GET", "/api/cms/portfolio/public", "public", "both", "Public portfolio list", { id: "id", name: "name", title: "title", slug: "slug", description: "description", image: "image", url: "url" }, { verified: true }]),
  p(["testimonialList", "webcraft", "GET", "/api/cms/testimonials/public", "public", "both", "Public testimonials", { id: "id", name: "author", title: "author", author: "author", description: "message", rating: "rating" }, { verified: true }]),
  p(["teamList", "webcraft", "GET", "/api/team/public", "public", "both", "Public team list", { id: "id", name: "name", title: "name", description: "role", image: "image" }, { verified: true }]),
  p(["publicSettings", "site-settings", "GET", "/api/site-settings/public", "public", "both", "Public site settings (about/contact/terms/privacy source)", { name: "siteName", title: "siteName", description: "description" }, { verified: true }]),
];
/** Every route key the connector accepts (elite + project presets). */
export const CONNECTOR_CATALOG: CatalogEntry[] = [...ELITE_CATALOG, ...PROJECT_CATALOG];
export const catalogByKey = new Map(CONNECTOR_CATALOG.map((c) => [c.key, c]));

/** pagePatterns is a website-kind hint list, not a backend route: it is
 *  exposed in the catalog view as its own website entry (separate from
 *  backend routes) but is not a ROUTE_KEY — patterns are stored in the
 *  top-level pagePatterns array and only ever resolved on websiteUrl. */
export const PAGE_PATTERNS_ENTRY: CatalogEntry = {
  key: "pagePatterns", module: "pages", kind: "website",
  presets: ["elite-store", "school", "apartment", "webcraft", "real-estate", "generic-rest", "custom"],
  method: "GET", path: "/pages/{slug}", auth: "public", usage: "memory", enabled: false,
  purpose: "Website page URL patterns on websiteUrl (classification/discovery hints, not a backend route; a missing concrete page is skipped, not an error)",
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

/** Elite field mapping: price/stock live on the default variant, not the product. */
export const ELITE_FIELD_MAPPING = {
  listPath: "data", itemPath: "data",
  fields: { ...P, url: "slug", shortDescription: "shortDescription", description: "description" },
};

/** Preset field mappings (owner-editable starting points). `name` mirrors
 *  the title-like field so memory/answering name handling works unchanged. */
export const REAL_ESTATE_FIELD_MAPPING = { listPath: "data", itemPath: "data", fields: { ...PROP } };
export const SCHOOL_FIELD_MAPPING = {
  listPath: "data", itemPath: "data",
  fields: { id: "id", name: "title", title: "title", description: "description",
    className: "className", amount: "amount", fee: "amount", date: "date",
    status: "status", url: "url", image: "image" },
};
export const APARTMENT_FIELD_MAPPING = {
  listPath: "data", itemPath: "data",
  fields: { id: "id", name: "name", title: "title", description: "description",
    building: "building.name", flat: "flatNumber", size: "size",
    amount: "amount", dueAmount: "dueAmount", date: "date",
    status: "status", url: "url", image: "image" },
};
export const WEBCRAFT_FIELD_MAPPING = {
  listPath: "data", itemPath: "data",
  fields: { id: "id", name: "name", title: "name", slug: "slug",
    description: "description", price: "price", author: "author",
    rating: "rating", status: "status", url: "slug", image: "image" },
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
