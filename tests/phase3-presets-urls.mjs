// Phase 3 backend (26 Dec 2026): per-type preset sets
// (ecommerce/informative/school/apartment/webcraft-agency/real-estate/generic) with
// send-query/open-link/lead + per-type {websiteUrl} placeholders,
// dashboard-editable client URLs / public API base with scheme-allowlist
// validation, preset preview + tap-test simulation (no side effects).
// Run AFTER `npx tsc`: node tests/phase3-presets-urls.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-phase3",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.CHATBOT_PRESET_LINES;
delete process.env.CONNECTOR_ALLOW_PRIVATE; delete process.env.MIRROR_ALLOW_PRIVATE_URLS;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

/* ── pure preset sets ── */
const P = await import("../dist/app/modules/Presets/preset-lines.js");
const catalog = P.presetBusinessTypeCatalog();
ok(catalog.map((c) => c.type).join(",") === "ecommerce,informative,school,apartment,webcraft,real-estate,generic", "catalog types");
for (const c of catalog) {
  ok(["send-query", "open-link", "lead"].every((a) => c.defaults.some((l) => l.action === a)),
    c.type + " set has all three actions");
  ok(P.validatePresetLines(c.defaults).length === c.defaults.length, c.type + " defaults validate");
  ok(c.defaults.every((l) => l.labelEn && l.labelBn && l.queryEn && l.queryBn), c.type + " BN+EN");
}
const openUrl = (t) => P.defaultPresetLines(t).find((l) => l.action === "open-link").url;
ok(openUrl("ecommerce") === "{websiteUrl}/shop" && openUrl("informative") === "{websiteUrl}/services"
  && openUrl("school") === "{websiteUrl}/admission" && openUrl("apartment") === "{websiteUrl}/login"
  && openUrl("generic") === "{websiteUrl}/", "per-type URL placeholders");
ok(P.normaliseBusinessType("webcraft-agency") === "webcraft"
  && P.normaliseBusinessType("agency") === "webcraft"
  && P.defaultPresetLines("webcraft-agency").some((l) => l.id === "callback" && l.action === "lead"),
  "webcraft-agency alias -> webcraft set with lead");

/* scheme allowlist */
const throwsCode = (fn, code, m) => {
  try { fn(); } catch (e) { ok(e.code === code && e.messageBn && e.status === 400, m + ": " + e.code); return; }
  assert.fail(m + " did not throw");
};
for (const url of ["https://shop.example.com/sale", "http://shop.example.com", "/offers",
  "tel:+8801712345678", "mailto:hello@shop.example.com", "{websiteUrl}/shop",
  "{publicApiBase}/docs", "{backendBaseUrl}/login", "{siteBaseUrl}/packages"])
  ok(P.validatePresetUrl(url, "x") === url, "allowed url " + url);
for (const url of ["javascript:alert(1)", "data:text/html,x", "ftp://x.example.com", "//evil.example.com",
  "https://user:pass@shop.example.com", "{shopUrl}/x", "https://shop.example.com/{id}",
  "tel:call-me", "mailto:not-an-email", "{websiteUrl}//evil.example.com", "vbscript:x"])
  throwsCode(() => P.validatePresetUrl(url, "x"), "PRESET_LINE_URL_INVALID", "refused url " + url);

/* placeholder resolution */
let rr = P.resolvePresetUrl("{websiteUrl}/shop", { websiteUrl: "https://shop.example.com/" });
ok(rr.url === "https://shop.example.com/shop" && rr.resolved && rr.urlTemplate === "{websiteUrl}/shop", "resolve placeholder");
rr = P.resolvePresetUrl("{websiteUrl}/shop", {});
ok(rr.url === "/shop" && !rr.resolved && rr.placeholder === "websiteUrl", "unresolved degrades site-relative");
/* frontend alias spellings: accepted, canonicalised, resolve same */
ok(P.validatePresetUrl("{siteUrl}/shop", "x") === "{websiteUrl}/shop"
  && P.validatePresetUrl("{apiBase}/docs", "x") === "{publicApiBase}/docs"
  && P.canonicalPresetUrl("{siteUrl}/x") === "{websiteUrl}/x", "alias tokens canonicalise on save");
