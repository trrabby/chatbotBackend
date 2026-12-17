import { fillPath, shopConfig } from "../../../config/shop.config";
import { mapReturnReason } from "../Returns/returns.flow";
import { selectRelated } from "../Recommend/recommend";
import { resolveShippingFee, ShopSettingsLike } from "./shipping";
import { shopContext } from "./shopcontext";
import { GuestOrderPayload, ShippingQuote, ShopCart, ShopOffer, ShopOrder, ShopOrderItem, ShopProduct, ShopReview, ShopReviewSummary, ShopVariant } from "./shopconnector.types";
/**
 * The ONLY module that talks to a shop. Everything goes through shop.config,
 * responses are normalised here, and a shop outage degrades to empty results
 * instead of crashing the chat.
 *
 * V4.3 AUTH RULE: the shop's auth middleware passes the Authorization header
 * VERBATIM to jwt.verify (and looks the session up by the exact token
 * string), so the shop JWT is sent RAW — `authorization: <token>`, exactly
 * like SettingsService.verifyShopUser/writeThroughToShop. A `Bearer `
 * prefix makes every authenticated call fail with 401.
 */
const unwrap = (j: any): any => j?.data?.data ?? j?.data ?? j?.result ?? j;
/** V3.1 (§4): also reads the `orders` key - the reference shop's my-orders
 *  endpoint returns data:{total,page,limit,orders,counts}. Exported for tests.
 *  V4.6: also reads the `sales` key — the reference shop's flash-sales list
 *  returns data:{total,page,limit,sales:[...]}. Before V4.6 the wrapper
 *  object itself was treated as ONE sale, which is why chat answered
 *  "Flash sales: Flash sale" (the fallback title) with no dates. */
export const asArray = (j: any): any[] => { const u = unwrap(j); if (Array.isArray(u)) return u; if (Array.isArray(u?.orders)) return u.orders; if (Array.isArray(u?.items)) return u.items; if (Array.isArray(u?.products)) return u.products; if (Array.isArray(u?.sales)) return u.sales; return u ? [u] : []; };
const baseUrl = () => shopContext.getStore()?.baseUrl || shopConfig.baseUrl;
/** V4.8: thrown when the shop could not be reached / answered 5xx — NOT the same as "no results". */
export class ShopUnavailableError extends Error { constructor(msg = "shop unavailable") { super(msg); this.name = "ShopUnavailableError"; } }
const timeoutSignal = () => AbortSignal.timeout(shopConfig.requestTimeoutMs);
const baseHeaders = (extra: Record<string, string> = {}) => ({ accept: "application/json", ...(shopConfig.apiKey ? { "x-api-key": shopConfig.apiKey } : {}), ...extra });
/** V4.8: like get(), but tells a transport failure / 5xx (unavailable) apart from a clean 4xx/empty answer. */
const getResult = async (path: string, headers: Record<string, string> = {}): Promise<{ body: any | null; unavailable: boolean; status: number }> => {
  try {
    const r = await fetch(`${baseUrl()}${path}`, { headers: baseHeaders(headers), signal: timeoutSignal() });
    if (r.status >= 500) return { body: null, unavailable: true, status: r.status };
    if (!r.ok) return { body: null, unavailable: false, status: r.status };
    return { body: await r.json().catch(() => null), unavailable: false, status: r.status };
  } catch { return { body: null, unavailable: true, status: 0 }; }
};
const get = async (path: string, headers: Record<string, string> = {}): Promise<any | null> => (await getResult(path, headers)).body;
/** V3.1 (§3): multipart/form-data POST - fetch sets the boundary itself, so
 *  no content-type header is set here. Used for shop return creation. */
const postForm = async (path: string, form: FormData, headers: Record<string, string> = {}): Promise<any | null> => {
  try {
    const r = await fetch(`${baseUrl()}${path}`, { method: "POST", headers: { accept: "application/json", ...(shopConfig.apiKey ? { "x-api-key": shopConfig.apiKey } : {}), ...headers }, body: form, signal: timeoutSignal() });
    if (!r.ok) return null; return await r.json();
  } catch { return null; }
};
const post = async (path: string, body: unknown, headers: Record<string, string> = {}): Promise<any | null> => {
  try {
    const r = await fetch(`${baseUrl()}${path}`, { method: "POST", headers: { accept: "application/json", "content-type": "application/json", ...(shopConfig.apiKey ? { "x-api-key": shopConfig.apiKey } : {}), ...headers }, body: JSON.stringify(body), signal: timeoutSignal() });
    if (!r.ok) return null; return await r.json();
  } catch { return null; }
};
/** V4.3: status-aware variants — coupon eligibility must distinguish
 *  "code unknown" (404) / "not eligible" (400, with the shop's message)
 *  from success, which the null-on-error helpers above cannot express. */
const getWithStatus = async (path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: any } | null> => {
  try {
    const r = await fetch(`${baseUrl()}${path}`, { headers: { accept: "application/json", ...(shopConfig.apiKey ? { "x-api-key": shopConfig.apiKey } : {}), ...headers }, signal: timeoutSignal() });
    return { status: r.status, body: await r.json().catch(() => null) };
  } catch { return null; }
};
const postJsonWithStatus = async (path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any } | null> => {
  try {
    const r = await fetch(`${baseUrl()}${path}`, { method: "POST", headers: { accept: "application/json", "content-type": "application/json", ...(shopConfig.apiKey ? { "x-api-key": shopConfig.apiKey } : {}), ...headers }, body: JSON.stringify(body), signal: timeoutSignal() });
    return { status: r.status, body: await r.json().catch(() => null) };
  } catch { return null; }
};
/** V4.9: a point-in-time read of the shop's whole visible catalogue (see
 *  ShopConnectorService.getCatalogueSnapshot). `unavailable` means the
 *  shop could not be reached — callers must never read it as "empty". */
