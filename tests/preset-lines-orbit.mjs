// Orbit launcher + preset lines (17 Dec 2026): businessType defaults,
// validation, owner/portal CRUD/reorder/enable/reset, settings-master,
// Appearance section + BN/search metadata, public widget config, chat
// lead action, widget build orbit classes.
// Run AFTER `npx tsc` + `npm run build:widget`: node tests/preset-lines-orbit.mjs
import assert from "node:assert";
import fs from "node:fs";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-preset-orbit",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.CHATBOT_PRESET_LINES;

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

/* ── pure preset logic ── */
const P = await import("../dist/app/modules/Presets/preset-lines.js");
for (const [bt, first] of [["ecommerce", "products"], ["informative", "services"], ["school", "admission"],
  ["apartment", "dues"], ["generic", "help"], ["shop", "products"], ["platform", "services"],
  ["Elite Store", "products"], ["", "help"], [null, "help"], ["unknown-thing", "help"]]) {
  const d = P.defaultPresetLines(bt);
  // Phase 3: every set has send-query + open-link (placeholder url) + lead.
  ok(d[0].id === first && d.every((l) => l.labelEn && l.labelBn && l.queryEn && l.queryBn && l.enabled
      && (l.action === "open-link" ? !!l.url : l.url === null))
    && ["send-query", "open-link", "lead"].every((a) => d.some((l) => l.action === a)),
    `defaults ${bt || "(blank)"} -> ${first}`);
  ok(d.every((l, i) => l.order === (i + 1) * 10), `defaults order ${bt}`);
}
ok(P.defaultPresetLines("school").some((l) => l.action === "lead"), "school defaults include lead");
const throwsCode = (fn, code, m) => {
  try { fn(); } catch (e) { ok(e.code === code && e.messageBn && e.status === 400, m + ": " + e.code + " " + e.message); return; }
  assert.fail(m + " did not throw");
};
throwsCode(() => P.validatePresetLines(Array.from({ length: 13 }, (_, i) => ({ labelEn: "L" + i }))), "PRESET_LINES_TOO_MANY", "max 12");
throwsCode(() => P.validatePresetLines([{ id: "a-one", labelEn: "One" }, { id: "a-one", labelEn: "Two" }]), "PRESET_LINE_DUPLICATE_ID", "duplicate id");
throwsCode(() => P.validatePresetLines([{ labelEn: "X", action: "open-link", url: "javascript:alert(1)" }]), "PRESET_LINE_URL_INVALID", "javascript url refused");
throwsCode(() => P.validatePresetLines([{ labelEn: "X", action: "open-link", url: "//evil.example.com" }]), "PRESET_LINE_URL_INVALID", "protocol-relative refused");
throwsCode(() => P.validatePresetLines([{ labelEn: "X", action: "open-link" }]), "PRESET_LINE_URL_INVALID", "open-link needs url");
throwsCode(() => P.validatePresetLines([{ labelEn: "X", icon: "rocket" }]), "PRESET_LINES_INVALID", "icon allowlist");
throwsCode(() => P.validatePresetLines([{ labelEn: "x".repeat(61) }]), "PRESET_LINES_INVALID", "label length");
throwsCode(() => P.validatePresetLines([{ labelEn: "X", queryEn: "x".repeat(301) }]), "PRESET_LINES_INVALID", "query length");
throwsCode(() => P.validatePresetLines([{ labelEn: "X", action: "teleport" }]), "PRESET_LINES_INVALID", "action allowlist");
throwsCode(() => P.validatePresetLines("not json"), "PRESET_LINES_INVALID", "bad json");
const aliased = P.validatePresetLines([{ label: "Offers", labelBn: "অফার", message: "What offers?", icon: "tag", action: "query" },
  { labelEn: "Site", action: "link", href: "/offers", enabled: false, order: 5 }]);
ok(aliased[0].id === "site" && aliased[0].action === "open-link" && aliased[0].url === "/offers" && aliased[0].enabled === false, "aliases + sort by order");
ok(aliased[1].queryEn === "What offers?" && aliased[1].labelBn === "অফার", "alias query/labelBn");
ok(P.parseStoredPresetLines("") === null && P.parseStoredPresetLines("[]").length === 0, "unset vs explicit empty");
ok(P.resolvePresetLines({ stored: "[]", businessType: "school" }).presetLines.length === 0, "explicit empty respected");
ok(P.publicPresetLines(P.defaultPresetLines("ecommerce"), "bn")[0].label === "পণ্য দেখান", "public bn label");

