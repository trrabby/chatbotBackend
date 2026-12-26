// V5.2 FIXES suite (run AFTER `npx tsc`):  node tests/v52-fixes.mjs
// The owner's five adjustments:
//  (1) taller widget window (static checks on the widget source);
//  (2) picture search degrades exact → same BRAND → same KIND, honestly
//      labelled, and only then no-match + the lead/notify offer — the
//      live failure was a recognised "Tissot watch, silver, steel, white
//      dial" matching NOTHING in a shop that sells watches;
//  (3) no "☰ Menu" button — options inline with More (static checks);
//  (4) listings capped at 5 with a working "See more" (action + typed,
//      EN + BN), and NO recommendations attached by default;
//  (5) WhatsApp-style quoted replies: the quote reaches the AI's context
//      and resolves the session's product in focus.
import assert from "node:assert";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const PORT = 5372;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`;
process.env.SHOP_STOREFRONT_URL = "https://stubshop.example";
process.env.AI_API_KEY = "test-key";
process.env.AI_PROVIDER = "openai-compatible";
process.env.AI_MODEL = "gpt-4o-mini";
process.env.AI_BASE_URL = `http://127.0.0.1:${PORT}/ai`;
process.env.SETTINGS_CACHE_TTL_MS = "0";
delete process.env.DATABASE_URL;
delete process.env.SHOP_GIFT_ORDER_ENABLED;

const { detectIntent, isSeeMoreMessage } = await import("../dist/app/modules/Chat/chat.intent.js");
const { parseVisionFacets, ImageSearchService } = await import("../dist/app/modules/ImageSearch/imagesearch.service.js");
const { ChatService, contextProduct } = await import("../dist/app/modules/Chat/chat.service.js");
const { LeadsService } = await import("../dist/app/modules/Leads/leads.service.js");
const { buildSopSystemPrompt } = await import("../dist/app/modules/Ai/ai.sop.js");

// ── 1. Pure units: facets, see-more phrasing, routing guards ──────────
assert.deepEqual(parseVisionFacets("Tissot watch, silver, steel, white dial, analog watch, luxury watch"), { brand: "tissot", type: "watch", terms: ["tissot watch", "silver", "steel", "white dial", "analog watch", "luxury watch"] });
assert.equal(parseVisionFacets("Tumi watch, black, leather").brand, "tumi");
assert.equal(parseVisionFacets("silver, steel, analog watch").brand, undefined, "an adjective first word is not a brand");
assert.equal(parseVisionFacets("silver, steel, analog watch").type, "watch");
for (const m of ["see more", "See more", "show more", "more", "more products", "আরো দেখান", "আরো দেখাও", "আরও", "আরো পণ্য দেখান"]) assert.ok(isSeeMoreMessage(m.toLowerCase()), `see-more phrase: ${m}`);
for (const m of ["I want more information about this product", "recommend me more watches", "show me products", "more than 500 taka"]) assert.ok(!isSeeMoreMessage(m.toLowerCase()), `not a see-more phrase: ${m}`);
const I = m => detectIntent(m).intent;
assert.equal(I("see more"), "see_more");
assert.equal(I("আরো দেখান"), "see_more", "the BN see-more phrase beats the recommend rule's bare আরো");
assert.equal(I("show me products"), "browse", "browse routing unchanged");
assert.equal(I("watch"), "product_search");

// ── 2. SOP carries the new rules ──────────────────────────────────────
const sop = buildSopSystemPrompt({ lang: "en" });
assert.ok(sop.includes("SEE MORE"), "SOP: listing/see-more rule reached the AI");
assert.ok(sop.includes("PICTURE SEARCH"), "SOP: picture-search ladder reached the AI");
assert.ok(sop.includes("QUOTED REPLIES"), "SOP: quoted-reply rule reached the AI");
assert.ok(/NEVER attach extra/i.test(sop), "SOP: no unasked recommendations");

// ── 3. Widget static checks (fixes 1, 3, 4-UI, 5-UI) ──────────────────
const widget = readFileSync(new URL("../widget/ChatWidget.tsx", import.meta.url), "utf8");
assert.ok(widget.includes("height: 660"), "widget: taller panel (660px)");
assert.ok(widget.includes("calc(100dvh - 108px)"), "widget: height capped by the viewport");
assert.ok(!widget.includes("☰"), "widget: no ☰ menu button anywhere");
assert.ok(!widget.includes("menuOpen") && !widget.includes("menuBtn"), "widget: menu button + its state removed");
assert.ok(widget.includes("lastActions.length ? lastActions : menuItems"), "widget: options live in the one inline row");
assert.ok(widget.includes('"see_more"') && widget.includes("See more"), "widget: See more button wired to the structured action");
assert.ok(widget.includes("hasMore"), "widget: hasMore drives the See more button");
assert.ok(!widget.includes("cb-replybtn") && !widget.includes("↩"), "widget: no per-answer reply button/icon (swipe only)");
assert.ok(widget.includes("onTouchStart") && widget.includes("startReply"), "widget: swipe/long-press reply present");
assert.ok(widget.includes("replyTo") && widget.includes("Replying to"), "widget: quote bar + replyTo payload present");

