// V4.5 TRANSCRIPT REGRESSION suite (run AFTER `npm run build`):
//   node tests/v45-transcript.mjs
// Replays the user's EXACT V4.4 live conversation (same phrases, same order)
// against a stub shop + stub AI and asserts the V4.5 behaviour:
//   - chips/labels route to their own flows (typed AND via chip action);
//   - "Track my shipment" asks for the number, then the number is tracked;
//   - capabilities/smalltalk phrases never hit product search or the
//     lead pitch;
//   - gift flow stops at START when the Settings switch is off (friendly
//     wording, no internal terms), and with the switch on the "premimum"
//     typo confirms as Premium 250 in the summary;
//   - browse text no longer duplicates the product cards as a bullet list.
// Forbidden in ANY reply: `could not find a product matching`, the
// not-carried lead pitch for non-product phrases, and "gift patch".
//
// V4.6 note: factual answers (shipping / tracking / offers …) are now
// composed BY the AI from a "FACTS FOR THIS ANSWER" block in the system
// prompt (fix 1, AI-first). A real grounded AI weaves those facts into
// its reply, so the stub AI below ECHOES that block after its marker —
// otherwise the assertions that a reply contains the real fee / tracking
// number / sale title could not hold. Conversational replies
// (browse/about/unknown) use a different system prompt without that
// block, so their no-duplication assertions are unchanged.
import assert from "node:assert";
import { createServer } from "node:http";

const PORT = 5311;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`;
process.env.AI_API_KEY = "sk-stub-test";
process.env.AI_PROVIDER = "openai-compatible";
process.env.AI_MODEL = "gpt-4o-mini";
process.env.AI_BASE_URL = `http://127.0.0.1:${PORT}/ai`;
process.env.SETTINGS_CACHE_TTL_MS = "0"; // flip the gift switch mid-run
delete process.env.SHOP_GIFT_ORDER_ENABLED; // shop Settings drive the switch

// The user's shop, mirrored from their transcript: one product.
const CATALOGUE = [
  { id: 11, publicId: "p-samsung-bt", name: "Samsung Bluetooth", slug: "samsung-bluetooth", variants: [{ id: 111, name: "Default", price: 800, stock: 5 }] },
  { id: 22, publicId: "p-earbuds", name: "Wireless Earbuds", slug: "wireless-earbuds", variants: [{ id: 221, name: "Black", price: 1500, stock: 3 }] },
];
const SETTINGS = { chatbot_gift_order_enabled: false, chatbot_gift_wrap_standard_fee: "100", chatbot_gift_wrap_premium_fee: "250" };
let placeCalls = 0; let placeBody = "";
const AI_MARKER = "AI-ANSWER-MARKER";
const allReplies = [];
const track = (r) => { allReplies.push(r.reply); return r; };

const stub = createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const p = u.pathname;
  if (p === "/ai/chat/completions" && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => {
      let facts = "";
      try { const sys = JSON.parse(raw)?.messages?.find(m => m.role === "system")?.content || ""; if (sys.includes("FACTS FOR THIS ANSWER")) facts = ` ${sys.slice(sys.indexOf("FACTS FOR THIS ANSWER"))}`; } catch {}
      send(200, { choices: [{ message: { content: `${AI_MARKER}: happy to help with that.${facts}` } }] });
    });
    return;
  }
  const api = p.replace(/^\/api/, "");
  if (api === "/site-settings") return send(200, { success: true, data: SETTINGS });
  if (api === "/products") {
    const q = (u.searchParams.get("search") || "").toLowerCase();
    const tokens = q.split(/\s+/).filter(t => t.length > 2);
    const hits = !tokens.length ? CATALOGUE : CATALOGUE.filter(prod => tokens.some(t => prod.name.toLowerCase().includes(t)));
    return send(200, { success: true, data: { products: hits } });
  }
  const bySlug = api.match(/^\/products\/slug\/(.+)$/); if (bySlug) { const prod = CATALOGUE.find(x => x.slug === bySlug[1]); return prod ? send(200, { success: true, data: prod }) : send(404, { success: false }); }
  const byId = api.match(/^\/products\/publicId\/(.+)$/); if (byId) { const prod = CATALOGUE.find(x => x.publicId === byId[1]); return prod ? send(200, { success: true, data: prod }) : send(404, { success: false }); }
  if (api === "/categories/tree") return send(200, { success: true, data: [{ id: 1, name: "Electronics", children: [] }] });
  if (api === "/flash-sales") return send(200, { success: true, data: [{ id: 1, title: "Flash Sale Bonanza", discountValue: 20 }] });
  const trk = api.match(/^\/shipments\/track\/(.+)$/);
  if (trk) return send(200, { success: true, data: { trackingNumber: decodeURIComponent(trk[1]), status: "In transit", note: "Parcel left the Dhaka hub" } });
  if (api === "/guest-checkout/place" && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => { placeCalls++; placeBody = raw; send(200, { success: true, data: { orderNumber: "ORD-G-45", id: 45 } }); });
    return;
  }
  return send(404, { success: false, message: "stub: not found" });
});
await new Promise(r => stub.listen(PORT, r));

