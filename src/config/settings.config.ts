import { aiConfig, webSearchConfig } from "./ai.config";
/**
 * V3.2 — two-way shop settings.
 *
 * Bootstrap / fallback values for the Settings resolver. Resolution order for
 * every chatbot_* key is: shop SiteSettings -> chatbot DB overrides -> these
 * .env values. An empty string at any level means "not set" and falls through.
 */
const num = (v: string | undefined, d: number) => { const n = Number(v); return v !== undefined && v !== "" && Number.isFinite(n) ? n : d; };
const bool = (v: string | undefined, d: boolean) => (v === undefined || v === "" ? d : String(v).toLowerCase() === "true");

export const settingsServiceConfig = {
  /** Shared secret for the shop's server-to-server GET /site-settings/chatbot-config
   *  endpoint (added by the optional shop patch). Same value as the shop's
   *  CHATBOT_CONFIG_SECRET. Empty = endpoint not used; secrets then come from
   *  DB overrides / .env only. */
  shopConfigSecret: process.env.SHOP_CONFIG_SECRET || "",
  /** How long resolved shop settings are cached before re-fetching. */
  cacheTtlMs: num(process.env.SETTINGS_CACHE_TTL_MS, 60_000),
  /** Shop endpoint paths (relative to SHOP_API_BASE_URL). Config-driven like
   *  every other shop path, so other shops can differ. */
  paths: {
    publicSettings: process.env.SHOP_SETTINGS_PATH || "/site-settings",
    chatbotConfig: process.env.SHOP_CHATBOT_CONFIG_PATH || "/site-settings/chatbot-config",
    settingsAdmin: process.env.SHOP_SETTINGS_ADMIN_PATH || "/site-settings/admin",
    authMe: process.env.SHOP_AUTH_ME_PATH || "/auth/me",
  },
};

/** .env fallback values, keyed by the shop registry setting key. */
export const envSettingFallbacks: Record<string, unknown> = {
  chatbot_show: bool(process.env.CHATBOT_SHOW, true),
  chatbot_backend_url: process.env.CHATBOT_BACKEND_URL || "",
  chatbot_title: process.env.CHATBOT_TITLE || "",
  chatbot_greeting: process.env.CHATBOT_GREETING || "",
  chatbot_primary_color: process.env.CHATBOT_PRIMARY_COLOR || "",
  chatbot_accent_color: process.env.CHATBOT_ACCENT_COLOR || "",
  chatbot_default_language: process.env.CHATBOT_DEFAULT_LANGUAGE || "",
  chatbot_ai_provider: aiConfig.provider || "",
  chatbot_ai_model: aiConfig.model || "",
  chatbot_ai_api_key: aiConfig.apiKey || "",
  chatbot_ai_base_url: aiConfig.baseUrl || "",
  // V4.4: vision-model override fallback (.env AI_VISION_MODEL). Blank is
  // fine — the Ai client derives a vision model from provider/model.
  chatbot_ai_vision_model: aiConfig.visionModel || "",
  // V5.0: embedding-model override fallback (.env CHATBOT_EMBEDDING_MODEL).
  // Blank is fine — the Embeddings module derives the model from the
  // configured provider, using the same AI key as chat (no new service).
  chatbot_embedding_model: aiConfig.embeddingModel || "",
  chatbot_web_search_provider: webSearchConfig.provider || "",
  chatbot_web_search_api_key: webSearchConfig.apiKey || "",
  // V4.3: gift-ordering switch fallback. The real switch is the shop's
  // public Settings → Chatbot key `chatbot_gift_order_enabled` (shop wins,
  // then DB override). SHOP_GIFT_ORDER_ENABLED survives ONLY as this .env
  // fallback for pre-switch installs; bool(..., false) means unset = false,
  // and resolveSettings additionally forces false when nothing set it.
  chatbot_gift_order_enabled: bool(process.env.SHOP_GIFT_ORDER_ENABLED, false),
  // V4 fallbacks (empty fee = consumer default: standard 100 / premium 250)
  chatbot_gift_wrap_standard_fee: process.env.CHATBOT_GIFT_WRAP_STANDARD_FEE || "",
  chatbot_gift_wrap_premium_fee: process.env.CHATBOT_GIFT_WRAP_PREMIUM_FEE || "",
  chatbot_menu_enabled: bool(process.env.CHATBOT_MENU_ENABLED, true),
  chatbot_fb_enabled: bool(process.env.CHATBOT_FB_ENABLED, false),
  chatbot_lead_capture_enabled: bool(process.env.CHATBOT_LEAD_CAPTURE_ENABLED, true),
  // V4.6: human-contact channel overrides (.env level). Blank is normal —
  // the shop's public contact_email / contact_phone / contact_whatsapp /
  // social_facebook keys are read live and usually carry these already.
  // V4.7: owner's additional AI instructions (.env level; docs/AI-SOP.md
  // §13). Multi-line values are fine in a quoted .env entry. Blank = the
  // built-in SOP governs on its own.
  chatbot_ai_instructions: process.env.CHATBOT_AI_INSTRUCTIONS || "",
  chatbot_support_email: process.env.CHATBOT_SUPPORT_EMAIL || "",
  chatbot_support_phone: process.env.CHATBOT_SUPPORT_PHONE || "",
  chatbot_support_whatsapp: process.env.CHATBOT_SUPPORT_WHATSAPP || "",
  chatbot_support_messenger_url: process.env.CHATBOT_SUPPORT_MESSENGER_URL || "",
  // Orbit/preset round: platform-default preset lines JSON (per-client
  // chatbot_preset_lines setting wins; businessType defaults otherwise).
  chatbot_preset_lines: process.env.CHATBOT_PRESET_LINES || "",
};