export interface CatalogueSnapshot { products: ShopProduct[]; unavailable: boolean; fetchedAt: number }
const catalogueCache = new Map<string, CatalogueSnapshot>();
const catalogueInflight = new Map<string, Promise<CatalogueSnapshot>>();
export interface CouponEligibilityResult { eligible: boolean; message: string; discount: number; status: number }
/** V4.3: normalise a coupon-eligibility response (pure). The shop wraps
 *  payloads in { success, message, data }; success data is
 *  { eligible:true, message, details:[{discountType, discountValue,
 *  couponBaseTotal, couponDiscount, finalAmount}], totalDiscount }. */
export const normaliseCouponEligibility = (status: number, body: any): CouponEligibilityResult => {
  const d = body?.data ?? body ?? {};
  const shopMessage = String(body?.message || d?.message || "");
  if (status >= 200 && status < 300 && d && d.eligible !== false) {
    const details: any[] = Array.isArray(d.details) ? d.details : [];
    const fromDetails = details.reduce((a, x) => a + (Number(x?.couponDiscount) || 0), 0);
    const discount = Number.isFinite(Number(d.totalDiscount)) && d.totalDiscount !== undefined ? Number(d.totalDiscount) : fromDetails;
    return { eligible: true, message: shopMessage, discount, status };
  }
  return { eligible: false, message: shopMessage, discount: 0, status };
};
/** Normalise a shop order (tracking / my-orders shapes) into items for returns + reorder. Pure. */
export const normaliseOrder = (raw: any): ShopOrder | null => {
  const u = unwrap(raw); if (!u || typeof u !== "object") return null;
  const rawItems: any[] = Array.isArray(u.items) ? u.items : Array.isArray(u.orderItems) ? u.orderItems : Array.isArray(u.products) ? u.products : [];
  const items: ShopOrderItem[] = rawItems.map((it: any) => {
    const prod = it?.product && typeof it.product === "object" ? it.product : it;
    const np = normaliseProduct(prod);
    const slug = np.slug || it?.slug;
    return { productId: np.id || it?.productId, slug, name: np.name || String(it?.name || "Item"), quantity: Number(it?.quantity ?? it?.qty ?? 1) || 1,
      price: np.price ?? (it?.price !== undefined ? Number(it.price) : undefined), image: np.image || it?.image,
      // V3.1 (§3): keep the shop OrderItem row id - return creation needs it.
      orderItemId: Number.isFinite(Number(it?.id)) && it?.id !== undefined && it?.id !== null ? Number(it.id) : undefined,
      url: it?.url || (slug && shopConfig.storefrontUrl ? `${shopConfig.storefrontUrl}/products/${slug}` : undefined) };
  }).filter((i: ShopOrderItem) => i.name);
  return { orderNumber: String(u.orderNumber || u.orderNo || u.id || ""),
    // V3.1 (§3): keep the numeric shop Order id - return creation needs it.
    id: Number.isFinite(Number(u.id)) && u.id !== undefined && u.id !== null ? Number(u.id) : undefined,
    status: u.status ? String(u.status) : undefined,
    total: u.total !== undefined ? Number(u.total) : u.grandTotal !== undefined ? Number(u.grandTotal) : undefined, items, raw: u };
};
const mapped = (obj: any, field: string, ...defaults: string[]) => {
  const shopField = shopConfig.fieldMap[field]; if (shopField && obj?.[shopField] !== undefined) return obj[shopField];
  for (const d of defaults) if (obj?.[d] !== undefined) return obj[d]; return undefined;
};
const nameOf = (v: any): string | undefined => v === undefined || v === null ? undefined : typeof v === "object" ? (v.name || v.title || v.slug) : String(v);
const variantLabel = (v: any): string => {
  const parts = [v?.name, v?.title, v?.size, v?.color, v?.colour, v?.label].filter(x => x !== undefined && x !== null && String(x).trim() !== "").map(String);
  if (parts.length) return parts.join(" / ");
  const attrs = v?.attributes ?? v?.attributeValues;
  if (attrs && typeof attrs === "object") { const vals = Object.values(attrs).filter(Boolean).map(String); if (vals.length) return vals.join(" / "); }
  return v?.sku ? String(v.sku) : "Default";
};
/** V4: normalise ALL variants (V1–V3 kept only the first for price/stock). */
export const normaliseVariant = (v: any): ShopVariant => ({
  id: Number.isFinite(Number(v?.id)) && v?.id !== undefined && v?.id !== null ? Number(v.id) : undefined,
  label: variantLabel(v),
  price: Number(v?.price ?? v?.salePrice ?? NaN) || undefined,
  comparePrice: Number(v?.comparePrice ?? NaN) || undefined,
  stock: v?.stock !== undefined ? Number(v.stock) : undefined,
  sku: v?.sku ? String(v.sku) : undefined,
});
/** V4.8: the picture a customer should see — the primary, product-level image (the store lists
 *  variant images and non-primary ones in the same array, in no guaranteed order). */
const pickImage = (images: any): string | undefined => {
  if (!Array.isArray(images) || !images.length) return undefined;
  if (typeof images[0] === "string") return images[0];
  const objs = images.filter((i: any) => i && i.url);
  const rank = (i: any) => (i.isPrimary ? 0 : 2) + (i.variantId ? 1 : 0);
  return [...objs].sort((a: any, b: any) => rank(a) - rank(b) || (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0))[0]?.url;
};
/** V4.8: shop product statuses a CUSTOMER may see. DRAFT / DISCONTINUED / ARCHIVED never. A payload with
 *  no status field (other shops, detail endpoints) is accepted as-is. */
