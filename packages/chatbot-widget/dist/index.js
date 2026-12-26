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
const SCRIPT_ID = "webcraft-chatbot-widget-script";
let scriptPromise = null;
function loadScript(src) {
    const w = window;
    if (w.ChatbotWidget)
        return Promise.resolve();
    if (scriptPromise)
        return scriptPromise;
    scriptPromise = new Promise((resolve, reject) => {
        let el = document.getElementById(SCRIPT_ID);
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
const env = (key) => typeof process !== "undefined" ? process.env[key] : undefined;
export function ChatbotWidget(props) {
    const rawApi = (props.apiUrl || env("NEXT_PUBLIC_CHATBOT_API_URL") || "").replace(/\/+$/, "");
    const apiUrl = /^https?:\/\/[^/]+$/i.test(rawApi) ? `${rawApi}/api` : rawApi; // bare origin -> /api
    const show = props.show !== false;
    const live = {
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
        if (!apiUrl || !show)
            return;
        let cancelled = false;
        loadScript(`${apiUrl.replace(/\/api$/, "")}/embed/widget.js`)
            .then(() => {
            if (cancelled)
                return;
            window.ChatbotWidget?.mount(liveRef.current);
            onLoad?.();
        })
            .catch((e) => { /* chatbot offline: the site keeps working */ onError?.(e); });
        return () => {
            cancelled = true;
            window.ChatbotWidget?.unmount();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [apiUrl, show]);
    const liveJson = JSON.stringify({ ...live, onLoad: undefined, onError: undefined });
    useEffect(() => {
        if (show)
            window.ChatbotWidget?.update?.(liveRef.current);
    }, [liveJson, show]);
    return null;
}
/** Alias matching the pre-package embed component name. */
export const ChatbotEmbed = ChatbotWidget;
export default ChatbotWidget;
