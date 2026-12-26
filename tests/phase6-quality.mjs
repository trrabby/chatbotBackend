// Phase 6 backend (26 Dec 2026, LOCAL ONLY): answering quality loop —
// analytics owner+portal (thumbs accuracy/confidence, unanswered funnel,
// FAQ candidate/approved counts, clarify rate, usage/cap, own-key cost
// visibility estimate, no fake billing), FAQ bulk approve/reject/disable
// + duplicate warnings, synonyms search/filter, golden-set runner
// (50/type x 6) with accuracy report + wrong->FAQ/synonym fix suggestions.
// Locked answering process unchanged; clarify/none now log-only for funnel.
// Run AFTER `npx tsc`: node tests/phase6-quality.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-phase6",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.AI_API_KEY;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };
const eq = (a, b, m) => { assert.equal(a, b, m); n++; console.log("ok -", m); };

/* fake prisma (house pattern from phase4) */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === "OR") return v.some((w) => match(row, w));
    if (k === "AND") return v.every((w) => match(row, w));
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("contains" in v) return String(row[k] ?? "").toLowerCase().includes(String(v.contains).toLowerCase());
      if ("startsWith" in v) return String(row[k] ?? "").startsWith(v.startsWith);
      if ("in" in v) return v.in.includes(row[k]);
      if ("gt" in v) return row[k] && new Date(row[k]) > new Date(v.gt);
      if ("gte" in v) return row[k] && new Date(row[k]) >= new Date(v.gte);
      if ("some" in v) { // relation some: chatSession.messages
        const rel = name === "chatSession" && k === "messages"
          ? (stores.chatMessage || []).filter((m) => m.sessionId === row.id) : [];
        return rel.some((m) => match(m, v.some));
      }
      if (k === "session") { const s = (stores.chatSession || []).find((x) => x.id === row.sessionId); return s && match(s, v); }
      if (k === "entry") { const e = (stores.knowledgeEntry || []).find((x) => x.id === row.entryId); return e && match(e, v); }
      // compound unique key e.g. channel_externalId
      return Object.entries(v).every(([fk, fv]) => row[fk] === fv);
    }
    return v === null ? row[k] === null || row[k] === undefined : row[k] === v;
  });
  const find = (where) => rows.find((r) => match(r, where)) || null;
  const sortRows = (list, orderBy) => {
    if (!orderBy) return list;
    const [field, dir] = Object.entries(orderBy)[0] || [];
    return [...list].sort((a, b) => (String(a[field] ?? "") < String(b[field] ?? "") ? -1 : 1) * (dir === "desc" ? -1 : 1));
  };
  const decorate = (row, a = {}) => {
    const out = { ...row };
    if (a.include?.user) out.user = (stores.portalUser || []).find((u) => u.id === row.userId) || null;
    if (a.include?._count) out._count = {
      chunks: (stores.knowledgeChunk || []).filter((c) => c.entryId === row.id).length,
      messages: (stores.chatMessage || []).filter((m) => m.sessionId === row.id).length,
    };
    if (a.include?.messages) {
      const inc = a.include.messages;
      let msgs = (stores.chatMessage || []).filter((m) => m.sessionId === row.id && match(m, inc.where || {}));
      msgs = sortRows(msgs, inc.orderBy).slice(0, inc.take || 10000);
      out.messages = msgs.map((m) => ({ ...m }));
    }
    if (a.select) return Object.fromEntries(Object.keys(a.select).filter((k) => a.select[k]).map((k) => [k, out[k]]));
    return out;
  };
  return {
    findMany: async (a = {}) => sortRows(rows.filter((r) => match(r, a.where)), a.orderBy)
      .slice(a.skip || 0, (a.skip || 0) + (a.take || 100000)).map((r) => decorate(r, a)),
    findFirst: async (a = {}) => { const r = sortRows(rows.filter((x) => match(x, a.where)), a.orderBy)[0]; return r ? decorate(r, a) : null; },
    findUnique: async (a = {}) => { const r = find(a.where); return r ? decorate(r, a) : null; },
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw Object.assign(new Error("nf " + name), { code: "P2025" }); Object.assign(row, data); row.updatedAt = new Date(); return { ...row }; },
    updateMany: async ({ where, data }) => { let c = 0; for (const r of rows) if (match(r, where)) { Object.assign(r, data); r.updatedAt = new Date(); c++; } return { count: c }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => match(r, where)); return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
    groupBy: async ({ by, where }) => { const m = new Map(); for (const r of rows.filter((x) => match(x, where))) m.set(r[by[0]], (m.get(r[by[0]]) || 0) + 1); return [...m].map(([k, c]) => ({ [by[0]]: k, _count: { _all: c } })); },
    upsert: async ({ where, create, update }) => { const r = find(where); if (r) { Object.assign(r, update); r.updatedAt = new Date(); return { ...r }; } const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...create }; rows.push(row); return { ...row }; },
  };
}
for (const name of ["clientConfig","portalUser","portalSession","auditLog","chatSession","chatMessage",
  "chatbotSetting","knowledgeEntry","knowledgeChunk","channelConfig","lead","unansweredQuestion",
  "faqEntry","answerLearningLog","synonymEntry","goldenSetRun","usageDaily","usageMonthly",
  "memorySource","memoryRun","ssoNonce","licenceSnapshot","productIndexEntry"])
  prisma[name] = delegate(name, { features: {}, config: {}, metadata: {}, deletedAt: null,
    status: undefined, resolved: false, occurrenceCount: 1, repeatCount: 0,
    positiveFeedback: 0, negativeFeedback: 0, sources: [], queries: [], channel: "all" });
