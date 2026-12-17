/** V4: a product variant as the shop exposes it. `id` is the shop's numeric
 *  variant row id when the payload carries one — cart/order APIs need it. */
export interface ShopVariant { id?: number; label: string; price?: number; comparePrice?: number; stock?: number; sku?: string; }
export interface ShopProduct { id: string; slug?: string; name: string; image?: string; price?: number; comparePrice?: number; stock?: number; sku?: string; url?: string; category?: string; brand?: string;
  /** V4.6: the shop's product description (detail payloads carry it; list
   *  payloads may not). Used by the product-details answer — never invented. */
  description?: string;
  /** V4: the shop's numeric product row id (when the payload's `id` is a
   *  number distinct from the publicId) — cart/order APIs need numbers. */
  numericId?: number; variants?: ShopVariant[];
  /** V4.8: the shop's own status (ACTIVE / OUT_OF_STOCK / …) when the payload carries one. */
  status?: string;
  /** V4.8: set when a flash sale is running for this product — `price` is then the flash price
   *  (the shop's stored salePrice, the same figure its cart charges) and `comparePrice` the regular one. */
  flashSale?: { title?: string; endsAt?: string };
  /** V4.8: highest active-variant price when variants are priced differently (price = default variant). */
  priceMax?: number;
  /** V5.1: cheap list-level fingerprint stored with the index evidence — lets a sync skip the detail fetch of unchanged products. */
  indexFingerprint?: string;
  /** V4.9: the shop's short description (list payloads carry it; before
   *  V4.9 the normaliser dropped it, so the AI never saw it). */
  shortDescription?: string;
  /** V4.9: the shop's product tags, verbatim (list payloads carry them). */
  tags?: string[];
  /** V4.9: product attributes/specifications as name:value pairs. The
   *  reference shop returns these ONLY on detail payloads
   *  (product_attributes rows), never on the list — the catalogue
   *  snapshot fetches details to fill them in. */
  attributes?: { name: string; value: string }[];
  /** V4.9: the shop's own average rating + review count (list payloads
   *  carry both; used as a trust signal in detail/solution answers). */
  rating?: number; reviewCount?: number; }
/** V4: one real customer review, normalised. Text is the customer's own. */
export interface ShopReview { rating: number; title?: string; body?: string; verified?: boolean; createdAt?: string; author?: string; }
export interface ShopReviewSummary { productId: string; count: number; average?: number; breakdown: Record<number, number>; reviews: ShopReview[]; }
/** V4: normalised shop cart (logged-in user's cart). */
export interface ShopCart { items: { name: string; quantity: number; price?: number; variantId?: number }[]; subtotal?: number; total?: number; raw?: unknown; }
/** V4: guest-order payload (Messenger ordering + gift ordering). Mirrors the
 *  reference shop's GuestCheckOut schema; other shops map via config paths. */
export interface GuestOrderPayload { firstName: string; lastName?: string; phone: string; email?: string;
  address: { fullName: string; phone: string; roadLine: string; city: string };
  items: { productId: number; variantId: number; quantity: number }[];
  couponCode?: string; paymentMethod?: string;
  gift?: { wrapTier: "standard" | "premium"; message?: string; recipientName?: string; hidePrice?: boolean }; }
export interface ShippingQuote { area: "inside" | "outside"; fee: number; eta?: string; freeShipping: boolean; codExtra?: number; }
export interface SourceLink { title: string; url: string; snippet?: string; }
export interface ShopOffer { kind: "coupon" | "flash_sale"; title: string; code?: string; description?: string; discount?: string; validFrom?: string; validUntil?: string; raw?: unknown;
  /** V4.6: the shop's own sale status (ACTIVE / SCHEDULED / DRAFT …) when
   *  the payload carries one — flash-sale schedule classification uses it
   *  together with validFrom/validUntil (the shop's startsAt/endsAt). */
  status?: string; }

export interface ShopOrderItem { productId?: string; slug?: string; name: string; quantity: number; price?: number; image?: string; url?: string; /** V3.1 (§3): the shop OrderItem row's numeric id - required to create a return in the shop. */ orderItemId?: number; }
export interface ShopOrder { orderNumber: string; status?: string; total?: number; items: ShopOrderItem[]; raw?: unknown; /** V3.1 (§3): the shop Order row's numeric id - required by POST /return-requests/create. */ id?: number; }
