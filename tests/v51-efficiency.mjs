// V5.1 EFFICIENCY + RECALL suite (run AFTER `npx tsc`):  node tests/v51-efficiency.mjs
// Counts REAL requests against a stub shop / stub AI and proves, in the no-embedding (TF-IDF) mode:
//  - a story whose product shares NO words with it is found (need-understanding brief);
//  - a sync of an unchanged catalogue makes ZERO detail requests; one list-visible edit makes exactly one;
//  - the admin rebuild (force) re-reads details but re-embeds nothing that did not change;
//  - a question costs <= 4 parallel keyword searches (V5.0: 21 sequential), the judge reads <= 10 candidates,
//    and an identical question costs ZERO extra AI calls (cache);
//  - chat traffic 2 hours later triggers ONE list-only sync, never a detail storm;
//  - a failing embeddings endpoint is not re-called on the next sync (backoff).
import assert from "node:assert";
import { createServer } from "node:http";
const PORT = 5362;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`; process.env.SHOP_STOREFRONT_URL = "https://stubshop.example";
process.env.AI_API_KEY = "k"; process.env.AI_PROVIDER = "openai-compatible"; process.env.AI_MODEL = "m"; process.env.AI_BASE_URL = `http://127.0.0.1:${PORT}/ai`;
process.env.SETTINGS_CACHE_TTL_MS = "0"; delete process.env.DATABASE_URL;
const { parseNeed, fuseRankings, SolutionService } = await import("../dist/app/modules/Solution/solution.service.js");
const { listFingerprint, ProductIndexService } = await import("../dist/app/modules/ProductIndex/productindex.service.js");
const { embeddingBackendFor } = await import("../dist/app/modules/Embeddings/embeddings.js");
const { normaliseProduct } = await import("../dist/app/modules/ShopConnector/shopconnector.service.js");

// ── pure units ───────────────────────────────────────────────────────────
const fb = { need: "fallback", terms: ["fb"], health: false, viaAi: false };
assert.deepEqual(parseNeed("```json\n{\"need\":\"Low energy\",\"terms\":[\"Fatigue\",\"stamina\",\"fatigue\",\"x\"],\"health\":true}\n```", fb), { need: "Low energy", terms: ["fatigue", "stamina"], health: true, viaAi: true });
assert.equal(parseNeed("sorry, I cannot", fb), fb); assert.equal(parseNeed("{broken", fb), fb); assert.equal(parseNeed(null, fb), fb);
const mk = (id, extra = {}) => ({ id, name: `P${id}`, ...extra });
const fused = fuseRankings([[mk("a"), mk("b"), mk("c")], [mk("c"), mk("d")]]);
assert.equal(fused[0].product.id, "c", "found by BOTH rankings outranks found by one");
const base = normaliseProduct({ publicId: "p", name: "Vita", slug: "vita", shortDescription: "s", tags: ["a"], variants: [{ price: 10, stock: 1, isDefault: true }] });
assert.equal(listFingerprint(base), listFingerprint({ ...base, price: 99, stock: 0 }), "price/stock never change the fingerprint");
assert.notEqual(listFingerprint(base), listFingerprint({ ...base, shortDescription: "new" }));
assert.equal(embeddingBackendFor({ provider: "gemini", apiKey: "k" }).id, "gemini:gemini-embedding-001@768", "vector size is part of the backend id");