rr = P.resolvePresetUrl("{siteUrl}/shop", { siteUrl: "https://alias.example.com" });
ok(rr.url === "https://alias.example.com/shop" && rr.urlTemplate === "{websiteUrl}/shop"
  && rr.placeholder === "websiteUrl", "legacy {siteUrl} resolves via alias value, template canonical");
rr = P.resolvePresetUrl("{apiBase}/docs", { publicApiBase: "https://api.example.com/api" });
ok(rr.url === "https://api.example.com/api/docs" && rr.placeholder === "publicApiBase", "legacy {apiBase} resolves");
ok(P.validatePresetLines([{ labelEn: "Notice", action: "open-link", url: "{siteUrl}/notice" }])[0].url
  === "{websiteUrl}/notice", "frontend-shaped preset line saves canonical");
rr = P.resolvePresetUrl("tel:+8801712345678", {});
ok(rr.url === "tel:+8801712345678" && rr.resolved && !rr.placeholder, "tel passes through");

/* preview pure: warnings */
const pv = P.previewPresetLines([
  { labelEn: "Shop", action: "open-link", url: "{websiteUrl}/shop", enabled: false },
  { labelEn: "Callback", action: "lead" },
], { lang: "en", clientUrls: {}, leadCaptureEnabled: false });
ok(pv.valid && pv.enabledCount === 1 && pv.lines[0].warnings.some((w) => w.code === "PRESET_URL_PLACEHOLDER_UNRESOLVED")
  && pv.lines[0].warnings.some((w) => w.code === "PRESET_DISABLED")
  && pv.lines[1].warnings.some((w) => w.code === "LEAD_CAPTURE_DISABLED"), "preview warnings");
ok(P.previewPresetLines("not json").valid === false, "preview bad payload reported, not thrown");

/* client-url validation pure */
const U = await import("../dist/app/modules/Presets/client-urls.js");
ok(U.validateClientUrl("websiteUrl", "https://shop.example.com/") === "https://shop.example.com", "website url normalised");
ok(U.validateClientUrl("websiteUrl", null) === "", "null clears");
throwsCode(() => U.validateClientUrl("backendBaseUrl", "https://10.0.0.5"), "CLIENT_URL_INVALID", "private backend");
throwsCode(() => U.validateClientUrl("publicApiBase", "http://api.example.com/api"), "CLIENT_URL_INVALID", "mirror https only");
throwsCode(() => U.validateClientUrls({ nope: "https://x.example.com" }), "CLIENT_URL_INVALID", "unknown field");
ok(JSON.stringify(U.validateClientUrls({ siteUrl: "https://dash.example.com/" }))
  === JSON.stringify({ websiteUrl: "https://dash.example.com", siteBaseUrl: "https://dash.example.com" }),
  "siteUrl alias writes websiteUrl+siteBaseUrl together");
ok(U.validateClientUrls({ apiBase: "https://api.dash.example.com/api" }).publicApiBase
  === "https://api.dash.example.com/api"
  && U.validateClientUrls({ mirror_site_base_url: "https://dash.example.com" }).siteBaseUrl
  === "https://dash.example.com", "apiBase + mirror-key aliases");
throwsCode(() => U.validateClientUrls({ siteUrl: "https://a.example.com", websiteUrl: "https://b.example.com" }),
  "CLIENT_URL_INVALID", "conflicting alias vs canonical refused");

