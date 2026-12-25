// Phase 0 truth + safety (backend, 26 Dec 2026): FB/WA cap+enabled gates,
// stock-alert never false-notified, Gemini key header, crypto-random verbal
// preset password, invite/SSO/password-change token contract, settings
// reset guards, connector overwrite guards, ports/docs truth.
// Run AFTER `npx tsc`: node tests/phase0-truth-safety.mjs
import assert from "node:assert";
import http from "node:http";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Mock shop: one in-stock product (stock-alert check) + settings 404.
const shop = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  res.setHeader("content-type", "application/json");
  if (u.pathname.startsWith("/api/products/publicId/") || u.pathname.startsWith("/api/products/slug/")) {
    res.end(JSON.stringify({ success: true, data: { id: 7, publicId: "p7", name: "Silk Saree", slug: "silk-saree",
      variants: [{ id: 70, price: 4500, stock: 3, isDefault: true }] } }));
    return;
  }
  res.statusCode = 404; res.end(JSON.stringify({ success: false }));
}).listen(0, "127.0.0.1");
await new Promise((r) => shop.on("listening", r));
const SHOP = `http://127.0.0.1:${shop.address().port}/api`;

Object.assign(process.env, {
  SHOP_API_BASE_URL: SHOP, SETTINGS_CACHE_TTL_MS: "0", LICENSE_CACHE_TTL_MS: "0",
  LICENSE_MODE: "enforce", STOCK_ALERT_NOTIFY_ENABLED: "true", // enabled, but NO real provider
  STOCK_ALERT_NOTIFY_CHANNEL: "email",
  PORTAL_SSO_SECRET: "phase0-sso-secret",
  SETTINGS_ENCRYPTION_KEY: "phase0-test-encryption-key-0123456789abcdef",
});
delete process.env.DATABASE_URL; delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.CHATBOT_FB_ENABLED; delete process.env.CHATBOT_SHOW;

const { prisma } = await import("../dist/shared/prisma.js");
let seq = 1; const stores = {};
function delegate(name, defaults = {}) {
  const rows = stores[name] = [];
  const match = (row, where = {}) => Object.entries(where).every(([k, v]) => {
    if (k === "OR") return v.some((w) => match(row, w));
    if (k === "session" && v && typeof v === "object") return row.clientKey === v.clientKey;
    if (v && typeof v === "object" && !(v instanceof Date) && !("in" in v) && !("gte" in v) && !("gt" in v)
        && Object.keys(v).length && !Array.isArray(v))
      return Object.entries(v).every(([fk, fv]) => row[fk] === fv);
    if (v && typeof v === "object" && "in" in v) return v.in.includes(row[k]);
    if (v && typeof v === "object" && "gte" in v) return row[k] && new Date(row[k]) >= new Date(v.gte);
    return v === null ? row[k] === null || row[k] === undefined : row[k] === v;
  });
  const find = (where) => rows.find((r) => match(r, where)) || null;
  return {
    rows,
    findMany: async (a = {}) => rows.filter((r) => match(r, a.where)).slice(0, a.take || 10000),
    findFirst: async (a = {}) => find(a.where),
    findUnique: async (a = {}) => find(a.where),
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return row; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("nf " + name); Object.assign(row, data); row.updatedAt = new Date(); return row; },
    updateMany: async ({ where, data }) => { let n = 0; for (const r of rows) if (match(r, where)) { Object.assign(r, data); n++; } return { count: n }; },
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
    upsert: async ({ where, create, update }) => { const r = find(where); if (r) { Object.assign(r, update); return r; } const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...create }; rows.push(row); return row; },
  };
}
for (const n of ["clientConfig", "chatbotSetting", "chatMessage", "portalUser", "portalSession",
  "stockAlertSubscription", "auditLog", "channelConfig", "usageDaily", "usageMonthly", "ssoNonce"])
  prisma[n] = delegate(n);

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log("ok -", label); };

const mkClient = (clientKey, features, config = {}) => {
  const row = { id: "cc-" + clientKey, clientKey, shopName: clientKey, features,
    licenseStatus: "ACTIVE", validUntil: null, allowedDomains: [], config, createdAt: new Date(), updatedAt: new Date() };
  stores.clientConfig.push(row); return row;
};
const setSetting = (clientKey, key, value) =>
  stores.chatbotSetting.push({ id: "s" + seq++, clientKey, key, value });

const { facebookGate, whatsappGate, ChannelsService } = await import("../dist/app/modules/Channels/channels.service.js");
const { monthlyUsed, __resetUsage } = await import("../dist/app/modules/License/license.usage.js");

