/**
 * V5.4 — the developer console's CATALOGUES: what can be switched on per client (features, plans, licence states) and
 * what each setting means (label, group, control type, help). The admin page renders its forms from these, so adding a
 * feature or a setting is a one-line change here — never a UI change.
 */
import { SETTING_KEYS } from "../Settings/settings.keys";
import { CLIENT_SCOPED_KEYS } from "../Settings/client.overrides";

export interface FeatureDef { key: string; label: string; description: string; group: "Core" | "Shopping" | "Channels"; valueType?: "BOOLEAN" | "INT"; defaultValue?: boolean | number | null; isCore?: boolean }
/** Only features the code actually gates on (LicenseService.isFeatureEnabled) — nothing decorative. */
export const FEATURE_CATALOG: FeatureDef[] = [
  { key: "chatbot", label: "Chatbot (master switch)", group: "Core", description: "Off = the widget never appears and every chat request is refused." },
  { key: "chatbotImageSearch", label: "Search by picture", group: "Shopping", description: "Customers can attach a photo and get matching products." },
  { key: "chatbotShopping", label: "Add to cart & buy in chat", group: "Shopping", description: "Cart actions and the guided buy flow." },
  { key: "chatbotReturns", label: "Returns & exchanges", group: "Shopping", description: "Return / exchange requests taken inside the chat." },
  { key: "chatbotGift", label: "Gift orders", group: "Shopping", description: "Gift wrap, message and recipient in chat orders." },
  { key: "chatbotStockAlerts", label: "Back-in-stock alerts", group: "Shopping", description: "\"Notify me\" subscriptions for out-of-stock products." },
  { key: "chatbotMessenger", label: "Facebook Messenger channel", group: "Channels", description: "Serve the same assistant inside Messenger." },
  { key: "whatsappChannel", label: "WhatsApp channel", group: "Channels", description: "Serve the same assistant on WhatsApp (per-client number, templates outside the 24h window)." },
  { key: "chatbotMonthlyMessages", label: "Monthly chat messages cap", group: "Core", description: "Maximum customer chat messages per calendar month (website + Messenger). Null = unlimited.", valueType: "INT", defaultValue: null },
];
/** V5.5 WebCraft catalog import JSON — generated from FEATURE_CATALOG, the same source gates/catalog UI read.
 *  Policy fields are first-class licence fields and are NEVER included here. */
export const webcraftImportJson = () => FEATURE_CATALOG.map((f, i) => ({
  key: f.key, label: f.label, group: f.group, valueType: f.valueType || "BOOLEAN",
  defaultValue: f.defaultValue !== undefined ? f.defaultValue : false, isCore: !!f.isCore, sortOrder: (i + 1) * 10, requires: [], conflicts: [],
}));
export const FEATURE_KEYS = FEATURE_CATALOG.map((f) => f.key);
export interface PlanDef { key: string; label: string; features: string[] }
export const PLANS: PlanDef[] = [
  { key: "starter", label: "Starter", features: ["chatbot", "chatbotStockAlerts"] },
  { key: "growth", label: "Growth", features: ["chatbot", "chatbotStockAlerts", "chatbotImageSearch", "chatbotShopping", "chatbotReturns"] },
  { key: "pro", label: "Pro (everything)", features: FEATURE_KEYS },
];
export const LICENSE_STATUSES = ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED", "EXPIRED"] as const;
export const featuresForPlan = (plan: string): Record<string, boolean> => {
  const p = PLANS.find((x) => x.key === plan); const on = new Set(p?.features || []);
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, on.has(k)]));
};
/** Keep only catalogue keys, as strict booleans. */
export const sanitiseFeatures = (raw: unknown): Record<string, boolean | number | null> => {
  const out: Record<string, boolean | number | null> = {};
  if (raw && typeof raw === "object") for (const f of FEATURE_CATALOG) if (f.key in (raw as any)) {
    const v = (raw as any)[f.key];
    out[f.key] = f.valueType === "INT" ? (v === null || v === "" ? null : Number.isFinite(Number(v)) ? Math.floor(Number(v)) : null) : v === true;
  }
  return out;
};