/* ── fake prisma (house pattern) ── */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name, defaults = {}) {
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
  const decorate = (row, a = {}) => {
    const out = { ...row };
    if (a.include?.user) out.user = (stores.portalUser || []).find((u) => u.id === row.userId) || null;
    if (a.include?._count) out._count = { chunks: 0, messages: 0 };
    return out;
  };
  return {
    findMany: async (a = {}) => rows.filter((r) => match(r, a.where)).slice(0, a.take || 10000).map((r) => decorate(r, a)),
    findFirst: async (a = {}) => { const r = find(a.where); return r ? decorate(r, a) : null; },
    findUnique: async (a = {}) => { const r = find(a.where); return r ? decorate(r, a) : null; },
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("nf " + name); Object.assign(row, data); row.updatedAt = new Date(); return { ...row }; },
    updateMany: async ({ where, data }) => { let c = 0; for (const r of rows) if (match(r, where)) { Object.assign(r, data); c++; } return { count: c }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => match(r, where)); return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
    groupBy: async ({ by, where }) => { const m = new Map(); for (const r of rows.filter((x) => match(x, where))) m.set(r[by[0]], (m.get(r[by[0]]) || 0) + 1); return [...m].map(([k, c]) => ({ [by[0]]: k, _count: { _all: c } })); },
    upsert: async ({ where, create, update }) => { const r = find(where); if (r) { Object.assign(r, update); return { ...r }; } const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...create }; rows.push(row); return { ...row }; },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "TRIAL", allowedDomains: [] });
prisma.portalUser = delegate("portalUser", { role: "viewer", status: "invited", mustChangePassword: false });
prisma.portalSession = delegate("portalSession");
prisma.auditLog = delegate("auditLog");
prisma.chatSession = delegate("chatSession"); prisma.chatMessage = delegate("chatMessage");
prisma.chatbotSetting = delegate("chatbotSetting");
prisma.knowledgeEntry = delegate("knowledgeEntry", { body: "", language: "auto", visibility: "public", status: "draft", metadata: {}, category: null, deletedAt: null });
prisma.knowledgeChunk = delegate("knowledgeChunk", {});
prisma.channelConfig = delegate("channelConfig", { config: {}, status: "CONNECTED", tokenEncrypted: null });
prisma.lead = delegate("lead", { status: "NEW" });
prisma.unansweredQuestion = delegate("unansweredQuestion");
prisma.$queryRaw = async () => [{ "?column?": 1 }];


const appMod = await import("../dist/app.js");
const app = appMod.default?.default ?? appMod.default;
const server = http.createServer(app).listen(0, "127.0.0.1");
await new Promise((r) => server.on("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const call = async (method, path, { body, headers = {} } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch { /* none */ }
  return { s: r.status, j };
};
let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Phase3 School", businessType: "school", mode: "outsider", licenceKey: "wc-phase3-key-123",
  domain: "school.phase3.example.com", features: { chatbot: true },
} });
ok(r.s === 201, "create school client: " + JSON.stringify(r.j).slice(0, 200));
const C = r.j.data;
const ORIGIN = { origin: "https://school.phase3.example.com" };

/* preset view carries Phase 3 metadata */
r = await call("GET", `/api/dev/clients/${C.id}/preset-lines`, { headers: T });
ok(r.s === 200 && r.j.data.businessTypes.length === 7
  && r.j.data.businessTypes.find((b) => b.type === "webcraft").aliases.includes("webcraft-agency")
  && r.j.data.businessTypes.every((b) => ["send-query", "open-link", "lead"].every((a) => b.defaults.some((l) => l.action === a))),
  "view: 7 type sets, all actions");
ok(r.j.data.urlSchemes.join(",") === "https,http,tel,mailto"
  && r.j.data.urlPlaceholders.map((x) => x.token).join(",") === "{websiteUrl},{siteBaseUrl},{backendBaseUrl},{publicApiBase}",
  "view: scheme allowlist + placeholders");
ok(r.j.data.clientUrls.resolved.websiteUrl === "https://school.phase3.example.com"
  && r.j.data.clientUrls.websiteUrl === null, "view: clientUrls domain fallback, nothing saved yet");

