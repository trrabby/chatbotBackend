#!/usr/bin/env node
"use strict";
/**
 * @webcraft/chatbot-cli — plain-JS, zero dependencies (Node >= 18).
 *
 *   chatbot init [dir] [--framework script|react|next] [--client-key KEY]
 *                      [--api-url https://chatbot.example.com/api] [--force]
 *   chatbot ping [baseUrl] [--client-key KEY]
 *   chatbot --help | --version
 *
 * init scaffolds the install files for one client; ping checks /api/health
 * and (with a client key) /api/license/public-config. No secrets are written:
 * the client key is a public embed value.
 */
const fs = require("node:fs");
const path = require("node:path");

const VERSION = "6.0.0";
const HELP = `WebCraft Chatbot CLI v${VERSION}

Usage:
  chatbot init [dir] [--framework script|react|next] [--client-key KEY]
                     [--api-url https://chatbot.example.com/api] [--force]
  chatbot ping [baseUrl] [--client-key KEY]
  chatbot --help | --version

init   Scaffold the widget install (embed snippet / React component / Next
       component + .env example + install notes). Refuses to overwrite
       existing files unless --force.
ping   Check a chatbot service: GET /api/health, and with --client-key also
       GET /api/license/public-config (licence/widget visibility).
`;

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      out[k] = v !== undefined ? v : (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true);
    } else out._.push(a);
  }
  return out;
}
const trimSlash = (s) => String(s || "").replace(/\/+$/, "");

function filesFor(framework, { clientKey, apiUrl }) {
  const origin = trimSlash(apiUrl).replace(/\/api$/, "");
  const script = `<script src="${origin}/embed/widget.js" defer></script>
<script>
  window.addEventListener("load", function () {
    window.ChatbotWidget && window.ChatbotWidget.mount({
      clientKey: "${clientKey}",
      apiUrl: "${trimSlash(apiUrl)}"
    });
  });
</script>
`;
  const component = `"use client";
import { ChatbotWidget } from "@webcraft/chatbot-widget";

// Render once in your public layout (not checkout).
// Optional: pass shopJwt (logged-in user's JWT) for order tracking / cart in chat.
export default function Chatbot() {
  return (
    <ChatbotWidget
      clientKey={process.env.NEXT_PUBLIC_CHATBOT_KEY}
      apiUrl={process.env.NEXT_PUBLIC_CHATBOT_API_URL}
    />
  );
}
`;
  const env = `# Public embed values (not secrets). NEXT_PUBLIC_* bakes in at build time:
# rebuild/redeploy the frontend after changing them.
NEXT_PUBLIC_CHATBOT_API_URL=${trimSlash(apiUrl)}
NEXT_PUBLIC_CHATBOT_KEY=${clientKey}
`;
  const notes = `# Chatbot install notes (WebCraft Chatbot Platform)

Framework: ${framework}
Chatbot API: ${trimSlash(apiUrl)}
Client key: ${clientKey} (public embed value, not a secret)

${framework === "script"
    ? "1. Paste the contents of chatbot-embed.html before </body> on every public page.\n2. Reload — the widget loads itself from the chatbot service, so widget fixes arrive with chatbot deploys. Nothing to update here."
    : `1. npm install @webcraft/chatbot-widget
2. Copy .env.chatbot.example values into your frontend .env (rebuild/redeploy after changing NEXT_PUBLIC_* values).
3. Render <Chatbot /> once in the public ${framework === "next" ? "storefront layout (not checkout)" : "app root"}.`}

Licence, knowledge, channels and usage are managed in the client portal and
by WebCraft — not in this codebase. Locked/maintenance notices are shown by
the widget automatically ("Please contact website service provider WebCraft").

Check the connection any time:  chatbot ping ${origin} --client-key ${clientKey}

Developed by: webcraft.com.bd
`;
  if (framework === "script") return { "chatbot-embed.html": script, "CHATBOT-INSTALL.md": notes };
  return {
    [framework === "next" ? "Chatbot.tsx" : "Chatbot.tsx"]: component,
    ".env.chatbot.example": env,
    "CHATBOT-INSTALL.md": notes,
  };
}

function init(args) {
  const dir = path.resolve(args._[0] || ".");
  const framework = String(args.framework || "script").toLowerCase();
  if (!["script", "react", "next"].includes(framework)) {
    console.error(`Unknown --framework "${framework}" (use script, react or next).`);
    process.exitCode = 2; return;
  }
  const clientKey = String(args["client-key"] || process.env.NEXT_PUBLIC_CHATBOT_KEY || "<clientKey-from-webcraft>");
  const apiUrl = trimSlash(args["api-url"] || process.env.NEXT_PUBLIC_CHATBOT_API_URL || "http://localhost:5500/api");
  const files = filesFor(framework, { clientKey, apiUrl });
  fs.mkdirSync(dir, { recursive: true });
  let wrote = 0;
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name);
    if (fs.existsSync(target) && !args.force) {
      console.log(`skip    ${name} (already exists — use --force to overwrite)`);
      continue;
    }
    fs.writeFileSync(target, content);
    console.log(`create  ${name}`);
    wrote++;
  }
  console.log(`\nDone (${wrote} file(s) in ${dir}). Next: read CHATBOT-INSTALL.md, then run:`);
  console.log(`  chatbot ping ${apiUrl.replace(/\/api$/, "")} --client-key ${clientKey}`);
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 200) }; }
  return { status: res.status, data };
}

async function ping(args) {
  const base = trimSlash(args._[0] || process.env.CHATBOT_BASE_URL || "http://localhost:5500").replace(/\/api$/, "");
  const clientKey = args["client-key"] || process.env.NEXT_PUBLIC_CHATBOT_KEY || "";
  let ok = true;
  try {
    const health = await getJson(`${base}/api/health`);
    const d = health.data || {};
    console.log(`health        HTTP ${health.status}  status=${d.status || "?"} database=${d.database || "?"} version=${d.version || "?"}`);
    if (health.status !== 200) ok = false;
  } catch (e) {
    ok = false;
    console.log(`health        FAILED (${e.cause?.code || e.message}) — is the chatbot running at ${base}?`);
  }
  if (clientKey) {
    try {
      const cfg = await getJson(`${base}/api/license/public-config?clientKey=${encodeURIComponent(clientKey)}`);
      const d = (cfg.data && (cfg.data.data || cfg.data)) || {};
      console.log(`public-config HTTP ${cfg.status}  enabled=${d.enabled ?? d.show ?? "?"}${d.locked !== undefined ? ` locked=${d.locked}` : ""}${d.message ? ` message=${d.message}` : ""}`);
      if (cfg.status !== 200) ok = false;
    } catch (e) {
      ok = false;
      console.log(`public-config FAILED (${e.cause?.code || e.message})`);
    }
  } else {
    console.log("public-config skipped (pass --client-key KEY to check licence/widget visibility)");
  }
  console.log(ok ? "\nOK — chatbot is reachable." : "\nNOT OK — see above.");
  process.exitCode = ok ? 0 : 1;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") { console.log(HELP); return; }
  if (cmd === "--version" || cmd === "-v" || cmd === "version") { console.log(VERSION); return; }
  if (cmd === "init") return init(args);
  if (cmd === "ping") return ping(args);
  console.error(`Unknown command "${cmd}".\n\n${HELP}`);
  process.exitCode = 2;
}
main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
