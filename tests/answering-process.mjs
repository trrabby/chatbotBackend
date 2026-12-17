// Answering process (owner-locked) + approved additions:
// problem -> AI core words/queries -> saved quick index (memory+product+FAQ)
// -> ALL matched data -> AI unified grounded answer; stored FAQ only on a
// matched stored question; stale live facts never reused; expired FAQ
// refreshed by pipeline; learning promotion thresholds + approval default
// ON; thumbs feedback -> accuracy; clarifying-question confidence gate;
// Banglish synonym memory (seeded, editable, learned candidates).
// Run AFTER `npx tsc`: node tests/answering-process.mjs
import assert from "node:assert";
import http from "node:http";
import { createHash } from "node:crypto";

let checks = 0;
const ok = (cond, msg) => { checks++; assert.ok(cond, msg); };
const eq = (a, b, msg) => { checks++; assert.equal(a, b, msg); };

/* ── stub shop + stub AI (for the chat transcript at the end) ── */
const shopHits = [];
const aiCalls = [];
const stub = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  let body = ""; req.on("data", (c) => body += c); req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (u.pathname.endsWith("/chat/completions")) {
      const j = JSON.parse(body || "{}");
      const sys = j.messages?.[0]?.content || "";
      const user = j.messages?.at(-1)?.content || "";
      aiCalls.push({ sys: sys.slice(0, 80), user: user.slice(0, 200) });
      let content;
      if (sys.includes("turn it into search material")) {
        content = JSON.stringify({
          coreWords: ["delivery", "charge", "price", "available"],
          entities: [], queries: ["delivery charge", "delivery fee price"],
          synonymSuggestions: [{ term: "pathaite", canonical: "delivery" }],
          ambiguous: false, health: false,
        });
      } else if (sys.includes("ONE short clarifying question") || user.includes("ONE short clarifying question")) {
        content = "Which product do you mean, please?";
      } else {
        content = "AI-UNIFIED: delivery inside the city is 60 BDT, outside is 120 BDT.";
      }
      res.end(JSON.stringify({ choices: [{ message: { content } }] })); return;
    }
    shopHits.push(u.pathname + u.search);
    if (u.pathname.endsWith("/site-settings")) {
      res.end(JSON.stringify({ success: true, data: {
        shipping_inside_city_fee: 60, shipping_outside_city_fee: 120,
        shipping_inside_city_eta: "1-2 days", shipping_outside_city_eta: "2-4 days",
        contact_email: "shop@example.com",
      } })); return;
    }
    if (u.pathname.includes("/categories")) { res.end(JSON.stringify({ success: true, data: [{ name: "Supplements" }] })); return; }
    if (u.pathname.includes("/products")) { res.end(JSON.stringify({ success: true, data: [] })); return; }
    res.statusCode = 404; res.end("{}");
  });
}).listen(0, "127.0.0.1");
await new Promise((r) => stub.on("listening", r));
const STUB = `http://127.0.0.1:${stub.address().port}`;
Object.assign(process.env, {
  SHOP_API_BASE_URL: `${STUB}/api`, SETTINGS_CACHE_TTL_MS: "0",
  AI_API_KEY: "test-ai-key", AI_PROVIDER: "openai-compatible",
  AI_MODEL: "gpt-4o-mini", AI_BASE_URL: `${STUB}/ai`,
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123",
  LICENSE_MODE: "open", SETTINGS_ENCRYPTION_KEY: "test-encryption-key-answering",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;

/* ── fake prisma (house pattern, only delegates this suite touches) ── */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === "OR") return v.some((w) => match(row, w));
    if (k.includes("_") && v && typeof v === "object" && !(v instanceof Date) && !("in" in v) && !("gt" in v))
      return Object.entries(v).every(([fk, fv]) => row[fk] === fv);
    if (v && typeof v === "object" && "in" in v) return v.in.includes(row[k]);
    if (v && typeof v === "object" && "gt" in v) return row[k] && new Date(row[k]) > new Date(v.gt);
    return v === null ? row[k] === null || row[k] === undefined : row[k] === v;
  });
  const find = (where) => rows.find((r) => match(r, where)) || null;
  return {
    rows,
    findMany: async (a = {}) => rows.filter((r) => match(r, a.where)).slice(0, a.take || 10000)
      .map((r) => ({ ...r, ...(a.include?._count ? { _count: { chunks: 0, messages: 0 } } : {}),
        ...(a.include?.user ? { user: (stores.portalUser || []).find((u) => u.id === r.userId) } : {}) })),
    findFirst: async (a = {}) => { const r = find(a.where); return r ? { ...r } : null; },
    findUnique: async (a = {}) => {
      const r = find(a.where); if (!r) return null;
      return { ...r, ...(a.include?.user ? { user: (stores.portalUser || []).find((u) => u.id === r.userId) } : {}) };
    },
    create: async ({ data }) => { const row = { id: `${name}-${seq++}`, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(data) }; rows.push(row); return { ...row }; },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: `${name}-${seq++}`, createdAt: new Date(), updatedAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) { const e = new Error("nf"); e.code = "P2025"; throw e; } Object.assign(row, data); row.updatedAt = new Date(); return { ...row }; },
    updateMany: async ({ where, data }) => { let n = 0; for (const r of rows) if (match(r, where)) { Object.assign(r, data); n++; } return { count: n }; },
    upsert: async ({ where, create, update }) => { const row = find(where); if (row) { Object.assign(row, update); row.updatedAt = new Date(); return { ...row }; } const r = { id: `${name}-${seq++}`, createdAt: new Date(), updatedAt: new Date(), ...create }; rows.push(r); return { ...r }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => match(r, where)); if (i < 0) { const e = new Error("nf"); e.code = "P2025"; throw e; } return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where } = {}) => { const before = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (!where || match(rows[i], where)) rows.splice(i, 1); return { count: before - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
  };
}
for (const n of ["faqEntry", "answerLearningLog", "synonymEntry", "chatbotSetting", "clientConfig",
  "portalUser", "portalSession", "auditLog", "knowledgeEntry", "knowledgeChunk", "productIndexEntry",
  "chatSession", "chatMessage", "unansweredQuestion", "lead", "licenceSnapshot"])
  prisma[n] = delegate(n);