prisma.$queryRaw = async () => [{ "?column?": 1 }];

const appMod = await import("../dist/app.js");
const app = appMod.default?.default ?? appMod.default;
const server = http.createServer(app).listen(0, "127.0.0.1");
await new Promise((r) => server.on("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const call = async (method, path, { body, headers = {} } = {}) => {
  const r = await fetch(BASE + path, { method,
    headers: { "content-type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { s: r.status, j, text };
};

/* owner + two clients + portal staff/viewer */
let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
eq(r.s, 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Phase6 Shop", businessType: "ecommerce", mode: "outsider",
  licenceKey: "wc-phase6-key-123", domain: "shop.phase6.example.com",
  features: { chatbot: true, chatbotMonthlyMessages: 100 } } });
eq(r.s, 201, "create client A " + JSON.stringify(r.j).slice(0, 160));
const A = r.j.data, CK = A.clientId;
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Phase6 Other", businessType: "school", mode: "outsider",
  licenceKey: "wc-phase6-key-456", domain: "other.phase6.example.com",
  features: { chatbot: true } } });
eq(r.s, 201, "create client B"); const B = r.j.data;
async function portalToken(client, username, role) {
  let x = await call("POST", `/api/dev/clients/${client.id}/portal-users`, { headers: T,
    body: { username, role, defaultPassword: "Staff@2026x", name: username } });
  assert.equal(x.s, 201, "portal user " + username);
  x = await call("POST", "/api/portal/login", { body: { username, password: "Staff@2026x" } });
  const h = { authorization: "Bearer " + x.j.data.token };
  await call("POST", "/api/portal/change-password", { headers: h,
    body: { currentPassword: "Staff@2026x", newPassword: "NewPass@2026x" } });
  x = await call("POST", "/api/portal/login", { body: { username, password: "NewPass@2026x" } });
  return { authorization: "Bearer " + x.j.data.token };
}
const PT = await portalToken(A, "phase6staff", "staff");
const VT = await portalToken(A, "phase6viewer", "viewer");
const BT = await portalToken(B, "phase6other", "staff");