export const isCustomerVisible = (raw: any): boolean => {
  const st = raw?.status; if (st === undefined || st === null || st === "") return true;
  return ["ACTIVE", "OUT_OF_STOCK", "PUBLISHED", "IN_STOCK"].includes(String(st).toUpperCase());
};
export const normaliseProduct = (raw: any): ShopProduct => {
  const variants: any[] = Array.isArray(raw?.variants) ? raw.variants : [];
  // The default variant is what the storefront shows; first variant otherwise.
  const variant = variants.find(v => v?.isDefault) || variants[0];
  const imageRaw = mapped(raw, "image", "image", "thumbnail", "imageUrl");
  const firstImage = pickImage(raw?.images);
  // V4.8: a running flash sale — use the shop's STORED salePrice (what its cart charges), never a computed one.
  const fsRaw = Array.isArray(raw?.flashSaleItem) ? raw.flashSaleItem.find((x: any) => x && x.isActive !== false) : raw?.flashSaleItem;
  const flashPrice = Number(fsRaw?.salePrice ?? NaN) || undefined;
  const basePrice = Number(mapped(variant ?? raw, "price", "price", "salePrice") ?? NaN) || undefined;
  const regularCompare = Number(variant?.comparePrice ?? NaN) || undefined;
  const onFlash = flashPrice !== undefined && (basePrice === undefined || flashPrice < basePrice);
  // V4.8: stock = what can actually be bought across ALL active variants (V4.7 read only the first one, so
  // a product whose first variant sold out showed "out of stock" while others were available).
  const stocks = variants.filter(v => v?.stock !== undefined && v?.stock !== null).map(v => Number(v.stock) || 0);
  let stock = stocks.length ? stocks.reduce((a, b) => a + b, 0) : raw?.stock !== undefined ? Number(raw.stock) : undefined;
  if (String(raw?.status || "").toUpperCase() === "OUT_OF_STOCK") stock = 0;
  const prices = variants.map(v => Number(v?.price ?? NaN)).filter(n => Number.isFinite(n) && n > 0);
  const priceMax = prices.length > 1 && Math.max(...prices) > Math.min(...prices) ? Math.max(...prices) : undefined;
  const categoryRaw = mapped(raw, "category", "category", "categoryName") ?? raw?.category ?? (Array.isArray(raw?.categories) ? (raw.categories[0]?.category ?? raw.categories[0]) : undefined);
  return {
    id: String(mapped(raw, "id", "publicId", "id", "_id") ?? ""), slug: mapped(raw, "slug", "slug"),
    name: String(mapped(raw, "name", "name", "title") ?? "Product"),
    image: imageRaw || firstImage,
    price: onFlash ? flashPrice : basePrice,
    comparePrice: onFlash ? (Number(fsRaw?.originalPrice ?? NaN) || basePrice) : regularCompare,
    stock,
    sku: variant?.sku,
    category: nameOf(categoryRaw),
    brand: nameOf(mapped(raw, "brand", "brand", "brandName") ?? raw?.brand),
    // V4.6: product description for the details answer (detail payloads).
    description: mapped(raw, "description", "description", "details", "body") ? String(mapped(raw, "description", "description", "details", "body")) : undefined,
    // V4: numeric row id (payloads that carry BOTH publicId and a numeric id)
    // + the full variant list for cart / exchange / gift flows.
    numericId: typeof raw?.id === "number" ? raw.id : Number.isFinite(Number(raw?.numericId)) && raw?.numericId !== undefined ? Number(raw.numericId) : undefined,
    variants: variants.length ? variants.map(normaliseVariant) : undefined,
    status: raw?.status ? String(raw.status) : undefined,
    flashSale: onFlash ? { title: fsRaw?.flashSale?.title ? String(fsRaw.flashSale.title) : undefined, endsAt: fsRaw?.flashSale?.endsAt ? String(fsRaw.flashSale.endsAt) : undefined } : undefined,
    priceMax,
    // V4.9: keep the evidence fields the shop actually sends — before
    // V4.9 these were normalised away, so no AI answer could ever be
    // grounded in a product's tags, short description or rating.
    shortDescription: mapped(raw, "shortDescription", "shortDescription", "short_description", "summary") ? String(mapped(raw, "shortDescription", "shortDescription", "short_description", "summary")) : undefined,
    tags: Array.isArray(raw?.tags) ? raw.tags.map((t: any) => String(t)).filter(Boolean).slice(0, 20) : undefined,
    attributes: normaliseAttributes(raw?.attributes ?? raw?.attributeValues ?? raw?.specifications ?? raw?.specs),
    rating: Number(raw?.averageRating ?? raw?.rating ?? NaN) || undefined,
    reviewCount: Number(raw?.reviewCount ?? NaN) || undefined,
  };
};
/** V4.9: normalise product attributes/specifications. The reference shop
 *  returns product_attributes ROWS [{ name, value }] on detail payloads;
 *  other shops use an object map { name: value } or [{ key, value }] /
 *  [{ label, value }]. Anything unrecognised is dropped, never invented. */
export const normaliseAttributes = (raw: any): { name: string; value: string }[] | undefined => {
  const out: { name: string; value: string }[] = [];
  if (Array.isArray(raw)) {
    for (const a of raw) {
      if (!a || typeof a !== "object") continue;
      const name = a.name ?? a.key ?? a.label ?? a.title;
      const value = a.value ?? a.val ?? a.text;
      if (name !== undefined && value !== undefined && String(value).trim() !== "") out.push({ name: String(name), value: String(value) });
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) if (v !== undefined && v !== null && String(v).trim() !== "") out.push({ name: k, value: String(v) });
  }
  return out.length ? out.slice(0, 20) : undefined;
};
const dateOf = (o: any, ...keys: string[]) => { for (const k of keys) if (o?.[k]) return String(o[k]); return undefined; };
export const normaliseOffer = (raw: any, kind: "coupon" | "flash_sale"): ShopOffer => ({
  kind,
  title: String(raw?.title || raw?.name || raw?.code || (kind === "coupon" ? "Coupon" : "Flash sale")),
  code: raw?.code || undefined,
  description: raw?.description || undefined,
  discount: raw?.discountValue !== undefined ? String(raw.discountValue) : raw?.discount !== undefined ? String(raw.discount) : undefined,
  validFrom: dateOf(raw, "validFrom", "startsAt", "startDate", "createdAt"),
  validUntil: dateOf(raw, "validUntil", "expiresAt", "expiryDate", "endDate", "endsAt"),
  // V4.6: keep the shop's sale status for schedule classification.
  status: raw?.status ? String(raw.status) : undefined,
  raw,
});
/**
 * V4.6: classify flash sales into ACTIVE (started, not yet ended) and
 * UPCOMING (starts in the future), from the shop's own startsAt/endsAt
 * (normalised to validFrom/validUntil). Pure — unit-tested. A sale whose
 * status says it is off (DRAFT/CANCELLED/ENDED/INACTIVE) is excluded even
 * if its dates look live; a sale with no dates at all counts as active
 * (older shops expose undated promotions). `next` is the soonest upcoming.
 */
