/**
 * Elite Store connector catalog — verified 17 Dec 2026 against the exact
 * Elite Store backend source (store-build/backend/src/app/modules/*\/*.route.ts,
 * mounted under /api in src/app/routes/index.ts). Every entry below is a real
 * route: method + path (relative to the backend ORIGIN, so paths include
 * /api), the auth the source actually applies, and whether the chatbot may
 * use it live, for memory, or both. Admin/secret/callback routes ship
 * enabled:false — the owner may enable a route per client, but test-route
 * still dry-runs anything destructive or disabled (never executes it).
 * Modules the chatbot must never call are listed in DISABLED_MODULES with
 * the reason, instead of pretending they do not exist.
 */
export type RouteAuth = "public" | "customer" | "admin" | "secret";
export type RouteUsage = "live" | "memory" | "both";
export type RouteMethod = "GET" | "POST" | "PATCH" | "DELETE";

export interface CatalogEntry {
  key: string;
  module: string;
  method: RouteMethod;
  path: string;
  auth: RouteAuth;
  usage: RouteUsage;
  /** Default enabled flag for a fresh preset; per-client flag is preserved. */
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
  key, module, method, path, auth, usage, purpose, fieldMappingHints: hints,
  enabled: auth === "public" || auth === "customer",
  verified: true,
  ...(method !== "GET" ? { destructive: true } : {}),
  ...extra,
});

export const ELITE_CATALOG: CatalogEntry[] = [
  /* products */
  e(["productList", "products", "GET", "/api/products", "public", "both", "List/search products (live price/stock from variants)", P]),
  e(["productDetail", "products", "GET", "/api/products/slug/{slug}", "public", "both", "Product detail by slug", P]),
  e(["productByPublicId", "products", "GET", "/api/products/publicId/{id}", "public", "live", "Product detail by publicId", P]),
  e(["productById", "products", "GET", "/api/products/productId/{id}", "public", "live", "Product detail by numeric id", P]),
  e(["productOptions", "products", "GET", "/api/products/options", "public", "both", "All product options (size/colour axes)", N]),
  e(["productOptionsById", "products", "GET", "/api/products/{id}/options", "public", "live", "Options for one product", N]),
  e(["productRelated", "products", "GET", "/api/products/{id}/related", "admin", "live", "Related products (vendor/admin in source)", P,
    { enabled: false, disabledReason: "Source requires vendor/admin auth; enable only with a suitable token." }]),
  /* categories / brands / vendors */
  e(["categoryTree", "categories", "GET", "/api/categories/tree", "public", "both", "Category tree", { ...N, children: "children" }]),
  e(["categoryList", "categories", "GET", "/api/categories", "public", "both", "Category list", N]),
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
  e(["productSearch", "search", "GET", "/api/search?q={query}", "public", "live", "Unified search (q, types, limit)", P]),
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
  e(["orderTrack", "orders", "GET", "/api/orders/my-orders/track/{orderNumber}", "customer", "live", "Track own order by order number", O]),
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
  /* website pages (websiteUrl, not backend API — not source-verified) */
  ...(["delivery", "policy", "faq", "about", "contact", "sitemap"] as const).map((key): CatalogEntry => ({
    key, module: "pages", method: "GET",
    path: key === "sitemap" ? "/sitemap.xml" : key === "policy" ? "/return-policy" : `/${key}`,
    auth: "public", usage: "memory", enabled: true,
    purpose: `Website ${key} page on websiteUrl (owner-editable path)`,
    fieldMappingHints: {}, verified: false,
  })),
];

export const catalogByKey = new Map(ELITE_CATALOG.map((c) => [c.key, c]));

/** Modules present in Elite Store that the chatbot must never call. */
export const DISABLED_MODULES: { module: string; enabled: false; verified: true; reason: string }[] = [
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
].map(([module, reason]) => ({ module, enabled: false as const, verified: true as const, reason }));

/** Elite field mapping: price/stock live on the default variant, not the product. */
export const ELITE_FIELD_MAPPING = {
  listPath: "data", itemPath: "data",
  fields: { ...P, url: "slug", shortDescription: "shortDescription", description: "description" },
};

/** Placeholder values so test-route can resolve every {var} in a path. */
export const ROUTE_VAR_DEFAULTS: Record<string, string> = {
  query: "sample", q: "sample", id: "1", slug: "sample-slug", productId: "1",
  variantId: "1", couponCode: "SAMPLE", code: "SAMPLE", orderId: "1",
  orderNumber: "SAMPLE-ORDER", trackingNumber: "SAMPLE-TRACKING", vendorId: "1",
  categoryId: "1", brandId: "1", publicId: "sample",
};
export const routeVarDefaults = (path: string): Record<string, string> =>
  Object.fromEntries([...path.matchAll(/\{([a-zA-Z]+)\}/g)].map((m) => [m[1], ROUTE_VAR_DEFAULTS[m[1]] || "sample"]));
