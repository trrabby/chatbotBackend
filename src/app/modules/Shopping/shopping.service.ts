import { config } from "../../../config";
import { shopConfig } from "../../../config/shop.config";
import { LicenseService } from "../License/license.service";
import { Lang, txt } from "../Language/language";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { ShopProduct } from "../ShopConnector/shopconnector.types";
import { cartLineTotal } from "./shopping";

/**
 * V4 shopping in chat: add-to-cart + coupons against the shop.
 * SAFETY RULES: a cart is only ever held for a logged-in shop customer
 * (shop JWT) — guests never get a fake cart — and when the shop has no
 * cart actions enabled the bot degrades to a plain product-page link.
 */

export interface ShoppingResult {
  ok: boolean;
  reply: string;
  cart?: {
    lines: { name: string; quantity: number; price?: number }[];
    subtotal: number;
    discount: number;
    shippingFee: number;
    grandTotal: number;
    checkoutUrl?: string;
  };
}

/** Coupon code applied per chat session, key `${clientKey}:${sessionId}`. */
export const sessionCoupons = new Map<string, string>();
/** V4.3: the shop's eligibility result for the applied coupon, stored at
 *  apply time (discount = the shop's own totalDiscount). Cart totals in
 *  addToCart read THIS — there is no coupon list to re-estimate from. */
export const sessionCouponResults = new Map<string, { code: string; discount: number; message?: string }>();

interface ShopVariantLike { id?: number; label: string; price?: number; comparePrice?: number; stock?: number; sku?: string }
type ProductLike = ShopProduct & { numericId?: number; variants?: ShopVariantLike[] };

const money = (n: number) => `${n} ${config.currency}`;
const productUrl = (p: ShopProduct): string | undefined => {
  if (!shopConfig.storefrontUrl) return undefined;
  const slug = p.slug || p.id;
  return slug ? `${shopConfig.storefrontUrl}/products/${slug}` : undefined;
};
const linkLine = (lang: Lang, p: ShopProduct | null): string => {
  const url = p ? productUrl(p) : undefined;
  return url ? `\n${txt(lang, "Product page", "পণ্যের পেজ")}: ${url}` : "";
};

/** Resolve a product reference: by id, then by slug, then by search. */
async function resolveProduct(productRef: string): Promise<ProductLike | null> {
  const ref = String(productRef || "").trim();
  if (!ref) return null;
  try { const byId = await ShopConnectorService.productById(ref); if (byId) return byId as ProductLike; } catch { /* degrade to next lookup */ }
  try { const bySlug = await ShopConnectorService.productBySlug(ref); if (bySlug) return bySlug as ProductLike; } catch { /* degrade to search */ }
  try { const found = await ShopConnectorService.searchProducts(ref); if (found && found[0]) return found[0] as ProductLike; } catch { /* not found */ }
  return null;
}