/* seed quality data for A (and one foreign log for B) */
const now = Date.now();
const log = (clientKey, status, confidence, feedback, extra = {}) =>
  stores.answerLearningLog.push({ id: "log-" + seq++, clientKey, sessionId: "s1",
    question: "delivery charge koto?", normalizedQuestion: "delivery charge",
    answer: "Delivery charge is 60 taka inside Dhaka.", intent: null, language: "bn",
    confidence, sources: [{ kind: "memory", title: "Delivery policy", score: 0.9 }],
    queries: ["delivery charge"], feedback, feedbackScore: feedback === "positive" ? 1 : feedback ? 0 : null,
    faqEntryId: null, status, metadata: {}, deletedAt: null,
    createdAt: new Date(now - 3600e3), updatedAt: new Date(), ...extra });
log(CK, "faq_hit", 1, "positive"); log(CK, "candidate", 0.9, "positive");
log(CK, "promoted", 0.8, "negative"); log(CK, "clarify", 0.2, null);
log(CK, "none", 0, null); log(B.clientId, "candidate", 0.5, "negative");
stores.unansweredQuestion.push(
  { id: "un-1", clientKey: CK, question: "Sylhet delivery Friday?", status: "open",
    resolved: false, occurrenceCount: 3, deletedAt: null, createdAt: new Date(), updatedAt: new Date() },
  { id: "un-2", clientKey: CK, question: "Old question", status: "resolved",
    resolved: true, occurrenceCount: 1, deletedAt: null, createdAt: new Date(), updatedAt: new Date() });
stores.usageDaily.push({ id: "ud-1", clientKey: CK, day: new Date(), channel: "all",
  messages: 40, userMessages: 40, aiCalls: 0, tokensIn: 0, tokensOut: 0,
  imageSearches: 1, leads: 2, orders: 1, createdAt: new Date(), updatedAt: new Date() });
stores.chatSession.push({ id: "sess-1", clientKey: CK, channel: "web", status: "active",
  deletedAt: null, createdAt: new Date(), updatedAt: new Date() });
for (let i = 0; i < 40; i++) stores.chatMessage.push({ id: "msg-" + i, sessionId: "sess-1",
  role: "user", content: "hi", deletedAt: null, createdAt: new Date(), updatedAt: new Date() });
// own AI key for A (value must never be returned)
stores.chatbotSetting.push({ id: "set-1", clientKey: CK, key: "chatbot_ai_api_key",
  value: "sk-phase6-own-secret", createdAt: new Date(), updatedAt: new Date() });

/* FAQ seed via API: approved + duplicate warning + candidates */
r = await call("POST", "/api/portal/faq", { headers: PT, body: {
  question: "What is the delivery charge inside and outside Dhaka?",
  answer: "Delivery charge is 60 taka inside Dhaka and 120 taka outside Dhaka.",
  status: "approved" } });
eq(r.s, 201, "create approved FAQ"); const faq1 = r.j.data;
eq(r.j.data.duplicateWarnings.length, 0, "no duplicate warning on first FAQ");
r = await call("POST", "/api/portal/faq", { headers: PT, body: {
  question: "What is the delivery charge inside and outside Dhaka?",
  answer: "Delivery charge 60/120 taka.", status: "candidate" } });
eq(r.s, 201, "duplicate candidate still created (warning, not block)");
ok(r.j.data.duplicateWarnings.length >= 1
  && r.j.data.duplicateWarnings[0].severity === "exact",
  "duplicate warning exact on create");
const dupFaq = r.j.data;
const candIds = [];
for (const q of ["Do you offer cash on delivery?", "What is your return policy?"]) {
  r = await call("POST", "/api/portal/faq", { headers: PT,
    body: { question: q, answer: "Answer for: " + q, status: "candidate" } });
  candIds.push(r.j.data.id);
}
r = await call("GET", "/api/portal/faq/duplicates", { headers: PT });
ok(r.s === 200 && r.j.data.total >= 1 && r.j.data.pairs[0].exact,
  "duplicates endpoint lists exact pair");
r = await call("GET", "/api/portal/faq?status=candidate", { headers: PT });
ok(r.j.data.length === 3 && r.j.data.every((f) => Array.isArray(f.duplicateWarnings)),
  "faq list annotates duplicateWarnings");