prisma.$queryRaw = async () => [{ "?column?": 1 }];

const { runAnswering, keywordExtraction, parseExtraction } =
  await import("../dist/app/modules/Answering/answering.pipeline.js");
const { FaqStore, SynonymStore, applyFeedback, learningLogs, questionSimilarity, normalizeQuestion } =
  await import("../dist/app/modules/Answering/answering.store.js");
const { ANSWERING_DEFAULTS, getAnsweringSettings, resolveAnsweringSettings } =
  await import("../dist/app/modules/Answering/answering.settings.js");
const { getSettingsRegistry, updateSettingsRegistry, resetSettingsSection, REGISTRY_ENTRIES } =
  await import("../dist/app/modules/Settings/settings.registry.js");

const CK = "client-answering";
stores.clientConfig.push({ id: "client-row-1", clientKey: CK, shopName: "Answer Shop",
  allowedDomains: [], features: {}, config: {}, status: "active", licenseStatus: "ACTIVE",
  createdAt: new Date(), updatedAt: new Date() });

/* ── settings defaults: approval ON, clarify gate, thresholds ── */
eq(ANSWERING_DEFAULTS.learningApprovalRequired, true, "approval before FAQ promotion defaults ON");
eq(ANSWERING_DEFAULTS.faqMatchThreshold, 0.82, "faq threshold default");
ok(ANSWERING_DEFAULTS.clarifyThreshold > 0 && ANSWERING_DEFAULTS.clarifyThreshold < 1, "clarify threshold default");
const regKeys = REGISTRY_ENTRIES.filter((e) => e.key.startsWith("answering_")).map((e) => e.key);
ok(regKeys.length >= 18, `registry carries answering_* keys (${regKeys.length})`);
ok(regKeys.includes("answering_clarify_threshold") && regKeys.includes("answering_learning_approval_required"),
  "clarify + approval keys in registry");
