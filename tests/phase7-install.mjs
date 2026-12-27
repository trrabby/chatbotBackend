// Phase 7 backend/widget install surfaces (26 Dec 2026, LOCAL ONLY):
// embed duplicate/language/show guards in a REAL headless Chromium on fresh
// HTML pages, history restore, SDK client-secret + frontend SSO URL from
// shipped dist, CLI init canonical snippet + ping live against a local
// server, canonical snippet shape across backend/CLI/SDK/README.
// Run AFTER: npx tsc && npm run build:widget && npm run build:packages
//   node tests/phase7-install.mjs   (browser section skips if no Chromium)
import assert from "node:assert";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
Object.assign(process.env, { SETTINGS_CACHE_TTL_MS: "0", LICENSE_MODE: "enforce" });
delete process.env.DATABASE_URL;
let n = 0, skipped = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log("ok -", m); };
const eq = (a, b, m) => { assert.equal(a, b, m); n++; console.log("ok -", m); };
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");

/* ── versions + shipped dist ── */
eq(read("public/embed/widget.version").trim(), "6.6.0", "widget bundle version 6.6.0");
ok(read("widget/ChatWidget.tsx").includes('WIDGET_VERSION = "6.6.0"'), "widget source version");
ok(read("src/app/modules/Developer/widget.version.ts").includes('"6.6.0"'), "backend current widget version");
for (const pkg of ["chatbot-server", "chatbot-widget", "chatbot-cli"]) {
  eq(JSON.parse(read(`packages/${pkg}/package.json`)).version, "6.6.0", `${pkg} version 6.6.0`);
}
for (const pkg of ["chatbot-server", "chatbot-widget"]) {
  ok(fs.existsSync(new URL(`../packages/${pkg}/dist/index.js`, import.meta.url)), `${pkg} shipped dist/index.js exists`);
  ok(fs.existsSync(new URL(`../packages/${pkg}/dist/index.d.ts`, import.meta.url)), `${pkg} shipped dist/index.d.ts exists`);
  ok(read(".gitignore").includes(`!packages/${pkg}/dist/**`), `${pkg} dist un-ignored for shipping`);
  eq(JSON.parse(read(`packages/${pkg}/package.json`)).scripts.prepack, "npm run build", `${pkg} prepack rebuilds dist`);
}

/* ── canonical snippet: backend generator == SDK == CLI shape == README ── */
const { buildInstallSnippet } = await import("../dist/shared/install-snippet.js");
const backendSnippet = buildInstallSnippet("ck_1", "https://chatbotapi.example.com").snippet;
eq(backendSnippet, `<script src="https://chatbotapi.example.com/embed/widget.js" data-chatbot-key="ck_1" data-api-url="https://chatbotapi.example.com/api" async></script>`, "backend canonical snippet");
const sdk = await import("../packages/chatbot-server/dist/index.js");
eq(sdk.embedSnippet({ baseUrl: "https://chatbotapi.example.com", clientKey: "ck_1" }), backendSnippet, "SDK embedSnippet == backend canonical");
eq(sdk.embedSnippet({ baseUrl: "https://chatbotapi.example.com/api", clientKey: "ck_1" }, { language: "bn", show: false }),
  `<script src="https://chatbotapi.example.com/embed/widget.js" data-chatbot-key="ck_1" data-api-url="https://chatbotapi.example.com/api" data-language="bn" data-show="false" async></script>`,
  "SDK snippet language/show guards");
const readme = read("README.md");
ok(readme.includes(`data-chatbot-key="<clientID>" data-api-url="https://chatbotapi.example.com/api" async`), "README canonical snippet");
ok(!readme.includes("ChatbotWidget.mount({\n      clientKey"), "README has no non-canonical manual-mount snippet");
ok(readme.includes("Install (website widget) — under 5 minutes"), "README install <5min section");
ok(readme.includes("allowed-domains list"), "README states domain prerequisite");
ok(readme.includes("private") && readme.includes("copy the one file"), "README private-package truth + copy-one-file path");
ok(read("widget/INSTALL.md").includes('data-show="false"'), "widget INSTALL show guard documented");

