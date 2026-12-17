// Licence key model (owner correction 17 Dec): embedded = parent project
// key, standalone = own project key, admin-only = none; shared env legacy only.
import assert from "node:assert";
import fs from "node:fs";
delete process.env.WEBCRAFT_LICENSE_KEY;
const { commanderOf, licenceKeySourceOf, hashLicenceKey, verifyWebcraftKey } =
  await import("../dist/app/modules/License/license.sync.js");
const emb = { licenceCommander: "embedded", config: { license: { webcraftKeyHash: hashLicenceKey("parent-key") } } };
const std = { licenceCommander: "webcraft-standalone", config: { license: { webcraftKeyHash: hashLicenceKey("own-key") } } };
const adm = { licenceCommander: "admin-only", config: { license: { managedBy: "manual" } } };
assert.equal(commanderOf(emb), "embedded"); assert.equal(licenceKeySourceOf(emb), "parent-project");
assert.equal(commanderOf(std), "webcraft-standalone"); assert.equal(licenceKeySourceOf(std), "own-project");
assert.equal(commanderOf(adm), "admin-only"); assert.equal(licenceKeySourceOf(adm), "none");
assert.equal(licenceKeySourceOf({ licenceCommander: "embedded", config: {} }), "legacy-shared");
// No shared env key: unknown/unbound push without key = 401 required, not 503 global-key
let status, body;
const req = { headers: {}, params: {}, query: {}, body: { clientKey: "unknown-client-1" }, header: () => "" };
const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
await verifyWebcraftKey(req, res, () => { status = 200; });
assert.equal(status, 401); assert.equal(body.code, "LICENCE_KEY_REQUIRED");
assert.match(body.message, /parent project/); assert.match(body.message, /legacy fallback/);
// Source guards: admin-only 403, bound key never falls back to shared
const src = fs.readFileSync(new URL("../src/app/modules/License/license.sync.ts", import.meta.url), "utf8");
assert.match(src, /ADMIN_ONLY_CLIENT/); assert.match(src, /parent product project's licence key/);
const plat = fs.readFileSync(new URL("../src/app/modules/Platform/platform.service.ts", import.meta.url), "utf8");
assert.match(plat, /licenceCommander/); assert.match(plat, /parent-project/);
for (const f of ["../README.md", "../WEBCRAFT-CONNECT.md", "../.env.example"]) {
  const t = fs.readFileSync(new URL(f, import.meta.url), "utf8");
  assert.match(t, /parent/i, f); assert.match(t, /legacy.*fallback/i, f);
  assert.doesNotMatch(t, /Shared key:\*\* `WEBCRAFT_LICENSE_KEY`/, f);
}
console.log("licence-key-modes: all assertions pass");
