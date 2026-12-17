// Owner Console dev-login diagnostics (17 Dec 2026 401 report).
// Run after `npx tsc` (compiled dist). Covers: valid colon hash, legacy $
// hash, $$-escaped hash, Dokploy-mangled hash, plain DEV_PASSWORD,
// username mismatch, password mismatch, credential info for startup log.
import assert from "node:assert";

const auth = await import("../dist/app/modules/Developer/dev.auth.js");
const { hashPassword, verifyPassword, hashFormat, diagnoseCredentials, developerCredentialInfo } = auth;

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log("ok -", label); };
const setEnv = (o) => {
  for (const k of ["DEV_USERNAME", "DEV_PASSWORD_HASH", "DEV_PASSWORD"]) delete process.env[k];
  Object.assign(process.env, o);
};

const PW = "correct-horse-10";
const colon = hashPassword(PW);
ok(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/.test(colon), "new hash is colon form (no $, Dokploy-safe)");
ok(hashFormat(colon) === "valid" && verifyPassword(PW, colon), "colon hash valid + verifies");
ok(!verifyPassword("wrong-password", colon), "colon hash rejects wrong password");

const dollar = colon.replaceAll(":", "$");
ok(hashFormat(dollar) === "valid" && verifyPassword(PW, dollar), "legacy $ hash still verifies");
const escaped = dollar.replaceAll("$", "$$");
ok(hashFormat(escaped) === "valid" && verifyPassword(PW, escaped), "$$-escaped hash normalised + verifies");
ok(verifyPassword(PW, `"${colon}"`), "quoted env hash still verifies");

// Dokploy interpolation mangling: $salt/$hash eaten
for (const mangled of ["scrypt$", "scrypt$$", "scrypt$abc", "scrypt:xyz:123", "scrypt$00$00", "not-a-hash", colon.slice(0, 60)])
  ok(hashFormat(mangled) === "invalid" && !verifyPassword(PW, mangled), `mangled hash invalid: ${mangled.slice(0, 24)}`);

// diagnose: valid hash login
setEnv({ DEV_USERNAME: "developer", DEV_PASSWORD_HASH: colon });
ok(diagnoseCredentials("developer", PW).ok, "valid hash + right credentials = OK");
ok(diagnoseCredentials(" developer ", PW).ok, "username trimmed");
let d = diagnoseCredentials("admin", PW);
ok(!d.ok && d.code === "DEV_USERNAME_MISMATCH" && d.configuredUsername === "developer", "username mismatch named + configured username shown");
d = diagnoseCredentials("developer", "wrong-password");
ok(!d.ok && d.code === "DEV_PASSWORD_MISMATCH", "password mismatch named");

// diagnose: mangled hash (the owner's 401) — even correct password
setEnv({ DEV_USERNAME: "developer", DEV_PASSWORD_HASH: "scrypt$" });
d = diagnoseCredentials("developer", PW);
ok(!d.ok && d.code === "DEV_HASH_FORMAT_INVALID", "mangled hash diagnosed, not 'wrong password'");
let info = developerCredentialInfo();
ok(info.username === "developer" && info.type === "hash" && info.hashFormat === "invalid" && !info.usable,
  "credential info: username shown, hash invalid, unusable");

// mangled hash + plain fallback: plain carries login (temporary path)
setEnv({ DEV_USERNAME: "developer", DEV_PASSWORD_HASH: "scrypt$", DEV_PASSWORD: PW });
ok(diagnoseCredentials("developer", PW).ok, "plain DEV_PASSWORD works despite mangled hash");
info = developerCredentialInfo();
ok(info.type === "hash+plain" && info.hashFormat === "invalid" && info.usable, "credential info hash+plain usable");

// plain only
setEnv({ DEV_USERNAME: "developer", DEV_PASSWORD: PW });
ok(diagnoseCredentials("developer", PW).ok, "plain-only login OK");
ok(diagnoseCredentials("developer", "nope-nope-nope").code === "DEV_PASSWORD_MISMATCH", "plain wrong password named");
info = developerCredentialInfo();
ok(info.type === "plain" && info.hashFormat === null && info.usable, "credential info plain");

// not configured
setEnv({});
ok(diagnoseCredentials("developer", PW).code === "DEV_LOGIN_NOT_CONFIGURED", "not configured named");
ok(developerCredentialInfo().type === "none", "credential info none");

console.log(`\ndev-login-diagnostics: ${passed} assertions — PASS`);
process.exit(0);