/* ── component guards (source contract, both copies identical) ── */
eq(read("widget/ChatbotEmbed.tsx"), read("store-integration/ChatbotEmbed.tsx"), "ChatbotEmbed copies identical");
for (const [name, src] of [["ChatbotEmbed", read("widget/ChatbotEmbed.tsx")], ["chatbot-widget pkg", read("packages/chatbot-widget/src/index.tsx")]]) {
  ok(src.includes("[api, show]") || src.includes("[apiUrl, show]"), `${name}: show is a mount dependency (toggle back mounts)`);
  ok(src.includes("show === false") || src.includes("!show"), `${name}: show=false mounts nothing`);
}
const widgetSrc = read("widget/ChatWidget.tsx");
ok(widgetSrc.includes("normaliseWidgetLanguage"), "widget language normaliser");
ok(widgetSrc.includes("/chat/history?sessionId="), "widget history restore fetch");
ok(widgetSrc.includes("interactedRef"), "history never overwrites a sent message");
for (const [f, min] of [["cards: safeCards(j?.data?.cards, j?.data?.reply)", 3], ["sources: safeSources(j?.data?.sources)", 3], ["checkoutUrl: j?.data?.cart?.checkoutUrl", 2]]) {
  ok(widgetSrc.split(f).length - 1 >= min, `photo/text/action parity field kept: ${f}`);
}
ok(read("src/app/modules/ImageSearch/imagesearch.controller.ts").includes("language:"), "image-search accepts language");
ok(!read("widget/embed-entry.tsx").includes("serviceWorker"), "embed registers no service worker");

/* ── SDK config / SSO ── */
const cfg = sdk.chatbotConfigFromEnv({
  CHATBOT_BASE_URL: "https://chatbotapi.example.com/api", CHATBOT_FRONTEND_URL: "https://chatbot.example.com/",
  CHATBOT_CLIENT_KEY: "ck_1", CHATBOT_CLIENT_SECRET: "cs_test", PORTAL_SSO_SECRET: "s3cret",
});
eq(cfg.baseUrl, "https://chatbotapi.example.com", "SDK baseUrl strips /api");
eq(cfg.frontendUrl, "https://chatbot.example.com", "SDK frontendUrl from env");
eq(cfg.clientSecret, "cs_test", "SDK clientSecret from env");
const sso = sdk.portalSsoUrl(cfg, { clientKey: "ck_1", email: "owner@example.com", role: "owner" });
ok(sso.startsWith("https://chatbot.example.com/portal?sso="), "SSO URL on FRONTEND origin");
ok(!sso.startsWith("https://chatbotapi.example.com"), "SSO URL never on backend base");
const claims = sdk.verifyPortalSsoToken("s3cret", decodeURIComponent(sso.split("sso=")[1]));
eq(claims.clientKey, "ck_1", "SSO token verifies, clientKey claim");
assert.throws(() => sdk.portalSsoUrl({ ...cfg, frontendUrl: undefined }, { clientKey: "ck_1", email: "o@example.com" }), /frontendUrl is required/);
n++; console.log("ok - SSO without frontendUrl throws (no silent backend fallback)");

/* ── backend guard: verified client secret satisfies domain allowlist ── */
const { prisma } = await import("../dist/shared/prisma.js");
const { publicClientGuard, clientSecretOk, hashClientSecret, invalidateAllowedDomains } =
  await import("../dist/app/modules/Platform/public.guard.js");
