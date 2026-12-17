// V5.0 INDEX suite (run AFTER `npx tsc`):  node tests/v50-index.mjs
// Proves the product knowledge index removes V4.9's ~100-product ceiling:
//  - a stub shop with 150 products; the one matching the problem story
//    sits at position 138 and its NAME / SHORT DESCRIPTION / TAGS never
//    mention the problem word (the stub's keyword search cannot find it
//    either — only the index's semantic retrieval can);
//  - deterministic stub embeddings (bag-of-words hash vectors) stand in
//    for the provider, and a second run forces the embeddings endpoint
//    DOWN to prove the built-in local TF-IDF fallback still retrieves;
//  - change detection: editing one product's description re-embeds
//    exactly that one product; deleting a product prunes it;
//  - grounding: the stub's price/stock CHANGE after indexing, and the
//    final answer must quote the LIVE values, never the indexed ones.
// No DATABASE_URL is set: the index store runs on its in-process memory
// degradation path (reported honestly in the sync report / status).
import assert from "node:assert";
import { createServer } from "node:http";
const PORT = 5350;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`;
process.env.SHOP_STOREFRONT_URL = "https://stubshop.example";
process.env.AI_API_KEY = "test-key";
process.env.AI_PROVIDER = "openai-compatible";
process.env.AI_MODEL = "gpt-4o-mini";
process.env.AI_BASE_URL = `http://127.0.0.1:${PORT}/ai`;
process.env.SETTINGS_CACHE_TTL_MS = "0";
delete process.env.SHOP_GIFT_ORDER_ENABLED;
delete process.env.DATABASE_URL;

const { embeddingBackendFor, buildTfidfModel, tfidfVector, cosineSimilarity, LOCAL_EMBEDDING_ID } = await import("../dist/app/modules/Embeddings/embeddings.js");
const { buildIndexDocument, extractHelpsWith, contentHashOf, evidenceProduct, ProductIndexService } = await import("../dist/app/modules/ProductIndex/productindex.service.js");
const { normaliseProduct } = await import("../dist/app/modules/ShopConnector/shopconnector.service.js");

// ── 1. Pure: embedding backend derivation (zero-new-cost rule) ────────
assert.equal(embeddingBackendFor({ provider: "gemini", apiKey: "k" }).id, "gemini:gemini-embedding-001@768");
assert.equal(embeddingBackendFor({ provider: "openai-compatible", apiKey: "k" }).id, "openai-compatible:text-embedding-3-small@768");
assert.equal(embeddingBackendFor({ provider: "openai-compatible", apiKey: "k", embeddingModel: "custom-embed" }).id, "openai-compatible:custom-embed");
assert.equal(embeddingBackendFor({ provider: "anthropic", apiKey: "k" }).id, LOCAL_EMBEDDING_ID, "anthropic has no embeddings API → local");
assert.equal(embeddingBackendFor({ provider: "gemini", apiKey: "" }).id, LOCAL_EMBEDDING_ID, "no key → local");

// ── 2. Pure: document building, helpsWith extraction, hashing ─────────
const targetDetail = normaliseProduct({ id: 9001, publicId: "p-vitalmax", name: "VitalMax Daily Capsules", slug: "vitalmax-capsules", status: "ACTIVE",
  shortDescription: "Daily herbal supplement for men's vitality", tags: ["men's health", "energy"],
  categories: [{ category: { name: "Supplements" } }], brand: { name: "NaturePure" }, averageRating: 4.6, reviewCount: 18,
  description: "Formulated with ashwagandha and shilajit to support healthy testosterone levels, stamina and daily energy in men.",
  attributes: [{ name: "Key ingredients", value: "Ashwagandha, Shilajit" }, { name: "Supports", value: "Testosterone levels, stamina, energy" }],
  variants: [{ id: 90001, price: 1450, stock: 8, isDefault: true }] });
const helps = extractHelpsWith(targetDetail);
assert.ok(helps.some(h => /testosterone levels/i.test(h)), "helpsWith carries the Supports attribute phrases: " + helps.join(" | "));
const doc = buildIndexDocument(targetDetail);
assert.ok(doc.includes("Helps with:") && doc.includes("Ashwagandha") && doc.includes("men's health"), "document carries attributes + tags + helpsWith");
assert.notEqual(contentHashOf(doc), contentHashOf(doc + " ginseng"), "hash changes when the document changes");
assert.equal(evidenceProduct(targetDetail).price, undefined, "stored evidence strips price");
assert.equal(evidenceProduct(targetDetail).stock, undefined, "stored evidence strips stock");