const reg = await getSettingsRegistry("client", CK, { actorType: "owner" });
const ansSection = reg.sections.find((s) => s.id === "answering");
ok(ansSection && ansSection.keys.length >= 18, "answering settings section exists");
eq(reg.entries.find((e) => e.key === "answering_learning_approval_required")?.value, true,
  "registry shows approval default ON");
await assert.rejects(
  updateSettingsRegistry("client", CK, { answering_faq_match_threshold: 1.5 }, { actorType: "owner" }),
  /at most 1/, "threshold validation rejects >1");
checks++;
await updateSettingsRegistry("client", CK, { answering_clarify_threshold: 0.4 }, { actorType: "owner" });
eq((await getAnsweringSettings(CK)).clarifyThreshold, 0.4, "client clarify threshold resolves");
await resetSettingsSection("client", CK, { section: "answering" }, { actorType: "owner" });
eq((await getAnsweringSettings(CK)).clarifyThreshold, ANSWERING_DEFAULTS.clarifyThreshold,
  "section reset restores defaults");

/* ── synonyms: seeded Banglish, applied, editable, learned candidates ── */
const synMap = await SynonymStore.approvedMap(CK);
eq(synMap.dam, "price", "seeded dam=price");
eq(synMap.ase, "available", "seeded ase=available");
const kw = keywordExtraction("ei bostur dam koto, stock ase?", synMap);
ok(kw.coreWords.includes("price") && kw.coreWords.includes("available"),
  `keyword fallback applies synonyms (${kw.coreWords.join(",")})`);
ok(kw.queries.some((q) => q.includes("price")), "canonical query built");
await SynonymStore.create(CK, { term: "bostu", canonical: "product", language: "banglish" }, "owner");
eq((await SynonymStore.approvedMap(CK)).bostu, "product", "custom synonym applied after create");
const suggested = await SynonymStore.suggest(CK, [{ term: "pathaite", canonical: "delivery" }], "learned");
eq(suggested[0]?.status, "candidate", "learned synonym waits as candidate");
ok(!("pathaite" in await SynonymStore.approvedMap(CK)), "candidate synonym NOT applied");
await SynonymStore.update(CK, String(suggested[0].id), { status: "approved" });
eq((await SynonymStore.approvedMap(CK)).pathaite, "delivery", "approved synonym applied");

const CK3 = "client-synonym-delete-all";
for (const row of await SynonymStore.list(CK3)) await SynonymStore.remove(CK3, String(row.id));
eq((await SynonymStore.list(CK3)).length, 0, "deleting all synonyms does not re-seed defaults");

/* ── similarity / normalisation ── */
ok(questionSimilarity("delivery charge koto?", "What is the delivery charge?", synMap) >= 0.82,
  "Banglish paraphrase matches stored question");
ok(questionSimilarity("price of earbuds", "price of shoes", synMap) < 0.82,
  "different products do not FAQ-match");
eq(normalizeQuestion("Dam koto?", synMap), "price", "normalisation canonicalises synonyms");

/* ── transcript: human problem -> queries -> index -> unified ── */
const settings = resolveAnsweringSettings({
  answering_learning_min_repeats: "2", answering_learning_min_age_hours: "0",
}, {});
const product = { id: "p-vital", slug: "herbal-vitality", name: "Herbal Vitality Capsules",
  price: 1450, stock: 8, category: "Supplements", tags: ["testosterone", "stamina"],
  description: "Formulated to support healthy testosterone levels and stamina." };