// ── 4. Stub shop + stub AI ────────────────────────────────────────────
const watchRow = (i, name, brand, opts = {}) => ({ id: 200 + i, publicId: `w${i}`, name, slug: `watch-${i}`, status: "ACTIVE",
  shortDescription: opts.short || "A wrist watch", tags: opts.tags || ["watch"], categories: [{ category: { name: opts.category || "Watches" } }],
  brand: { name: brand }, variants: [{ id: 2000 + i, price: 1000 + i * 100, stock: 5, isDefault: true }] });
let ROWS = [];
let VISION_TEXT = "Tissot watch, silver, steel, white dial, analog watch, luxury watch";
const aiCalls = [];
const stub = createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const p = u.pathname;
  if (p === "/ai/chat/completions" && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => {
      let content = "Stub AI answer.";
      try {
        const b = JSON.parse(raw);
        aiCalls.push(b);
        const hasImage = (b?.messages || []).some(m => Array.isArray(m.content) && m.content.some(part => part.type === "image_url"));
        if (hasImage) content = VISION_TEXT;
      } catch {}
      send(200, { choices: [{ message: { content } }] });
    });
    return;
  }
  if (p === "/ai/embeddings") return send(404, { error: "no embeddings here" });
  const api = p.replace(/^\/api/, "");
  if (api === "/site-settings") return send(200, { success: true, data: {} });
  if (api === "/categories/tree") return send(200, { success: true, data: [{ id: 1, name: "Watches", children: [] }, { id: 2, name: "Shoes", children: [] }] });
  if (api === "/products") {
    const q = (u.searchParams.get("search") || "").toLowerCase().trim();
    const st = u.searchParams.get("status");
    const brandQ = (u.searchParams.get("brandName") || "").toLowerCase();
    const catQ = (u.searchParams.get("categoryName") || "").toLowerCase();
    const limit = Number(u.searchParams.get("limit") || 12);
    let rows = ROWS.filter(r => !st || r.status === st);
    if (brandQ) rows = rows.filter(r => (r.brand?.name || "").toLowerCase().includes(brandQ));
    if (catQ) rows = rows.filter(r => (r.categories?.[0]?.category?.name || "").toLowerCase().includes(catQ));
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      rows = rows.filter(r => { const hay = [r.name, r.shortDescription, ...(r.tags || []), r.categories?.[0]?.category?.name || "", r.brand?.name || ""].join(" ").toLowerCase(); return tokens.every(t => hay.includes(t)); });
    }
    return send(200, { success: true, data: { total: rows.length, page: 1, limit, products: rows.slice(0, limit) } });
  }
  const slugM = api.match(/^\/products\/slug\/(.+)$/);
  if (slugM) { const base = ROWS.find(x => x.slug === slugM[1]); return base ? send(200, { success: true, data: { ...base, description: `${base.name} — full description.` } }) : send(404, { success: false, message: "not found" }); }
  const idM = api.match(/^\/products\/publicId\/(.+)$/);
  if (idM) { const base = ROWS.find(x => x.publicId === idM[1]); return base ? send(200, { success: true, data: { ...base, description: `${base.name} — full description.` } }) : send(404, { success: false, message: "not found" }); }
  const revM = api.match(/^\/reviews\/product\/(.+)$/);
  if (revM) return send(200, { success: true, data: { total: 0, ratingBreakdown: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, reviews: [] } });
  return send(404, { success: false, message: `stub: no route ${api}` });
});
await new Promise(r => stub.listen(PORT, r));
const img = (sessionId) => ImageSearchService.search("v52img", { buffer: Buffer.from("fake-image"), originalName: "photo.jpg", mime: "image/jpeg", sessionId });