// ── 3. Pure: TF-IDF ranks the right document first ────────────────────
const fillerDoc = buildIndexDocument(normaliseProduct({ id: 1, publicId: "p-f1", name: "Everyday Product 1", shortDescription: "A quality everyday item for daily use at home", tags: ["household"], categories: [{ category: { name: "Home" } }], variants: [{ price: 100, stock: 5 }] }));
const tfidf = buildTfidfModel([doc, fillerDoc]);
const qv = tfidfVector(tfidf, "I have low testosterone, do you have any solution?");
assert.ok(cosineSimilarity(qv, tfidfVector(tfidf, doc)) > cosineSimilarity(qv, tfidfVector(tfidf, fillerDoc)), "TF-IDF ranks the matching document above a filler");

// ── 4. Stub shop (150 products) + stub AI (chat + embeddings) ─────────
const CATS = ["Home", "Kitchen", "Electronics", "Clothing", "Supplements", "Health Care"];
const fillers = Array.from({ length: 148 }, (_, i) => {
  const n = i + 1;
  return { id: 1000 + n, publicId: `p-f${n}`, name: `Everyday Product ${n}`, slug: `everyday-product-${n}`, status: "ACTIVE",
    shortDescription: "A quality everyday item for daily use at home", tags: ["household", "daily"],
    categories: [{ category: { name: CATS[n % CATS.length] } }], brand: { name: "Generic" },
    variants: [{ id: 2000 + n, price: 100 + n, stock: 5, isDefault: true }] };
});
const quux = { id: 9777, publicId: "p-quux", name: "Quuxinator Deluxe", slug: "quuxinator-deluxe", status: "ACTIVE",
  shortDescription: "The one and only quuxinator for quuxing", tags: ["quux"], categories: [{ category: { name: "Home" } }], brand: { name: "QuuxCo" },
  variants: [{ id: 29777, price: 777, stock: 2, isDefault: true }] };
const targetRow = { id: 9001, publicId: "p-vitalmax", name: "VitalMax Daily Capsules", slug: "vitalmax-capsules", status: "ACTIVE",
  shortDescription: "Daily herbal supplement for men's vitality", tags: ["men's health", "energy"],
  categories: [{ category: { name: "Supplements" } }], brand: { name: "NaturePure" }, averageRating: 4.6, reviewCount: 18,
  variants: [{ id: 90001, price: 1450, stock: 8, isDefault: true }] };
// Target sits at index 137 (the 138th product) — beyond V4.9's 100 cap.
const catalogue = [...fillers.slice(0, 60), quux, ...fillers.slice(60, 136), targetRow, ...fillers.slice(136)];
assert.equal(catalogue.length, 150);
assert.equal(catalogue[137].publicId, "p-vitalmax");
let targetPrice = 1450, targetStock = 8;
let targetDesc = "Formulated with ashwagandha and shilajit to support healthy testosterone levels, stamina and daily energy in men.";
const detailOf = (row) => row.slug === "vitalmax-capsules"
  ? { description: targetDesc, attributes: [{ name: "Key ingredients", value: "Ashwagandha, Shilajit" }, { name: "Supports", value: "Testosterone levels, stamina, energy" }] }
  : row.slug === "quuxinator-deluxe"
    ? { description: "The quuxinator quuxes quietly and reliably.", attributes: [{ name: "Function", value: "Quuxing" }] }
    : { description: `A quality everyday item number ${row.id} for daily use at home.`, attributes: [{ name: "Material", value: "Mixed" }] };
const liveRow = (row) => row.slug === "vitalmax-capsules"
  ? { ...row, variants: [{ id: 90001, price: targetPrice, stock: targetStock, isDefault: true }] } : row;

