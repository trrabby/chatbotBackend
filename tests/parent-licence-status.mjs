// Parent licence summary contract: portal licenceSummary.parentLicence and
// dev ClientView.parentLicence (viewOf + env). Insider (embedded) only —
// outsider/admin-only/env are explicitly not-applicable. Pushed flat parent
// features + parent identity are captured in licence bookkeeping
// (parentFeatures/parentSource) without applying owner features.
// Run AFTER `npx tsc`: node tests/parent-licence-status.mjs
import assert from "node:assert";
import http from "node:http";
Object.assign(process.env, {
  SHOP_API_BASE_URL: "http://127.0.0.1:1/api", SETTINGS_CACHE_TTL_MS: "0",
  DEV_USERNAME: "dev", DEV_PASSWORD: "devpass123", LICENSE_MODE: "enforce",
  FRONTEND_URL: "https://chatbot.example.com", BACKEND_PUBLIC_URL: "https://chatbotapi.example.com",
  CHATBOT_CLIENT_KEY: "env-legacy-client-1",
});
delete process.env.DATABASE_URL;
delete process.env.WEBCRAFT_LICENSE_KEY; delete process.env.WEBCRAFT_AUTO_PROVISION;
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.equal(a, b, `${m}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); n++; };

const eff = await import("../dist/app/modules/License/license.effective.js");
const { parentLicenceSummary, parseSyncBody } = eff;
const DAY = 86_400_000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const insiderRow = (over = {}) => ({
  clientKey: "insider-unit-1", licenceCommander: "embedded", licenseStatus: "ACTIVE",
  validUntil: new Date(NOW + 90 * DAY), businessType: "shop", allowedDomains: ["shop.example.com"],
  features: { chatbot: true },
  config: { domain: "shop.example.com", license: { managedBy: "webcraft", webcraftKeyHash: "hash",
    lastSyncedAt: iso(NOW - DAY), lastSyncSource: "PUSH",
    parentFeatures: { chatbot: true, flashSale: true },
    parentSource: { projectId: "proj-1", projectName: "Elite Store" } } },
  ...over,
});

/* ── unit: builder ── */
let p = parentLicenceSummary(insiderRow(), "embedded", null, NOW);
eq(p.applicable, true, "insider applicable"); eq(p.isInsider, true, "isInsider");
eq(p.hasParentLicence, true, "has = key hash bound"); eq(p.keyBound, true, "keyBound");
eq(p.chatbotFeature, true, "chatbotFeature from parentFeatures");
eq(p.status, "ACTIVE", "raw status"); eq(p.displayStatus, "active", "display active");
eq(p.mode, "LICENSED", "mode"); eq(p.reason, null, "reason null");
eq(p.expired, false, "not expired"); eq(p.daysRemaining, 90, "daysRemaining");
eq(p.source.type, "parent-project", "source type"); eq(p.source.projectId, "proj-1", "source projectId");
eq(p.source.projectName, "Elite Store", "source projectName");
eq(p.source.businessType, "shop", "source businessType"); eq(p.source.domain, "shop.example.com", "source domain");
eq(p.lastPushSource, "PUSH", "lastPushSource"); ok(p.lastPushAt, "lastPushAt");
eq(p.syncError, null, "syncError null"); eq(p.renewalGuidance.action, "none", "healthy guidance");

for (const [status, vu, display, mode] of [
  ["TRIAL", NOW + 10 * DAY, "trial", "LICENSED"],
  ["PAST_DUE", NOW - 3 * DAY, "past-due", "LICENSED"], // grace
  ["SUSPENDED", NOW + 90 * DAY, "suspended", "LOCKED"],
  ["CANCELLED", NOW + 90 * DAY, "cancelled", "LICENSED"], // paid period
  ["CANCELLED", null, "cancelled", "LOCKED"],
  ["EXPIRED", NOW - 10 * DAY, "expired", "LOCKED"],
  ["ACTIVE", NOW - DAY, "expired", "LOCKED"],
]) {
  p = parentLicenceSummary(insiderRow({ licenseStatus: status, validUntil: vu ? new Date(vu) : null }), "embedded", null, NOW);
  eq(p.displayStatus, display, `${status} display`); eq(p.mode, mode, `${status} mode`); eq(p.status, status, `${status} raw`);
}
p = parentLicenceSummary(insiderRow({ licenseStatus: "EXPIRED", validUntil: new Date(NOW - 10 * DAY) }), "embedded", null, NOW);
eq(p.expired, true, "expired flag"); eq(p.daysRemaining, -10, "negative daysRemaining");
eq(p.renewalGuidance.action, "renew-parent-licence", "expired guidance");
p = parentLicenceSummary(insiderRow({ licenseStatus: "PAST_DUE", validUntil: new Date(NOW - 3 * DAY) }), "embedded", null, NOW);
eq(p.expired, true, "past-due date passed"); eq(p.renewalGuidance.action, "renew-parent-licence", "past-due guidance");

// not-connected: no key hash, and key bound but never pushed
p = parentLicenceSummary(insiderRow({ config: { license: { managedBy: "owner" } } }), "embedded", null, NOW);
eq(p.displayStatus, "not-connected", "no key not-connected");
eq(p.hasParentLicence, false, "no key has=false"); eq(p.keyBound, false, "no key keyBound=false");
eq(p.chatbotFeature, null, "no capture chatbotFeature null");
eq(p.renewalGuidance.action, "connect-parent-licence", "connect guidance");
p = parentLicenceSummary(insiderRow({ config: { license: { managedBy: "owner", webcraftKeyHash: "h" } } }), "embedded", null, NOW);
eq(p.displayStatus, "not-connected", "bound, no push not-connected");
eq(p.hasParentLicence, true, "bound has=true"); ok(/no push/.test(p.renewalGuidance.text), "no-push guidance text");

// chatbotFeature false / unknown (push captured before this field existed)
const noFeat = insiderRow(); delete noFeat.config.license.parentFeatures;
eq(parentLicenceSummary(noFeat, "embedded", null, NOW).chatbotFeature, null, "pre-capture push = unknown null");
const featOff = insiderRow(); featOff.config.license.parentFeatures = { flashSale: true };
p = parentLicenceSummary(featOff, "embedded", null, NOW);
eq(p.chatbotFeature, false, "captured snapshot without chatbot = false");
eq(p.renewalGuidance.action, "enable-chatbot-feature", "enable guidance");

// outsider / admin-only / env: clearly not a parent licence, own data not leaked
for (const [commander, type] of [["webcraft-standalone", "own-project"], ["admin-only", "admin-only"]]) {
  p = parentLicenceSummary(insiderRow({ licenceCommander: commander }), commander, null, NOW);
  eq(p.applicable, false, `${commander} not applicable`); eq(p.isInsider, false, `${commander} not insider`);
  eq(p.hasParentLicence, false, `${commander} has=false`); eq(p.keyBound, false, `${commander} keyBound=false`);
  eq(p.chatbotFeature, null, `${commander} chatbotFeature null`);
  eq(p.status, null, `${commander} status null`); eq(p.displayStatus, "not-applicable", `${commander} display`);
  eq(p.validUntil, null, `${commander} validUntil null`); eq(p.lastPushAt, null, `${commander} lastPushAt null`);
  eq(p.source.type, type, `${commander} source type`); eq(p.source.projectId, null, `${commander} projectId null`);
  eq(p.renewalGuidance.action, "not-applicable", `${commander} guidance`);
}
eq(parentLicenceSummary(null, "admin-only").displayStatus, "not-applicable", "env/null row not-applicable");

/* ── unit: parse parent identity ── */
let parsed = parseSyncBody({ status: "ACTIVE", chatbot: true, parentProjectId: "p1", parentProjectName: "Parent",
  projectId: "p2", projectName: "Proj", productName: "Product" });
eq(parsed.parentSource.projectId, "p1", "parentProjectId wins"); eq(parsed.parentSource.projectName, "Parent", "parentProjectName wins");
ok(!("parentProjectId" in parsed.features) && !("productName" in parsed.features), "source keys are not features");
ok(parsed.appliedFields.includes("parentProjectId") && !parsed.ignoredFields.includes("parentProjectId"), "source keys applied, not ignored");
parsed = parseSyncBody({ status: "ACTIVE", projectId: 42, productName: "Elite Store" });
eq(parsed.parentSource.projectId, "42", "numeric projectId accepted"); eq(parsed.parentSource.projectName, "Elite Store", "productName fallback");
assert.throws(() => parseSyncBody({ status: "ACTIVE", parentProjectId: { x: 1 } }), /parentProjectId/); n++;

/* ── integration: mocked prisma + HTTP ── */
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
    create: async ({ data }) => { const row = { id: name + "-" + seq++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(defaults), ...data }; rows.push(row); return { ...row }; },
    update: async ({ where, data }) => { const row = find(where); if (!row) throw new Error("nf " + name); Object.assign(row, data); return { ...row }; },
    updateMany: async ({ where, data }) => { let c = 0; for (const r of rows) if (match(r, where)) { Object.assign(r, data); c++; } return { count: c }; },
    delete: async ({ where }) => { const i = rows.findIndex((r) => match(r, where)); return rows.splice(i, 1)[0]; },
    deleteMany: async ({ where = {} } = {}) => { const b = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], where)) rows.splice(i, 1); return { count: b - rows.length }; },
    count: async (a = {}) => rows.filter((r) => match(r, a.where)).length,
    groupBy: async ({ by, where }) => { const m = new Map(); for (const r of rows.filter((x) => match(x, where))) m.set(r[by[0]], (m.get(r[by[0]]) || 0) + 1); return [...m].map(([k, c]) => ({ [by[0]]: k, _count: { _all: c } })); },
    upsert: async ({ where, create, update }) => { const r = find(where); if (r) { Object.assign(r, update); return { ...r }; } const row = { id: name + "-" + seq++, createdAt: new Date(), ...create }; rows.push(row); return { ...row }; },
  };
}
prisma.clientConfig = delegate("clientConfig", { features: {}, config: {}, licenseStatus: "TRIAL", allowedDomains: [] });
prisma.portalUser = delegate("portalUser", { role: "viewer", status: "invited" });
prisma.portalSession = delegate("portalSession");
prisma.auditLog = delegate("auditLog");
prisma.chatSession = delegate("chatSession"); prisma.chatMessage = delegate("chatMessage");
prisma.chatbotSetting = delegate("chatbotSetting");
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
const { licenceSummary } = await import("../dist/app/modules/Portal/portal.service.js");
const { viewOf } = await import("../dist/app/modules/Developer/dev.service.js");

let r = await call("POST", "/api/dev/login", { body: { username: "dev", password: "devpass123" } });
eq(r.s, 200, "owner login"); const T = { authorization: "Bearer " + r.j.data.token };

// insider create: parentLicence present, not-connected until first push
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Insider Store", businessType: "shop", mode: "insider", licenceKey: "parent-project-key-9",
  domain: "store.insider.example.com", features: { chatbot: true, chatbotGift: true }, monthlyCap: 500,
} });
eq(r.s, 201, "insider create: " + JSON.stringify(r.j));
const I = r.j.data;
eq(I.parentLicence.applicable, true, "create parentLicence applicable");
eq(I.parentLicence.displayStatus, "not-connected", "create not-connected");
eq(I.parentLicence.keyBound, true, "create keyBound"); eq(I.parentLicence.chatbotFeature, null, "create chatbotFeature unknown");
eq(I.parentLicence.source.domain, "store.insider.example.com", "create source domain");
eq(I.parentLicence.source.businessType, "shop", "create source businessType");
eq(I.parentLicence.source.projectId, null, "create projectId unknown");

const pushI = (body, key = "parent-project-key-9") =>
  call("POST", `/api/internal/license-sync/${I.clientId}`, { body, headers: { authorization: "Bearer " + key } });
const rowI = () => stores.clientConfig.find((c) => c.clientKey === I.clientId);

// parent push: features captured as parentFeatures, owner features untouched
r = await pushI({ status: "ACTIVE", validUntil: iso(Date.now() + 90 * DAY),
  chatbot: false, chatbotGift: false, chatbotMonthlyMessages: 1, domain: "evil.example.com",
  parentProjectId: "proj-123", parentProjectName: "Elite Store — Shop A" });
eq(r.s, 200, "parent push ok: " + JSON.stringify(r.j));
ok(r.j.appliedFields.includes("parentProjectId") && r.j.appliedFields.includes("parentProjectName"), "parent identity applied");
ok(r.j.ignoredFields.includes("chatbot") && r.j.ignoredFields.includes("domain"), "owner fields still ignored");
eq(rowI().features.chatbot, true, "owner chatbot feature not overwritten");
eq(rowI().features.chatbotGift, true, "owner gift feature not overwritten");
eq(rowI().features.chatbotMonthlyMessages, 500, "owner cap not overwritten");
eq(rowI().allowedDomains[0], "store.insider.example.com", "owner domain not overwritten");
eq(rowI().config.license.parentFeatures.chatbot, false, "parentFeatures captured");
eq(rowI().config.license.parentSource.projectId, "proj-123", "parentSource id stored");
eq(rowI().config.license.parentSource.projectName, "Elite Store — Shop A", "parentSource name stored");

r = await call("GET", "/api/dev/clients", { headers: T });
const listedI = r.j.data.find((c) => c.id === I.id);
p = listedI.parentLicence;
eq(p.displayStatus, "active", "dev view active"); eq(p.chatbotFeature, false, "dev view chatbotFeature false");
eq(p.renewalGuidance.action, "enable-chatbot-feature", "dev view guidance");
eq(p.source.projectId, "proj-123", "dev view source id"); eq(p.daysRemaining, 90, "dev view days");
eq(p.lastPushSource, "PUSH", "dev view lastPushSource"); ok(p.lastPushAt, "dev view lastPushAt");
// env legacy client rides the same list, explicitly not-applicable
const envView = r.j.data.find((c) => c.source === "env");
ok(envView, "env client listed"); eq(envView.parentLicence.displayStatus, "not-applicable", "env not-applicable");
eq(envView.parentLicence.source.type, "admin-only", "env source admin-only");

// portal licenceSummary carries the same contract
p = (await licenceSummary(I.clientId)).parentLicence;
eq(p.applicable, true, "portal applicable"); eq(p.displayStatus, "active", "portal active");
eq(p.chatbotFeature, false, "portal chatbotFeature false"); eq(p.source.projectName, "Elite Store — Shop A", "portal source name");

// status-only push keeps the captured snapshot
r = await pushI({ status: "SUSPENDED" });
eq(r.s, 200, "suspend push ok");
p = (await licenceSummary(I.clientId)).parentLicence;
eq(p.displayStatus, "suspended", "suspended display"); eq(p.mode, "LOCKED", "suspended locked");
eq(p.reason, "SUSPENDED", "suspended reason"); eq(p.chatbotFeature, false, "snapshot kept on status-only push");
eq(p.renewalGuidance.action, "resolve-suspension", "suspension guidance");
ok(/enable the chatbot feature/.test(p.renewalGuidance.text), "guidance also mentions feature");

// feature on + productName alias updates name, id retained
r = await pushI({ status: "ACTIVE", validUntil: iso(Date.now() + 90 * DAY), chatbot: true, productName: "Elite Store" });
eq(r.s, 200, "reactivate push ok");
p = (await licenceSummary(I.clientId)).parentLicence;
eq(p.chatbotFeature, true, "chatbotFeature true after push"); eq(p.source.projectId, "proj-123", "projectId retained");
eq(p.source.projectName, "Elite Store", "productName updated projectName");
eq(p.renewalGuidance.action, "none", "healthy again");

// rejected push records syncError, summary + guidance surface it, snapshot kept
r = await pushI({ status: "ACTIVE", chatbot: { bad: 1 } });
eq(r.s, 400, "bad push rejected");
await new Promise((res) => setTimeout(res, 50)); // noteSyncError is best-effort async
p = (await licenceSummary(I.clientId)).parentLicence;
ok(/unsupported/.test(p.syncError || ""), "syncError surfaced: " + p.syncError);
eq(p.displayStatus, "active", "last good status kept"); eq(p.chatbotFeature, true, "snapshot kept after rejected push");
ok(/last licence push failed/.test(p.renewalGuidance.text), "guidance mentions failed push");

// expiry / past-due / trial / cancelled through real pushes
r = await pushI({ status: "EXPIRED", validUntil: iso(Date.now() - 10 * DAY), chatbot: true });
p = (await licenceSummary(I.clientId)).parentLicence;
eq(p.displayStatus, "expired", "expired display"); eq(p.expired, true, "expired flag");
eq(p.daysRemaining, -10, "expired days"); eq(p.renewalGuidance.action, "renew-parent-licence", "expired guidance");
r = await pushI({ status: "PAST_DUE", validUntil: iso(Date.now() - 3 * DAY), chatbot: true });
p = (await licenceSummary(I.clientId)).parentLicence;
eq(p.displayStatus, "past-due", "past-due display"); eq(p.mode, "LICENSED", "past-due grace licensed");
r = await pushI({ status: "TRIAL", validUntil: iso(Date.now() + 10 * DAY), chatbot: true });
p = (await licenceSummary(I.clientId)).parentLicence;
eq(p.displayStatus, "trial", "trial display"); eq(p.daysRemaining, 10, "trial days");
r = await pushI({ status: "CANCELLED", validUntil: iso(Date.now() + 30 * DAY), chatbot: true });
p = (await licenceSummary(I.clientId)).parentLicence;
eq(p.displayStatus, "cancelled", "cancelled display"); eq(p.mode, "LICENSED", "cancelled paid period licensed");

// key rebind clears the captured snapshot (previous parent must not linger)
r = await call("PATCH", `/api/dev/clients/${I.id}`, { headers: T, body: { licenceKey: "parent-project-key-NEW" } });
eq(r.s, 200, "rebind ok: " + JSON.stringify(r.j));
eq(r.j.data.parentLicence.chatbotFeature, null, "rebind clears chatbotFeature");
eq(r.j.data.parentLicence.source.projectId, null, "rebind clears parent source");
eq(rowI().config.license.parentFeatures, undefined, "parentFeatures removed at rest");

// outsider: push identity keys ignored, nothing parent stored, NA everywhere
r = await call("POST", "/api/dev/clients", { headers: T, body: {
  name: "Outsider Shop", businessType: "shop", mode: "outsider", licenceKey: "wc-outsider-key-1",
  domain: "shop.outsider.example.com", features: { chatbot: true },
} });
eq(r.s, 201, "outsider create"); const O = r.j.data;
eq(O.parentLicence.displayStatus, "not-applicable", "outsider create NA");
eq(O.parentLicence.source.type, "own-project", "outsider source own-project");
r = await call("POST", `/api/internal/license-sync/${O.clientId}`, {
  body: { status: "ACTIVE", validUntil: iso(Date.now() + 90 * DAY), chatbot: false, projectId: "own-1", projectName: "Own" },
  headers: { authorization: "Bearer wc-outsider-key-1" } });
eq(r.s, 200, "outsider push ok");
ok(!r.j.appliedFields.includes("projectId") && r.j.ignoredFields.includes("projectId"), "outsider identity keys ignored");
const rowO = stores.clientConfig.find((c) => c.clientKey === O.clientId);
eq(rowO.config.license.parentFeatures, undefined, "outsider stores no parentFeatures");
eq(rowO.config.license.parentSource, undefined, "outsider stores no parentSource");
p = (await licenceSummary(O.clientId)).parentLicence;
eq(p.displayStatus, "not-applicable", "outsider portal NA"); eq(p.status, null, "outsider status not leaked as parent");
eq(viewOf(rowO).parentLicence.displayStatus, "not-applicable", "outsider dev view NA");

// portal licence view model fields: insider explicit, actual cap, included split
{
  const sum = await licenceSummary(I.clientId);
  eq(sum.clientMode, "insider", "portal clientMode insider");
  eq(sum.licenceCommander, "embedded", "portal commander embedded");
  eq(sum.monthlyMessageCap, 500, "portal actual cap 500 (not Unlimited)");
  eq(sum.capUnlimited, false, "portal cap not unlimited");
  eq(sum.features.find((f) => f.key === "chatbot").included, true, "chatbot included");
  eq(sum.features.find((f) => f.key === "chatbotShopping").included, false, "shopping not included");
  eq(sum.features.find((f) => f.key === "chatbotMonthlyMessages").value, 500, "cap feature value actual");
  const osum = await licenceSummary(O.clientId);
  eq(osum.clientMode, "outsider", "portal clientMode outsider");
  eq(osum.monthlyMessageCap, null, "outsider no cap set");
  eq(osum.capUnlimited, true, "outsider truly unlimited (no cap set)");
}

// admin-only row: NA in both surfaces
const adm = { id: "adm-1", clientKey: "admin-only-client-1", shopName: "Admin Shop", licenceCommander: "admin-only",
  licenseStatus: "ACTIVE", validUntil: null, businessType: "shop", allowedDomains: ["adm.example.com"],
  features: { chatbot: true }, config: { domain: "adm.example.com", license: { managedBy: "manual" } },
  createdAt: new Date() };
stores.clientConfig.push(adm);
eq(viewOf(adm).parentLicence.displayStatus, "not-applicable", "admin dev view NA");
eq(viewOf(adm).parentLicence.source.type, "admin-only", "admin source type");
p = (await licenceSummary(adm.clientKey)).parentLicence;
eq(p.displayStatus, "not-applicable", "admin portal NA"); eq(p.hasParentLicence, false, "admin has=false");
// env client portal summary NA too
p = (await licenceSummary("env-legacy-client-1")).parentLicence;
eq(p.displayStatus, "not-applicable", "env portal NA");

server.close();
console.log(`parent-licence-status: ${n} assertions pass`);
