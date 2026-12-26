/**
 * V4 Facebook/Messenger channel service.
 *
 * - Page comments: licence-gated (feature "chatbotMessenger"), short generic
 *   public reply + (when FB_AUTO_REPLY_ENABLED) a private Messenger reply
 *   inviting the customer into a private conversation.
 * - Messenger messages: licence-gated; normal messages go through the same
 *   ChatService.handle as the website widget (channel "messenger"), replies
 *   go back as text + quick replies, and product results also go out as a
 *   generic-template carousel with an "Order this" postback button.
 * - Ordering: a small in-service state machine (product → name → phone →
 *   address → confirm). On confirm it places a REAL guest order via the
 *   shop API only when MESSENGER_ORDER_ENABLED and the product carries the
 *   numeric shop ids the order API needs; otherwise it records a lead and
 *   honestly tells the customer the shop team will confirm by phone —
 *   it never fakes an order number.
 *
 * Graph calls are stubs when the channel is not configured: they log to
 * fbActivityLog and return null instead of throwing, so the rest of the
 * API is unaffected.
 */
import { config } from "../../../config";
import { ChatService } from "../Chat/chat.service";
import { detectIntent } from "../Chat/chat.intent";
import { detectLanguage, Lang, txt } from "../Language/language";
import { LeadsService } from "../Leads/leads.service";
import { LicenseService } from "../License/license.service";
import { monthlyUsed, noteMessageUsed } from "../License/license.usage";
import { SettingsService } from "../Settings/settings.service";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { ShopProduct } from "../ShopConnector/shopconnector.types";
import { parsePhone } from "../Verification/verification";
import { fbConfig, isFbConfigured } from "./facebook.config";
import { buildProductCarousel, buildQuickReplies, commentReplyFor, FbCommentEvent, FbMessageEvent } from "./facebook";
import { moderateComment } from "../Channels/moderation";
import { claimDurableEvent } from "../../../shared/durable-state";

/** In-memory channel activity (admin/debug visibility without a DB table). */
export const fbActivityLog: { kind: string; detail: string; at: Date }[] = [];
export function logFbActivity(kind: string, detail: string): void {
  fbActivityLog.push({ kind, detail, at: new Date() });
  while (fbActivityLog.length > 500) fbActivityLog.shift();
  const line = `[facebook] ${kind}: ${detail}`;
  if (/error|failed|bad|skipped|inert/.test(kind)) console.error(line); else console.log(line);
}
/** V5.5 webhook dedupe. Phase 8: durable via webhook_events (provider
 *  "facebook-legacy") so a restart / second instance cannot reprocess a
 *  Meta retry; the bounded in-memory store is the DB-down fallback. */
const seenEvents = new Map<string, number>();
export function claimEvent(key: string, now = Date.now()): boolean {
  for (const [k, at] of seenEvents) if (now - at > 24 * 3600_000) seenEvents.delete(k);
  if (seenEvents.has(key)) return false;
  seenEvents.set(key, now);
  while (seenEvents.size > 5000) seenEvents.delete(seenEvents.keys().next().value as string);
  return true;
}
export const __resetFbDedupe = (): void => seenEvents.clear();
export async function claimEventDurable(key: string): Promise<boolean> {
  if (!claimEvent(key)) return false;
  return (await claimDurableEvent("facebook-legacy", key, { channel: "facebook" })).claimed;
}
/** Shared Facebook gate: master licence + messenger feature + chatbot_fb_enabled + chatbot_show + cap. */
async function fbGate(clientKey: string): Promise<{ ok: boolean; reason: string }> {
  const master = await LicenseService.isChatbotEnabled(clientKey);
  if (!master.enabled) return { ok: false, reason: master.reason };
  const feat = await LicenseService.isFeatureEnabled(clientKey, "chatbotMessenger");
  if (!feat.enabled) return { ok: false, reason: feat.reason };
  const resolved = await SettingsService.getResolved(clientKey).catch(() => null);
  if (resolved && resolved.fbEnabled !== true) return { ok: false, reason: "chatbot_fb_enabled=false" };
  if (resolved && resolved.show === false) return { ok: false, reason: "chatbot_show=false" };
  const cap = await LicenseService.getMessageCap(clientKey).catch(() => null);
  if (cap !== null && (await monthlyUsed(clientKey)) >= cap) return { ok: false, reason: "monthly message cap reached" };
  return { ok: true, reason: "" };
}
const COMPLAINT = /(complaint|refund|broken|damaged|wrong|fraud|scam|angry|worst|অভিযোগ|ফেরত|ভাঙা|খারাপ|প্রতারণা)/i;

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
const orderFlows = new Map<string, OrderFlow>();
/** Last products shown to each sender — lets "Order this" resolve without an id. */
const lastProductsBySender = new Map<string, ShopProduct[]>();

