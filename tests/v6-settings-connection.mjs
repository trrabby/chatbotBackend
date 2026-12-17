import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  WEBCRAFT_LICENSE_KEY: "shared-key", PORTAL_SSO_SECRET: "sso-secret",
  CHATBOT_ADMIN_KEY: "adminkey", DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123",
  LICENSE_MODE: "enforce",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;

// ── mock WebCraft site ──
let patched = null;
const shop = http.createServer((req, res) => {
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  if (req.url === "/api/site-settings") return send(200, { success: true, data: { chatbot_title: "Site Title", chatbot_show: true } });
  if (req.url === "/api/auth/me") {
    const tok = req.headers.authorization || "";
    if (tok === "site-admin-token") return send(200, { success: true, data: { id: 1, email: "admin@site.test", role: "SUPER_ADMIN", accountInfo: { displayName: "Site Admin" } } });
    if (tok === "site-customer-token") return send(200, { success: true, data: { id: 2, email: "cust@site.test", role: "CUSTOMER", accountInfo: {} } });
    return send(401, { success: false, message: "unauthorized" });
  }
  if (req.url === "/api/site-settings/admin" && req.method === "PATCH") {
    let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => { patched = body; send(200, { success: true, data: { ok: true } }); });
    return;
  }
  return send(404, { success: false });
});
await new Promise((r) => shop.listen(0, "127.0.0.1", r));
const SHOP = `http://127.0.0.1:${shop.address().port}/api`;

// ── in-memory prisma (same pattern as v6-platform) ──
const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function matchVal(v, cond) {
  if (cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
    if ("in" in cond) return cond.in.includes(v);
    return true;
  }
  return v === cond;
}
function matches(row, where = {}) {
  for (const [k, cond] of Object.entries(where)) {
    if (k === "OR") { if (!cond.some((w) => matches(row, w))) return false; continue; }
    if (k.includes("_") && cond && typeof cond === "object") { for (const [fk, fv] of Object.entries(cond)) if (row[fk] !== fv) return false; continue; }
    if (!matchVal(row[k], cond)) return false;
  }
  return true;
}
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const find = (where) => rows.find((r) => matches(r, where)) || null;
  const withInclude = (row, args = {}) => { if (!row) return null; const out = { ...row };
    if (args.include?.user) out.user = stores.portalUser.find((u) => u.id === row.userId) || null; return out; };
  return {
    findMany: async (a = {}) => rows.filter((x) => matches(x, a.where)).map((x) => ({ ...x })),
    findFirst: async (a = {}) => withInclude(find(a.where), a),
    findUnique: async (a = {}) => withInclude(find(a.where), a),
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("not found " + name); Object.assign(row, data, { updatedAt: new Date() }); return { ...row }; },
    updateMany: async ({ where, data }) => { let n = 0; for (const r of rows) if (matches(r, where)) { Object.assign(r, data); n++; } return { count: n }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => matches(r, where)); return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => matches(r, a.where)).length,
    upsert: async ({ where, create, update }) => { const row = find(where); if (row) { Object.assign(row, update); return { ...row }; } const r = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...create }; rows.push(r); return { ...r }; },
  };
}
for (const n of ["clientConfig", "portalUser", "portalSession", "ssoNonce", "knowledgeEntry", "knowledgeChunk", "channelConfig", "auditLog", "chatbotSetting", "lead", "chatSession", "chatMessage", "unansweredQuestion"])
  prisma[n] = delegate(n, n === "clientConfig" ? { features: {}, config: {}, licenseStatus: "TRIAL", allowedDomains: [], connector: {} } : n === "chatbotSetting" ? { clientKey: "default" } : {});
prisma.$queryRaw = async () => [{ ok: 1 }];

const appMod = await import("../dist/app.js"); const app = appMod.default?.default || appMod.default;
const srv = app.listen(0, "127.0.0.1"); await new Promise((r) => srv.on("listening", r));
const BASE = `http://127.0.0.1:${srv.address().port}`;
const req = async (method, path, body, headers = {}) => {
  const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, j };
};
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };
const W = { authorization: "Bearer shared-key" };
const AK = { "x-chatbot-admin-key": "adminkey" };

// pure classification
const conn = await import("../dist/app/modules/Settings/settings.connection.js");
ok(conn.classifySettingsClient({ shopApiBaseUrl: SHOP, config: {} }, "c1").master === "site", "classify shopApiBaseUrl = site");
ok(conn.classifySettingsClient({ webcraftProjectId: "p1", config: { license: { managedBy: "webcraft" } } }, "c2").master === "standalone", "classify webcraftProjectId alone = standalone (no site)");
ok(conn.classifySettingsClient({ connector: { type: "webcraft-app", baseUrl: SHOP }, config: {} }, "c3").master === "site", "classify webcraft-app connector = site");
ok(conn.classifySettingsClient({ connector: { type: "knowledge-only" }, config: {} }, "c4").master === "standalone", "classify knowledge-only = standalone");
ok(conn.classifySettingsClient({ shopApiBaseUrl: SHOP, config: { settingsMaster: "standalone" } }, "c5").master === "standalone", "operator override standalone wins");
ok(conn.classifySettingsClient({ config: { settingsMaster: "site" } }, "c6").master === "site", "operator override site wins");

