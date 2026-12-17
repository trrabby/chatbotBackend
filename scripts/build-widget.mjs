#!/usr/bin/env node
// Builds the self-contained, embeddable widget the chatbot serves at /embed/widget.js.
// Needs devDependencies (esbuild, react, react-dom):  npm run build:widget
import { build } from "esbuild";
import fs from "node:fs";
fs.mkdirSync("public/embed", { recursive: true });
await build({
  entryPoints: ["widget/embed-entry.tsx"], bundle: true, minify: true, format: "iife", target: ["es2019"], jsx: "automatic",
  outfile: "public/embed/widget.js", legalComments: "none", logLevel: "info",
  define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_CHATBOT_API_URL": "undefined", "process.env.NEXT_PUBLIC_CHATBOT_KEY": "undefined" },
});
const v = /WIDGET_VERSION\s*=\s*"([^"]+)"/.exec(fs.readFileSync("widget/ChatWidget.tsx", "utf8"))?.[1] || "unknown";
fs.writeFileSync("public/embed/widget.version", v);
console.log(`widget ${v} → public/embed/widget.js (${(fs.statSync("public/embed/widget.js").size / 1024).toFixed(0)} KB)`);