export type SettingType = "boolean" | "text" | "textarea" | "color" | "select" | "secret";
export interface SettingMeta { key: string; label: string; group: string; type: SettingType; help: string; options?: { value: string; label: string }[]; perClient: boolean; secret: boolean }
const META: Record<string, Partial<SettingMeta> & { label: string; group: string; help: string }> = {
  chatbot_show: { label: "Show the chatbot", group: "Appearance", help: "Master visibility switch for the widget on the storefront.", type: "boolean" },
  chatbot_title: { label: "Window title", group: "Appearance", help: "Heading shown at the top of the chat window.", type: "text" },
  chatbot_greeting: { label: "Greeting", group: "Appearance", help: "First message a visitor sees.", type: "textarea" },
  chatbot_primary_color: { label: "Brand colour", group: "Appearance", help: "Widget icon, header, footer, send button and customer bubbles. Blank = host site theme, then the business-type default (school green/blue, WebCraft plum/pink).", type: "color" },
  chatbot_accent_color: { label: "Accent colour", group: "Appearance", help: "Widget orbit ring/discs, links and highlights, paired with the brand colour. Blank = host accent, derived from the brand colour, or the business-type default.", type: "color" },
  chatbot_default_language: { label: "Default language", group: "Appearance", help: "Used until the customer writes in another language.", type: "select", options: [{ value: "", label: "Auto-detect" }, { value: "en", label: "English" }, { value: "bn", label: "Bangla" }] },
  chatbot_menu_enabled: { label: "Tap-to-shop menu", group: "Behaviour", help: "Show the quick-action row (categories, offers, tracking…).", type: "boolean" },
  chatbot_preset_lines: { label: "Preset lines (quick queries)", group: "Appearance", help: "Tappable quick-query chips at chat start (BN/EN label + query, icon, send-query / open-link / lead). This client's own saved set wins; otherwise the platform defaults for its business type (Platform settings, per type), then the seeded type defaults. [] = none.", type: "textarea" },
  chatbot_lead_capture_enabled: { label: "Lead capture", group: "Behaviour", help: "Politely offer to note down products the shop does not carry.", type: "boolean" },
  chatbot_gift_order_enabled: { label: "Gift ordering", group: "Behaviour", help: "Allow gift orders in chat (also needs the Gift feature).", type: "boolean" },
  chatbot_fb_enabled: { label: "Messenger replies", group: "Behaviour", help: "Answer Facebook Messenger messages.", type: "boolean" },
  chatbot_ai_instructions: { label: "Extra AI instructions", group: "Behaviour", help: "Tone, offers or local wording. Can never override grounding, privacy or verification rules.", type: "textarea" },
  chatbot_gift_wrap_standard_fee: { label: "Standard gift wrap fee", group: "Gift pricing", help: "Quoted to customers; the shop server charges the real fee.", type: "text" },
  chatbot_gift_wrap_premium_fee: { label: "Premium gift wrap fee", group: "Gift pricing", help: "Quoted to customers; the shop server charges the real fee.", type: "text" },
  chatbot_support_email: { label: "Support email", group: "Support contacts", help: "Shown when a customer asks for a person.", type: "text" },
  chatbot_support_phone: { label: "Support phone", group: "Support contacts", help: "Shown when a customer asks for a person.", type: "text" },
  chatbot_support_whatsapp: { label: "Support WhatsApp", group: "Support contacts", help: "Number or wa.me link.", type: "text" },
  chatbot_support_messenger_url: { label: "Messenger link", group: "Support contacts", help: "m.me link to the shop's page.", type: "text" },
  chatbot_backend_url: { label: "Chatbot backend URL", group: "Connection", help: "Where the widget finds this service (global).", type: "text" },
  chatbot_ai_provider: { label: "AI provider", group: "AI engine", help: "openai-compatible, gemini or anthropic (global).", type: "text" },
  chatbot_ai_model: { label: "Chat model", group: "AI engine", help: "Model name for replies (global).", type: "text" },
  chatbot_ai_api_key: { label: "AI API key", group: "AI engine", help: "Never shown after saving; leave blank to keep it.", type: "secret" },
  chatbot_ai_base_url: { label: "AI base URL", group: "AI engine", help: "For OpenAI-compatible providers (global).", type: "text" },
  chatbot_ai_vision_model: { label: "Vision model", group: "AI engine", help: "Optional; derived from the chat model when blank.", type: "text" },
  chatbot_embedding_model: { label: "Embedding model", group: "AI engine", help: "Optional; derived from the provider when blank.", type: "text" },
  chatbot_web_search_provider: { label: "Web search provider", group: "AI engine", help: "For \"what is this good for\" answers (global).", type: "text" },
  chatbot_web_search_api_key: { label: "Web search API key", group: "AI engine", help: "Never shown after saving; leave blank to keep it.", type: "secret" },
};
export const SETTINGS_CATALOG: SettingMeta[] = SETTING_KEYS.map((d) => {
  const m = META[d.key] || { label: d.key.replace(/^chatbot_/, "").replace(/_/g, " "), group: "Advanced", help: "" };
  const secretish = d.secret && /(api_key)$/.test(d.key);
  return { key: d.key, label: m.label, group: m.group, help: m.help, type: (secretish ? "secret" : m.type || (d.kind === "boolean" ? "boolean" : d.kind === "text" ? "textarea" : "text")) as SettingType,
    options: m.options, perClient: CLIENT_SCOPED_KEYS.some((c) => c.key === d.key), secret: d.secret };
});
