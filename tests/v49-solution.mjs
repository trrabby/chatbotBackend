// V4.9 SOLUTION suite (run AFTER `npx tsc`):  node tests/v49-solution.mjs
// The user's requirement: a customer tells a STORY ("I have low
// testosterone — do you have any solution?") and the bot must search the
// context across ALL products and EVERY product parameter (name,
// description, attributes, tags, category, brand) and answer
// professionally with the matching product.
// The stub shop mimics the REAL shop's payload split: LIST rows carry
// shortDescription/tags/category/brand/rating but NO description and NO
// attributes; DETAIL payloads carry description + attributes. The key
// product's NAME and SHORT DESCRIPTION never mention the problem word —
// the match can only come from its description/attributes.
import assert from "node:assert";
import { createServer } from "node:http";
const PORT = 5349;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`;
process.env.SHOP_STOREFRONT_URL = "https://stubshop.example";
process.env.AI_API_KEY = "test-key";
process.env.AI_PROVIDER = "openai-compatible";
process.env.AI_MODEL = "gpt-4o-mini";
process.env.AI_BASE_URL = `http://127.0.0.1:${PORT}/ai`;
process.env.SETTINGS_CACHE_TTL_MS = "0";
delete process.env.SHOP_GIFT_ORDER_ENABLED;

const { detectIntent, parseProblem } = await import("../dist/app/modules/Chat/chat.intent.js");
const { normaliseProduct } = await import("../dist/app/modules/ShopConnector/shopconnector.service.js");
const { parseSelection, lexicalMatches, productEvidence } = await import("../dist/app/modules/Solution/solution.service.js");

// ── 1. Pure intent routing ─────────────────────────────────────────────
const I = m => detectIntent(m).intent;
assert.equal(I("I have low testosterone. Do you have any solution?"), "solution");
assert.equal(I("I have lower testosterone level and I feel tired all the time. Is there anything for it?"), "solution");
assert.equal(I("I need something for back pain"), "solution");
assert.equal(I("আমার চুল পড়ার সমস্যা, কোন সমাধান আছে?"), "solution");
assert.equal(I("আমার টেস্টোস্টেরন কম, সমস্যায় ভুগছি"), "solution");
assert.notEqual(I("testosterone booster"), "solution", "a bare product name stays a product search");
assert.equal(I("testosterone booster"), "product_search");
assert.notEqual(I("I have a question about shipping"), "solution");
assert.notEqual(I("I have a problem with my order"), "solution", "commerce complaints are not health problems");
assert.notEqual(I("I have a coupon code"), "solution");
assert.equal(parseProblem("Do you sell office chairs?"), null);

// ── 2. Pure normaliser: the evidence fields survive ────────────────────
const listRow = { id: 101, publicId: "p-vital", name: "Herbal Vitality Capsules", slug: "herbal-vitality-capsules", status: "ACTIVE",
  shortDescription: "Daily herbal supplement for men's vitality", tags: ["men's health", "energy"],
  categories: [{ category: { name: "Supplements" } }], brand: { name: "NaturePure" }, averageRating: 4.6, reviewCount: 18,
  variants: [{ id: 1001, price: 1450, stock: 8, isDefault: true }] };
const np = normaliseProduct(listRow);
assert.equal(np.shortDescription, "Daily herbal supplement for men's vitality");
assert.deepEqual(np.tags, ["men's health", "energy"]);
assert.equal(np.rating, 4.6); assert.equal(np.reviewCount, 18);
const detailRow = { ...listRow, description: "Formulated to support healthy testosterone levels.",
  attributes: [{ name: "Key ingredients", value: "Ashwagandha, Shilajit" }, { name: "Supports", value: "Testosterone levels, stamina" }] };
const dp = normaliseProduct(detailRow);
assert.deepEqual(dp.attributes, [{ name: "Key ingredients", value: "Ashwagandha, Shilajit" }, { name: "Supports", value: "Testosterone levels, stamina" }]);
assert.ok(dp.description.includes("testosterone"));

// ── 3. Pure selection parsing + lexical fallback ───────────────────────
const fake = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
assert.deepEqual(parseSelection('{"matches":[{"id":"b","why":"relates"}]}', fake).map(m => m.product.id), ["b"]);
assert.deepEqual(parseSelection('```json\n{"matches":[]}\n```', fake), [], "an explicit empty selection is a definitive no-match");
assert.equal(parseSelection("no json here", fake), null);
assert.deepEqual(parseSelection('{"matches":[{"id":"zzz","why":"x"}]}', fake), [], "unknown ids are dropped, never invented");
const lex = lexicalMatches("low testosterone support", [dp, { id: "x", name: "Mug", price: 100 }]);
assert.ok(lex.length && lex[0].product.name === "Herbal Vitality Capsules", "lexical fallback matches on description/attributes");
assert.ok(productEvidence(dp, n => `${n} BDT`).includes("Ashwagandha"), "evidence block carries attributes");

