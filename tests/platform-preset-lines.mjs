// Platform preset lines per business type (27 Dec 2026 fix).
// Bug: Platform settings held ONE global chatbot_preset_lines row —
// applying the School recommended set gave school chips to shop/agency
// widgets and the next type's apply overwrote it. Now platform defaults
// are per type (chatbot_preset_lines__<type>); a client's own saved set
// wins; a legacy global recommended set applies only to its own type.
// Run AFTER `npx tsc`: node tests/platform-preset-lines.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  SETTINGS_ENCRYPTION_KEY: "test-encryption-key-platform-presets",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.CHATBOT_PRESET_LINES;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

/* ── pure classification / resolution ── */
const P = await import("../dist/app/modules/Presets/preset-lines.js");
ok(P.platformPresetKey("school") === "chatbot_preset_lines__school"
  && P.presetTypeOfPlatformKey("chatbot_preset_lines__webcraft") === "webcraft"
  && P.presetTypeOfPlatformKey("chatbot_preset_lines") === null, "per-type keys");
const feSet = (type, marker) => [1, 2].map((i) => ({
  id: `${type}-${i}`, labelEn: `${marker} ${i}`, labelBn: marker, icon: "chat",
  action: "send-query", url: null, queryEn: `${marker} ${i}`, queryBn: marker,
  enabled: true, order: i,
}));
ok(P.classifyPresetSet(feSet("school", "S")) === "school"
  && P.classifyPresetSet(P.defaultPresetLines("ecommerce")) === "ecommerce"
  && P.classifyPresetSet([{ ...feSet("school", "S")[0], id: "custom-1" }]) === null,
  "classify frontend ids / backend defaults / custom");
let r0 = P.resolvePresetLinesForType({
  legacyPlatformStored: JSON.stringify(feSet("school", "LegacySchool")),
  businessType: "ecommerce" });
ok(r0.source === "default" && r0.presetLines[0].id === "products",
  "legacy school set does not leak to ecommerce");
r0 = P.resolvePresetLinesForType({
  legacyPlatformStored: JSON.stringify(feSet("school", "LegacySchool")),
  businessType: "school" });
ok(r0.source === "platform" && r0.presetLines[0].labelEn === "LegacySchool 1",
  "legacy school set applies to school");
r0 = P.resolvePresetLinesForType({
  clientStored: "[]", platformTypeStored: JSON.stringify(feSet("school", "P")),
  businessType: "school" });
ok(r0.source === "client" && r0.presetLines.length === 0,
  "client explicit [] wins over platform type set");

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
  const find = (where) => rows.find((row) => match(row, where)) || null;
  const decorate = (row, a = {}) => {
    const out = { ...row };
    if (a.include?.user) out.user = (stores.portalUser || []).find((u) => u.id === row.userId) || null;
    if (a.include?._count) out._count = { chunks: 0, messages: 0 };
    return out;
  };
  return {
    findMany: async (a = {}) => rows.filter((row) => match(row, a.where)).slice(0, a.take || 10000).map((row) => decorate(row, a)),
    findFirst: async (a = {}) => { const row = find(a.where); return row ? decorate(row, a) : null; },
    findUnique: async (a = {}) => { const row = find(a.where); return row ? decorate(row, a) : null; },
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    createMany: async ({ data }) => { for (const d of data) rows.push({ id: name + "-" + seq++, ...d }); return { count: data.length }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("nf " + name); Object.assign(row, data); return { ...row }; },
    updateMany: async ({ where, data }) => { let c = 0; for (const row of rows) if (match(row, where)) { Object.assign(row, data); c++; } return { count: c }; },
    delete: async ({ where }) => rows.splice(rows.findIndex((row) => match(row, where)), 1)[0],
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((row) => match(row, a.where)).length,
    groupBy: async () => [],
    upsert: async ({ where, create, update }) => { const row = find(where); if (row) { Object.assign(row, update); return { ...row }; } const created = { id: name + "-" + seq++, ...create }; rows.push(created); return { ...created }; },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "TRIAL", allowedDomains: [] });
prisma.portalUser = delegate("portalUser", { role: "viewer", status: "invited", mustChangePassword: false });
prisma.portalSession = delegate("portalSession"); prisma.auditLog = delegate("auditLog");
prisma.chatSession = delegate("chatSession"); prisma.chatMessage = delegate("chatMessage");
prisma.chatbotSetting = delegate("chatbotSetting");
prisma.knowledgeEntry = delegate("knowledgeEntry", { body: "", language: "auto", visibility: "public", status: "draft", metadata: {}, category: null, deletedAt: null });
prisma.knowledgeChunk = delegate("knowledgeChunk", {});
prisma.channelConfig = delegate("channelConfig", { config: {}, status: "CONNECTED", tokenEncrypted: null });
prisma.lead = delegate("lead", { status: "NEW" }); prisma.unansweredQuestion = delegate("unansweredQuestion");
prisma.$queryRaw = async () => [{ "?column?": 1 }];