/* bulk approve/reject/disable + viewer + foreign id */
r = await call("POST", "/api/portal/faq/bulk", { headers: VT,
  body: { action: "approve", ids: candIds } });
eq(r.s, 403, "viewer cannot bulk");
r = await call("POST", "/api/portal/faq/bulk", { headers: PT,
  body: { action: "approve", ids: [...candIds, "missing-id"] } });
eq(r.s, 200, "bulk approve"); eq(r.j.data.updated, 2, "bulk updated 2");
eq(r.j.data.failed, 1, "bulk reports missing id, others succeed");
r = await call("POST", "/api/portal/faq/bulk", { headers: PT,
  body: { action: "reject", ids: [dupFaq.id] } });
eq(r.j.data.results[0].status, "rejected", "bulk reject duplicate candidate");
r = await call("POST", `/api/dev/clients/${A.id}/faq/bulk`, { headers: T,
  body: { action: "disable", ids: [candIds[0]] } });
eq(r.j.data.results[0].status, "disabled", "owner bulk disable");
r = await call("POST", "/api/portal/faq/bulk", { headers: PT,
  body: { action: "explode", ids: candIds } });
eq(r.s, 400, "bulk bad action classified");
r = await call("POST", "/api/portal/faq/bulk", { headers: PT,
  body: { action: "approve", where: { status: "candidate" } } });
eq(r.s, 200, "bulk where with no candidates is a clean no-op");
eq(r.j.data.updated, 0, "bulk where no-op updated 0");

/* synonyms search/filter/summary */
r = await call("GET", "/api/portal/synonyms?search=dam", { headers: PT });
ok(r.j.data.some((s) => s.term === "dam") && r.j.data.every((s) =>
  s.term.includes("dam") || s.canonical.includes("dam")), "synonym search");
r = await call("GET", "/api/portal/synonyms?canonical=price&language=banglish", { headers: PT });
ok(r.j.data.length >= 2 && r.j.data.every((s) => s.canonical === "price"
  && s.language === "banglish"), "synonym canonical+language filter");
r = await call("GET", "/api/portal/synonyms?status=candidate", { headers: PT });
eq(r.j.data.length, 0, "synonym status filter");
r = await call("GET", "/api/portal/synonyms/summary", { headers: PT });
ok(r.j.data.total >= 18 && r.j.data.byStatus.approved >= 18
  && r.j.data.canonicals.includes("price"), "synonyms summary counts");
r = await call("GET", `/api/dev/clients/${A.id}/synonyms?search=ferot`, { headers: T });
ok(r.j.data.some((s) => s.canonical === "return"), "owner synonym search");

/* analytics portal + owner + cross-client */
r = await call("GET", "/api/portal/answering/analytics?days=30", { headers: PT });
eq(r.s, 200, "portal analytics " + JSON.stringify(r.j).slice(0, 200));
const an = r.j.data;
eq(an.accuracy.thumbsUp, 2, "thumbs up"); eq(an.accuracy.thumbsDown, 1, "thumbs down");
eq(an.accuracy.thumbsAccuracy, 0.667, "thumbs accuracy");
ok(an.accuracy.avgConfidence > 0.5, "avg confidence " + an.accuracy.avgConfidence);
eq(an.funnel.asked, 5, "funnel asked (tenant only)");
eq(an.funnel.answered, 3, "funnel answered"); eq(an.funnel.faqHits, 1, "faq hits");
eq(an.funnel.clarify, 1, "clarify count"); eq(an.clarify.rate, 0.2, "clarify rate");
eq(an.funnel.unanswered.total, 2, "unanswered total");
eq(an.funnel.unanswered.open, 1, "unanswered open");
eq(an.funnel.unanswered.occurrences, 4, "unanswered occurrences");
eq(an.funnel.unanswered.top[0].occurrenceCount, 3, "top unanswered first");
ok(an.faq.candidates >= 0 && an.faq.approved >= 2, "faq candidate/approved counts");
eq(an.faq.duplicatePairs >= 1, true, "duplicate pairs in analytics");
eq(an.usage.messagesThisMonth, 40, "usage this month");
eq(an.usage.monthlyMessageCap, 100, "cap from features");
eq(an.usage.remaining, 60, "cap remaining");
eq(an.usage.periodRollup.messages, 40, "usage rollup");
eq(an.costVisibility.keySource, "client-own", "own-key detected");
eq(an.costVisibility.ownKeyConfigured, true, "own key configured flag");
ok(an.costVisibility.estimatedAiCalls > 0 && an.costVisibility.estimatedTokensIn > 0,
  "estimated calls/tokens");
