// V5.4 LICENCE + DEVELOPER suite (run AFTER `npx tsc`):  node tests/v54-license.mjs
// Proves the WebCraft push works "like the store's background licence": every status / valid-until combination resolves
// with the store's rules, a push takes effect INSTANTLY (30 s cache cleared), unknown flags survive, the monthly cap is
// enforced, a WebCraft-managed client cannot be silently edited, and the developer login / console behave.
import assert from "node:assert";
import http from "node:http";
import fs from "node:fs";
const PORT = 5391, BASE = `http://127.0.0.1:${PORT}`;
process.env.SHOP_API_BASE_URL = "http://127.0.0.1:1/api"; process.env.SETTINGS_CACHE_TTL_MS = "0"; delete process.env.DATABASE_URL;
process.env.CHATBOT_ADMIN_KEY = "adm-key"; process.env.CHATBOT_CLIENT_KEY = "env-client-key"; process.env.LICENSE_MODE = "open";
const eff = await import("../dist/app/modules/License/license.effective.js");
const { hashPassword } = await import("../dist/app/modules/Developer/dev.auth.js");
const devAuth = await import("../dist/app/modules/Developer/dev.auth.js");
const { prisma } = await import("../dist/shared/prisma.js");

/* ── in-memory DB ──────────────────────────────────────────────────────── */
const store = new Map(); let seq = 1;
const find = (w) => (w.id ? [...store.values()].find((r) => r.id === w.id) ?? null : store.get(w.clientKey) ?? null);
prisma.clientConfig = {
  findMany: async () => [...store.values()], findUnique: async ({ where }) => find(where), count: async () => store.size,
  create: async ({ data }) => { const row = { id: "id" + seq++, createdAt: new Date(), updatedAt: new Date(), shopName: null, shopApiBaseUrl: null, validUntil: null, features: {}, config: {}, licenseStatus: "TRIAL", ...data }; store.set(row.clientKey, row); return row; },
  update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("nf"); if (data.clientKey && data.clientKey !== row.clientKey) store.delete(row.clientKey); Object.assign(row, data); store.set(row.clientKey, row); return row; },
  delete: async ({ where }) => { const row = find(where); store.delete(row.clientKey); return row; },
};
let usedMessages = 0; prisma.chatMessage = { count: async () => usedMessages }; prisma.chatSession = { groupBy: async () => [] };

/* ── A. the pure resolver: every status × valid-until, with the STORE's rules ─────────────────── */
const R = (status, validUntil, extra = {}) => eff.resolveEffective({ licenseStatus: status, validUntil, features: { chatbot: true }, config: {}, ...extra });
const future = new Date(Date.now() + 864e5).toISOString(), past = new Date(Date.now() - 864e5).toISOString();
for (const [st, vu, mode, reason] of [
  ["ACTIVE", null, "LICENSED", null], ["TRIAL", future, "LICENSED", null], ["ACTIVE", future, "LICENSED", null],
  ["PAST_DUE", null, "LICENSED", null],            // grace period, on purpose
  ["PAST_DUE", future, "LICENSED", null],
  ["SUSPENDED", null, "LOCKED", "SUSPENDED"], ["EXPIRED", null, "LOCKED", "EXPIRED"],
  ["ACTIVE", past, "LOCKED", "EXPIRED"], ["TRIAL", past, "LOCKED", "EXPIRED"], ["PAST_DUE", past, "LICENSED", null],
  ["CANCELLED", future, "LICENSED", null],         // the period already paid for
  ["CANCELLED", past, "LOCKED", "CANCELLED"], ["CANCELLED", null, "LOCKED", "CANCELLED"],
  ["MYSTERY", null, "LOCKED", "SUSPENDED"],        // unknown value fails closed
]) { const r = R(st, vu); assert.deepEqual([r.mode, r.reason], [mode, reason], `${st} / ${vu ? (vu === future ? "future" : "past") : "no date"}`); }
assert.equal(eff.isFeatureOn(R("ACTIVE", null), "chatbot"), true); assert.equal(eff.isFeatureOn(R("ACTIVE", null), "chatbotGift"), false, "a key WebCraft never pushed is OFF");
const unsynced = { licenseStatus: "ACTIVE", features: { chatbot: true }, config: { license: { managedBy: "webcraft" } } };
assert.deepEqual([eff.resolveEffective(unsynced).mode, eff.resolveEffective(unsynced).reason], ["LOCKED", "UNSYNCED"], "WebCraft-managed + never synced = locked");
process.env.CHATBOT_LOCK_UNTIL_FIRST_SYNC = "false"; assert.equal(eff.resolveEffective(unsynced).mode, "LICENSED", "…unless the lock is switched off"); delete process.env.CHATBOT_LOCK_UNTIL_FIRST_SYNC;
assert.equal(eff.resolveEffective({ licenseStatus: "ACTIVE", features: { chatbot: true } }).mode, "LICENSED", "a manually created client is never 'unsynced'");
const cap = (f, st = "ACTIVE") => eff.messageCapOf(R(st, null, { features: f }));
assert.deepEqual([cap({}), cap({ chatbotMonthlyMessages: null }), cap({ chatbotMonthlyMessages: -1 }), cap({ chatbotMonthlyMessages: 500 }), cap({ chatbotMonthlyMessages: 0 }), cap({ chatbotMonthlyMessages: 500 }, "SUSPENDED")], [null, null, null, 500, 0, 0]);
/* payload parsing: store parity */
const P = eff.parseSyncBody;
assert.throws(() => P({ status: "NOPE" }), /status must be one of/); assert.throws(() => P({ status: "ACTIVE", validUntil: "tomorrow" }), /ISO datetime/);
assert.throws(() => P({ status: "ACTIVE", chatbot: { a: 1 } }), /unsupported value type/); assert.throws(() => P(null), /JSON object/);
const ok = P({ clientKey: "abcdefgh1", status: "active", planType: "MONTHLY", tier: "PRO", validUntil: "2030-01-31T23:59:59Z", chatbot: true, chatbotMonthlyMessages: 5000, label: "x", flashSale: false, spare: null });
assert.deepEqual([ok.status, ok.clientKey, ok.features], ["ACTIVE", "abcdefgh1", { chatbot: true, chatbotMonthlyMessages: 5000, label: "x", flashSale: false, spare: null }]);