const money = (n?: number) => (n === undefined ? "" : `${n} ${config.currency}`);
const isCancel = (text?: string) => !!text && /^(cancel|stop|বাদ|বাতিল)/i.test(text.trim());
const isConfirm = (text?: string) => !!text && /^(confirm|confirm order|yes|ok|হ্যাঁ|নিশ্চিত)/i.test(text.trim());

/** First variant that can actually be ordered: in-stock wins, else the first. */
function chooseVariant(product: ShopProduct): { id?: number; label?: string } {
  const variants = ((product as any).variants as any[] | undefined) || [];
  if (!variants.length) return {};
  const pick = variants.find(v => v && (v.stock === undefined || Number(v.stock) > 0)) || variants[0];
  const id = pick?.id !== undefined && pick?.id !== null && Number.isFinite(Number(pick.id)) ? Number(pick.id) : undefined;
  return { id, label: pick?.label ? String(pick.label) : undefined };
}

export const FacebookService = {
  /**
   * One Graph API POST. access_token travels in the JSON body (Send API /
   * comment endpoints accept it there). When the channel is not configured
   * this is a logged stub returning null — never throws.
   */
  async graphPost(path: string, body: Record<string, unknown>): Promise<any | null> {
    if (!isFbConfigured()) {
      logFbActivity("graph-stub", `POST ${path} skipped (Facebook channel not configured)`);
      return null;
    }
    try {
      const r = await fetch(`${fbConfig.graphBaseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ ...body, access_token: fbConfig.pageAccessToken }),
      });
      const j: any = await r.json().catch(() => null);
      if (!r.ok) {
        logFbActivity("graph-error", `POST ${path} -> ${r.status}: ${JSON.stringify(j?.error || j || {}).slice(0, 300)}`);
        return null;
      }
      logFbActivity("graph-post", `POST ${path} ok`);
      return j;
    } catch (e: any) {
      logFbActivity("graph-error", `POST ${path} failed: ${String(e?.message || e).slice(0, 200)}`);
      return null;
    }
  },

  /** Send one Messenger text, optionally with quick replies (max 2000 chars per Meta). */
  async sendText(psid: string, text: string, quickLabels?: string[]): Promise<any | null> {
    return this.graphPost("/me/messages", {
      recipient: { id: psid },
      messaging_type: "RESPONSE",
      message: {
        text: String(text || "").slice(0, 2000),
        ...(quickLabels && quickLabels.length ? { quick_replies: buildQuickReplies(quickLabels) } : {}),
      },
    });
  },

  /** Page comment V5.5: private reply FIRST; public reply only claims what actually happened. */
  async handleComment(evt: FbCommentEvent, clientKey: string): Promise<void> {
    if (!(await claimEventDurable(`comment:${evt.commentId}`))) { logFbActivity("comment-duplicate-skipped", `comment ${evt.commentId} already processed`); return; }
    // Phase 5 moderation (per-client rules) before any auto-reply; the
    // executor resolves this env Page's token when no channel row exists.
    const moderationLicensed = (await LicenseService.isChatbotEnabled(clientKey).catch(() => ({ enabled: false }))).enabled
      && (await LicenseService.isFeatureEnabled(clientKey, "chatbotMessenger").catch(() => ({ enabled: false }))).enabled;
    const moderation = moderationLicensed ? await moderateComment({
      clientKey, pageId: fbConfig.pageId, commentId: evt.commentId,
      postId: evt.postId, senderId: evt.senderId, senderName: evt.senderName, message: evt.message,
    }).catch((e: any) => { logFbActivity("comment-moderation-error", String(e?.message || e).slice(0, 200)); return null; }) : null;
    if (moderation?.suppressReply) {
      logFbActivity("comment-moderated", `comment=${evt.commentId} mode=${moderation.mode} status=${moderation.row?.status || "?"}`);
      return;
    }
    if (!fbConfig.autoReplyEnabled) { logFbActivity("comment-skipped", `comment ${evt.commentId} skipped: FB_AUTO_REPLY_ENABLED=false`); return; }
    const gate = await fbGate(clientKey);
    if (!gate.ok) { logFbActivity("comment-skipped", `comment ${evt.commentId} skipped: ${gate.reason}`); return; }
    const message = evt.message || "";
    const lang = detectLanguage(message);
    if (COMPLAINT.test(message)) {
      logFbActivity("comment-complaint-priority", `comment ${evt.commentId} needs human attention: ${message.slice(0, 120)}`);
      await this.graphPost(`/${evt.commentId}/comments`, { message: txt(lang, "We are sorry about this. Our team will look into it personally — please message us in Messenger with your order details.", "দুঃখিত। আমাদের টিম ব্যক্তিগতভাবে বিষয়টি দেখবে — অনুগ্রহ করে অর্ডারের বিবরণসহ মেসেঞ্জারে মেসেজ করুন।") });
      return;
    }
    const { intent } = detectIntent(message);
    const invitation = txt(lang,
      "Hi! Thanks for your comment. I can help you order or answer in detail here — tell me what you're looking for.",
      "হ্যালো! মন্তব্যের জন্য ধন্যবাদ। আমি এখানে অর্ডার করতে বা বিস্তারিত উত্তর দিতে সাহায্য করতে পারি — আপনি কী খুঁজছেন বলুন।");
    const priv = await this.graphPost(`/${evt.commentId}/private_replies`, { message: invitation });
    logFbActivity("comment-private-reply", `comment ${evt.commentId} sent=${!!priv}`);
    const pub = await this.graphPost(`/${evt.commentId}/comments`, { message: commentReplyFor(intent, lang, !!priv) });
    logFbActivity("comment-public-reply", `comment ${evt.commentId} intent=${intent} privateSent=${!!priv} sent=${!!pub}`);
  },

  /** Messenger message: order state machine first, otherwise the normal chat brain. */
  async handleMessage(evt: FbMessageEvent, clientKey: string): Promise<void> {
    if (evt.mid && !(await claimEventDurable(`mid:${evt.mid}`))) { logFbActivity("message-duplicate-skipped", `message ${evt.mid} already processed`); return; }
    const gate = await fbGate(clientKey);
    if (!gate.ok) {
      logFbActivity("message-skipped", `message from ${evt.senderId} skipped: ${gate.reason}`);
      if (gate.reason === "monthly message cap reached") await this.sendText(evt.senderId, "Our assistant has reached its monthly chat limit, so it can't answer right now. Please contact the shop's support team.");
      return;
    }
    // V5.5: photo attachment -> image search (licence-checked), honest fallback otherwise.
    const photo = (evt.attachments || []).find(a => a.type === "image" && a.url);
    if (photo && !evt.text) {
      const lang0 = detectLanguage("");
      const imgGate = await LicenseService.isFeatureEnabled(clientKey, "chatbotImageSearch");
      if (!imgGate.enabled) { await this.sendText(evt.senderId, txt(lang0, "Picture search is not enabled for this shop. Please tell me the product name and I will help.", "ছবি দিয়ে খোঁজা এই শপে চালু নেই। পণ্যের নাম বলুন, আমি সাহায্য করব।")); return; }
      try {
        const r = await fetch(photo.url!);
        if (!r.ok) throw new Error(`photo fetch ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        const { ImageSearchService } = await import("../ImageSearch/imagesearch.service");
        const out = await ImageSearchService.search(clientKey, { buffer: buf, originalName: "messenger-photo.jpg", mime: r.headers.get("content-type") || "image/jpeg", sessionId: `fb:${evt.senderId}` });
        noteMessageUsed(clientKey);
        await this.sendText(evt.senderId, out.reply);
        if (out.products?.length) { lastProductsBySender.set(evt.senderId, out.products); await this.graphPost("/me/messages", { recipient: { id: evt.senderId }, messaging_type: "RESPONSE", message: { attachment: buildProductCarousel(out.products) } }); }
        logFbActivity("message-photo-searched", `sender ${evt.senderId} products=${out.products?.length || 0}`);
      } catch (e: any) {
        logFbActivity("message-photo-error", String(e?.message || e).slice(0, 200));
        await this.sendText(evt.senderId, "I could not read that photo. Please send a clearer photo, or tell me the product name.");
      }
      return;
    }
    if ((evt.attachments || []).length && !evt.text && !evt.postbackPayload) {
      await this.sendText(evt.senderId, "I can read text and product photos. Please type your question or send a product photo.");
      return;
    }
    const text = evt.text || "";
    const lang = detectLanguage(text || evt.quickReplyPayload || "");
    const orderRef = evt.postbackPayload && evt.postbackPayload.startsWith("ORDER:")
      ? evt.postbackPayload.slice("ORDER:".length)
      : undefined;
    const wantsOrder = !!orderRef
      || evt.quickReplyPayload === "__order"
      || ((evt.quickReplyPayload === "Order this" || text.trim() === "Order this") && (lastProductsBySender.get(evt.senderId) || []).length > 0);

    const existingFlow = orderFlows.get(evt.senderId);
    if (existingFlow && Date.now() - existingFlow.updatedAt > 30 * 60_000) { orderFlows.delete(evt.senderId); logFbActivity("order-flow-expired", `sender ${evt.senderId}`); }
    if (wantsOrder || orderFlows.has(evt.senderId)) {
      await this.handleOrderStep(evt, clientKey, lang, orderRef);
      return;
    }

    const reply = await ChatService.handle(clientKey, {
      message: evt.text || evt.quickReplyPayload || evt.postbackPayload || "",
      sessionId: `fb:${evt.senderId}`,
      visitorId: evt.senderId,
      channel: "messenger",
    } as any);
    noteMessageUsed(clientKey);
    if (reply.products && reply.products.length) lastProductsBySender.set(evt.senderId, reply.products);
    const quick = [...(reply.quickReplies || [])];
    if (reply.products && reply.products.length && !quick.includes("Order this")) quick.push("Order this");
    await this.sendText(evt.senderId, reply.reply, quick.length ? quick : undefined);
    if (reply.products && reply.products.length) {
      await this.graphPost("/me/messages", {
        recipient: { id: evt.senderId },
        messaging_type: "RESPONSE",
        message: { attachment: buildProductCarousel(reply.products) },
      });
    }
    logFbActivity("message-replied", `sender ${evt.senderId} intent=${reply.intent} products=${reply.products?.length || 0}`);
  },

  /** The Messenger order state machine: product → name → phone → address → confirm. */
  async handleOrderStep(evt: FbMessageEvent, clientKey: string, langIn: Lang, orderRef?: string): Promise<void> {
    const psid = evt.senderId;
    const text = (evt.text || "").trim();
    const payload = evt.quickReplyPayload || evt.postbackPayload || "";
    let flow = orderFlows.get(psid);

    // (Re)start: an explicit ORDER: postback always wins over a stale flow.
    if (orderRef || evt.quickReplyPayload === "__order" || (!flow && (evt.quickReplyPayload === "Order this" || text === "Order this"))) {
      flow = { step: "product", productRef: orderRef, lang: langIn, updatedAt: Date.now() };
      orderFlows.set(psid, flow);
    }
    if (!flow) return; // unreachable given the caller's check, kept for safety
    flow.updatedAt = Date.now();
    const lang = flow.lang;

    if (isCancel(text) || isCancel(payload)) {
      orderFlows.delete(psid);
      await this.sendText(psid, txt(lang, "No problem — the order was cancelled. Ask me anything else, or browse products anytime.", "সমস্যা নেই — অর্ডারটি বাতিল করা হয়েছে। অন্য কিছু জানতে চাইলে বলুন, অথবা যেকোনো সময় পণ্য দেখুন।"));
      logFbActivity("order-cancelled", `sender ${psid}`);
      return;
    }

    if (flow.step === "product") {
      let product: ShopProduct | null = null;
      const ref = flow.productRef || (text && text !== "Order this" ? undefined : (lastProductsBySender.get(psid) || [])[0]?.id);
      if (ref) {
        product = await ShopConnectorService.productById(String(ref)).catch(() => null);
        if (!product) {
          const found = await ShopConnectorService.searchProducts(String(ref)).catch(() => [] as ShopProduct[]);
          product = found[0] || null;
        }
      } else if (text && text !== "Order this") {
        const found = await ShopConnectorService.searchProducts(text).catch(() => [] as ShopProduct[]);
        product = found[0] || null;
        if (found.length) lastProductsBySender.set(psid, found);
      }
      if (!product) {
        orderFlows.set(psid, flow);
        await this.sendText(psid, txt(lang, "Which product would you like to order? Tell me its name and I'll set it up.", "কোন পণ্যটি অর্ডার করতে চান? নামটি বলুন, আমি সাজিয়ে দিচ্ছি।"));
        return;
      }
      flow.product = product;
      const v = chooseVariant(product);
      flow.variantId = v.id;
      flow.variantLabel = v.label;
      flow.step = "name";
      orderFlows.set(psid, flow);
      await this.sendText(psid, txt(lang,
        `Great choice — ${product.name}${v.label ? ` (${v.label})` : ""}${product.price !== undefined ? ` — ${money(product.price)}` : ""}. What is your full name for the delivery?`,
        `দারুণ পছন্দ — ${product.name}${v.label ? ` (${v.label})` : ""}${product.price !== undefined ? ` — ${money(product.price)}` : ""}। ডেলিভারির জন্য আপনার পুরো নামটি বলুন।`));
      return;
    }

    if (flow.step === "name") {
      if (text.length < 2) {
        await this.sendText(psid, txt(lang, "Please tell me your full name for the delivery.", "ডেলিভারির জন্য আপনার পুরো নামটি বলুন।"));
        return;
      }
      flow.name = text;
      flow.step = "phone";
      orderFlows.set(psid, flow);
      await this.sendText(psid, txt(lang, `Thanks, ${flow.name}. What is your phone number? The delivery team will call this number.`, `ধন্যবাদ, ${flow.name}। আপনার ফোন নম্বরটি বলুন? ডেলিভারি টিম এই নম্বরে কল করবে।`));
      return;
    }

    if (flow.step === "phone") {
      const phone = parsePhone(text);
      if (!phone) {
        await this.sendText(psid, txt(lang, "That doesn't look like a valid phone number. Please send your mobile number, for example 01XXXXXXXXX.", "নম্বরটি সঠিক মনে হচ্ছে না। আপনার মোবাইল নম্বরটি পাঠান, যেমন 01XXXXXXXXX।"));
        return;
      }
      flow.phone = phone;
      flow.step = "address";
      orderFlows.set(psid, flow);
      await this.sendText(psid, txt(lang, "Got it. Now your full delivery address (house/road, area, city).", "পেয়েছি। এখন আপনার সম্পূর্ণ ডেলিভারি ঠিকানা দিন (বাসা/রোড, এলাকা, শহর)।"));
      return;
    }

    if (flow.step === "address") {
      if (text.length < 5) {
        await this.sendText(psid, txt(lang, "Please send your full delivery address so the courier can find you.", "কুরিয়ার যাতে খুঁজে পায়, সম্পূর্ণ ডেলিভারি ঠিকানাটি পাঠান।"));
        return;
      }
      flow.address = text;
      flow.step = "confirm";
      orderFlows.set(psid, flow);
      await this.sendText(psid, this.orderSummary(flow), ["Confirm order", "Cancel"]);
      return;
    }

    // step === "confirm"
    if (isConfirm(text) || isConfirm(payload)) {
      orderFlows.delete(psid);
      await this.confirmOrder(evt, clientKey, flow);
      return;
    }
    await this.sendText(psid, this.orderSummary(flow), ["Confirm order", "Cancel"]);
  },

  orderSummary(flow: OrderFlow): string {
    const p = flow.product;
    return txt(flow.lang,
      `Please confirm your order:\n• Product: ${p?.name || "-"}${flow.variantLabel ? ` (${flow.variantLabel})` : ""}${p?.price !== undefined ? ` — ${money(p.price)}` : ""}\n• Name: ${flow.name || "-"}\n• Phone: ${flow.phone || "-"}\n• Address: ${flow.address || "-"}\nDelivery charge will be confirmed by the shop. Tap "Confirm order" to place it.`,
      `আপনার অর্ডারটি নিশ্চিত করুন:\n• পণ্য: ${p?.name || "-"}${flow.variantLabel ? ` (${flow.variantLabel})` : ""}${p?.price !== undefined ? ` — ${money(p.price)}` : ""}\n• নাম: ${flow.name || "-"}\n• ফোন: ${flow.phone || "-"}\n• ঠিকানা: ${flow.address || "-"}\nডেলিভারি চার্জ শপ নিশ্চিত করবে। অর্ডার করতে "Confirm order" চাপুন।`);
  },

  /**
   * Confirm step outcome. Real order only when the channel flag is on AND
   * the shop order API's numeric ids are available; otherwise a lead is
   * recorded and the customer is told the truth: the shop team will call
   * to confirm. Either way the lead is stored (linked to the order ref
   * when one exists).
   */
  async confirmOrder(evt: FbMessageEvent, clientKey: string, flow: OrderFlow): Promise<void> {
    const psid = evt.senderId;
    const lang = flow.lang;
    const product: any = flow.product || {};
    const numericId = product.numericId !== undefined && product.numericId !== null && Number.isFinite(Number(product.numericId))
      ? Number(product.numericId) : undefined;
    const variants: any[] = Array.isArray(product.variants) ? product.variants : [];
    const variantOk = !variants.length || flow.variantId !== undefined;
    const placeGuestOrder = (ShopConnectorService as any).placeGuestOrder as
      | ((payload: any) => Promise<any>) | undefined;

    let orderRef: string | undefined;
    if (fbConfig.messengerOrdersEnabled && numericId !== undefined && variantOk && typeof placeGuestOrder === "function") {
      try {
        const res = await placeGuestOrder.call(ShopConnectorService, {
          firstName: flow.name,
          phone: flow.phone,
          address: { fullName: flow.name, phone: flow.phone, roadLine: flow.address, city: "" },
          items: [{ productId: numericId, variantId: flow.variantId, quantity: 1 }],
        });
        const u = res?.data?.data ?? res?.data ?? res;
        const ref = u?.orderNumber ?? u?.orderNo ?? u?.id;
        if (ref !== undefined && ref !== null && String(ref).length) orderRef = String(ref);
      } catch { orderRef = undefined; }
    }

    try {
      await LeadsService.upsertLead(clientKey, {
        channel: "messenger",
        name: flow.name,
        phone: flow.phone,
        productInterest: flow.product?.name,
        ...(orderRef ? { linkedOrderRef: orderRef } : {}),
        optIn: true,
        context: { interest: flow.product?.name, channel: "messenger", source: "messenger_order" },
      } as any);
    } catch { /* a lead-write failure must not lose the customer's answer */ }

    if (orderRef) {
      logFbActivity("order-placed", `sender ${psid} order ${orderRef}`);
      await this.sendText(psid, txt(lang,
        `Your order is placed! Order reference: ${orderRef}. The shop will call ${flow.phone || "you"} to confirm delivery. Thank you for shopping with us.`,
        `আপনার অর্ডার সম্পন্ন হয়েছে! অর্ডার রেফারেন্স: ${orderRef}। ডেলিভারি নিশ্চিত করতে শপ ${flow.phone || "আপনাকে"} নম্বরে কল করবে। আমাদের সাথে কেনাকাটার জন্য ধন্যবাদ।`));
    } else {
      logFbActivity("order-lead-fallback", `sender ${psid} product=${flow.product?.name || ""}`);
      await this.sendText(psid, txt(lang,
        `Thanks, ${flow.name || "friend"}! I've noted your order request for ${flow.product?.name || "the product"}. Our team will call ${flow.phone || "you"} shortly to confirm the order and delivery charge — please keep your phone nearby.`,
        `ধন্যবাদ, ${flow.name || "বন্ধু"}! ${flow.product?.name || "পণ্যটির"} জন্য আপনার অর্ডার অনুরোধটি নোট করেছি। অর্ডার ও ডেলিভারি চার্জ নিশ্চিত করতে আমাদের টিম শীঘ্রই ${flow.phone || "আপনাকে"} নম্বরে কল করবে — ফোনটি কাছে রাখুন।`));
    }
  },
};
