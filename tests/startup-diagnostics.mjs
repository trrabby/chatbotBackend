// Startup diagnostics: platform (optional-WebCraft) model, no legacy
// single-shop checks. Run after `npx tsc` (compiled dist).
import assert from "node:assert";

// Fresh platform install: no WebCraft key, no legacy single-shop env.
delete process.env.WEBCRAFT_LICENSE_KEY;
delete process.env.CHATBOT_CLIENT_KEY;
delete process.env.SHOP_API_BASE_URL;
delete process.env.FB_PAGE_ID;
process.env.LICENSE_MODE = "enforce";
process.env.DEV_USERNAME = "developer";
process.env.DEV_PASSWORD_HASH = "scrypt:" + "0".repeat(32) + ":" + "0".repeat(128); // valid format
process.env.SETTINGS_ENCRYPTION_KEY = "test-encryption-key";
process.env.FRONTEND_URL = "https://chat.example.com";
process.env.BACKEND_PUBLIC_URL = "https://chatbotapi.example.com";

const { SetupService, formatSetupReport } = await import("../dist/app/modules/Setup/setup.service.js");
const status = await SetupService.getStatus();
const report = formatSetupReport(status, 5500);
const ids = status.checks.map((c) => c.id);

// Platform checks present
for (const id of ["server", "database", "license_mode", "webcraft", "owner_login", "encryption", "frontend", "service_key"])
  assert.ok(ids.includes(id), `missing check ${id}`);
// Legacy single-shop checks gone
for (const id of ["client_key", "shop_url", "shop_reachable", "shop_config_secret", "ai_vision", "web_search", "product_index", "facebook"])
  assert.ok(!ids.includes(id), `legacy check still present: ${id}`);
// No legacy strings anywhere in the report
for (const bad of ["CHATBOT_CLIENT_KEY", "SHOP_API_BASE_URL", "localhost:5100", "shop-patch", "FB_PAGE", "/setup", "this shop", "Chatbot setup"])
  assert.ok(!report.includes(bad), `legacy string in report: ${bad}`);
// WebCraft optional: unset is OK, never an error
const webcraft = status.checks.find((c) => c.id === "webcraft");
assert.equal(webcraft.status, "ok");
assert.match(webcraft.detail, /admin-only/i);
// Owner login + encryption configured = ok; licence enforce = ok
const ownerLogin = status.checks.find((c) => c.id === "owner_login");
assert.equal(ownerLogin.status, "ok");
assert.match(ownerLogin.detail, /developer/);          // configured username shown
assert.match(ownerLogin.detail, /hash format valid/);  // credential type + format
assert.equal(status.checks.find((c) => c.id === "encryption").status, "ok");
assert.equal(status.checks.find((c) => c.id === "license_mode").status, "ok");
// Only true blockers can make overall action_needed: here database may be
// down in CI (no DB) — every error must be a blocker id.
const blockers = new Set(["database", "migrations", "owner_login", "encryption", "setup"]);
for (const c of status.checks.filter((c) => c.status === "error"))
  assert.ok(blockers.has(c.id), `non-blocker error: ${c.id}`);
assert.match(report, /Chatbot platform/);
assert.match(report, /port 5500/);
assert.match(report, /chat\.example\.com\/owner/);
assert.match(report, /FRONTEND_URL=https:\/\/chat\.example\.com/);
assert.match(report, /BACKEND_PUBLIC_URL=https:\/\/chatbotapi\.example\.com/);
console.log(`startup-diagnostics: ${status.checks.length} checks, overall=${status.overall} — PASS`);
console.log(report);
process.exit(0);
