// Smoke checks against the COMPILED output (run `npm run build` first).
// They exercise pure logic only - no DB, shop, AI or web-search calls.
import assert from "node:assert";
import { resolveShippingFee } from "../dist/app/modules/ShopConnector/shipping.js";
import { isCacheFresh } from "../dist/app/modules/Knowledge/knowledge.service.js";
import { detectIntent, plausibleProductQuery } from "../dist/app/modules/Chat/chat.intent.js";
import { resolveVisionModel } from "../dist/app/modules/Ai/ai.client.js";
import { normaliseCategoryNames } from "../dist/app/modules/ShopConnector/shopconnector.service.js";
import { detectLanguage, quickRepliesFor } from "../dist/app/modules/Language/language.js";
import { selectRelated } from "../dist/app/modules/Recommend/recommend.js";
import { isExpired, retentionExpiresAt } from "../dist/app/modules/ImageSearch/storage.js";
import { applyReturnInput, createReturnFlow, mapReturnReason, markVerified } from "../dist/app/modules/Returns/returns.flow.js";
import { PHONE_VERIFICATION_UNAVAILABLE_EN, phoneVerificationAttemptedButUnavailable, phoneVerificationUnavailable } from "../dist/app/modules/Verification/verification.js";
import { asArray } from "../dist/app/modules/ShopConnector/shopconnector.service.js";
import { shopConfig } from "../dist/config/shop.config.js";
import { shouldNotify, isValidContact } from "../dist/app/modules/StockAlerts/stockalerts.js";
import { hashClientKey, resolveClientConfigFromList, sanitiseClient } from "../dist/app/modules/Admin/admin.service.js";
import { isVerified, parseVerificationInput } from "../dist/app/modules/Verification/verification.js";
import { normaliseOrder } from "../dist/app/modules/ShopConnector/shopconnector.service.js";
import { resolveSettings, publicConfigFrom, parseShopMe, isShopAdmin, adminViewFrom, sanitiseIncomingValues } from "../dist/app/modules/Settings/settings.service.js";
import { envSettingFallbacks } from "../dist/config/settings.config.js";
import { normaliseCouponEligibility } from "../dist/app/modules/ShopConnector/shopconnector.service.js";
// V4 imports
import { normaliseCart, normaliseProduct, normaliseReviews } from "../dist/app/modules/ShopConnector/shopconnector.service.js";
import { summariseReviews, extractPhrases } from "../dist/app/modules/Reviews/reviews.js";
import { estimateDiscount, cartLineTotal } from "../dist/app/modules/Shopping/shopping.js";
import { applyGiftInput, createGiftFlow, parseWrapTier } from "../dist/app/modules/Gift/gift.flow.js";
import { giftFeesFrom } from "../dist/app/modules/Gift/gift.service.js";
import { menuFor, parseMenuJson, DEFAULT_MENU } from "../dist/app/modules/Menu/menu.js";
import { isLeadDecline, mergeLeadFields, normalisePhone, parseLeadDetails } from "../dist/app/modules/Leads/leads.js";
import { toCsv, EXPORT_DATASETS } from "../dist/app/modules/Exports/exports.js";
import { verifySignature, parseWebhookEvents, buildQuickReplies } from "../dist/app/modules/Facebook/facebook.js";
import { isFbConfigured } from "../dist/app/modules/Facebook/facebook.config.js";
import { createHmac } from "node:crypto";
// shipping: fallback inside 70 / outside 130, free over 4000
assert.equal(resolveShippingFee({}, "inside", 500).fee, 70);
assert.equal(resolveShippingFee({}, "outside", 500).fee, 130);
assert.equal(resolveShippingFee({}, "inside", 4500).fee, 0);
assert.equal(resolveShippingFee({ shipping_inside_business_city: 60 }, "inside", 100).fee, 60);
// cache freshness: <30 days fresh, older stale
const now = new Date("2026-11-28T00:00:00Z");
assert.equal(isCacheFresh(new Date("2026-11-20T00:00:00Z"), 30, now), true);
assert.equal(isCacheFresh(new Date("2026-10-01T00:00:00Z"), 30, now), false);
// intents (V1)
assert.equal(detectIntent("What is a humidifier good for?").intent, "usefulness");
assert.equal(detectIntent("Track my parcel ABCD123456").intent, "tracking");
assert.equal(detectIntent("How much is shipping?").intent, "shipping");
assert.equal(detectIntent("Tell me about refunds and exchanges").intent, "return_policy"); // V3: "return this item" is now the creation flow, tested below
// intents (V2)
assert.equal(detectIntent("Where is my order ORD-12345?").intent, "order_tracking");
assert.equal(detectIntent("Any coupon code today?").intent, "coupons");
assert.equal(detectIntent("Is there a flash sale?").intent, "flash_sale");
assert.equal(detectIntent("Recommend something similar").intent, "recommend");
assert.equal(detectIntent("How do I checkout from my cart?").intent, "cart_help");
assert.equal(detectIntent("শিপিং খরচ কত?").intent, "shipping");
// V2 language detection: Bengali script + romanised words -> bn, plain English -> en
assert.equal(detectLanguage("শিপিং খরচ কত?"), "bn");
assert.equal(detectLanguage("আমি একটি পণ্য কিনতে চাই"), "bn");
assert.equal(detectLanguage("How much is shipping?"), "en");
assert.equal(detectLanguage("Hello, I want to buy this"), "en");
assert.ok(quickRepliesFor("bn")[0].includes("পণ্য"));
assert.ok(quickRepliesFor("en")[0].toLowerCase().includes("product"));
// V2 recommendations: same category/brand first, in-stock first, anchor excluded
const anchor = { id: "1", name: "Red T-shirt", category: "Clothing", brand: "Acme", stock: 5 };
const pool = [
  anchor,
  { id: "2", name: "Blue T-shirt", category: "Clothing", stock: 0 },
  { id: "3", name: "Acme Shoes", brand: "Acme", stock: 3 },
  { id: "4", name: "Unrelated Lamp", category: "Home", stock: 9 },
  { id: "5", name: "Green T-shirt", category: "Clothing", stock: 2 },
];
const related = selectRelated(pool, anchor, 4);
assert.ok(!related.some(p => p.id === "1"), "anchor excluded");
assert.ok(!related.some(p => p.id === "4"), "unrelated excluded");
assert.ok(["3", "5"].includes(related[0].id) && related[0].stock > 0, "in-stock related product first");
assert.deepEqual(related.map(p => p.id).sort(), ["2", "3", "5"]);
// V2 image metadata / retention logic (no file is stored in the DB - metadata only)
const t0 = new Date("2026-11-28T00:00:00Z");
const exp = retentionExpiresAt(t0, 24);
assert.equal(exp.getTime() - t0.getTime(), 24 * 3600_000);
assert.equal(isExpired(exp, new Date("2026-11-28T12:00:00Z")), false);
assert.equal(isExpired(exp, new Date("2026-11-29T00:00:01Z")), true);
// V3 intents
assert.equal(detectIntent("I want to return this item").intent, "return_request");
assert.equal(detectIntent("Create a return request please").intent, "return_request");
assert.equal(detectIntent("What is your return policy?").intent, "return_policy");
assert.equal(detectIntent("Reorder my last order").intent, "reorder");
assert.equal(detectIntent("Notify me when this is back in stock").intent, "stock_alert");
// V3 verification rule (shared): jwt OR phone+orderNumber; order number alone NEVER verifies
assert.equal(isVerified({ shopJwt: "token" }), true);
assert.equal(isVerified({ phone: "01712345678", orderNumber: "ORD-1" }), true);
assert.equal(isVerified({ orderNumber: "ORD-1" }), false);
assert.equal(isVerified({ phone: "01712345678" }), false);
assert.equal(parseVerificationInput("my phone is 01712345678", "ORD-9").phone, "01712345678");
// V3 return flow state steps: verify -> item -> reason -> confirm -> done
// (V4 inserts a "mode" step after item: return vs exchange — see below.)
let flow = createReturnFlow();
assert.equal(flow.step, "verify");
flow = markVerified(flow, "ORD-1", ["Red T-shirt", "Blue Jeans"], "01712345678");
assert.equal(flow.step, "item");
flow = applyReturnInput(flow, "Red T-shirt");
assert.equal(flow.step, "mode"); assert.equal(flow.item, "Red T-shirt");
flow = applyReturnInput(flow, "Return / refund");
assert.equal(flow.step, "reason"); assert.equal(flow.mode, "return");
flow = applyReturnInput(flow, "Damaged");
assert.equal(flow.step, "confirm"); assert.equal(flow.reason, "Damaged");
flow = applyReturnInput(flow, "Yes, confirm");
assert.equal(flow.step, "done"); assert.equal(flow.confirmed, true);
// V4 exchange flow machine: item -> exchange_variant -> reason -> confirm -> done
let xflow = createReturnFlow();
xflow = markVerified(xflow, "ORD-1", ["Red T-shirt"], "01712345678");
xflow = applyReturnInput(xflow, "Red T-shirt");
assert.equal(xflow.step, "mode");
xflow = applyReturnInput(xflow, "Exchange for another size");
assert.equal(xflow.step, "exchange_variant"); assert.equal(xflow.mode, "exchange");
xflow = applyReturnInput(xflow, "Size L");
assert.equal(xflow.step, "reason"); assert.equal(xflow.replacementVariant, "Size L");
xflow = applyReturnInput(xflow, "Wrong size");
assert.equal(xflow.step, "confirm");
xflow = applyReturnInput(xflow, "Yes, confirm");
assert.equal(xflow.step, "done"); assert.equal(xflow.confirmed, true);
// V4 exchange preset (opened with "exchange…") skips the mode question
let pflow = { ...createReturnFlow(), mode: "exchange" };
pflow = markVerified(pflow, "ORD-1", ["Shoes"], "01712345678");
pflow = applyReturnInput(pflow, "Shoes");
assert.equal(pflow.step, "exchange_variant");
// V3 order normalisation feeds returns + reorder
const ord = normaliseOrder({ orderNumber: "ORD-1", status: "DELIVERED", items: [{ product: { publicId: "p1", name: "Red T-shirt", variants: [{ price: 500, stock: 2 }] }, quantity: 2 }] });
assert.equal(ord.items.length, 1); assert.equal(ord.items[0].name, "Red T-shirt"); assert.equal(ord.items[0].quantity, 2);
// V3 stock-alert matcher: in stock + not notified/ready -> notify
assert.equal(shouldNotify({ notified: false }, { stock: 3 }), true);
assert.equal(shouldNotify({ notified: false }, { stock: 0 }), false);
assert.equal(shouldNotify({ notified: true }, { stock: 3 }), false);
assert.equal(shouldNotify({ readyToNotify: true }, { stock: 3 }), false);
assert.equal(shouldNotify({ notified: false }, null), false);
assert.equal(isValidContact("01712345678"), true);
assert.equal(isValidContact("a@b.com"), true);
assert.equal(isValidContact("not-a-contact"), false);
// V3 client config resolution: find by key, sanitised — plaintext key never present
const rows = [{ id: "1", clientKey: "store-key-1234", shopName: "Store A", shopApiBaseUrl: "http://shop/api", features: { chatbot: true }, licenseStatus: "ACTIVE", config: {} }];
const resolved = resolveClientConfigFromList(rows, "store-key-1234");
assert.equal(resolved.shopName, "Store A");
assert.equal(resolved.clientKeyMasked, "••••1234");
assert.equal(resolved.clientKeyHash, hashClientKey("store-key-1234"));
assert.ok(!JSON.stringify(resolved).includes("store-key-1234"), "plaintext client key must never be returned");
assert.equal(resolveClientConfigFromList(rows, "missing"), null);
assert.equal(sanitiseClient(rows[0]).active, true);
// ---- V3.1 fixes (§1a, §3, §4) ----
// §1a: phone verification defaults OFF for this shop; the unavailable message
// is plain ("isn't available ... please log in"), never "check your number".
assert.equal(shopConfig.phoneVerificationEnabled, false);
assert.equal(phoneVerificationAttemptedButUnavailable({ phone: "01712345678", orderNumber: "ORD-1" }), true);
assert.equal(phoneVerificationAttemptedButUnavailable({ shopJwt: "token", phone: "01712345678" }), false);
assert.equal(phoneVerificationAttemptedButUnavailable({ orderNumber: "ORD-1" }), false);
const phoneMsg = phoneVerificationUnavailable("en");
assert.equal(phoneMsg, PHONE_VERIFICATION_UNAVAILABLE_EN);
assert.ok(phoneMsg.includes("isn't available") && phoneMsg.includes("log in"), "phone message must be plain");
assert.ok(!/check your number|could not verify/i.test(phoneMsg), "phone message must not blame the customer's number");
assert.ok(phoneVerificationUnavailable("bn").length > 10, "Bangla phone message present");
// §4: asArray reads the shop my-orders shape {total,page,limit,orders,counts}
const myOrdersPayload = { data: { total: 2, page: 1, limit: 10, orders: [{ orderNumber: "ORD-2" }, { orderNumber: "ORD-1" }], counts: {} } };
assert.deepEqual(asArray(myOrdersPayload).map(o => o.orderNumber), ["ORD-2", "ORD-1"]);
assert.deepEqual(asArray({ data: [{ id: 1 }] }).length, 1, "plain arrays still work");
// §3+§4: normaliseOrder keeps numeric order id and each item's orderItemId,
// so a re-fetched track response can feed shop return creation.
const ord31 = normaliseOrder({ id: 42, orderNumber: "ORD-9", status: "DELIVERED", items: [{ id: 7, product: { publicId: "p9", name: "Kettle", variants: [{ price: 900, stock: 1 }] }, quantity: 1 }] });
assert.equal(ord31.id, 42); assert.equal(ord31.items[0].orderItemId, 7); assert.equal(ord31.items[0].name, "Kettle");
// §3: return path default + reason enum mapping
assert.equal(shopConfig.paths.returnCreate, "/return-requests/create");
assert.equal(mapReturnReason("Damaged"), "DAMAGED");
assert.equal(mapReturnReason("Wrong item delivered"), "WRONG_ITEM");
assert.equal(mapReturnReason("Defective / not working"), "NOT_AS_DESCRIBED");
assert.equal(mapReturnReason("Changed my mind"), "CHANGED_MIND");
assert.equal(mapReturnReason("Other"), "OTHER");
assert.equal(mapReturnReason("something unexpected"), "OTHER");
// ---- V3.2 two-way settings ----
// precedence: shop > DB > env; secrets only from the shop-secrets source
const r32 = resolveSettings(
  { shopPublic: { chatbot_title: "Shop Title", chatbot_show: false }, shopSecrets: { chatbot_ai_api_key: "sk-shop-secret" },
    db: { chatbot_title: "DB Title", chatbot_greeting: "DB hello", chatbot_ai_api_key: "sk-db" } },
  { chatbot_title: "Env Title", chatbot_greeting: "Env hello", chatbot_ai_api_key: "sk-env", chatbot_backend_url: "https://env.example/api", chatbot_show: true });
