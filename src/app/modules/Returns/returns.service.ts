import { prisma } from "../../../shared/prisma";
import { v3Config } from "../../../config/v3.config";
import { LicenseService } from "../License/license.service";
import { Lang, txt } from "../Language/language";
import { ShopConnectorService, normaliseOrder } from "../ShopConnector/shopconnector.service";
import { ShopOrderItem } from "../ShopConnector/shopconnector.types";
import { isVerified, parseVerificationInput, phoneVerificationAttemptedButUnavailable, phoneVerificationUnavailable } from "../Verification/verification";
import { shopConfig } from "../../../config/shop.config";
import { extractOrderNumber } from "../Chat/chat.intent";
import { applyReturnInput, createReturnFlow, markVerified, RETURN_REASONS, ReturnFlowState } from "./returns.flow";

export interface ReturnFlowInput { message: string; shopJwt?: string; phone?: string; orderNumber?: string; language: Lang; /** V4: customer opened with an exchange request — skip the return/exchange question. */ exchangePreset?: boolean }
export interface ReturnFlowReply { reply: string; quickReplies: string[]; done: boolean; referenceId?: string }
interface Flow extends ReturnFlowState { shopJwt?: string; /** V3.1 (§3): numeric shop ids from the verified order, needed for shop return creation. */ orderId?: number; orderItems?: ShopOrderItem[] }
const flows = new Map<string, Flow>();
/** Local pending return requests (durable record is the PendingReturnRequest table; this is the no-DB fallback). */
export const pendingReturnsMemory: { referenceId: string; clientKey: string; orderNumber: string; item: string; reason: string; createdAt: Date; kind?: string; replacementProduct?: string; replacementVariant?: string }[] = [];