/* public config resolves the placeholder against the domain */
r = await call("GET", `/api/license/public-config?clientKey=${C.clientId}`, { headers: ORIGIN });
const visit = r.j.data.presetLines.find((l) => l.id === "visit-website");
ok(visit && visit.url === "https://school.phase3.example.com/admission" && visit.urlResolved === true
  && visit.urlTemplate === "{websiteUrl}/admission", "public-config placeholder resolved: " + JSON.stringify(visit));

/* connector routes first, then client-urls partial update preserves them */
r = await call("POST", `/api/dev/clients/${C.id}/connector-routes/preset`, { headers: T, body: {
  preset: "generic-rest", backendBaseUrl: "https://api.school.phase3.example.com",
  websiteUrl: "https://school.phase3.example.com",
} });
ok(r.s === 200, "connector preset: " + JSON.stringify(r.j).slice(0, 160));
r = await call("PUT", `/api/dev/clients/${C.id}/client-urls`, { headers: T, body: {
  websiteUrl: "https://www.school.phase3.example.com/",
  publicApiBase: "https://api.school.phase3.example.com/api",
  siteBaseUrl: "https://www.school.phase3.example.com",
} });
ok(r.s === 200 && r.j.data.websiteUrl === "https://www.school.phase3.example.com"
  && r.j.data.backendBaseUrl === "https://api.school.phase3.example.com"
  && r.j.data.publicApiBase === "https://api.school.phase3.example.com/api"
  && r.j.data.sources.websiteUrl === "connector" && r.j.data.sources.publicApiBase === "mirror",
  "client-urls partial save + sources: " + JSON.stringify(r.j).slice(0, 240));
r = await call("GET", `/api/dev/clients/${C.id}/connector-routes`, { headers: T });
ok(r.j.data.connectorRoutes.routes.productList && r.j.data.connectorRoutes.websiteUrl === "https://www.school.phase3.example.com",
  "connector routes preserved by client-urls save");
r = await call("GET", `/api/license/public-config?clientKey=${C.clientId}`, { headers: ORIGIN });
ok(r.j.data.presetLines.find((l) => l.id === "visit-website").url
  === "https://www.school.phase3.example.com/admission", "public-config follows edited websiteUrl");
ok(r.j.data.clientUrls.websiteUrl === "https://www.school.phase3.example.com"
  && r.j.data.clientUrls.siteUrl === "https://www.school.phase3.example.com"
  && r.j.data.clientUrls.siteBaseUrl === "https://www.school.phase3.example.com"
  && r.j.data.clientUrls.backendBaseUrl === "https://api.school.phase3.example.com"
  && r.j.data.clientUrls.publicApiBase === "https://api.school.phase3.example.com/api"
  && r.j.data.clientUrls.apiBase === "https://api.school.phase3.example.com/api",
  "public-config clientUrls canonical + alias shape: " + JSON.stringify(r.j.data.clientUrls));

/* validation: scheme allowlist, credentials, private, mirror https-only;
   a refused save changes nothing (validate-before-write) */
for (const [body, label] of [
  [{ websiteUrl: "ftp://school.phase3.example.com" }, "ftp scheme refused"],
  [{ websiteUrl: "javascript:alert(1)" }, "javascript scheme refused"],
  [{ websiteUrl: "https://user:pass@school.phase3.example.com" }, "credentials refused"],
  [{ backendBaseUrl: "http://127.0.0.1:5000" }, "private backend refused"],
  [{ backendBaseUrl: "https://192.168.1.10" }, "private IP refused"],
  [{ publicApiBase: "http://api.school.phase3.example.com/api" }, "public API http refused (https only)"],
  [{ publicApiBase: "https://localhost/api" }, "public API localhost refused"],
  [{ websiteUrl: "https://ok.example.com", bogusField: "https://x.example.com" }, "unknown field refused"],
  [{}, "empty payload refused"],
]) {
  r = await call("PUT", `/api/dev/clients/${C.id}/client-urls`, { headers: T, body });
  ok(r.s === 400 && r.j.code === "CLIENT_URL_INVALID" && r.j.messageBn, label + ": " + JSON.stringify(r.j).slice(0, 160));
}
r = await call("GET", `/api/dev/clients/${C.id}/client-urls`, { headers: T });
ok(r.j.data.websiteUrl === "https://www.school.phase3.example.com", "refused saves changed nothing");