/* ── widget build orbit ── */
const widgetJs = fs.readFileSync(new URL("../public/embed/widget.js", import.meta.url), "utf8");
const widgetSrc = fs.readFileSync(new URL("../widget/ChatWidget.tsx", import.meta.url), "utf8");
for (const cls of ["cb-orbit", "cb-orbit-ring", "cb-orbit-disc", "cb-orbit-core", "cb-orbit-badge",
  "cb-orbit--typing", "cb-orbit--unread", "cb-preset", "cb-preset-row"])
  ok(widgetJs.includes(cls), "widget build contains " + cls);
ok(widgetSrc.includes("prefers-reduced-motion") && widgetSrc.includes("env(safe-area-inset-bottom"), "reduced-motion + safe-area in source");
ok(widgetSrc.includes("var(--cb-primary") && widgetSrc.includes("var(--cb-accent") && !widgetSrc.includes("#5c092f") && !widgetSrc.includes("#dc0050"), "orbit adopts project theme colours (no fixed plum/pink)");
ok(fs.readFileSync(new URL("../public/embed/widget.version", import.meta.url), "utf8").trim() === "6.5.0", "widget version file 6.5.0");
ok(fs.readFileSync(new URL("../public/home.html", import.meta.url), "utf8").includes("cb-orbit-ring"), "home static orbit preview");
/* UI corrections (26 Dec 2026): project-wise quick messages (WebCraft
   mirror set, never generic e-commerce), chip prev/next on large,
   WhatsApp-style voice bar + honest unsupported, tiny footer switch. */
ok(P.defaultPresetLines("webcraft").map((l) => l.id).join(",")
  === "products,pricing,chatbot-demo,school,apartment,contact,callback",
  "webcraft mirror preset set ids");
const licenseSrc = fs.readFileSync(new URL("../src/app/modules/License/license.controller.ts", import.meta.url), "utf8");
ok(licenseSrc.includes("quickReplies: presetQuick,")
  && !licenseSrc.includes("quickRepliesFor(lang)"),
  "public-config quick replies project-wise, no generic fallback");
for (const token of ["cb-scrollnav", "cb-recbar", "cb-recdot", "cb-recwave",
  "cb-langswitch", "Voice input is not supported in this browser"])
  ok(widgetSrc.includes(token) && widgetJs.includes(token), "widget UI token " + token);
ok(widgetSrc.includes("cancelVoice") && widgetSrc.includes("finishVoice"),
  "widget voice cancel + stop-and-send handlers");
ok(widgetSrc.includes("@media (min-width: 768px)") && widgetSrc.includes(".cb-scrollnav { display: none; }"),
  "chip prev/next large-device only");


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

/* create ecommerce client: defaults in create response + GET + public config */
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Preset Shop", businessType: "ecommerce", mode: "outsider", licenceKey: "wc-preset-key-123",
  domain: "shop.preset.example.com", features: { chatbot: true },
} });
ok(r.s === 201, "create client: " + JSON.stringify(r.j).slice(0, 200));
const C = r.j.data;
ok(Array.isArray(C.presetLines) && C.presetLines[0].id === "products", "create returns ecommerce preset defaults");
r = await call("GET", `/api/dev/clients/${C.id}/preset-lines`, { headers: T });
ok(r.s === 200 && r.j.data.source === "default" && r.j.data.isSet === false && r.j.data.businessType === "ecommerce"
  && r.j.data.max === 12 && r.j.data.icons.includes("truck") && r.j.data.actions.includes("lead"), "owner GET defaults view");
ok(r.j.data.defaults.length === r.j.data.presetLines.length, "defaults echoed for editor reset");
const ORIGIN = { origin: "https://shop.preset.example.com" };
r = await call("GET", `/api/license/public-config?clientKey=${C.clientId}&lang=bn`, { headers: ORIGIN });
ok(r.j.data.presetLines?.[0]?.label === "পণ্য দেখান" && r.j.data.presetLines[0].labelEn === "Show me products"
  && r.j.data.presetLinesSource === "default" && r.j.data.businessType === "ecommerce", "public config bn presets");
ok(r.j.data.quickReplies[0] === "পণ্য দেখান" && r.j.data.quickRepliesEn[0] === "Show me products", "quickReplies derived from presets");