export const ReturnsService = {
  hasFlow(key: string) { return flows.has(key); },
  async handle(clientKey: string, key: string, input: ReturnFlowInput): Promise<ReturnFlowReply> {
    const lang = input.language;
    const gate = await LicenseService.isFeatureEnabled(clientKey, "chatbotReturns");
    if (!gate.enabled) { flows.delete(key); return { done: true, quickReplies: [], reply: txt(lang,
      "Return requests from chat are not enabled for this shop. Please contact support to start your return.",
      "এই শপে চ্যাট থেকে রিটার্ন রিকোয়েস্ট চালু নেই। রিটার্ন শুরু করতে সাপোর্টে যোগাযোগ করুন।") }; }
    let state: Flow = flows.get(key) || { ...createReturnFlow(), shopJwt: input.shopJwt };
    if (input.shopJwt) state.shopJwt = input.shopJwt;
    if (input.exchangePreset && !state.mode) state.mode = "exchange";

    if (state.step === "verify") {
      const parsed = parseVerificationInput(input.message, input.orderNumber || extractOrderNumber(input.message));
      const orderNumber = input.orderNumber || parsed.orderNumber;
      const phone = input.phone || parsed.phone;
      // V3.1 (§1a): phone attempt on a shop with no phone-verify endpoint -
      // say so plainly instead of sending the customer in circles.
      if (phoneVerificationAttemptedButUnavailable({ shopJwt: input.shopJwt, phone, orderNumber })) {
        flows.set(key, state);
        return { done: false, quickReplies: [], reply: phoneVerificationUnavailable(lang) };
      }
      if (!isVerified({ shopJwt: input.shopJwt, phone, orderNumber })) {
        flows.set(key, state);
        return { done: false, quickReplies: [], reply: shopConfig.phoneVerificationEnabled ? txt(lang,
          "I can start your return, but first I need to verify the order: please log in to the shop, or tell me the order number AND the phone number used for the order. I cannot start a return from an order number alone.",
          "আমি রিটার্ন শুরু করতে পারি, তবে আগে অর্ডার যাচাই দরকার: দয়া করে শপে লগইন করুন, অথবা অর্ডার নম্বর এবং অর্ডারে ব্যবহৃত ফোন নম্বর দুটোই বলুন। শুধু অর্ডার নম্বর দিয়ে রিটার্ন শুরু করা যায় না।")
          : txt(lang,
          "I can start your return, but first I need to verify the order: please log in to the shop. I cannot start a return from an order number alone.",
          "আমি রিটার্ন শুরু করতে পারি, তবে আগে অর্ডার যাচাই দরকার: দয়া করে শপে লগইন করুন। শুধু অর্ডার নম্বর দিয়ে রিটার্ন শুরু করা যায় না।") };
      }
      // With a shop JWT but no order number, use the customer's latest order.
      const order = orderNumber
        ? (() => { return null; })() || await (async () => { const raw = await ShopConnectorService.trackOrder(orderNumber, { shopJwt: input.shopJwt, phone }); return raw ? normaliseOrder(raw) : null; })()
        : await ShopConnectorService.getPreviousOrder({ shopJwt: input.shopJwt });
      if (!order) {
        flows.set(key, state);
        return { done: false, quickReplies: [], reply: txt(lang,
          "I could not verify that order with the details given. Please check the order number, or log in and try again.",
          "প্রদত্ত তথ্য দিয়ে অর্ডারটি যাচাই করতে পারিনি। অর্ডার নম্বর মিলিয়ে দেখুন, অথবা লগইন করে আবার চেষ্টা করুন।") };
      }
      const items = order.items.map(i => i.name);
      state = { ...markVerified(state, order.orderNumber || orderNumber || "", items, phone), shopJwt: state.shopJwt, orderId: order.id, orderItems: order.items };
      flows.set(key, state);
      return { done: false, quickReplies: items.slice(0, 5), reply: txt(lang,
        `Order ${state.orderNumber} verified. Which item do you want to return?${items.length ? `\n${items.map((n, i) => `${i + 1}. ${n}`).join("\n")}` : " Please type the item name."}`,
        `অর্ডার ${state.orderNumber} যাচাই হয়েছে। কোন পণ্যটি ফেরত দিতে চান?${items.length ? `\n${items.map((n, i) => `${i + 1}. ${n}`).join("\n")}` : " পণ্যের নাম লিখুন।"}`) };
    }

    if (state.step === "item" || state.step === "mode" || state.step === "exchange_variant" || state.step === "reason" || state.step === "confirm") {
      // Item step also accepts a number picking from the verified order's items.
      let text = input.message;
      if (state.step === "item") {
        const n = Number(text.trim());
        if (Number.isInteger(n) && state.items[n - 1]) text = state.items[n - 1];
      }
      // V4: the exchange-variant step also accepts a number from the offered list.
      if (state.step === "exchange_variant" && state.replacementOptions?.length) {
        const n = Number(text.trim());
        if (Number.isInteger(n) && state.replacementOptions[n - 1]) text = state.replacementOptions[n - 1];
      }
      const prev = state.step;
      state = { ...applyReturnInput(state, text), shopJwt: state.shopJwt, orderId: state.orderId, orderItems: state.orderItems };
      flows.set(key, state);
      if (prev === "item" && state.step === "mode") return { done: false, quickReplies: lang === "bn" ? ["ফেরত / রিফান্ড", "বদলে অন্য সাইজ নিন"] : ["Return / refund", "Exchange for another size"], reply: txt(lang,
        `Got it — "${state.item}". Would you like a return for a refund, or an exchange for a different size/variant?`,
        `বুঝেছি — "${state.item}"। আপনি কি ফেরত দিয়ে রিফান্ড চান, নাকি বদলে অন্য সাইজ/ভ্যারিয়েন্ট নিতে চান?`) };
      if ((prev === "item" || prev === "mode") && state.step === "exchange_variant") {
        // V4 EXCHANGE: offer the item's real variants, stock-checked via the shop.
        let options: string[] = [];
        let stockNote = "";
        try {
          const found = await ShopConnectorService.searchProducts(state.item || "");
          const detail = found[0] ? await ShopConnectorService.productById(found[0].id).catch(() => null) : null;
          const variants = (detail || found[0])?.variants || [];
          options = variants.filter(v => v.stock === undefined || v.stock > 0).map(v => v.label);
          if (variants.length && !options.length) stockNote = txt(lang, " All listed variants are out of stock right now, but I can still record the exchange for the size you want.", " তালিকার সব ভ্যারিয়েন্ট এখন স্টকে নেই, তবে আপনি যে সাইজ চান তা দিয়ে এক্সচেঞ্জ রেকর্ড করে রাখতে পারি।");
        } catch { /* shop unreachable — free-text fallback below */ }
        state = { ...state, replacementOptions: options };
        flows.set(key, state);
        return { done: false, quickReplies: options.slice(0, 5), reply: txt(lang,
          `Exchange for "${state.item}" — which size/variant do you want instead?${options.length ? `\n${options.map((o, i) => `${i + 1}. ${o}`).join("\n")}` : " Please type the size/variant you want."}${stockNote}`,
          `"${state.item}" বদলাতে চান — কোন সাইজ/ভ্যারিয়েন্ট নিতে চান?${options.length ? `\n${options.map((o, i) => `${i + 1}. ${o}`).join("\n")}` : " আপনার পছন্দের সাইজ/ভ্যারিয়েন্ট লিখুন।"}${stockNote}`) };
      }
      if (prev === "mode" && state.step === "reason") return { done: false, quickReplies: RETURN_REASONS, reply: txt(lang,
        `Got it — returning "${state.item}". What is the reason?`, `"${state.item}" ফেরত দিচ্ছেন। কারণটি কী?`) };
      if (prev === "exchange_variant") return { done: false, quickReplies: RETURN_REASONS, reply: txt(lang,
        `Exchange: "${state.item}" → "${state.replacementVariant}". What is the reason for the exchange?`,
        `এক্সচেঞ্জ: "${state.item}" → "${state.replacementVariant}"। বদলানোর কারণটি কী?`) };
      if (prev === "reason") return { done: false, quickReplies: lang === "bn" ? ["হ্যাঁ, নিশ্চিত করুন", "আবার শুরু করুন"] : ["Yes, confirm", "Start again"], reply: txt(lang,
        `Please confirm your ${state.mode === "exchange" ? "exchange" : "return"} request:\nOrder: ${state.orderNumber}\nItem: ${state.item}${state.mode === "exchange" ? `\nExchange for: ${state.replacementVariant}` : ""}\nReason: ${state.reason}\nReply "Yes, confirm" to submit it.`,
        `আপনার ${state.mode === "exchange" ? "এক্সচেঞ্জ" : "রিটার্ন"} রিকোয়েস্ট নিশ্চিত করুন:\nঅর্ডার: ${state.orderNumber}\nপণ্য: ${state.item}${state.mode === "exchange" ? `\nবদলে নেবেন: ${state.replacementVariant}` : ""}\nকারণ: ${state.reason}\nজমা দিতে "হ্যাঁ, নিশ্চিত করুন" লিখুন।`) };
      // confirm step
      if (state.step !== "done" || !state.confirmed) {
        return { done: false, quickReplies: state.items.slice(0, 5), reply: txt(lang,
          "No problem, let's start the item selection again. Which item do you want to return?",
          "ঠিক আছে, আবার শুরু করি। কোন পণ্যটি ফেরত দিতে চান?") };
      }
      // Submit: shop creation only when enabled AND we hold a shop JWT;
      // otherwise (or on shop failure) record locally for support follow-up.
      // V3.1 (§3): include the numeric shop ids captured at verification so
      // shop creation can build {orderId, reason:enum, items:[{orderItemId,quantity}]}.
      const selected = state.orderItems?.find(i => i.name === state.item);
      const isExchange = state.mode === "exchange";
      const payload = { orderNumber: state.orderNumber || "", item: state.item || "", reason: state.reason || "", phone: state.phone,
        orderId: state.orderId, orderItemId: selected?.orderItemId, quantity: selected?.quantity ?? 1,
        // V4: for an exchange the shop description (built in ShopConnector)
        // carries the requested replacement variant.
        ...(isExchange ? { exchangeVariant: state.replacementVariant } : {}) };
      let shopRef: string | undefined;
      if (v3Config.returnCreateEnabled && state.shopJwt) {
        const created = await ShopConnectorService.createReturnRequest(payload, state.shopJwt).catch(() => null);
        if (created) shopRef = String((created as any).id || (created as any).referenceId || "shop");
      }
      const referenceId = shopRef || `${isExchange ? "EXC" : "RET"}-${Date.now().toString(36).toUpperCase()}`;
      pendingReturnsMemory.push({ referenceId, clientKey, orderNumber: payload.orderNumber, item: payload.item, reason: payload.reason, createdAt: new Date(),
        kind: isExchange ? "EXCHANGE" : "RETURN", ...(isExchange ? { replacementProduct: payload.item, replacementVariant: state.replacementVariant } : {}) });
      try {
        await prisma.pendingReturnRequest.create({ data: { clientKey, orderNumber: payload.orderNumber, phone: payload.phone, item: payload.item, reason: payload.reason,
          kind: isExchange ? "EXCHANGE" : "RETURN", replacementProduct: isExchange ? payload.item : undefined, replacementVariant: isExchange ? state.replacementVariant : undefined,
          status: shopRef ? "CREATED_IN_SHOP" : "PENDING_SUPPORT_FOLLOWUP", shopReference: shopRef, referenceId } });
      } catch { /* best-effort, like all chatbot persistence */ }
      flows.delete(key);
      const kindWord = isExchange ? txt(lang, "exchange", "এক্সচেঞ্জ") : txt(lang, "return", "রিটার্ন");
      return { done: true, referenceId, quickReplies: [], reply: shopRef
        ? txt(lang, `Your ${kindWord} request has been created in the shop. Reference: ${referenceId}. The shop team will follow up with the next steps.`,
                    `আপনার ${kindWord} রিকোয়েস্ট শপে তৈরি হয়েছে। রেফারেন্স: ${referenceId}। শপ টিম পরবর্তী ধাপ জানিয়ে দেবে।`)
        : txt(lang, `Your ${kindWord} request has been recorded for support follow-up. Reference: ${referenceId}. Please keep this reference — our support team will contact you to complete the ${kindWord} for order ${payload.orderNumber} (${payload.item}${isExchange ? ` → ${state.replacementVariant}` : ""}).`,
                    `আপনার ${kindWord} রিকোয়েস্ট সাপোর্ট ফলো-আপের জন্য রেকর্ড করা হয়েছে। রেফারেন্স: ${referenceId}। রেফারেন্সটি রেখে দিন — অর্ডার ${payload.orderNumber} (${payload.item}${isExchange ? ` → ${state.replacementVariant}` : ""})-এর ${kindWord} সম্পূর্ণ করতে সাপোর্ট টিম যোগাযোগ করবে।`) };
    }
    flows.delete(key);
    return { done: true, quickReplies: [], reply: txt(lang, "That return flow has finished. Tell me if you need anything else.", "রিটার্ন প্রক্রিয়া শেষ হয়েছে। আর কিছু দরকার হলে বলুন।") };
  },
};