prisma.clientConfig = { findUnique: async () => ({ allowedDomains: ["allowed.example.com"], config: { clientSecret: { hash: hashClientSecret("cs_good"), revokedAt: null } } }) };
eq(clientSecretOk({ secretHash: hashClientSecret("cs_good"), secretRevoked: false }, "cs_good"), "ok", "clientSecretOk ok");
eq(clientSecretOk({ secretHash: hashClientSecret("cs_good"), secretRevoked: false }, "cs_bad"), "invalid", "clientSecretOk invalid");
async function guard(headers) {
  invalidateAllowedDomains();
  let status = 0, body = null, nexted = false;
  const req = { header: (h) => headers[h.toLowerCase()], query: {}, body: {}, ip: "127.0.0.1" };
  const res = { setHeader() {}, status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  await publicClientGuard(req, res, () => { nexted = true; });
  return { status, body, nexted };
}
let g = await guard({ "x-chatbot-client-key": "ck_1", origin: "https://evil.example.com" });
eq(g.status, 403, "wrong domain without secret still 403"); eq(g.body.code, "DOMAIN_NOT_ALLOWED", "domain code");
g = await guard({ "x-chatbot-client-key": "ck_1", origin: "https://evil.example.com", "x-chatbot-client-secret": "cs_good" });
ok(g.nexted, "verified client secret satisfies domain allowlist (SDK)");
g = await guard({ "x-chatbot-client-key": "ck_1", origin: "https://allowed.example.com", "x-chatbot-client-secret": "cs_bad" });
eq(g.status, 401, "wrong secret 401"); eq(g.body.code, "CLIENT_SECRET_INVALID", "secret code");
process.env.DOMAIN_ALLOWLIST_STRICT = "true";
g = await guard({ "x-chatbot-client-key": "ck_1" });
eq(g.status, 403, "strict no-Origin without secret 403");
g = await guard({ "x-chatbot-client-key": "ck_1", "x-chatbot-client-secret": "cs_good" });
ok(g.nexted, "strict no-Origin with verified secret passes (server SDK)");
delete process.env.DOMAIN_ALLOWLIST_STRICT;

/* ── history endpoint logic: tenant-scoped, cards+quote, foreign=empty ── */
const { chatHistory } = await import("../dist/app/modules/Chat/chat.history.js");
prisma.chatSession = { findUnique: async ({ where }) => where.id === "sess1" ? { id: "sess1", clientKey: "ck_1" } : null };
prisma.chatMessage = { findMany: async () => [
  { role: "assistant", content: "Here is the starter package", createdAt: new Date("2026-12-26T00:01:00Z"), metadata: { cards: [{ name: "Chatbot Starter", price: 500 }] } },
  { role: "user", content: "price?", createdAt: new Date("2026-12-26T00:00:00Z"), metadata: null },
].sort((a, b) => b.createdAt - a.createdAt) };
let hist = await chatHistory("ck_1", "sess1");
eq(hist.messages.length, 2, "history returns own session messages");
eq(hist.messages[0].content, "price?", "history chronological");
eq(hist.messages[1].cards[0].name, "Chatbot Starter", "history keeps cards");
/* Legacy turn: question+answer share one createdAt (single createMany)
   and the DB tie order returns the answer first — history must still
   put the question above the answer and drop the duplicate row. */
prisma.chatMessage = { findMany: async () => [
  { id: "cm2", role: "assistant", content: "answer", createdAt: new Date("2026-12-26T00:00:00Z"), metadata: null },
  { id: "cm1", role: "user", content: "question", createdAt: new Date("2026-12-26T00:00:00Z"), metadata: null },
  { id: "cm1", role: "user", content: "question", createdAt: new Date("2026-12-26T00:00:00Z"), metadata: null },
] };
hist = await chatHistory("ck_1", "sess1");
eq(hist.messages.map((m) => m.content).join("|"), "question|answer",
  "history equal-timestamp turn: question above answer, no duplicates");
eq(hist.messages[0].id, "cm1", "history exposes row id for client dedupe/sort");
ok(read("src/app/modules/Chat/chat.service.ts").includes("turnTs + 1"),
  "persist stamps answer after question (distinct createdAt)");
hist = await chatHistory("ck_other", "sess1");
eq(hist.messages.length, 0, "foreign client history is empty (no leak)");
hist = await chatHistory("ck_1", "nope");
eq(hist.messages.length, 0, "unknown session history empty");

/* ── local mock chatbot server: SDK live + CLI ping + fresh HTML pages ── */
const bundle = fs.readFileSync(new URL("../public/embed/widget.js", import.meta.url));
const seen = [];
const server = http.createServer((req, res) => {
  seen.push({ url: req.url, headers: req.headers, method: req.method });
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "*");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const json = (o, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (req.url === "/api/health") return json({ success: true, status: "ok", database: "ok", version: "7.0.0" });
  if (req.url === "/embed/widget.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(bundle); }
  if (req.url.startsWith("/api/license/public-config")) return json({ success: true, data: {
    enabled: true, licenceState: null, imageSearchEnabled: true, menu: [], quickReplies: [],
    presetLines: [], clientUrls: {}, title: "Test Bot", greeting: "Hello from test", primaryColor: "#5c092f", defaultLanguage: "en",
  } });
  if (req.url.startsWith("/api/chat/history")) return json({ success: true, data: { sessionId: "sess1", messages: [
    { role: "user", content: "history-question-marker", cards: [], quote: null },
    { role: "assistant", content: "history-answer-marker", cards: [{ name: "History Card Marker", price: 500, planType: "SUBSCRIPTION" }], quote: null },
  ] } });
  if (req.url === "/api/chat/message") { let b = ""; req.on("data", (c) => b += c); req.on("end", () => json({ success: true, data: { reply: "sdk-reply", sessionId: "s1", echo: JSON.parse(b || "{}") } })); return; }
  if (req.url.startsWith("/page/")) {
    const base = `http://127.0.0.1:${server.address().port}`;
    const snippet = `<script src="${base}/embed/widget.js" data-chatbot-key="ck_1" data-api-url="${base}/api" async></script>`;
    const pages = {
      // fresh HTML, canonical snippet pasted TWICE + history in storage
      dup: `<script>localStorage.setItem("chatbot_session:ck_1","sess1")</script>${snippet}${snippet}
        <script>setTimeout(()=>{document.querySelector("button[aria-label='Open chat']")?.click();
          setTimeout(()=>{const r=document.createElement("div");r.id="result";
            r.textContent=JSON.stringify({hosts:document.querySelectorAll("[data-chatbot-host]").length,
              launchers:document.querySelectorAll("button[aria-label='Close chat'],button[aria-label='Open chat']").length,
              state:window.ChatbotWidget.state(), body:document.body.innerText});
            document.body.appendChild(r);},700);},700);</script>`,
      hidden: `<script src="${base}/embed/widget.js" data-chatbot-key="ck_1" data-api-url="${base}/api" data-show="false" async></script>
        <script>setTimeout(()=>{const before={mounted:window.ChatbotWidget.state().mounted,launcher:!!document.querySelector("button[aria-label='Open chat']")};
          window.ChatbotWidget.mount({clientKey:"ck_1",apiUrl:"${base}/api",defaultLanguage:"bn"});
          setTimeout(()=>{const r=document.createElement("div");r.id="result";
            r.textContent=JSON.stringify({before,after:window.ChatbotWidget.state(),launcher:!!document.querySelector("button[aria-label='Open chat']")});
            document.body.appendChild(r);},700);},700);</script>`,
      refcount: `<script src="${base}/embed/widget.js" async></script>
        <script>setTimeout(()=>{const m=()=>window.ChatbotWidget.mount({clientKey:"ck_1",apiUrl:"${base}/api"});
          m();m();window.ChatbotWidget.unmount();
          const mid={...window.ChatbotWidget.state(),hosts:document.querySelectorAll("[data-chatbot-host]").length};
          window.ChatbotWidget.unmount();
          setTimeout(()=>{const r=document.createElement("div");r.id="result";
            r.textContent=JSON.stringify({mid,after:window.ChatbotWidget.state(),hosts:document.querySelectorAll("[data-chatbot-host]").length});
            document.body.appendChild(r);},300);},700);</script>`,
    };
    const name = req.url.split("/")[2];
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(`<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Fresh shop</h1>${pages[name] || ""}</body></html>`);
  }
  json({ success: false, message: "not found" }, 404);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
try {
  // SDK live against local server, secret header really sent
  const client = sdk.createChatbotClient({ baseUrl: base, frontendUrl: "https://chatbot.example.com", clientKey: "ck_1", clientSecret: "cs_good" });
  const reply = await client.sendMessage({ message: "hello", language: "bn" });
  eq(reply.reply, "sdk-reply", "SDK sendMessage live (local server)");
  const sent = seen.find((x) => x.url === "/api/chat/message");
  eq(sent.headers["x-chatbot-client-secret"], "cs_good", "SDK sends x-chatbot-client-secret");
  eq(sent.headers["x-chatbot-client-key"], "ck_1", "SDK sends client key");
  const h = await client.history("sess1");
  eq(h.messages.length, 2, "SDK history live");

  // CLI init canonical + standalone next, ping live
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p7-cli-"));
  const cli = new URL("../packages/chatbot-cli/bin/chatbot.js", import.meta.url).pathname;
  await run(process.execPath, [cli, "init", tmp + "/site", "--framework", "script", "--client-key", "ck_1", "--api-url", "https://chatbotapi.example.com/api"]);
  eq(fs.readFileSync(tmp + "/site/chatbot-embed.html", "utf8").trim(), backendSnippet, "CLI script init == canonical snippet");
  await run(process.execPath, [cli, "init", tmp + "/next", "--framework", "next", "--client-key", "ck_1", "--api-url", "https://chatbotapi.example.com/api"]);
  const comp = fs.readFileSync(tmp + "/next/Chatbot.tsx", "utf8");
  ok(!comp.includes("@webcraft/"), "CLI next component needs no private package");
  ok(comp.includes("show === false") && comp.includes("[api, show]"), "CLI component show guard");
  ok(fs.readFileSync(tmp + "/next/CHATBOT-INSTALL.md", "utf8").includes("allowed-domains"), "CLI notes domain prerequisite");
  const ping = await run(process.execPath, [cli, "ping", base, "--client-key", "ck_1"]);
  ok(ping.stdout.includes("health") && ping.stdout.includes("embed/widget") && ping.stdout.includes("OK — chatbot is reachable"), "CLI ping live OK (health+bundle+config)");
  await assert.rejects(run(process.execPath, [cli, "ping", "http://127.0.0.1:1", "--client-key", "ck_1"]));
  n++; console.log("ok - CLI ping dead server exits non-zero");

  // Fresh HTML in real Chromium
  const chrome = process.env.CHROME_BIN || [
    ...fs.globSync(path.join(os.homedir(), ".cache/ms-playwright/*/chrome-linux64/chrome")),
    ...fs.globSync(path.join(os.homedir(), ".cache/ms-playwright/*/chrome-headless-shell-linux64/chrome-headless-shell")),
  ][0];
  if (!chrome) { skipped++; console.log("skip - no Chromium found (set CHROME_BIN)"); }
  else {
    const dump = async (page) => {
      const { stdout } = await run(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu",
        "--virtual-time-budget=9000", "--dump-dom", `${base}/page/${page}`], { timeout: 60000 });
      const m = stdout.match(/<div id="result">([\s\S]*?)<\/div>/);
      assert.ok(m, `browser ${page}: result present`);
      return JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
    };
    const dup = await dump("dup");
    eq(dup.hosts, 1, "browser: duplicate snippet = exactly one host");
    eq(dup.state.mounts, 1, "browser: duplicate script ignored (mounts=1)");
    eq(dup.state.version, "6.6.0", "browser: widget 6.6.0");
    ok(dup.body.includes("history-question-marker") && dup.body.includes("history-answer-marker"), "browser: history restored on reopen");
    ok(dup.body.includes("History Card Marker"), "browser: history card rendered");
    const hidden = await dump("hidden");
    eq(hidden.before.mounted, false, "browser: data-show=false mounts nothing");
    eq(hidden.before.launcher, false, "browser: data-show=false no launcher");
    eq(hidden.after.mounted, true, "browser: manual mount after show=false works");
    ok(hidden.launcher, "browser: launcher after manual mount");
    const rc = await dump("refcount");
    eq(rc.mid.mounted, true, "browser: duplicate mount + one unmount stays mounted");
    eq(rc.mid.hosts, 1, "browser: duplicate mount one host");
    eq(rc.after.mounted, false, "browser: final unmount tears down");
    eq(rc.hosts, 0, "browser: host removed after final unmount");
  }
} finally { server.close(); }

console.log(`\nphase7-install: ${n} ok, ${skipped} skipped`);
