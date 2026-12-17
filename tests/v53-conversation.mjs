// V5.3 CONVERSATION suite (run AFTER `npx tsc`):  node tests/v53-conversation.mjs
// Replays the owner's real failing chat and asserts every failure is gone:
//  "Write me in Bengali" / "Do you write in Bengali" were product searches ("we don't carry …") + a lead pitch;
//  "Tell me about you" was a product lookup that attached a random card and hijacked "this product";
//  "Write me … details in English" became the ORDER NUMBER "WritemetestosteroneboosterdetailsinEnglish".
import assert from "node:assert";
import { createServer } from "node:http";
const PORT = 5373;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`; process.env.SHOP_STOREFRONT_URL = "https://stubshop.example";
process.env.AI_API_KEY = "k"; process.env.AI_PROVIDER = "openai-compatible"; process.env.AI_MODEL = "m"; process.env.AI_BASE_URL = `http://127.0.0.1:${PORT}/ai`;
process.env.SETTINGS_CACHE_TTL_MS = "0"; delete process.env.DATABASE_URL;
const { extractLanguageDirective } = await import("../dist/app/modules/Language/language.js");
const { relatesTo, pickRelevant } = await import("../dist/app/modules/Chat/relevance.js");
const { detectIntent, isConversationalQuery } = await import("../dist/app/modules/Chat/chat.intent.js");

// ── pure units ───────────────────────────────────────────────────────────
const D = extractLanguageDirective;
assert.deepEqual([D("Write me in Bengali")?.lang, D("Write me in Bengali")?.pure], ["bn", true]);
assert.equal(D("Do you write in Bengali")?.question, true);
const mixed = D("Write me testosterone booster details in English"); assert.deepEqual([mixed.lang, mixed.pure, mixed.stripped], ["en", false, "Write me testosterone booster details"]);
assert.equal(D("reply in English please")?.pure, true); assert.equal(D("বাংলায় বলুন")?.pure, true); assert.equal(D("ইংরেজিতে বলো")?.lang, "en");
for (const no of ["Show me products", "Tea in English style", "English breakfast tea", "Price of testosterone booster"]) assert.equal(D(no), null, no);
assert.equal(detectIntent("Tell me about you").intent, "about"); assert.equal(detectIntent("tell me about yourself").intent, "about"); assert.equal(detectIntent("Tell me about your shop").intent, "about");
assert.equal(detectIntent("Tell me about this product").intent, "product_details");
assert.ok(isConversationalQuery("write in bengali")); assert.ok(!isConversationalQuery("testosterone booster"));
const P = n => ({ id: n, name: n, category: "Supplements", tags: [], shortDescription: "" });
assert.equal(relatesTo("you", P("Manee Gluta Collagen Pink Juice")), false, "a fuzzy hit that shares no word is NOT a match");
assert.equal(relatesTo("testosterone booster", P("Six Star Testosterone Booster 60 Caplets")), true);
assert.equal(pickRelevant("zzqx", [P("Six Star Testosterone Booster")]), undefined); assert.ok(relatesTo("টেস্টোস্টেরন", P("Anything")), "non-Latin queries are accepted as before");

