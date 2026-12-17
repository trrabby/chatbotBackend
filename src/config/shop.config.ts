// Every shop-specific value lives here and is read from .env / per-client config.
// To point the chatbot at a new shop, change .env only - never code.
export interface ShopConfig {
  baseUrl: string; apiKey: string;
  paths: { productSearch: string; productBySlug: string; productById: string; categories: string; brands: string; flashSales: string; coupons: string; tracking: string; settings: string; orderTracking: string; orderVerify: string; returnCreate: string; myOrders: string;
    /** V4: shopping in chat, review answers, Messenger/gift guest ordering. */
    cartGet: string; cartAdd: string; reviews: string; guestOrder: string; checkout: string;
    /** V4.3: per-code coupon eligibility (the shop has NO public coupon
     *  list — GET /coupons is admin-only — so codes are validated one by
     *  one against these endpoints instead). */
    couponEligibility: string; couponGuestEligibility: string; };
  storefrontUrl: string;
  /** V3.1 (§1a): does this shop expose a phone+orderNumber verify endpoint?
   *  The reference shop does NOT - it verifies by logged-in JWT only - so this
   *  defaults to false. Set SHOP_PHONE_VERIFICATION_ENABLED=true only for a
   *  shop that really implements SHOP_ORDER_VERIFY_PATH. */
  phoneVerificationEnabled: boolean;
  fieldMap: Record<string, string>;
  shippingFallback: { inside: number; outside: number; freeThreshold: number };
  cartActionsEnabled: boolean;
  /** V4.8: per-request timeout for every call to the shop (ms). Before V4.8
   *  a hung shop hung the whole chat reply forever. */
  requestTimeoutMs: number;
  /** V4.8: product-list query contract. The reference shop's public
   *  GET /products has NO default status filter (DRAFT/ARCHIVED products
   *  are returned unless `status` is passed) and uses categoryName /
   *  brandName / minPrice / maxPrice / sortBy / limit — NOT category= /
   *  brand=. Every name is overridable per shop. */
  productFilters: { status: string; outOfStockStatus: string; statusParam: string; categoryParam: string; brandParam: string; minPriceParam: string; maxPriceParam: string; sortParam: string; limitParam: string; defaultLimit: number };
  /** V4.9: problem/solution matching reads a BROAD catalogue snapshot —
   *  every visible product with its full fields (the list payload plus a
   *  bounded detail fetch per product for description + attributes, which
   *  the list payload omits). Cached briefly so a busy chat does not hammer
   *  the shop. All values are per-shop config, like everything else here. */
  solution: { catalogLimit: number; pageParam: string; pageSize: number; detailConcurrency: number; cacheTtlMs: number; factsLimit: number };
  /** V5.0: the product knowledge index (ProductIndex module) replaces the
   *  V4.9 in-context snapshot as the solution flow's retrieval layer, so
   *  problem→solution matching works for catalogues of ANY size. The sync
   *  pages the WHOLE catalogue (no 100-product cap; `syncCeiling` is only
   *  a runaway safety net), embeds each product's enriched document with
   *  the already-configured AI provider (or the built-in local TF-IDF
   *  matcher when no embedding-capable provider exists — zero new cost
   *  either way), and refreshes on `syncIntervalMs`. */
  productIndex: { syncCeiling: number; syncIntervalMs: number; candidateLimit: number; judgeLimit: number; verifyMs: number; verifyBatch: number; embeddingRetryMs: number; embeddingDimensions: number; minSyncGapMs: number; answerCacheMs: number };
}
const parseMap = (raw?: string): Record<string, string> => { try { return raw ? JSON.parse(raw) : {}; } catch { return {}; } };
export const shopConfig: ShopConfig = {
  baseUrl: (process.env.SHOP_API_BASE_URL || "http://localhost:5100/api").replace(/\/$/, ""),
  apiKey: process.env.SHOP_API_KEY || "",
  paths: {
    productSearch: process.env.SHOP_PRODUCT_SEARCH_PATH || "/products?search={query}",
    productBySlug: process.env.SHOP_PRODUCT_DETAIL_SLUG_PATH || "/products/slug/{slug}",
    productById: process.env.SHOP_PRODUCT_DETAIL_ID_PATH || "/products/publicId/{id}",
    // V4.3: the public category list on the reference shop is the TREE
    // endpoint — plain /categories is admin-only there.
    categories: process.env.SHOP_CATEGORIES_PATH || "/categories/tree",
    brands: process.env.SHOP_BRANDS_PATH || "/brands",
    flashSales: process.env.SHOP_FLASH_SALES_PATH || "/flash-sales",
    // Legacy: a coupon LIST path. The reference shop's GET /coupons is
    // ADMIN-ONLY, so V4.3 no longer validates or lists coupons from it —
    // validation goes through couponEligibility below. Kept in the config
    // shape only for shops that genuinely expose a public list.
    coupons: process.env.SHOP_COUPONS_PATH || "/coupons",
    tracking: process.env.SHOP_TRACKING_PATH || "/shipments/track/{trackingNumber}",
    settings: process.env.SHOP_SETTINGS_PATH || "/site-settings",
    orderTracking: process.env.SHOP_ORDER_TRACKING_PATH || "/orders/my-orders/track/{orderNumber}",
    orderVerify: process.env.SHOP_ORDER_VERIFY_PATH || "/orders/verify-track/{orderNumber}?phone={phone}",
    // V3: return creation + previous-orders (reorder). Config-driven like everything else.
    // V3.1 (§3): the reference shop's create route is POST /return-requests/create
    // (multipart/form-data), not POST /return-requests.
    returnCreate: process.env.SHOP_RETURN_CREATE_PATH || "/return-requests/create",
    myOrders: process.env.SHOP_MY_ORDERS_PATH || "/orders/my-orders",
    // V4 defaults verified against the reference shop: Cart module is
    // POST /cart/addItems (multipart `data` JSON {productId:number,
    // variantId:number, quantity}) + GET /cart, both JWT-authenticated;
    // Review module is GET /reviews/product/{id} (public, APPROVED reviews
    // with ratingBreakdown); GuestCheckOut is POST /guest-checkout/place
    // (multipart `data` JSON). All overridable per shop, like everything.
    cartGet: process.env.SHOP_CART_GET_PATH || "/cart",
    cartAdd: process.env.SHOP_CART_ADD_PATH || "/cart/addItems",
    reviews: process.env.SHOP_REVIEWS_PATH || "/reviews/product/{id}",
    guestOrder: process.env.SHOP_GUEST_ORDER_PATH || "/guest-checkout/place",
    checkout: process.env.SHOP_CHECKOUT_PATH || "/checkout",
    // V4.3 coupon eligibility (verified against the reference shop):
    // logged-in GET /coupons/coupon-eligibility/:code with the RAW JWT
    // (non-empty cart required; unknown code 404; inactive/expired 400;
    // success {eligible, message, details[], totalDiscount}); guest
    // POST /coupons/guest/coupon-eligibility/:code with {items:[...]}.
    couponEligibility: process.env.SHOP_COUPON_ELIGIBILITY_PATH || "/coupons/coupon-eligibility/{code}",
    couponGuestEligibility: process.env.SHOP_COUPON_GUEST_ELIGIBILITY_PATH || "/coupons/guest/coupon-eligibility/{code}",
  },
  storefrontUrl: (process.env.SHOP_STOREFRONT_URL || "").replace(/\/$/, ""),
  phoneVerificationEnabled: String(process.env.SHOP_PHONE_VERIFICATION_ENABLED || "false") === "true",
  fieldMap: parseMap(process.env.FIELD_MAP_JSON),
  shippingFallback: {
    inside: Number(process.env.SHIPPING_FALLBACK_INSIDE || 70),
    outside: Number(process.env.SHIPPING_FALLBACK_OUTSIDE || 130),
    freeThreshold: Number(process.env.SHIPPING_FALLBACK_FREE_THRESHOLD || 4000),
  },
  // V4: cart actions are a headline feature now and the reference shop's
  // cart contract is verified (see paths above), so this defaults to TRUE.
  // Set CART_ACTIONS_ENABLED=false for a shop whose cart API differs and
  // has not been mapped yet — chat then degrades to product-page links.
  cartActionsEnabled: String(process.env.CART_ACTIONS_ENABLED || "true") === "true",
  requestTimeoutMs: Math.max(1000, Number(process.env.SHOP_TIMEOUT_MS || 8000) || 8000),
  productFilters: {
    // "" disables the status filter (shops whose list is already public-only).
    status: process.env.SHOP_PRODUCT_STATUS_FILTER ?? "ACTIVE",
    // Queried only when the ACTIVE search finds nothing, so "notify me when
    // it's back" still works (the shop flips ACTIVE <-> OUT_OF_STOCK itself).
    outOfStockStatus: process.env.SHOP_PRODUCT_OOS_STATUS ?? "OUT_OF_STOCK",
    statusParam: process.env.SHOP_PARAM_STATUS || "status",
    categoryParam: process.env.SHOP_PARAM_CATEGORY || "categoryName",
    brandParam: process.env.SHOP_PARAM_BRAND || "brandName",
    minPriceParam: process.env.SHOP_PARAM_MIN_PRICE || "minPrice",
    maxPriceParam: process.env.SHOP_PARAM_MAX_PRICE || "maxPrice",
    sortParam: process.env.SHOP_PARAM_SORT || "sortBy",
    limitParam: process.env.SHOP_PARAM_LIMIT || "limit",
    defaultLimit: Math.min(50, Math.max(1, Number(process.env.SHOP_PRODUCT_LIST_LIMIT || 12) || 12)),
  },
  solution: {
    catalogLimit: Math.min(500, Math.max(10, Number(process.env.SHOP_SOLUTION_CATALOG_LIMIT || 100) || 100)),
    pageParam: process.env.SHOP_PARAM_PAGE || "page",
    pageSize: Math.min(100, Math.max(5, Number(process.env.SHOP_SOLUTION_PAGE_SIZE || 50) || 50)),
    detailConcurrency: Math.min(10, Math.max(1, Number(process.env.SHOP_SOLUTION_DETAIL_CONCURRENCY || 5) || 5)),
    cacheTtlMs: Math.max(30_000, Number(process.env.SHOP_CATALOG_CACHE_MS || 300_000) || 300_000),
    factsLimit: Math.min(100, Math.max(5, Number(process.env.SHOP_SOLUTION_FACTS_LIMIT || 60) || 60)),
  },
  productIndex: {
    syncCeiling: Math.min(50_000, Math.max(100, Number(process.env.PRODUCT_INDEX_SYNC_CEILING || 5000) || 5000)),
    syncIntervalMs: Math.max(60_000, Number(process.env.PRODUCT_INDEX_SYNC_INTERVAL_MS || 1_800_000) || 1_800_000),
    candidateLimit: Math.min(60, Math.max(5, Number(process.env.PRODUCT_INDEX_CANDIDATES || 30) || 30)),
    // V5.1: how many fused candidates the AI JUDGE reads (V5.0 sent up to 60 products ≈ 15k tokens per question).
    judgeLimit: Math.min(30, Math.max(3, Number(process.env.PRODUCT_INDEX_JUDGE_LIMIT || 10) || 10)),
    // V5.1: description-only edits are caught by re-reading a product's detail page at most this often, in small batches.
    verifyMs: Math.max(3_600_000, Number(process.env.PRODUCT_INDEX_VERIFY_MS || 21_600_000) || 21_600_000),
    verifyBatch: Math.min(500, Math.max(1, Number(process.env.PRODUCT_INDEX_VERIFY_BATCH || 50) || 50)),
    // V5.1: after an embeddings failure the provider is not retried for this long (a 404 from Groq / a local LLM was re-called every sync).
    embeddingRetryMs: Math.max(60_000, Number(process.env.EMBEDDING_RETRY_MS || 3_600_000) || 3_600_000),
    // V5.1: stored vector size. Gemini's default is 3072 numbers per product; 768 keeps retrieval quality at a quarter of the storage. 0 = provider default.
    embeddingDimensions: Math.max(0, Number(process.env.EMBEDDING_DIMENSIONS ?? 768) || 0),
    // V5.1: a sync that just ran is never re-triggered by chat traffic within this gap.
    minSyncGapMs: Math.max(10_000, Number(process.env.PRODUCT_INDEX_MIN_SYNC_GAP_MS || 60_000) || 60_000),
    answerCacheMs: Math.max(0, Number(process.env.SOLUTION_CACHE_MS ?? 600_000) || 0),
  },
};
export const fillPath = (tpl: string, vars: Record<string, string>) =>
  Object.entries(vars).reduce((acc, [k, v]) => acc.replace(`{${k}}`, encodeURIComponent(v)), tpl);
