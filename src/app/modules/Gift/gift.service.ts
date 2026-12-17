import { config } from "../../../config";
import { LicenseService } from "../License/license.service";
import { Lang, txt } from "../Language/language";
import { LeadsService } from "../Leads/leads.service";
import { SettingsService } from "../Settings/settings.service";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { ShopProduct } from "../ShopConnector/shopconnector.types";
import { parsePhone } from "../Verification/verification";
import { applyGiftInput, createGiftFlow, GiftFlowState, parseWrapTier } from "./gift.flow";

/**
 * V4 gift mode: the customer says who the gift is for, the occasion and a
 * budget; the bot suggests products, adds PAID gift wrapping and a personal
 * message, hides the price on the package, and ships to the recipient.
 *
 * The wrap fee is charged properly ONLY through the shop's gift support
 * (placeGuestOrder with a gift payload — the shop server adds the fee as its
 * own order line). V4.5: the flow checks the resolved
 * chatbot_gift_order_enabled switch at START and stops with a friendly
 * message + optional lead capture when it is off, instead of collecting
 * all the details and failing at confirm; it NEVER pretends an order was
 * placed when it was not.
 *
 * V4.6 INVESTIGATION (why the user's V4.5 live test STILL failed at
 * confirm): the start check was NOT skipped — every entry path (typed
 * intent, widget chip action, tap-to-shop menu) funnels through
 * ChatService into handle() below, and with no open flow the switch is
 * checked before the first question (regression-tested per entry path in
 * tests/v46-transcript.mjs). The confirm failure had a different cause:
 * the customer's address answer was just "Dhaka" — no phone number — and
 * the address step advanced to confirm anyway. finishConfirmed then had
 * no phone to place the guest order with, never attempted placement, and
 * its fallback blamed "gift ordering isn't available". Fixed in V4.6:
 * the address step now asks for the phone specifically when none was
 * given, and finishConfirmed reports the true failure reason.
 */

export interface GiftFlowInput { message: string; shopJwt?: string; phone?: string; language: Lang }
export interface GiftFlowReply { reply: string; quickReplies: string[]; done: boolean }

interface Flow extends GiftFlowState { suggestions?: ShopProduct[] }
const flows = new Map<string, Flow>();

const money = (n: number) => `${n} ${config.currency}`;

/** Gift wrap fees from resolved settings; sensible BDT defaults when unset. Pure-ish. */
export function giftFeesFrom(resolved: any): { standard: number; premium: number } {
  const s = Number(resolved?.giftWrapStandardFee);
  const p = Number(resolved?.giftWrapPremiumFee);
  return {
    standard: Number.isFinite(s) && s > 0 ? s : 100,
    premium: Number.isFinite(p) && p > 0 ? p : 250,
  };
}

async function currentFees(): Promise<{ standard: number; premium: number }> {
  try { return giftFeesFrom(await SettingsService.getResolved()); } catch { return giftFeesFrom(null); }
}

/**
 * V4.3: gift ordering is gated by the resolved `chatbot_gift_order_enabled`
 * setting (shop Settings → Chatbot wins, then chatbot DB override, then the
 * deprecated SHOP_GIFT_ORDER_ENABLED .env fallback; FALSE when unset
 * everywhere). This is the OPERATIONAL switch — the `chatbotGift` licence
 * gate in handle() is separate and unchanged. Any resolution failure = off:
 * never place a paid gift order on a guess.
 */
async function currentGiftOrderEnabled(): Promise<boolean> {
  try { return (await SettingsService.getResolved()).giftOrderEnabled === true; } catch { return false; }
}

async function resolveDetail(productRef?: string): Promise<any | null> {
  const ref = String(productRef || "").trim();
  if (!ref) return null;
  try { const byId = await ShopConnectorService.productById(ref); if (byId) return byId; } catch { /* next */ }
  try { const bySlug = await ShopConnectorService.productBySlug(ref); if (bySlug) return bySlug; } catch { /* next */ }
  try { const found = await ShopConnectorService.searchProducts(ref); if (found && found[0]) return found[0]; } catch { /* none */ }
  return null;
}

