// V4.4 stub tests (run AFTER `npm run build`):
//   node tests/v44-stub.mjs            — AI configured via .env ONLY (no
//                                        AI_VISION_MODEL): chat answers are
//                                        AI-written + grounded, vision is
//                                        DERIVED, setup reports it, menu
//                                        payload is present.
//   node tests/v44-stub.mjs vision-off — no AI key at all: the setup
//                                        "Vision AI" line is honestly
//                                        warn with a fix, never ok.
// One stub server plays BOTH the shop (/api/...) and an OpenAI-compatible
// AI provider (/ai/chat/completions), like a real install where the shop
// settings carry no AI keys and everything comes from the chatbot .env.
import assert from "node:assert";
import { createServer } from "node:http";

const scenario = process.argv[2] || "chat";
const PORT = 5298;
process.env.SHOP_API_BASE_URL = `http://127.0.0.1:${PORT}/api`;
if (scenario === "vision-off") {
  delete process.env.AI_API_KEY;
  delete process.env.AI_VISION_MODEL;
} else {
  process.env.AI_API_KEY = "sk-stub-test";
  process.env.AI_PROVIDER = "openai-compatible";
  process.env.AI_MODEL = "gpt-4o-mini";
  process.env.AI_BASE_URL = `http://127.0.0.1:${PORT}/ai`;
  delete process.env.AI_VISION_MODEL; // the V4.3 bug: vision demanded this
}

const CATALOGUE = [
  { id: 11, publicId: "p-earbuds", name: "Wireless Earbuds", slug: "wireless-earbuds", variants: [{ id: 111, name: "Black", price: 1500, stock: 5 }] },
  { id: 22, publicId: "p-tshirt", name: "Cotton T-Shirt", slug: "cotton-t-shirt", variants: [{ id: 221, name: "Size M", price: 800, stock: 2 }] },
];
const AI_MARKER = "AI-ANSWER-MARKER";
let visionCalls = 0;

const stub = createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const p = u.pathname;
  if (p === "/ai/chat/completions" && req.method === "POST") {
    let raw = ""; req.on("data", c => { raw += c; }); req.on("end", () => {
      let body = {}; try { body = JSON.parse(raw || "{}"); } catch { /* bad json */ }
      const content = body?.messages?.[0]?.content;
      const isVision = Array.isArray(content) && content.some(part => part?.type === "image_url");
      if (isVision) { visionCalls++; return send(200, { choices: [{ message: { content: "wireless earbuds, black" } }] }); }
      return send(200, { choices: [{ message: { content: `${AI_MARKER}: happy to help with that.` } }] });
    });
    return;
  }
  const api = p.replace(/^\/api/, "");
  if (api === "/site-settings") return send(200, { success: true, data: {} });
  if (api === "/products") {
    const q = (u.searchParams.get("search") || "").toLowerCase();
    const tokens = q.split(/\s+/).filter(t => t.length > 2);
    const hits = !tokens.length ? CATALOGUE : CATALOGUE.filter(prod => tokens.some(t => prod.name.toLowerCase().includes(t)));
    return send(200, { success: true, data: { products: hits } });
  }
  if (api === "/categories/tree") return send(200, { success: true, data: [{ id: 1, name: "Electronics", children: [] }, { id: 2, name: "Fashion", children: [] }] });
  if (api === "/flash-sales") return send(200, { success: true, data: [] });
  return send(404, { success: false, message: "stub: not found" });
});
await new Promise(r => stub.listen(PORT, r));

const { ChatService } = await import("../dist/app/modules/Chat/chat.service.js");
const { LeadsService } = await import("../dist/app/modules/Leads/leads.service.js");
const { SetupService } = await import("../dist/app/modules/Setup/setup.service.js");
const { visionConfiguredAsync, aiVisionDescribe } = await import("../dist/app/modules/Ai/ai.client.js");
const { LicenseController } = await import("../dist/app/modules/License/license.controller.js");
const CK = "v44-stub-client";

if (scenario === "vision-off") {
  assert.equal(await visionConfiguredAsync(), false, "vision-off: no AI key -> vision not configured");
  const status = await SetupService.getStatus();
  const v = status.checks.find(c => c.id === "ai_vision");
  assert.ok(v, "vision-off: setup has a vision line");
  assert.equal(v.status, "warn", "vision-off: vision line is warn, never ok");
  assert.ok(v.fix && /AI_API_KEY|chatbot_ai_api_key/.test(v.fix), "vision-off: vision line explains the fix");
  console.log("V44-STUB OK (vision-off): setup vision line is honestly warn with a fix when no AI key is configured");
  stub.close();
  process.exit(0);
}