export const ShoppingService = {
  checkoutUrl(): string | undefined {
    return shopConfig.storefrontUrl
      ? shopConfig.storefrontUrl + (process.env.SHOP_CHECKOUT_PATH || "/checkout")
      : undefined;
  },

  async addToCart(clientKey: string, input: { sessionId?: string; shopJwt?: string; productRef: string; variantId?: number; quantity?: number; area?: "inside" | "outside"; language: Lang }): Promise<ShoppingResult> {
    const lang = input.language;
    const gate = await LicenseService.isFeatureEnabled(clientKey, "chatbotShopping");
    if (!gate.enabled) return { ok: false, reply: txt(lang,
      "Shopping in chat is not enabled for this shop.",
      "এই শপে চ্যাটে কেনাকাটা চালু নেই।") };

    const product = await resolveProduct(input.productRef);

    // Degrade: this shop exposes no cart actions — link to the product page.
    if (!shopConfig.cartActionsEnabled) return { ok: false, reply: txt(lang,
      `Direct add-to-cart isn't available for this shop yet, so I can't add items from chat.${product ? ` You can order "${product.name}" from its product page.` : ""}${linkLine(lang, product)}`,
      `এই শপে এখনো সরাসরি কার্টে যোগ করা যায় না, তাই চ্যাট থেকে পণ্য যোগ করতে পারছি না।${product ? ` "${product.name}" পণ্যের পেজ থেকে অর্ডার করতে পারেন।` : ""}${linkLine(lang, product)}`) };

    // Guests can't hold a cart — never fake one.
    if (!input.shopJwt) return { ok: false, reply: txt(lang,
      `Please log in to the shop first — guests can't hold a cart. You can still order from the product page.${linkLine(lang, product)}`,
      `দয়া করে আগে শপে লগইন করুন — অতিথিদের জন্য কার্ট রাখা যায় না। তবে পণ্যের পেজ থেকে অর্ডার করতে পারবেন।${linkLine(lang, product)}`) };

    if (!product) return { ok: false, reply: txt(lang,
      "I couldn't find that product in this shop. Please check the name or link and try again.",
      "এই শপে পণ্যটি খুঁজে পাইনি। নাম বা লিংক মিলিয়ে আবার চেষ্টা করুন।") };

    const variants: ShopVariantLike[] = Array.isArray(product.variants) ? product.variants : [];
    const variant = variants.find(v => v.id !== undefined && v.id === input.variantId)
      || variants.find(v => (v.stock ?? 0) > 0)
      || variants[0];
    const productId = product.numericId;
    if (typeof productId !== "number" || !Number.isFinite(productId) || !variant || typeof variant.id !== "number" || !Number.isFinite(variant.id)) {
      return { ok: false, reply: txt(lang,
        `I found "${product.name}", but I can't add this exact item to the cart from chat. You can pick the variant and order from its product page.${linkLine(lang, product)}`,
        `"${product.name}" পেয়েছি, কিন্তু এই পণ্যটি চ্যাট থেকে কার্টে যোগ করা যাচ্ছে না। পণ্যের পেজ থেকে ভ্যারিয়েন্ট বেছে অর্ডার করতে পারেন।${linkLine(lang, product)}`) };
    }

    const quantity = input.quantity && input.quantity > 0 ? Math.floor(input.quantity) : 1;
    let added: any = null;
    try { added = await (ShopConnectorService as any).addToCart(input.shopJwt, { productId, variantId: variant.id, quantity }); } catch { added = null; }
    if (!added) return { ok: false, reply: txt(lang,
      `I couldn't add "${product.name}" to your cart just now. You can add it from its product page instead.${linkLine(lang, product)}`,
      `"${product.name}" এখন কার্টে যোগ করতে পারিনি। পণ্যের পেজ থেকে যোগ করতে পারেন।${linkLine(lang, product)}`) };

    let cart: any = null;
    try { cart = await (ShopConnectorService as any).getCart(input.shopJwt); } catch { cart = null; }
    const lines: { name: string; quantity: number; price?: number }[] = Array.isArray(cart?.items) && cart.items.length
      ? cart.items.map((i: any) => ({ name: String(i?.name || "Item"), quantity: Number(i?.quantity ?? 1) || 1, price: i?.price !== undefined && i?.price !== null ? Number(i.price) : undefined }))
      : [{ name: product.name, quantity, price: variant.price }];
    const fallbackSubtotal = variant.price !== undefined ? variant.price * quantity : cartLineTotal(lines);
    const subtotal = typeof cart?.subtotal === "number" && Number.isFinite(cart.subtotal) ? cart.subtotal
      : typeof cart?.total === "number" && Number.isFinite(cart.total) ? cart.total
      : (lines.some(l => l.price !== undefined) ? cartLineTotal(lines) : fallbackSubtotal);

    // Session coupon, if one was applied earlier in this chat. V4.3: the
    // discount is the shop's eligibility result stored when the coupon was
    // applied (its totalDiscount against the cart at that moment, capped
    // at the current subtotal) — no coupon list exists to re-check.
    let discount = 0; let discountDescription = "";
    const appliedCoupon = input.sessionId ? sessionCouponResults.get(`${clientKey}:${input.sessionId}`) : undefined;
    if (appliedCoupon && appliedCoupon.discount > 0) {
      discount = Math.min(appliedCoupon.discount, subtotal);
      discountDescription = `coupon ${appliedCoupon.code}`;
    }

    const area = input.area || "inside";
    let shippingFee = 0; let eta: string | undefined;
    try { const quote = await ShopConnectorService.shippingQuote(area, subtotal - discount); shippingFee = quote.fee; eta = quote.eta; } catch { /* keep 0 */ }
    const grandTotal = Math.max(0, subtotal - discount + shippingFee);
    const checkoutUrl = this.checkoutUrl();

    const linesText = lines.map(l => `- ${l.name} x${l.quantity}${l.price !== undefined ? ` — ${money(l.price * l.quantity)}` : ""}`).join("\n");
    const en = [
      `Added "${product.name}" x${quantity} to your cart.`,
      `Your cart:\n${linesText}`,
      `Subtotal: ${money(subtotal)}`,
      ...(discount > 0 ? [`Discount${discountDescription ? ` (${discountDescription})` : ""}: -${money(discount)}`] : []),
      `Delivery estimate: ${money(shippingFee)}${eta ? ` (${eta})` : ""}`,
      `Grand total: ${money(grandTotal)}`,
      ...(checkoutUrl ? [`Checkout: ${checkoutUrl}`] : []),
    ].join("\n");
    const bn = [
      `"${product.name}" x${quantity} আপনার কার্টে যোগ করা হয়েছে।`,
      `আপনার কার্ট:\n${linesText}`,
      `সাবটোটাল: ${money(subtotal)}`,
      ...(discount > 0 ? [`ছাড়${discountDescription ? ` (${discountDescription})` : ""}: -${money(discount)}`] : []),
      `ডেলিভারি আনুমানিক: ${money(shippingFee)}${eta ? ` (${eta})` : ""}`,
      `সর্বমোট: ${money(grandTotal)}`,
      ...(checkoutUrl ? [`চেকআউট: ${checkoutUrl}`] : []),
    ].join("\n");
    return { ok: true, reply: txt(lang, en, bn), cart: { lines, subtotal, discount, shippingFee, grandTotal, checkoutUrl } };
  },

  /**
   * V4.3: coupon validation goes through the shop's per-code ELIGIBILITY
   * endpoints — the shop has no public coupon list (GET /coupons is
   * admin-only), so the old list-matching path called every real code
   * invalid. Logged-in: eligibility with the raw JWT (the shop requires a
   * non-empty cart). Guest: the guest eligibility endpoint with the cart
   * items; with no items there is nothing to check against, so the bot
   * says exactly that — it NEVER calls a code invalid without a check.
   */
  async applyCoupon(clientKey: string, input: { sessionId?: string; code: string; subtotal?: number; shopJwt?: string; cartItems?: { productId: number; variantId: number; quantity: number }[]; language: Lang }): Promise<ShoppingResult> {
    const lang = input.language;
    const gate = await LicenseService.isFeatureEnabled(clientKey, "chatbotShopping");
    if (!gate.enabled) return { ok: false, reply: txt(lang,
      "Shopping in chat is not enabled for this shop.",
      "এই শপে চ্যাটে কেনাকাটা চালু নেই।") };

    const code = String(input.code || "").trim();
    if (!code) return { ok: false, reply: txt(lang,
      "Tell me the coupon code and I'll check it with the shop.",
      "কুপন কোডটি বলুন, আমি শপে যাচাই করে দিচ্ছি।") };

    const unreachable = (): ShoppingResult => ({ ok: false, reply: txt(lang,
      `I couldn't reach the shop to check "${code}" just now — please try again in a moment. I won't guess whether a code is valid.`,
      `"${code}" এখন শপে যাচাই করতে পারিনি — একটু পরে আবার চেষ্টা করুন। যাচাই ছাড়া কোড বৈধ কি না আমি অনুমান করব না।`) });

    let res: { eligible: boolean; message: string; discount: number } | null = null;
    if (input.shopJwt) {
      // The shop 400s eligibility on an empty cart — say that plainly
      // instead of relaying a confusing failure.
      try {
        const cart = await (ShopConnectorService as any).getCart(input.shopJwt);
        if (cart && Array.isArray(cart.items) && cart.items.length === 0) return { ok: false, reply: txt(lang,
          `Your cart is empty, so I can't check "${code}" yet — the shop validates a code against what's in your cart. Add something first, then send the code again (or log in at checkout and apply it there).`,
          `আপনার কার্ট খালি, তাই "${code}" এখন যাচাই করা যাচ্ছে না — শপ কার্টের পণ্যের বিপরীতে কোড যাচাই করে। আগে কিছু যোগ করুন, তারপর কোডটি আবার পাঠান।`) };
      } catch { /* cart read is best-effort; the eligibility call decides */ }
      try { res = await ShopConnectorService.checkCouponEligibility(code, input.shopJwt); } catch { res = null; }
    } else {
      const items = Array.isArray(input.cartItems) ? input.cartItems : [];
      if (!items.length) return { ok: false, reply: txt(lang,
        `I can check "${code}" once there's something in your cart — add an item first, or log in and I'll check it against your shop cart. I can't confirm a code without checking it with the shop.`,
        `"${code}" যাচাই করতে কার্টে কিছু থাকতে হবে — আগে একটি পণ্য যোগ করুন, অথবা লগইন করুন, আমি আপনার শপ কার্টের বিপরীতে যাচাই করে দেব। শপে যাচাই ছাড়া কোড নিশ্চিত করা যায় না।`) };
      try { res = await ShopConnectorService.checkCouponEligibilityGuest(code, items); } catch { res = null; }
    }
    if (!res) return unreachable();
    if (!res.eligible) return { ok: false, reply: txt(lang,
      res.message ? `The shop says: ${res.message}` : `The coupon code "${code}" isn't valid for this shop. Please check the code and try again.`,
      res.message ? `শপ বলছে: ${res.message}` : `"${code}" কুপন কোডটি এই শপের জন্য বৈধ নয়। কোডটি মিলিয়ে আবার চেষ্টা করুন।`) };

    if (input.sessionId) {
      const key = `${clientKey}:${input.sessionId}`;
      sessionCoupons.set(key, code);
      sessionCouponResults.set(key, { code, discount: res.discount, message: res.message || undefined });
    }
    const amountText = res.discount > 0 ? txt(lang, ` That saves you ${money(res.discount)}.`, ` এতে আপনার সাশ্রয় ${money(res.discount)}।`) : "";
    const shopText = res.message ? txt(lang, ` ${res.message}`, ` ${res.message}`) : "";
    return { ok: true, reply: txt(lang,
      `Coupon "${code}" applied.${shopText}${amountText} The shop counts the discount in your cart total at checkout.`,
      `"${code}" কুপন প্রয়োগ করা হয়েছে।${shopText}${amountText} চেকআউটে শপ আপনার কার্টের মোটে ছাড়টি হিসাব করবে।`) };
  },
};