/* ── server ────────────────────────────────────────────────────────────── */
process.env.DEV_USERNAME = "developer"; process.env.DEV_PASSWORD_HASH = hashPassword("correct horse battery");
const appModule = await import("../dist/app.js");
const app = appModule.default?.default ?? appModule.default;   // compiled CommonJS: the Express app is default.default
const server = http.createServer(app).listen(PORT);
const call = async (method, path, { body, headers = {} } = {}) => { const r = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch { /* none */ } return { s: r.status, j }; };
const { LicenseService } = await import("../dist/app/modules/License/license.service.js");

/* ── B. the WebCraft endpoint ──────────────────────────────────────────── */
process.env.WEBCRAFT_AUTO_PROVISION = "true"; // legacy auto-create; locked default = Owner-Portal create first
let r = await call("POST", "/internal/license-sync", { body: { clientKey: "client-aaaa-1111", status: "ACTIVE" } });
assert.equal(r.s, 401); assert.equal(r.j.code, "LICENCE_KEY_REQUIRED", "no key = classified 401");
process.env.WEBCRAFT_LICENSE_KEY = "wc-secret-key";
r = await call("POST", "/internal/license-sync", { body: { clientKey: "client-aaaa-1111", status: "ACTIVE" }, headers: { authorization: "Bearer nope" } }); assert.equal(r.s, 401);
r = await call("POST", "/internal/license-sync", { body: { clientKey: "client-aaaa-1111", status: "ACTIVE" } }); assert.equal(r.s, 401, "no key at all");
const H = { authorization: "Bearer wc-secret-key" };
r = await call("POST", "/internal/license-sync", { body: { clientKey: "client-aaaa-1111", status: "WRONG" }, headers: H }); assert.equal(r.s, 400); assert.match(r.j.message, /status must be/);
r = await call("POST", "/internal/license-sync", { body: { status: "ACTIVE" }, headers: H }); assert.equal(r.s, 400); assert.match(r.j.message, /clientKey/);
const K = "client-aaaa-1111";
// before any push: unknown client → no chatbot
assert.equal((await LicenseService.isChatbotEnabled(K)).enabled, false);
r = await call("POST", "/internal/license-sync", { body: { clientKey: K, shopName: "Bella Shop", status: "ACTIVE", planType: "MONTHLY", tier: "PRO", validUntil: future, chatbot: true, chatbotImageSearch: true, chatbotGift: false, flashSale: true, chatbotMonthlyMessages: 3 }, headers: H });
assert.equal(r.s, 200, JSON.stringify(r.j)); assert.equal(r.j.synced, true); assert.equal(r.j.created, true); assert.ok(r.j.syncedAt, "top-level synced / syncedAt exactly like the store");
assert.equal((await LicenseService.isChatbotEnabled(K)).enabled, true, "auto-provisioned and live at once");
assert.equal((await LicenseService.isFeatureEnabled(K, "chatbotImageSearch")).enabled, true); assert.equal((await LicenseService.isFeatureEnabled(K, "chatbotGift")).enabled, false);
assert.equal((await LicenseService.isFeatureEnabled(K, "chatbotReturns")).enabled, false, "never pushed = off");
assert.equal(store.get(K).features.flashSale, true, "seed-once: pushed flags seed a brand-new row"); assert.equal(store.get(K).shopName, "Bella Shop");
assert.equal(store.get(K).config.license.managedBy, "webcraft"); assert.equal(store.get(K).config.license.lastSyncSource, "PUSH");
// the 30 s cache must NOT delay a push: warm the cache, push a change, read again immediately
await LicenseService.isChatbotEnabled(K);
await call("POST", `/api/internal/license-sync/${K}`, { body: { status: "SUSPENDED", chatbot: true }, headers: H });
assert.equal((await LicenseService.isChatbotEnabled(K)).enabled, false, "a push takes effect instantly (cache cleared)");
// every status through the real endpoint → the real decision
const push = (status, extra = {}) => call("POST", `/internal/license-sync/${K}`, { body: { status, chatbot: true, ...extra }, headers: H });
for (const [st, vu, want, why] of [["TRIAL", future, true, "trial"], ["ACTIVE", null, true, "active, no expiry"], ["PAST_DUE", null, true, "grace"], ["SUSPENDED", null, false, "suspended"], ["EXPIRED", null, false, "expired"],
  ["ACTIVE", past, false, "valid-until passed"], ["CANCELLED", future, true, "cancelled but paid"], ["CANCELLED", past, false, "cancelled and over"], ["CANCELLED", null, false, "cancelled, no end"]]) {
  assert.equal((await push(st, { validUntil: vu })).s, 200); const d = await LicenseService.isChatbotEnabled(K); assert.equal(d.enabled, want, `${why}: ${d.reason}`);
}
assert.match((await push("ACTIVE", { validUntil: past }), (await LicenseService.isChatbotEnabled(K)).reason), /expired/);
// locked model: a push NEVER overwrites owner features (seed-once only)
await push("ACTIVE", { chatbotImageSearch: false, chatbotShopping: true });
assert.equal((await LicenseService.isFeatureEnabled(K, "chatbotImageSearch")).enabled, true, "push cannot switch owner features off");
assert.equal((await LicenseService.isFeatureEnabled(K, "chatbotShopping")).enabled, false, "push cannot switch owner features on");
r = await call("GET", `/internal/license-sync/${K}`, { headers: H }); assert.equal(r.s, 200); assert.equal(r.j.data.managedBy, "webcraft");
r = await push("ACTIVE", { chatbot: { bad: 1 } }); assert.equal(r.s, 400); assert.match(store.get(K).config.license.syncError, /unsupported/, "a rejected push is recorded for the console");
process.env.WEBCRAFT_AUTO_PROVISION = "false"; r = await call("POST", "/internal/license-sync", { body: { clientKey: "someone-else-99", status: "ACTIVE", chatbot: true }, headers: H }); assert.equal(r.s, 404); delete process.env.WEBCRAFT_AUTO_PROVISION;