assert.equal(r32.title, "Shop Title"); assert.equal(r32.sources.chatbot_title, "shop");
assert.equal(r32.greeting, "DB hello"); assert.equal(r32.sources.chatbot_greeting, "db");
assert.equal(r32.aiApiKey, "sk-shop-secret"); assert.equal(r32.sources.chatbot_ai_api_key, "shop");
assert.equal(r32.backendUrl, "https://env.example/api"); assert.equal(r32.sources.chatbot_backend_url, "env");
assert.equal(r32.show, false, "shop chatbot_show=false wins over env true");
// empty / whitespace shop values fall through to DB, then env
const r32b = resolveSettings({ shopPublic: { chatbot_title: "", chatbot_greeting: "   " }, db: { chatbot_title: "DB Title" } }, { chatbot_greeting: "Env hello" });
assert.equal(r32b.title, "DB Title"); assert.equal(r32b.greeting, "Env hello");
// public config NEVER contains a secret value or secret field
const pub32 = publicConfigFrom(r32);
assert.ok(!JSON.stringify(pub32).includes("sk-shop-secret"), "/api/config must never leak secrets");
assert.deepEqual(Object.keys(pub32).sort(), ["accentColor", "backendUrl", "defaultLanguage", "greeting", "presetLines", "primaryColor", "show", "title"]);
// admin view: secrets are set/not-set only
const view32 = adminViewFrom(r32);
const keyView = view32.find(v => v.key === "chatbot_ai_api_key");
assert.equal(keyView.isSet, true); assert.ok(!("value" in keyView), "secret value must not be in the admin view");
assert.equal(view32.find(v => v.key === "chatbot_title").value, "Shop Title");
// shop /auth/me parsing (real shop shape) + ADMIN-only gate
const meAdmin = parseShopMe({ success: true, data: { id: 1, email: "a@shop.test", role: "ADMIN", accountInfo: { firstName: "Ada", lastName: "Admin" } } });
assert.equal(meAdmin.name, "Ada Admin"); assert.equal(isShopAdmin(meAdmin), true);
assert.equal(parseShopMe({ data: { email: "s@shop.test", role: "SUPER_ADMIN", accountInfo: { displayName: "Boss" } } }).name, "Boss");
assert.equal(isShopAdmin(parseShopMe({ data: { email: "c@shop.test", role: "CUSTOMER", accountInfo: {} } })), false);
assert.equal(isShopAdmin(parseShopMe({ data: { email: "v@shop.test", role: "VENDOR", accountInfo: {} } })), false);
assert.equal(parseShopMe({ success: false }), null);
// incoming save values: blank secret dropped (keep existing), unknown keys dropped, boolean coerced
const san32 = sanitiseIncomingValues({ chatbot_title: "New", chatbot_ai_api_key: "", chatbot_show: 1, hacker_key: "x" });
assert.deepEqual(san32, { chatbot_title: "New", chatbot_show: true });
// ---- V4 pure logic ----
// intents
assert.equal(detectIntent("What are the reviews of Wireless Earbuds?").intent, "reviews");
assert.equal(detectIntent("I want to send a gift").intent, "gift");
assert.equal(detectIntent("Add Wireless Earbuds to cart").intent, "add_to_cart");
assert.equal(detectIntent("menu").intent, "menu");
const xIntent = detectIntent("I want to exchange this item for a different size");
assert.equal(xIntent.intent, "return_request"); assert.equal(xIntent.exchange, true);
assert.equal(detectIntent("Tell me about refunds and exchanges").intent, "return_policy"); // policy question stays policy
// product normalisation: full variants + numeric id (cart/gift/exchange need them)
const np4 = normaliseProduct({ id: 11, publicId: "p-earbuds", name: "Wireless Earbuds", slug: "wireless-earbuds", variants: [{ id: 111, name: "Black", price: 1500, stock: 5 }, { id: 112, name: "White", price: 1500, stock: 0 }] });
assert.equal(np4.id, "p-earbuds"); assert.equal(np4.numericId, 11);
assert.equal(np4.variants.length, 2); assert.equal(np4.variants[0].id, 111); assert.equal(np4.variants[0].label, "Black");
// reviews normalisation + digest: distribution counted, pros/cons are REAL phrases
const revSum = normaliseReviews({ data: { total: 3, ratingBreakdown: { 5: 2, 4: 1 }, averageRating: 4.7, reviews: [
  { rating: 5, title: "Great sound", body: "The sound quality is excellent and battery is great." },
  { rating: 4, body: "Comfortable to wear, delivery was fast." },
  { rating: 2, body: "The case feels cheap and pairing is slow." } ] } }, "p-earbuds");