// ── FB/WA gates: cap=0 blocks, toggles block, show blocks, happy path passes ──
mkClient("cap0", { chatbot: true, chatbotMessenger: true, whatsappChannel: true, chatbotMonthlyMessages: 0 });
setSetting("cap0", "chatbot_fb_enabled", "true"); setSetting("cap0", "chatbot_whatsapp_enabled", "true");
let g = await facebookGate("cap0");
ok(!g.ok && /cap/.test(g.reason), "cap=0 blocks Facebook gate: " + g.reason);
g = await whatsappGate("cap0");
ok(!g.ok && /cap/.test(g.reason), "cap=0 blocks WhatsApp gate: " + g.reason);

// Blocked channel events must not increment usage.
__resetUsage();
const usageBefore = await monthlyUsed("cap0");
await ChannelsService.handleFacebookMessage(
  { id: "ch-fb", clientKey: "cap0", channel: "facebook", externalId: "page1", status: "CONNECTED", config: {} },
  "tok", { mid: "m-cap0", senderId: "u1", text: "hello" });
await ChannelsService.handleWhatsAppMessage(
  { id: "ch-wa", clientKey: "cap0", channel: "whatsapp", externalId: "phone1", status: "CONNECTED", config: {} },
  { id: "w-cap0", from: "8801000000000", text: { body: "hello" } });
ok((await monthlyUsed("cap0")) === usageBefore && stores.usageDaily.length === 0 && stores.chatMessage.length === 0,
  "cap=0 FB/WA events handled nothing and usage did not increment");

mkClient("toggleoff", { chatbot: true, chatbotMessenger: true, whatsappChannel: true, chatbotMonthlyMessages: 100 });
g = await facebookGate("toggleoff");
ok(!g.ok && g.reason === "chatbot_fb_enabled=false", "fb toggle off (default) blocks: " + g.reason);
g = await whatsappGate("toggleoff");
ok(!g.ok && g.reason === "chatbot_whatsapp_enabled=false", "wa toggle off (default) blocks: " + g.reason);

mkClient("hidden", { chatbot: true, chatbotMessenger: true, whatsappChannel: true, chatbotMonthlyMessages: 100 });
setSetting("hidden", "chatbot_fb_enabled", "true"); setSetting("hidden", "chatbot_whatsapp_enabled", "true");
setSetting("hidden", "chatbot_show", "false");
g = await facebookGate("hidden");
ok(!g.ok && g.reason === "chatbot_show=false", "chatbot_show=false blocks Facebook");
g = await whatsappGate("hidden");
ok(!g.ok && g.reason === "chatbot_show=false", "chatbot_show=false blocks WhatsApp");

mkClient("happy", { chatbot: true, chatbotMessenger: true, whatsappChannel: true, chatbotMonthlyMessages: 100 });
setSetting("happy", "chatbot_fb_enabled", "true"); setSetting("happy", "chatbot_whatsapp_enabled", "true");
ok((await facebookGate("happy")).ok, "licensed + fb_enabled + under cap passes Facebook gate");
ok((await whatsappGate("happy")).ok, "licensed + whatsapp_enabled + under cap passes WhatsApp gate");

// Cap reached by usage (not just 0).
mkClient("capfull", { chatbot: true, chatbotMessenger: true, whatsappChannel: true, chatbotMonthlyMessages: 2 });
setSetting("capfull", "chatbot_fb_enabled", "true"); setSetting("capfull", "chatbot_whatsapp_enabled", "true");
stores.chatMessage.push(
  { id: "cm1", clientKey: "capfull", role: "user", createdAt: new Date() },
  { id: "cm2", clientKey: "capfull", role: "user", createdAt: new Date() });
__resetUsage();
g = await facebookGate("capfull");
ok(!g.ok && /cap/.test(g.reason), "usage at cap blocks Facebook");
g = await whatsappGate("capfull");
ok(!g.ok && /cap/.test(g.reason), "usage at cap blocks WhatsApp");

// ── Stock alerts: enabled but no provider => pending, never notified, retried ──
const { StockAlertsService } = await import("../dist/app/modules/StockAlerts/stockalerts.service.js");
const { notifyStockAlert } = await import("../dist/app/modules/StockAlerts/notifier.js");
const nr = await notifyStockAlert({ contact: "a@b.com", productName: "Silk Saree", productRef: "p7" });
ok(nr.sent === false && nr.status === "pending-no-provider", "notifier never claims sent without a real provider");
const sub = await StockAlertsService.subscribe("happy", { productRef: "p7", productName: "Silk Saree", contact: "a@b.com" });
ok(sub && sub.status === "waiting-stock" && sub.notified === false, "subscribe starts waiting-stock, not notified");
let chk = await StockAlertsService.check("happy");
ok(chk.ready.includes(sub.id) && chk.notified.length === 0
  && chk.pending.some((p) => p.id === sub.id && p.status === "pending-no-provider"),
  "in-stock check: ready + pending-no-provider, notified empty");
