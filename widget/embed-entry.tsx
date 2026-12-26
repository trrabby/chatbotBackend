/**
 * Embeddable build. `npm run build:widget` bundles this (React + the widget,
 * minified) into public/embed/widget.js, served at /embed/widget.js.
 *
 * Canonical install (one line, auto-mounts):
 *   <script src="https://<chatbot-backend>/embed/widget.js"
 *           data-chatbot-key="<clientID>"
 *           data-api-url="https://<chatbot-backend>/api" async></script>
 * Optional attributes: data-language="bn|en" (alias data-default-language),
 * data-show="false" (load the API but do not mount), data-title,
 * data-greeting, data-primary-color, data-accent-color. Without colour
 * attributes the widget adopts the per-client/settings theme from
 * public-config, then the host page theme, then the business-type
 * default (school green/blue, WebCraft plum/pink).
 *
 * Guards (Phase 7):
 *  - Duplicate script include: the second copy is ignored — the first
 *    window.ChatbotWidget and its single host element stay; exactly one
 *    widget ever renders.
 *  - Duplicate mount (script auto-mount + a React/Next component, React
 *    StrictMode double-effects, two components): mount() is ref-counted and
 *    idempotent — later mounts only update props, and the widget is torn
 *    down only when every mounter has unmounted.
 *  - No service worker is registered on the client origin, ever.
 */
import React from "react";
import { createRoot, Root } from "react-dom/client";
import ChatWidget, { WIDGET_VERSION } from "./ChatWidget";

type Props = React.ComponentProps<typeof ChatWidget>;

const w = window as any;

if (!w.ChatbotWidget) {
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  let owned = false;
  let mounts = 0;
  let currentProps: Props | null = null;

  const teardown = () => {
    try { root?.unmount(); } catch { /* already gone */ }
    root = null;
    if (host && owned) host.remove();
    host = null; owned = false; currentProps = null;
  };

  function mount(props: Props, target?: HTMLElement) {
    mounts++;
    currentProps = props;
    if (root) { root.render(<ChatWidget {...props} />); return; }
    // A host left by an earlier copy of this bundle: reuse, never duplicate.
    const stray = !target ? document.querySelector<HTMLElement>("[data-chatbot-host]") : null;
    owned = !target;
    host = target || stray || document.createElement("div");
    if (owned) {
      host.setAttribute("data-chatbot-host", WIDGET_VERSION);
      if (!host.isConnected) document.body.appendChild(host);
    }
    root = createRoot(host);
    root.render(<ChatWidget {...props} />);
  }

  function update(props: Props) {
    currentProps = props;
    if (root) root.render(<ChatWidget {...props} />);
  }

  function unmount() {
    if (mounts > 0) mounts--;
    if (mounts === 0) teardown();
  }

  w.ChatbotWidget = {
    version: WIDGET_VERSION, mount, update, unmount,
    /** Diagnostics for install checks (CLI/support): live mount state. */
    state: () => ({ version: WIDGET_VERSION, mounted: !!root, mounts, clientKey: currentProps?.clientKey || null }),
  };

  // Script-tag auto-mount from the canonical snippet attributes.
  try {
    const cs = document.currentScript as HTMLScriptElement | null;
    const key = cs?.dataset.chatbotKey;
    const show = cs?.dataset.show;
    if (key && show !== "false" && show !== "0") {
      const rawApi = (cs?.dataset.apiUrl || "").replace(/\/+$/, "");
      // A bare origin (no path) means the API lives under /api — the widget
      // appends /license/... and /chat/... to apiUrl.
      const api = rawApi
        ? (/^https?:\/\/[^/]+$/i.test(rawApi) ? `${rawApi}/api` : rawApi)
        : `${new URL(cs!.src).origin}/api`;
      const props = {
        apiUrl: api, clientKey: key,
        defaultLanguage: cs?.dataset.language || cs?.dataset.defaultLanguage || undefined,
        title: cs?.dataset.title || undefined,
        greeting: cs?.dataset.greeting || undefined,
        primaryColor: cs?.dataset.primaryColor || undefined,
        accentColor: cs?.dataset.accentColor || undefined,
      } as Props;
      const go = () => mount(props);
      if (document.body) go();
      else document.addEventListener("DOMContentLoaded", go, { once: true });
    }
  } catch { /* manual mount still available */ }
}