eq(an.costVisibility.estimatedCost, null, "no fake amount without rates");
eq(an.costVisibility.billedByUs, false, "not billed by us");
ok(!JSON.stringify(r.j).includes("sk-phase6-own-secret"), "AI key never returned");
ok(Array.isArray(an.trend) && an.trend.length === 30, "30d trend");
r = await call("GET", "/api/portal/quality/analytics?days=30&inputRatePer1M=1&outputRatePer1M=2&currency=USD",
  { headers: PT });
ok(r.j.data.costVisibility.estimatedCost.amount >= 0
  && r.j.data.costVisibility.estimatedCost.currency === "USD",
  "estimated cost only with caller rates");
r = await call("GET", `/api/dev/clients/${A.id}/answering/analytics`, { headers: T });
eq(r.j.data.funnel.asked, 5, "owner per-client analytics");
r = await call("GET", "/api/dev/quality/analytics?days=30", { headers: T });
ok(r.j.data.clients.length >= 2
  && r.j.data.clients.some((c) => c.clientKey === CK && c.keySource === "client-own"),
  "owner cross-client cost visibility rows");
r = await call("GET", "/api/portal/answering/analytics", { headers: BT });
eq(r.j.data.funnel.asked, 1, "portal analytics tenant-isolated");

/* golden catalog: 50 x 7 */
r = await call("GET", "/api/portal/golden-set", { headers: VT });
eq(r.s, 200, "viewer can read golden catalog");
eq(r.j.data.sets.length, 7, "seven business types");
ok(r.j.data.sets.every((s) => s.total === 50), "50 questions per type");
r = await call("GET", "/api/portal/golden-set?businessType=school", { headers: PT });
eq(r.j.data.questions.length, 50, "school set 50");
ok(r.j.data.questions[0].expected.mustContainAny.length >= 1, "seeded expectations");

/* golden run (seeded FAQ answers delivery; rest measured honestly) */
r = await call("POST", "/api/portal/golden-set/run", { headers: VT,
  body: { businessType: "ecommerce", limit: 4 } });
eq(r.s, 403, "viewer cannot run golden set");
const logsBefore = stores.answerLearningLog.length;
r = await call("POST", "/api/portal/golden-set/run", { headers: PT,
  body: { businessType: "ecommerce", limit: 4 } });
eq(r.s, 201, "golden run " + JSON.stringify(r.j).slice(0, 200));
eq(r.j.data.total, 4, "golden total");
ok(r.j.data.passed >= 1, "seeded FAQ question passes (" + r.j.data.passed + "/4)");
eq(r.j.data.accuracy, Math.round((r.j.data.passed / 4) * 1000) / 1000, "accuracy math");
eq(stores.answerLearningLog.length, logsBefore, "golden run does not pollute learning log");
const runId = r.j.data.runId;
r = await call("GET", "/api/portal/golden-set/runs", { headers: PT });
ok(r.j.data.some((x) => x.id === runId), "run listed");
r = await call("GET", `/api/portal/golden-set/runs/${runId}`, { headers: PT });
eq(r.j.data.report.total, 4, "run report reopened");
r = await call("GET", `/api/portal/golden-set/runs/${runId}`, { headers: BT });
eq(r.s, 404, "foreign run 404");