let listed = await StockAlertsService.list("happy");
ok(listed[0].notified === false && listed[0].status === "ready-pending-send",
  "subscription stays ready-pending-send (not false-notified)");
chk = await StockAlertsService.check("happy");
ok(chk.checked >= 1 && chk.pending.some((p) => p.id === sub.id),
  "ready-pending subscription is retried on the next check, not dropped");

// ── Gemini key header, never in URL ──
const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p];
});
const srcFiles = [...walk("src"), ...walk("packages"), ...walk("widget"), ...walk("scripts")]
  .filter((p) => /\.(ts|tsx|js|mjs)$/.test(p));
const keyInUrl = srcFiles.filter((p) => /[?&]key=\$\{/.test(readFileSync(p, "utf8")));
ok(keyInUrl.length === 0, "grep: no ?key=${...} in src/packages/widget/scripts" + (keyInUrl.length ? " -> " + keyInUrl : ""));
ok(readFileSync("src/app/modules/Ai/ai.client.ts", "utf8").split("x-goog-api-key").length >= 4,
  "Gemini chat + vision + test all send x-goog-api-key header");

// ── Preset password: crypto-random verbal, regenerate changes ──
const { suggestPresetPassword, createInvite, acceptInvite, signSsoToken, portalSso,
  createPortalUserWithPreset, changePortalPassword, portalLogin } =
  await import("../dist/app/modules/Portal/portal.auth.js");
const samples = new Set(Array.from({ length: 30 }, () => suggestPresetPassword({ domain: "elite.example.com" })));
ok(samples.size > 25, `preset suggestions are random per call (${samples.size}/30 unique)`);
const one = [...samples][0];
ok(/^Elite@[A-Z][a-z]+\d{4}[!#$%]$/.test(one), "verbal shape Elite@Word1234!: " + one);
const stamp = new Date().toISOString();
ok(![...samples].some((s) => /@\d{2}[A-Z][a-z]{2}\d{2}$/.test(s)),
  "no deterministic name+date password (" + stamp.slice(0, 10) + ")");

// ── Invite: single-use, classified expiry, replay refused ──
mkClient("invitee", { chatbot: true });
const inv = await createInvite("invitee", "owner@invitee.test", "owner", "Owner");
ok(!!inv.inviteToken, "invite token issued");
const accepted = await acceptInvite(inv.inviteToken, "MyPass@2026", "Owner");
ok(!!accepted.token && accepted.mustChangePassword === false, "invite accept issues session");
await assert.rejects(() => acceptInvite(inv.inviteToken, "Other@2026"),
  (e) => e.code === "INVITE_INVALID_OR_EXPIRED", "invite replay refused with classified code");
passed++; console.log("ok - invite replay refused with INVITE_INVALID_OR_EXPIRED");
await assert.rejects(() => acceptInvite("bogus-token", "Other@2026"),
  (e) => e.code === "INVITE_INVALID_OR_EXPIRED");
passed++; console.log("ok - bogus/expired invite classified (client can clear + normal-login)");

// ── SSO: single-use nonce, classified replay/expiry ──
const ssoPayload = { clientKey: "invitee", email: "sso@invitee.test", role: "owner",
  exp: Date.now() + 5 * 60_000, nonce: "phase0-nonce-1" };
const ssoToken = signSsoToken(ssoPayload);
const ssoOut = await portalSso(ssoToken);
ok(!!ssoOut.token, "SSO token exchanges for a session (POST body contract)");
await assert.rejects(() => portalSso(ssoToken), (e) => e.code === "SSO_TOKEN_REPLAYED");
passed++; console.log("ok - SSO replay refused with SSO_TOKEN_REPLAYED");
await assert.rejects(() => portalSso(signSsoToken({ ...ssoPayload, nonce: "n2", exp: Date.now() - 1000 })),
  (e) => e.code === "SSO_TOKEN_EXPIRED");
passed++; console.log("ok - expired SSO classified SSO_TOKEN_EXPIRED");

// ── Password change: session kept, explicit no-rotation contract ──
await createPortalUserWithPreset("invitee",
  { username: "preset-user", defaultPassword: one, role: "owner" });
const login = await portalLogin("preset-user", one);
ok(login.mustChangePassword === true && !!login.token, "preset login forces password change");
const changed = await changePortalPassword(login.user.id, one, "BrandNew@2026", undefined);
ok(changed.changed === true && changed.token === null && changed.tokenRotated === false
  && changed.sessionKept === true,
  "change-password contract: token null, tokenRotated false, sessionKept true");

// ── Settings reset guards: unknown section/key changes nothing ──
const { resetSettingsSection } = await import("../dist/app/modules/Settings/settings.registry.js");
setSetting("happy", "chatbot_title", "Happy Shop");
const rowsBefore = stores.chatbotSetting.length;
await assert.rejects(
  () => resetSettingsSection("client", "happy", { section: "no-such-section" }, { actorType: "owner" }),
  (e) => e.code === "SETTINGS_SECTION_UNKNOWN");
passed++; console.log("ok - reset unknown section refused");
await assert.rejects(
  () => resetSettingsSection("client", "happy", { keys: ["chatbot_title", "no_such_key"] }, { actorType: "owner" }),
  (e) => e.code === "SETTINGS_KEY_UNKNOWN");
passed++; console.log("ok - reset with one bad key refused before any mutation");
ok(stores.chatbotSetting.length === rowsBefore
  && stores.chatbotSetting.some((r) => r.clientKey === "happy" && r.key === "chatbot_title"),
  "failed reset changed nothing (saved title survives)");
const reset = await resetSettingsSection("client", "happy", { keys: ["chatbot_title"] }, { actorType: "owner" });
ok(reset.resetKeys.includes("chatbot_title")
  && !stores.chatbotSetting.some((r) => r.clientKey === "happy" && r.key === "chatbot_title"),
  "valid reset deletes exactly the named key");

// ── Connector overwrite guards ──
const { saveConnectorRoutes, applyConnectorPreset, loadConnectorRoutes } =
  await import("../dist/app/modules/Connector/connector.routes-config.js");
mkClient("routes1", { chatbot: true });
await saveConnectorRoutes("routes1", { preset: "generic-rest", backendBaseUrl: "https://api.example.com",
  routes: { productList: { path: "/custom-items", method: "GET", enabled: true } } });
await assert.rejects(() => applyConnectorPreset("routes1", "elite-store", {}),
  (e) => e.code === "CONNECTOR_PRESET_CONFIRM_REQUIRED");
passed++; console.log("ok - preset apply over saved routes needs confirmReplace");
ok((await loadConnectorRoutes("routes1")).routes.productList.path === "/custom-items",
  "refused preset left saved routes untouched");
const applied = await applyConnectorPreset("routes1", "elite-store", { confirmReplace: true });
ok(applied.preset === "elite-store", "confirmReplace:true applies the preset deliberately");

// Corrupt/unloadable stored routes: save must refuse, not silently overwrite.
const corrupt = mkClient("routes2", { chatbot: true },
  { connectorRoutes: { preset: "not-a-preset", routes: { productList: { path: "/keep-me" } } } });
await assert.rejects(
  () => saveConnectorRoutes("routes2", { preset: "generic-rest", routes: {} }),
  (e) => e.code === "CONNECTOR_ROUTES_LOAD_FAILED");
passed++; console.log("ok - save over unloadable stored routes refused (CONNECTOR_ROUTES_LOAD_FAILED)");
ok(corrupt.config.connectorRoutes.routes.productList.path === "/keep-me",
  "unloadable saved routes were NOT overwritten");
const forced = await saveConnectorRoutes("routes2",
  { preset: "generic-rest", routes: {}, confirmOverwrite: true });
ok(forced.preset === "generic-rest", "confirmOverwrite:true replaces deliberately");

// ── Ports + docs truth ──
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
ok(pkg.scripts.dev.includes("PORT=5400") && pkg.scripts.start.includes("PORT=5400"),
  "package.json dev/start pin backend 5400");
ok(readFileSync("src/config/index.ts", "utf8").includes("port: num(process.env.PORT, 5400)"),
  "backend default port 5400");
const envEx = readFileSync(".env.example", "utf8");
ok(envEx.includes("PORT=5400") && envEx.includes("5401") && envEx.includes("3400"),
  ".env.example aligns 5400/5401/3400");
for (const doc of ["README.md", "API-CONTRACT.md", "FEATURE-CHECKLIST.md", "WEBCRAFT-CONNECT.md", "FB-SETUP.md"]) {
  const text = readFileSync(doc, "utf8");
  ok(!/(port|localhost:)\s*\*{0,2}(3500|5500|5501)\b/.test(text), `${doc}: no stale 3500/5500/5501 port claims`);
}
const readme = readFileSync("README.md", "utf8");
ok(/Phase 0 truth/.test(readme) && /not live-proven|not yet live-proven/i.test(readme),
  "README carries Phase 0 truth section (mock-proven vs live-proven)");
ok(!readme.includes("Elite@17Dec26"), "README no longer teaches the deterministic preset password");

shop.close();
console.log(`\nphase0-truth-safety: ${passed} passed`);