export interface FlashSaleSchedule { active: ShopOffer[]; upcoming: ShopOffer[]; next?: ShopOffer }
export const classifyFlashSales = (offers: ShopOffer[], now = new Date()): FlashSaleSchedule => {
  const t = now.getTime();
  const off = (s?: string) => !!s && /draft|cancel|ended|inactive|paused/i.test(s);
  const live = offers.filter(o => !off(o.status));
  const start = (o: ShopOffer) => { const d = o.validFrom ? Date.parse(o.validFrom) : NaN; return Number.isFinite(d) ? d : undefined; };
  const end = (o: ShopOffer) => { const d = o.validUntil ? Date.parse(o.validUntil) : NaN; return Number.isFinite(d) ? d : undefined; };
  const active = live.filter(o => { const s = start(o); const e = end(o); return (s === undefined || s <= t) && (e === undefined || e >= t); });
  const upcoming = live.filter(o => { const s = start(o); return s !== undefined && s > t; }).sort((a, b) => (start(a) as number) - (start(b) as number));
  return { active, upcoming, next: upcoming[0] };
};
/**
 * V4.6: relaxed search-term variants for one token — the shop's search is
 * pg_trgm-ranked, so partial terms and de-doubled spellings often match
 * what the full misspelled token cannot ("testostoron" → "testost",
 * "testosteron"). Pure — the caller re-searches with these, it never
 * invents products.
 */
export const searchTermVariants = (token: string): string[] => {
  const t = token.toLowerCase().replace(/[^a-z0-9\u0980-\u09FF-]/gi, "");
  if (t.length < 4) return [];
  const out = new Set<string>();
  const dedoubled = t.replace(/(.)\1+/g, "$1");
  if (dedoubled !== t && dedoubled.length >= 3) out.add(dedoubled);
  if (t.length >= 6) out.add(t.slice(0, t.length - 1));
  if (t.length >= 5) out.add(t.slice(0, 5));
  if (t.length >= 7) out.add(t.slice(0, 6));
  out.delete(t);
  return [...out].filter(v => v.length >= 3);
};
/** V4.4: normalise a category payload (tree or flat) into top-level
 *  category names. The reference shop's /categories/tree returns roots
 *  [{ name, children: [...] }]; flat lists and { categories: [...] }
 *  wrappers are handled too. Pure. */
