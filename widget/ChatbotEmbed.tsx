"use client";
/**
 * ChatbotEmbed — the ONLY chatbot file a storefront needs. Drop-in replacement for the old copied ChatWidget.tsx (same
 * props). It loads the widget from the chatbot service itself (`<chatbot>/embed/widget.js`), so the widget you see is
 * always the one deployed with the chatbot — no more stale copies in the store.
 *
 *   <ChatbotEmbed clientKey={process.env.NEXT_PUBLIC_CHATBOT_KEY} apiUrl={backendUrl} show={…} title={…} … />
 */
import { useEffect } from "react";

export type ChatbotEmbedProps = {
  clientKey?: string; apiUrl?: string; shopJwt?: string; show?: boolean;
  title?: string; greeting?: string; primaryColor?: string; defaultLanguage?: string;
};
const SCRIPT_ID = "chatbot-widget-script";
const apiOf = (p: ChatbotEmbedProps) => (p.apiUrl || process.env.NEXT_PUBLIC_CHATBOT_API_URL || "").replace(/\/+$/, "");
const loadScript = (src: string) => new Promise<void>((resolve, reject) => {
  const w = window as any;
  if (w.ChatbotWidget) return resolve();
  let el = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
  if (!el) { el = document.createElement("script"); el.id = SCRIPT_ID; el.src = src; el.async = true; document.head.appendChild(el); }
  el.addEventListener("load", () => resolve()); el.addEventListener("error", () => reject(new Error("chatbot widget failed to load")));
});
export default function ChatbotEmbed(props: ChatbotEmbedProps) {
  const api = apiOf(props);
  const live = { ...props, apiUrl: api, clientKey: props.clientKey || process.env.NEXT_PUBLIC_CHATBOT_KEY };
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    loadScript(`${api.replace(/\/api$/, "")}/embed/widget.js`)
      .then(() => { if (!cancelled) (window as any).ChatbotWidget?.mount(live); }).catch(() => { /* chatbot offline: the storefront keeps working */ });
    return () => { cancelled = true; (window as any).ChatbotWidget?.unmount(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);
  useEffect(() => { (window as any).ChatbotWidget?.update?.(live); }, [JSON.stringify(live)]);   // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