const recipientPrompt = (lang: Lang) => txt(lang,
  "Who is this gift for? (their name)",
  "উপহারটি কার জন্য? (তার নাম)");
const occasionPrompt = (lang: Lang) => txt(lang,
  "What's the occasion? (birthday, anniversary, Eid…)",
  "উপলক্ষ কী? (জন্মদিন, বার্ষিকী, ঈদ…)");
const budgetPrompt = (lang: Lang) => txt(lang,
  "What's your budget? (amount in BDT)",
  "আপনার বাজেট কত? (টাকায় পরিমাণ)");
const messagePrompt = (lang: Lang) => txt(lang,
  "Write a personal message for the card, or say 'skip'.",
  "কার্ডের জন্য একটি ব্যক্তিগত বার্তা লিখুন, অথবা 'skip' বলুন।");
const addressPrompt = (lang: Lang) => txt(lang,
  "Where should we deliver it? Give the recipient's full address and your phone number.",
  "কোথায় ডেলিভারি করব? প্রাপকের পুরো ঠিকানা এবং আপনার ফোন নম্বর দিন।");
/** V4.6: the address answer carried no phone number — ask for it on its
 *  own instead of advancing to a confirm that can never be placed. */
const addressPhonePrompt = (lang: Lang) => txt(lang,
  "Thanks — I have the address. I still need a phone number for the delivery (the courier calls it), e.g. 01XXXXXXXXX. What's the best number?",
  "ধন্যবাদ — ঠিকানাটি পেয়েছি। ডেলিভারির জন্য একটি ফোন নম্বরও দরকার (কুরিয়ার কল করবে), যেমন 01XXXXXXXXX। সেরা নম্বরটি কোনটি?");

async function wrapPrompt(lang: Lang, state: Flow): Promise<GiftFlowReply> {
  const fees = await currentFees();
  return { done: false, quickReplies: ["Standard", "Premium"], reply: txt(lang,
    `How would you like it wrapped?\nStandard wrap — ${money(fees.standard)}\nPremium wrap — ${money(fees.premium)}\nGift wrapping is a paid add-on.`,
    `কীভাবে মোড়াতে চান?\nস্ট্যান্ডার্ড মোড়ক — ${money(fees.standard)}\nপ্রিমিয়াম মোড়ক — ${money(fees.premium)}\nগিফট মোড়ক একটি পেইড অ্যাড-অন।`) };
}

async function confirmPrompt(lang: Lang, state: Flow): Promise<GiftFlowReply> {
  const fees = await currentFees();
  const fee = state.wrapTier === "premium" ? fees.premium : fees.standard;
  const price = state.productPrice ?? 0;
  let deliveryFee = 0; let eta: string | undefined;
  try { const q = await ShopConnectorService.shippingQuote("inside", price + fee); deliveryFee = q.fee; eta = q.eta; } catch { /* keep 0 */ }
  const total = price + fee + deliveryFee;
  const tierLabel = state.wrapTier === "premium" ? "Premium" : "Standard";
  const en = [
    "Please confirm your gift order:",
    `Product: ${state.productName || state.productRef || "—"}${state.productPrice !== undefined ? ` — ${money(price)}` : ""}`,
    `Gift wrap (${tierLabel}): ${money(fee)}`,
    `Delivery estimate: ${money(deliveryFee)}${eta ? ` (${eta})` : ""}`,
    `Total: ${money(total)}`,
    "Price will be hidden on the package.",
    `Recipient: ${state.recipient || "—"}`,
    `Deliver to: ${state.address || "—"}`,
    'Reply "Yes, confirm" to place it, or anything else to start again.',
  ].join("\n");
  const bn = [
    "আপনার গিফট অর্ডার নিশ্চিত করুন:",
    `পণ্য: ${state.productName || state.productRef || "—"}${state.productPrice !== undefined ? ` — ${money(price)}` : ""}`,
    `গিফট মোড়ক (${tierLabel}): ${money(fee)}`,
    `ডেলিভারি আনুমানিক: ${money(deliveryFee)}${eta ? ` (${eta})` : ""}`,
    `সর্বমোট: ${money(total)}`,
    "প্যাকেজে দাম লুকানো থাকবে।",
    `প্রাপক: ${state.recipient || "—"}`,
    `ডেলিভারি ঠিকানা: ${state.address || "—"}`,
    'অর্ডার করতে "হ্যাঁ, নিশ্চিত করুন" লিখুন, অথবা আবার শুরু করতে অন্য কিছু লিখুন।',
  ].join("\n");
  return { done: false, quickReplies: lang === "bn" ? ["হ্যাঁ, নিশ্চিত করুন", "আবার শুরু করুন"] : ["Yes, confirm", "Start again"], reply: txt(lang, en, bn) };
}

