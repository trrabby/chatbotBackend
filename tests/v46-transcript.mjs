// V4.6 TRANSCRIPT REGRESSION suite (run AFTER `npx tsc`):
//   node tests/v46-transcript.mjs
// Replays the user's V4.5 live-test failures against a stub shop + stub AI
// and asserts the V4.6 behaviour:
//   1. "i want to talk to person" → contact answer with the stub shop's
//      REAL email + WhatsApp link (from its public settings), no lead
//      pitch, no bare "Please contact our support team".
//   2. browse → "tell me usefullness of this product" → usefulness answer
//      about THAT product (session context), not a filler search.
//   3. "tell me details of this product" → product details from the
//      backend (description/price), NOT the shipping template (the old
//      "details contains eta" substring bug).
//   4. "can you tell me when next flash sale will be started" → the stub's
//      UPCOMING sale with its real start date (the shop returns the
//      { total, page, limit, sales } wrapper shape).
//   5. "testostoron" → found via relaxed search retries (the stub carries
//      "Testosterone Booster"; only a shortened prefix variant like
//      "testo" matches its search) — NOT an instant not-carried + pitch.
//   6. Gift with the shop switch OFF, entered three ways — typed, chip
//      action, tap-to-shop menu action — stops at START every time: no
//      recipient question is ever asked (fix 7 regression).
//   7. POST /api/setup/test-ai against the stub AI returns the stub's
//      actual reply (and 401 without the admin key).
// The stub AI echoes the "FACTS FOR THIS ANSWER" block like the v45
// suite (a real grounded AI weaves those facts into its reply).
import assert from "node:assert";
import { createServer } from "node:http";

const PORT = 5316;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`;
process.env.AI_API_KEY = "stub-key";
process.env.AI_PROVIDER = "openai-compatible";
process.env.AI_MODEL = "gpt-4o-mini";
process.env.AI_BASE_URL = `http://127.0.0.1:${PORT}/ai`;
process.env.CHATBOT_ADMIN_KEY = "v46-admin";
process.env.SETTINGS_CACHE_TTL_MS = "0"; // flip nothing; keep resolution uncached
delete process.env.SHOP_GIFT_ORDER_ENABLED; // shop Settings drive the switch

const CATALOGUE = [
  { id: 11, publicId: "p-samsung-bt", name: "Samsung Bluetooth", slug: "samsung-bluetooth", description: "A Bluetooth speaker with rich bass and a 12-hour battery.", variants: [{ id: 111, name: "Default", price: 800, stock: 5 }] },
  { id: 33, publicId: "p-testo", name: "Testosterone Booster", slug: "testosterone-booster", description: "A daily supplement capsule.", variants: [{ id: 331, name: "60 caps", price: 1450, stock: 8 }] },
];
const SETTINGS = {
  contact_email: "care@stubshop.example", contact_phone: "01711000000", contact_whatsapp: "01711000000",
  social_facebook: "https://facebook.com/stubshop",
  chatbot_gift_order_enabled: false, chatbot_gift_wrap_standard_fee: "100", chatbot_gift_wrap_premium_fee: "250",
};
const saleStart = new Date(Date.now() + 5 * 86400_000);
const saleEnd = new Date(Date.now() + 7 * 86400_000);
const FLASH = { total: 1, page: 1, limit: 10, sales: [{ id: 1, title: "Eid Mega Sale", slug: "eid-mega-sale", startsAt: saleStart.toISOString(), endsAt: saleEnd.toISOString(), status: "SCHEDULED", isActive: false }] };
const AI_MARKER = "AI-ANSWER-MARKER";
// Must mirror formatShopDateTime() in chat.service.ts exactly.
const fmtDhaka = (d) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(d);

