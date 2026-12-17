// V4.3 stub-shop tests (run AFTER `npm run build`):
//   node tests/v43-stub.mjs shopon           — shop switch ON, env unset
//   node tests/v43-stub.mjs shopoff-envon     — shop switch OFF, env true (shop must win)
//   node tests/v43-stub.mjs envon-shopabsent  — shop silent, env true (fallback places)
// Covers: (a) raw-JWT connector calls against a Bearer-REJECTING stub shop
// (tracking, my-orders, return create, cart add/read); (b) coupon
// eligibility at the ShoppingService level; (c) gift-switch precedence at
// the SettingsService level + the full gift flow placing / not placing.
import assert from "node:assert";
import { createServer } from "node:http";

const scenario = process.argv[2] || "shopon";
const PORT = 5199;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`;
if (scenario === "shopon") delete process.env.SHOP_GIFT_ORDER_ENABLED;
else process.env.SHOP_GIFT_ORDER_ENABLED = "true";

const SETTINGS = scenario === "shopon"
  ? { chatbot_gift_order_enabled: true, chatbot_gift_wrap_standard_fee: "100", chatbot_gift_wrap_premium_fee: "250" }
  : scenario === "shopoff-envon"
    ? { chatbot_gift_order_enabled: false, chatbot_gift_wrap_standard_fee: "100", chatbot_gift_wrap_premium_fee: "250" }
    : {};
const EXPECT_ENABLED = scenario !== "shopoff-envon";

const CATALOGUE = [
  { id: 11, publicId: "p-earbuds", name: "Wireless Earbuds", slug: "wireless-earbuds", variants: [{ id: 111, name: "Black", price: 1500, stock: 5 }] },
];
const seenAuth = [];
let placeCalls = 0; let placeBody = "";

const stub = createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const p = u.pathname.replace(/^\/api/, "");
  const auth = req.headers.authorization || "";
  if (auth) seenAuth.push(auth);
  // The real shop passes Authorization verbatim to jwt.verify: Bearer = 401.
  if (auth.startsWith("Bearer")) return send(401, { success: false, message: "stub: Bearer rejected" });
  if (p === "/site-settings") return send(200, { success: true, data: SETTINGS });
  if (p === "/products") return send(200, { success: true, data: { products: CATALOGUE } });
  const bySlug = p.match(/^\/products\/slug\/(.+)$/); if (bySlug) { const prod = CATALOGUE.find(x => x.slug === bySlug[1]); return prod ? send(200, { success: true, data: prod }) : send(404, { success: false }); }
  const byId = p.match(/^\/products\/publicId\/(.+)$/); if (byId) { const prod = CATALOGUE.find(x => x.publicId === byId[1]); return prod ? send(200, { success: true, data: prod }) : send(404, { success: false }); }
  if (p === "/orders/my-orders/track/ORD-1") return send(200, { success: true, data: { id: 42, orderNumber: "ORD-1", status: "DELIVERED", items: [{ id: 7, product: { publicId: "p-earbuds", name: "Wireless Earbuds", variants: [{ price: 1500, stock: 5 }] }, quantity: 1 }] } });
  if (p === "/orders/my-orders") return send(200, { success: true, data: { total: 1, orders: [{ id: 42, orderNumber: "ORD-1", status: "DELIVERED", items: [] }] } });
  if (p === "/cart" && req.method === "GET") return send(200, { success: true, data: { items: [{ product: { publicId: "p-earbuds", name: "Wireless Earbuds" }, quantity: 1, price: 1500 }], subtotal: 1500 } });
  if (p === "/cart/addItems" && req.method === "POST") return send(200, { success: true, data: { added: true } });
  if (p === "/return-requests/create" && req.method === "POST") return send(200, { success: true, data: { id: 777 } });
  const elig = p.match(/^\/coupons\/coupon-eligibility\/(.+)$/);
  if (elig && req.method === "GET") {
    if (decodeURIComponent(elig[1]) === "SAVE10") return send(200, { success: true, message: "Coupon is eligible", data: { eligible: true, message: "Coupon is eligible", details: [{ discountType: "PERCENTAGE", discountValue: 10, couponBaseTotal: 1500, couponDiscount: 150, finalAmount: 1350 }], totalDiscount: 150 } });
    return send(404, { success: false, message: "Coupon not found" });
  }
  const gelig = p.match(/^\/coupons\/guest\/coupon-eligibility\/(.+)$/);
  if (gelig && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => {
      if (decodeURIComponent(gelig[1]) === "SAVE10") return send(200, { success: true, message: "Coupon is eligible", data: { eligible: true, message: "Coupon is eligible", details: [{ couponDiscount: 150 }], totalDiscount: 150 } });
      return send(404, { success: false, message: "Coupon not found" });
    });
    return;
  }
  if (p === "/guest-checkout/place" && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => { placeCalls++; placeBody = raw; send(200, { success: true, data: { orderNumber: "ORD-G-9", id: 99 } }); });
    return;
  }
  return send(404, { success: false, message: "stub: not found" });
});
await new Promise(r => stub.listen(PORT, r));

// Negative control: the stub really does reject Bearer (so the connector
// tests below would have FAILED on the V4.2 code).
const bearerProbe = await fetch(`http://127.0.0.1:${PORT}/api/cart`, { headers: { authorization: "Bearer customer-token" } });
assert.equal(bearerProbe.status, 401, "stub rejects Bearer (control)");