/** Fetch within-budget suggestions for the product step and build its prompt. */
async function productPrompt(lang: Lang, state: Flow): Promise<GiftFlowReply> {
  let results: ShopProduct[] = [];
  try { results = await ShopConnectorService.searchProducts(state.occasion || ""); } catch { results = []; }
  if (!results.length) { try { results = await ShopConnectorService.searchProducts(""); } catch { results = []; } }
  const budget = state.budget;
  const within = results.filter(p => p.price !== undefined && (budget === undefined || p.price <= budget)).slice(0, 5);
  state.suggestions = within;
  if (!within.length) return { done: false, quickReplies: [], reply: txt(lang,
    `I couldn't find a gift within your budget${budget !== undefined ? ` of ${money(budget)}` : ""} just now. You could raise the budget, or type the name of a product you'd like and I'll look it up.`,
    `আপনার বাজেট${budget !== undefined ? ` ${money(budget)}` : ""}-এর মধ্যে এখন কোনো উপহার খুঁজে পাইনি। বাজেট বাড়াতে পারেন, অথবা পছন্দের পণ্যের নাম লিখুন — আমি খুঁজে দেখব।`) };
  const list = within.map((p, i) => `${i + 1}. ${p.name} — ${money(p.price as number)}`).join("\n");
  return { done: false, quickReplies: within.map(p => p.name).slice(0, 5), reply: txt(lang,
    `Here are some ideas within your budget:\n${list}\nPick a number or name.`,
    `আপনার বাজেটের মধ্যে কিছু আইডিয়া:\n${list}\nনম্বর বা নাম বেছে নিন।`) };
}