/* custom golden: pass + wrong -> suggestions -> apply candidates only */
r = await call("POST", `/api/dev/clients/${A.id}/golden-set/run`, { headers: T, body: {
  businessType: "ecommerce", questions: [
    { question: "What is the delivery charge inside and outside Dhaka?",
      mustContainAny: ["delivery charge"] },
    { question: "zqxwv blorp kemon kore pabo?", mustContainAny: ["zqxwv-policy"],
      language: "bn", topic: "unknown-topic" },
  ] } });
eq(r.s, 201, "custom golden run");
eq(r.j.data.passed, 1, "one pass one wrong");
const wrong = r.j.data.results.find((x) => !x.passed);
ok(wrong.suggestions.some((s) => s.type === "faq"), "wrong -> FAQ suggestion");
ok(wrong.suggestions.some((s) => s.type === "knowledge"), "wrong -> knowledge suggestion");
ok(wrong.suggestions.some((s) => s.type === "synonym"), "wrong -> synonym suggestion");
const faqSug = wrong.suggestions.find((s) => s.type === "faq");
const synSug = wrong.suggestions.find((s) => s.type === "synonym");
r = await call("POST", "/api/portal/golden-set/fix-suggestions/apply", { headers: PT,
  body: { suggestions: [faqSug] } });
eq(r.j.data.applied, 0, "FAQ suggestion without answer not applied");
faqSug.payload.answer = "The zqxwv policy answer written by staff.";
r = await call("POST", "/api/portal/golden-set/fix-suggestions/apply", { headers: PT,
  body: { suggestions: [faqSug, synSug] } });
eq(r.j.data.applied, 2, "fix suggestions applied");
eq(r.j.data.results[0].faq.status, "candidate", "applied FAQ is candidate only");
eq(r.j.data.results[1].synonym.status, "candidate", "applied synonym is candidate only");

/* clarify/none log-only funnel instrumentation (locked process unchanged) */
const { runAnswering } = await import("../dist/app/modules/Answering/answering.pipeline.js");
const weak = { ai: async () => null,
  retrieveMemory: async () => [{ entryId: "kb-weak", title: "Random", chunkIndex: 0,
    score: 0.08, text: "Vaguely related.", visibility: "public", language: "auto" }],
  productIndex: async () => null, liveSearch: async () => [],
  solutionSearch: async () => ({ kind: "none" }) };
const before = stores.answerLearningLog.filter((l) => l.clientKey === CK).length;
const clar = await runAnswering({ clientKey: CK, message: "that thing for the problem?",
  lang: "en", intent: "unknown", sessionId: "sq" }, weak);
eq(clar.kind, "clarify", "clarify still clarifies");
const clarLog = stores.answerLearningLog.at(-1);
eq(clarLog.status, "clarify", "clarify logged for funnel");
ok(!stores.faqEntry.some((f) => f.question === "that thing for the problem?"),
  "clarify never becomes candidate FAQ");
const noneRes = await runAnswering({ clientKey: CK, message: "qqzzxx unknownthing",
  lang: "en", intent: "unknown", sessionId: "sq2" },
  { ...weak, retrieveMemory: async () => [] });
eq(noneRes.kind, "none", "none still none");
eq(stores.answerLearningLog.at(-1).status, "none", "none logged for funnel");
ok(stores.answerLearningLog.filter((l) => l.clientKey === CK).length >= before + 2,
  "funnel logs appended");

/* pure golden evaluation */
const { goldenSetFor, evaluateGolden } =
  await import("../dist/app/modules/Answering/quality.js");
for (const t of ["ecommerce","informative","school","apartment","webcraft","generic"])
  eq(goldenSetFor(t).length, 50, t + " golden 50");
const q0 = goldenSetFor("webcraft")[0];
eq(evaluateGolden(q0, { kind: "answer", reply: "WebCraft products...",
  confidence: 0.9, citations: [] }).passed, true, "evaluate pass");
eq(evaluateGolden(q0, { kind: "clarify", reply: "Which one?",
  confidence: 0.2, citations: [] }).passed, false, "evaluate clarify fails");

console.log(`\nphase6-quality: ${n} checks passed`);
server.close();
process.exit(0);