assert.equal(revSum.count, 3); assert.equal(revSum.average, 4.7); assert.equal(revSum.breakdown[5], 2);
const digest = summariseReviews(revSum);
assert.ok(digest.pros.some(p => p.includes("sound quality is excellent")), "pros must quote real review text");
assert.ok(digest.cons.some(c => c.includes("feels cheap")), "cons must quote real review text");
assert.equal(extractPhrases([], ["good"]).length, 0, "no reviews -> no phrases, nothing invented");
// cart normalisation + totals
const cart4 = normaliseCart({ data: { items: [{ product: { publicId: "p1", name: "Earbuds" }, quantity: 2, price: 1500 }], subtotal: 3000 } });
assert.equal(cart4.items[0].name, "Earbuds"); assert.equal(cart4.subtotal, 3000);
assert.equal(cartLineTotal([{ price: 500, quantity: 2 }, { price: 300, quantity: 1 }]), 1300);
// coupon estimates: percentage, fixed, string forms, capped at subtotal
assert.equal(estimateDiscount({ discountType: "PERCENTAGE", discountValue: 10 }, 2000).discount, 200);
assert.equal(estimateDiscount({ discountType: "FIXED", discountValue: 150 }, 2000).discount, 150);
assert.equal(estimateDiscount({ discount: "10%" }, 1000).discount, 100);
assert.equal(estimateDiscount({ discountType: "PERCENTAGE", discountValue: 50 }, 100).discount, 50);
assert.equal(estimateDiscount({}, 1000).discount, 0);
// gift flow machine: recipient -> occasion -> budget -> product -> wrap -> message -> address -> confirm -> done
let g = createGiftFlow(); assert.equal(g.step, "recipient");
g = applyGiftInput(g, "My sister"); assert.equal(g.step, "occasion"); assert.equal(g.recipient, "My sister");
g = applyGiftInput(g, "Birthday"); assert.equal(g.step, "budget"); assert.equal(g.occasion, "Birthday");
g = applyGiftInput(g, "2000 taka"); assert.equal(g.step, "product"); assert.equal(g.budget, 2000);
g = applyGiftInput(g, "Wireless Earbuds"); assert.equal(g.step, "wrap");
g = applyGiftInput(g, "Premium"); assert.equal(g.step, "message"); assert.equal(g.wrapTier, "premium");
g = applyGiftInput(g, "Happy birthday!"); assert.equal(g.step, "address");
g = applyGiftInput(g, "House 1, Dhaka, phone 01712345678"); assert.equal(g.step, "confirm"); assert.equal(g.phone, "01712345678");
g = applyGiftInput(g, "Yes, confirm"); assert.equal(g.step, "done"); assert.equal(g.confirmed, true);
// V4.5 wrap-tier parsing: numbers as listed, names, and common typos —
// "premimum" (the user's live typo) must be Premium, never a silent
// Standard; unparseable input stays on the wrap step (re-ask).
assert.equal(parseWrapTier("premimum"), "premium", "V4.5: typo 'premimum' -> premium");
assert.equal(parseWrapTier("primium"), "premium");
assert.equal(parseWrapTier("standerd"), "standard");
assert.equal(parseWrapTier("1"), "standard"); assert.equal(parseWrapTier("2"), "premium");
assert.equal(parseWrapTier("Premium wrap"), "premium"); assert.equal(parseWrapTier("standard"), "standard");
assert.equal(parseWrapTier("প্রিমিয়াম"), "premium"); assert.equal(parseWrapTier("স্ট্যান্ডার্ড"), "standard");
assert.equal(parseWrapTier("banana"), null, "V4.5: unparseable wrap answer -> null (re-ask)");
let gw = { ...createGiftFlow(), step: "wrap" };
gw = applyGiftInput(gw, "premimum"); assert.equal(gw.step, "message"); assert.equal(gw.wrapTier, "premium", "V4.5: flow records the tier actually chosen");
gw = applyGiftInput({ ...createGiftFlow(), step: "wrap" }, "banana"); assert.equal(gw.step, "wrap", "V4.5: unparseable wrap answer stays on wrap step");
// gift fees: settings strings parsed, defaults 100/250 when unset
assert.deepEqual(giftFeesFrom({ giftWrapStandardFee: "120", giftWrapPremiumFee: "300" }), { standard: 120, premium: 300 });
assert.deepEqual(giftFeesFrom({ giftWrapStandardFee: "", giftWrapPremiumFee: "" }), { standard: 100, premium: 250 });
assert.deepEqual(giftFeesFrom(null), { standard: 100, premium: 250 });
// menu: defaults, localisation, JSON override + invalid fallback
assert.ok(menuFor("en").length >= 5); assert.equal(menuFor("en")[0].id, DEFAULT_MENU[0].id);
assert.ok(menuFor("bn")[0].label !== menuFor("en")[0].label, "menu labels localise");
assert.equal(parseMenuJson('[{"id":"x","labelEn":"X","message":"hi"}]').length, 1);
assert.equal(parseMenuJson("not json").length, DEFAULT_MENU.length);
// leads pure: parsing, decline, phone normalisation, merge (opt-in sticky)
const ld = parseLeadDetails("I am Rahim, phone 01712345678, email Rahim@Mail.com");
assert.equal(ld.phone, "01712345678"); assert.equal(ld.email, "rahim@mail.com"); assert.ok(/rahim/i.test(ld.name || ""));
assert.equal(parseLeadDetails("01712345678").phone, "01712345678");
assert.equal(isLeadDecline("No thanks"), true); assert.equal(isLeadDecline("না, লাগবে না"), true); assert.equal(isLeadDecline("Yes please"), false);
assert.equal(normalisePhone("+880 1712-345678"), "+8801712345678");
const mergedLead = mergeLeadFields({ name: "Rahim", phone: "01712345678", optIn: true }, { name: "", productInterest: "Earbuds", optIn: false });
assert.equal(mergedLead.name, "Rahim"); assert.equal(mergedLead.productInterest, "Earbuds"); assert.equal(mergedLead.optIn, true);
// exports: dataset list + CSV escaping
assert.deepEqual([...EXPORT_DATASETS], ["leads", "conversations", "unanswered", "stock-alerts", "returns", "analytics"]);
const csv4 = toCsv([{ name: 'A, "B"', phone: "01712345678" }, { name: "C", phone: "018", extra: "x\ny" }]);
assert.ok(csv4.split("\n")[0].includes("name") && csv4.includes('"A, ""B"""'), "CSV quotes/commas escaped");
assert.ok(csv4.includes('"x\ny"'), "CSV newlines quoted");
// facebook pure: signature verify, webhook parsing (own-page + echo skipped), quick replies cap, inert default
const rawBody = JSON.stringify({ object: "page", entry: [] });
const sig = "sha256=" + createHmac("sha256", "app-secret").update(rawBody).digest("hex");
assert.equal(verifySignature(rawBody, sig, "app-secret"), true);
assert.equal(verifySignature(rawBody, sig, "wrong-secret"), false);
assert.equal(verifySignature(rawBody, undefined, "app-secret"), false);
const parsed = parseWebhookEvents({ object: "page", entry: [{ id: "PAGE1", changes: [
  { field: "feed", value: { item: "comment", verb: "add", comment_id: "c1", post_id: "p1", from: { id: "u1", name: "Rahim" }, message: "Price please" } },
  { field: "feed", value: { item: "comment", verb: "add", comment_id: "c2", post_id: "p1", from: { id: "PAGE1", name: "Page" }, message: "own reply" } } ],
  messaging: [
    { sender: { id: "u2" }, message: { mid: "m1", text: "Hello" } },
    { sender: { id: "u2" }, message: { mid: "m2", text: "echo", is_echo: true } },
    { sender: { id: "u3" }, postback: { payload: "ORDER:p-earbuds" } } ] }] });