export const normaliseCategoryNames = (j: any, limit = 12): string[] => {
  const u = unwrap(j);
  const arr: any[] = Array.isArray(u) ? u : Array.isArray(u?.categories) ? u.categories : Array.isArray(u?.items) ? u.items : [];
  const names = arr.map(c => (typeof c === "string" ? c : String(c?.name || c?.title || ""))).map(s => s.trim()).filter(Boolean);
  return [...new Set(names)].slice(0, limit);
};
/** V4.8: structured product-list filters (all optional). `status`: undefined = shop default (ACTIVE), "" = no status filter. */
export interface ProductFilters { category?: string; brand?: string; minPrice?: number; maxPrice?: number; sort?: "price_asc" | "price_desc" | "rating" | "popular" | "newest" | "sale"; limit?: number; status?: string; noOutOfStockFallback?: boolean; /** throw ShopUnavailableError instead of returning [] when the shop is unreachable (used by the retry ladder). */ strict?: boolean }
export const ShopConnectorService = {
  /** V4.4: top-level category names for browse replies (best-effort). */
  async listCategories(): Promise<string[]> {
    const j = await get(shopConfig.paths.categories).catch(() => null);
    return j ? normaliseCategoryNames(j) : [];
  },
  /**
   * V4.8 — product search against the REAL shop contract. Fixes three V4.7 defects:
   *  1. the shop's GET /products has no default status filter, so DRAFT / ARCHIVED / DISCONTINUED
   *     products were offered to customers → status=ACTIVE is sent (config: productFilters.status) and a
   *     client-side guard drops non-customer-visible statuses even if a shop ignores the parameter;
   *  2. category / brand filters were sent as category= / brand=, which the shop ignores, so "related
   *     products" were just the newest products → categoryName= / brandName= (configurable);
   *  3. no price / sort / limit support → "under 2000 taka", "cheapest", "top rated" now reach the shop.
   * ACTIVE is queried first; only when it finds nothing is OUT_OF_STOCK queried (the shop flips products
   * between the two itself), so stock-alert offers still have a product to attach to.
   * With `strict: true` it THROWS ShopUnavailableError when the shop could not be reached (the retry ladder uses this) — an outage must never be reported as "not carried".
   */
  async searchProducts(query: string, filters: ProductFilters = {}): Promise<ShopProduct[]> {
    const pf = shopConfig.productFilters;
    const build = (status?: string) => {
      let path = fillPath(shopConfig.paths.productSearch, { query });
      const add = (k: string, v: string | number) => { path += `${path.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(String(v))}`; };
      if (status) add(pf.statusParam, status);
      if (filters.category) add(pf.categoryParam, filters.category);
      if (filters.brand) add(pf.brandParam, filters.brand);
      if (filters.minPrice !== undefined && Number.isFinite(filters.minPrice)) add(pf.minPriceParam, filters.minPrice);
      if (filters.maxPrice !== undefined && Number.isFinite(filters.maxPrice)) add(pf.maxPriceParam, filters.maxPrice);
      if (filters.sort) add(pf.sortParam, filters.sort);
      add(pf.limitParam, filters.limit ?? pf.defaultLimit);
      return path;
    };
    const run = async (status?: string): Promise<ShopProduct[]> => {
      const r = await getResult(build(status));
      if (r.unavailable) { if (filters.strict) throw new ShopUnavailableError(); return []; }
      return r.body ? asArray(r.body).filter(isCustomerVisible).map(normaliseProduct).filter(p => p.name) : [];
    };
    const wanted = filters.status === undefined ? pf.status : (filters.status || "");
    let list = await run(wanted || undefined);
    if (!list.length && wanted && pf.outOfStockStatus && !filters.noOutOfStockFallback) list = await run(pf.outOfStockStatus);
    return list;
  },
  /**
   * V4.6: search HARDER before anyone concludes "not carried". Steps:
   * (1) the query as given; (2) each significant token on its own (the
   * shop's pg_trgm search ranks partial/fuzzy matches, so one good token
   * often finds what a long phrase cannot); (3) relaxed variants of the
   * longest token (prefixes, de-doubled spelling). Returns the first
   * non-empty result set plus every term tried. The AI-suggestion step
   * lives in the chat layer (it needs the AI client) and re-enters via
   * searchProducts. Never invents products — every hit comes from the shop.
   * V4.8: `filters` (price / sort / category) apply to EVERY attempt, and `unavailable` is true when the
   * shop could not be reached (so "not carried" is never claimed during an outage).
   */
  async searchProductsWithRetry(query: string, filters: ProductFilters = {}): Promise<{ products: ShopProduct[]; tried: string[]; unavailable?: boolean }> {
    const tried: string[] = []; let unavailable = false;
    const attempt = async (term: string): Promise<ShopProduct[]> => {
      const t = term.trim(); if (unavailable || tried.includes(t)) return [];
      if (!t && !(filters.category || filters.brand || filters.maxPrice !== undefined || filters.minPrice !== undefined || filters.sort)) return [];
      tried.push(t);
      try { return await this.searchProducts(t, { ...filters, strict: true }); } catch (e) { if (e instanceof ShopUnavailableError) unavailable = true; return []; }
    };
    let products = await attempt(query);
    if (products.length || unavailable) return { products, tried, unavailable };
    const tokens = query.split(/\s+/).map(s => s.replace(/[^a-z0-9\u0980-\u09FF-]/gi, "")).filter(s => s.length > 2);
    for (const token of [...tokens].sort((a, b) => b.length - a.length)) {
      products = await attempt(token);
      if (products.length || unavailable) return { products, tried, unavailable };
    }
    const longest = [...tokens].sort((a, b) => b.length - a.length)[0];
    if (longest) for (const variant of searchTermVariants(longest)) {
      products = await attempt(variant);
      if (products.length || unavailable) return { products, tried, unavailable };
    }
    return { products: [], tried, unavailable };
  },
  /**
   * V4.9 — BROAD CATALOGUE SNAPSHOT for problem/solution matching. The
   * keyword search can only find what the customer's own words literally
   * match; a customer describing a PROBLEM ("I have low testosterone")
   * uses none of the product's words. So the solution flow reads the
   * WHOLE visible catalogue instead:
   *   1. paged list calls (status-filtered like every other read) — the
   *      list payload carries name, shortDescription, tags, brand,
   *      categories, rating, variants;
   *   2. a bounded DETAIL fetch per product, because the reference shop
   *      (like most) returns the full description and the attributes
   *      ONLY on detail payloads — merged in when the list row lacks them.
   * Cached per shop base URL for shopConfig.solution.cacheTtlMs so a
   * busy chat never hammers the shop; a failed build is NOT cached as an
   * empty catalogue (unavailable is reported, never "no products").
   */
  async getCatalogueSnapshot(): Promise<CatalogueSnapshot> {
    const key = baseUrl();
    const hit = catalogueCache.get(key);
    if (hit && Date.now() - hit.fetchedAt < shopConfig.solution.cacheTtlMs) return hit;
    const pending = catalogueInflight.get(key);
    if (pending) return pending;
    const build = (async (): Promise<CatalogueSnapshot> => {
      try { const snap = await this.buildCatalogueSnapshot(); if (!snap.unavailable) catalogueCache.set(key, snap); return snap; }
      finally { catalogueInflight.delete(key); }
    })();
    catalogueInflight.set(key, build);
    return build;
  },
  /**
   * V5.0 — the WHOLE catalogue for the product knowledge index sync
   * (ProductIndex module). Same build as the snapshot (paged list +
   * bounded detail enrichment) but with the caller's ceiling instead of
   * the solution snapshot's small cap, and never cached here — the index
   * sync owns its own cadence. `unavailable` keeps the V4.8 meaning: the
   * shop could not be reached, which is NOT an empty catalogue.
   */
  async fetchFullCatalogue(ceiling: number, shouldEnrich?: (p: ShopProduct) => boolean): Promise<CatalogueSnapshot> {
    // V5.1: `shouldEnrich` lets the index sync skip the detail request of products it already knows are unchanged.
    return this.buildCatalogueSnapshot(Math.max(1, ceiling), shouldEnrich);
  },
  async buildCatalogueSnapshot(cap: number = shopConfig.solution.catalogLimit, shouldEnrich?: (p: ShopProduct) => boolean): Promise<CatalogueSnapshot> {
    const pf = shopConfig.productFilters; const sol = shopConfig.solution;
    const fetchPage = async (status: string | undefined, page: number): Promise<{ products: ShopProduct[]; unavailable: boolean }> => {
      let path = fillPath(shopConfig.paths.productSearch, { query: "" });
      const add = (k: string, v: string | number) => { path += `${path.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(String(v))}`; };
      if (status) add(pf.statusParam, status);
      add(pf.limitParam, sol.pageSize);
      add(sol.pageParam, page);
      const r = await getResult(path);
      if (r.unavailable) return { products: [], unavailable: true };
      return { products: r.body ? asArray(r.body).filter(isCustomerVisible).map(normaliseProduct).filter(p => p.name) : [], unavailable: false };
    };
    const collect = async (status: string | undefined, cap: number): Promise<{ products: ShopProduct[]; unavailable: boolean }> => {
      const out: ShopProduct[] = []; let unavailable = false;
      for (let page = 1; out.length < cap; page++) {
        const r = await fetchPage(status, page);
        if (r.unavailable) { unavailable = page === 1; break; }
        out.push(...r.products);
        if (r.products.length < sol.pageSize) break;
      }
      return { products: out.slice(0, cap), unavailable };
    };
    const wanted = pf.status || "";
    const primary = await collect(wanted || undefined, cap);
    if (primary.unavailable && !primary.products.length) return { products: [], unavailable: true, fetchedAt: Date.now() };
    let products = primary.products;
    // Out-of-stock products still solve a problem (with a stock-alert
    // offer), so merge that status too when it is a separate shop status.
    if (wanted && pf.outOfStockStatus && pf.outOfStockStatus !== wanted && products.length < cap) {
      const oos = await collect(pf.outOfStockStatus, cap - products.length);
      const seenIds = new Set(products.map(p => p.id));
      products = [...products, ...oos.products.filter(p => !seenIds.has(p.id))];
    }
    // Detail enrichment (bounded, batched): full description + attributes
    // live only on detail payloads. A failed detail keeps the list data.
    const enrichOne = async (p: ShopProduct): Promise<void> => {
      if (shouldEnrich && !shouldEnrich(p)) return;
      if (p.description && p.attributes?.length) return;
      const detail = (p.slug ? await this.productBySlug(p.slug).catch(() => null) : null) || (p.id ? await this.productById(p.id).catch(() => null) : null);
      if (!detail) return;
      if (!p.description && detail.description) p.description = detail.description;
      if (!p.attributes?.length && detail.attributes?.length) p.attributes = detail.attributes;
      if (!p.shortDescription && detail.shortDescription) p.shortDescription = detail.shortDescription;
      if (!p.tags?.length && detail.tags?.length) p.tags = detail.tags;
      if (p.rating === undefined && detail.rating !== undefined) p.rating = detail.rating;
      if (p.reviewCount === undefined && detail.reviewCount !== undefined) p.reviewCount = detail.reviewCount;
    };
    for (let i = 0; i < products.length; i += sol.detailConcurrency) {
      await Promise.all(products.slice(i, i + sol.detailConcurrency).map(enrichOne));
    }
    return { products, unavailable: false, fetchedAt: Date.now() };
  },
  async productBySlug(slug: string): Promise<ShopProduct | null> { const j = await get(fillPath(shopConfig.paths.productBySlug, { slug })); const u = unwrap(j); return u ? normaliseProduct(u) : null; },
  async productById(id: string): Promise<ShopProduct | null> { const j = await get(fillPath(shopConfig.paths.productById, { id })); const u = unwrap(j); return u ? normaliseProduct(u) : null; },
  async listPath(path: string): Promise<any[]> { const j = await get(path); return j ? asArray(j) : []; },
  // V4.3: listCoupons() was REMOVED. The reference shop has no public
  // coupon list (GET /coupons is admin-only), so list-based validation
  // answered "invalid" to every real code. Use checkCouponEligibility /
  // checkCouponEligibilityGuest below instead.
  async listFlashSales(): Promise<ShopOffer[]> { return (await this.listPath(shopConfig.paths.flashSales)).map(o => normaliseOffer(o, "flash_sale")); },
  /** V4.6: flash sales classified against the clock — which are running
   *  now (and when they end) and which start next (and when). NOTE: the
   *  reference shop's PUBLIC list only exposes currently-active sales, so
   *  `upcoming` is populated only when a shop publishes scheduled sales
   *  through the same endpoint; callers must answer honestly either way. */
  async flashSaleSchedule(): Promise<FlashSaleSchedule> { return classifyFlashSales(await this.listFlashSales().catch(() => [])); },
  /** Related products for an anchor: same category/brand via list filters, pure selection on top. */
  async relatedProducts(anchor: ShopProduct, limit = 4): Promise<ShopProduct[]> {
    const safe = (f: Promise<ShopProduct[]>) => f.catch(() => [] as ShopProduct[]);
    const pools: ShopProduct[][] = [];
    if (anchor.category) pools.push(await safe(this.searchProducts("", { category: anchor.category })));
    if (anchor.brand) pools.push(await safe(this.searchProducts("", { brand: anchor.brand })));
    if (!pools.flat().length && anchor.name) pools.push(await safe(this.searchProducts(anchor.name.split(" ")[0])));
    return selectRelated(pools.flat(), anchor, limit);
  },
  async settings(): Promise<ShopSettingsLike> { const j = await get(shopConfig.paths.settings); const u = unwrap(j); return (u && typeof u === "object" && !Array.isArray(u)) ? u : {}; },
  async shippingQuote(area: "inside" | "outside", subtotal = 0): Promise<ShippingQuote> { return resolveShippingFee(await this.settings(), area, subtotal); },
  async returnPolicy(): Promise<string> { const s = await this.settings(); const t = s["return_policy_text"]; const days = s["return_accept_days"];
    return t ? String(t) : `Returns are accepted within ${days ?? 7} days of delivery for unused items in original packaging. Please contact support to start a return.`; },
  async trackShipment(trackingNumber: string): Promise<any | null> { return unwrap(await get(fillPath(shopConfig.paths.tracking, { trackingNumber }))); },
  /**
   * V2 verified order tracking. SAFETY RULE: this is only ever called with
   * a verification credential - the shop user's JWT (forwarded by the
   * widget) OR a phone number for the shop's verify endpoint. There is no
   * code path that fetches an order from an order number alone.
   */
  async trackOrder(orderNumber: string, verification: { shopJwt?: string; phone?: string }): Promise<any | null> {
    if (verification.shopJwt) {
      const j = await get(fillPath(shopConfig.paths.orderTracking, { orderNumber }), { authorization: verification.shopJwt });
      return unwrap(j);
    }
    // V3.1 (§1a): the phone path is only attempted when this shop actually
    // exposes a verify endpoint (SHOP_PHONE_VERIFICATION_ENABLED=true).
    // Otherwise return null WITHOUT calling a non-existent route - callers
    // surface the plain "phone verification isn't available, please log in"
    // message (see Verification.phoneVerificationUnavailable).
    if (verification.phone && shopConfig.phoneVerificationEnabled) {
      const j = await get(fillPath(shopConfig.paths.orderVerify, { orderNumber, phone: verification.phone }));
      return unwrap(j);
    }
    return null;
  },
  /**
   * V3 reorder source: the customer's previous order, VERIFIED only.
   * JWT -> the shop's my-orders list (latest order with items wins).
   * phone+orderNumber -> the same verified track path as order tracking.
   */
  async getPreviousOrder(verification: { shopJwt?: string; phone?: string; orderNumber?: string }): Promise<ShopOrder | null> {
    if (verification.shopJwt) {
      const j = await get(shopConfig.paths.myOrders, { authorization: verification.shopJwt });
      const orders = (j ? asArray(j) : []).map(normaliseOrder).filter(Boolean) as ShopOrder[];
      const latest = orders[0] || null;
      if (!latest) return null;
      // V3.1 (§4): the my-orders LIST shape carries no product names, so
      // re-fetch the latest order through the working track path (full
      // named items via getOrderById) instead of trusting the list shape.
      if (latest.orderNumber) {
        const full = await this.trackOrder(latest.orderNumber, { shopJwt: verification.shopJwt });
        const normalised = full ? normaliseOrder(full) : null;
        if (normalised && normalised.items.length) return normalised;
      }
      return latest;
    }
    if (verification.phone && verification.orderNumber && shopConfig.phoneVerificationEnabled) {
      const o = await this.trackOrder(verification.orderNumber, { phone: verification.phone });
      return o ? normaliseOrder(o) : null;
    }
    return null;
  },
  /**
   * V3 return creation against the shop. Only called when
   * RETURN_CREATE_ENABLED=true and the customer is verified with a shop JWT
   * (the shop's ReturnRequest module is a logged-in module). Returns the
   * shop's response (unwrapped) or null on any failure — callers then fall
   * back to recording the request locally for support follow-up.
   *
   * V3.1 (§3): the reference shop's contract is POST /return-requests/create
   * with multipart/form-data, a `data` field holding JSON
   * {orderId:number, reason:enum, items:[{orderItemId,quantity}], description?}.
   * Without a numeric orderId and orderItemId there is nothing valid to
   * send, so this returns null (local RET- fallback) instead of a bad POST.
   * If the shop licence lacks `returnSystem`, the shop rejects the call and
   * the same local fallback applies.
   */
  async createReturnRequest(payload: { orderNumber: string; item: string; reason: string; phone?: string; orderId?: number; orderItemId?: number; quantity?: number; items?: { orderItemId: number; quantity: number }[]; exchangeVariant?: string }, shopJwt: string): Promise<any | null> {
    const items = payload.items?.length ? payload.items
      : payload.orderItemId !== undefined ? [{ orderItemId: payload.orderItemId, quantity: payload.quantity ?? 1 }] : [];
    if (!payload.orderId || !items.length || items.some(i => !Number.isFinite(i.orderItemId))) return null;
    const data = { orderId: payload.orderId, reason: mapReturnReason(payload.reason), items,
      description: `${payload.exchangeVariant ? "EXCHANGE" : "Return"} requested via chatbot for "${payload.item}" (order ${payload.orderNumber}). Customer reason: ${payload.reason}${payload.exchangeVariant ? `. Requested replacement variant: ${payload.exchangeVariant}` : ""}` };
    const form = new FormData();
    form.append("data", JSON.stringify(data));
    const j = await postForm(shopConfig.paths.returnCreate, form, { authorization: shopJwt });
    return unwrap(j);
  },
  /**
   * V4 reviews: real customer reviews for one product. Reference shop:
   * GET /reviews/product/{id} → { total, ratingBreakdown: {1..5},
   * reviews: [{rating, title, body, isVerified, user:{accountInfo}}],
   * averageRating?, reviewCount? } (APPROVED reviews only, public).
   * Returns null when the shop has no reviews endpoint / it fails.
   */
  async getProductReviews(product: ShopProduct): Promise<ShopReviewSummary | null> {
    const j = await get(fillPath(shopConfig.paths.reviews, { id: product.id }));
    if (!j) return null;
    return normaliseReviews(j, product.id);
  },
  /**
   * V4 cart add (logged-in ONLY — the shop cart is per-user and JWT-gated;
   * there is deliberately no guest path here). Reference shop contract:
   * POST /cart/addItems, multipart/form-data with a `data` JSON field
   * {productId:number, variantId:number, quantity} — the same form pattern
   * as return creation. Returns the shop response or null on failure.
   */
  async addToCart(shopJwt: string, input: { productId: number; variantId: number; quantity: number }): Promise<any | null> {
    if (!shopJwt || !Number.isFinite(input.productId) || !Number.isFinite(input.variantId)) return null;
    const form = new FormData();
    form.append("data", JSON.stringify({ productId: input.productId, variantId: input.variantId, quantity: Math.max(1, input.quantity || 1) }));
    const j = await postForm(shopConfig.paths.cartAdd, form, { authorization: shopJwt });
    return unwrap(j);
  },
  /**
   * V4.3 coupon eligibility — logged-in. GET the eligibility path with the
   * RAW shop JWT (see the auth rule at the top of this file). The shop
   * requires a non-empty cart (400 otherwise), answers 404 for an unknown
   * code and 400 for inactive/expired ones. Returns null ONLY on transport
   * failure — callers must then say the code could not be checked, never
   * that it is invalid.
   */
  async checkCouponEligibility(code: string, shopJwt: string): Promise<CouponEligibilityResult | null> {
    if (!shopJwt || !String(code || "").trim()) return null;
    const r = await getWithStatus(fillPath(shopConfig.paths.couponEligibility, { code: String(code).trim() }), { authorization: shopJwt });
    return r ? normaliseCouponEligibility(r.status, r.body) : null;
  },
  /**
   * V4.3 coupon eligibility — guest. POST the guest eligibility path with
   * the cart items the guest is buying: {items:[{productId:number,
   * variantId:number, quantity}]}. Same null rule as above.
   */
  async checkCouponEligibilityGuest(code: string, items: { productId: number; variantId: number; quantity: number }[]): Promise<CouponEligibilityResult | null> {
    const clean = (Array.isArray(items) ? items : []).filter(i => Number.isFinite(i?.productId) && Number.isFinite(i?.variantId))
      .map(i => ({ productId: Number(i.productId), variantId: Number(i.variantId), quantity: Math.max(1, Number(i.quantity) || 1) }));
    if (!String(code || "").trim() || !clean.length) return null;
    const r = await postJsonWithStatus(fillPath(shopConfig.paths.couponGuestEligibility, { code: String(code).trim() }), { items: clean });
    return r ? normaliseCouponEligibility(r.status, r.body) : null;
  },
  /** V4: the logged-in user's cart, normalised for totals display. */
  async getCart(shopJwt: string): Promise<ShopCart | null> {
    if (!shopJwt) return null;
    const j = await get(shopConfig.paths.cartGet, { authorization: shopJwt });
    if (!j) return null;
    return normaliseCart(j);
  },
  /**
   * V4 guest order placement (Messenger ordering + gift ordering).
   * Reference shop: POST /guest-checkout/place, multipart `data` JSON
   * matching GuestOrderPayload (address flattened to the shop's address
   * object). Gift fields ride along ONLY when the caller sets them — the
   * shop ignores them unless the gift patch (shop-patch/gift/) is applied,
   * and callers must gate on the resolved `chatbot_gift_order_enabled`
   * setting (V4.3; formerly the SHOP_GIFT_ORDER_ENABLED .env flag) first.
   * Returns the shop response (order) or null on any failure.
   */
  async placeGuestOrder(payload: GuestOrderPayload): Promise<any | null> {
    const data: Record<string, unknown> = {
      firstName: payload.firstName, lastName: payload.lastName || "", phone: payload.phone,
      ...(payload.email ? { email: payload.email } : {}),
      address: { fullName: payload.address.fullName, phone: payload.address.phone, road_building_house: payload.address.roadLine, city_district: payload.address.city },
      items: payload.items, couponCode: payload.couponCode, paymentMethod: payload.paymentMethod || "CASH_ON_DELIVERY",
      ...(payload.gift ? { giftWrap: payload.gift.wrapTier, giftMessage: payload.gift.message || "", giftRecipientName: payload.gift.recipientName || "", giftHidePrice: payload.gift.hidePrice !== false } : {}),
    };
    const form = new FormData();
    form.append("data", JSON.stringify(data));
    const j = await postForm(shopConfig.paths.guestOrder, form);
    return unwrap(j);
  },
};
/** V4: normalise a shop reviews payload. Pure + testable. Counts come from
 *  the reviews themselves when the payload's own totals are absent, so a
 *  differently-shaped shop still yields an honest summary. */