let unifiedCalls = 0; let extractCalls = 0;
const mockAi = async (messages) => {
  const sys = messages[0]?.content || "";
  const user = messages.at(-1)?.content || "";
  if (sys.includes("turn it into search material")) {
    extractCalls++;
    if (user.includes("that thing")) return JSON.stringify({
      coreWords: ["thing", "problem"], entities: [], queries: ["thing problem"],
      synonymSuggestions: [], ambiguous: true, health: false });
    return JSON.stringify({
      coreWords: ["testosterone", "price", "available", "stamina"],
      entities: [], queries: ["testosterone support", "testosterone price available", "stamina supplement"],
      synonymSuggestions: [{ term: "durbol", canonical: "weakness" }],
      ambiguous: false, health: true,
    });
  }
  if (user.includes("ONE short clarifying question")) return "Which product do you mean, please?";
  unifiedCalls++;
  // Grounding proof: answer is composed from the matched data in the prompt.
  const hasPrice = sys.includes("1450");
  const hasMemory = sys.includes("take one capsule daily");
  return `AI-UNIFIED: Herbal Vitality Capsules may help${hasPrice ? ", price 1450 BDT, in stock" : ""}${hasMemory ? "; take one capsule daily" : ""}.`;
};
const deps = {
  ai: mockAi, settings,
  synonyms: await SynonymStore.approvedMap(CK),
  retrieveMemory: async (ck, q) => /testosterone|stamina/.test(q)
    ? [{ entryId: "kb-1", title: "Vitality guide", chunkIndex: 0, score: 0.72,
        text: "For testosterone support, take one capsule daily with food.", visibility: "public", language: "auto" }]
    : [],
  productIndex: async () => ({ total: 3, ranked: [{ product: { ...product, price: undefined, stock: undefined }, score: 0.8 }] }),
  liveSearch: async (ck, q) => /testosterone/.test(q) ? [product] : [],
  liveProduct: async () => product,
  routeFacts: async () => [],
  solutionSearch: async () => ({ kind: "matches", health: true,
    matches: [{ product, why: "Its description supports healthy testosterone levels." }] }),
};
const t1 = await runAnswering(
  { clientKey: CK, message: "amar testosterone kom, dam koto ar stock ase?", lang: "en", intent: "solution", sessionId: "s1" },
  deps);
eq(t1.kind, "answer", "problem transcript answers via pipeline");
ok(t1.extraction.viaAi && t1.extraction.queries.length >= 3, "AI extraction made multiple queries");
ok(t1.extraction.coreWords.includes("price"), "Banglish dam understood as price");
ok(t1.matched.some((m) => m.kind === "memory"), "memory chunk matched");
ok(t1.matched.some((m) => m.kind === "product"), "product index/live matched");
ok(t1.reply.includes("AI-UNIFIED") && t1.reply.includes("1450"), "unified answer uses live price");
ok(/medical advice/i.test(t1.reply), "health disclaimer appended");
ok(t1.products[0]?.id === "p-vital", "product card preserved");
ok(t1.citations.length >= 2, "internal citations collected");
ok(t1.answerLogId === undefined && t1.learningLogId, "learning log id returned for feedback");
const logs1 = await learningLogs(CK);
ok(logs1.some((l) => l.id === t1.learningLogId && l.sources.length >= 2), "log stores Q/A/sources");
const faqAfter1 = await FaqStore.list(CK, { status: "candidate" });
ok(faqAfter1.length >= 1, "candidate FAQ created by learning");
eq(faqAfter1[0].status, "candidate", "approval ON: candidate not live after 1st answer");
const synCand = await SynonymStore.list(CK, { status: "candidate" });
ok(synCand.some((r) => r.term === "durbol"), "extraction synonym suggestion stored as candidate");

/* ── learning promotion: repeats+age+accuracy, approval gate ── */
const t2 = await runAnswering(
  { clientKey: CK, message: "amar testosterone kom, dam koto ar stock ase?", lang: "en", intent: "solution", sessionId: "s2" },
  deps);
eq(t2.kind, "answer", "repeat question still pipeline while candidate unapproved");
const cand = (await FaqStore.list(CK, { status: "candidate" }))[0];
ok(cand.repeatCount >= 2, `repeat count tracked (${cand.repeatCount})`);
ok(cand.metadata?.promotionReady === true, "promotion thresholds met -> ready");
eq(cand.status, "candidate", "approval required: ready candidate still not live");
const approved = await FaqStore.setStatus(CK, String(cand.id), "approved", "owner", settings);
eq(approved.status, "approved", "owner approval promotes candidate");
ok(approved.expiresAt && +new Date(approved.expiresAt) > Date.now(), "approved learned FAQ gets expiry");

/* ── FAQ hit: stored answer only on matched stored question ── */
await FaqStore.create(CK, { question: "What is the delivery charge?",
  answer: "Delivery is 60 BDT inside the city and 120 BDT outside." }, "owner", settings, synMap);