/* CRUD: add / edit+disable / reorder / delete */
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines`, { headers: T, body: {
  labelEn: "Flash sale", labelBn: "ফ্ল্যাশ সেল", icon: "tag", action: "open-link", url: "https://shop.preset.example.com/sale",
} });
ok(r.s === 201 && r.j.data.source === "client" && r.j.data.presetLines.at(-1).id === "flash-sale", "add preset: " + JSON.stringify(r.j).slice(0, 200));
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines`, { headers: T, body: { id: "flash-sale", labelEn: "Dupe" } });
ok(r.s === 400 && r.j.code === "PRESET_LINE_DUPLICATE_ID" && r.j.messageBn, "add duplicate classified BN/EN");
r = await call("PATCH", `/api/dev/clients/${C.id}/preset-lines/flash-sale`, { headers: T, body: { enabled: false, labelEn: "Sale ends soon" } });
ok(r.s === 200 && r.j.data.presetLines.find((l) => l.id === "flash-sale").enabled === false, "edit + disable");
r = await call("GET", `/api/license/public-config?clientKey=${C.clientId}`, { headers: ORIGIN });
ok(!r.j.data.presetLines.some((l) => l.id === "flash-sale") && r.j.data.presetLinesSource === "client", "disabled preset hidden publicly");
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines/reorder`, { headers: T, body: { ids: ["callback", "products"] } });
ok(r.s === 200 && r.j.data.presetLines[0].id === "callback" && r.j.data.presetLines[1].id === "products"
  && r.j.data.presetLines[0].order === 10, "reorder");
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines/reorder`, { headers: T, body: { ids: ["nope"] } });
ok(r.s === 404 && r.j.code === "PRESET_LINE_NOT_FOUND", "reorder unknown classified");
r = await call("DELETE", `/api/dev/clients/${C.id}/preset-lines/flash-sale`, { headers: T });
ok(r.s === 200 && !r.j.data.presetLines.some((l) => l.id === "flash-sale"), "delete preset");
r = await call("DELETE", `/api/dev/clients/${C.id}/preset-lines/flash-sale`, { headers: T });
ok(r.s === 404 && r.j.code === "PRESET_LINE_NOT_FOUND" && r.j.messageBn, "delete missing classified");
r = await call("PUT", `/api/dev/clients/${C.id}/preset-lines`, { headers: T, body: { presetLines: [{ labelEn: "Bad", action: "open-link", url: "data:text/html,x" }] } });
ok(r.s === 400 && r.j.code === "PRESET_LINE_URL_INVALID" && r.j.messageBn, "replace url safety BN/EN");