// ── stub shop + stub AI (records the last AI request so the reply language can be asserted) ──
const mk = (publicId, name, price, desc, cat) => ({ id: Math.abs([...publicId].reduce((a, c) => a * 31 + c.charCodeAt(0), 7)) % 9000, publicId, name, slug: publicId, status: "ACTIVE", shortDescription: desc.slice(0, 80), description: desc, tags: [], categories: [{ category: { name: cat } }], images: [{ url: `https://img/${publicId}.jpg`, isPrimary: true }], variants: [{ id: 1, price, stock: 10, isDefault: true }] });
const rows = [mk("manee", "Manee Gluta Collagen Pink Juice 30 Sachets", 1380, "Mixed-berry beauty drink with collagen. Mix one sachet with water.", "Skin, Hair & Joints"), mk("sixstar", "Six Star Testosterone Booster with Rhodiola 60 Caplets", 3050, "Supports natural hormone balance and free testosterone for athletes.", "Men’s Health"), mk("natrol", "Natrol Melatonin 1mg Sleep Support 90 Tablets", 2260, "Sleep support melatonin.", "Stress & Relaxation")];
let lastAi = ""; const send = (res, o, c = 200) => { res.writeHead(c, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
const server = createServer((req, res) => { const u = new URL(req.url, "http://x"); let body = ""; req.on("data", d => body += d); req.on("end", () => {
  if (u.pathname.startsWith("/ai/")) { const all = JSON.stringify(JSON.parse(body || "{}").messages || []); if (!/search brief|product-matching/.test(all)) lastAi = all;
    return send(res, { choices: [{ message: { content: /search brief|product-matching/.test(all) ? "{}" : "[AI] ok" } }] }); }
  if (u.pathname === "/api/products") { const q = (u.searchParams.get("search") || "").toLowerCase(); const f = rows.filter(r => !q || `${r.name} ${r.description}`.toLowerCase().includes(q)); return send(res, { success: true, data: { total: f.length, page: 1, limit: 30, products: f } }); }
  const m = u.pathname.match(/\/api\/products\/(slug|publicId)\/(.+)/); if (m) { const r = rows.find(x => x.slug === decodeURIComponent(m[2])); return r ? send(res, { success: true, data: r }) : send(res, {}, 404); }
  send(res, { success: true, data: {} }); }); }).listen(PORT);
const { ChatService } = await import("../dist/app/modules/Chat/chat.service.js");
const say = (m, sid) => ChatService.handle("c53", { message: m, sessionId: sid });
const names = r => (r.products || []).map(p => p.name);

// ── the owner's transcript ───────────────────────────────────────────────
const S = "t53-main";
let r = await say("Hello", S); assert.equal(r.intent, "greeting");
r = await say("Tell me about you", S); assert.equal(r.intent, "about", "about the assistant, not a product lookup"); assert.equal(names(r).length, 0, "no random product card");
r = await say("Price of testosterone booster", S); assert.deepEqual(names(r), ["Six Star Testosterone Booster with Rhodiola 60 Caplets"]);
r = await say("Tell me about this product", S); assert.equal(r.intent, "product_details"); assert.match(names(r)[0], /Six Star/, '"this product" is the one just discussed, not an older card');
r = await say("Write me in Bengali", S);
assert.equal(r.intent, "language"); assert.equal(r.language, "bn"); assert.ok(/[\u0980-\u09FF]/.test(r.reply), "confirmed in Bangla"); assert.ok(!/could not find|doesn't carry/i.test(r.reply), "NOT a product search"); assert.equal(names(r).length, 0);
r = await say("Price of testosterone booster", S); assert.equal(r.language, "bn", "the request is a STANDING preference — it survives an English-looking message"); assert.match(lastAi, /Bangla/, "the AI is told to answer in Bangla");
r = await say("Do you write in Bengali", S); assert.equal(r.intent, "language"); assert.match(r.reply, /হ্যাঁ/);
r = await say("Track my order", S); assert.equal(r.intent, "order_tracking");
r = await say("Shipping cost?", S); assert.equal(r.intent, "shipping");
r = await say("Write me testosterone booster details in English", S);
assert.notEqual(r.intent, "order_tracking", "must NOT be swallowed as an order number"); assert.equal(r.intent, "product_details"); assert.match(names(r)[0], /Six Star/); assert.equal(r.language, "en"); assert.match(lastAi, /Reply in English/);
r = await say("Write me in Bengali", S); r = await say("Show me products", S); assert.equal(r.language, "bn");

// ── pending order-number step: real numbers only ─────────────────────────
r = await say("Track my order", "t53-ord1"); r = await say("ORD-12345", "t53-ord1"); assert.equal(r.intent, "order_tracking", "a real order number is accepted");
r = await say("Track my order", "t53-ord2"); r = await say("my order is ORD-1042", "t53-ord2"); assert.equal(r.intent, "order_tracking", "…also inside a sentence");
r = await say("Track my order", "t53-ord3"); r = await say("Please explain how shipping insurance works for fragile goods", "t53-ord3"); assert.notEqual(r.intent, "order_tracking", "a sentence is never an order number");

// ── a NAMED lookup that finds nothing must say so (no random card, no silent fallback to the last product) ──
r = await say("Price of testosterone booster", "t53-n"); r = await say("Tell me about zzqx", "t53-n");
assert.equal(names(r).length, 0, "no unrelated card"); assert.match(r.reply, /zzqx/);

// ── not-found: grounded reply, and the lead pitch is made once, not after every miss ──
r = await say("Do you sell flying carpets", "t53-nf"); assert.equal(r.intent, "product_search"); assert.match(r.reply, /doesn't carry|\[AI\]/);
const first = r.reply.includes("doesn't carry"); r = await say("Do you sell magic lamps", "t53-nf");
assert.ok(!r.reply.includes("doesn't carry"), "no second pitch right after the first" + (first ? "" : " (first was AI-only)"));
server.close(); console.log("v53-conversation: all assertions passed"); process.exit(0);
