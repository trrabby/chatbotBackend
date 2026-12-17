/**
 * V5.4 — embeddable build. `npm run build:widget` bundles this (React + the widget, minified) into public/embed/widget.js,
 * which the chatbot service serves at /embed/widget.js. A store never copies widget source again: it loads that one
 * script (see ChatbotEmbed.tsx) and every widget fix reaches every shop the moment the chatbot is deployed.
 */
import React from "react";
import { createRoot, Root } from "react-dom/client";
import ChatWidget, { WIDGET_VERSION } from "./ChatWidget";

type Props = React.ComponentProps<typeof ChatWidget>;
let root: Root | null = null; let host: HTMLElement | null = null; let owned = false;
function unmount() { try { root?.unmount(); } catch { /* already gone */ } root = null; if (host && owned) host.remove(); host = null; owned = false; }
function mount(props: Props, target?: HTMLElement) {
  unmount();
  owned = !target; host = target || document.createElement("div");
  if (owned) { host.setAttribute("data-chatbot-host", WIDGET_VERSION); document.body.appendChild(host); }
  root = createRoot(host); root.render(<ChatWidget {...props} />);
}
function update(props: Props) { root?.render(<ChatWidget {...props} />); }
(window as any).ChatbotWidget = { version: WIDGET_VERSION, mount, update, unmount };
// V6 script-tag install: <script src=".../embed/widget.js" data-chatbot-key="CLIENT" data-api-url="https://..."></script> auto-mounts.
try { const cs = document.currentScript as HTMLScriptElement | null; const key = cs?.dataset.chatbotKey; if (key) { const api = cs?.dataset.apiUrl || new URL(cs!.src).origin; const go = () => mount({ apiUrl: api, clientKey: key } as Props); if (document.body) go(); else document.addEventListener("DOMContentLoaded", go); } } catch { /* manual mount still available */ }