const stub = createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const p = u.pathname;
  if (p === "/ai/chat/completions" && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => {
      let content = `${AI_MARKER}: happy to help with that.`;
      try {
        const b = JSON.parse(raw);
        const sys = b?.messages?.find(m => m.role === "system")?.content || "";
        const user = b?.messages?.find(m => m.role === "user")?.content || "";
        if (user.includes("customer named Test")) content = "Hello Test! Welcome to the shop — how can I help you today?";
        else if (sys.includes("FACTS FOR THIS ANSWER")) content += ` ${sys.slice(sys.indexOf("FACTS FOR THIS ANSWER"))}`;
      } catch {}
      send(200, { choices: [{ message: { content } }] });
    });
    return;
  }
  const api = p.replace(/^\/api/, "");
  if (api === "/site-settings") return send(200, { success: true, data: SETTINGS });
  if (api === "/products") {
    const q = (u.searchParams.get("search") || "").toLowerCase().trim();
    if (!q) return send(200, { success: true, data: CATALOGUE });
    const hits = CATALOGUE.filter(prod => {
      const name = prod.name.toLowerCase();
      if (name.includes(q)) return true;
      return q.split(/\s+/).some(t => t.length >= 4 && name.includes(t));
    });
    return send(200, { success: true, data: hits });
  }
  const slugM = api.match(/^\/products\/slug\/(.+)$/);
  if (slugM) { const prod = CATALOGUE.find(x => x.slug === slugM[1]); return prod ? send(200, { success: true, data: prod }) : send(404, { success: false, message: "not found" }); }
  if (api === "/flash-sales") return send(200, { success: true, data: FLASH });
  const revM = api.match(/^\/reviews\/product\/(.+)$/);
  if (revM) return send(200, { success: true, data: { total: 3, ratingBreakdown: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 2 }, averageRating: 4.7, reviews: [
    { rating: 5, comment: "Great sound quality" }, { rating: 5, comment: "Battery lasts all day" }, { rating: 4, comment: "Good value" }] } });
  return send(404, { success: false, message: `stub: no route ${api}` });
});
await new Promise(r => stub.listen(PORT, r));

const { ChatService } = await import("../dist/app/modules/Chat/chat.service.js");
const { detectIntent, parseProductInfo } = await import("../dist/app/modules/Chat/chat.intent.js");
const { classifyFlashSales, searchTermVariants } = await import("../dist/app/modules/ShopConnector/shopconnector.service.js");
const { pickContacts, whatsappLink } = await import("../dist/app/modules/Contact/contact.service.js");
const appModule = await import("../dist/app.js");
const app = appModule.default?.default ?? appModule.default; // CJS interop double-default
const say = (message, extra = {}) => ChatService.handle("default", { message, visitorId: "v46", sessionId: "v46", ...extra });

// ---- pure checks -------------------------------------------------------
assert.equal(detectIntent("i want to talk to person").intent, "human", "human intent wins");
assert.equal(detectIntent("tell me details of this product").intent, "product_details", "details intent, not shipping");
assert.equal(detectIntent("tell me usefullness of this product").intent, "usefulness", "misspelled usefulness intent");
assert.equal(parseProductInfo("tell me usefullness of this product").contextRef, true, "context ref detected");
assert.equal(parseProductInfo("tell me about samsung bluetooth").name, "samsung bluetooth", "named product extracted");
const cls = classifyFlashSales([{ title: "Past", validFrom: new Date(Date.now() - 9 * 86400_000).toISOString(), validUntil: new Date(Date.now() - 8 * 86400_000).toISOString() },
  { title: "Now", validFrom: new Date(Date.now() - 3600_000).toISOString(), validUntil: new Date(Date.now() + 3600_000).toISOString() },
  { title: "Soon", validFrom: new Date(Date.now() + 86400_000).toISOString(), validUntil: new Date(Date.now() + 2 * 86400_000).toISOString() }]);
assert.equal(cls.active[0].title, "Now"); assert.equal(cls.next.title, "Soon");
assert.ok(searchTermVariants("testostoron").includes("testo"), "relaxed prefix variant generated");
const picked = pickContacts({ supportEmail: "vip@shop.example" }, { contact_email: "care@shop.example", contact_whatsapp: "01711000000" });
assert.equal(picked.email, "vip@shop.example", "chatbot override wins"); assert.equal(picked.whatsapp, "01711000000", "generic shop key fallback");
assert.equal(whatsappLink("01711000000"), "https://wa.me/8801711000000", "BD local number gets 880");
console.log("V46 OK (pure): human/details/usefulness intents, product-info parsing, flash classification, search variants, contact precedence + wa.me link");