/** Flow finished + confirmed: place the gift order if possible, else explain + lead capture. */
async function finishConfirmed(clientKey: string, key: string, lang: Lang, state: Flow, input: GiftFlowInput): Promise<GiftFlowReply> {
  const fees = await currentFees();
  const wrapTier: "standard" | "premium" = state.wrapTier === "premium" ? "premium" : "standard";
  const phone = state.phone || input.phone;
  let attempted = false; let placed: any = null;
  // V4.6: resolve the switch ONCE here and report the TRUE failure reason
  // below (switch off vs placement error vs missing order details) — the
  // V4.5 code lumped every non-attempt into "isn't available", which is
  // how a missing phone number masqueraded as a broken start-check.
  const giftEnabled = await currentGiftOrderEnabled();

  if (giftEnabled && phone) {
    const detail: any = await resolveDetail(state.productRef || state.productName);
    const numericId = detail?.numericId;
    const variantId = Array.isArray(detail?.variants) ? detail.variants[0]?.id : undefined;
    if (typeof numericId === "number" && Number.isFinite(numericId) && typeof variantId === "number" && Number.isFinite(variantId)) {
      attempted = true;
      try {
        placed = await (ShopConnectorService as any).placeGuestOrder({
          firstName: state.recipient || "Recipient",
          phone,
          address: { fullName: state.recipient || "Recipient", phone, roadLine: state.address || "", city: "" },
          items: [{ productId: numericId, variantId, quantity: 1 }],
          gift: { wrapTier, message: state.giftMessage || undefined, recipientName: state.recipient, hidePrice: true },
        });
      } catch { placed = null; }
    }
  }

  flows.delete(key);
  if (placed) {
    const ref = String((placed as any)?.orderNumber || (placed as any)?.data?.orderNumber || (placed as any)?.id || (placed as any)?.data?.id || "placed");
    return { done: true, quickReplies: [], reply: txt(lang,
      `Your gift order has been placed. Reference: ${ref}. The ${wrapTier} gift wrap fee (${money(wrapTier === "premium" ? fees.premium : fees.standard)}) is charged as its own line on the order by the shop, and the price will be hidden on the package.`,
      `আপনার গিফট অর্ডার দেওয়া হয়েছে। রেফারেন্স: ${ref}। ${wrapTier} গিফট মোড়কের ফি (${money(wrapTier === "premium" ? fees.premium : fees.standard)}) শপ অর্ডারে আলাদা লাইন হিসেবে যোগ করেছে, এবং প্যাকেজে দাম লুকানো থাকবে।`) };
  }

  // Gift ordering could not be completed (switch turned off mid-flow /
  // product ids missing / placement failed): say so in plain, friendly
  // customer language — no internal wording — and offer OPTIONAL lead
  // capture so the shop can arrange the gift personally.
  try { await (LeadsService as any).setPendingLeadAsk(key, { productInterest: state.productName || state.productRef, channel: "web", source: "gift" }); } catch { /* lead capture is best-effort */ }
  // V4.6: three DISTINCT honest reasons — never blame availability for a
  // data problem again.
  const prefaceEn = !giftEnabled
    ? "I'm sorry — gift ordering isn't available at this shop right now, so I couldn't place this gift order. "
    : attempted
      ? "I'm really sorry — something went wrong while placing your gift order, so it hasn't been placed. "
      : "I'm really sorry — I couldn't place this gift order because the shop order details were incomplete (a reachable phone number and a valid product are needed). ";
  const prefaceBn = !giftEnabled
    ? "দুঃখিত — এই শপে এই মুহূর্তে গিফট অর্ডার করা যাচ্ছে না, তাই এই গিফট অর্ডারটি দিতে পারিনি। "
    : attempted
      ? "খুব দুঃখিত — আপনার গিফট অর্ডারটি দেওয়ার সময় সমস্যা হয়েছে, তাই অর্ডারটি হয়নি। "
      : "খুব দুঃখিত — শপের অর্ডারের তথ্য অসম্পূর্ণ থাকায় (যোগাযোগের ফোন নম্বর ও সঠিক পণ্য দরকার) এই গিফট অর্ডারটি দিতে পারিনি। ";
  return { done: true, quickReplies: [], reply: txt(lang,
    `${prefaceEn}If you'd like, tell me your name, phone and email and the shop will contact you to arrange this gift for ${state.recipient || "your recipient"} — completely optional.`,
    `${prefaceBn}আপনি চাইলে আপনার নাম, ফোন ও ইমেইল বলুন — শপ ${state.recipient || "প্রাপকের"} জন্য এই উপহারের ব্যবস্থা করতে যোগাযোগ করবে — সম্পূর্ণ ঐচ্ছিক।`) };
}

/**
 * V4.5: friendly "gift ordering isn't available right now" reply, used at
 * flow START (before any details are collected) and as the confirm-time
 * backstop wording. Offers the optional lead/contact alternative.
 */
