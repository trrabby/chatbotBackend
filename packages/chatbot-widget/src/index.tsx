"use client";
/**
 * @webcraft/chatbot-widget — the ONLY chatbot file a React/Next.js site needs.
 *
 * It loads the widget bundle from the chatbot service itself
 * (`<chatbot-origin>/embed/widget.js`), so the widget a visitor sees is always
 * the version deployed with the chatbot — no copied ChatWidget.tsx, no drift.
 * The widget talks only to the chatbot API; it never calls shop APIs and never
 * touches the shop database. Licence behaviour (locked / maintenance /
 * read-only / notice) is enforced by the chatbot service via
 * GET /api/license/public-config — this component only mounts/unmounts.
 */
import { useEffect, useRef } from "react";

export interface ChatbotWidgetProps {
  /** Per-client key from WebCraft / the chatbot portal (public embed value, not a secret). */
  clientKey?: string;
  /** Chatbot API base, e.g. "https://chatbot.example.com/api". */
  apiUrl?: string;
  /** Logged-in shop user's JWT, when the shop has one (enables order tracking / cart in chat). */
  shopJwt?: string;
  /** false renders nothing. */
  show?: boolean;
  title?: string;
  greeting?: string;
  primaryColor?: string;
  accentColor?: string;
  defaultLanguage?: "bn" | "en" | string;
  onLoad?: () => void;
  onError?: (error: Error) => void;
}

interface ChatbotWidgetGlobal {
  version?: string;
  mount: (props: ChatbotWidgetProps, target?: HTMLElement) => void;
  update?: (props: ChatbotWidgetProps) => void;
  unmount: () => void;
}

const SCRIPT_ID = "webcraft-chatbot-widget-script";
let scriptPromise: Promise<void> | null = null;

function loadScript(src: string): Promise<void> {
  const w = window as unknown as { ChatbotWidget?: ChatbotWidgetGlobal };
  if (w.ChatbotWidget) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    let el = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (!el) {
      el = document.createElement("script");
      el.id = SCRIPT_ID;
      el.src = src;
      el.async = true;
      document.head.appendChild(el);
    }
    el.addEventListener("load", () => resolve());
    el.addEventListener("error", () => { scriptPromise = null; reject(new Error("chatbot widget failed to load")); });
  });
  return scriptPromise;
}

const env = (key: string): string | undefined =>
  typeof process !== "undefined" ? (process.env as Record<string, string | undefined>)[key] : undefined;

export function ChatbotWidget(props: ChatbotWidgetProps) {
  const rawApi = (props.apiUrl || env("NEXT_PUBLIC_CHATBOT_API_URL") || "").replace(/\/+$/, "");
  const apiUrl = /^https?:\/\/[^/]+$/i.test(rawApi) ? `${rawApi}/api` : rawApi; // bare origin -> /api
  const show = props.show !== false;
  const live: ChatbotWidgetProps = {
    ...props,
    apiUrl,
    clientKey: props.clientKey || env("NEXT_PUBLIC_CHATBOT_KEY"),
  };
  const liveRef = useRef(live);
  liveRef.current = live;
  const { onLoad, onError } = props;

  useEffect(() => {
    // Phase 7: show is a mount dependency — false loads/mounts nothing,
    // toggling back to true mounts (previously it never appeared).
    if (!apiUrl || !show) return;
    let cancelled = false;
    loadScript(`${apiUrl.replace(/\/api$/, "")}/embed/widget.js`)
      .then(() => {
        if (cancelled) return;
        (window as unknown as { ChatbotWidget?: ChatbotWidgetGlobal }).ChatbotWidget?.mount(liveRef.current);
        onLoad?.();
      })
      .catch((e: Error) => { /* chatbot offline: the site keeps working */ onError?.(e); });
    return () => {
      cancelled = true;
      (window as unknown as { ChatbotWidget?: ChatbotWidgetGlobal }).ChatbotWidget?.unmount();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiUrl, show]);

  const liveJson = JSON.stringify({ ...live, onLoad: undefined, onError: undefined });
  useEffect(() => {
    if (show) (window as unknown as { ChatbotWidget?: ChatbotWidgetGlobal }).ChatbotWidget?.update?.(liveRef.current);
  }, [liveJson, show]);

  return null;
}

/** Alias matching the pre-package embed component name. */
export const ChatbotEmbed = ChatbotWidget;
export default ChatbotWidget;