const beforeUnified = unifiedCalls;
const faqHit = await runAnswering(
  { clientKey: CK, message: "delivery charge koto?", lang: "en", intent: "shipping", sessionId: "s3",
    extraFacts: "Delivery inside the city: 60 BDT. Delivery outside the city: 120 BDT." }, deps);
eq(faqHit.kind, "faq", "semantic FAQ hit reuses stored answer");
ok(faqHit.reply.includes("60 BDT"), "stored answer returned verbatim");
eq(unifiedCalls, beforeUnified, "FAQ hit does not call unified AI");
ok(faqHit.learningLogId, "FAQ hit logged for feedback");

/* ── stale price never reused; FAQ refreshed by pipeline ── */
const stale = await FaqStore.create(CK, {
  question: "Herbal Vitality Capsules price?",
  answer: "Herbal Vitality Capsules price is 999 BDT, in stock.",
  liveFacts: { containsLiveFacts: true, kinds: ["price", "stock"], productRefs: ["p-vital"] },
}, "owner", settings, synMap);
// Age its validation beyond the freshness window.
stores.faqEntry.find((r) => r.id === stale.id).lastValidatedAt = new Date(Date.now() - 72 * 3600_000);
const staleRes = await runAnswering(
  { clientKey: CK, message: "Herbal Vitality Capsules price?", lang: "en", intent: "product_search", sessionId: "s4" },
  deps);
ok(staleRes.kind !== "faq", "stale live-fact FAQ not reused");
ok(staleRes.reply.includes("1450") && !staleRes.reply.includes("999"), "fresh live price answered, stale price gone");
eq(staleRes.staleFaqRefreshed, true, "stale FAQ refreshed in place");
const refreshed = await FaqStore.get(CK, String(stale.id));
ok(refreshed.answer.includes("1450"), "FAQ answer refreshed to live facts");
ok(+new Date(refreshed.lastValidatedAt) > Date.now() - 60_000, "validation timestamp refreshed");
ok(refreshed.expiresAt && +new Date(refreshed.expiresAt) > Date.now(), "expiry refreshed");

/* ── expired FAQ: pipeline re-runs, then refresh ── */
const expired = await FaqStore.create(CK, {
  question: "How do I take the vitality capsule?",
  answer: "OLD ANSWER take two daily.",
  expiresAt: new Date(Date.now() - 86400_000).toISOString(),
}, "owner", settings, synMap);
const expRes = await runAnswering(
  { clientKey: CK, message: "How do I take the vitality capsule?", lang: "en", intent: "usefulness", sessionId: "s5" },
  deps);
ok(expRes.kind !== "faq" && !expRes.reply.includes("OLD ANSWER"), "expired FAQ answer not reused");
eq(expRes.staleFaqRefreshed, true, "expired FAQ refreshed after pipeline");
const expAfter = await FaqStore.get(CK, String(expired.id));
ok(+new Date(expAfter.expiresAt) > Date.now(), "expired FAQ expiry extended after refresh");

/* ── clarifying gate: low confidence -> ONE question, no guessing ── */
const weakDeps = { ...deps,
  retrieveMemory: async () => [{ entryId: "kb-weak", title: "Random note", chunkIndex: 0,
    score: 0.08, text: "Something vaguely related.", visibility: "public", language: "auto" }],
  productIndex: async () => null, liveSearch: async () => [], solutionSearch: async () => ({ kind: "none" }),
};
const clarify = await runAnswering(
  { clientKey: CK, message: "that thing for the problem?", lang: "en", intent: "unknown", sessionId: "s6" },
  weakDeps);
eq(clarify.kind, "clarify", "low match confidence asks instead of guessing");
ok(clarify.reply.includes("?") && clarify.products.length === 0, "one clarifying question, no cards");
ok(clarify.confidence < settings.clarifyThreshold, "confidence below clarify threshold");
const noClarify = await runAnswering(
  { clientKey: CK, message: "that thing for the problem?", lang: "en", intent: "unknown", sessionId: "s6b" },
  { ...weakDeps, settings: { ...settings, clarifyEnabled: false } });
ok(noClarify.kind !== "clarify", "clarify gate can be turned off in settings");