/* mirror registry and client-urls are the same storage, both ways */
r = await call("GET", `/api/dev/clients/${C.id}/settings-registry/sections/mirror`, { headers: T });
ok(r.j.data.entries.find((e) => e.key === "mirror_public_api_base").value
  === "https://api.school.phase3.example.com/api", "registry mirror base reflects client-urls save");
r = await call("PUT", `/api/dev/clients/${C.id}/settings-registry/sections/mirror`, { headers: T, body: {
  values: { mirror_public_api_base: "https://api2.school.phase3.example.com/api" } } });
ok(r.s === 200, "registry mirror save");
r = await call("GET", `/api/dev/clients/${C.id}/client-urls`, { headers: T });
ok(r.j.data.publicApiBase === "https://api2.school.phase3.example.com/api", "client-urls reflects registry save");
/* clear is explicit and does not resurrect the WebCraft mirror default */
r = await call("PUT", `/api/dev/clients/${C.id}/client-urls`, { headers: T, body: { publicApiBase: null } });
ok(r.s === 200 && r.j.data.publicApiBase === null && r.j.data.sources.publicApiBase === "mirror", "clear publicApiBase explicit");
r = await call("PUT", `/api/dev/clients/${C.id}/client-urls`, { headers: T, body: { publicApiBase: "https://api.school.phase3.example.com/api" } });
ok(r.s === 200, "restore publicApiBase");

/* preview: draft rows, per-row errors, unsaved URL override, no save */
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines/preview`, { headers: T, body: {
  lang: "bn",
  clientUrls: { websiteUrl: "https://draft.example.com" },
  presetLines: [
    { labelEn: "Fees", labelBn: "বেতন", action: "send-query", queryEn: "Fees?", queryBn: "বেতন কত?" },
    { labelEn: "Admission", labelBn: "ভর্তি", action: "open-link", url: "{websiteUrl}/admission" },
    { labelEn: "Call me", labelBn: "কল করুন", action: "lead", queryEn: "Call me", queryBn: "কল করুন" },
    { labelEn: "Bad", action: "open-link", url: "javascript:x" },
    { id: "fees", labelEn: "Fees again" },
  ],
} });
ok(r.s === 200 && r.j.data.valid === false && r.j.data.source === "draft" && r.j.data.simulated === true
  && r.j.data.sideEffects.messageSent === false && r.j.data.sideEffects.leadCreated === false
  && r.j.data.sideEffects.networkChecked === false, "preview envelope + simulation boundary");
ok(r.j.data.lines[0].tap.type === "send-query" && r.j.data.lines[0].tap.message === "বেতন কত?", "preview bn send-query tap");
ok(r.j.data.lines[1].tap.url === "https://draft.example.com/admission" && r.j.data.lines[1].tap.target === "_blank",
  "preview open-link uses unsaved URL override");
ok(r.j.data.lines[2].tap.chatAction.type === "lead" && r.j.data.lines[2].tap.chatAction.presetId === "call-me", "preview lead tap");
ok(r.j.data.lines[3].valid === false && r.j.data.lines[3].errors[0].code === "PRESET_LINE_URL_INVALID"
  && r.j.data.lines[3].errors[0].messageBn, "preview bad row classified, others still previewed");
ok(r.j.data.lines[4].valid === false && r.j.data.lines[4].errors[0].code === "PRESET_LINE_DUPLICATE_ID", "preview duplicate id row");
r = await call("GET", `/api/dev/clients/${C.id}/client-urls`, { headers: T });
ok(r.j.data.websiteUrl === "https://www.school.phase3.example.com", "preview override was not saved");
r = await call("GET", `/api/dev/clients/${C.id}/preset-lines`, { headers: T });
ok(r.j.data.source === "default", "preview draft was not saved");

/* tap-test: saved id + draft object + missing id */
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines/tap-test`, { headers: T, body: { presetId: "visit-website" } });
ok(r.s === 200 && r.j.data.tap.url === "https://www.school.phase3.example.com/admission"
  && r.j.data.line.id === "visit-website", "tap-test saved preset");
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines/tap-test`, { headers: T, body: {
  presetLine: { labelEn: "Call office", action: "open-link", url: "tel:+8801712345678" } } });
ok(r.s === 200 && r.j.data.tap.url === "tel:+8801712345678", "tap-test draft tel link");
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines/tap-test`, { headers: T, body: { presetId: "nope" } });
ok(r.s === 404 && r.j.code === "PRESET_LINE_NOT_FOUND" && r.j.messageBn, "tap-test missing preset classified");