const { ChatService } = await import("../dist/app/modules/Chat/chat.service.js");
const { GiftService } = await import("../dist/app/modules/Gift/gift.service.js");
const { LeadsService } = await import("../dist/app/modules/Leads/leads.service.js");
const CK = "v45-transcript-client";
const S = "v45-main"; // one continuous session, like the user's real chat
const say = async (message, extra = {}) => track(await ChatService.handle(CK, { message, sessionId: S, ...extra }));

// ── Phase 1: the user's conversation, gift switch OFF ──────────────────
// 1) "What offers are running?" -> offers, not a product search
let r = await say("What offers are running?");
assert.equal(r.intent, "offers", "offers chip routes to offers");
assert.ok(r.reply.includes("Flash Sale Bonanza"), "flash sale listed");

// 2) "Show me products" -> browse with cards; text must NOT repeat them
r = await say("Show me products");
assert.equal(r.intent, "browse");
assert.ok(r.products.some(p => p.name === "Samsung Bluetooth"), "browse attaches the product cards");
assert.ok(!/•\s*Samsung Bluetooth/.test(r.reply), "V4.5/E: browse text does not duplicate the cards as a bullet list");
assert.ok(!/800 BDT \(in stock\)/.test(r.reply), "V4.5/E: no text price/stock list alongside the cards");

// 3) "Track my shipment" (typed) -> asks for the number, nothing else
r = await say("Track my shipment");
assert.equal(r.intent, "tracking", "V4.5/A+B: 'Track my shipment' is the tracking intent");
assert.ok(/tracking number/i.test(r.reply), "V4.5/B: asks for the tracking number");
assert.ok(!LeadsService.getPendingLeadAsk(`${CK}:${S}`), "V4.5: tracking ask sets NO lead pitch");

// 4) the number, as the next message -> consumed and tracked
r = await say("STEADFAST123456");
assert.equal(r.intent, "tracking", "V4.5/B: the reply is consumed as the tracking number");
assert.ok(r.reply.includes("STEADFAST123456") && /In transit/.test(r.reply), "shipment status returned from the public endpoint");

// 5) "Shipping cost?" -> shipping quote
r = await say("Shipping cost?");
assert.equal(r.intent, "shipping");
assert.ok(r.reply.includes("70"), "inside-city fee quoted");

// 6) "Track my order" -> asks; the reply number is consumed
r = await say("Track my order");
assert.equal(r.intent, "order_tracking");
r = await say("ORD-1001");
assert.equal(r.intent, "order_tracking", "V4.5/B: the reply is consumed as the order number");
assert.ok(r.reply.includes("ORD-1001"), "order-tracking flow continues with the given number (verification asked next)");

// 7) chip ACTION variant (fresh session): the widget's structured action
//    routes directly even though the label is the same text
const chip = track(await ChatService.handle(CK, { message: "Track my shipment", sessionId: "v45-chip", action: { type: "track_shipment" } }));
assert.equal(chip.intent, "tracking", "V4.5/A: chip action track_shipment routes directly");
assert.ok(/tracking number/i.test(chip.reply), "V4.5/A: chip action also asks for the number");
const chip2 = track(await ChatService.handle(CK, { message: "STEADFAST123456", sessionId: "v45-chip" }));
assert.equal(chip2.intent, "tracking", "V4.5/A+B: number after a chip tap is consumed too");
assert.ok(/In transit/.test(chip2.reply), "chip-initiated tracking completes");

