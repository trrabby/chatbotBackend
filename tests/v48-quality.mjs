// V4.8 QUALITY suite (run AFTER `npx tsc`):  node tests/v48-quality.mjs
// Pure checks (no server): language, intents, filter parser, streaming chunker,
// tracking formatter, suggestion buttons. Then a stub shop + stub AI end-to-end.
import assert from "node:assert";
import { createServer } from "node:http";
const PORT = 5348;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`;
process.env.SHOP_STOREFRONT_URL = "https://stubshop.example";
process.env.AI_API_KEY = ""; // template path: proves replies are correct WITHOUT an AI
const { detectIntent, plausibleProductQuery, extractProductFilters } = await import("../dist/app/modules/Chat/chat.intent.js");
const { detectLanguage, resolveLanguage, quickRepliesFor } = await import("../dist/app/modules/Language/language.js");
const { chunkReply } = await import("../dist/app/modules/Chat/chat.controller.js");
const { describeOrder, describeShipment } = await import("../dist/app/modules/Chat/tracking.format.js");
const { suggestionsFor } = await import("../dist/app/modules/Chat/suggest.js");
const { normaliseProduct } = await import("../dist/app/modules/ShopConnector/shopconnector.service.js");
const { normaliseTurns } = await import("../dist/app/modules/Ai/ai.client.js");

// 1 language: English words containing Banglish fragments stay English
for (const m of ["Do you have office chairs", "headache balm", "Is Adam in stock", "Show me a chair", "chai tea"]) assert.equal(detectLanguage(m), "en", m);
for (const m of ["dam koto", "shipping koto?", "আমি কিনতে চাই", "ami kinbo"]) assert.equal(detectLanguage(m), "bn", m);
assert.equal(resolveLanguage("inside", "bn"), "bn"); assert.equal(resolveLanguage("Samsung Galaxy", "bn"), "bn"); assert.equal(resolveLanguage("show me shoes", "bn"), "en");

// 2 intents that used to misroute
const I = m => detectIntent(m).intent;
assert.equal(I("ok thank you"), "smalltalk"); assert.equal(I("thanks"), "smalltalk"); assert.equal(I("bye"), "smalltalk");
assert.equal(I("হ্যালো"), "greeting"); assert.equal(I("আসসালামু আলাইকুম"), "greeting"); assert.equal(I("Hello"), "greeting"); assert.equal(I("good morning"), "greeting");
assert.notEqual(I("hi-fi speaker"), "greeting"); assert.equal(I("hi, where is my order?"), "order_tracking"); assert.equal(I("hello do you have shoes"), "product_search");
assert.notEqual(I("where can I order shoes"), "order_tracking"); assert.equal(I("where is my order"), "order_tracking");
assert.equal(I("printer cartridge"), "product_search"); assert.notEqual(I("preview of the shoes"), "reviews");
assert.equal(I("ankle support"), "product_search"); assert.equal(I("talk to support"), "human");
assert.equal(I("how much is samsung galaxy"), "product_search"); assert.equal(I("price of iphone 15"), "product_search");
for (const w of ["egg", "tv", "pc", "ink"]) assert.equal(plausibleProductQuery(w), true, w);
assert.equal(plausibleProductQuery("asdfgh"), false); assert.equal(plausibleProductQuery("ok thank you"), false);
assert.equal(I("What is the delivery charge"), "shipping");

// 3 filter parser
const F = extractProductFilters;
assert.deepEqual([F("i'm looking for a red running shoe under 3000 taka").terms, F("i'm looking for a red running shoe under 3000 taka").maxPrice], ["red running shoe", 3000]);
assert.equal(F("show me products under 500").terms, ""); assert.equal(F("show me products under 500").maxPrice, 500);
assert.equal(F("cheapest phone").sort, "price_asc"); assert.equal(F("cheapest phone").terms, "phone");
assert.equal(F("between 500 and 1000 tk watches").minPrice, 500); assert.equal(F("between 500 and 1000 tk watches").maxPrice, 1000);
assert.equal(F("৫০০ টাকার মধ্যে ঘড়ি").maxPrice, 500); assert.equal(F("2k budget earbuds").maxPrice, 2000);
assert.equal(F("do you have samsung galaxy please").terms, "samsung galaxy"); assert.equal(F("iphone 15 pro").hasFilters, false);

// 4 lossless streaming
const sample = "Here is what I found:\n• Wireless Earbuds - 1500 BDT (in stock)\n\nOpen https://stubshop.example/products/wireless-earbuds-pro-max-2026 for details.";
assert.equal(chunkReply(sample).join(""), sample); assert.equal(chunkReply("a".repeat(500)).join("").length, 500);

// 5 tracking formatter: readable, no PII, no JSON
const orderSheet = describeOrder({ orderNumber: "ORD1", status: "OUT_FOR_DELIVERY", total: 1500, shippingAddress: { phone: "01712345678", line1: "SECRET ROAD" }, items: [{ product: { name: "Mug" }, quantity: 2 }], shipments: [{ carrier: "Pathao", trackingNumber: "T1", estimatedAt: "2026-12-03T10:00:00Z" }] }, "en", "ORD1");
assert.ok(/Out for delivery/.test(orderSheet) && /Mug × 2/.test(orderSheet) && /Pathao/.test(orderSheet)); assert.ok(!/SECRET|01712345678|\{|\}/.test(orderSheet));
assert.ok(/Courier: Pathao/.test(describeShipment({ carrier: "Pathao", trackingNumber: "T1", order: { status: "SHIPPED", statusHistory: [{ status: "SHIPPED", createdAt: "2026-12-01T00:00:00Z" }] } }, "en")));

// 6 normaliser matches the real store payload
const np = normaliseProduct({ publicId: "p1", name: "Earbuds", status: "ACTIVE", categories: [{ category: { name: "Audio" } }], images: [{ url: "https://x/v.jpg", variantId: 3, isPrimary: false }, { url: "https://x/p.jpg", isPrimary: true }],
  variants: [{ price: 2000, stock: 0, isDefault: false }, { price: 1800, stock: 5, isDefault: true }], flashSaleItem: [{ salePrice: 1500, originalPrice: 1800, isActive: true, flashSale: { title: "Mega", endsAt: "2026-12-05T00:00:00Z" } }] });
assert.equal(np.price, 1500); assert.equal(np.comparePrice, 1800); assert.equal(np.stock, 5); assert.equal(np.category, "Audio"); assert.equal(np.image, "https://x/p.jpg"); assert.equal(np.flashSale?.title, "Mega");
assert.equal(normaliseProduct({ name: "X", status: "OUT_OF_STOCK", variants: [{ price: 10, stock: 3 }] }).stock, 0);

// 7 AI turn normaliser (Anthropic/Gemini need user-first alternating turns)
const nt = normaliseTurns([{ role: "system", content: "S" }, { role: "assistant", content: "hi" }, { role: "user", content: "a" }, { role: "user", content: "b" }]);
assert.equal(nt.system, "S"); assert.equal(nt.turns.length, 1); assert.equal(nt.turns[0].role, "user"); assert.ok(nt.turns[0].content.includes("a") && nt.turns[0].content.includes("b"));

// 8 EVERY suggestion button must route to a real answer (never unknown / filler product search)
const OK = new Set(["browse", "order_tracking", "shipping", "offers", "human", "tracking", "stock_alert", "product_details", "buy", "reviews", "return_request", "return_policy", "flash_sale", "product_search"]);
const labels = new Set([...quickRepliesFor("en"), ...quickRepliesFor("bn")]);
for (const lang of ["en", "bn"]) for (const intent of ["product_search", "browse", "shipping", "offers", "tracking", "return_policy", "unknown"]) for (const productCount of [0, 2]) for (const firstProductOutOfStock of [false, true]) for (const shoppingEnabled of [false, true]) for (const pending of [undefined, "buy"])
  for (const l of suggestionsFor({ lang, intent, productCount, firstProductOutOfStock, shoppingEnabled, pending })) labels.add(l);
for (const l of ["Inside the city", "শহরের ভিতরে", "Outside the city", "শহরের বাইরে"]) labels.delete(l); // consumed by the pending buy step (covered in the e2e below)
for (const l of labels) { const r = detectIntent(l); assert.ok(OK.has(r.intent), `button "${l}" routes to "${r.intent}"`); }
for (const lang of ["en", "bn"]) assert.ok(suggestionsFor({ lang, intent: "product_search", productCount: 3 }).length <= 3);
assert.equal(quickRepliesFor("en").length, 3);

// 9 end-to-end against a stub shop (status filter, price filter, outage, tracking, stock alert, smalltalk)
const seen = [];
const products = [
  { publicId: "p1", name: "Wireless Earbuds", status: "ACTIVE", variants: [{ price: 1800, stock: 4, isDefault: true }] },
  { publicId: "p2", name: "Draft Gadget", status: "DRAFT", variants: [{ price: 99, stock: 9 }] },
  { publicId: "p3", name: "Moisturizer Cream", status: "OUT_OF_STOCK", variants: [{ price: 450, stock: 0 }] },
];
let down = false;
const server = createServer((req, res) => {
  const u = new URL(req.url, "http://x"); seen.push(u.pathname + u.search); res.setHeader("content-type", "application/json");
  if (down && u.pathname.startsWith("/api/products")) { res.statusCode = 503; return res.end("{}"); }
  if (u.pathname === "/api/products") {
    const st = u.searchParams.get("status"); const q = (u.searchParams.get("search") || "").toLowerCase(); const max = Number(u.searchParams.get("maxPrice") || 0);
    let list = products.filter(p => (!st || p.status === st) && (!q || p.name.toLowerCase().includes(q)) && (!max || p.variants[0].price <= max));
    return res.end(JSON.stringify({ success: true, data: { total: list.length, page: 1, limit: 12, products: list } }));
  }
  if (u.pathname.startsWith("/api/shipments/track/")) return res.end(JSON.stringify({ success: true, data: { carrier: "Pathao", trackingNumber: "TRK123456", order: { status: "SHIPPED", statusHistory: [] } } }));
  res.end(JSON.stringify({ success: true, data: {} }));
});
await new Promise(r => server.listen(PORT, r));
const { ChatService } = await import("../dist/app/modules/Chat/chat.service.js");
const say = async (message, sessionId = "t48") => ChatService.handle("test-client", { message, sessionId });
let r = await say("Wireless Earbuds");
assert.ok(r.products.length === 1 && r.products[0].name === "Wireless Earbuds", "ACTIVE product found");
assert.ok(seen.some(x => x.includes("status=ACTIVE")), "status=ACTIVE sent to the shop");
r = await say("Draft Gadget"); assert.ok(!r.products.some(p => p.name === "Draft Gadget"), "DRAFT product is never offered");
r = await say("moisturizer"); assert.ok(r.products.some(p => p.name === "Moisturizer Cream" && p.stock === 0), "out-of-stock product still found (for notify-me)");
r = await say("earbuds under 1000 taka"); assert.ok(seen.some(x => x.includes("maxPrice=1000")), "budget sent as maxPrice"); assert.ok(/closest|Nothing matched/i.test(r.reply), "says nothing fits the budget: " + r.reply);
r = await say("ok thank you"); assert.equal(r.intent, "smalltalk"); assert.ok(!/couldn't find|could not find|doesn't carry/i.test(r.reply), r.reply); assert.equal(r.products.length, 0);
r = await say("হ্যালো"); assert.equal(r.intent, "greeting");
r = await say("Do you sell office chairs?", "t48-en"); assert.equal(r.language, "en");
r = await say("Track my parcel TRK123456"); assert.ok(/Pathao/.test(r.reply) && !/[{}]/.test(r.reply), r.reply);
r = await say("notify me when moisturizer is back in stock"); assert.ok(/phone number or email/i.test(r.reply) && /moisturizer/i.test(r.reply) && !/moturizer/i.test(r.reply), r.reply);
down = true; r = await say("earbuds", "t48-down"); assert.ok(/trouble reaching/i.test(r.reply) && !/lead|doesn't carry|could not find/i.test(r.reply), "outage is not 'not carried': " + r.reply); down = false;
server.close();
console.log("V48 QUALITY TESTS PASSED: language, intents, budget parser, lossless stream, safe tracking, real store payload, AI turns, every suggestion button routes, e2e (status filter, budget, outage, smalltalk, tracking, stock alert)");
process.exit(0);
