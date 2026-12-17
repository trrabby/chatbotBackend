// V4.7 TRANSCRIPT REGRESSION suite (run AFTER `npx tsc`):
//   node tests/v47-transcript.mjs
// Replays the user's TWO V4.6 live transcripts (exact phrases, in order)
// plus the V4.7 demands, against a stub shop + stub AI:
//   1. "give me product list" / "find products" → BROWSE, never a search
//      for a product named "give me list" (misroute 1).
//   2. "i want to buy this" AND "i want to buy it" → the SAME buy path:
//      context product confirmed, delivery-area question asked (misroute 2).
//   3. "tell me this product details" (and every word order) → product
//      DETAILS of the context product, never a filler search (misroute 3).
//   4. "which city" DURING the buy flow's area question → the AI explains
//      inside = the shop's business city (Dhaka, from settings) vs
//      outside, REPEATS the pending question, flow state intact; then
//      "inside" / "outside" is consumed as the area answer (misroute 4).
//   5. Contact consistency: the stub shop's FIRST settings response omits
//      the contact keys (the transient empty payload behind the V4.6
//      "I don't have a direct phone, email or WhatsApp number saved"
//      failure) — BOTH "i want to talk to person" and "give me your
//      support email" must still return the real channels (misroute 5).
//   6. MEMORY: the stub AI records every request; assertions prove the
//      system prompt carried the SOP section headers, the CONVERSATION
//      MEMORY block (product in focus) and the recent HISTORY, and that
//      the owner's chatbot_ai_instructions (env fallback here) appears
//      APPENDED after the SOP core.
// The stub AI echoes the "FACTS FOR THIS ANSWER" block like the v45/v46
// suites (a real grounded AI weaves those facts into its reply) and, when
// the prompt carries a memory block, appends "MEMORY-CTX: <product>" so
// the suite can prove the memory reached the model.
// DB persistence of ChatSession.memory needs a live PostgreSQL and is NOT
// exercised here (no DB on the test VM) — the in-process memory, its
// rendering and the rehydration code path are what this suite covers.
import assert from "node:assert";
import { createServer } from "node:http";

const PORT = 5317;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`;
process.env.SHOP_STOREFRONT_URL = "https://stubshop.example";
process.env.AI_API_KEY = "stub-key";
process.env.AI_PROVIDER = "openai-compatible";
process.env.AI_MODEL = "gpt-4o-mini";
process.env.AI_BASE_URL = `http://127.0.0.1:${PORT}/ai`;
process.env.SETTINGS_CACHE_TTL_MS = "0"; // keep settings resolution uncached
process.env.CHATBOT_AI_INSTRUCTIONS = "OWNER-MARKER-47: always thank the customer for shopping with us.";
delete process.env.SHOP_GIFT_ORDER_ENABLED; // shop Settings drive the switch

const CATALOGUE = [
  { id: 11, publicId: "p-samsung-bt", name: "Samsung Bluetooth", slug: "samsung-bluetooth", description: "A Bluetooth speaker with rich bass and a 12-hour battery.", variants: [{ id: 111, name: "Default", price: 800, stock: 5 }] },
  { id: 22, publicId: "p-earbuds", name: "Wireless Earbuds", slug: "wireless-earbuds", description: "Pocket earbuds with a charging case.", variants: [{ id: 221, name: "Black", price: 1500, stock: 3 }] },
  { id: 33, publicId: "p-testo", name: "Testosterone Booster", slug: "testosterone-booster", description: "A daily supplement capsule.", variants: [{ id: 331, name: "60 caps", price: 1450, stock: 8 }] },
];
const FULL_SETTINGS = {
  contact_email: "care@stubshop.example", contact_phone: "01711000000", contact_whatsapp: "01711000000",
  support_hours: "Sat–Thu 9 AM – 9 PM", shipping_business_city: "Dhaka", contact_city: "Dhaka",
  chatbot_gift_order_enabled: false, chatbot_gift_wrap_standard_fee: "100", chatbot_gift_wrap_premium_fee: "250",
};
let settingsHits = 0; // hit #1 returns NO contact keys (the V4.6 flake)
const AI_MARKER = "AI-ANSWER-MARKER";
const aiCalls = []; // every request the stub AI received: { system, messages }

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
        aiCalls.push({ system: sys, messages: b?.messages || [] });
        if (sys.includes("FACTS FOR THIS ANSWER")) content += ` ${sys.slice(sys.indexOf("FACTS FOR THIS ANSWER"))}`;
        const focus = sys.match(/Product in focus[^:\n]*: ([^\n]+)/);
        if (focus) content += ` MEMORY-CTX: ${focus[1].trim()}`;
      } catch {}
      send(200, { choices: [{ message: { content } }] });
    });
    return;
  }
  const api = p.replace(/^\/api/, "");
  if (api === "/site-settings") {
    settingsHits++;
    if (settingsHits === 1) return send(200, { success: true, data: { chatbot_gift_order_enabled: false } }); // transient: no contact keys at all
    return send(200, { success: true, data: FULL_SETTINGS });
  }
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
  if (api === "/categories/tree") return send(200, { success: true, data: [{ id: 1, name: "Electronics", children: [] }] });
  const revM = api.match(/^\/reviews\/product\/(.+)$/);
  if (revM) return send(200, { success: true, data: { total: 3, ratingBreakdown: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 2 }, averageRating: 4.7, reviews: [{ rating: 5, comment: "Great sound quality" }] } });
  return send(404, { success: false, message: `stub: no route ${api}` });
});
await new Promise(r => stub.listen(PORT, r));

