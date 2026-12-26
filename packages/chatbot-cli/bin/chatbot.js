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

const VERSION = "6.4.0";
const HELP = `WebCraft Chatbot CLI v${VERSION}

Usage:
  chatbot init [dir] [--framework script|react|next] [--client-key KEY]
                     [--api-url https://chatbot.example.com/api] [--force]
  chatbot ping [baseUrl] [--client-key KEY]
  chatbot --help | --version

init   Scaffold the widget install (embed snippet / React component / Next
       component + .env example + install notes). Refuses to overwrite
       existing files unless --force.
ping   Check a chatbot service live: GET /api/health, GET /embed/widget.js,
       and with --client-key also GET /api/license/public-config
       (licence/widget visibility on this origin).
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
  // Canonical one-line snippet — identical to the portal/Owner Console
  // generator (data-chatbot-key + data-api-url, async, auto-mounts).
  const script = `<script src="${origin}/embed/widget.js" data-chatbot-key="${clientKey}" data-api-url="${origin}/api" async></script>\n`;
  // Self-contained Next/React component: loads the widget from the chatbot
  // service. No npm package needed (the @webcraft packages are private —
  // this scaffold must work from the CLI alone).
  const component = `"use client";
// Chatbot widget — loads itself from the chatbot service (always the
// deployed version; never copy widget source into this site).
// Render <Chatbot /> once in the public layout (not checkout).
// Optional: shopJwt prop for order tracking when a user is logged in.
import { useEffect, useRef } from "react";

export default function Chatbot({ shopJwt, show = true, defaultLanguage } = {}) {
  const api = (process.env.NEXT_PUBLIC_CHATBOT_API_URL || "").replace(/\\/+$/, "");
  const live = { clientKey: process.env.NEXT_PUBLIC_CHATBOT_KEY, apiUrl: api, shopJwt, show, defaultLanguage };
  const liveRef = useRef(live); liveRef.current = live;
  useEffect(() => {
    if (!api || show === false) return;
    let cancelled = false;
    const w = window;
    const load = w.ChatbotWidget ? Promise.resolve() : new Promise((resolve, reject) => {
      let el = document.getElementById("chatbot-widget-script");
      if (!el) { el = document.createElement("script"); el.id = "chatbot-widget-script"; el.src = api.replace(/\\/api$/, "") + "/embed/widget.js"; el.async = true; document.head.appendChild(el); }
      el.addEventListener("load", resolve); el.addEventListener("error", reject);
    });
    load.then(() => { if (!cancelled) w.ChatbotWidget && w.ChatbotWidget.mount(liveRef.current); }).catch(() => {});
    return () => { cancelled = true; w.ChatbotWidget && w.ChatbotWidget.unmount(); };
  }, [api, show]);
  return null;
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

Prerequisite (one time, by WebCraft / in the client portal): this website's
domain must be on the client's allowed-domains list, or the widget is
refused with DOMAIN_NOT_ALLOWED.

${framework === "script"
    ? "1. Paste the one line in chatbot-embed.html before </body> on every public page.\n2. Reload — the chat launcher appears. The widget loads itself from the chatbot service, so widget fixes arrive with chatbot deploys. Nothing to update here.\nOptional: add data-language=\"bn\" for Bengali first, or data-show=\"false\" to load without showing."
    : `1. Copy Chatbot.tsx into your app (e.g. components/Chatbot.tsx) and render <Chatbot /> once in the public ${framework === "next" ? "layout (not checkout)" : "app root"}. No npm package is needed.
2. Copy .env.chatbot.example values into your frontend .env, then rebuild/redeploy (NEXT_PUBLIC_* bakes in at build time).`}

Licence, knowledge, channels and usage are managed in the client portal and
by WebCraft — not in this codebase. Locked/maintenance notices are shown by
the widget automatically ("Please contact website service provider WebCraft").

Check the connection any time:  chatbot ping ${origin} --client-key ${clientKey}

Developed by: webcraft.com.bd
`;
  if (framework === "script") return { "chatbot-embed.html": script, "CHATBOT-INSTALL.md": notes };
  return {
    "Chatbot.tsx": component,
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
  const apiUrl = trimSlash(args["api-url"] || process.env.NEXT_PUBLIC_CHATBOT_API_URL || "http://localhost:5400/api");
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
  const base = trimSlash(args._[0] || process.env.CHATBOT_BASE_URL || "http://localhost:5400").replace(/\/api$/, "");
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
  try {
    const res = await fetch(`${base}/embed/widget.js`, { signal: AbortSignal.timeout(10000) });
    const text = await res.text();
    const isWidget = res.status === 200 && text.includes("ChatbotWidget");
    console.log(`embed/widget  HTTP ${res.status}  ${isWidget ? `widget bundle ${(text.length / 1024).toFixed(0)} KB` : "NOT a widget bundle"}`);
    if (!isWidget) ok = false;
  } catch (e) {
    ok = false;
    console.log(`embed/widget  FAILED (${e.cause?.code || e.message})`);
  }
  if (clientKey) {
    try {
      const cfg = await getJson(`${base}/api/license/public-config?clientKey=${encodeURIComponent(clientKey)}`);
      const d = (cfg.data && (cfg.data.data || cfg.data)) || {};
      console.log(`public-config HTTP ${cfg.status}  enabled=${d.enabled ?? d.show ?? "?"}${d.locked !== undefined ? ` locked=${d.locked}` : ""}${cfg.data?.code ? ` code=${cfg.data.code}` : ""}${cfg.data?.message || d.message ? ` message=${cfg.data?.message || d.message}` : ""}`);
      if (cfg.data?.code === "DOMAIN_NOT_ALLOWED") console.log("              -> this origin is not on the client's allowed domains; add the website domain in the portal/Owner Console. (CLI has no browser Origin, so this means strict domain mode or a referer check — check allowed domains first.)");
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