export const normaliseReviews = (raw: any, productId: string): ShopReviewSummary => {
  const u = unwrap(raw);
  const list: any[] = Array.isArray(u?.reviews) ? u.reviews : Array.isArray(u) ? u : [];
  const reviews: ShopReview[] = list.map((r: any) => ({
    rating: Math.min(5, Math.max(1, Number(r?.rating) || 0)),
    title: r?.title ? String(r.title) : undefined,
    body: r?.body ? String(r.body) : r?.comment ? String(r.comment) : r?.review ? String(r.review) : undefined,
    verified: r?.isVerified !== undefined ? !!r.isVerified : r?.verified !== undefined ? !!r.verified : undefined,
    createdAt: r?.createdAt ? String(r.createdAt) : undefined,
    author: nameOf(r?.user?.accountInfo ? { name: [r.user.accountInfo.firstName, r.user.accountInfo.lastName].filter(Boolean).join(" ") } : r?.user ?? r?.author),
  })).filter(r => r.rating >= 1);
  const breakdown: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const rawBreak = u?.ratingBreakdown ?? u?.breakdown;
  if (rawBreak && typeof rawBreak === "object") for (const k of [1, 2, 3, 4, 5]) breakdown[k] = Number(rawBreak[k] ?? rawBreak[String(k)] ?? 0) || 0;
  else for (const r of reviews) breakdown[r.rating] = (breakdown[r.rating] || 0) + 1;
  const counted = Object.values(breakdown).reduce((a, b) => a + b, 0);
  const count = Number(u?.reviewCount ?? u?.total ?? NaN) || counted || reviews.length;
  const weighted = [1, 2, 3, 4, 5].reduce((a, k) => a + k * (breakdown[k] || 0), 0);
  const average = Number(u?.averageRating ?? u?.average ?? NaN) || (counted ? Math.round((weighted / counted) * 10) / 10 : reviews.length ? Math.round((reviews.reduce((a, r) => a + r.rating, 0) / reviews.length) * 10) / 10 : undefined);
  return { productId, count, average, breakdown, reviews };
};
/** V4: normalise a shop cart payload. Pure + testable. */
export const normaliseCart = (raw: any): ShopCart => {
  const u = unwrap(raw);
  const rawItems: any[] = Array.isArray(u?.items) ? u.items : Array.isArray(u?.cartItems) ? u.cartItems : [];
  const items = rawItems.map((it: any) => {
    const prod = it?.product && typeof it.product === "object" ? it.product : it;
    const np = normaliseProduct(prod);
    return { name: np.name || String(it?.name || "Item"), quantity: Number(it?.quantity ?? it?.qty ?? 1) || 1,
      price: it?.price !== undefined ? Number(it.price) : it?.variant?.price !== undefined ? Number(it.variant.price) : np.price,
      variantId: Number.isFinite(Number(it?.variantId ?? it?.variant?.id)) ? Number(it?.variantId ?? it?.variant?.id) : undefined };
  });
  const computed = items.reduce((a, i) => a + (i.price || 0) * i.quantity, 0);
  return { items, subtotal: u?.subtotal !== undefined ? Number(u.subtotal) : computed || undefined,
    total: u?.total !== undefined ? Number(u.total) : u?.grandTotal !== undefined ? Number(u.grandTotal) : undefined, raw: u };
};