// ── chat scenario: AI configured, AI_VISION_MODEL deliberately unset ──
// 1) Browse: AI-written intro + real products + categories, no template.
const browse = await ChatService.handle(CK, { message: "Show me products", sessionId: "v44-browse" });
assert.equal(browse.intent, "browse");
assert.ok(browse.products.length >= 2, "browse returns products");
assert.ok(browse.reply.includes(AI_MARKER), "browse intro is AI-written when AI is configured");
assert.ok(browse.reply.includes("Electronics"), "browse lists the shop's categories");
assert.ok(!/could not find a product matching/i.test(browse.reply), "browse never uses the not-found template");
assert.ok(!LeadsService.getPendingLeadAsk(`${CK}:v44-browse`), "browse sets no lead ask");
// 2) Smalltalk: AI answers conversationally; no search, no pitch.
const about = await ChatService.handle(CK, { message: "are you a chat bot", sessionId: "v44-about" });
assert.equal(about.intent, "about");
assert.ok(about.reply.includes(AI_MARKER), "smalltalk is answered by the AI when configured");
assert.ok(!LeadsService.getPendingLeadAsk(`${CK}:v44-about`), "smalltalk sets no lead ask");
// 3) Unrecognised / gibberish: AI conversation path, not a product search.
const gib = await ChatService.handle(CK, { message: "asdfgh", sessionId: "v44-gib" });
assert.ok(gib.reply.includes(AI_MARKER), "unrecognised message falls through to the AI");
assert.ok(!/could not find a product matching/i.test(gib.reply), "gibberish never uses the not-found template");
assert.ok(!LeadsService.getPendingLeadAsk(`${CK}:v44-gib`), "gibberish sets no lead ask");
// 4) The lead pitch still fires — for a plausible product the shop lacks.
const missing = await ChatService.handle(CK, { message: "Do you have a unicorn plush toy?", sessionId: "v44-lead" });
assert.ok(missing.reply.includes("doesn't carry"), "plausible missing product still gets the value-first offer");
assert.ok(LeadsService.getPendingLeadAsk(`${CK}:v44-lead`), "plausible missing product records the pending ask");
// 5) Vision DERIVED: no AI_VISION_MODEL anywhere, yet picture search works
//    off the same AI config as chat (the exact V4.3 live failure).
assert.equal(await visionConfiguredAsync(), true, "vision is configured via derivation (no AI_VISION_MODEL set)");
const terms = await aiVisionDescribe(Buffer.from("fake-jpeg").toString("base64"), "image/jpeg");
assert.equal(terms, "wireless earbuds, black", "vision call reaches the provider with the derived model");
assert.ok(visionCalls >= 1, "provider received the vision request");
const { ImageSearchService } = await import("../dist/app/modules/ImageSearch/imagesearch.service.js");
const img = await ImageSearchService.search(CK, { buffer: Buffer.from("fake-jpeg-bytes"), originalName: "images (31).jfif", mime: "image/jpeg", sessionId: "v44-img" });
assert.equal(img.visionConfigured, true, "image search reports vision configured");
assert.ok(!/could not read this picture yet/i.test(img.reply), "image search no longer refuses with a working AI config");
assert.ok(img.products.some(p => p.name === "Wireless Earbuds"), "vision terms drive a real product search");
// 6) Setup tells the truth: vision line ok and names the derived model.
const status = await SetupService.getStatus();
const v = status.checks.find(c => c.id === "ai_vision");
assert.ok(v, "setup has a vision line");
assert.equal(v.status, "ok", "setup vision line is ok when the AI config can do vision");
assert.ok(v.detail.includes("gpt-4o-mini") && /derived/i.test(v.detail), "setup vision line names the derived model");
// 7) Menu payload present in public config when the menu is enabled.
const mockRes = () => ({ body: null, json(b) { this.body = b; return this; } });
const cfgRes = mockRes();
await LicenseController.publicConfig({ query: {}, header: () => "" }, cfgRes);
assert.equal(cfgRes.body.data.enabled, true, "public config enabled");
assert.ok(Array.isArray(cfgRes.body.data.menu) && cfgRes.body.data.menu.length >= 5, "public config carries the tap-to-shop menu payload");
console.log("V44-STUB OK (chat): AI-written browse/about/unknown replies, lead pitch only for plausible missing products, vision derived without AI_VISION_MODEL, image search works, setup vision line ok + truthful, menu payload present");
stub.close();
process.exit(0);