// ── 5. Picture ladder: BRAND rung ─────────────────────────────────────
ROWS = [
  watchRow(1, "Tissot Classic Leather Watch", "Tissot", { short: "Leather strap dress watch", tags: ["leather"] }),
  watchRow(2, "Tissot Chrono Steel Watch", "Tissot", { short: "Steel chronograph", tags: ["chrono"] }),
  watchRow(3, "Fossil Grant Watch", "Fossil"),
];
let res = await img("img-a");
assert.equal(res.matchTier, "brand", `expected the brand rung, got ${res.matchTier}: ${res.reply}`);
assert.deepEqual(res.products.map(p => p.name), ["Tissot Classic Leather Watch", "Tissot Chrono Steel Watch"], "the brand's other products are shown");
assert.ok(/don't have that exact Tissot model/i.test(res.reply), "honest wording: not the exact model — " + res.reply);
assert.ok(!/found these products/i.test(res.reply), "alternatives are never phrased as the photographed item");

// ── 6. Picture ladder: CATEGORY rung ──────────────────────────────────
ROWS = [
  watchRow(4, "Fossil Grant Steel Watch", "Fossil", { short: "Silver steel watch", tags: ["steel", "silver"] }),
  watchRow(5, "Casio Vintage Watch", "Casio", { short: "Retro digital watch", tags: ["retro"] }),
];
res = await img("img-b");
assert.equal(res.matchTier, "category", `expected the category rung, got ${res.matchTier}: ${res.reply}`);
assert.equal(res.products.length, 2, "both watches in the shop are offered as alternatives");
assert.equal(res.products[0].name, "Fossil Grant Steel Watch", "attribute overlap (silver/steel) ranks first");
assert.ok(/don't have that exact item/i.test(res.reply) && /other watch/i.test(res.reply), "honest alternatives wording — " + res.reply);

// ── 7. Picture ladder: NONE rung → no-match + lead offer ──────────────
ROWS = [{ id: 300, publicId: "s1", name: "Running Shoes", slug: "running-shoes", status: "ACTIVE", shortDescription: "Lightweight runners", tags: ["shoes"], categories: [{ category: { name: "Shoes" } }], brand: { name: "Nike" }, variants: [{ id: 3000, price: 4500, stock: 4, isDefault: true }] }];
res = await img("img-c");
assert.equal(res.matchTier, "none");
assert.equal(res.products.length, 0);
assert.ok(/could not match/i.test(res.reply), "the honest no-match stays — " + res.reply);
assert.ok(/note it down/i.test(res.reply), "the value-first notify offer is attached");
assert.equal(LeadsService.getPendingLeadAsk("v52img:img-c")?.source, "not_listed", "the lead ask is armed for the follow-up message");

// ── 8. See more: 12 results page 5 + 5 + 2, no recommendations ────────
ROWS = Array.from({ length: 12 }, (_, i) => watchRow(i + 1, `Watch ${String(i + 1).padStart(2, "0")}`, "Generic"));
const CK = "v52";
const say = (message, sessionId, extra = {}) => ChatService.handle(CK, { message, sessionId, ...extra });
const r1 = await say("watch", "sm-1");
assert.equal(r1.intent, "product_search");
assert.equal(r1.products.length, 5, "first page is capped at 5");
assert.equal(r1.hasMore, true, "more pages exist");
assert.deepEqual(r1.recommendations, [], "NO 'You may also like' on a search reply");
const r2 = await say("See more", "sm-1", { action: { type: "see_more" } });
assert.equal(r2.intent, "see_more");
assert.equal(r2.products.length, 5, "second page via the button action");
assert.equal(r2.hasMore, true);
const r3 = await say("See more", "sm-1", { action: { type: "see_more" } });
assert.equal(r3.products.length, 2, "last page holds the remainder");
assert.ok(!r3.hasMore, "the button disappears when the list is exhausted");
const allIds = [...r1.products, ...r2.products, ...r3.products].map(p => p.id);
assert.equal(new Set(allIds).size, 12, "pages never repeat a product");
// Typed see-more, EN + BN, on a fresh session:
const t1 = await say("watch", "sm-2");
assert.equal(t1.products.length, 5);
const t2 = await say("see more", "sm-2");
assert.equal(t2.intent, "see_more"); assert.equal(t2.products.length, 5);
const t3 = await say("আরো দেখান", "sm-2");
assert.equal(t3.intent, "see_more"); assert.equal(t3.products.length, 2); assert.ok(!t3.hasMore);
// Browse pages too, and carries no recommendations either:
const b1 = await say("show me products", "sm-3");
assert.equal(b1.products.length, 5); assert.equal(b1.hasMore, true);
assert.deepEqual(b1.recommendations, [], "NO 'You may also like' on browse either");

// ── 9. Quoted reply: AI context + product-in-focus resolution ─────────
// First give the session a listing (cards Watch 01–05)…
const q1 = await say("watch", "q-1");
assert.equal(q1.products.length, 5);
const qBefore = aiCalls.length;
const q3 = await say("tell me about this product", "q-1", { replyTo: { role: "assistant", content: "Here are the details for Watch 03 — steel strap, price 1300." } });
assert.equal(q3.intent, "product_details");
assert.equal(q3.products[0]?.name, "Watch 03", "the follow-up resolves to the QUOTED product, not the first card");
assert.equal(contextProduct(`${CK}:q-1`)?.name, "Watch 03", "the quoted product becomes the session's product in focus");
const turnCalls = aiCalls.slice(qBefore);
assert.ok(turnCalls.length >= 1, "the AI was called for the details answer");
assert.ok(turnCalls.some(c => JSON.stringify(c.messages).includes("replying to this earlier message") && JSON.stringify(c.messages).includes("Watch 03 — steel strap")), "the quote reached the AI's messages verbatim");

stub.close();
console.log("V52 FIXES TESTS PASSED: picture ladder (brand → category → honest no-match + lead offer), listings capped at 5 with See more (action + typed EN/BN) and zero default recommendations, quoted replies reaching the AI + resolving the product in focus, widget taller / menu button gone / quote UI present (static), SOP updated");
