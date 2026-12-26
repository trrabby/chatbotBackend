"use client";
/**
 * ChatbotEmbed — the ONLY chatbot file a Next.js/React site needs (copy this
 * one file; no npm package required). It loads the widget from the chatbot
 * service itself (`<chatbot-backend>/embed/widget.js`), so the widget you
 * see is always the one deployed with the chatbot — no stale copies.
 *
 *   <ChatbotEmbed clientKey={process.env.NEXT_PUBLIC_CHATBOT_KEY}
 *                 apiUrl={process.env.NEXT_PUBLIC_CHATBOT_API_URL} />
 * NEXT_PUBLIC_* values bake in at build time — rebuild/redeploy after
 * changing them. Render once in the public layout (not checkout).
 * Guards: show={false} loads nothing and unmounts; toggling show back to
 * true mounts; duplicate components / StrictMode double-effects mount
 * exactly one widget (the bundle ref-counts mounts); a load failure never
 * breaks the site. No service worker is registered on this origin.
 */
import { useEffect, useRef } from "react";

export type ChatbotEmbedProps = {
  clientKey?: string; apiUrl?: string; shopJwt?: string; show?: boolean;
  title?: string; greeting?: string; primaryColor?: string; accentColor?: string; defaultLanguage?: string;
};
const SCRIPT_ID = "chatbot-widget-script";
let scriptPromise: Promise<void> | null = null;
const apiOf = (p: ChatbotEmbedProps) => {
  const raw = (p.apiUrl || process.env.NEXT_PUBLIC_CHATBOT_API_URL || "").replace(/\/+$/, "");
  return /^https?:\/\/[^/]+$/i.test(raw) ? `${raw}/api` : raw; // bare origin -> /api
};
const loadScript = (src: string) => {
  const w = window as any;
  if (w.ChatbotWidget) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    let el = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (!el) { el = document.createElement("script"); el.id = SCRIPT_ID; el.src = src; el.async = true; document.head.appendChild(el); }
    el.addEventListener("load", () => resolve());
    el.addEventListener("error", () => { scriptPromise = null; reject(new Error("chatbot widget failed to load")); });
  });
  return scriptPromise;
};
export default function ChatbotEmbed(props: ChatbotEmbedProps) {
  const api = apiOf(props);
  const show = props.show !== false;
  const live = { ...props, apiUrl: api, clientKey: props.clientKey || process.env.NEXT_PUBLIC_CHATBOT_KEY };
  const liveRef = useRef(live); liveRef.current = live;
  useEffect(() => {
    if (!api || !show) return;
    let cancelled = false;
    loadScript(`${api.replace(/\/api$/, "")}/embed/widget.js`)
      .then(() => { if (!cancelled) (window as any).ChatbotWidget?.mount(liveRef.current); })
      .catch(() => { /* chatbot offline: the site keeps working */ });
    return () => { cancelled = true; (window as any).ChatbotWidget?.unmount(); };
  }, [api, show]);
  const liveJson = JSON.stringify(live);
  useEffect(() => { if (show) (window as any).ChatbotWidget?.update?.(liveRef.current); }, [liveJson, show]);
  return null;
}