assert.equal(parsed.comments.length, 1, "own-page comment skipped"); assert.equal(parsed.comments[0].commentId, "c1");
assert.equal(parsed.messages.length, 2, "echo skipped"); assert.equal(parsed.messages[1].postbackPayload, "ORDER:p-earbuds");
assert.equal(buildQuickReplies(Array.from({ length: 20 }, (_, i) => `L${i}`)).length, 13, "quick replies capped at 13");
assert.equal(isFbConfigured(), false, "FB module inert when env unconfigured");
// settings: V4 keys resolve with shop > DB > env like the rest
const rV4 = resolveSettings({ shopPublic: { chatbot_gift_wrap_standard_fee: "150" }, db: { chatbot_menu_enabled: "false" } },
  { chatbot_gift_wrap_standard_fee: "999", chatbot_menu_enabled: true, chatbot_fb_enabled: false });
assert.equal(rV4.giftWrapStandardFee, "150"); assert.equal(rV4.menuEnabled, false); assert.equal(rV4.fbEnabled, false);
// ---- V4.3 pure ----
// gift switch precedence: shop > DB > env > FALSE (never defaults on)
assert.equal(resolveSettings({ shopPublic: { chatbot_gift_order_enabled: true } }, { chatbot_gift_order_enabled: false }).giftOrderEnabled, true, "V4.3: shop ON beats env false");
assert.equal(resolveSettings({ shopPublic: { chatbot_gift_order_enabled: false } }, { chatbot_gift_order_enabled: true }).giftOrderEnabled, false, "V4.3: shop OFF beats env true");
assert.equal(resolveSettings({}, { chatbot_gift_order_enabled: true }).giftOrderEnabled, true, "V4.3: env fallback true when shop is silent");
assert.equal(resolveSettings({ db: { chatbot_gift_order_enabled: "true" } }, { chatbot_gift_order_enabled: false }).giftOrderEnabled, true, "V4.3: DB override beats env false");
assert.equal(resolveSettings({}, {}).giftOrderEnabled, false, "V4.3: ALL-UNSET gift switch resolves FALSE");
assert.equal(resolveSettings({}, envSettingFallbacks).giftOrderEnabled, false, "V4.3: default env fallbacks (SHOP_GIFT_ORDER_ENABLED unset) resolve FALSE");
// shop path defaults: public categories = tree; coupon eligibility paths exist
assert.equal(shopConfig.paths.categories, "/categories/tree", "V4.3: categories default is the public tree endpoint");
assert.equal(shopConfig.paths.couponEligibility, "/coupons/coupon-eligibility/{code}");
assert.equal(shopConfig.paths.couponGuestEligibility, "/coupons/guest/coupon-eligibility/{code}");
// eligibility normalisation: shop totalDiscount wins; errors keep the shop message
const neOk = normaliseCouponEligibility(200, { success: true, data: { eligible: true, totalDiscount: 150, details: [{ couponDiscount: 150 }] } });
assert.equal(neOk.eligible, true); assert.equal(neOk.discount, 150);
const ne404 = normaliseCouponEligibility(404, { success: false, message: "Coupon not found" });
assert.equal(ne404.eligible, false); assert.equal(ne404.message, "Coupon not found");
console.log("SMOKE OK (V4.3 pure): gift-switch precedence incl. all-unset=false, categories/eligibility path defaults, eligibility normalisation");
// ---- V4.4 pure ----
// intent routing: browse + about no longer fall into literal product search
assert.equal(detectIntent("Show me products").intent, "browse", "V4.4: 'Show me products' browses the catalogue");
assert.equal(detectIntent("What products do you have?").intent, "browse");
assert.equal(detectIntent("What do you sell?").intent, "browse");
assert.equal(detectIntent("পণ্য দেখান").intent, "browse", "V4.4: Bangla quick reply browses");
assert.equal(detectIntent("are you a chat bot").intent, "about", "V4.4: smalltalk about the bot");
assert.equal(detectIntent("what do you server").intent, "about", "V4.4: 'what do you serve' (user's typo) is about");
assert.equal(detectIntent("serve").intent, "about");
assert.equal(detectIntent("Who are you?").intent, "about");
assert.equal(detectIntent("Do you have a unicorn plush toy?").intent, "product_search", "V4.4: real product requests still search");
assert.equal(detectIntent("Wireless Earbuds price").intent, "product_search");
// lead-pitch gate: plausible product names only — never filler/gibberish
assert.equal(plausibleProductQuery("unicorn plush toy"), true);
assert.equal(plausibleProductQuery("Do you have a unicorn plush toy?"), true);
assert.equal(plausibleProductQuery("shoes"), true);
assert.equal(plausibleProductQuery("show me"), false, "V4.4: filler-only is not a product");
assert.equal(plausibleProductQuery("asdfgh"), false, "V4.4: keyboard mash is not a product");
assert.equal(plausibleProductQuery("xqzw jkpl"), false, "V4.4: vowel-less gibberish is not a product");
// ---- V4.5 pure: transcript regressions at the intent layer ----
// "Track my shipment" (the widget's own chip) is tracking with NO number —
// the service asks for the number; it is never a product search.
assert.equal(detectIntent("Track my shipment").intent, "tracking", "V4.5: chip label 'Track my shipment' -> tracking");
assert.equal(detectIntent("Track my shipment").trackingNumber, undefined, "V4.5: no number yet -> ask state");
assert.equal(detectIntent("Track my parcel").intent, "tracking");
assert.equal(detectIntent("আমার পার্সেল ট্র্যাক করুন").intent, "tracking", "V4.5: Bangla chip -> tracking");
assert.equal(detectIntent("Track my order").intent, "order_tracking");
assert.equal(detectIntent("অর্ডার ট্র্যাক করুন").intent, "order_tracking", "V4.5: Bangla chip -> order_tracking");
assert.equal(detectIntent("Track my parcel ABCD123456").intent, "tracking", "V4.5: numbered tracking still direct");
assert.equal(detectIntent("Track my parcel ABCD123456").trackingNumber, "ABCD123456");
// capabilities questions are conversation, in every word order
assert.equal(detectIntent("what else you can do").intent, "about", "V4.5: user's exact phrasing -> about");
assert.equal(detectIntent("What else can you do?").intent, "about");
assert.equal(detectIntent("How can you help me?").intent, "about");
assert.equal(detectIntent("What services do you offer?").intent, "about");
assert.equal(detectIntent("what can you do").intent, "about");
// the symbol-prefixed menu label still opens the menu
assert.equal(detectIntent("☰ মেনু").intent, "menu", "V4.5: '☰ মেনু' -> menu");
assert.equal(detectIntent("Talk to support").intent, "human");
// plausibility gate rejects service phrases + question forms outright
assert.equal(plausibleProductQuery("Track my shipment"), false, "V4.5: tracking phrase is not a product");
assert.equal(plausibleProductQuery("what else you can do"), false, "V4.5: capabilities question is not a product");
assert.equal(plausibleProductQuery("are you a chat bot"), false);
assert.equal(plausibleProductQuery("serve"), false, "V4.5: single generic word is not a product");
assert.equal(plausibleProductQuery("track pants"), true, "V4.5: 'track pants' is still a product");
console.log("SMOKE OK (V4.5 pure): chip-label routing, tracking-without-number intent, capabilities intent, plausibility rejects service/question forms");
// vision model derivation: explicit wins; anthropic/gemini use the chat
// model; openai-compatible derives a multimodal default
assert.equal(resolveVisionModel("openai-compatible", "gpt-4o-mini", ""), "gpt-4o-mini");
assert.equal(resolveVisionModel("openai-compatible", "gpt-3.5-turbo", ""), "gpt-4o-mini", "V4.4: text-only chat model -> derived vision default");
assert.equal(resolveVisionModel("openai-compatible", "gpt-3.5-turbo", "gpt-4o"), "gpt-4o", "V4.4: explicit vision model wins");
assert.equal(resolveVisionModel("anthropic", "claude-sonnet-4-5", ""), "claude-sonnet-4-5");
assert.equal(resolveVisionModel("gemini", "gemini-2.0-flash", ""), "gemini-2.0-flash");
// category normalisation: tree roots, flat lists, wrappers, dedupe + cap
assert.deepEqual(normaliseCategoryNames({ data: [{ name: "Electronics", children: [{ name: "Phones" }] }, { name: "Fashion" }] }), ["Electronics", "Fashion"]);
assert.deepEqual(normaliseCategoryNames({ data: { categories: ["Home", "Home", "Kitchen"] } }), ["Home", "Kitchen"]);
assert.deepEqual(normaliseCategoryNames(null), []);
console.log("SMOKE OK (V4.4 pure): browse/about intents, lead-pitch plausibility gate, vision model derivation, category normalisation");
console.log("SMOKE OK: shipping, cache freshness, intent detection, V2 language detection, recommendations, image retention, V3 return flow, verification, stock-alert matcher, client config resolution, V3.1 phone message / orders key / order ids / reason enum all passed");
console.log("SMOKE OK (V4 pure): intents, variants, reviews digest (real phrases only), cart/coupon maths, gift flow + fees, menu, lead parsing/merge, CSV export, FB signature/parsing/inert all passed");

