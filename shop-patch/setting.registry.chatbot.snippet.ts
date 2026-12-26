/**
 * SHOP PATCH (optional) — chatbot settings for the WebCraft shop backend.
 * Paste into: src/app/modules/SiteSettings/setting.registry.ts
 *
 * The shop's settings are registry-driven: adding these definitions is ALL
 * that is needed for a "Chatbot" section to appear in the shop admin
 * dashboard (Settings page), with no migration and no frontend change.
 *
 * Placement:
 *  1. Add the group object to the SETTING_GROUPS array (step A).
 *  2. Add the defs to the SETTING_DEFS array (step B) — e.g. at the end,
 *     before the closing `];`.
 *
 * Rules respected (enforced by the registry file itself):
 *  - every def's group must exist in SETTING_GROUPS;
 *  - a def with type "secret" must NOT be isPublic (the file throws at
 *    startup otherwise) — none of the secret defs below are public;
 *  - public defs are exposed by the unauthenticated GET /site-settings,
 *    so only genuinely public values (show/title/greeting/…) use `...P`.
 */

// ── STEP A: add to SETTING_GROUPS ──────────────────────────────────────
{
  key: "chatbot",
  label: "Chatbot",
  icon: "MessageSquare",
},

// ── STEP B: add to SETTING_DEFS ────────────────────────────────────────
// ── chatbot (public: read by the chatbot service + storefront) ──
d("chatbot", "chatbot_show", "boolean", true, "Show chatbot", {
  ...P,
  description: "Master switch for the customer chatbot widget on the storefront.",
}),
d("chatbot", "chatbot_backend_url", "url", "", "Chatbot backend URL", {
  ...P,
  maxLength: 300,
  description: "Public URL of the chatbot service, e.g. https://chat.example.com/api. Leave blank to use the storefront's NEXT_PUBLIC_CHATBOT_API_URL / the chatbot's .env.",
}),
d("chatbot", "chatbot_title", "string", "", "Chatbot title", {
  ...P,
  maxLength: 80,
  description: "Heading shown at the top of the chat window. Blank = the chatbot's default / .env value.",
}),
d("chatbot", "chatbot_greeting", "text", "", "Chatbot greeting", {
  ...P,
  maxLength: 500,
  description: "First message the chatbot shows. Blank = the chatbot's default / .env value.",
}),
d("chatbot", "chatbot_primary_color", "string", "", "Chatbot primary colour", {
  ...P,
  maxLength: 30,
  description: "Hex colour like #111827 for the chat button and header. Blank = the chatbot's default / .env value.",
}),
d("chatbot", "chatbot_accent_color", "string", "", "Chatbot accent colour", {
  ...P,
  maxLength: 30,
  description: "Hex colour paired with the primary colour (orbit ring, links, highlights). Blank = derived / business-type default.",
}),
d("chatbot", "chatbot_default_language", "string", "", "Chatbot default language", {
  ...P,
  maxLength: 10,
  description: "\"en\" or \"bn\". Blank = auto-detect from the customer's message.",
}),
// ── chatbot (server-only: NEVER public — the chatbot service fetches
//    these through the secret-guarded GET /site-settings/chatbot-config
//    endpoint, see setting.chatbot-config.ts in this folder) ──
d("chatbot", "chatbot_ai_provider", "secret", "", "Chatbot AI provider", {
  description: "anthropic | openai | gemini | openai-compatible. Stored encrypted like other secrets. Blank = the chatbot's .env AI_PROVIDER.",
}),
d("chatbot", "chatbot_ai_model", "secret", "", "Chatbot AI model", {
  description: "Model name as the provider expects it. Blank = the chatbot's .env AI_MODEL.",
}),
d("chatbot", "chatbot_ai_api_key", "secret", "", "Chatbot AI API key", {
  description: "API key for the chatbot's AI provider. Blank = the chatbot's .env AI_API_KEY.",
}),
d("chatbot", "chatbot_ai_base_url", "secret", "", "Chatbot AI base URL", {
  description: "Custom endpoint for openai-compatible providers. Blank = the chatbot's .env AI_BASE_URL / provider default.",
}),
// V5.0 (OPTIONAL — the chatbot works without this def): embedding model
// for the product knowledge index. Blank = derived from the AI provider
// (gemini -> gemini-embedding-001, openai/openai-compatible ->
// text-embedding-3-small). Embeddings always use the SAME AI key above.
d("chatbot", "chatbot_embedding_model", "secret", "", "Chatbot embedding model (V5.0 product index)", {
  description: "Embedding model for problem→solution matching over the whole catalogue. Blank = derived from the chatbot AI provider. Uses the same AI API key — no separate service.",
}),
d("chatbot", "chatbot_web_search_provider", "secret", "", "Chatbot web-search provider", {
  description: "none | tavily | brave — used for product-usefulness answers. Blank = the chatbot's .env WEB_SEARCH_PROVIDER.",
}),
d("chatbot", "chatbot_web_search_api_key", "secret", "", "Chatbot web-search API key", {
  description: "API key for the web-search provider. Blank = the chatbot's .env WEB_SEARCH_API_KEY.",
}),
// ── chatbot V4 (public: feature switches + gift fees) ──
// Gift fees are PRICES, so public is fine — the chatbot quotes them to
// the customer before ordering, exactly like shipping fees; the shop
// server still charges from these same keys and ignores any client-sent
// fee (see gift/GIFT-PATCH.md). Meta/Facebook tokens are NEVER settings:
// they stay only in the chatbot's .env (FB_PAGE_ACCESS_TOKEN,
// FB_APP_SECRET, …) and must never be added here, public or not.
d("chatbot", "chatbot_gift_wrap_standard_fee", "number", 100, "Gift wrap fee — standard (BDT)", {
  ...P,
  description: "Server-charged fee for standard gift wrapping. Public because it is a price the chatbot quotes before ordering.",
}),
d("chatbot", "chatbot_gift_wrap_premium_fee", "number", 250, "Gift wrap fee — premium (BDT)", {
  ...P,
  description: "Server-charged fee for premium gift wrapping. Public because it is a price the chatbot quotes before ordering.",
}),
d("chatbot", "chatbot_menu_enabled", "boolean", true, "Show the tap-to-shop quick menu in the chatbot", {
  ...P,
  description: "When on, the widget/chat shows the tap-to-shop quick menu. Licence key chatbot still gates the chatbot itself.",
}),
d("chatbot", "chatbot_fb_enabled", "boolean", false, "Enable Facebook comment auto-reply + Messenger for the chatbot (Meta credentials stay in the chatbot .env)", {
  ...P,
  description: "Operational switch for the Facebook channel. The licence key chatbotMessenger is the commercial switch; both must be on. No Meta token is ever stored as a setting.",
}),
d("chatbot", "chatbot_lead_capture_enabled", "boolean", true, "Allow value-first lead capture in chat (out-of-stock / not-listed products)", {
  ...P,
  description: "When on, the bot may — after explaining the benefit, always optionally — ask for name/phone/email for back-in-stock and not-listed-product alerts.",
}),
// ── chatbot V4.3 (public): the gift-ordering operational switch ──
// (Shops that installed the snippet before V4.3 may be missing this one —
// add it; the chatbot reads it from the public GET /site-settings.)
d("chatbot", "chatbot_gift_order_enabled", "boolean", false, "Enable gift ordering (paid gift wrap) for this shop", {
  ...P,
  description: "Operational switch for gift orders. The licence key chatbotGift is the commercial switch; both must be on. When off, gift fields on an order are ignored and no gift fee is charged. Turn on only after the order_gift_wrap migration is live on this shop.",
}),
// ── chatbot V4.6 (public, OPTIONAL): human-contact channel overrides ──
// These are OPTIONAL. The chatbot already quotes the shop's generic
// public branding keys (contact_email / contact_phone / contact_whatsapp
// / social_facebook) when a customer asks to talk to a person; set these
// only when the chatbot should quote DIFFERENT channels than the
// storefront's contact block.
d("chatbot", "chatbot_support_email", "string", "", "Chatbot support email (optional override)", {
  ...P,
  maxLength: 120,
  description: "Email the chatbot quotes for human support. Blank = the shop's contact_email.",
}),
d("chatbot", "chatbot_support_phone", "string", "", "Chatbot support phone (optional override)", {
  ...P,
  maxLength: 30,
  description: "Phone number the chatbot quotes for human support. Blank = the shop's contact_phone.",
}),
d("chatbot", "chatbot_support_whatsapp", "string", "", "Chatbot support WhatsApp (optional override)", {
  ...P,
  maxLength: 30,
  description: "WhatsApp number the chatbot quotes (it builds the wa.me link). Blank = the shop's contact_whatsapp.",
}),
d("chatbot", "chatbot_support_messenger_url", "string", "", "Chatbot Messenger URL (optional)", {
  ...P,
  maxLength: 300,
  description: "Messenger link (e.g. https://m.me/yourpage) the chatbot quotes for human support. Blank = the shop's social_facebook link is quoted instead.",
}),
// ── chatbot V4.7 (server-only): the owner's additional AI instructions ──
// Long text appended to the chatbot AI's built-in SOP as "Owner's
// additional instructions" (tone, offers, house rules). NOT public: it is
// served to the chatbot only through the secret-guarded chatbot-config
// endpoint (the key is in CHATBOT_SETTING_KEYS there). It can refine
// style but cannot override the SOP's grounding/safety core.
d("chatbot", "chatbot_ai_instructions", "text", "", "AI instructions — owner's additions to the chatbot SOP", {
  maxLength: 4000,
  description: "Optional extra instructions for the chatbot's AI, appended to its built-in SOP. E.g. tone, current offers, house rules. Cannot override the grounding core: the AI still never invents prices, stock, dates or policies.",
}),
