"use client";
/**
 * ChatWidget — self-contained embed for the chatbot-api service.
 * - Talks ONLY to NEXT_PUBLIC_CHATBOT_API_URL (never to shop logic directly).
 * - On mount it asks the chatbot service for /api/license/public-config and
 *   renders NOTHING if the chatbot license/client key is disabled.
 * - No external dependencies beyond React. Styles are inline so it can be
 *   dropped into any Next.js site (Tailwind not required).
 *
 * V4.4 redesign (props, endpoints and behaviour contracts unchanged):
 * - modern chat UI: gradient header with presence line, softer bubbles and
 *   product cards, typing indicator;
 * - suggestion chips and action buttons each live in ONE horizontal row
 *   (scrollable, never stacked): actions show the first few + a "More"
 *   button that expands to all;
 * - the panel opens/closes with a slide + fade animation;
 * - the in-progress draft is kept in localStorage (per clientKey) while
 *   typing, restored on reopen/reload, and cleared on send.
 *
 * V4.5: built-in suggestion chips and tap-to-shop menu items send a
 * structured route action (CHIP_ACTION_BY_LABEL / MENU_ACTION_BY_ID) with
 * their label, so the server routes by identifier instead of guessing from
 * the label text. Props, endpoints and all V4.4 behaviour are unchanged.
 *
 * V4.6: tapping a product card (image or name) sends a structured
 * "product_details" action with the product's id — the server answers
 * that product's details and remembers it as the session's last-viewed
 * product for follow-up questions ("what is it good for?").
 *
 * V5.2 (owner-requested fixes):
 * - TALLER panel: 660px on desktop (was 560), still capped by the
 *   viewport (max-height calc(100dvh - 108px) — the panel sits 88px
 *   above the bottom edge, so it never touches the top either).
 * - NO hamburger "Menu" button anymore: the tap-to-shop options live in the
 *   single inline actions row (first few + "⋯ More" expands inline).
 * - "See more" button under a product listing while the server says
 *   hasMore — sends the structured "see_more" action for the NEXT page
 *   of the same list. The server no longer attaches "You may also like"
 *   recommendations by default, so that block simply stops appearing.
 * - WhatsApp-style REPLY-TO (quote): hover a message (desktop) for its
 *   ↩ button, or swipe right / long-press it (mobile) to reply to that
 *   exact message; the quote shows above the input (✕ cancels), rides
 *   with the send as `replyTo`, and renders inside the sent bubble — the
 *   server injects it into the AI's context for that turn.
 */
import { useEffect, useRef, useState } from "react";

/* V5.3: inline SVG icons. The V5.2 buttons used emoji (📎 🎤 ➤) on a transparent background: a faint grey glyph whose
 * look (or very existence) depends on the phone's emoji font — on several small devices the attach button was
 * effectively invisible. SVG with an explicit stroke renders the same everywhere. */