// ── 4. End-to-end: stub shop (real payload split) + stub AI ────────────
const LIST = [
  listRow,
  { id: 102, publicId: "p-belt", name: "Back Support Belt", slug: "back-support-belt", status: "ACTIVE",
    shortDescription: "Adjustable lumbar belt", tags: ["orthopedic"], categories: [{ category: { name: "Health Care" } }], brand: { name: "OrthoCare" },
    variants: [{ id: 1002, price: 950, stock: 5, isDefault: true }] },
  { id: 103, publicId: "p-earbuds", name: "Wireless Earbuds", slug: "wireless-earbuds", status: "ACTIVE",
    shortDescription: "Pocket earbuds with charging case", tags: ["audio"], categories: [{ category: { name: "Electronics" } }], brand: { name: "SoundX" },
    variants: [{ id: 1003, price: 1500, stock: 3, isDefault: true }] },
  { id: 104, publicId: "p-protein", name: "Whey Protein Powder", slug: "whey-protein-powder", status: "ACTIVE",
    shortDescription: "Protein for muscle recovery", tags: ["fitness"], categories: [{ category: { name: "Supplements" } }], brand: { name: "NaturePure" }, averageRating: 4.2, reviewCount: 7,
    variants: [{ id: 1004, price: 2200, stock: 6, isDefault: true }] },
];
const DETAILS = {
  "herbal-vitality-capsules": { description: "Formulated with ashwagandha and shilajit to support healthy testosterone levels, stamina and daily energy in men.", attributes: [{ name: "Key ingredients", value: "Ashwagandha, Shilajit" }, { name: "Supports", value: "Testosterone levels, stamina, energy" }] },
  "back-support-belt": { description: "Provides firm lumbar support during work, lifting and travel.", attributes: [{ name: "Supports", value: "Lower back pain relief and posture" }] },
  "wireless-earbuds": { description: "Bluetooth earbuds, 24h battery.", attributes: [{ name: "Battery", value: "24 hours" }] },
  "whey-protein-powder": { description: "Supports muscle growth and post-workout recovery.", attributes: [{ name: "Protein per scoop", value: "24g" }] },
};
const aiCalls = [];
const stub = createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const p = u.pathname;
  if (p === "/ai/chat/completions" && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => {
      let content = "AI-ANSWER: happy to help with that.";
      try {
        const b = JSON.parse(raw);
        const sys = b?.messages?.find(m => m.role === "system")?.content || "";
        const user = b?.messages?.filter(m => m.role === "user").map(m => m.content).join("\n") || "";
        aiCalls.push({ system: sys, user });
        if (sys.includes("product-matching engine")) {
          // Behave like a grounded matcher: read the PROBLEM (the quoted
          // first line — not the catalogue evidence), then pick the
          // product whose evidence block mentions the problem's key term.
          const problemText = (user.match(/"([^"]+)"/) || [])[1] || "";
          const term = /testosterone/i.test(problemText) ? "testosterone" : /back pain/i.test(problemText) ? "back pain" : null;
          if (!term) content = JSON.stringify({ matches: [] });
          else {
            const blocks = user.split(/\[pid: /).slice(1);
            const hit = blocks.find(bl => new RegExp(term, "i").test(bl));
            content = hit ? JSON.stringify({ matches: [{ id: hit.split("]")[0].trim(), why: `Its own description/attributes mention ${term}.` }] }) : JSON.stringify({ matches: [] });
          }
        } else if (sys.includes("FACTS FOR THIS ANSWER")) {
          content += " " + sys.slice(sys.indexOf("FACTS FOR THIS ANSWER"));
        }
      } catch {}
      send(200, { choices: [{ message: { content } }] });
    });
    return;
  }
  const api = p.replace(/^\/api/, "");
  if (api === "/site-settings") return send(200, { success: true, data: {} });
  if (api === "/categories/tree") return send(200, { success: true, data: [{ id: 1, name: "Supplements", children: [] }, { id: 2, name: "Electronics", children: [] }, { id: 3, name: "Health Care", children: [] }] });
  if (api === "/products") {
    const q = (u.searchParams.get("search") || "").toLowerCase().trim();
    const st = u.searchParams.get("status");
    const limit = Number(u.searchParams.get("limit") || 12); const page = Number(u.searchParams.get("page") || 1);
    let rows = LIST.filter(r => !st || r.status === st);
    if (q) rows = rows.filter(r => [r.name, r.shortDescription, ...(r.tags || []), r.categories?.[0]?.category?.name || ""].join(" ").toLowerCase().includes(q)
      || q.split(/\s+/).some(t => t.length >= 4 && r.name.toLowerCase().includes(t)));
    const total = rows.length;
    return send(200, { success: true, data: { total, page, limit, products: rows.slice((page - 1) * limit, page * limit) } });
  }
  const slugM = api.match(/^\/products\/slug\/(.+)$/);
  if (slugM) { const base = LIST.find(x => x.slug === slugM[1]); return base ? send(200, { success: true, data: { ...base, ...(DETAILS[base.slug] || {}) } }) : send(404, { success: false, message: "not found" }); }
  const idM = api.match(/^\/products\/publicId\/(.+)$/);
  if (idM) { const base = LIST.find(x => x.publicId === idM[1]); return base ? send(200, { success: true, data: { ...base, ...(DETAILS[base.slug] || {}) } }) : send(404, { success: false, message: "not found" }); }
  const revM = api.match(/^\/reviews\/product\/(.+)$/);
  if (revM) return send(200, { success: true, data: { total: 0, ratingBreakdown: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, reviews: [] } });
  return send(404, { success: false, message: `stub: no route ${api}` });
});
await new Promise(r => stub.listen(PORT, r));
const { ChatService } = await import("../dist/app/modules/Chat/chat.service.js");
const say = (message, sessionId) => ChatService.handle("test-client", { message, sessionId });