function giftUnavailableReply(lang: Lang): GiftFlowReply {
  return { done: true, quickReplies: [], reply: txt(lang,
    "I'm sorry — gift ordering isn't available at this shop right now, so I can't place a gift order for you at the moment. If you'd like, tell me your name, phone and email and the shop will contact you to help arrange a gift — completely optional. In the meantime, I can still show you products that would make a great gift!",
    "দুঃখিত — এই শপে এই মুহূর্তে গিফট অর্ডার করা যাচ্ছে না, তাই এখন আপনার জন্য গিফট অর্ডার দিতে পারছি না। আপনি চাইলে আপনার নাম, ফোন ও ইমেইল বলুন — শপ উপহারের ব্যবস্থা করতে যোগাযোগ করবে — সম্পূর্ণ ঐচ্ছিক। এর মধ্যে, উপহার হিসেবে ভালো হবে এমন পণ্য দেখিয়ে দিতে পারি!") };
}

export const GiftService = {
  hasFlow(key: string) { return flows.has(key); },

  async handle(clientKey: string, key: string, input: GiftFlowInput): Promise<GiftFlowReply> {
    const lang = input.language;

    // Flow start: licence gate, then the operational switch.
    if (!flows.has(key)) {
      const gate = await LicenseService.isFeatureEnabled(clientKey, "chatbotGift");
      if (!gate.enabled) return { done: true, quickReplies: [], reply: txt(lang,
        "Gift mode is not enabled for this shop.",
        "এই শপে গিফট মোড চালু নেই।") };
      // V4.5: check the Settings → Chatbot gift-ordering switch BEFORE
      // collecting any details. Before V4.5 the flow happily collected
      // recipient/occasion/budget/address and only failed at confirm with
      // an internal-sounding explanation — a wasted, frustrating journey.
      // Switch off → friendly stop right here + optional lead alternative.
      if (!(await currentGiftOrderEnabled())) {
        try { await (LeadsService as any).setPendingLeadAsk(key, { productInterest: undefined, channel: "web", source: "gift" }); } catch { /* best-effort */ }
        return giftUnavailableReply(lang);
      }
      const fresh: Flow = { ...createGiftFlow() };
      flows.set(key, fresh);
      return { done: false, quickReplies: [], reply: recipientPrompt(lang) };
    }

    let state: Flow = flows.get(key) as Flow;
    const prev = state.step;

    // Product step: resolve a number pick from the suggestion list, or a
    // typed name via search — the pure flow only stores raw text.
    if (prev === "product") {
      const text = input.message.trim();
      let chosen: ShopProduct | undefined;
      const n = Number(text);
      if (Number.isInteger(n) && state.suggestions && state.suggestions[n - 1]) chosen = state.suggestions[n - 1];
      if (!chosen && text) {
        try { const found = await ShopConnectorService.searchProducts(text); if (found && found[0]) chosen = found[0]; } catch { /* none */ }
      }
      if (!chosen) {
        flows.set(key, state);
        // V4.5: phrase as a pick prompt (the customer may simply have
        // repeated an earlier answer) — not a "not found in this shop"
        // search failure.
        const count = (state.suggestions || []).length;
        return { done: false, quickReplies: (state.suggestions || []).map(p => p.name).slice(0, 5), reply: txt(lang,
          `Let's pick from the gift ideas above — tap one, reply with its number${count ? ` (1–${count})` : ""}, or type a different product name and I'll check it for you.`,
          `উপরের গিফট আইডিয়াগুলো থেকে বেছে নিন — একটিতে চাপ দিন, নম্বর লিখুন${count ? ` (১–${count})` : ""}, অথবা অন্য পণ্যের নাম লিখুন, আমি দেখে দিচ্ছি।`) };
      }
      state = { ...state, productRef: chosen.slug || chosen.id, productName: chosen.name, productPrice: chosen.price, step: "wrap", suggestions: undefined };
      flows.set(key, state);
      return wrapPrompt(lang, state);
    }

    // V4.5 wrap step: parse the tier here so an unparseable answer gets a
    // clear re-ask (and typos like "premimum" resolve to Premium) instead
    // of silently defaulting to Standard.
    if (prev === "wrap") {
      const tier = parseWrapTier(input.message);
      if (!tier) {
        flows.set(key, state);
        const fees = await currentFees();
        return { done: false, quickReplies: ["Standard", "Premium"], reply: txt(lang,
          `Sorry, I didn't catch that — please choose one of the two wrap options:\n1. Standard wrap — ${money(fees.standard)}\n2. Premium wrap — ${money(fees.premium)}\nReply "Standard" or "Premium" (or 1 / 2).`,
          `দুঃখিত, ঠিক বুঝতে পারিনি — দুটি মোড়কের একটি বেছে নিন:\n১. স্ট্যান্ডার্ড মোড়ক — ${money(fees.standard)}\n২. প্রিমিয়াম মোড়ক — ${money(fees.premium)}\n"Standard" বা "Premium" লিখুন (অথবা ১ / ২)।`) };
      }
      state = { ...state, wrapTier: tier, step: "message" };
      flows.set(key, state);
      return { done: false, quickReplies: [], reply: messagePrompt(lang) };
    }

    // V4.6 address step: a phone number is REQUIRED to place a guest
    // order, and the address answer often carries none (the user's live
    // V4.5 test gave just "Dhaka"). Before V4.6 the flow advanced to the
    // confirm anyway; finishConfirmed then could not place the order and
    // blamed "gift ordering isn't available" — a wrong reason that made
    // the V4.5 start-check look broken. Now: keep the address, stay on
    // the step, and ask for the phone on its own.
    if (prev === "address") {
      const phone = parsePhone(input.message) || state.phone || input.phone;
      if (!phone) {
        const withAddress = input.message.trim() && !state.address ? { ...state, address: input.message.trim() } : state;
        flows.set(key, withAddress);
        return { done: false, quickReplies: [], reply: addressPhonePrompt(lang) };
      }
      const applied = applyGiftInput(state, input.message);
      // If we already hold an address and this message was basically just
      // the phone number (the follow-up ask), keep the real address —
      // applyGiftInput would otherwise overwrite it with the number.
      const restText = input.message.replace(/[\d\s+\-()]/g, "").trim();
      const address = state.address && restText.length < 5 ? state.address : applied.address;
      state = { ...applied, phone, address };
      flows.set(key, state);
      return confirmPrompt(lang, state);
    }

    const suggestions = state.suggestions;
    state = { ...applyGiftInput(state, input.message), suggestions };
    flows.set(key, state);

    // Restart after a "no" at confirm: back to the recipient prompt.
    if (prev === "confirm" && state.step === "recipient") return { done: false, quickReplies: [], reply: recipientPrompt(lang) };
    if (state.step === "occasion") return { done: false, quickReplies: [], reply: occasionPrompt(lang) };
    if (state.step === "budget") return { done: false, quickReplies: [], reply: budgetPrompt(lang) };
    if (state.step === "product") {
      // Just entered the product step (budget was set) — or stayed on it
      // because no amount was parsed (then step is still "budget", handled
      // above). Fetch suggestions now.
      if (prev === "budget") { const r = await productPrompt(lang, state); flows.set(key, state); return r; }
      return { done: false, quickReplies: [], reply: budgetPrompt(lang) };
    }
    if (state.step === "wrap") return wrapPrompt(lang, state);
    if (state.step === "message") return { done: false, quickReplies: [], reply: messagePrompt(lang) };
    if (state.step === "address") return { done: false, quickReplies: [], reply: addressPrompt(lang) };
    if (state.step === "confirm") return confirmPrompt(lang, state);
    if (state.step === "done" && state.confirmed) return finishConfirmed(clientKey, key, lang, state, input);

    flows.delete(key);
    return { done: true, quickReplies: [], reply: txt(lang, "That gift flow has finished. Tell me if you need anything else.", "গিফট প্রক্রিয়া শেষ হয়েছে। আর কিছু দরকার হলে বলুন।") };
  },
};