const IconClip = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" /></svg>);
const IconMic = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0014 0M12 18v4M8 22h8" /></svg>);
const IconSend = () => (<svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4l17.45-7.48a1 1 0 000-1.84L3.4 3.6a.993.993 0 00-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z" /></svg>);

export interface ChatProduct {
  id: string; slug?: string; name: string; image?: string;
  price?: number; comparePrice?: number; stock?: number; sku?: string;
  variants?: { id?: number; label: string; price?: number; stock?: number }[];
}
interface ChatSource { title: string; url: string; snippet?: string }
interface MenuItem { id: string; label: string; message: string }
/** V5.2: a quoted earlier message (WhatsApp-style reply-to). */
interface Quote { role: "user" | "assistant"; content: string }
interface Msg { role: "user" | "assistant"; text: string; products?: ChatProduct[]; recommendations?: ChatProduct[]; sources?: ChatSource[]; checkoutUrl?: string; actions?: MenuItem[];
  /** V5.2: the listing behind this message has another page ("See more"). */
  hasMore?: boolean;
  /** V5.2: the quote this user message was sent as a reply to. */
  quote?: Quote }

/** Keep equal to CURRENT_WIDGET_VERSION in src/app/modules/Developer/widget.version.ts (a test asserts it). The widget reports
 *  this to the chatbot so the developer console can show which build every shop is really running. */
export const WIDGET_VERSION = "6.0.0";
const API = process.env.NEXT_PUBLIC_CHATBOT_API_URL || "http://localhost:5200/api";
const CLIENT_KEY = process.env.NEXT_PUBLIC_CHATBOT_KEY || "";
const ACTIONS_PREVIEW = 3; // actions shown before the "More" button

/**
 * V4.5: built-in suggestion chips and menu items send a structured ROUTE
 * action alongside their label text, so the server routes by identifier —
 * before V4.5 the label alone was sent and "Track my shipment" was routed
 * as a product search. Free-typed (or spoken) text sends NO action; the
 * server phrase-matches it instead, so both paths land in the same flow.
 */
type ChipAction = "track_shipment" | "track_order" | "offers" | "shipping" | "gift" | "support" | "browse" | "menu" | "about";
const CHIP_ACTION_BY_LABEL: Record<string, ChipAction> = {
  "Show me products": "browse", "পণ্য দেখান": "browse",
  "Shipping cost?": "shipping", "শিপিং খরচ কত?": "shipping",
  "Track my shipment": "track_shipment", "Track my parcel": "track_shipment", "আমার পার্সেল ট্র্যাক করুন": "track_shipment",
  "What offers are running?": "offers", "কোন অফার চলছে?": "offers",
  "Track my order": "track_order", "অর্ডার ট্র্যাক করুন": "track_order",
  "Talk to support": "support", "সাপোর্টে কথা বলুন": "support",
  "I want to send a gift": "gift",
  // V4.8 starter / contextual suggestions that have a structured route
  "Delivery charges": "shipping", "ডেলিভারি চার্জ কত?": "shipping", "Any offers running?": "offers",
};
const MENU_ACTION_BY_ID: Record<string, ChipAction> = {
  shop_categories: "browse", offers: "offers", track_order: "track_order",
  track_parcel: "track_shipment", shipping: "shipping", gift: "gift", support: "support",
};

const WIDGET_CSS = `
@keyframes cbPanelIn { from { opacity: 0; transform: translateY(16px) scale(.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes cbPanelOut { from { opacity: 1; transform: translateY(0) scale(1); } to { opacity: 0; transform: translateY(16px) scale(.97); } }
@keyframes cbFabIn { from { opacity: 0; transform: scale(.6); } to { opacity: 1; transform: scale(1); } }
@keyframes cbDot { 0%, 60%, 100% { transform: translateY(0); opacity: .35; } 30% { transform: translateY(-4px); opacity: 1; } }
.cb-scrollrow { scrollbar-width: none; -ms-overflow-style: none; }
.cb-scrollrow::-webkit-scrollbar { display: none; }
.cb-body::-webkit-scrollbar { width: 5px; }
.cb-body::-webkit-scrollbar-thumb { background: #d1d5db; border-radius: 99px; }
/* V5.2: WhatsApp-style reply affordance — the ↩ button floats over the
   message, visible on hover (desktop); on touch screens it stays faintly
   visible (swipe-right / long-press on the message also starts a reply). */
.cb-msgwrap { position: relative; }
.cb-replybtn { opacity: 0; transition: opacity .15s ease; }
.cb-msgwrap:hover .cb-replybtn, .cb-replybtn:focus-visible { opacity: 1; }
@media (hover: none) { .cb-replybtn { opacity: .5; } }
`;

const s: Record<string, React.CSSProperties> = {
  fab: { position: "fixed", right: 20, bottom: 20, zIndex: 9999, width: 58, height: 58, borderRadius: "50%", border: "none", color: "#fff", fontSize: 25, cursor: "pointer", boxShadow: "0 10px 28px rgba(0,0,0,.30)", display: "flex", alignItems: "center", justifyContent: "center", animation: "cbFabIn .25s ease-out", transition: "transform .15s ease" },
  // V5.2: taller window (660px desktop, was 560) — capped by the viewport
  // so small screens keep the full-screen-ish behaviour (panel bottom is
  // 88px, so 100dvh - 108px also leaves a 20px top margin).
  panel: { position: "fixed", right: 20, bottom: 88, zIndex: 9999, width: 380, maxWidth: "calc(100vw - 32px)", height: 660, maxHeight: "calc(100dvh - 108px)", display: "flex", flexDirection: "column", background: "#fff", borderRadius: 20, boxShadow: "0 24px 60px rgba(0,0,0,.30), 0 4px 16px rgba(0,0,0,.12)", overflow: "hidden", fontFamily: "'Galada', 'Hind Siliguri', system-ui, -apple-system, 'Segoe UI', sans-serif", lineHeight: 1.6, transformOrigin: "bottom right" },
  header: { color: "#fff", padding: "14px 16px", display: "flex", alignItems: "center", gap: 10 },
  avatar: { width: 38, height: 38, borderRadius: "50%", background: "rgba(255,255,255,.18)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 19, flexShrink: 0 },
  headerTitle: { fontWeight: 700, fontSize: 14, lineHeight: 1.2 },
  headerSub: { fontSize: 11.5, opacity: 0.85, display: "flex", alignItems: "center", gap: 5, marginTop: 2 },
  dot: { width: 7, height: 7, borderRadius: "50%", background: "#4ade80", display: "inline-block" },
  closeBtn: { marginLeft: "auto", background: "rgba(255,255,255,.15)", border: "none", color: "#fff", width: 28, height: 28, borderRadius: "50%", cursor: "pointer", fontSize: 15, lineHeight: 1, flexShrink: 0 },
  body: { flex: 1, overflowY: "auto", padding: "14px 12px", display: "flex", flexDirection: "column", gap: 10, background: "linear-gradient(180deg,#f8fafc,#f1f5f9)" },
  user: { alignSelf: "flex-end", color: "#fff", padding: "10px 14px", borderRadius: "18px 18px 4px 18px", maxWidth: "85%", whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.45, boxShadow: "0 2px 8px rgba(0,0,0,.12)" },
  bot: { alignSelf: "flex-start", background: "#fff", border: "1px solid #e8edf2", padding: "10px 14px", borderRadius: "18px 18px 18px 4px", maxWidth: "88%", whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.5, color: "#1f2937", boxShadow: "0 2px 8px rgba(0,0,0,.05)" },
  card: { display: "flex", gap: 10, background: "#fff", border: "1px solid #e8edf2", borderRadius: 14, padding: 10, marginTop: 6, alignItems: "center", boxShadow: "0 2px 8px rgba(0,0,0,.05)" },
  price: { fontWeight: 700, color: "#111827" },
  compare: { textDecoration: "line-through", color: "#9ca3af", fontWeight: 400, fontSize: 12, marginLeft: 6 },
  badgeIn: { fontSize: 10.5, fontWeight: 600, color: "#15803d", background: "#dcfce7", borderRadius: 999, padding: "1px 7px", marginLeft: 6 },
  badgeOut: { fontSize: 10.5, fontWeight: 600, color: "#b91c1c", background: "#fee2e2", borderRadius: 999, padding: "1px 7px", marginLeft: 6 },
  // V5.2: the ↩ reply button floating over a message (hover on desktop).
  replyBtn: { position: "absolute", top: -8, width: 24, height: 24, borderRadius: "50%", border: "1px solid #d8dee7", background: "#fff", color: "#4b5563", fontSize: 12, lineHeight: 1, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 2px 6px rgba(0,0,0,.15)", zIndex: 2, padding: 0 },
  // V5.2: the quoted snippet rendered inside a sent user bubble.
  quoteInBubble: { borderLeft: "3px solid rgba(255,255,255,.75)", background: "rgba(0,0,0,.14)", borderRadius: 6, padding: "5px 8px", marginBottom: 6, fontSize: 12, lineHeight: 1.35, opacity: 0.95, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" },
  quoteInBubbleBot: { borderLeft: "3px solid #c3ccd8", background: "#f1f5f9", borderRadius: 6, padding: "5px 8px", marginBottom: 6, fontSize: 12, lineHeight: 1.35, color: "#4b5563", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" },
  // V5.2: the pending-quote bar above the input (snippet + ✕ cancel).
  quoteBar: { display: "flex", alignItems: "center", gap: 8, margin: "8px 12px 0", padding: "7px 10px", background: "#f1f5f9", border: "1px solid #e2e8f0", borderLeft: "3px solid #94a3b8", borderRadius: 8, fontSize: 12.5, color: "#374151" },
  quoteBarText: { flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  quoteCancel: { border: "none", background: "transparent", color: "#6b7280", fontSize: 14, cursor: "pointer", lineHeight: 1, padding: 2, flexShrink: 0 },
  // V5.2: "See more" — the next page of the listing above it.
  seeMore: { alignSelf: "center", marginTop: 8, border: "1px solid #d8dee7", background: "#fff", color: "#111827", borderRadius: 999, padding: "6px 16px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", boxShadow: "0 2px 6px rgba(0,0,0,.06)" },
  actionRow: { display: "flex", flexWrap: "nowrap", gap: 6, padding: "8px 12px 0", background: "#fff", overflowX: "auto", alignItems: "center" },
  action: { border: "1px solid #d8dee7", background: "#fff", color: "#111827", borderRadius: 999, padding: "6px 12px", fontSize: 12.5, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0, textAlign: "left" },
  moreBtn: { border: "1px dashed #c3ccd8", background: "#f8fafc", color: "#374151", borderRadius: 999, padding: "6px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 },
  quickRow: { display: "flex", flexWrap: "nowrap", gap: 6, padding: "8px 12px 10px", background: "#fff", overflowX: "auto" },
  quick: { border: "1px solid #d8dee7", background: "#fff", color: "#374151", borderRadius: 999, padding: "5px 11px", fontSize: 12, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 },
  addCart: { marginTop: 6, border: "none", color: "#fff", borderRadius: 999, padding: "5px 12px", fontSize: 11.5, fontWeight: 600, cursor: "pointer" },
  notify: { marginTop: 6, marginLeft: 6, border: "1px solid #d8dee7", background: "#fff", color: "#374151", borderRadius: 999, padding: "5px 12px", fontSize: 11.5, cursor: "pointer" },
  checkout: { alignSelf: "flex-start", marginTop: 8, color: "#fff", borderRadius: 999, padding: "8px 16px", fontSize: 13, fontWeight: 600, textDecoration: "none", boxShadow: "0 4px 12px rgba(0,0,0,.18)" },
  inputRow: { display: "flex", gap: 6, padding: "8px 10px 10px", borderTop: "1px solid #edf0f4", background: "#fff", alignItems: "center", flexShrink: 0 },
  input: { flex: "1 1 90px", border: "1px solid #d8dee7", borderRadius: 999, padding: "10px 14px", fontSize: 16, outline: "none", minWidth: 0, background: "#f8fafc" },   // 16px: iOS Safari zooms the page on focus below that
  iconBtn: { background: "#eef2f7", border: "1px solid #cfd6df", color: "#1f2937", width: 38, height: 38, borderRadius: "50%", cursor: "pointer", fontSize: 16, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: 0 },
  langBadge: { position: "absolute", right: -3, bottom: -3, minWidth: 18, height: 16, borderRadius: 8, border: "1px solid #cfd6df", background: "#fff", color: "#374151", fontSize: 9, fontWeight: 700, lineHeight: "14px", padding: "0 3px", cursor: "pointer" },
  send: { color: "#fff", border: "none", borderRadius: "50%", width: 40, height: 40, cursor: "pointer", fontSize: 16, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 4px 12px rgba(0,0,0,.20)" },
};

export default function ChatWidget({ clientKey = CLIENT_KEY, apiUrl = API, shopJwt: shopJwtProp, show, title, greeting, primaryColor, defaultLanguage }: {
  clientKey?: string; apiUrl?: string;
  /** V3.1 (§2): the shop user's JWT, passed by the shop's server layout (its access token lives in an httpOnly cookie that client JS cannot read). Preferred over the localStorage fallback below. */ shopJwt?: string;
  /** V3.2: resolved shop SiteSettings, passed by the shop's server layout from getPublicSettings(). Every prop is optional — when a prop is absent the widget uses the chatbot service's own resolved config (GET /api/license/public-config, which now carries the same public settings), then built-in defaults. `show={false}` renders nothing. */
  show?: boolean; title?: string; greeting?: string; primaryColor?: string; defaultLanguage?: string;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [licenceState, setLicenceState] = useState<any>(null);
  const [open, setOpen] = useState(false);
  // V4.4 animation: the panel stays mounted while the close animation runs.
  const [renderPanel, setRenderPanel] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [serverCfg, setServerCfg] = useState<{ title?: string; greeting?: string; primaryColor?: string; defaultLanguage?: string }>({});
  const effTitle = title || serverCfg.title || "Chat with us";
  const effColor = primaryColor || serverCfg.primaryColor || "#111827";
  const effLang = (defaultLanguage || serverCfg.defaultLanguage || "") as "" | "en" | "bn";
  const effGreeting = greeting || serverCfg.greeting || (effLang === "bn" ? "হ্যালো! পণ্য, শিপিং, ট্র্যাকিং বা কোনো পণ্য কী কাজে লাগে — আমাকে জিজ্ঞেস করুন।" : "Hi! Ask me about products, shipping, tracking, or what a product is good for.");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [quick, setQuick] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // V4.7: the session id is persisted in localStorage (per clientKey), so
  // reopening the widget — or reloading the page — RESUMES the same
  // server-side session, including its conversation memory (products in
  // focus, flows in progress, history). Before V4.7 the id lived only in
  // component state and every reload started a brand-new session.
  const sessionKey = `chatbot_session:${clientKey}`;
  const [sessionId, setSessionId] = useState<string | undefined>(() => { try { return localStorage.getItem(sessionKey) || undefined; } catch { return undefined; } });
  useEffect(() => { try { if (sessionId) localStorage.setItem(sessionKey, sessionId); } catch { /* storage unavailable */ } }, [sessionId, sessionKey]);
  const [imageEnabled, setImageEnabled] = useState(false);
  const [stockAlertsEnabled, setStockAlertsEnabled] = useState(false);
  const [shoppingEnabled, setShoppingEnabled] = useState(false);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  // V4.4: per-reply actions, single-row layout. V5.2: the hamburger "Menu" button
  // and its open/closed state are GONE — the standing menu items and the
  // latest reply's actions share the one inline row below the messages.
  const [actionsExpanded, setActionsExpanded] = useState(false);
  const [lastActions, setLastActions] = useState<MenuItem[]>([]);
  // V5.2: WhatsApp-style reply-to — the message the NEXT send quotes.
  const [replyTo, setReplyTo] = useState<Quote | null>(null);
  // V5.3: the VISUAL viewport (shrinks when the on-screen keyboard opens). On phones the panel fills it, so the input
  // row — and the attach button in it — is always pinned above the keyboard instead of being squeezed out.
  const [vp, setVp] = useState({ w: 1024, h: 800, top: 0 });
  useEffect(() => {
    const upd = () => { const v = window.visualViewport; setVp({ w: window.innerWidth, h: Math.round(v?.height ?? window.innerHeight), top: Math.round(v?.offsetTop ?? 0) }); };
    upd(); window.addEventListener("resize", upd); window.visualViewport?.addEventListener("resize", upd); window.visualViewport?.addEventListener("scroll", upd);
    return () => { window.removeEventListener("resize", upd); window.visualViewport?.removeEventListener("resize", upd); window.visualViewport?.removeEventListener("scroll", upd); };
  }, []);
  const isPhone = vp.w <= 480;
  // V5.2: touch tracking for swipe-right / long-press-to-reply.
  const touchRef = useRef<{ x: number; y: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  // V3 voice input: browser Web Speech API only — audio is processed by the
  // browser, never uploaded or stored by the chatbot service. The button is
  // hidden entirely when the browser does not support it.
  const [voiceLang, setVoiceLang] = useState<"bn-BD" | "en-US">(effLang === "bn" ? "bn-BD" : "en-US");
  const [listening, setListening] = useState(false);
  const voiceSupported = typeof window !== "undefined" && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  const fileRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // V4.4: the draft being typed survives closing the panel / reloading the
  // page. Scoped per clientKey; cleared the moment a message is sent.
  const draftKey = `chatbot_draft:${clientKey}`;
  // V2 verified order tracking: forward the shop user's token so the chatbot
  // can verify orders. Never order-number-only.
  // V3.1 (§2): prefer the shopJwt PROP (passed by the shop's server layout,
  // e.g. from getAccessToken()) - the reference shop keeps its token in an
  // httpOnly cookie, unreadable from client JS. Keep the localStorage lookup
  // as a fallback for other shops that do store a token there.
  const shopJwt = () => { if (shopJwtProp) return shopJwtProp; try { return localStorage.getItem("shop_token") || localStorage.getItem("accessToken") || undefined; } catch { return undefined; } };

  useEffect(() => {
    let cancelled = false;
    fetch(`${apiUrl}/license/public-config?clientKey=${encodeURIComponent(clientKey)}${effLang ? `&lang=${effLang}` : ""}&wv=${WIDGET_VERSION}`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled) { setEnabled(!!j?.data?.enabled); setLicenceState(j?.data?.licenceState || null); setImageEnabled(!!j?.data?.imageSearchEnabled); setStockAlertsEnabled(!!j?.data?.stockAlertsEnabled); setShoppingEnabled(!!j?.data?.shoppingEnabled); setMenuItems(Array.isArray(j?.data?.menu) ? j.data.menu : []); setQuick(j?.data?.quickReplies || []);
        setServerCfg({ title: j?.data?.title, greeting: j?.data?.greeting, primaryColor: j?.data?.primaryColor, defaultLanguage: j?.data?.defaultLanguage }); } })
      .catch(() => { if (!cancelled) setEnabled(false); }); // fail closed, like the shop's license gates
    return () => { cancelled = true; };
  }, [apiUrl, clientKey]);

  // V5.5 §18: Galada default Bengali font (Hind Siliguri fallback)
  useEffect(() => { try { if (!document.querySelector('link[data-chatbot-galada]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Galada&family=Hind+Siliguri:wght@400;600&display=swap'; l.setAttribute('data-chatbot-galada','1'); document.head.appendChild(l); } } catch { /* font is progressive enhancement */ } }, []);
  // V3.2: the greeting is the first message — set it once config is known
  // (prop, or the service's resolved settings) and the chat is still empty.
  useEffect(() => { setMsgs((prev) => (prev.length ? prev : [{ role: "assistant", text: effGreeting }])); }, [effGreeting]);

  useEffect(() => { bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight }); }, [msgs, open, vp.h]);

  // V4.4 draft persistence: restore once on mount, then save as they type.
  useEffect(() => { try { const d = localStorage.getItem(draftKey); if (d) setText((prev) => prev || d); } catch { /* storage unavailable */ } }, [draftKey]);
  useEffect(() => { try { if (text) localStorage.setItem(draftKey, text); else localStorage.removeItem(draftKey); } catch { /* storage unavailable */ } }, [text, draftKey]);
  const clearDraft = () => { try { localStorage.removeItem(draftKey); } catch { /* ignore */ } };

  // V4.4 animated open/close.
  const togglePanel = () => {
    if (open) {
      setOpen(false); setClosing(true);
      if (closeTimer.current) clearTimeout(closeTimer.current);
      closeTimer.current = setTimeout(() => { setRenderPanel(false); setClosing(false); }, 230);
    } else {
      if (closeTimer.current) clearTimeout(closeTimer.current);
      setRenderPanel(true); setClosing(false); setOpen(true);
    }
  };

  async function send(message: string, chipAction?: ChipAction) {
    const m = message.trim(); if (!m || busy) return;
    // V5.2: a pending quote rides with THIS send (and is then cleared);
    // the sent bubble renders it, the server feeds it to the AI.
    const quote = replyTo ? { role: replyTo.role, content: replyTo.content.slice(0, 300) } : undefined;
    setReplyTo(null);
    setText(""); clearDraft(); setBusy(true); setActionsExpanded(false);
    setMsgs((prev) => [...prev, { role: "user", text: m, quote }, { role: "assistant", text: "" }]);
    const patchLast = (fn: (msg: Msg) => Msg) => setMsgs((prev) => { const c = [...prev]; c[c.length - 1] = fn(c[c.length - 1]); return c; });
    // V4.5: chips/menu carry their route action; typed text carries none.
    const actionField = chipAction ? { action: { type: chipAction } } : {};
    const quoteField = quote ? { replyTo: quote } : {};
    let gotMeta = false;   // V4.8: once the server has answered the turn, never re-send it through the fallback (that double-processed the message)
    try {
      const res = await fetch(`${apiUrl}/chat/stream`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-chatbot-client-key": clientKey },
        body: JSON.stringify({ message: m, sessionId, shopJwt: shopJwt(), ...actionField, ...quoteField }),
      });
      if (!res.ok || !res.body) throw new Error("stream failed");
      const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n"); buffer = parts.pop() || "";
        for (const part of parts) {
          const event = /event: (.*)/.exec(part)?.[1]; const dataLine = /data: (.*)/s.exec(part)?.[1]; if (!dataLine) continue;
          const data = JSON.parse(dataLine);
          if (event === "meta") { gotMeta = true; setSessionId(data.sessionId); if (data.quickReplies) setQuick(data.quickReplies);
            // V4.4: keep the reply's tap-to-shop actions (dropped before V4.4).
            if (Array.isArray(data.actions)) setLastActions(data.actions);
            patchLast((msg) => ({ ...msg, products: data.products, recommendations: data.recommendations, sources: data.sources, hasMore: !!data.hasMore, actions: Array.isArray(data.actions) ? data.actions : msg.actions })); }
          if (event === "token") patchLast((msg) => ({ ...msg, text: msg.text + data.text }));
          // V4.8: the final event carries the COMPLETE reply — reconcile so a streamed text can never end up truncated or garbled.
          if (event === "done" && typeof data.reply === "string") patchLast((msg) => ({ ...msg, text: data.reply }));
        }
      }
    } catch {
      if (gotMeta) { patchLast((msg) => msg.text ? msg : { ...msg, text: "Sorry, the connection dropped before the reply finished. Please try again." }); return; }
      // Fallback: non-streaming endpoint (only when the server never answered)
      try {
        const r = await fetch(`${apiUrl}/chat/message`, { method: "POST",
          headers: { "content-type": "application/json", "x-chatbot-client-key": clientKey },
          body: JSON.stringify({ message: m, sessionId, shopJwt: shopJwt(), ...actionField, ...quoteField }) });
        const j = await r.json();
        setSessionId(j?.data?.sessionId);
        if (j?.data?.quickReplies) setQuick(j.data.quickReplies);
        if (Array.isArray(j?.data?.actions)) setLastActions(j.data.actions);
        // V4.2: on an error body (e.g. licence 403) show the server's own
        // message + fix instruction in the chat, not a generic failure.
        const errText = !r.ok && j?.message ? (j.fix ? `${j.message} ${j.fix}` : j.message) : null;
        patchLast(() => ({ role: "assistant", text: errText || j?.data?.reply || "Sorry, something went wrong.", products: j?.data?.products, recommendations: j?.data?.recommendations, sources: j?.data?.sources, hasMore: !!j?.data?.hasMore, actions: Array.isArray(j?.data?.actions) ? j.data.actions : undefined }));
      } catch { patchLast(() => ({ role: "assistant", text: "Sorry, I could not reach the chat service. Please try again." })); }
    } finally { setBusy(false); }
  }

  // V4 shopping actions: non-streaming POST to /chat/message carrying a
  // structured action (add_to_cart / apply_coupon) alongside the display text.
  // V4.6: also "product_details" — sent when a product card is tapped; the
  // server answers that product's details from the shop backend and
  // remembers it as the session's last-viewed product, so a following
  // "tell me about this product" / "what is it good for?" resolves to it.
  // V5.2: also "see_more" — the "See more" button under a listing; the
  // server answers with the NEXT page of the same list (hasMore rides
  // back on every reply so the button survives page after page).
  async function sendAction(action: { type: "add_to_cart" | "apply_coupon" | "product_details" | "see_more"; productId?: string; variantId?: number; quantity?: number; code?: string }, displayText: string) {
    const m = displayText.trim(); if (!m || busy) return;
    setBusy(true);
    setMsgs((prev) => [...prev, { role: "user", text: m }, { role: "assistant", text: "" }]);
    const patchLast = (fn: (msg: Msg) => Msg) => setMsgs((prev) => { const c = [...prev]; c[c.length - 1] = fn(c[c.length - 1]); return c; });
    try {
      const r = await fetch(`${apiUrl}/chat/message`, { method: "POST",
        headers: { "content-type": "application/json", "x-chatbot-client-key": clientKey },
        body: JSON.stringify({ message: m, sessionId, shopJwt: shopJwt(), action }) });
      const j = await r.json();
      setSessionId(j?.data?.sessionId);
      if (j?.data?.quickReplies) setQuick(j.data.quickReplies);
      if (Array.isArray(j?.data?.actions)) setLastActions(j.data.actions);
      // V4.2: surface server error message + fix (e.g. licence 403) in chat.
      const errText = !r.ok && j?.message ? (j.fix ? `${j.message} ${j.fix}` : j.message) : null;
      patchLast(() => ({ role: "assistant", text: errText || j?.data?.reply || "Sorry, something went wrong.", products: j?.data?.products, recommendations: j?.data?.recommendations, sources: j?.data?.sources, hasMore: !!j?.data?.hasMore, checkoutUrl: j?.data?.cart?.checkoutUrl, actions: Array.isArray(j?.data?.actions) ? j.data.actions : undefined }));
    } catch { patchLast(() => ({ role: "assistant", text: "Sorry, I could not reach the chat service. Please try again." })); }
    finally { setBusy(false); }
  }

  // V3 back-in-stock alerts: subscribe from an out-of-stock product card.
  async function notifyMe(p: ChatProduct) {
    const contact = window.prompt("Phone number or email for the stock alert:");
    if (!contact) return;
    try {
      const r = await fetch(`${apiUrl}/chat/stock-alerts`, { method: "POST",
        headers: { "content-type": "application/json", "x-chatbot-client-key": clientKey },
        body: JSON.stringify({ productId: p.id || undefined, productSlug: p.slug, productName: p.name, contact, sessionId }) });
      const j = await r.json();
      setMsgs((prev) => [...prev, { role: "assistant", text: j?.data?.reply || j?.message || "Stock alert saved." }]);
    } catch { setMsgs((prev) => [...prev, { role: "assistant", text: "Sorry, I could not save that stock alert." }]); }
  }

  // V3 voice input: mic fills and sends the message via SpeechRecognition.
  function startVoice() {
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Ctor || listening) return;
    const rec = new Ctor();
    rec.lang = voiceLang; rec.interimResults = false; rec.maxAlternatives = 1;
    rec.onresult = (e: any) => { const transcript = e?.results?.[0]?.[0]?.transcript || ""; setListening(false); if (transcript) send(transcript); };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    setListening(true);
    try { rec.start(); } catch { setListening(false); }
  }

  // V2 picture search: posts the file to /chat/image-search. The file is kept
  // only temporarily by the service (auto-delete, metadata-only in the DB).
  async function sendImage(file: File) {
    if (busy) return; setBusy(true);
    setMsgs((prev) => [...prev, { role: "user", text: `📷 ${file.name}` }, { role: "assistant", text: "" }]);
    const patchLast = (fn: (msg: Msg) => Msg) => setMsgs((prev) => { const c = [...prev]; c[c.length - 1] = fn(c[c.length - 1]); return c; });
    try {
      const form = new FormData(); form.append("image", file);
      if (sessionId) form.append("sessionId", sessionId);
      if (text.trim()) form.append("caption", text.trim());
      const r = await fetch(`${apiUrl}/chat/image-search`, { method: "POST", headers: { "x-chatbot-client-key": clientKey }, body: form });
      const j = await r.json();
      patchLast(() => ({ role: "assistant", text: j?.data?.reply || j?.message || "Sorry, I could not read that picture.", products: j?.data?.products, hasMore: !!j?.data?.hasMore }));
    } catch { patchLast(() => ({ role: "assistant", text: "Sorry, the picture upload failed. Please try again." })); }
    finally { setBusy(false); }
  }

  if (show === false) return null;
  const ls = licenceState;
  const notice = ls?.notice;
  const hardLocked = !!(ls && (ls.maintenance || (ls.locked && ls.lockBehaviour === "FULL_LOCK")));
  const readOnly = !!(ls && ls.locked && ls.lockBehaviour === "READ_ONLY");
  if (enabled === null) return null;
  if (enabled !== true && !hardLocked && !readOnly) return null;
  if (hardLocked) {
    // V5.5 whole-widget centred modal/message
    return (<>
      <style>{WIDGET_CSS}</style>
      <div role="dialog" aria-modal="true" style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(15,23,42,.45)", padding: 16, fontFamily: "'Galada','Hind Siliguri',system-ui,sans-serif" }}>
        <div style={{ background: "#fff", borderRadius: 18, maxWidth: 420, width: "100%", padding: "28px 24px", textAlign: "center", boxShadow: "0 24px 60px rgba(0,0,0,.3)", lineHeight: 1.6 }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 8 }}>{notice?.title || "This service is temporarily unavailable"}</div>
          <div style={{ fontSize: 13.5, color: "#374151", marginBottom: 14 }}>{notice?.message || "Please contact website service provider WebCraft"}</div>
          {notice?.supportContact ? <div style={{ fontSize: 14, marginBottom: 8 }}>{notice.supportContact}</div> : null}
          <a href={notice?.renewalUrl || notice?.contactUrl || "https://webcraft.com.bd"} target="_blank" rel="noreferrer" style={{ display: "inline-block", background: effColor, color: "#fff", borderRadius: 999, padding: "9px 20px", textDecoration: "none", fontWeight: 600 }}>Please contact website service provider WebCraft</a>
          {ls?.showPoweredByBranding !== false ? <div style={{ marginTop: 16, fontSize: 12, color: "#6b7280" }}>Developed by: <a href="https://webcraft.com.bd" target="_blank" rel="noreferrer">webcraft.com.bd</a></div> : null}
        </div>
      </div>
    </>);
  }

  // V5.2 single-row actions (no menu button): the latest reply's actions
  // win; before any reply (or when a reply carries none) the standing
  // tap-to-shop menu items fill the row. Collapsed = first few + "More";
  // expanded = all, inline in the same row.
  const rowActions: MenuItem[] = lastActions.length ? lastActions : menuItems;
  const visibleActions = actionsExpanded ? rowActions : rowActions.slice(0, ACTIONS_PREVIEW);
  const hasMoreActions = rowActions.length > ACTIONS_PREVIEW;

  // V5.2: reply-to gestures — swipe RIGHT on a message (mostly
  // horizontal, so vertical scrolling never triggers it) or LONG-PRESS
  // it (550ms without moving) starts a quoted reply, WhatsApp-style.
  // Desktop uses the hover ↩ button rendered over each message.
  const startReply = (msg: Msg) => { if (msg.text) setReplyTo({ role: msg.role, content: msg.text }); };
  const onMsgTouchStart = (msg: Msg) => (e: React.TouchEvent) => {
    const t = e.touches[0]; if (!t) return;
    if (touchRef.current?.timer) clearTimeout(touchRef.current.timer);
    const timer = setTimeout(() => startReply(msg), 550);
    touchRef.current = { x: t.clientX, y: t.clientY, timer };
  };
  const onMsgTouchMove = () => { if (touchRef.current?.timer) { clearTimeout(touchRef.current.timer); touchRef.current.timer = undefined; } };
  const onMsgTouchEnd = (msg: Msg) => (e: React.TouchEvent) => {
    const st = touchRef.current; touchRef.current = null;
    if (st?.timer) clearTimeout(st.timer);
    if (!st) return;
    const t = e.changedTouches[0]; if (!t) return;
    if (t.clientX - st.x > 48 && Math.abs(t.clientY - st.y) < 40) startReply(msg);
  };

  const renderCard = (p: ChatProduct, imgSize: number) => (
    <div key={p.id || p.name} style={s.card}>
      {p.image ? <img src={p.image} alt={p.name} width={imgSize} height={imgSize} style={{ borderRadius: 10, objectFit: "cover", cursor: "pointer" }} title={effLang === "bn" ? "বিবরণ দেখুন" : "See details"} onClick={() => sendAction({ type: "product_details", productId: p.id }, effLang === "bn" ? `${p.name} সম্পর্কে বলুন` : `Tell me about ${p.name}`)} /> : null}
      <div style={{ fontSize: 13, minWidth: 0 }}>
        <div style={{ fontWeight: 600, color: "#111827", cursor: "pointer" }} title={effLang === "bn" ? "বিবরণ দেখুন" : "See details"} onClick={() => sendAction({ type: "product_details", productId: p.id }, effLang === "bn" ? `${p.name} সম্পর্কে বলুন` : `Tell me about ${p.name}`)}>{p.name}</div>
        {p.variants?.[0]?.label ? <div style={{ color: "#6b7280", fontSize: 12 }}>{p.variants[0].label}</div> : null}
        <div>
          {p.price !== undefined ? <span style={s.price}>{p.price}</span> : null}
          {p.comparePrice !== undefined && p.price !== undefined && p.comparePrice > p.price ? <span style={s.compare}>{p.comparePrice}</span> : null}
          {p.stock !== undefined ? <span style={p.stock > 0 ? s.badgeIn : s.badgeOut}>{p.stock > 0 ? "In stock" : "Out of stock"}</span> : null}
        </div>
        {shoppingEnabled ? (
          <button type="button" onClick={() => sendAction({ type: "add_to_cart", productId: p.id, variantId: p.variants?.[0]?.id, quantity: 1 }, `Add to cart: ${p.name}`)} style={{ ...s.addCart, background: effColor }}>Add to cart</button>
        ) : null}
        {stockAlertsEnabled && p.stock !== undefined && p.stock <= 0 ? (
          <button type="button" onClick={() => notifyMe(p)} style={s.notify}>Notify me when back in stock</button>
        ) : null}
      </div>
    </div>
  );

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <button aria-label="Open chat" hidden={isPhone && renderPanel && !closing} style={{ ...s.fab, background: `linear-gradient(135deg, ${effColor}, ${effColor}cc)` }} onClick={togglePanel}>{open ? "×" : "💬"}</button>
      {renderPanel && (
        <div data-chatbot-widget={WIDGET_VERSION} style={{ ...s.panel, ...(isPhone ? {
          // V5.5: as large as possible but NOT edge-to-edge — a 10px margin (more where the phone has a notch / home bar),
          // rounded corners and a soft shadow. Sized from the VISUAL viewport so the keyboard never covers the input.
          left: 10, right: 10, bottom: "auto", width: "auto", maxWidth: "none", maxHeight: "none", borderRadius: 18, boxShadow: "0 12px 40px rgba(15,23,42,.28)",
          top: `calc(${vp.top}px + max(10px, env(safe-area-inset-top, 0px)))`,
          height: `calc(${vp.h}px - max(10px, env(safe-area-inset-top, 0px)) - max(10px, env(safe-area-inset-bottom, 0px)))`,
        } : {}), animation: closing ? "cbPanelOut .23s ease-in forwards" : "cbPanelIn .28s cubic-bezier(.21,1.02,.55,1.01)" }}>
          <div style={{ ...s.header, background: `linear-gradient(135deg, ${effColor}, ${effColor}d9)` }}>
            <div style={s.avatar}>💬</div>
            <div style={{ minWidth: 0 }}>
              <div style={s.headerTitle}>{effTitle}</div>
              <div style={s.headerSub}><span style={s.dot} />{effLang === "bn" ? "অনলাইন · সাধারণত সঙ্গে সঙ্গে উত্তর দেয়" : "Online · typically replies instantly"}</div>
            </div>
            <button type="button" aria-label="Close chat" style={s.closeBtn} onClick={togglePanel}>×</button>
          </div>
          {notice ? <div style={{ background: "#fff7ed", color: "#9a3412", fontSize: 13, padding: "8px 14px", textAlign: "center", lineHeight: 1.6 }}>{notice.title} — {notice.message} <a href={notice.renewalUrl || notice.contactUrl || "https://webcraft.com.bd"} target="_blank" rel="noreferrer">webcraft.com.bd</a></div> : null}
          <div style={s.body} ref={bodyRef} className="cb-body">
            {msgs.map((msg, i) => (
              <div key={i} style={{ display: "flex", flexDirection: "column" }}>
                <div className="cb-msgwrap" style={{ alignSelf: msg.role === "user" ? "flex-end" : "flex-start", maxWidth: msg.role === "user" ? "85%" : "88%" }}
                  onTouchStart={onMsgTouchStart(msg)} onTouchMove={onMsgTouchMove} onTouchEnd={onMsgTouchEnd(msg)}>
                  <div style={{ ...(msg.role === "user" ? { ...s.user, background: effColor } : s.bot), alignSelf: "auto", maxWidth: "100%" }}>
                    {msg.quote ? (
                      <div style={msg.role === "user" ? s.quoteInBubble : s.quoteInBubbleBot} title={msg.quote.content}>↪ {msg.quote.role === "assistant" ? effTitle : (effLang === "bn" ? "আপনি" : "You")}: {msg.quote.content}</div>
                    ) : null}
                    {msg.text ? msg.text : (busy && i === msgs.length - 1 ? (
                      <span aria-label="Typing" style={{ display: "inline-flex", gap: 4, padding: "2px 0" }}>
                        {[0, 1, 2].map((d) => <span key={d} style={{ width: 7, height: 7, borderRadius: "50%", background: "#9ca3af", display: "inline-block", animation: `cbDot 1.1s ${d * 0.18}s infinite` }} />)}
                      </span>
                    ) : "…")}
                  </div>
                  {msg.text ? (
                    <button type="button" className="cb-replybtn" style={{ ...s.replyBtn, ...(msg.role === "user" ? { left: -10 } : { right: -10 }) }}
                      aria-label={effLang === "bn" ? "এই মেসেজের উত্তরে লিখুন" : "Reply to this message"} title={effLang === "bn" ? "উত্তর দিন" : "Reply"}
                      onClick={() => startReply(msg)}>↩</button>
                  ) : null}
                </div>
                {msg.products?.map((p) => renderCard(p, 56))}
                {msg.recommendations?.length ? (
                  <div style={{ fontSize: 12.5, marginTop: 8, fontWeight: 600, color: "#374151" }}>You may also like:
                    {msg.recommendations.map((p) => renderCard(p, 48))}
                  </div>
                ) : null}
                {msg.sources?.length ? (
                  <div style={{ fontSize: 12, marginTop: 4 }}>Sources: {msg.sources.map((src, j) => (
                    <span key={j}> <a href={src.url} target="_blank" rel="noreferrer">{src.title || src.url}</a></span>))}</div>
                ) : null}
                {msg.checkoutUrl ? (
                  <a href={msg.checkoutUrl} style={{ ...s.checkout, background: effColor }}>Go to checkout →</a>
                ) : null}
                {msg.hasMore && i === msgs.length - 1 ? (
                  <button type="button" style={s.seeMore} disabled={busy} onClick={() => sendAction({ type: "see_more" }, effLang === "bn" ? "আরো দেখুন" : "See more")}>{effLang === "bn" ? "আরো দেখুন ↓" : "See more ↓"}</button>
                ) : null}
              </div>
            ))}
          </div>
          {rowActions.length > 0 ? (
            <div style={s.actionRow} className="cb-scrollrow">
              {visibleActions.map((item) => <button key={item.id || item.label} style={s.action} onClick={() => send(item.message || item.label, MENU_ACTION_BY_ID[item.id] || CHIP_ACTION_BY_LABEL[item.message || item.label])}>{item.label}</button>)}
              {hasMoreActions ? (
                <button type="button" style={s.moreBtn} onClick={() => setActionsExpanded((v) => !v)}>{actionsExpanded ? (effLang === "bn" ? "কম দেখুন" : "Less") : `⋯ ${effLang === "bn" ? "আরও" : "More"}`}</button>
              ) : null}
            </div>
          ) : null}
          {quick.length > 0 ? (
            <div style={s.quickRow} className="cb-scrollrow">{quick.map((q) => <button key={q} style={s.quick} onClick={() => send(q, CHIP_ACTION_BY_LABEL[q])}>{q}</button>)}</div>
          ) : null}
          {replyTo ? (
            <div style={s.quoteBar}>
              <span aria-hidden="true">↪</span>
              <span style={s.quoteBarText} title={replyTo.content}>{effLang === "bn" ? "উত্তরে" : "Replying to"} {replyTo.role === "assistant" ? effTitle : (effLang === "bn" ? "আপনি" : "You")}: {replyTo.content}</span>
              <button type="button" style={s.quoteCancel} aria-label={effLang === "bn" ? "উত্তর বাতিল করুন" : "Cancel reply"} onClick={() => setReplyTo(null)}>✕</button>
            </div>
          ) : null}
          <form style={s.inputRow} onSubmit={(e) => { e.preventDefault(); send(text); }}>
            {imageEnabled ? (<>
              <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) sendImage(f); e.target.value = ""; }} />
              <button style={s.iconBtn} type="button" aria-label="Search by picture" title={effLang === "bn" ? "ছবি দিয়ে খুঁজুন" : "Search by picture"} onClick={() => fileRef.current?.click()} disabled={busy}><IconClip /></button>
            </>) : null}
            <input style={s.input} disabled={readOnly} value={text} onChange={(e) => setText(e.target.value)} placeholder={readOnly ? (effLang === "bn" ? "শুধু দেখা যাবে" : "Read only") : (effLang === "bn" ? "আপনার মেসেজ লিখুন…" : "Type your message…")} />
            {voiceSupported ? (
              <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
                <button style={{ ...s.iconBtn, ...(listening ? { background: effColor, color: "#fff", borderColor: effColor } : {}) }} type="button" aria-label="Voice input" onClick={startVoice} disabled={busy}><IconMic /></button>
                <button style={s.langBadge} type="button" aria-label="Voice language" title="Voice language: bn-BD / en"
                  onClick={() => setVoiceLang((l) => (l === "bn-BD" ? "en-US" : "bn-BD"))}>{voiceLang === "bn-BD" ? "বাং" : "EN"}</button>
              </span>
            ) : null}
            <button style={{ ...s.send, background: effColor }} type="submit" disabled={busy || readOnly} aria-label="Send"><IconSend /></button>
          </form>
          {licenceState?.showPoweredByBranding !== false ? <div style={{ textAlign: "center", fontSize: 11, color: "#9ca3af", padding: "4px 0 8px" }}>Developed by: <a href="https://webcraft.com.bd" target="_blank" rel="noreferrer" style={{ color: "#9ca3af" }}>webcraft.com.bd</a></div> : null}
        </div>
      )}
    </>
  );
}
