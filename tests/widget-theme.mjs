// Widget theme contract (26 Dec 2026): icon/header/footer adopt the project
// theme colour automatically per client/settings/host. Public config carries
// theme {primary, accent} + primaryColor/accentColor; business-type defaults
// (school green/blue — never red/pink, WebCraft plum/pink); settings win over
// host site branding, host wins over the default, invalid colours rejected.
// Run AFTER `npx tsc && npm run build:widget`: node tests/widget-theme.mjs
import assert from "node:assert";
import fs from "node:fs";
import http from "node:http";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.equal(a, b, `${m}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); n++; };

/* ── mock host site (public site-settings branding) ── */
const site = http.createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url.startsWith("/site-settings")) {
    res.end(JSON.stringify({ success: true, data: {
      primary_color: "#0b7285", accent_color: "#fab005", contact_email: "host@example.com",
    } }));
  } else { res.statusCode = 404; res.end("{}"); }
}).listen(0, "127.0.0.1");
await new Promise((r) => site.on("listening", r));
const SITE = `http://127.0.0.1:${site.address().port}`;

Object.assign(process.env, {
  SHOP_API_BASE_URL: SITE, SETTINGS_CACHE_TTL_MS: "60000",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.CHATBOT_PRIMARY_COLOR;
delete process.env.CHATBOT_ACCENT_COLOR;

/* ── unit: resolver ── */
const T = await import("../dist/app/modules/Settings/theme.js");
eq(T.normaliseThemeColor("#ABC"), "#aabbcc", "short hex expands");
eq(T.normaliseThemeColor("166534"), "#166534", "bare hex accepted");
eq(T.normaliseThemeColor("red"), null, "named colour rejected");
eq(T.normaliseThemeColor("#166534; background:url(x)"), null, "CSS injection rejected");
eq(T.normaliseThemeColor(""), null, "blank rejected");
let th = T.resolveWidgetTheme({ businessType: "school" });
eq(th.primary, "#166534", "school primary green"); eq(th.accent, "#2563eb", "school accent blue");
eq(th.source, "business-default", "school default source");
ok(!["#dc0050", "#5c092f"].includes(th.primary) && !["#dc0050", "#5c092f"].includes(th.accent), "school not red/pink/plum");
th = T.resolveWidgetTheme({ businessType: "webcraft-agency" });
eq(th.primary, "#5c092f", "webcraft primary plum"); eq(th.accent, "#dc0050", "webcraft accent pink");
for (const bt of ["ecommerce", "apartment", "real-estate", "informative", "generic", "unknown-thing"]) {
  th = T.resolveWidgetTheme({ businessType: bt });
  ok(/^#[0-9a-f]{6}$/.test(th.primary) && /^#[0-9a-f]{6}$/.test(th.accent), `${bt} default pair`);
}
th = T.resolveWidgetTheme({ businessType: "school", hostPrimaryColor: "#0b7285", hostAccentColor: "#fab005" });
eq(th.primary, "#0b7285", "host primary beats default"); eq(th.accent, "#fab005", "host accent beats default");
eq(th.source, "host", "host source");
th = T.resolveWidgetTheme({ businessType: "school", primaryColor: "#7c3aed", accentColor: "#f59e0b",
  hostPrimaryColor: "#0b7285", hostAccentColor: "#fab005" });
eq(th.primary, "#7c3aed", "settings primary beats host"); eq(th.accent, "#f59e0b", "settings accent beats host");
eq(th.source, "settings", "settings source");
th = T.resolveWidgetTheme({ businessType: "school", primaryColor: "#7c3aed" });
eq(th.accentSource, "derived", "lone primary derives accent");
eq(th.accent, T.deriveAccent("#7c3aed"), "derived accent value");
th = T.resolveWidgetTheme({ businessType: "school", primaryColor: "not-a-colour", accentColor: "url(evil)" });
eq(th.primary, "#166534", "invalid settings colour falls to default");
eq(T.hostThemeFromSiteSettings({ theme_primary_color: "#111111", primary_color: "#222222" }).primary,
  "#111111", "host key precedence");
eq(T.hostThemeFromSiteSettings({ chatbot_primary_color: "#123456" }).primary, null,
  "chatbot_* keys are settings layer, not host layer");

/* ── integration: public config per client ── */
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && "in" in v) return v.in.includes(row[k]);
    return row[k] === v;
  });
  const find = (where) => rows.find((r) => match(r, where)) || null;
  return {
    findMany: async (a = {}) => rows.filter((r) => match(r, a.where)).map((r) => ({ ...r })),
    findFirst: async (a = {}) => { const r = find(a.where); return r ? { ...r } : null; },
    findUnique: async (a = {}) => { const r = find(a.where); return r ? { ...r } : null; },
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    update: async ({ where, data }) => { const row = find(where); Object.assign(row, data); return { ...row }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
    groupBy: async () => [],
    upsert: async ({ where, create, update }) => { const r = find(where); if (r) { Object.assign(r, update); return { ...r }; } const row = { id: name + "-" + seq++, ...create }; rows.push(row); return { ...row }; },
    deleteMany: async () => ({ count: 0 }),
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "ACTIVE", allowedDomains: [] });
prisma.portalUser = delegate("portalUser"); prisma.portalSession = delegate("portalSession");
prisma.auditLog = delegate("auditLog"); prisma.chatSession = delegate("chatSession");
prisma.chatMessage = delegate("chatMessage"); prisma.chatbotSetting = delegate("chatbotSetting");
prisma.$queryRaw = async () => [{ "?column?": 1 }];

const mkClient = (clientKey, businessType, extra = {}) => {
  stores.clientConfig.push({
    id: clientKey, clientKey, shopName: clientKey, businessType,
    licenceCommander: "admin-only", licenseStatus: "ACTIVE", validUntil: null,
    features: { chatbot: true }, allowedDomains: ["example.com"],
    config: { domain: "example.com", license: { managedBy: "manual" } },
    createdAt: new Date(), ...extra,
  });
};
mkClient("school-client-1", "school");
mkClient("webcraft-client-1", "webcraft");
mkClient("custom-client-1", "school", { config: { domain: "example.com",
  license: { managedBy: "manual" },
  settings: { chatbot_primary_color: "#7c3aed", chatbot_accent_color: "#f59e0b" } } });
mkClient("host-client-1", "school", { shopApiBaseUrl: SITE });

const appMod = await import("../dist/app.js");
const app = appMod.default?.default ?? appMod.default;
const server = http.createServer(app).listen(0, "127.0.0.1");
await new Promise((r) => server.on("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const pubCfg = async (key) => {
  const r = await fetch(`${BASE}/api/license/public-config?clientKey=${key}`,
    { headers: { origin: "https://example.com" } });
  return { s: r.status, j: await r.json() };
};

let r = await pubCfg("school-client-1");
eq(r.s, 200, "school public-config 200: " + JSON.stringify(r.j).slice(0, 200));
eq(r.j.data.theme.primary, "#166534", "school theme primary green (standalone: global host branding does not leak)");
eq(r.j.data.theme.accent, "#2563eb", "school theme accent blue");
eq(r.j.data.primaryColor, "#166534", "school primaryColor field");
eq(r.j.data.accentColor, "#2563eb", "school accentColor field");
eq(r.j.data.theme.source, "business-default", "school theme source");

r = await pubCfg("webcraft-client-1");
eq(r.j.data.theme.primary, "#5c092f", "webcraft theme plum");
eq(r.j.data.theme.accent, "#dc0050", "webcraft theme pink");

r = await pubCfg("custom-client-1");
eq(r.j.data.theme.primary, "#7c3aed", "per-client settings primary wins");
eq(r.j.data.theme.accent, "#f59e0b", "per-client settings accent wins");
eq(r.j.data.theme.source, "settings", "custom theme source settings");

r = await pubCfg("host-client-1");
eq(r.j.data.theme.primary, "#0b7285", "host site primary adopted");
eq(r.j.data.theme.accent, "#fab005", "host site accent adopted");
eq(r.j.data.theme.source, "host", "host theme source");

// /api/config carries the same theme contract
r = await fetch(`${BASE}/api/config?clientKey=school-client-1`).then(async (x) => ({ s: x.status, j: await x.json() }));
eq(r.j.data.theme.primary, "#166534", "/api/config school theme");
eq(r.j.data.accentColor, "#2563eb", "/api/config accentColor");

/* ── widget source/bundle guards ── */
const widget = fs.readFileSync(new URL("../widget/ChatWidget.tsx", import.meta.url), "utf8");
ok(!widget.includes("#dc0050") && !widget.includes("#5c092f"), "no fixed plum/pink left in widget");
ok(widget.includes("var(--cb-primary") && widget.includes("var(--cb-accent"), "CSS theme variables used");
ok(widget.includes("detectHostTheme") && widget.includes("theme-color"), "host page theme detection");
ok(widget.includes("data-chatbot-theme-primary") && widget.includes("cb-footer"), "theme attrs + themed footer");
ok(widget.includes("linear-gradient(135deg, ${effColor}, ${effAccent})"), "header primary->accent gradient");
const bundle = fs.readFileSync(new URL("../public/embed/widget.js", import.meta.url), "utf8");
ok(bundle.includes("cb-accent") && bundle.includes("data-chatbot-theme-primary"), "bundle carries theme vars");
eq(fs.readFileSync(new URL("../public/embed/widget.version", import.meta.url), "utf8").trim(), "6.6.0", "widget version 6.6.0");

server.close(); site.close();
console.log(`widget-theme: ${n} assertions pass`);