// ---- 1. human / contact -------------------------------------------------
{
  const r = await say("i want to talk to person");
  assert.ok(r.reply.includes("care@stubshop.example"), `contact answer carries the shop email — got: ${r.reply.slice(0, 200)}`);
  assert.ok(r.reply.includes("https://wa.me/8801711000000"), "contact answer carries the WhatsApp link");
  assert.ok(!/doesn't carry|does not carry/i.test(r.reply), "no not-carried pitch");
  assert.ok(!r.reply.includes("Please contact our support team"), "no bare support template");
  console.log("V46 OK (1): 'i want to talk to person' → real email + WhatsApp link, no lead pitch");
}

// ---- 2+3. browse → usefulness / details of THIS product -----------------
{
  const b = await say("Show me products");
  assert.ok((b.products || []).some(p => p.name === "Samsung Bluetooth"), "browse shows the product (context set)");
  const u = await say("tell me usefullness of this product");
  assert.ok(u.reply.includes("Samsung Bluetooth"), `usefulness is about the shown product — got: ${u.reply.slice(0, 160)}`);
  assert.ok(!/doesn't carry|does not carry/i.test(u.reply), "usefulness: no not-carried pitch");
  const d = await say("tell me details of this product");
  assert.ok(d.reply.includes("rich bass"), `details carry the backend description — got: ${d.reply.slice(0, 200)}`);
  assert.ok(d.reply.includes("800"), "details carry the backend price");
  assert.ok(!/Delivery (inside|outside) the city/i.test(d.reply), "details are NOT the shipping template");
  console.log("V46 OK (2+3): contextual usefulness + details resolve to the shown product; details ≠ shipping");
}

// ---- 4. next flash sale ---------------------------------------------------
{
  const r = await say("can you tell me when next flash sale will be started");
  assert.ok(r.reply.includes("Eid Mega Sale"), `next sale named — got: ${r.reply.slice(0, 200)}`);
  assert.ok(r.reply.includes(fmtDhaka(saleStart)), `reply carries the real start date/time (${fmtDhaka(saleStart)})`);
  assert.ok(r.reply.trim() !== "Flash sales: Flash sale", "not the old title-only bug");
  console.log("V46 OK (4): next flash sale answered with the backend start date/time");
}

// ---- 5. misspelled search works harder ------------------------------------
{
  const r = await say("testostoron");
  assert.ok((r.products || []).some(p => p.name === "Testosterone Booster"), `misspelling found the product — got products: ${JSON.stringify((r.products || []).map(p => p.name))}`);
  assert.ok(!/doesn't carry|does not carry/i.test(r.reply), "no not-carried pitch for the misspelling");
  console.log("V46 OK (5): 'testostoron' → Testosterone Booster found via relaxed retries, not pitched");
}

// ---- 6. gift switch OFF — every entry path stops at start ------------------
{
  const paths = [
    ["typed", { message: "I want to send a gift" }],
    ["chip action", { message: "Send as a gift", action: { type: "gift" } }],
    ["menu action", { message: "I want to send a gift", action: { type: "gift" } }],
  ];
  for (const [label, extra] of paths) {
    const r = await ChatService.handle("default", { visitorId: `v46-gift-${label}`, sessionId: `v46-gift-${label}`, ...extra });
    assert.ok(/isn't available|not available/i.test(r.reply), `${label}: friendly switch-off stop — got: ${r.reply.slice(0, 140)}`);
    assert.ok(!/who is (the|this) gift for|recipient/i.test(r.reply), `${label}: NO recipient question asked`);
    assert.ok(!/gift patch/i.test(r.reply), `${label}: no internal wording`);
  }
  console.log("V46 OK (6): gift via typed / chip / menu with switch OFF → stopped at start, no questions");
}

// ---- 7. real AI connection test endpoint ------------------------------------
{
  const srv = app.listen(0);
  await new Promise(r => srv.on("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const noKey = await fetch(`${base}/api/setup/test-ai`, { method: "POST" });
  assert.equal(noKey.status, 401, "test-ai requires admin auth");
  const res = await fetch(`${base}/api/setup/test-ai`, { method: "POST", headers: { "x-chatbot-admin-key": "v46-admin" } });
  const body = await res.json();
  assert.equal(body.ok, true, `test-ai ok — got: ${JSON.stringify(body).slice(0, 200)}`);
  assert.ok(body.reply.includes("Hello Test!"), "test-ai returns the AI's ACTUAL reply");
  assert.equal(body.provider, "openai-compatible"); assert.equal(body.model, "gpt-4o-mini");
  assert.ok(typeof body.latencyMs === "number" && body.latencyMs >= 0, "latency reported");
  srv.close();
  console.log("V46 OK (7): POST /api/setup/test-ai → 401 unauthenticated; with admin key returns the stub AI's real reply + latency");
}

stub.close();
console.log("V46 TRANSCRIPT TESTS PASSED");
process.exit(0);