/* ── C. the monthly cap, enforced in chat ──────────────────────────────── */
await push("ACTIVE", {}); store.get(K).features.chatbotMonthlyMessages = 0; LicenseService.invalidateLicenseCache?.(K);
let chat = await call("POST", "/api/chat/message", { body: { message: "hello", sessionId: "s-cap" }, headers: { "x-chatbot-client-key": K } });
assert.equal(chat.s, 200); assert.equal(chat.j.data.limitReached, true); assert.equal(chat.j.data.intent, "limit"); assert.match(chat.j.data.reply, /monthly chat limit/);
const usage = await import("../dist/app/modules/License/license.usage.js");
store.get(K).features.chatbotMonthlyMessages = 100; LicenseService.invalidateLicenseCache?.(K); usedMessages = 100; usage.__resetUsage();   // the real counter is cached 60 s by design
chat = await call("POST", "/api/chat/message", { body: { message: "hello", sessionId: "s-cap2" }, headers: { "x-chatbot-client-key": K } }); assert.equal(chat.j.data.limitReached, true, "used >= cap → polite limit reply");
usedMessages = 5; usage.__resetUsage();
chat = await call("POST", "/api/chat/message", { body: { message: "hello", sessionId: "s-cap3" }, headers: { "x-chatbot-client-key": K } }); assert.equal(chat.j.success, true); assert.ok(!chat.j.data.limitReached, "under the cap the chat answers normally");
delete store.get(K).features.chatbotMonthlyMessages; LicenseService.invalidateLicenseCache?.(K); chat = await call("POST", "/api/chat/message", { body: { message: "hello", sessionId: "s-cap4" }, headers: { "x-chatbot-client-key": K } }); assert.ok(!chat.j.data.limitReached, "no cap key = unlimited");