// 8) "I want to send a gift" with the switch OFF -> stopped at START
r = await say("I want to send a gift");
assert.ok(/isn't available/i.test(r.reply), "V4.5/D: switch off -> friendly stop at start");
assert.ok(!/Who is this gift for/i.test(r.reply), "V4.5/D: no details are collected when the switch is off");
assert.equal(GiftService.hasFlow(`${CK}:${S}`), false, "V4.5/D: no gift flow left open");
assert.equal(LeadsService.getPendingLeadAsk(`${CK}:${S}`)?.source, "gift", "V4.5/D: lead alternative offered instead");
// (the pending gift lead ask is answered by the next message declining it)
r = await say("no");
assert.ok(/keep chatting/i.test(r.reply), "declining the gift lead offer is accepted gracefully");

// 9) "what else you can do" -> capabilities conversation
r = await say("what else you can do");
assert.equal(r.intent, "about", "V4.5/C: capabilities question -> about");
assert.ok(!LeadsService.getPendingLeadAsk(`${CK}:${S}`), "V4.5/C: no lead pitch for a capabilities question");

// 10) "are you a chat bot" + "serve" -> conversation, never a search
r = await say("are you a chat bot");
assert.equal(r.intent, "about");
r = await say("serve");
assert.equal(r.intent, "about", "V4.5/C: single generic word -> about");

// 11) "Talk to support" -> support answer
r = await say("Talk to support");
assert.equal(r.intent, "human", "support chip routes to support");

// ── Phase 2: gift switch ON — the "premimum" journey ───────────────────
SETTINGS.chatbot_gift_order_enabled = true;
const G = "v45-gift-on";
const gSay = async (message) => track(await ChatService.handle(CK, { message, sessionId: G }));
r = await gSay("I want to send a gift");
assert.ok(/Who is this gift for/i.test(r.reply), "V4.5/D: switch on -> flow starts by asking the recipient");
r = await gSay("Towfiq");
assert.ok(/occasion/i.test(r.reply), "occasion asked");
r = await gSay("birthday");
assert.ok(/budget/i.test(r.reply), "budget asked");
r = await gSay("1500");
assert.ok(/Samsung Bluetooth/.test(r.reply) && /800/.test(r.reply), "in-budget suggestions shown");
// the user repeated the recipient's name at the pick step (transcript):
// a pick prompt comes back, NOT a "couldn't find" search failure
r = await gSay("Towfiq");
assert.ok(!/couldn't find|could not find/i.test(r.reply), "V4.5/D: repeated answer at pick step is not a search failure");
assert.ok(/pick/i.test(r.reply), "V4.5/D: pick prompt re-shown");
r = await gSay("1");
assert.ok(/Standard wrap — 100/.test(r.reply) && /Premium wrap — 250/.test(r.reply), "wrap options with fees");
// THE typo from the transcript:
r = await gSay("premimum");
assert.ok(/personal message/i.test(r.reply), "V4.5/D: 'premimum' accepted as Premium and the flow moves on");
r = await gSay("skip");
assert.ok(/deliver/i.test(r.reply), "address asked");
r = await gSay("Dhaka, 01681164841");
assert.ok(r.reply.includes("Gift wrap (Premium): 250 BDT"), "V4.5/D: confirm summary shows the tier ACTUALLY chosen (Premium 250)");
assert.ok(!r.reply.includes("Gift wrap (Standard)"), "V4.5/D: summary never silently falls back to Standard");
assert.ok(r.reply.includes("Total: 1120 BDT"), "total = 800 product + 250 premium wrap + 70 delivery");
r = await gSay("yes");
assert.equal(placeCalls, 1, "V4.5/D: gift order placed exactly once with the switch on");
assert.ok(placeBody.includes('"giftWrap":"premium"'), "shop received the premium gift payload");
assert.ok(/ORD-G-45/.test(r.reply), "placed order reference returned");

// wrap re-ask: an unparseable tier answer re-asks instead of defaulting
const G2 = "v45-gift-reask";
const g2 = async (message) => track(await ChatService.handle(CK, { message, sessionId: G2 }));
await g2("I want to send a gift"); await g2("Rahim"); await g2("Eid"); await g2("2000"); await g2("1");
r = await g2("banana");
assert.ok(/didn't catch/i.test(r.reply), "V4.5/D: unparseable wrap answer re-asks with the two options");
assert.equal(GiftService.hasFlow(`${CK}:${G2}`), true, "flow stays open on the wrap step");
r = await g2("2");
assert.ok(/personal message/i.test(r.reply), "V4.5/D: numeric pick '2' selects Premium and moves on");

// ── Global forbidden-string sweep over EVERY reply above ───────────────
for (const reply of allReplies) {
  assert.ok(!/could not find a product matching/i.test(reply), `forbidden not-found template in reply: ${reply.slice(0, 80)}`);
  assert.ok(!/gift patch/i.test(reply), `forbidden internal wording in reply: ${reply.slice(0, 80)}`);
  assert.ok(!/doesn't carry/i.test(reply), `lead pitch fired for a non-product phrase: ${reply.slice(0, 80)}`);
}
console.log("V45-TRANSCRIPT OK: offers/browse(no text duplication)/tracking ask+consume (typed + chip action)/shipping/order tracking/gift switch-off stop-at-start + lead offer/capabilities/support — then switch-on gift flow with 'premimum' -> Premium 250 in the summary, order placed once, wrap re-ask on garbage; zero forbidden strings in any reply");
stub.close();
process.exit(0);