/* lead-capture off warning in preview */
r = await call("PUT", `/api/dev/clients/${C.id}/settings-registry`, { headers: T, body: {
  values: { chatbot_lead_capture_enabled: false } } });
ok(r.s === 200, "lead capture off: " + JSON.stringify(r.j).slice(0, 160));
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines/preview`, { headers: T, body: {} });
ok(r.j.data.source === "saved" && r.j.data.lines.some((l) => l.warnings.some((w) => w.code === "LEAD_CAPTURE_DISABLED")),
  "preview warns lead capture off");
await call("PUT", `/api/dev/clients/${C.id}/settings-registry`, { headers: T, body: {
  values: { chatbot_lead_capture_enabled: true } } });

/* registry URL scheme allowlist (credentials refused) */
r = await call("PUT", `/api/dev/clients/${C.id}/settings-registry`, { headers: T, body: {
  values: { chatbot_backend_url: "https://user:pass@chat.example.com" } } });
ok(r.s === 400 && r.j.code === "SETTINGS_VALUE_INVALID", "registry backend url credentials refused");

/* portal: staff edits own URLs + previews; viewer previews, cannot edit */
for (const [username, role] of [["phase3-staff", "staff"], ["phase3-viewer", "viewer"]]) {
  r = await call("POST", `/api/dev/clients/${C.id}/portal-users`, { headers: T, body: {
    username, name: username, role, defaultPassword: "Staff@2026x" } });
  ok(r.s === 201, "portal " + role + " created");
  r = await call("POST", "/api/portal/login", { body: { username, password: "Staff@2026x" } });
  let PT = { authorization: "Bearer " + r.j.data.token };
  await call("POST", "/api/portal/change-password", { headers: PT, body: { currentPassword: "Staff@2026x", newPassword: "NewPass@2026x" } });
  r = await call("POST", "/api/portal/login", { body: { username, password: "NewPass@2026x" } });
  PT = { authorization: "Bearer " + r.j.data.token };
  r = await call("GET", "/api/portal/client-urls", { headers: PT });
  ok(r.s === 200 && r.j.data.clientKey === C.clientId, "portal " + role + " reads own client-urls");
  r = await call("POST", "/api/portal/preset-lines/tap-test", { headers: PT, body: { presetId: "fees" } });
  ok(r.s === 200 && r.j.data.tap.type === "send-query", "portal " + role + " tap-tests");
  r = await call("PUT", "/api/portal/client-urls", { headers: PT, body: { websiteUrl: "https://portal.school.phase3.example.com" } });
  if (role === "staff") ok(r.s === 200 && r.j.data.websiteUrl === "https://portal.school.phase3.example.com", "portal staff edits client-urls");
  else ok(r.s === 403, "portal viewer cannot edit client-urls: " + r.s);
}
ok(stores.auditLog.some((a) => a.action === "client-urls.update" && a.clientKey === C.clientId), "client-urls changes audited");
ok(!stores.lead.length, "preview/tap-test created no leads");

server.close();
console.log(`phase3-presets-urls: ${n} checks passed`);