// provision site client + standalone client, portal owners
let r = await req("POST", "/api/platform/provision", { clientKey: "site-client-1", webcraftProjectId: "proj-site", shopName: "Site Shop", shopApiBaseUrl: SHOP, ownerEmail: "owner@site.test", licence: { status: "ACTIVE", chatbot: true } }, W);
ok(r.status === 201, "provision site client " + JSON.stringify(r.j).slice(0, 160));
const siteInvite = r.j.data.owner.inviteToken;
r = await req("POST", "/api/platform/provision", { clientKey: "solo-client-1", webcraftProjectId: "proj-solo", shopName: "Solo", ownerEmail: "owner@solo.test", licence: { status: "ACTIVE", chatbot: true } }, W);
const soloInvite = r.j.data.owner.inviteToken;
r = await req("POST", "/api/portal/invite/accept", { token: siteInvite, password: "password123" });
const SITE = { authorization: "Bearer " + r.j.data.token };
r = await req("POST", "/api/portal/invite/accept", { token: soloInvite, password: "password123" });
const SOLO = { authorization: "Bearer " + r.j.data.token };

// portal: site client disabled + connection line; save refused 403 + audit
r = await req("GET", "/api/portal/settings", undefined, SITE);
ok(r.j.data.connection.master === "site" && r.j.data.connection.editable === false && /Not logged in to site/.test(r.j.data.connection.line), "portal site connection line disabled");
ok(r.j.data.settings.every((s) => s.editable === false) && r.j.data.settings[0].sourceLabel, "portal site settings all disabled + source labels");
r = await req("PUT", "/api/portal/settings", { values: { chatbot_title: "Nope" } }, SITE);
ok(r.status === 403 && /Settings → Chatbot/.test(r.j.message), "portal site save refused 403: " + r.j.message);
ok(stores.auditLog.some((a) => a.action === "settings.save.refused.site-master" && a.clientKey === "site-client-1"), "refused portal save audited");
// portal: site admin login enables + write-through
r = await req("GET", "/api/portal/settings", undefined, { ...SITE, "x-shop-jwt": "site-admin-token" });
ok(r.j.data.connection.editable === true && r.j.data.connection.saveTarget === "site" && r.j.data.connection.siteLogin.isAdmin, "portal site-admin login enables");
patched = null;
r = await req("PUT", "/api/portal/settings", { values: { chatbot_title: "Written Through" } }, { ...SITE, "x-shop-jwt": "site-admin-token" });
ok(r.status === 200 && patched && patched.includes("Written Through"), "portal site save writes through to site");
// portal: customer site login does NOT enable
r = await req("PUT", "/api/portal/settings", { values: { chatbot_title: "Nope2" } }, { ...SITE, "x-shop-jwt": "site-customer-token" });
ok(r.status === 403, "portal non-admin site login still refused");
// portal: standalone works as master
r = await req("GET", "/api/portal/settings", undefined, SOLO);
ok(r.j.data.connection.master === "standalone" && r.j.data.connection.editable === true, "portal standalone connection editable");
r = await req("PUT", "/api/portal/settings", { values: { chatbot_title: "Solo Assistant" } }, SOLO);
ok(r.status === 200 && r.j.data.settings.find((s) => s.key === "chatbot_title").value === "Solo Assistant", "portal standalone save ok");

// admin: status shape + refused override + standalone ok + write-through
r = await req("GET", "/api/admin/settings?clientKey=site-client-1", undefined, AK);
ok(r.status === 200 && r.j.data.connection.master === "site" && r.j.data.connection.editable === false && r.j.data.connection.siteReachable === true, "admin site connection + reachable probe");
ok(r.j.data.settings[0].sourceLabel, "admin source labels present");
r = await req("POST", "/api/admin/settings", { clientKey: "site-client-1", values: { chatbot_title: "Nope" } }, AK);
ok(r.status === 403 && r.j.connection.master === "site", "admin site override refused 403");
r = await req("POST", "/api/admin/settings", { clientKey: "solo-client-1", values: { chatbot_title: "Solo Admin" } }, AK);
ok(r.status === 200, "admin standalone save ok");
patched = null;
r = await req("POST", "/api/admin/settings", { clientKey: "site-client-1", values: { chatbot_title: "Admin Through" } }, { "x-shop-jwt": "site-admin-token" });
ok(r.status === 200 && patched && patched.includes("Admin Through"), "admin site-admin write-through");

// dev console per-client settings guard
r = await req("POST", "/api/dev/login", { username: "dev", password: "devpass123" });
const T = { authorization: "Bearer " + r.j.data.token };
const siteRow = stores.clientConfig.find((c) => c.clientKey === "site-client-1");
const soloRow = stores.clientConfig.find((c) => c.clientKey === "solo-client-1");
r = await req("GET", "/api/dev/clients", undefined, T);
ok(r.j.data.find((c) => c.clientKey === "site-client-1").settingsConnection.master === "site", "dev client view carries settingsConnection");
r = await req("PUT", `/api/dev/clients/${siteRow.id}/settings`, { values: { chatbot_title: "Nope" } }, T);
ok(r.status === 403, "dev site client settings refused 403");
r = await req("PUT", `/api/dev/clients/${soloRow.id}/settings`, { values: { chatbot_title: "Solo Dev" } }, T);
ok(r.status === 200, "dev standalone settings ok");

// Two doors (17 Dec 2026): backend serves no UI — /admin and /portal only
// point at the separate frontend, which renders the connection line from
// the API `connection` object asserted above.
const adminHtml = await (await fetch(BASE + "/admin")).text();
const portalHtml = await (await fetch(BASE + "/portal")).text();
ok(adminHtml.includes("chatbot frontend") && !adminHtml.includes("<html"), "backend /admin is a plain frontend pointer, no HTML");
ok(portalHtml.includes("chatbot frontend") && !portalHtml.includes("<html"), "backend /portal is a plain frontend pointer, no HTML");

console.log(`\nSETTINGS CONNECTION TEST: ${n} assertions passed`);
srv.close(); shop.close(); process.exit(0);