const appMod = await import("../dist/app.js");
const app = appMod.default?.default ?? appMod.default;
const server = http.createServer(app).listen(0, "127.0.0.1");
await new Promise((res) => server.on("listening", res));
const BASE = `http://127.0.0.1:${server.address().port}`;
const call = async (method, path, { body, headers = {} } = {}) => {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await res.json(); } catch { /* none */ }
  return { s: res.status, j };
};
let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
ok(r.s === 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };

const clients = {};
for (const [name, bt, dom] of [
  ["Platform School", "school", "school.platform.example.com"],
  ["Platform Shop", "ecommerce", "shop.platform.example.com"],
  ["Platform Agency", "webcraft-agency", "agency.platform.example.com"],
]) {
  r = await call("POST", "/api/dev/clients", { headers: T, body: {
    name, businessType: bt, mode: "outsider", licenceKey: "wc-platform-key-123",
    domain: dom, features: { chatbot: true } } });
  ok(r.s === 201, `create ${bt} client`);
  clients[bt] = { ...r.j.data, dom };
}
const entry = (j, key) => j.data.entries.find((e) => e.key === key);
const widget = async (bt) => {
  const c = clients[bt];
  const res = await call("GET", `/api/license/public-config?clientKey=${c.clientId}`,
    { headers: { origin: `https://${c.dom}` } });
  return res.j.data;
};

/* platform registry exposes one entry per type, seeded defaults first */
r = await call("GET", "/api/dev/settings-registry", { headers: T });
for (const type of ["school", "ecommerce", "webcraft", "real-estate"])
  ok(entry(r.j, `chatbot_preset_lines__${type}`)?.businessType === type
    && entry(r.j, `chatbot_preset_lines__${type}`).source === "default"
    && entry(r.j, `chatbot_preset_lines__${type}`).value.length >= 5,
    `platform entry per type: ${type}`);

/* apply+save school, ecommerce and agency recommended sets at platform
 * (frontend-shaped ids, distinct markers) — all three must coexist */
for (const [type, marker] of [["school", "SchoolMark"], ["ecommerce", "ShopMark"], ["webcraft", "AgencyMark"]]) {
  r = await call("PUT", "/api/dev/settings-registry", { headers: T,
    body: { values: { [`chatbot_preset_lines__${type}`]: feSet(type, marker) } } });
  ok(r.s === 200, `platform save ${type}: ` + JSON.stringify(r.j).slice(0, 160));
}
r = await call("GET", "/api/dev/settings-registry", { headers: T });
ok(entry(r.j, "chatbot_preset_lines__school").value[0].labelEn === "SchoolMark 1"
  && entry(r.j, "chatbot_preset_lines__ecommerce").value[0].labelEn === "ShopMark 1"
  && entry(r.j, "chatbot_preset_lines__webcraft").value[0].labelEn === "AgencyMark 1"
  && entry(r.j, "chatbot_preset_lines__school").source === "platform",
  "platform per-type sets persist side by side");

/* widget config: each client gets ONLY its type's platform set */
let w = await widget("school");
ok(w.businessType === "school" && w.presetLinesSource === "platform"
  && w.presetLines[0].label === "SchoolMark 1", "school widget = school platform set");
w = await widget("ecommerce");
ok(w.presetLinesSource === "platform" && w.presetLines[0].label === "ShopMark 1",
  "ecommerce widget = shop platform set (no school leak)");
w = await widget("webcraft-agency");
ok(w.businessType === "webcraft" && w.presetLinesSource === "platform"
  && w.presetLines[0].label === "AgencyMark 1", "agency widget = webcraft platform set");

/* client registry (owner per-client + portal share this shape) shows
 * the inherited platform set with source=platform */
r = await call("GET", `/api/dev/clients/${clients.school.id}/settings-registry`, { headers: T });
ok(entry(r.j, "chatbot_preset_lines").source === "platform"
  && entry(r.j, "chatbot_preset_lines").businessType === "school"
  && entry(r.j, "chatbot_preset_lines").value[0].labelEn === "SchoolMark 1",
  "client settings show inherited platform set + source");

/* client's own save wins over platform, for that client only */
r = await call("PUT", `/api/dev/clients/${clients.school.id}/settings-registry`,
  { headers: T, body: { values: { chatbot_preset_lines: feSet("school", "OwnSchool") } } });