/* ── D. developer login ────────────────────────────────────────────────── */
devAuth.__resetLoginGuard();
r = await call("POST", "/api/dev/login", { body: { username: "developer", password: "wrong" } }); assert.equal(r.s, 401);
r = await call("GET", "/api/dev/clients"); assert.equal(r.s, 401, "console needs a session");
r = await call("POST", "/api/dev/login", { body: { username: "developer", password: "correct horse battery" } }); assert.equal(r.s, 200); const T = { authorization: `Bearer ${r.j.data.token}` };
r = await call("GET", "/api/dev/clients", { headers: { authorization: "Bearer " + r.j.data.token.slice(0, -3) + "xxx" } }); assert.equal(r.s, 401, "tampered token");
for (let i = 0; i < 5; i++) await call("POST", "/api/dev/login", { body: { username: "developer", password: "bad" + i } });
r = await call("POST", "/api/dev/login", { body: { username: "developer", password: "correct horse battery" } }); assert.equal(r.s, 429, "locked after 5 failures — even the right password");
devAuth.__resetLoginGuard();
// the developer session passes every EXISTING admin guard
assert.equal((await call("GET", "/api/admin/unanswered")).s, 401); assert.equal((await call("GET", "/api/admin/unanswered", { headers: { "x-chatbot-admin-key": "adm-key" } })).s, 200);
assert.equal((await call("GET", "/api/admin/unanswered", { headers: T })).s, 200, "developer token = admin"); assert.equal((await call("GET", "/api/admin/leads", { headers: T })).s, 200);
assert.equal((await call("GET", "/api/admin/settings", { headers: T })).s, 200);