const { ChatService, parseAreaAnswer, __pendingBuy } = await import("../dist/app/modules/Chat/chat.service.js");
const { detectIntent, parseProductInfo, parseBuyTarget, looksLikeClarifyingQuestion, stripSearchFiller, isDetailsRequest } = await import("../dist/app/modules/Chat/chat.intent.js");
const { SessionMemoryService } = await import("../dist/app/modules/Chat/session.memory.js");
const CK = "default";
const say = (sessionId) => (message, extra = {}) => ChatService.handle(CK, { message, visitorId: sessionId, sessionId, ...extra });

// ---- pure checks: the misroute parsers ----------------------------------
for (const phrase of ["give me product list", "give me the product list", "product list", "list products", "find products", "find me products", "show products", "give me products", "show me products"]) {
  assert.equal(detectIntent(phrase).intent, "browse", `browse: "${phrase}"`);
}
assert.equal(stripSearchFiller("give me products"), "", "all-filler search strips to nothing");
assert.equal(stripSearchFiller("give me samsung"), "samsung", "real term survives stripping");
assert.equal(detectIntent("i want to buy this").intent, "buy", "buy intent: this");
assert.equal(detectIntent("i want to buy it").intent, "buy", "buy intent: it");
assert.equal(detectIntent("buy this").intent, "buy", "buy intent: bare");
assert.equal(parseBuyTarget("i want to buy this").contextRef, true, "buy target is the context product");
assert.equal(parseBuyTarget("i want to buy samsung bluetooth").name, "samsung bluetooth", "buy target named");
for (const phrase of ["tell me this product details", "tell me about this product's details", "details of this product", "this product details", "tell me details of this product"]) {
  assert.equal(detectIntent(phrase).intent, "product_details", `details intent: "${phrase}"`);
  assert.equal(parseProductInfo(phrase).contextRef, true, `details context ref: "${phrase}"`);
  assert.equal(isDetailsRequest(phrase), true, `details cue: "${phrase}"`);
}
assert.equal(parseProductInfo("samsung bluetooth details").name, "samsung bluetooth", "named details target");
assert.equal(looksLikeClarifyingQuestion("which city"), true, "clarifying: which city");
assert.equal(looksLikeClarifyingQuestion("what do you mean"), true, "clarifying: what do you mean");
assert.equal(looksLikeClarifyingQuestion("কোন শহর"), true, "clarifying: কোন শহর");
assert.equal(looksLikeClarifyingQuestion("inside"), false, "an answer is not a question");
assert.equal(looksLikeClarifyingQuestion("STEADFAST123456"), false, "a tracking number is not a question");
assert.equal(parseAreaAnswer("inside", "Dhaka"), "inside");
assert.equal(parseAreaAnswer("dhaka", "Dhaka"), "inside", "the business city's own name means inside");
assert.equal(parseAreaAnswer("outside dhaka", "Dhaka"), "outside");
assert.equal(parseAreaAnswer("chattogram", "Dhaka"), "outside", "another city name means outside");
assert.equal(parseAreaAnswer("which city", "Dhaka"), null, "a question is not an area answer");
console.log("V47 OK (pure): browse/buy/details parsers, clarifying-question + area-answer detection");