/* ── feedback -> accuracy -> promotion thresholds ── */
const CK2 = "client-feedback";
stores.clientConfig.push({ id: "client-row-2", clientKey: CK2, shopName: "Feedback Shop",
  allowedDomains: [], features: {}, config: {}, createdAt: new Date(), updatedAt: new Date() });
const autoSettings = { ...settings, learningApprovalRequired: false };
const fbDeps = { ...deps, settings: autoSettings, synonyms: synMap };
const f1 = await runAnswering(
  { clientKey: CK2, message: "amar testosterone kom, dam koto ar stock ase?", lang: "en", intent: "solution", sessionId: "f1" },
  fbDeps);
const down = await applyFeedback(CK2, { logId: f1.learningLogId, rating: "down" }, autoSettings);
eq(down.faq.accuracy, 0, "thumbs down sets accuracy 0");
const f2 = await runAnswering(
  { clientKey: CK2, message: "amar testosterone kom, dam koto ar stock ase?", lang: "en", intent: "solution", sessionId: "f2" },
  fbDeps);
let cand2 = (await FaqStore.list(CK2, { limit: 50 }))[0];
eq(cand2.status, "candidate", "low accuracy blocks auto-promotion even with approval OFF");
ok(cand2.metadata?.promotionReasons?.some((r) => r.startsWith("accuracy")), "accuracy reason reported");
await applyFeedback(CK2, { logId: f1.learningLogId, rating: "up" }, autoSettings);
const up2 = await applyFeedback(CK2, { logId: f2.learningLogId, rating: "up" }, autoSettings);
eq(up2.faq.accuracy, 1, "thumbs up restores accuracy");
cand2 = (await FaqStore.list(CK2, { limit: 50 }))[0];
eq(cand2.status, "approved", "accuracy restored + approval OFF -> auto-promoted");

/* ── keyword fallback extraction (no AI) ── */
const noAi = await runAnswering(
  { clientKey: CK, message: "testosterone supplement dam ase?", lang: "en", intent: "product_search", sessionId: "s7" },
  { ...deps, ai: async () => null });
ok(noAi.extraction && noAi.extraction.viaAi === false, "keyword fallback when AI unavailable");
ok(noAi.extraction.queries.length >= 1, "fallback queries built");
eq(parseExtraction("not json", keywordExtraction("dam koto", synMap)).viaAi, false,
  "unparseable AI extraction falls back");

