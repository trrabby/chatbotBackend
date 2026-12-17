// V7 cleanup + schema — static assertions + helper behaviour (mocked delegates).
// Run after `npx tsc` (helpers import from dist, like the other suites).
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
const root = process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const exists = (p) => fs.existsSync(path.join(root, p));
let n = 0; const ok = (cond, msg) => { assert.ok(cond, msg); n++; };

/* ── removals ── */
ok(!exists("public/admin-classic.html"), "admin-classic.html deleted");
const appTs = read("src/app.ts");
ok(!appTs.includes("admin/classic") && !appTs.includes("admin-classic"), "/admin/classic route removed");
const adminHtml = read("public/admin.html");
ok(!adminHtml.includes("x-chatbot-admin-key"), "no service-key header in admin.html");
ok(!/Admin key \(one shop\)|store\.set\("key"/.test(adminHtml), "no admin-key human login UI");
ok(adminHtml.includes("/api/dev/login"), "developer login kept");
ok(adminHtml.includes("Fallback console"), "fallback note in admin");
for (const f of ["V3.1-CHANGES.md","V4-CHANGES.md","V5.4-CHANGES.md","INTEGRATION-TEST-CHECKLIST.md","FEATURE-CHECKLIST-V5.5.md"])
  ok(!exists(f), `${f} deleted`);
ok(exists("V5.5-CHANGES.md") && exists("V6-CHANGES.md") && exists("V7-CHANGES.md"), "recent changes kept");
ok(exists("shop-patch/SHOP-PATCH.md") && exists("store-integration/ChatbotEmbed.tsx"), "shop-patch/store-integration kept (referenced by README/install)");
const adminAuth = read("src/app/modules/Admin/admin.auth.ts");
ok((adminAuth.match(/isDeveloperRequest\(req\)/g) || []).length === 1, "duplicate isDeveloperRequest removed");
ok(adminAuth.includes("server service key") && adminAuth.includes("x-chatbot-admin-key"), "service-key guard kept + renamed");
ok(read("src/app/routes/index.ts").includes("DEPRECATED alias of /dev/memory"), "admin/memory alias kept + deprecated");
ok(read("src/app/routes/index.ts").includes('router.use("/internal", PlatformRoutes)'), "internal provision/report alias mount");
for (const p of ["public/portal.html", "public/setup.html", "public/home.html"])
  ok(read(p).includes("separate frontend"), `${p} fallback note`);

/* ── schema ── */
const schema = read("prisma/schema.prisma");
for (const m of ["OwnerUser","OwnerSession","ClientConnector","LicenceSnapshot","LicenceHistory",
  "ChannelIdentity","OrderIntent","UsageDaily","UsageMonthly","WebhookEvent","BackgroundJob",
  "ExportJob","RateLimitBucket","ApiKey"])
  ok(new RegExp(`model ${m} \\{`).test(schema), `model ${m}`);
for (const frag of ['status        String    @default("active")', "businessType", "timezone", "deletedAt",
  "source    String", "updatedBy", "sourceId", "indexStatus", "externalId", "lastMessageAt",
  "@@unique([provider, eventId])", "@@unique([clientKey, day, channel])",
  "@@unique([clientKey, month, channel])", "@@unique([clientKey, channel, externalId])",
  "@@unique([clientKey, type])", "keyHash    String    @unique", "dedupeKey   String?   @unique",
  "onDelete: Cascade", "onDelete: SetNull"])
  ok(schema.includes(frag), `schema contains ${frag}`);

/* ── migration ── */
const mig = read("prisma/migrations/20261218000000_v7_schema/migration.sql");
ok(!/DROP\s+(TABLE|COLUMN)/i.test(mig), "migration drops nothing");
for (const frag of ["CREATE TABLE IF NOT EXISTS \"owner_users\"", "CREATE TABLE IF NOT EXISTS \"webhook_events\"",
  "CREATE TABLE IF NOT EXISTS \"usage_daily\"", "CREATE TABLE IF NOT EXISTS \"background_jobs\"",
  "CREATE TABLE IF NOT EXISTS \"api_keys\"", "ADD COLUMN IF NOT EXISTS \"status\"",
  "INSERT INTO \"licence_snapshots\"", "INSERT INTO \"licence_history\"",
  "INSERT INTO \"channel_identities\"", "INSERT INTO \"client_connectors\"",
  "INSERT INTO \"usage_daily\"", "INSERT INTO \"usage_monthly\"",
  "ON CONFLICT", "lastMessageAt", "indexStatus"])
  ok(mig.includes(frag), `migration contains ${frag}`);

/* ── docs / contract / env sync ── */
const contract = read("API-CONTRACT.md");
ok(contract.includes("Deprecated") && contract.includes("/api/admin/memory"), "contract documents deprecated alias");
ok(contract.includes("server service key") && contract.includes("Licence keys added in V7: none"), "contract auth + no licence keys");
const schemaDoc = read("SCHEMA.md");
ok(schemaDoc.includes("```mermaid") && schemaDoc.includes("Retention") && schemaDoc.includes("backfill"), "SCHEMA.md diagram/retention/backfill");
ok(read("FEATURE-CHECKLIST.md").includes("V7-01") && read("FEATURE-CHECKLIST.md").includes("Licence keys added in V7: none"), "checklist V7 section");
const envKeys = new Set([...read(".env.example").matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
const readmeKeys = new Set([...read("README.md").matchAll(/^\| `([A-Z][A-Z0-9_]+)` \|/gm)].map((m) => m[1]));
// Every .env.example key is documented in the README env table (README also
// has error-code tables with the same row shape, so counts need not match).
ok([...envKeys].every((k) => readmeKeys.has(k)), `env sync ${envKeys.size} env keys documented`);
ok(!read("README.md").includes("Admin key (one shop)"), "README admin-key login removed");

/* ── helpers (mocked Prisma delegates, no DB) ── */
process.env.DEV_USERNAME = "owner1"; process.env.DEV_PASSWORD = "plain-secret"; delete process.env.DEV_PASSWORD_HASH;
const { prisma } = await import("../dist/shared/prisma.js");
const seen = new Set();
prisma.webhookEvent = {
  create: async ({ data }) => { const k = data.provider + "|" + data.eventId;
    if (seen.has(k)) { const e = new Error("Unique constraint failed"); e.code = "P2002"; throw e; }
    seen.add(k); return { id: "we1", ...data }; },
  updateMany: async () => ({ count: 1 }),
};
const upserts = [];
prisma.usageDaily = { upsert: async (a) => { upserts.push(["daily", a]); return {}; } };
prisma.usageMonthly = { upsert: async (a) => { upserts.push(["monthly", a]); return {}; } };
let ownerRow = null;
prisma.ownerUser = { upsert: async ({ create, update }) => { ownerRow = ownerRow ? { ...ownerRow, ...update } : { ...create, id: "own1" }; return ownerRow; } };

const v7 = await import("../dist/app/modules/Platform/platform.v7.js");
const c1 = await v7.claimWebhookEvent("facebook", "evt1", { channel: "facebook" });
const c2 = await v7.claimWebhookEvent("facebook", "evt1", { channel: "facebook" });
ok(c1.claimed && c1.persisted, "first webhook claim wins");
ok(!c2.claimed && c2.persisted, "duplicate webhook claim refused");
ok(v7.webhookEventIdFor(Buffer.from("{}"), "sha256=a") === v7.webhookEventIdFor(Buffer.from("{}"), "sha256=a"), "webhook event id stable");
ok(v7.webhookEventIdFor(Buffer.from("{}"), "sha256=a") !== v7.webhookEventIdFor(Buffer.from("{}"), "sha256=b"), "forged signature gets different event id");
ok(await v7.recordUsage("client-a", { messages: 1, userMessages: 1 }, "messenger"), "recordUsage ok");
ok(upserts.length === 4, "usage dual-write daily+monthly x channel+all");
ok(!(await v7.recordUsage("", { messages: 1 })), "recordUsage refuses empty clientKey");
const owner = await v7.bootstrapOwnerFromEnv();
ok(owner?.id === "own1" && ownerRow.username === "owner1", "owner bootstrap upserts");
ok(ownerRow.passwordHash === null, "plain DEV_PASSWORD never stored");
ok(v7.hashApiKey("k") !== "k" && v7.apiKeyPrefixOf("abcdefghijklmnop") === "abcdefghijkl", "api key hash/prefix");

console.log(`v7-schema-cleanup: ${n} assertions passed`);
