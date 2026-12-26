/**
 * Phase 5 order/photo parity: the Messenger order state machine
 * (product → name → phone → address → confirm) shared by the per-client
 * Facebook and WhatsApp channels, mirroring the legacy env-Facebook flow
 * in Facebook/facebook.service.ts. Channel differences live in the
 * adapter (sendText / sendProducts); the flow, honesty rules and lead
 * fallback are identical:
 *  - a REAL guest order is placed only when MESSENGER_ORDER_ENABLED=true
 *    AND the product carries the numeric shop ids the order API needs;
 *  - otherwise a lead is recorded and the customer is told the team will
 *    call to confirm — an order number is never faked.
 * Shop calls run inside the client's shop context (its own shopApiBaseUrl)
 * so a per-client Page/number orders from that client's shop, not the
 * env single shop. Licence keys: none.
 */
import { config } from "../../../config";
import { prisma } from "../../../shared/prisma";
import { detectLanguage, Lang, txt } from "../Language/language";
import { LeadsService } from "../Leads/leads.service";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { shopContext } from "../ShopConnector/shopcontext";
import { ShopProduct } from "../ShopConnector/shopconnector.types";
import { parsePhone } from "../Verification/verification";

export interface OrderChannelAdapter {
  /** "messenger" | "whatsapp" — stored on the lead. */
  channel: string;
  sendText: (text: string, quickLabels?: string[]) => Promise<unknown>;
  sendProducts?: (products: ShopProduct[]) => Promise<unknown>;
}

type OrderStep = "product" | "name" | "phone" | "address" | "confirm";
interface OrderFlow {
  step: OrderStep;
  productRef?: string;
  product?: ShopProduct;
  variantId?: number;
  variantLabel?: string;
  name?: string;
  phone?: string;
  address?: string;
  lang: Lang;
  updatedAt: number;
}

const flows = new Map<string, OrderFlow>();
const lastProducts = new Map<string, ShopProduct[]>();
const keyOf = (clientKey: string, channel: string, senderId: string) =>
  `${clientKey}:${channel}:${senderId}`;

export function rememberChannelProducts(
  clientKey: string, channel: string, senderId: string, products: ShopProduct[],
): void {
  if (products?.length) lastProducts.set(keyOf(clientKey, channel, senderId), products);
}
export const __resetOrderFlows = (): void => { flows.clear(); lastProducts.clear(); };

const money = (n?: number) => (n === undefined ? "" : `${n} ${config.currency}`);
const isCancel = (text?: string) => !!text && /^(cancel|stop|বাদ|বাতিল)/i.test(text.trim());
const isConfirm = (text?: string) => !!text && /^(confirm|confirm order|yes|ok|হ্যাঁ|নিশ্চিত)/i.test(text.trim());

function chooseVariant(product: ShopProduct): { id?: number; label?: string } {
  const variants = ((product as any).variants as any[] | undefined) || [];
  if (!variants.length) return {};
  const pick = variants.find((v) => v && (v.stock === undefined || Number(v.stock) > 0)) || variants[0];
  const id = pick?.id !== undefined && pick?.id !== null && Number.isFinite(Number(pick.id)) ? Number(pick.id) : undefined;
  return { id, label: pick?.label ? String(pick.label) : undefined };
}

/** Run fn inside the client's own shop context when it has one. */
async function withClientShop<T>(clientKey: string, fn: () => Promise<T>): Promise<T> {
  const row: any = await (prisma as any).clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  const baseUrl = row?.shopApiBaseUrl ? String(row.shopApiBaseUrl) : undefined;
  return baseUrl ? shopContext.run({ baseUrl, shopName: row?.shopName || undefined }, fn) : fn();
}

function orderSummary(flow: OrderFlow): string {
  const p = flow.product;
  return txt(flow.lang,
    `Please confirm your order:\n• Product: ${p?.name || "-"}${flow.variantLabel ? ` (${flow.variantLabel})` : ""}${p?.price !== undefined ? ` — ${money(p.price)}` : ""}\n• Name: ${flow.name || "-"}\n• Phone: ${flow.phone || "-"}\n• Address: ${flow.address || "-"}\nDelivery charge will be confirmed by the shop. Tap "Confirm order" to place it.`,
    `আপনার অর্ডারটি নিশ্চিত করুন:\n• পণ্য: ${p?.name || "-"}${flow.variantLabel ? ` (${flow.variantLabel})` : ""}${p?.price !== undefined ? ` — ${money(p.price)}` : ""}\n• নাম: ${flow.name || "-"}\n• ফোন: ${flow.phone || "-"}\n• ঠিকানা: ${flow.address || "-"}\nডেলিভারি চার্জ শপ নিশ্চিত করবে। অর্ডার করতে "Confirm order" চাপুন।`);
}