const { ShopConnectorService } = await import("../dist/app/modules/ShopConnector/shopconnector.service.js");
const { SettingsService } = await import("../dist/app/modules/Settings/settings.service.js");
const { ShoppingService, sessionCouponResults } = await import("../dist/app/modules/Shopping/shopping.service.js");
const { GiftService } = await import("../dist/app/modules/Gift/gift.service.js");
const CK = "v43-client";

// (c) gift-switch precedence at the service level
const resolved = await SettingsService.getResolved();
assert.equal(resolved.giftOrderEnabled, EXPECT_ENABLED, `scenario ${scenario}: giftOrderEnabled === ${EXPECT_ENABLED} (source: ${resolved.sources.chatbot_gift_order_enabled})`);
console.log(`V43 OK [${scenario}] (c) resolved giftOrderEnabled=${resolved.giftOrderEnabled} via source "${resolved.sources.chatbot_gift_order_enabled}"`);

if (scenario === "shopon") {
  // (a) raw-token connector calls succeed against the Bearer-rejecting stub
  const tracked = await ShopConnectorService.trackOrder("ORD-1", { shopJwt: "customer-token" });
  assert.ok(tracked && tracked.orderNumber === "ORD-1", "(a) order tracking succeeds with raw token");
  const prev = await ShopConnectorService.getPreviousOrder({ shopJwt: "customer-token" });
  assert.ok(prev && prev.items.length === 1, "(a) my-orders + re-track succeeds with raw token");
  const added = await ShopConnectorService.addToCart("customer-token", { productId: 11, variantId: 111, quantity: 1 });
  assert.ok(added, "(a) cart add succeeds with raw token");
  const cart = await ShopConnectorService.getCart("customer-token");
  assert.ok(cart && cart.items.length === 1 && cart.subtotal === 1500, "(a) cart read succeeds with raw token");
  const ret = await ShopConnectorService.createReturnRequest({ orderNumber: "ORD-1", item: "Wireless Earbuds", reason: "Damaged", orderId: 42, items: [{ orderItemId: 7, quantity: 1 }] }, "customer-token");
  assert.ok(ret && ret.id === 777, "(a) shop return creation succeeds with raw token (no silent RET- fallback)");
  const connectorAuth = seenAuth.filter(a => a !== "Bearer customer-token"); // exclude the control probe
  assert.ok(connectorAuth.length >= 5 && connectorAuth.every(a => a === "customer-token"), "(a) every authenticated call sent the RAW token");
  console.log("V43 OK [shopon] (a) tracking / my-orders / cart add+read / return create all succeed; all auth headers raw");

  // (b) coupon eligibility at the service level
  const okRes = await ShoppingService.applyCoupon(CK, { sessionId: "t1", code: "SAVE10", shopJwt: "customer-token", language: "en" });
  assert.equal(okRes.ok, true); assert.ok(okRes.reply.includes("150"), "(b) reply carries the shop's totalDiscount");
  assert.equal(sessionCouponResults.get(`${CK}:t1`)?.discount, 150, "(b) eligibility result stored on the session for cart totals");
  const badRes = await ShoppingService.applyCoupon(CK, { sessionId: "t1", code: "NOPE", shopJwt: "customer-token", language: "en" });
  assert.equal(badRes.ok, false); assert.ok(badRes.reply.includes("Coupon not found"), "(b) unknown code relays the shop's message");
  const guestOk = await ShoppingService.applyCoupon(CK, { sessionId: "t2", code: "SAVE10", cartItems: [{ productId: 11, variantId: 111, quantity: 1 }], language: "en" });
  assert.equal(guestOk.ok, true); assert.ok(guestOk.reply.includes("150"), "(b) guest eligibility with items applies the discount");
  const guestNone = await ShoppingService.applyCoupon(CK, { sessionId: "t2", code: "SAVE10", language: "en" });
  assert.equal(guestNone.ok, false); assert.ok(/something in your cart/.test(guestNone.reply), "(b) guest without items: honest check-later message");
  console.log("V43 OK [shopon] (b) eligibility discount reported, 404 message relayed, guest paths honest");
}

// (c) full gift flow: places iff the resolved switch is on
const gKey = `${CK}:gift-${scenario}`;
const gIn = (message) => GiftService.handle(CK, gKey, { message, language: "en" });
await gIn("I want to send a gift");
await gIn("My sister");
await gIn("Birthday");
await gIn("2000");
await gIn("1");
await gIn("Standard");
await gIn("Happy birthday!");
await gIn("House 1, Dhaka, phone 01712345678");
const gDone = await gIn("Yes, confirm");
if (EXPECT_ENABLED) {
  assert.equal(placeCalls, 1, `(c) [${scenario}] gift order placed exactly once`);
  assert.ok(gDone.reply.includes("ORD-G-9"), "(c) placed reply carries the shop order reference");
  assert.ok(placeBody.includes('"giftWrap":"standard"'), "(c) gift fields sent to the shop guest-order endpoint");
  console.log(`V43 OK [${scenario}] (c) gift flow placed the order via the shop (gift fields sent)`);
} else {
  assert.equal(placeCalls, 0, "(c) [shopoff-envon] NO gift order placed — shop OFF wins over env true");
  // V4.5: with the switch off the flow stops at START (the first gIn above
  // already returned this) in friendly customer language — the confirm-time
  // internal explanation is gone, so the final reply reads the same way.
  assert.ok(/isn't available/i.test(gDone.reply) && !/gift patch/i.test(gDone.reply), "(c) V4.5: switch off -> friendly stop-at-start wording, no internal terms");
  console.log("V43 OK [shopoff-envon] (c) gift flow did NOT place an order (shop switch OFF beats env true); V4.5 stop-at-start wording");
}

stub.close();
console.log(`V43 STUB TESTS PASSED [${scenario}]`);
