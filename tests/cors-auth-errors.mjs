// CORS + auth/error-envelope regression (17 Dec 2026 owner-login fix).
// Boots the COMPILED app (run `npx tsc` first) with an unreachable DB and
// asserts the exact browser contract: Origin reflected (never "*") with
// credentials, OPTIONS preflight answered, and every error body shaped
// { success:false, message, code }.
import assert from "node:assert";

process.env.PORT = "5500";
process.env.NODE_ENV = "production";
process.env.DATABASE_URL = "postgresql://u:p@127.0.0.1:1/chatbot?schema=public&connect_timeout=2";
process.env.DEV_USERNAME = "owner-test";
process.env.DEV_PASSWORD = "owner-test-password";
process.env.DEV_TOKEN_SECRET = "test-token-secret";
process.env.WEBCRAFT_LICENSE_KEY = "test-licence-key";
process.env.CHATBOT_FRONTEND_URL = "https://chat.example.com";
delete process.env.CORS_ORIGINS;

const appModule = await import("../dist/app.js");
const app = appModule.default?.default || appModule.default;
const { corsOptionsFromEnv, errorCodeForStatus, errorEnvelopeMiddleware, globalErrorHandler } =
  await import("../dist/shared/http.js");

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log("ok -", label); };

// code mapping the frontend classifies on
assert.equal(errorCodeForStatus(401), "UNAUTHORIZED");
assert.equal(errorCodeForStatus(403), "FORBIDDEN");
assert.equal(errorCodeForStatus(404), "NOT_FOUND");
assert.equal(errorCodeForStatus(500), "INTERNAL_ERROR");
assert.equal(errorCodeForStatus(503), "SERVICE_UNAVAILABLE");
passed += 5; console.log("ok - error code mapping 401/403/404/500/503");

// CORS allowlist semantics (unit)
const originAllowed = (opts, origin) => new Promise((res) => opts.origin(origin, (_e, v) => res(v)));
ok(await originAllowed(corsOptionsFromEnv({}), "https://shop.example.com"), "unset CORS_ORIGINS reflects any origin (widget)");
ok(await originAllowed(corsOptionsFromEnv({ CHATBOT_FRONTEND_URL: "https://chat.example.com" }), "https://shop.example.com"),
  "CHATBOT_FRONTEND_URL alone does not restrict CORS");
const restricted = corsOptionsFromEnv({ CORS_ORIGINS: "https://chat.example.com", CHATBOT_FRONTEND_URL: "https://owner.example.com" });
ok(await originAllowed(restricted, "https://chat.example.com"), "allowlisted origin reflected");
ok(await originAllowed(restricted, "https://owner.example.com"), "frontend origin joins explicit allowlist");
ok(await originAllowed(restricted, "http://localhost:3500"), "loopback reflected for local frontend");
ok(!(await originAllowed(restricted, "https://evil.example.com")), "unlisted origin not reflected when CORS_ORIGINS set");
ok(await originAllowed(restricted, undefined), "no-Origin server callers allowed");
assert.equal(restricted.credentials, true); passed++; console.log("ok - credentials:true");

// envelope middleware fills code/message for 403/500/503 bodies from any module
for (const [status, code] of [[403, "FORBIDDEN"], [500, "INTERNAL_ERROR"], [503, "SERVICE_UNAVAILABLE"]]) {
  const res = { statusCode: status, body: null, json(b) { this.body = b; return this; } };
  errorEnvelopeMiddleware({}, res, () => {});
  res.json({ success: false });
  assert.equal(res.body.code, code); assert.ok(res.body.message.length > 0);
}
passed += 3; console.log("ok - envelope fills 403/500/503 code+message");

// global handler never leaks 5xx internals
{
  const res = { statusCode: 0, body: null, headersSent: false,
    status(s) { this.statusCode = s; return this; }, json(b) { this.body = b; return this; } };
  const orig = console.error; console.error = () => {};
  globalErrorHandler(new Error("db password=hunter2 exploded"), {}, res, () => {});
  console.error = orig;
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.code, "INTERNAL_ERROR");
  assert.ok(!JSON.stringify(res.body).includes("hunter2"));
  passed++; console.log("ok - global 500 sanitised + coded");
}