// ── stub shop + stub AI ──────────────────────────────────────────────────
const N = 60;
const rows = Array.from({ length: N }, (_, i) => ({ id: 100 + i, publicId: `f${i}`, name: `Everyday Item ${i}`, slug: `item-${i}`, status: "ACTIVE", shortDescription: "A quality everyday item", tags: ["household"], categories: [{ category: { name: "Home" } }], variants: [{ id: 1000 + i, price: 100, stock: 5, isDefault: true }] }));
rows.push({ id: 900, publicId: "trib", name: "Tribulus Terrestris Capsules", slug: "tribulus", status: "ACTIVE", shortDescription: "Herbal capsules", tags: ["herbal"], categories: [{ category: { name: "Supplements" } }], variants: [{ id: 9000, price: 1200, stock: 6, isDefault: true }] });
const detail = r => r.slug === "tribulus" ? { description: "Traditional herbal formula to support male vitality, libido, stamina and muscle strength.", attributes: [{ name: "Form", value: "Capsule" }] } : { description: `Everyday item ${r.id}.`, attributes: [{ name: "Material", value: "Mixed" }] };
const hits = { list: 0, detail: 0, search: 0, ai: 0, embed: 0 }; let judgeCandidates = 0;
const reset = () => { for (const k in hits) hits[k] = 0; };
const send = (res, o, c = 200) => { res.writeHead(c, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
const server = createServer((req, res) => { const u = new URL(req.url, "http://x"); let body = ""; req.on("data", d => body += d); req.on("end", () => {
  if (u.pathname.endsWith("/embeddings")) { hits.embed++; return send(res, {}, 404); }
  if (u.pathname.startsWith("/ai/")) { hits.ai++; const all = JSON.stringify(JSON.parse(body || "{}").messages || []);
    if (/search brief for a product catalogue/.test(all)) return send(res, { choices: [{ message: { content: JSON.stringify({ need: "Support low testosterone and fatigue in a man", terms: ["testosterone", "male vitality", "libido", "stamina", "energy"], health: true }) } }] });
    if (/product-matching engine/.test(all)) { judgeCandidates = (all.match(/\[pid: /g) || []).length; return send(res, { choices: [{ message: { content: JSON.stringify({ matches: /\[pid: trib\]/.test(all) ? [{ id: "trib", why: "Its description mentions male vitality, libido and stamina." }] : [] }) } }] }); }
    return send(res, { choices: [{ message: { content: "OK" } }] }); }
  if (u.pathname === "/api/products") { const q = u.searchParams.get("search") || "";
    if (q) { hits.search++; const f = rows.filter(r => `${r.name} ${r.shortDescription} ${detail(r).description}`.toLowerCase().includes(q.toLowerCase())); return send(res, { success: true, data: { total: f.length, page: 1, limit: 6, products: f.slice(0, 6) } }); }
    hits.list++; const lim = Number(u.searchParams.get("limit") || 20), pg = Number(u.searchParams.get("page") || 1); const f = u.searchParams.get("status") === "OUT_OF_STOCK" ? [] : rows;
    return send(res, { success: true, data: { total: f.length, page: pg, limit: lim, products: f.slice((pg - 1) * lim, pg * lim) } }); }
  const m = u.pathname.match(/\/api\/products\/(slug|publicId)\/(.+)/);
  if (m) { hits.detail++; const r = rows.find(x => (m[1] === "slug" ? x.slug : x.publicId) === decodeURIComponent(m[2])); return r ? send(res, { success: true, data: { ...r, ...detail(r) } }) : send(res, {}, 404); }
  send(res, { success: true, data: {} }); }); }).listen(PORT);

const KEY = "v51"; process.env.CHATBOT_CLIENT_KEY = KEY;
// ── sync traffic ─────────────────────────────────────────────────────────
let rep = await ProductIndexService.syncIndex(KEY);
assert.equal(rep.total, 61); assert.equal(hits.detail, 61, "first sync reads every detail page once"); assert.equal(hits.embed, 1, "embeddings endpoint tried once (404)");
reset(); rep = await ProductIndexService.syncIndex(KEY);
assert.equal(hits.detail, 0, "NOTHING changed → ZERO detail requests (V5.0: 61)"); assert.equal(rep.unchanged, 61); assert.equal(hits.embed, 0, "failed provider not re-called while nothing needs embedding");
rows[3].shortDescription = "A quality everyday item, now improved"; reset(); rep = await ProductIndexService.syncIndex(KEY);
assert.equal(hits.detail, 1, "one list-visible edit → exactly one detail request"); assert.equal(rep.updated, 1); assert.equal(rep.unchanged, 60);
assert.equal(hits.embed, 0, "embeddings backoff: the failing endpoint is NOT re-called on the next sync");
reset(); rep = await ProductIndexService.syncIndex(KEY, true);
assert.equal(hits.detail, 61, "admin rebuild re-reads every detail page"); assert.equal(rep.updated, 0, "…but re-embeds/updates nothing that did not change");

// ── the question ─────────────────────────────────────────────────────────
const story = "I have low testosterone for the last 2 years and I feel exhausted. Do you have any solution for this?";
reset(); SolutionService.__resetForTests();
let r = await SolutionService.findSolutions(story, KEY);
assert.equal(r.kind, "matches"); assert.equal(r.matches[0].product.name, "Tribulus Terrestris Capsules", "found although the product text shares no words with the story");
assert.equal(r.health, true, "the AI's health flag reaches the caller");
assert.ok(hits.search <= 4, `<= 4 parallel keyword searches (got ${hits.search}; V5.0: 21)`); assert.ok(judgeCandidates > 0 && judgeCandidates <= 10, `judge reads <= 10 candidates (got ${judgeCandidates})`);
assert.equal(hits.ai, 2, "one need brief + one judge call"); assert.equal(hits.detail, 1, "only the chosen product's live detail is fetched");
const aiBefore = hits.ai; r = await SolutionService.findSolutions(story, KEY);
assert.equal(hits.ai, aiBefore, "an identical question costs ZERO extra AI calls (cache)"); assert.equal(r.matches[0].product.name, "Tribulus Terrestris Capsules");
const bn = await SolutionService.findSolutions("আমার টেস্টোস্টেরন লেভেল কম, কোনো সমাধান আছে?", KEY);
assert.equal(bn.kind, "matches", "a Bangla story reaches an English-described product through the English brief");

// ── 2 hours later, catalogue unchanged: no detail storm ──────────────────
const RD = Date; const off = 2 * 3600e3; globalThis.Date = class extends RD { constructor(...a) { if (a.length) super(...a); else super(RD.now() + off); } static now() { return RD.now() + off; } };
reset(); SolutionService.__resetForTests();
for (let i = 0; i < 3; i++) { await SolutionService.findSolutions(story, KEY); await new Promise(res => setTimeout(res, 250)); }
globalThis.Date = RD;
assert.ok(hits.list <= 3, `chat traffic triggers at most ONE list-only sync (got ${hits.list} list requests)`); assert.ok(hits.detail <= 3, `no detail storm (got ${hits.detail}; only the live refresh of the chosen product)`);
server.close(); console.log("v51-efficiency: all assertions passed"); process.exit(0);