let embeddedTexts = 0;
let embeddingsDown = false;
const hashToken = (t) => { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return Math.abs(h); };
const fakeEmbed = (text) => {
  const v = new Array(256).fill(0);
  for (const tok of String(text).toLowerCase().match(/[a-z][a-z0-9-]*/g) || []) if (tok.length >= 3) v[hashToken(tok) % 256] += 1;
  const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
  return v.map(x => x / n);
};
const stub = createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const p = u.pathname;
  if (p === "/ai/embeddings" && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => {
      if (embeddingsDown) return send(500, { error: { message: "embeddings unavailable" } });
      try {
        const b = JSON.parse(raw);
        const inputs = Array.isArray(b.input) ? b.input : [b.input];
        embeddedTexts += inputs.length;
        return send(200, { data: inputs.map((text, index) => ({ index, embedding: fakeEmbed(text) })) });
      } catch { return send(400, { error: { message: "bad request" } }); }
    });
    return;
  }
  if (p === "/ai/chat/completions" && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => {
      let content = "AI-ANSWER: happy to help with that.";
      try {
        const b = JSON.parse(raw);
        const sys = b?.messages?.find(m => m.role === "system")?.content || "";
        const user = b?.messages?.filter(m => m.role === "user").map(m => m.content).join("\n") || "";
        if (sys.includes("product-matching engine")) {
          const problemText = (user.match(/"([^"]+)"/) || [])[1] || "";
          const term = /testosterone/i.test(problemText) ? "testosterone" : null;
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
  if (api === "/categories/tree") return send(200, { success: true, data: CATS.map((name, i) => ({ id: i + 1, name, children: [] })) });
  if (api === "/products") {
    const q = (u.searchParams.get("search") || "").toLowerCase().trim();
    const st = u.searchParams.get("status");
    const limit = Number(u.searchParams.get("limit") || 12); const page = Number(u.searchParams.get("page") || 1);
    let rows = catalogue.filter(r => !st || r.status === st);
    // Like the v49 stub (and unlike a full-text engine): keyword search
    // sees name / shortDescription / tags / category — NOT the full
    // description. "testosterone" therefore finds NOTHING here.
    if (q) rows = rows.filter(r => [r.name, r.shortDescription, ...(r.tags || []), r.categories?.[0]?.category?.name || ""].join(" ").toLowerCase().includes(q)
      || q.split(/\s+/).some(t => t.length >= 4 && r.name.toLowerCase().includes(t)));
    const total = rows.length;
    return send(200, { success: true, data: { total, page, limit, products: rows.slice((page - 1) * limit, page * limit).map(liveRow) } });
  }
  const slugM = api.match(/^\/products\/slug\/(.+)$/);
  if (slugM) { const base = catalogue.find(x => x.slug === slugM[1]); return base ? send(200, { success: true, data: { ...liveRow(base), ...detailOf(base) } }) : send(404, { success: false, message: "not found" }); }
  const idM = api.match(/^\/products\/publicId\/(.+)$/);
  if (idM) { const base = catalogue.find(x => x.publicId === idM[1]); return base ? send(200, { success: true, data: { ...liveRow(base), ...detailOf(base) } }) : send(404, { success: false, message: "not found" }); }
  const revM = api.match(/^\/reviews\/product\/(.+)$/);
  if (revM) return send(200, { success: true, data: { total: 0, ratingBreakdown: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, reviews: [] } });
  return send(404, { success: false, message: `stub: no route ${api}` });
});
await new Promise(r => stub.listen(PORT, r));
const { ChatService } = await import("../dist/app/modules/Chat/chat.service.js");
const PROBLEM = "I have low testosterone. Do you have any solution?";

// ── 5. Sync #1: the WHOLE catalogue is indexed (no 100 cap) ───────────
const rep1 = await ProductIndexService.syncIndex("v50-main");
assert.equal(rep1.error, undefined, "sync #1 error: " + rep1.error);
assert.equal(rep1.total, 150, "all 150 products indexed — the 100 cap is gone");
assert.equal(rep1.added, 150);
assert.equal(rep1.mode, "openai-compatible:text-embedding-3-small@768", "embeddings ride the existing AI key");
assert.equal(embeddedTexts, 150, "every product embedded exactly once");
assert.equal(rep1.storage, "memory", "no DB in the test env → honest in-process memory storage");
const st1 = await ProductIndexService.getStatus("v50-main");
assert.equal(st1.productCount, 150); assert.equal(st1.state, "ready");

// ── 6. Retrieval: product #138 is found by meaning ────────────────────
const ret = await ProductIndexService.retrieveCandidates("v50-main", PROBLEM);
assert.ok(ret && ret.total === 150);
assert.ok(ret.ranked.some(r => r.product.id === "p-vitalmax"), "the product at position 138 is in the candidate set");
assert.ok(ret.ranked.length <= 30, "only the top candidates go to the judge");

// ── 7. End-to-end: live price/stock win over the indexed state ────────
targetPrice = 1599; targetStock = 3; // the shop changes AFTER indexing
let r = await ChatService.handle("v50-main", { message: PROBLEM, sessionId: "v50-a" });
assert.equal(r.intent, "solution");
assert.ok(r.products.some(p => p.name === "VitalMax Daily Capsules"), "recommended via the index: " + r.products.map(p => p.name).join(","));
const card = r.products.find(p => p.name === "VitalMax Daily Capsules");
assert.equal(card.price, 1599, "card price is the LIVE price, not the indexed 1450");
assert.equal(card.stock, 3, "card stock is the LIVE stock, not the indexed 8");
assert.ok(r.reply.includes("1599"), "reply quotes the live price: " + r.reply.slice(0, 300));
assert.ok(!r.reply.includes("1450"), "the stale indexed price never appears");
assert.ok(/medical advice/i.test(r.reply), "health disclaimer present");

// ── 8. Change detection: one edited description → one re-embed ────────
const beforeEdit = embeddedTexts;
targetDesc = "Formulated with ashwagandha, shilajit and ginseng root to support healthy testosterone levels, stamina, focus and daily energy in men.";
// V5.1: a description-only edit is invisible in the shop's LIST payload, so an unforced sync deliberately does not re-read
// every detail page (see tests/v51-efficiency.mjs). The admin "Rebuild" (force) re-reads them — and still re-embeds ONLY the edited one.
const rep2 = await ProductIndexService.syncIndex("v50-main", true);
assert.equal(rep2.updated, 1, "exactly the edited product counts as updated");
assert.equal(rep2.added, 0); assert.equal(rep2.removed, 0); assert.equal(rep2.unchanged, 149);
assert.equal(embeddedTexts - beforeEdit, 1, "exactly one document was re-embedded");

// ── 9. Deletion: a removed product is pruned from the index ───────────
const retQ = await ProductIndexService.retrieveCandidates("v50-main", "quuxinator deluxe");
assert.ok(retQ.ranked.some(x => x.product.id === "p-quux"), "quuxinator retrievable before deletion");
const qi = catalogue.findIndex(x => x.publicId === "p-quux");
catalogue.splice(qi, 1);
const rep3 = await ProductIndexService.syncIndex("v50-main");
assert.equal(rep3.removed, 1, "the deleted product is pruned");
assert.equal(rep3.total, 149);
const retQ2 = await ProductIndexService.retrieveCandidates("v50-main", "quuxinator deluxe");
assert.equal(retQ2.total, 149);
assert.ok(!retQ2.ranked.some(x => x.product.id === "p-quux"), "deleted product never resurfaces");

// ── 10. Local TF-IDF fallback: embeddings endpoint DOWN ───────────────
embeddingsDown = true;
const repL = await ProductIndexService.syncIndex("v50-local");
assert.equal(repL.error, undefined, "local sync error: " + repL.error);
assert.equal(repL.mode, LOCAL_EMBEDDING_ID, "provider embeddings down → local TF-IDF mode, honestly labelled");
assert.equal(repL.total, 149);
const retL = await ProductIndexService.retrieveCandidates("v50-local", PROBLEM);
assert.ok(retL.mode === LOCAL_EMBEDDING_ID);
assert.ok(retL.ranked.some(x => x.product.id === "p-vitalmax"), "TF-IDF still retrieves the right product into the candidate set");
r = await ChatService.handle("v50-local", { message: PROBLEM, sessionId: "v50-b" });
assert.equal(r.intent, "solution");
assert.ok(r.products.some(p => p.name === "VitalMax Daily Capsules"), "end-to-end recommendation works in local fallback mode");
embeddingsDown = false;

stub.close();
console.log("V50 INDEX TESTS PASSED: 150-product catalogue fully indexed (no 100 cap), product at position 138 retrieved by meaning + recommended, live price/stock override the index, one-description edit re-embeds exactly one product, deletion pruned, local TF-IDF fallback retrieves + recommends with the embeddings provider down");
process.exit(0);