const server = app.listen(0);
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}`;
const ORIGIN = "https://chat.example.com";
try {
  // OPTIONS preflight for the frontend login (credentials:include shape)
  let r = await fetch(`${base}/api/dev/login`, { method: "OPTIONS", headers: {
    Origin: ORIGIN, "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "authorization,content-type" } });
  ok(r.status === 204, `preflight 204 (got ${r.status})`);
  ok(r.headers.get("access-control-allow-origin") === ORIGIN, "preflight reflects Origin, not *");
  ok(r.headers.get("access-control-allow-credentials") === "true", "preflight allow-credentials true");
  ok((r.headers.get("access-control-allow-methods") || "").includes("POST"), "preflight allow-methods includes POST");
  ok((r.headers.get("access-control-allow-headers") || "").toLowerCase().includes("authorization"), "preflight allow-headers includes authorization");

  // wrong owner credentials -> readable 401 envelope + CORS headers
  r = await fetch(`${base}/api/dev/login`, { method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ username: "owner-test", password: "wrong" }) });
  let body = await r.json();
  ok(r.status === 401 && body.success === false && body.code === "DEV_PASSWORD_MISMATCH" && !!body.message,
    `wrong login 401 specific code {success:false,message,code} (got ${r.status} ${JSON.stringify(body)})`);
  ok(r.headers.get("access-control-allow-origin") === ORIGIN, "401 reflects Origin");
  ok(r.headers.get("access-control-allow-credentials") === "true", "401 allow-credentials true");
  r = await fetch(`${base}/api/dev/login`, { method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ username: "not-the-owner", password: "owner-test-password" }) });
  body = await r.json();
  ok(r.status === 401 && body.code === "DEV_USERNAME_MISMATCH" && body.message.includes("owner-test"),
    `username mismatch 401 named (got ${r.status} ${body.code})`);

  // correct owner credentials -> 200 token (DB bootstrap is best-effort)
  r = await fetch(`${base}/api/dev/login`, { method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ username: "owner-test", password: "owner-test-password" }) });
  body = await r.json();
  ok(r.status === 200 && body.success === true && !!body.data?.token, `owner login 200 + token (got ${r.status})`);

  // unauthenticated owner + portal surfaces -> 401 coded
  for (const path of ["/api/dev/me", "/api/portal/me"]) {
    r = await fetch(`${base}${path}`, { headers: { Origin: ORIGIN } });
    body = await r.json();
    ok(r.status === 401 && typeof body.code === "string" && body.code.length > 0 && body.success === false, `${path} 401 coded (${body.code})`);
  }

  // unknown route -> JSON 404 coded (was Express HTML), CORS headers present
  r = await fetch(`${base}/api/does-not-exist`, { headers: { Origin: ORIGIN } });
  body = await r.json();
  ok(r.status === 404 && body.code === "NOT_FOUND" && body.success === false && !!body.message, "unknown route 404 coded JSON");
  ok(r.headers.get("access-control-allow-origin") === ORIGIN, "404 reflects Origin");

  // malformed JSON -> 400 coded
  r = await fetch(`${base}/api/dev/login`, { method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: "{not json" });
  body = await r.json();
  ok(r.status === 400 && body.code === "BAD_REQUEST", `malformed JSON 400 coded (got ${r.status})`);

  // licence sync wrong key -> clean 401, synced:false kept + success/code added
  r = await fetch(`${base}/api/internal/license-sync`, { method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer wrong-key" },
    body: JSON.stringify({ clientKey: "test-client", status: "ACTIVE" }) });
  body = await r.json();
  ok(r.status === 401 && body.synced === false && body.success === false && body.code === "INVALID_LICENCE_KEY",
    `licence-sync wrong key 401 coded (got ${r.status} ${JSON.stringify(body)})`);

  // health with DB down -> 503 coded with message
  r = await fetch(`${base}/api/health`, { headers: { Origin: ORIGIN } });
  body = await r.json();
  ok(r.status === 503 && body.success === false && body.code === "SERVICE_UNAVAILABLE" && !!body.message,
    `health DB-down 503 coded (got ${r.status} ${JSON.stringify(body)})`);
  ok(r.headers.get("access-control-allow-origin") === ORIGIN, "health reflects Origin");

  // generic root stays plain text
  r = await fetch(`${base}/`);
  ok(r.status === 200 && (await r.text()) === "Chatbot backend server is running at port 5500", "generic root plain text");
} finally {
  server.close();
}
console.log(`\ncors-auth-errors: ${passed} assertions passed`);