async function confirmOrder(
  clientKey: string, adapter: OrderChannelAdapter, flow: OrderFlow,
): Promise<void> {
  const lang = flow.lang;
  const product: any = flow.product || {};
  const numericId = product.numericId !== undefined && product.numericId !== null && Number.isFinite(Number(product.numericId))
    ? Number(product.numericId) : undefined;
  const variants: any[] = Array.isArray(product.variants) ? product.variants : [];
  const variantOk = !variants.length || flow.variantId !== undefined;

  let orderRef: string | undefined;
  if (process.env.MESSENGER_ORDER_ENABLED === "true" && numericId !== undefined && variantOk) {
    try {
      const res: any = await withClientShop(clientKey, () => ShopConnectorService.placeGuestOrder({
        firstName: flow.name || "", phone: flow.phone || "",
        address: { fullName: flow.name || "", phone: flow.phone || "", roadLine: flow.address || "", city: "" },
        items: [{ productId: numericId, variantId: flow.variantId, quantity: 1 }],
      } as any));
      const u = res?.data?.data ?? res?.data ?? res;
      const ref = u?.orderNumber ?? u?.orderNo ?? u?.id;
      if (ref !== undefined && ref !== null && String(ref).length) orderRef = String(ref);
    } catch { orderRef = undefined; }
  }

  try {
    await LeadsService.upsertLead(clientKey, {
      channel: adapter.channel === "whatsapp" ? "whatsapp" : "messenger",
      name: flow.name, phone: flow.phone,
      productInterest: flow.product?.name,
      source: `${adapter.channel}_order`,
      ...(orderRef ? { linkedOrderRef: orderRef } : {}),
      optIn: true,
      context: { interest: flow.product?.name,
        channel: adapter.channel === "whatsapp" ? "whatsapp" : "messenger",
        source: `${adapter.channel}_order` },
    } as any);
  } catch { /* a lead-write failure must not lose the customer's answer */ }

  if (orderRef) {
    await adapter.sendText(txt(lang,
      `Your order is placed! Order reference: ${orderRef}. The shop will call ${flow.phone || "you"} to confirm delivery. Thank you for shopping with us.`,
      `আপনার অর্ডার সম্পন্ন হয়েছে! অর্ডার রেফারেন্স: ${orderRef}। ডেলিভারি নিশ্চিত করতে শপ ${flow.phone || "আপনাকে"} নম্বরে কল করবে। আমাদের সাথে কেনাকাটার জন্য ধন্যবাদ।`));
  } else {
    await adapter.sendText(txt(lang,
      `Thanks, ${flow.name || "friend"}! I've noted your order request for ${flow.product?.name || "the product"}. Our team will call ${flow.phone || "you"} shortly to confirm the order and delivery charge — please keep your phone nearby.`,
      `ধন্যবাদ, ${flow.name || "বন্ধু"}! ${flow.product?.name || "পণ্যটির"} জন্য আপনার অর্ডার অনুরোধটি নোট করেছি। অর্ডার ও ডেলিভারি চার্জ নিশ্চিত করতে আমাদের টিম শীঘ্রই ${flow.phone || "আপনাকে"} নম্বরে কল করবে — ফোনটি কাছে রাখুন।`));
  }
}

/**
 * Handle one inbound message if it belongs to the order flow.
 * Returns true when handled (caller must not run the chat brain).
 */