// ---- V4 service-level smoke against a STUB shop on the default port ----
// The stub implements the reference shop's contracts (products, reviews,
// my-orders, cart, coupons, /auth/me). No real shop/DB/Meta is involved:
// chatbot persistence fails gracefully to its in-memory fallbacks.
import { createServer } from "node:http";
const CATALOGUE = [
  { id: 11, publicId: "p-earbuds", name: "Wireless Earbuds", slug: "wireless-earbuds", variants: [{ id: 111, name: "Black", price: 1500, stock: 5 }, { id: 112, name: "White", price: 1500, stock: 0 }] },
  { id: 22, publicId: "p-tshirt", name: "Cotton T-Shirt", slug: "cotton-t-shirt", variants: [{ id: 221, name: "Size M", price: 800, stock: 2 }, { id: 222, name: "Size L", price: 800, stock: 3 }] },
  { id: 33, publicId: "p-mug", name: "Coffee Mug", slug: "coffee-mug", variants: [{ id: 331, name: "Standard", price: 500, stock: 0 }] },
];
const stubShop = createServer((req, res) => {
  const u = new URL(req.url, "http://localhost:5100");
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const p = u.pathname.replace(/^\/api/, "");
  // V4.3: the real shop's auth middleware passes Authorization VERBATIM to
  // jwt.verify — a Bearer prefix is a 401 there, so the stub rejects it too.
  if ((req.headers.authorization || "").startsWith("Bearer")) return send(401, { success: false, message: "stub: Bearer token rejected" });
  if (p === "/site-settings") return send(200, { success: true, data: {} });
  if (p === "/products") {
    const q = (u.searchParams.get("search") || "").toLowerCase();
    const tokens = q.split(/\s+/).filter(t => t.length > 2);
    const hits = !tokens.length ? CATALOGUE : CATALOGUE.filter(prod => tokens.some(t => prod.name.toLowerCase().includes(t)));
    return send(200, { success: true, data: { products: hits } });
  }
  const byId = p.match(/^\/products\/publicId\/(.+)$/); if (byId) { const prod = CATALOGUE.find(x => x.publicId === byId[1]); return prod ? send(200, { success: true, data: prod }) : send(404, { success: false }); }
  const bySlug = p.match(/^\/products\/slug\/(.+)$/); if (bySlug) { const prod = CATALOGUE.find(x => x.slug === bySlug[1]); return prod ? send(200, { success: true, data: prod }) : send(404, { success: false }); }
  const rev = p.match(/^\/reviews\/product\/(.+)$/);
  if (rev) {
    if (rev[1] === "p-earbuds") return send(200, { success: true, data: { total: 3, ratingBreakdown: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 2 }, averageRating: 4.7, reviews: [
      { rating: 5, title: "Great sound", body: "The sound quality is excellent and battery is great." },
      { rating: 4, body: "Comfortable to wear, delivery was fast." },
      { rating: 5, body: "Best value for money, I recommend it." } ] } });
    return send(200, { success: true, data: { total: 0, ratingBreakdown: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, reviews: [] } });
  }
  if (p === "/auth/me") {
    const t = req.headers.authorization || "";
    if (t === "admin-token") return send(200, { success: true, data: { id: 1, email: "a@shop.test", role: "ADMIN", accountInfo: { displayName: "Admin" } } });
    if (t === "customer-token") return send(200, { success: true, data: { id: 2, email: "c@shop.test", role: "CUSTOMER", accountInfo: { displayName: "Customer" } } });
    return send(401, { success: false });
  }
  if (p === "/orders/my-orders") return send(200, { success: true, data: { total: 1, page: 1, limit: 10, orders: [{ id: 42, orderNumber: "ORD-1001", status: "DELIVERED", items: [] }], counts: {} } });
  if (p === "/orders/my-orders/track/ORD-1001") return send(200, { success: true, data: { id: 42, orderNumber: "ORD-1001", status: "DELIVERED", items: [{ id: 7, product: { publicId: "p-tshirt", name: "Cotton T-Shirt", variants: [{ price: 800, stock: 3 }] }, quantity: 1 }] } });
  if (p === "/cart" && req.method === "GET") return send(200, { success: true, data: { items: [{ product: { publicId: "p-earbuds", name: "Wireless Earbuds" }, quantity: 1, price: 1500 }], subtotal: 1500 } });
  if (p === "/cart/addItems" && req.method === "POST") return send(200, { success: true, data: { added: true } });
  // V4.3: NO public coupon list on the real shop (GET /coupons is
  // admin-only) — validation is per-code via the eligibility endpoints.
  const elig = p.match(/^\/coupons\/coupon-eligibility\/(.+)$/);
  if (elig && req.method === "GET") {
    const code = decodeURIComponent(elig[1]);
    if (code === "SAVE10") return send(200, { success: true, message: "Coupon is eligible", data: { eligible: true, message: "Coupon is eligible", details: [{ discountType: "PERCENTAGE", discountValue: 10, couponBaseTotal: 1500, couponDiscount: 150, finalAmount: 1350 }], totalDiscount: 150 } });
    if (code === "EXPIRED5") return send(400, { success: false, message: "Coupon has expired" });
    return send(404, { success: false, message: "Coupon not found" });
  }
  const gelig = p.match(/^\/coupons\/guest\/coupon-eligibility\/(.+)$/);
  if (gelig && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => {
      let items = []; try { items = JSON.parse(raw || "{}").items || []; } catch { /* bad json */ }
      const code = decodeURIComponent(gelig[1]);
      if (!items.length) return send(400, { success: false, message: "Cart is empty" });
      if (code === "SAVE10") return send(200, { success: true, message: "Coupon is eligible", data: { eligible: true, message: "Coupon is eligible", details: [{ discountType: "PERCENTAGE", discountValue: 10, couponBaseTotal: 1500, couponDiscount: 150, finalAmount: 1350 }], totalDiscount: 150 } });
      return send(404, { success: false, message: "Coupon not found" });
    });
    return;
  }
  if (p === "/categories/tree") return send(200, { success: true, data: [{ id: 1, name: "Electronics", children: [{ id: 3, name: "Audio" }] }, { id: 2, name: "Fashion", children: [] }] });
  if (p === "/flash-sales") return send(200, { success: true, data: [] });
  if (p === "/guest-checkout/place" && req.method === "POST") return send(200, { success: true, data: { orderNumber: "ORD-G-1", id: 99 } });
  return send(404, { success: false, message: "stub: not found" });
});
await new Promise(r => stubShop.listen(5100, r));
const { ChatService } = await import("../dist/app/modules/Chat/chat.service.js");
const { LeadsService } = await import("../dist/app/modules/Leads/leads.service.js");
const { ReturnsService, pendingReturnsMemory } = await import("../dist/app/modules/Returns/returns.service.js");
const { GiftService } = await import("../dist/app/modules/Gift/gift.service.js");
const { ExportsService } = await import("../dist/app/modules/Exports/exports.service.js");
const { requireAdmin } = await import("../dist/app/modules/Admin/admin.auth.js");
const { FacebookController } = await import("../dist/app/modules/Facebook/facebook.controller.js");
const CK = "smoke-client";
// reviews: real summary from stub reviews, nothing invented
const revReply = await ChatService.handle(CK, { message: "What are the reviews of Wireless Earbuds?", sessionId: "smoke-rev-1" });
assert.equal(revReply.intent, "reviews");
assert.ok(revReply.reply.includes("average 4.7/5"), "review average from shop data");
assert.ok(revReply.reply.includes("sound quality is excellent"), "review pros quote real text");
// menu payload rides the chat response
const menuReply = await ChatService.handle(CK, { message: "menu", sessionId: "smoke-menu-1" });
assert.ok(menuReply.actions.length >= 5, "menu actions present in chat reply");
// V4.4 browse: "Show me products" shows the catalogue (products + category
// names), never the literal-phrase not-found template, never a lead pitch
const browseReply = await ChatService.handle(CK, { message: "Show me products", sessionId: "smoke-browse-1" });
assert.equal(browseReply.intent, "browse", "V4.4: browse intent reaches the service");
assert.ok(browseReply.products.length >= 3, "V4.4: browse returns actual products");
assert.ok(browseReply.reply.includes("Electronics"), "V4.4: browse lists category names from /categories/tree");
assert.ok(!/could not find a product matching/i.test(browseReply.reply), "V4.4: browse never uses the not-found template");
assert.ok(!LeadsService.getPendingLeadAsk(`${CK}:smoke-browse-1`), "V4.4: browse sets NO lead ask");
// V4.4 smalltalk: answered as a conversation — no product search, no pitch
const aboutReply = await ChatService.handle(CK, { message: "are you a chat bot", sessionId: "smoke-about-1" });
assert.equal(aboutReply.intent, "about");
assert.ok(/virtual assistant|chatbot/i.test(aboutReply.reply), "V4.4: about reply describes the assistant");
assert.ok(!/could not find a product matching/i.test(aboutReply.reply), "V4.4: smalltalk never uses the not-found template");
assert.ok(!LeadsService.getPendingLeadAsk(`${CK}:smoke-about-1`), "V4.4: smalltalk sets NO lead ask");
const serveReply = await ChatService.handle(CK, { message: "serve", sessionId: "smoke-about-2" });
assert.ok(!/could not find a product matching/i.test(serveReply.reply) && !LeadsService.getPendingLeadAsk(`${CK}:smoke-about-2`), "V4.4: 'serve' gets conversation, not a pitch");
// V4.4 gibberish: falls through to conversation — no not-found, no pitch
const gibReply = await ChatService.handle(CK, { message: "xqzw jkpl", sessionId: "smoke-gib-1" });
assert.ok(!/could not find a product matching/i.test(gibReply.reply), "V4.4: gibberish never uses the not-found template");
assert.ok(!LeadsService.getPendingLeadAsk(`${CK}:smoke-gib-1`), "V4.4: gibberish sets NO lead ask");
// lead capture: value-first trigger on a not-carried product, then details, then saved + deduped
const leadTrigger = await ChatService.handle(CK, { message: "Do you have a unicorn plush toy?", sessionId: "smoke-lead-1" });
assert.ok(leadTrigger.reply.includes("doesn't carry"), "benefit explained before asking");
assert.ok(LeadsService.getPendingLeadAsk(`${CK}:smoke-lead-1`), "pending lead ask recorded");
const leadSaved = await ChatService.handle(CK, { message: "I am Rahim, phone 01712345678, email rahim@mail.com", sessionId: "smoke-lead-1" });
assert.ok(leadSaved.reply.includes("saved"), "lead save confirmed");
const leadsNow = await LeadsService.listLeads(CK, {});
const rahim = leadsNow.find(l => l.phone === "01712345678");
assert.ok(rahim && /unicorn/.test(rahim.productInterest || "") && rahim.email === "rahim@mail.com", "lead stored with product interest");
await LeadsService.upsertLead(CK, { phone: "01712345678", productInterest: "Earbuds", channel: "web" });
const leadsAfterMerge = await LeadsService.listLeads(CK, {});
assert.equal(leadsAfterMerge.filter(l => l.phone === "01712345678").length, 1, "leads dedupe by phone");
// lead decline never blocks and clears the ask
await ChatService.handle(CK, { message: "Do you have a dragon plush toy?", sessionId: "smoke-lead-2" });
const leadDeclined = await ChatService.handle(CK, { message: "No thanks", sessionId: "smoke-lead-2" });
assert.ok(!LeadsService.getPendingLeadAsk(`${CK}:smoke-lead-2`), "decline clears the ask");
assert.ok(!(await LeadsService.listLeads(CK, {})).some(l => /dragon/.test(l.productInterest || "")), "declined ask creates no lead");
// exchange: full verified flow against the stub shop, pending record typed EXCHANGE
const exKey = `${CK}:smoke-exc-1`;
const ex1 = await ReturnsService.handle(CK, exKey, { message: "I want to exchange this item", shopJwt: "customer-token", language: "en", exchangePreset: true });
assert.ok(/Which item/.test(ex1.reply), "exchange flow verifies order first");
const ex2 = await ReturnsService.handle(CK, exKey, { message: "1", shopJwt: "customer-token", language: "en" });
assert.ok(ex2.reply.includes("Size L"), "exchange offers stock-checked variants");
await ReturnsService.handle(CK, exKey, { message: "Size L", shopJwt: "customer-token", language: "en" });
const ex4 = await ReturnsService.handle(CK, exKey, { message: "Wrong size", shopJwt: "customer-token", language: "en" });
assert.ok(ex4.reply.includes("Exchange for: Size L"), "exchange confirm shows replacement");
const ex5 = await ReturnsService.handle(CK, exKey, { message: "Yes, confirm", shopJwt: "customer-token", language: "en" });
assert.ok((ex5.referenceId || "").startsWith("EXC-"), "exchange reference is EXC-");
const excRecord = pendingReturnsMemory[pendingReturnsMemory.length - 1];
assert.equal(excRecord.kind, "EXCHANGE"); assert.equal(excRecord.replacementVariant, "Size L");
// gift: V4.5 — in the smoke environment the Settings gift switch is OFF
// (stub shop publishes no chatbot_gift_order_enabled, env fallback unset),
// so the flow must stop at START in friendly customer language: no details
// collected, no flow state left open, no internal wording, lead offered.
// (The full switch-ON flow incl. wrap fees + confirm fee line is covered by
// tests/v43-stub.mjs shopon and tests/v45-transcript.mjs.)
const giftKey = `${CK}:smoke-gift-1`;
const gStart = await GiftService.handle(CK, giftKey, { message: "I want to send a gift", language: "en" });
assert.ok(/isn't available/i.test(gStart.reply), "V4.5: gift switch off stops the flow at start");
assert.ok(!/gift patch|not charged through notes/i.test(gStart.reply), "V4.5: no internal wording in the gift-unavailable reply");
assert.equal(gStart.done, true, "V4.5: switch-off gift reply ends the flow immediately");
assert.equal(GiftService.hasFlow(giftKey), false, "V4.5: no gift flow state is created when the switch is off");
assert.equal(LeadsService.getPendingLeadAsk(giftKey)?.source, "gift", "gift fallback offers lead capture");
// shopping: verified add-to-cart totals incl. shipping; guest asked to log in
const shopOk = await ChatService.handle(CK, { message: "Add to cart: Wireless Earbuds", sessionId: "smoke-shop-1", shopJwt: "customer-token", action: { type: "add_to_cart", productId: "p-earbuds", variantId: 111, quantity: 1 } });
assert.ok(shopOk.cart, "cart returned after add");
assert.equal(shopOk.cart.subtotal, 1500); assert.equal(shopOk.cart.grandTotal, 1570, "grand total = subtotal + shipping estimate");
const shopGuest = await ChatService.handle(CK, { message: "Add to cart: Wireless Earbuds", sessionId: "smoke-shop-2", action: { type: "add_to_cart", productId: "p-earbuds", variantId: 111, quantity: 1 } });
assert.ok(/log in/i.test(shopGuest.reply) && !shopGuest.cart, "guest is asked to log in, never a fake cart");
const couponOk = await ChatService.handle(CK, { message: "Apply coupon SAVE10", sessionId: "smoke-shop-1", shopJwt: "customer-token", subtotal: 1500, action: { type: "apply_coupon", code: "SAVE10" } });
assert.ok(couponOk.reply.includes("SAVE10"), "coupon applied by code");
assert.ok(couponOk.reply.includes("150"), "V4.3: coupon discount is the shop eligibility totalDiscount");
// V4.3 coupon eligibility: unknown code relays the SHOP's message (never a
// chatbot-invented verdict); expired code relays its message too
const couponBad = await ChatService.handle(CK, { message: "Apply coupon NOPE99", sessionId: "smoke-shop-1", shopJwt: "customer-token", action: { type: "apply_coupon", code: "NOPE99" } });
assert.ok(couponBad.reply.includes("Coupon not found"), "V4.3: unknown code -> shop's 404 message relayed");
const couponExpired = await ChatService.handle(CK, { message: "Apply coupon EXPIRED5", sessionId: "smoke-shop-1", shopJwt: "customer-token", action: { type: "apply_coupon", code: "EXPIRED5" } });
assert.ok(couponExpired.reply.includes("Coupon has expired"), "V4.3: inactive/expired code -> shop's 400 message relayed");
// V4.3 guest coupon: no items -> honest "check once something is in the
// cart" (never "invalid"); with items -> guest eligibility applies it
const couponGuestNoItems = await ChatService.handle(CK, { message: "Apply coupon SAVE10", sessionId: "smoke-shop-9", action: { type: "apply_coupon", code: "SAVE10" } });
assert.ok(/something in your cart/.test(couponGuestNoItems.reply) && !/isn't valid/.test(couponGuestNoItems.reply), "V4.3: guest without items gets the honest check-later message");
const couponGuest = await ChatService.handle(CK, { message: "Apply coupon SAVE10", sessionId: "smoke-shop-9", action: { type: "apply_coupon", code: "SAVE10", cartItems: [{ productId: 11, variantId: 111, quantity: 1 }] } });
assert.ok(couponGuest.reply.includes("SAVE10") && couponGuest.reply.includes("150"), "V4.3: guest eligibility with cart items applies the shop discount");
// V4.3 offers intent: no coupon list exists — the bot invites a code
const offersReply = await ChatService.handle(CK, { message: "Any coupon code today?", sessionId: "smoke-offers-1" });
assert.ok(/check it with the shop/.test(offersReply.reply), "V4.3: coupons intent invites a code instead of listing");
// exports: non-admin refused, admin allowed, CSV carries the lead data
const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, type() { return this; }, send(b) { this.body = b; return this; } });
const mockReq = (headers) => ({ header: (n) => headers[n.toLowerCase()], query: {}, params: {}, body: {} });
const resCustomer = mockRes();
assert.equal(await requireAdmin(mockReq({ "x-shop-jwt": "customer-token" }), resCustomer), false);
assert.equal(resCustomer.statusCode, 403, "non-admin shop user refused export access");
assert.equal(await requireAdmin(mockReq({ "x-shop-jwt": "admin-token" }), mockRes()), true, "shop ADMIN passes export auth");
const leadsExport = await ExportsService.getDataset(CK, "leads", {});
assert.ok(leadsExport.rows.some(r => r.phone === "01712345678"), "leads dataset contains the captured lead");
assert.ok(toCsv(leadsExport.rows).includes("01712345678"), "leads CSV contains the captured lead");
// facebook: webhook verify is inert (404) while unconfigured
const fbRes = mockRes();
FacebookController.verifyWebhook(mockReq({}), fbRes);
assert.equal(fbRes.statusCode, 404, "FB webhook inert when unconfigured");
// Platform diagnostics (optional WebCraft): /api/setup/status shape, no legacy single-shop checks
const setupAppModule = await import("../dist/app.js");
const setupApp = setupAppModule.default?.default || setupAppModule.default; // CJS interop: express app is on .default
const setupServer = await new Promise((resolve) => { const s = setupApp.listen(0, () => resolve(s)); });
const setupBase = `http://127.0.0.1:${setupServer.address().port}`;
const statusRes = await fetch(`${setupBase}/api/setup/status`);
assert.equal(statusRes.status, 200, "setup status responds 200");
const statusJson = await statusRes.json();
assert.equal(statusJson.success, true, "setup status success flag");
assert.ok(["ready", "action_needed"].includes(statusJson.overall), "setup overall is valid");
assert.ok(Array.isArray(statusJson.checks) && statusJson.checks.length >= 7, "setup checks array present");
for (const c of statusJson.checks) {
  assert.ok(["ok", "warn", "error"].includes(c.status), `setup check ${c.id} has a valid status`);
  assert.ok(c.id && c.label && c.detail, `setup check ${c.id} has id/label/detail`);
  if (c.status === "error") assert.ok(c.fix, `errored setup check ${c.id} carries a fix instruction`);
}
assert.ok(statusJson.checks.some(c => c.id === "license_mode"), "setup checks include licence enforcement");
assert.ok(statusJson.checks.some(c => c.id === "database"), "setup checks include database");
assert.ok(statusJson.checks.some(c => c.id === "webcraft"), "setup checks include optional WebCraft connection");
for (const legacy of ["client_key","shop_url","shop_reachable","ai_vision","web_search","product_index","facebook"])
  assert.ok(!statusJson.checks.some(c => c.id === legacy), `legacy single-shop check removed: ${legacy}`);