// ---- Transcript A: browse → buy this → which city → inside → contacts --
{
  const sayA = say("v47-a");
  // 1) "give me product list" → browse with cards, no phantom search
  let r = await sayA("give me product list");
  assert.equal(r.intent, "browse", `A1 intent browse — got ${r.intent}`);
  assert.ok((r.products || []).some(p => p.name === "Samsung Bluetooth"), "A1: catalogue cards attached");
  assert.ok(!/doesn't carry|does not carry/i.test(r.reply), "A1: no not-carried pitch for 'give me list'");
  // 2) "find products" → browse again
  r = await sayA("find products");
  assert.equal(r.intent, "browse", "A2: 'find products' is browse");
  // 3) "i want to buy this" → buy path on the context product + area ask
  r = await sayA("i want to buy this");
  assert.equal(r.intent, "buy", `A3 intent buy — got ${r.intent}`);
  assert.ok(r.reply.includes("Samsung Bluetooth"), `A3: context product named — got: ${r.reply.slice(0, 160)}`);
  assert.ok(r.reply.includes("800"), "A3: real price quoted");
  assert.ok(/inside the city/i.test(r.reply) && /outside the city/i.test(r.reply), "A3: delivery-area question asked");
  assert.ok(__pendingBuy.has(`${CK}:v47-a`), "A3: buy flow is pending the area answer");
  // 4) "which city" → explanation + re-ask, flow intact
  r = await sayA("which city");
  assert.equal(r.intent, "buy", `A4: still the buy flow — got ${r.intent}`);
  assert.ok(r.reply.includes("Dhaka"), `A4: explains using the shop's business city — got: ${r.reply.slice(0, 220)}`);
  assert.ok(/inside the city/i.test(r.reply), "A4: the pending question is repeated");
  assert.ok(!__pendingBuy.has(`${CK}:v47-a`) === false, "A4: buy flow state intact");
  assert.ok(!/doesn't carry|does not carry/i.test(r.reply), "A4: not treated as a product search");
  // 5) "inside" → consumed as the area answer; total = 800 + 70
  r = await sayA("inside");
  assert.equal(r.intent, "buy", "A5: area answer consumed by the buy flow");
  assert.ok(r.reply.includes("870"), `A5: total with inside-city delivery — got: ${r.reply.slice(0, 220)}`);
  assert.ok(!__pendingBuy.has(`${CK}:v47-a`), "A5: buy flow completed");
  console.log("V47 OK (A): 'give me product list' → browse; 'i want to buy this' → area ask; 'which city' → Dhaka explained + re-asked; 'inside' → total 870");
}

// ---- Transcript B: details word orders + "buy it" uniformity ------------
{
  const sayB = say("v47-b");
  // details BEFORE anything is shown → honest ask, never a filler search
  let r = await sayB("tell me this product details");
  assert.equal(r.intent, "product_details", `B1 intent product_details — got ${r.intent}`);
  assert.ok(!/doesn't carry|does not carry/i.test(r.reply), "B1: no not-carried pitch for 'tell me this details'");
  // show products, then the user's exact broken phrase
  r = await sayB("show me products");
  assert.equal(r.intent, "browse", "B2: browse");
  r = await sayB("tell me this product details");
  assert.equal(r.intent, "product_details", "B3: details intent");
  assert.ok(r.reply.includes("rich bass"), `B3: backend description — got: ${r.reply.slice(0, 200)}`);
  assert.ok(r.reply.includes("800"), "B3: backend price");
  // "i want to buy it" takes the SAME path as "buy this"
  r = await sayB("i want to buy it");
  assert.equal(r.intent, "buy", "B4: 'buy it' is the buy intent too");
  assert.ok(r.reply.includes("Samsung Bluetooth") && /inside the city/i.test(r.reply), "B4: same area question as 'buy this'");
  r = await sayB("which city");
  assert.ok(r.reply.includes("Dhaka") && /inside the city/i.test(r.reply), "B5: clarification answered + re-asked");
  r = await sayB("outside");
  assert.ok(r.reply.includes("930"), `B6: total with outside-city delivery (800 + 130) — got: ${r.reply.slice(0, 200)}`);
  console.log("V47 OK (B): 'tell me this product details' → real details; 'buy it' ≡ 'buy this'; 'outside' → total 930");
}

// ---- Contact consistency (misroute 5) ------------------------------------
{
  const sayC = say("v47-c");
  // The stub's FIRST settings payload had no contact keys at all (already
  // consumed by scenario A) — both phrasings must resolve the channels
  // through the one unified ContactService.
  let r = await sayC("i want to talk to person");
  assert.ok(r.reply.includes("care@stubshop.example"), `C1: email present — got: ${r.reply.slice(0, 200)}`);
  assert.ok(r.reply.includes("https://wa.me/8801711000000"), "C1: WhatsApp link present");
  assert.ok(!r.reply.includes("I don't have a direct phone, email or WhatsApp number saved"), "C1: never the V4.6 dead-end");
  r = await sayC("give me your support email");
  assert.ok(r.reply.includes("care@stubshop.example"), `C2: support-email phrasing returns the same email — got: ${r.reply.slice(0, 200)}`);
  assert.ok(r.reply.includes("9 AM"), "C2: support hours quoted");
  console.log("V47 OK (C): contact pair consistent — 'talk to person' and 'support email' return the same real channels");
}

// ---- Memory scenario: SOP + memory + history reach the AI -----------------
{
  const sayM = say("v47-m");
  await sayM("show me products");
  await sayM("samsung");
  const d = await sayM("tell me this product details");
  assert.ok(d.reply.includes("MEMORY-CTX: Samsung Bluetooth"), `M: the AI's prompt carried the memory's product in focus — got: ${d.reply.slice(0, 200)}`);
  const before = aiCalls.length;
  const b = await sayM("i want to buy this");
  assert.equal(b.intent, "buy", "M: buy intent");
  const call = aiCalls[aiCalls.length - 1];
  assert.ok(call && aiCalls.length > before, "M: the buy reply went through the AI");
  // SOP present, sectioned
  for (const header of ["## GROUNDING — NEVER INVENT (NON-NEGOTIABLE)", "## QUERY PLAYBOOK", "## CONVERSATION MEMORY", "## ESCALATION TO A HUMAN", "FACTS FOR THIS ANSWER"]) {
    assert.ok(call.system.includes(header), `M: SOP section present in the system prompt: ${header}`);
  }
  // memory block names the product in focus + the pending state
  assert.ok(/Product in focus.*Samsung Bluetooth/.test(call.system), "M: memory block names the context product");
  // history: earlier turns ride along (the "samsung" search + a bot reply)
  const roles = call.messages.map(m => m.role);
  assert.ok(roles.filter(x => x === "user").length >= 3, `M: history user turns present — roles: ${roles.join(",")}`);
  assert.ok(call.messages.some(m => m.role === "user" && m.content === "samsung"), "M: the earlier 'samsung' message is in the history");
  assert.ok(call.messages.some(m => m.role === "assistant"), "M: assistant history present");
  // owner instructions APPENDED after the SOP core
  const coreAt = call.system.indexOf("## GROUNDING");
  const ownerAt = call.system.indexOf("OWNER-MARKER-47");
  assert.ok(call.system.includes("## OWNER'S ADDITIONAL INSTRUCTIONS"), "M: owner section header present");
  assert.ok(ownerAt > coreAt && coreAt >= 0, "M: owner instructions appended AFTER the SOP core");
  // structured memory object state
  const mem = SessionMemoryService.peek(CK, "v47-m");
  assert.equal(mem?.contextProduct?.name, "Samsung Bluetooth", "M: structured memory holds the context product");
  assert.ok((mem?.topics || []).includes("buy"), "M: topics tracked");
  assert.ok((mem?.history || []).length >= 4, "M: history window accumulated");
  console.log("V47 OK (M): SOP headers + CONVERSATION MEMORY + history + appended owner instructions all reached the AI; structured memory updated");
}

stub.close();
console.log("V47 TRANSCRIPT TESTS PASSED");
process.exit(0);