ok(r.s === 200, "client own save");
w = await widget("school");
ok(w.presetLinesSource === "client" && w.presetLines[0].label === "OwnSchool 1",
  "own set wins on widget");
w = await widget("ecommerce");
ok(w.presetLines[0].label === "ShopMark 1", "other type untouched by client save");

/* client portal: sees inherited platform set, own save overrides it */
r = await call("POST", `/api/dev/clients/${clients.ecommerce.id}/portal-users`,
  { headers: T, body: { username: "preset-staff", name: "Staff",
    role: "staff", defaultPassword: "Staff@2026x" } });
ok(r.s === 201, "portal staff created: " + JSON.stringify(r.j).slice(0,200));
r = await call("POST", "/api/portal/login",
  { body: { username: "preset-staff", password: "Staff@2026x" } });
ok(r.s === 200, "portal login: " + JSON.stringify(r.j).slice(0,200));
let PT = { authorization: "Bearer " + r.j.data.token };
r = await call("POST", "/api/portal/change-password", { headers: PT,
  body: { currentPassword: "Staff@2026x", newPassword: "NewPass@2026x" } });
ok(r.s === 200, "portal change password: " + JSON.stringify(r.j).slice(0,200));
r = await call("POST", "/api/portal/login",
  { body: { username: "preset-staff", password: "NewPass@2026x" } });
ok(r.s === 200, "portal re-login: " + JSON.stringify(r.j).slice(0,200));
PT = { authorization: "Bearer " + r.j.data.token };
r = await call("GET", "/api/portal/settings-registry", { headers: PT });
ok(entry(r.j, "chatbot_preset_lines").source === "platform"
  && entry(r.j, "chatbot_preset_lines").value[0].labelEn === "ShopMark 1",
  "portal shows inherited platform set");
r = await call("PUT", "/api/portal/settings-registry", { headers: PT,
  body: { values: { chatbot_preset_lines: feSet("ecommerce", "PortalShop") } } });
ok(r.s === 200, "portal own preset save: " + JSON.stringify(r.j).slice(0, 160));
w = await widget("ecommerce");
ok(w.presetLinesSource === "client" && w.presetLines[0].label === "PortalShop 1",
  "portal own set wins on widget over platform");
/* restore shop to platform inheritance for the checks below */
r = await call("POST", "/api/portal/settings-registry/sections/appearance/reset",
  { headers: PT, body: {} });
ok(r.s === 200, "portal appearance reset");
w = await widget("ecommerce");
ok(w.presetLinesSource === "platform" && w.presetLines[0].label === "ShopMark 1",
  "portal reset returns to platform type set");

/* legacy platform save (older dashboard, single global key) with a
 * recognisable school set redirects to the school type only */
r = await call("PUT", "/api/dev/settings-registry", { headers: T,
  body: { values: { chatbot_preset_lines: feSet("school", "LegacyRedirect") } } });
ok(r.s === 200, "legacy platform save accepted");
ok(stores.chatbotSetting.some((x) => x.clientKey === "platform"
    && x.key === "chatbot_preset_lines__school"
    && String(x.value).includes("LegacyRedirect"))
  && !stores.chatbotSetting.some((x) => x.clientKey === "platform"
    && x.key === "chatbot_preset_lines" && String(x.value).includes("LegacyRedirect")),
  "legacy school set stored per-type, not global");
w = await widget("ecommerce");
ok(w.presetLines[0].label === "ShopMark 1", "legacy redirect does not leak to shop");

/* explicit [] for a type = no quick messages for that type */
r = await call("PUT", "/api/dev/settings-registry", { headers: T,
  body: { values: { chatbot_preset_lines__ecommerce: [] } } });
ok(r.s === 200, "platform explicit [] save");
w = await widget("ecommerce");
ok(w.presetLinesSource === "platform" && w.presetLines.length === 0,
  "explicit [] respected on widget");

/* reset platform appearance clears per-type + legacy -> seeded defaults */
r = await call("POST", "/api/dev/settings-registry/sections/appearance/reset",
  { headers: T, body: {} });
ok(r.s === 200 && r.j.data.resetKeys.includes("chatbot_preset_lines__school")
  && r.j.data.resetKeys.includes("chatbot_preset_lines__ecommerce"),
  "platform appearance reset clears per-type preset rows");
w = await widget("ecommerce");
ok(w.presetLinesSource === "default" && w.presetLines[0].id === "products",
  "after reset ecommerce back to seeded defaults");
w = await widget("school");
ok(w.presetLinesSource === "client" && w.presetLines[0].label === "OwnSchool 1",
  "platform reset never touches a client's own set");

server.close();
console.log(`platform-preset-lines: ${n} checks passed`);