// (a) THE user's case: a story, matched via description + attributes only
let r = await say("I have low testosterone. Do you have any solution?", "v49-a");
assert.equal(r.intent, "solution", "story routes to the solution flow");
assert.ok(r.products.some(p => p.name === "Herbal Vitality Capsules"), "the testosterone product is recommended: " + r.products.map(p => p.name).join(","));
assert.ok(!r.products.some(p => p.name === "Wireless Earbuds"), "unrelated products are not forced");
assert.ok(r.reply.includes("1450"), "reply quotes the real price: " + r.reply.slice(0, 300));
assert.ok(/may help/i.test(r.reply), "reply presents it as a possible help");
assert.ok(/medical advice/i.test(r.reply), "health disclaimer present");
const sel = aiCalls.find(c => c.system.includes("product-matching engine"));
assert.ok(sel, "the AI matching step ran");
assert.ok(sel.user.includes("Ashwagandha"), "(d) the matching prompt contained ATTRIBUTE facts");
assert.ok(sel.user.includes("men's health"), "(d) the matching prompt contained TAG facts");
assert.ok(/support healthy testosterone levels/i.test(sel.user), "(d) the matching prompt contained the full DESCRIPTION (detail payload), not just the list row");

// (b) a problem with NO matching product → honest no-match + lead offer
r = await say("I have severe dandruff and an itchy scalp. Is there anything for it?", "v49-b");
assert.equal(r.intent, "solution");
assert.equal(r.products.length, 0, "no product is forced for dandruff");
assert.ok(/couldn't find a product that genuinely relates/i.test(r.reply), "honest no-match wording: " + r.reply.slice(0, 200));
assert.ok(/note this need down/i.test(r.reply), "value-first lead offer for the unmet need");

// (c) attribute-only match for a second problem
r = await say("I need something for back pain", "v49-c");
assert.equal(r.intent, "solution");
assert.ok(r.products.some(p => p.name === "Back Support Belt"), "belt matched via its attributes");

// (d2) control: direct product asks still use normal keyword search
r = await say("Herbal Vitality Capsules", "v49-d");
assert.equal(r.intent, "product_search");
assert.ok(r.products.some(p => p.name === "Herbal Vitality Capsules"), "keyword search unchanged");
r = await say("protein powder", "v49-d");
assert.equal(r.intent, "product_search");
assert.ok(r.products.some(p => p.name === "Whey Protein Powder"), "keyword search unchanged (2)");

stub.close();
console.log("V49 SOLUTION TESTS PASSED: story→solution routing (EN+BN), evidence normaliser (tags/shortDesc/rating/attributes), AI matching over description+tags+attributes, professional answer with price + disclaimer, attribute-only match, honest no-match + lead offer, keyword search untouched");
process.exit(0);