/* explicit empty + reset */
r = await call("PUT", `/api/dev/clients/${C.id}/preset-lines`, { headers: T, body: { presetLines: [] } });
ok(r.s === 200 && r.j.data.presetLines.length === 0 && r.j.data.isSet === true, "replace with explicit empty");
r = await call("GET", `/api/license/public-config?clientKey=${C.clientId}`, { headers: ORIGIN });
ok(r.j.data.presetLines.length === 0 && r.j.data.quickReplies.length === 0, "empty presets -> no quick replies (project-wise, no generic e-commerce fallback)");
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines/reset`, { headers: T, body: { businessType: "school" } });
ok(r.s === 200 && r.j.data.presetLines[0].id === "admission", "reset to school defaults");
r = await call("POST", `/api/dev/clients/${C.id}/preset-lines/reset`, { headers: T, body: {} });
ok(r.s === 200 && r.j.data.presetLines[0].id === "products", "reset to own businessType defaults");
ok(stores.auditLog.some((a) => a.action === "preset-lines.reset" && a.clientKey === C.clientId), "preset changes audited");

/* registry Appearance section + BN/search metadata + section save/reset */
r = await call("GET", `/api/dev/clients/${C.id}/settings-registry/sections/appearance`, { headers: T });
const presetEntry = r.j.data.entries.find((e) => e.key === "chatbot_preset_lines");
ok(r.s === 200 && presetEntry && presetEntry.section === "appearance" && presetEntry.type === "json"
  && Array.isArray(presetEntry.value) && presetEntry.labelBn.includes("প্রিসেট")
  && presetEntry.searchText.includes("preset") && presetEntry.searchText.includes("প্রিসেট"), "appearance preset entry + BN/search");
ok(r.j.data.section.labelBn && r.j.data.section.descriptionBn, "section BN metadata");
r = await call("GET", `/api/dev/clients/${C.id}/settings-registry`, { headers: T });
ok(r.j.data.sections.find((s) => s.id === "appearance").keys.includes("chatbot_preset_lines")
  && r.j.data.sections.every((s) => s.labelBn && s.searchText), "registry sections BN/search + preset key listed");
r = await call("PUT", `/api/dev/clients/${C.id}/settings-registry/sections/appearance`, { headers: T, body: {
  values: { chatbot_preset_lines: [{ labelEn: "Only one", labelBn: "একটাই", icon: "star" }] },
} });
ok(r.s === 200 && r.j.data.entries.find((e) => e.key === "chatbot_preset_lines").value[0].labelEn === "Only one", "section save presets");
r = await call("POST", `/api/dev/clients/${C.id}/settings-registry/sections/appearance/reset`, { headers: T, body: {} });
ok(r.s === 200 && r.j.data.resetKeys.includes("chatbot_preset_lines"), "section reset clears presets");
r = await call("GET", `/api/dev/clients/${C.id}/preset-lines`, { headers: T });
ok(r.j.data.source === "default" && r.j.data.presetLines[0].id === "products", "after reset defaults return");

/* portal CRUD (own client) */
r = await call("POST", `/api/dev/clients/${C.id}/portal-users`, { headers: T, body: {
  username: "preset-staff", name: "Staff", role: "staff", defaultPassword: "Staff@2026x",
} });
ok(r.s === 201, "portal staff created: " + JSON.stringify(r.j).slice(0, 160));
r = await call("POST", "/api/portal/login", { body: { username: "preset-staff", password: "Staff@2026x" } });
ok(r.s === 200 && r.j.data.mustChangePassword === true, "portal login must-change");
let PT = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/portal/change-password", { headers: PT, body: { currentPassword: "Staff@2026x", newPassword: "NewPass@2026x" } });
ok(r.s === 200, "portal change password: " + JSON.stringify(r.j));
r = await call("POST", "/api/portal/login", { body: { username: "preset-staff", password: "NewPass@2026x" } });
PT = { authorization: "Bearer " + r.j.data.token };
r = await call("GET", "/api/portal/preset-lines", { headers: PT });
ok(r.s === 200 && r.j.data.clientKey === C.clientId && r.j.data.presetLines.length > 0, "portal GET own presets");
r = await call("PUT", "/api/portal/preset-lines", { headers: PT, body: { presetLines: [
  { labelEn: "Portal line", labelBn: "পোর্টাল লাইন", icon: "chat" },
  { labelEn: "Call me", labelBn: "কল করুন", icon: "phone", action: "lead", queryEn: "Please call me", queryBn: "আমাকে কল করুন" },
] } });
ok(r.s === 200 && r.j.data.presetLines.length === 2, "portal replace presets");
r = await call("GET", `/api/license/public-config?clientKey=${C.clientId}&lang=en`, { headers: ORIGIN });
ok(r.j.data.presetLines[0].label === "Portal line" && r.j.data.presetLines[1].action === "lead", "portal presets public");

/* chat lead action -> pending ask -> lead saved */
const CH = { ...ORIGIN, "x-chatbot-client-key": C.clientId };
r = await call("POST", "/api/chat/message", { headers: CH, body: {
  message: "Please call me", sessionId: "preset-lead-1", action: { type: "lead", presetId: "call-me" },
} });
ok(r.s === 200 && /name and phone/.test(r.j.data.reply), "lead preset asks contact: " + JSON.stringify(r.j).slice(0, 220));
r = await call("POST", "/api/chat/message", { headers: CH, body: {
  message: "Rahim 01712345678", sessionId: "preset-lead-1",
} });
ok(r.s === 200 && /saved/i.test(r.j.data.reply), "lead details saved reply");
ok(stores.lead.some((l) => l.clientKey === C.clientId && String(l.phone).includes("01712345678")
  && String(l.source).includes("preset")), "lead row with preset source");

/* settings-master: site client presets read-only */
const row = stores.clientConfig.find((x) => x.clientKey === C.clientId);
row.config = { ...row.config, settingsMaster: "site" };
r = await call("PUT", `/api/dev/clients/${C.id}/preset-lines`, { headers: T, body: { presetLines: [{ labelEn: "Nope" }] } });
ok(r.s === 403 && r.j.code === "SETTINGS_SITE_MASTER" && r.j.messageBn, "site-master preset save refused: " + JSON.stringify(r.j).slice(0, 200));
r = await call("GET", `/api/dev/clients/${C.id}/preset-lines`, { headers: T });
ok(r.j.data.editable === false && r.j.data.lockedReason, "site-master preset view locked");
row.config = { ...row.config, settingsMaster: "standalone" };

/* wizard presetLines validated before create */
const before = stores.clientConfig.length;
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Bad Preset School", businessType: "school", mode: "outsider", licenceKey: "wc-school-key-123",
  domain: "school.preset.example.com", features: { chatbot: true },
  presetLines: [{ labelEn: "X", action: "open-link", url: "javascript:x" }],
} });
ok(r.s === 400 && r.j.code === "PRESET_LINE_URL_INVALID" && stores.clientConfig.length === before, "wizard bad presets refused pre-create");
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Preset School", businessType: "school", mode: "outsider", licenceKey: "wc-school-key-123",
  domain: "school.preset.example.com", features: { chatbot: true },
} });
ok(r.s === 201 && r.j.data.presetLines[0].id === "admission", "school wizard defaults");
r = await call("GET", `/api/license/public-config?clientKey=${r.j.data.clientId}`, { headers: { origin: "https://school.preset.example.com" } });
ok(r.j.data.businessType === "school" && r.j.data.presetLines.some((l) => l.id === "fees"), "school public presets");

server.close();
console.log(`preset-lines-orbit: ${n} checks passed`);