/* ── HTTP: owner + portal FAQ/synonym CRUD, feedback endpoint ── */
const express = (await import("express")).default;
const { DeveloperRoutes } = await import("../dist/app/modules/Developer/dev.route.js");
const { PortalRoutes } = await import("../dist/app/modules/Portal/portal.route.js");
const { FeedbackRoutes } = await import("../dist/app/modules/Answering/answering.controller.js");
const app = express();
app.use(express.json());
app.use("/api/dev", DeveloperRoutes);
app.use("/api/portal", PortalRoutes);
app.use("/api/chat", FeedbackRoutes);
const srv = app.listen(0, "127.0.0.1");
await new Promise((r) => srv.on("listening", r));
const BASE = `http://127.0.0.1:${srv.address().port}`;
const call = async (method, path, body, headers = {}) => {
  const r = await fetch(BASE + path, { method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const login = await call("POST", "/api/dev/login", { username: "dev", password: "devpass123" });
eq(login.status, 200, "owner login");
const ownerH = { authorization: `Bearer ${login.json.data.token}` };
const created = await call("POST", `/api/dev/clients/${CK}/faq`,
  { question: "Do you offer cash on delivery?", answer: "Yes, cash on delivery is available." }, ownerH);
eq(created.status, 201, "owner creates FAQ");
const faqId = created.json.data.id;
eq((await call("POST", `/api/dev/clients/${CK}/faq/${faqId}/disable`, {}, ownerH)).json.data.status,
  "disabled", "owner disables FAQ");
eq((await call("POST", `/api/dev/clients/${CK}/faq/${faqId}/approve`, {}, ownerH)).json.data.status,
  "approved", "owner approves FAQ");
const edited = await call("PATCH", `/api/dev/clients/${CK}/faq/${faqId}`,
  { answer: "Yes — cash on delivery everywhere in Bangladesh." }, ownerH);
ok(edited.json.data.answer.includes("Bangladesh"), "owner edits FAQ");
const ownerList = await call("GET", `/api/dev/clients/${CK}/faq?status=approved`, undefined, ownerH);
ok(ownerList.json.data.length >= 2, "owner lists approved FAQ");
const ownerSyn = await call("POST", `/api/dev/clients/${CK}/synonyms`,
  { term: "taka", canonical: "price", language: "banglish" }, ownerH);
eq(ownerSyn.status, 201, "owner creates synonym");
const summary = await call("GET", `/api/dev/clients/${CK}/answering`, undefined, ownerH);
ok(summary.json.data.settings.learningApprovalRequired === true, "summary shows approval default ON");
ok(summary.json.data.faq.total >= 3, "summary counts FAQ");

// Portal staff session (seeded rows, hashed token like production).
const portalToken = "portal-test-token-answering";
stores.portalUser.push({ id: "pu-1", clientKey: CK, email: "staff@example.com",
  username: "staff", name: "Staff", role: "staff", status: "active",
  mustChangePassword: false, createdAt: new Date(), updatedAt: new Date() });
stores.portalSession.push({ id: "ps-1", userId: "pu-1", clientKey: CK,
  tokenHash: createHash("sha256").update(portalToken).digest("hex"),
  expiresAt: new Date(Date.now() + 3600_000), createdAt: new Date() });
const portalH = { authorization: `Bearer ${portalToken}` };
const portalFaq = await call("POST", "/api/portal/faq",
  { question: "Portal question?", answer: "Portal answer." }, portalH);
eq(portalFaq.status, 201, "portal staff creates FAQ");
eq((await call("POST", `/api/portal/faq/${portalFaq.json.data.id}/reject`, {}, portalH)).json.data.status,
  "rejected", "portal staff rejects FAQ");
eq((await call("DELETE", `/api/portal/faq/${portalFaq.json.data.id}`, undefined, portalH)).status,
  200, "portal staff deletes FAQ");
const portalSyn = await call("GET", "/api/portal/synonyms?status=candidate", undefined, portalH);
ok(portalSyn.json.data.some((r) => r.term === "durbol"), "portal sees learned synonym candidates");
const portalLogs = await call("GET", "/api/portal/learning-logs", undefined, portalH);
ok(portalLogs.json.data.length >= 3, "portal lists learning logs");
eq((await call("GET", "/api/portal/faq", undefined, {})).status, 401, "portal FAQ needs auth");

// Public thumbs feedback endpoint (+ synonym suggestion rides along).
const fb = await call("POST", "/api/chat/feedback",
  { clientKey: CK, sessionId: "s3", logId: faqHit.learningLogId, rating: "up",
    synonymSuggestion: { term: "khoroch", canonical: "charge" } });
eq(fb.status, 200, "feedback endpoint accepts thumbs up");
eq(fb.json.data.log.feedback, "positive", "feedback stored on log");
ok(fb.json.data.synonymSuggestions[0]?.status === "candidate",
  "feedback synonym suggestion stored as candidate");
eq((await call("POST", "/api/chat/feedback", { clientKey: CK, rating: "sideways" })).status,
  400, "invalid rating refused");

/* ── chat transcript through ChatService (stub shop + stub AI) ── */
const { ChatService } = await import("../dist/app/modules/Chat/chat.service.js");
const chat = await ChatService.handle(CK, { sessionId: "chat-1", message: "delivery charge koto?" });
ok(chat.reply.length > 0, "chat answers delivery question");
ok(chat.answerLogId && chat.feedbackId === chat.answerLogId, "chat reply carries feedback log id");
ok(chat.answering && ["faq", "answer"].includes(chat.answering.kind),
  `chat answering meta present (${chat.answering?.kind})`);
const chatFb = await call("POST", "/api/chat/feedback",
  { clientKey: CK, sessionId: "chat-1", logId: chat.answerLogId, rating: "down" });
eq(chatFb.json.data.log.feedback, "negative", "thumbs down on chat answer recorded");

srv.close(); stub.close();
console.log(`answering-process: ${checks} checks passed`);