assert.ok(statusJson.links.admin.endsWith("/owner") || statusJson.links.admin === "/health", "admin link points at frontend Owner Console");
assert.equal(statusJson.links.health, "/health");
// Generic backend root (owner 17 Dec 2026): plain text only, no HTML —
// the separate frontend shows everything (home/owner/portal).
const rootRes = await fetch(`${setupBase}/`);
assert.equal(rootRes.status, 200, "root responds 200");
assert.ok((rootRes.headers.get("content-type") || "").includes("text/plain"), "root is plain text");
assert.match(await rootRes.text(), /^Chatbot backend server is running at port \d+$/, "root says server is running at port");
const apiRootRes = await fetch(`${setupBase}/api`);
assert.equal(apiRootRes.status, 200, "/api root responds 200");
assert.match(await apiRootRes.text(), /^Chatbot backend server is running at port \d+$/, "/api root says server is running at port");
for (const p of ["/admin", "/portal", "/setup"]) {
  const r = await fetch(`${setupBase}${p}`, { redirect: "manual" });
  assert.ok(r.status === 200 || r.status === 302, `${p} points at the frontend`);
  const body = r.status === 302 ? (r.headers.get("location") || "") : await r.text();
  assert.ok(!body.includes("<html"), `${p} serves no backend HTML`);
}
await new Promise(r => setupServer.close(r));
console.log("SMOKE OK (V4.2 setup + generic backend root): /api/setup/status shape, GET / and /api plain 'server is running at port', /admin /portal /setup point at frontend, no backend HTML");
stubShop.close();
console.log("SMOKE OK (V4 service): reviews from real shop data, menu payload, value-first lead capture + dedupe + decline, EXCHANGE pending record, V4.5 gift switch-off stop-at-start + friendly wording, cart totals + guest login gate, coupon, export auth + CSV, FB inert — all against a stub shop");