export async function handleChannelOrderMessage(input: {
  clientKey: string; senderId: string; adapter: OrderChannelAdapter;
  text?: string; quickReplyPayload?: string; postbackPayload?: string;
}): Promise<boolean> {
  const { clientKey, senderId, adapter } = input;
  const key = keyOf(clientKey, adapter.channel, senderId);
  const text = (input.text || "").trim();
  const payload = input.quickReplyPayload || input.postbackPayload || "";
  const orderRef = input.postbackPayload?.startsWith("ORDER:")
    ? input.postbackPayload.slice("ORDER:".length) : undefined;
  const wantsOrder = !!orderRef
    || input.quickReplyPayload === "__order"
    || ((input.quickReplyPayload === "Order this" || text === "Order this")
      && (lastProducts.get(key) || []).length > 0);

  let flow = flows.get(key);
  if (flow && Date.now() - flow.updatedAt > 30 * 60_000) { flows.delete(key); flow = undefined; }
  if (!wantsOrder && !flow) return false;

  const langIn = detectLanguage(text || payload || "");
  if (orderRef || input.quickReplyPayload === "__order"
    || (!flow && (input.quickReplyPayload === "Order this" || text === "Order this"))) {
    flow = { step: "product", productRef: orderRef, lang: langIn, updatedAt: Date.now() };
    flows.set(key, flow);
  }
  if (!flow) return false;
  flow.updatedAt = Date.now();
  const lang = flow.lang;

  if (isCancel(text) || isCancel(payload)) {
    flows.delete(key);
    await adapter.sendText(txt(lang,
      "No problem — the order was cancelled. Ask me anything else, or browse products anytime.",
      "সমস্যা নেই — অর্ডারটি বাতিল করা হয়েছে। অন্য কিছু জানতে চাইলে বলুন, অথবা যেকোনো সময় পণ্য দেখুন।"));
    return true;
  }

  if (flow.step === "product") {
    const product = await withClientShop(clientKey, async () => {
      let found: ShopProduct | null = null;
      const ref = flow!.productRef
        || (text && text !== "Order this" ? undefined : (lastProducts.get(key) || [])[0]?.id);
      if (ref) {
        found = await ShopConnectorService.productById(String(ref)).catch(() => null);
        if (!found) {
          const results = await ShopConnectorService.searchProducts(String(ref)).catch(() => [] as ShopProduct[]);
          found = results[0] || null;
        }
      } else if (text && text !== "Order this") {
        const results = await ShopConnectorService.searchProducts(text).catch(() => [] as ShopProduct[]);
        found = results[0] || null;
        if (results.length) lastProducts.set(key, results);
      }
      return found;
    });
    if (!product) {
      flows.set(key, flow);
      await adapter.sendText(txt(lang,
        "Which product would you like to order? Tell me its name and I'll set it up.",
        "কোন পণ্যটি অর্ডার করতে চান? নামটি বলুন, আমি সাজিয়ে দিচ্ছি।"));
      return true;
    }
    flow.product = product;
    const v = chooseVariant(product);
    flow.variantId = v.id;
    flow.variantLabel = v.label;
    flow.step = "name";
    flows.set(key, flow);
    await adapter.sendText(txt(lang,
      `Great choice — ${product.name}${v.label ? ` (${v.label})` : ""}${product.price !== undefined ? ` — ${money(product.price)}` : ""}. What is your full name for the delivery?`,
      `দারুণ পছন্দ — ${product.name}${v.label ? ` (${v.label})` : ""}${product.price !== undefined ? ` — ${money(product.price)}` : ""}। ডেলিভারির জন্য আপনার পুরো নামটি বলুন।`));
    return true;
  }

  if (flow.step === "name") {
    if (text.length < 2) {
      await adapter.sendText(txt(lang, "Please tell me your full name for the delivery.", "ডেলিভারির জন্য আপনার পুরো নামটি বলুন।"));
      return true;
    }
    flow.name = text;
    flow.step = "phone";
    flows.set(key, flow);
    await adapter.sendText(txt(lang,
      `Thanks, ${flow.name}. What is your phone number? The delivery team will call this number.`,
      `ধন্যবাদ, ${flow.name}। আপনার ফোন নম্বরটি বলুন? ডেলিভারি টিম এই নম্বরে কল করবে।`));
    return true;
  }

  if (flow.step === "phone") {
    const phone = parsePhone(text);
    if (!phone) {
      await adapter.sendText(txt(lang,
        "That doesn't look like a valid phone number. Please send your mobile number, for example 01XXXXXXXXX.",
        "নম্বরটি সঠিক মনে হচ্ছে না। আপনার মোবাইল নম্বরটি পাঠান, যেমন 01XXXXXXXXX।"));
      return true;
    }
    flow.phone = phone;
    flow.step = "address";
    flows.set(key, flow);
    await adapter.sendText(txt(lang,
      "Got it. Now your full delivery address (house/road, area, city).",
      "পেয়েছি। এখন আপনার সম্পূর্ণ ডেলিভারি ঠিকানা দিন (বাসা/রোড, এলাকা, শহর)।"));
    return true;
  }

  if (flow.step === "address") {
    if (text.length < 5) {
      await adapter.sendText(txt(lang,
        "Please send your full delivery address so the courier can find you.",
        "কুরিয়ার যাতে খুঁজে পায়, সম্পূর্ণ ডেলিভারি ঠিকানাটি পাঠান।"));
      return true;
    }
    flow.address = text;
    flow.step = "confirm";
    flows.set(key, flow);
    await adapter.sendText(orderSummary(flow), ["Confirm order", "Cancel"]);
    return true;
  }

  // step === "confirm"
  if (isConfirm(text) || isConfirm(payload)) {
    flows.delete(key);
    await confirmOrder(clientKey, adapter, flow);
    return true;
  }
  await adapter.sendText(orderSummary(flow), ["Confirm order", "Cancel"]);
  return true;
}