/* ── E. console: clients, features, WebCraft-managed guard, overrides ──── */
r = await call("POST", "/api/dev/clients", { headers: T, body: { shopName: "Manual Shop", plan: "growth", licenseStatus: "ACTIVE" } }); assert.equal(r.s, 201);
const M = r.j.data; assert.match(M.clientKey, /^ck_/); assert.equal(M.plan, "growth"); assert.equal(M.features.chatbotImageSearch, true); assert.equal(M.features.chatbotGift, false); assert.equal(M.license.managedBy, "manual");
assert.equal((await LicenseService.isFeatureEnabled(M.clientKey, "chatbotShopping")).enabled, true);
r = await call("PATCH", `/api/dev/clients/${M.id}`, { headers: T, body: { features: { chatbotGift: true } } }); assert.equal(r.j.data.features.chatbotGift, true);
assert.equal((await LicenseService.isFeatureEnabled(M.clientKey, "chatbotGift")).enabled, true, "console edits are live at once too");
r = await call("PATCH", `/api/dev/clients/${M.id}`, { headers: T, body: { monthlyMessageCap: 250 } }); assert.equal(r.j.data.monthlyMessageCap, 250);
r = await call("PATCH", `/api/dev/clients/${M.id}`, { headers: T, body: { licenseStatus: "PAST_DUE" } }); assert.equal((await LicenseService.isChatbotEnabled(M.clientKey)).enabled, true, "PAST_DUE = grace in the console too: " + JSON.stringify([r.s, r.j, await LicenseService.isChatbotEnabled(M.clientKey)]));
r = await call("PATCH", `/api/dev/clients/${M.id}`, { headers: T, body: { licenseStatus: "SUSPENDED" } }); assert.equal((await LicenseService.isChatbotEnabled(M.clientKey)).enabled, false);
r = await call("PATCH", `/api/dev/clients/${M.id}`, { headers: T, body: { licenseStatus: "BOGUS" } }); assert.equal(r.s, 400);
// locked model: owner edits features/cap/rate/domain in EVERY mode; status is WebCraft-pushed
const wcRow = [...store.values()].find((x) => x.clientKey === K);
r = await call("PATCH", `/api/dev/clients/${wcRow.id}`, { headers: T, body: { features: { chatbotGift: true } } });
assert.equal(r.s, 200); assert.equal(r.j.data.features.chatbotGift, true, "owner feature edit always allowed");
r = await call("PATCH", `/api/dev/clients/${wcRow.id}`, { headers: T, body: { licenseStatus: "SUSPENDED" } });
assert.equal(r.s, 403); assert.equal(r.j.code, "STATUS_MANAGED_BY_WEBCRAFT", "status belongs to WebCraft push");
// owner-created client is live at once; WebCraft push then only moves status
r = await call("POST", "/api/dev/clients", { headers: T, body: { name: "Awaiting Shop", mode: "outsider", licenceKey: "wc-awaiting-key-1", domain: "awaiting.example.com", features: { chatbot: true } } }); const W = r.j.data;
assert.equal(r.s, 201, JSON.stringify(r.j));
assert.equal((await LicenseService.isChatbotEnabled(W.clientKey)).enabled, true, "owner-created live before first push");
await call("POST", `/internal/license-sync/${W.clientKey}`, { body: { status: "SUSPENDED", chatbot: true }, headers: { authorization: "Bearer wc-awaiting-key-1" } });
assert.equal((await LicenseService.isChatbotEnabled(W.clientKey)).enabled, false, "push suspend locks");
// per-client settings overrides reach the widget config; secrets cannot be overridden
r = await call("PUT", `/api/dev/clients/${M.id}/settings`, { headers: T, body: { values: { chatbot_title: "Manual Shop Assistant", chatbot_primary_color: "#0a7d4f", chatbot_ai_api_key: "sk-evil", chatbot_backend_url: "http://evil" } } });
assert.equal(r.s, 200); assert.deepEqual(Object.keys(r.j.data.settings).sort(), ["chatbot_primary_color", "chatbot_title"], "secrets and the backend URL are never per-client");
await call("PATCH", `/api/dev/clients/${M.id}`, { headers: T, body: { licenseStatus: "ACTIVE" } });
let cfg = await call("GET", `/api/license/public-config?clientKey=${M.clientKey}&wv=5.3.0`); assert.equal(cfg.j.data.title, "Manual Shop Assistant"); assert.equal(cfg.j.data.primaryColor, "#0a7d4f");
cfg = await call("GET", `/api/license/public-config?clientKey=${K}`); assert.notEqual(cfg.j.data.title, "Manual Shop Assistant", "other clients are untouched");
await new Promise(res => setTimeout(res, 50)); r = await call("GET", "/api/dev/clients", { headers: T }); assert.equal(r.j.data.find((c) => c.id === M.id).widget?.outdated, true, "widget 5.3.0 is reported as outdated");
r = await call("PUT", `/api/dev/clients/${M.id}/settings`, { headers: T, body: { values: { chatbot_title: "" } } }); assert.deepEqual(Object.keys(r.j.data.settings), ["chatbot_primary_color"], "blank clears an override");
// rotate + delete
const oldKey = M.clientKey; r = await call("POST", `/api/dev/clients/${M.id}/rotate-key`, { headers: T }); assert.notEqual(r.j.data.clientKey, oldKey); assert.equal((await LicenseService.isChatbotEnabled(oldKey)).enabled, false, "the old key stops working immediately");
r = await call("DELETE", `/api/dev/clients/${M.id}`, { headers: T }); assert.equal(r.s, 200); assert.equal((await LicenseService.isChatbotEnabled(r.j?.data?.clientKey || "gone")).enabled, false);
r = await call("GET", "/api/dev/catalog", { headers: T }); assert.ok(r.j.data.features.length >= 7 && r.j.data.settings.some((x) => x.key === "chatbot_title" && x.perClient) && r.j.data.settings.every((x) => x.key !== "chatbot_ai_api_key" || !x.perClient));
r = await call("GET", "/api/dev/system", { headers: T }); assert.equal(r.s, 200); assert.equal(r.j.data.developerLogin, true);

/* ── F. consistency ────────────────────────────────────────────────────── */
const widgetSrc = fs.readFileSync("widget/ChatWidget.tsx", "utf8"); const { CURRENT_WIDGET_VERSION } = await import("../dist/app/modules/Developer/widget.version.js");
assert.equal(/WIDGET_VERSION\s*=\s*"([^"]+)"/.exec(widgetSrc)[1], CURRENT_WIDGET_VERSION, "widget version constants agree");
assert.equal(fs.readFileSync("public/embed/widget.version", "utf8").trim(), CURRENT_WIDGET_VERSION, "the served bundle is the current widget — run `npm run build:widget` after editing the widget");
const { FEATURE_KEYS } = await import("../dist/app/modules/Developer/dev.catalog.js");
const code = (await import("node:child_process")).execSync("grep -rh 'isFeatureEnabled\\|\"chatbot' src --include=*.ts | grep -v 'Developer/dev.catalog'", { encoding: "utf8" });
for (const k of FEATURE_KEYS) assert.ok(code.includes(`"${k}"`), `catalogue feature ${k} is actually gated somewhere in the code`);
server.close(); console.log("v54-license: all assertions passed"); process.exit(0);
