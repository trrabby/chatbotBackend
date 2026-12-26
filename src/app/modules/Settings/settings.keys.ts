/**
 * V3.2 — the chatbot_* setting keys. Names mirror the shop's SiteSettings
 * registry (snake_case) so the same key means the same thing in the shop
 * dashboard, the chatbot admin page, the DB overrides and .env fallbacks.
 *
 * Public keys are safe to expose (GET /site-settings on the shop, and this
 * service's GET /api/config). Secret keys are NEVER public: on the shop they
 * are registry type "secret" (the shop registry itself refuses isPublic on
 * secrets), and here they only ever travel server-to-server.
 */
export interface SettingKeyDef {
  key: string;
  secret: boolean;
  kind: "boolean" | "string" | "text";
  /** Field name used in this service's resolved/public config objects. */
  field: string;
  /**
   * V4.7: server-only transport for a NON-secret value — it travels via
   * the secret-guarded GET /site-settings/chatbot-config endpoint (like
   * the secrets) because it must never appear in the shop's PUBLIC
   * settings response, but unlike a secret it is shown in clear in the
   * admin page (the owner edits it) and is not encrypted/masked.
   */
  serverOnly?: boolean;
}

export const SETTING_KEYS: SettingKeyDef[] = [
  { key: "chatbot_show", secret: false, kind: "boolean", field: "show" },
  { key: "chatbot_backend_url", secret: false, kind: "string", field: "backendUrl" },
  { key: "chatbot_title", secret: false, kind: "string", field: "title" },
  { key: "chatbot_greeting", secret: false, kind: "string", field: "greeting" },
  { key: "chatbot_primary_color", secret: false, kind: "string", field: "primaryColor" },
  { key: "chatbot_accent_color", secret: false, kind: "string", field: "accentColor" },
  { key: "chatbot_default_language", secret: false, kind: "string", field: "defaultLanguage" },
  { key: "chatbot_ai_provider", secret: true, kind: "string", field: "aiProvider" },
  { key: "chatbot_ai_model", secret: true, kind: "string", field: "aiModel" },
  { key: "chatbot_ai_api_key", secret: true, kind: "string", field: "aiApiKey" },
  // V4.4: explicit vision-model override for picture search. Optional —
  // when blank, the vision model is DERIVED from the configured provider /
  // chat model (see resolveVisionModel in Ai/ai.client.ts), so image search
  // works with the same AI setup as chat instead of demanding a separate
  // AI_VISION_MODEL env (the V4.3 behaviour that broke picture search on
  // installs whose setup page said "AI OK").
  { key: "chatbot_ai_vision_model", secret: true, kind: "string", field: "aiVisionModel" },
  // V5.0: embedding-model override for the product knowledge index
  // (ProductIndex module). Optional — when blank, the embedding model is
  // DERIVED from the configured provider (Gemini → gemini-embedding-001,
  // OpenAI / openai-compatible → text-embedding-3-small) and embeddings
  // ride the SAME AI key as chat. Secret-classified like the other AI
  // model keys so it travels server-to-server only.
  { key: "chatbot_embedding_model", secret: true, kind: "string", field: "embeddingModel" },
  { key: "chatbot_ai_base_url", secret: true, kind: "string", field: "aiBaseUrl" },
  { key: "chatbot_web_search_provider", secret: true, kind: "string", field: "webSearchProvider" },
  { key: "chatbot_web_search_api_key", secret: true, kind: "string", field: "webSearchApiKey" },
  // V4 — public, non-secret: gift wrap fees are PRICES the shop charges (the
  // shop server is the charging authority; these keys only let the chatbot
  // quote the same numbers), plus feature toggles. Meta tokens are NEVER
  // settings — they stay in the chatbot .env / secret store only.
  // V4.3 — the Settings → Chatbot gift-ordering switch (public boolean).
  // The shop registry default is FALSE and this key must NEVER default on:
  // resolveSettings() special-cases it (see settings.service.ts).
  { key: "chatbot_gift_order_enabled", secret: false, kind: "boolean", field: "giftOrderEnabled" },
  { key: "chatbot_gift_wrap_standard_fee", secret: false, kind: "string", field: "giftWrapStandardFee" },
  { key: "chatbot_gift_wrap_premium_fee", secret: false, kind: "string", field: "giftWrapPremiumFee" },
  { key: "chatbot_menu_enabled", secret: false, kind: "boolean", field: "menuEnabled" },
  { key: "chatbot_fb_enabled", secret: false, kind: "boolean", field: "fbEnabled" },
  { key: "chatbot_whatsapp_enabled", secret: false, kind: "boolean", field: "whatsappEnabled" },
  { key: "chatbot_lead_capture_enabled", secret: false, kind: "boolean", field: "leadCaptureEnabled" },
  // V4.6 — public, non-secret: the shop's human-contact channels, quoted to
  // customers who ask to talk to a person. OPTIONAL overrides: when a shop
  // leaves them blank, the chatbot falls back to the shop's generic public
  // branding keys (contact_email / contact_phone / contact_whatsapp /
  // social_facebook — see Contact/contact.service.ts), then to .env.
  // V4.7 — the owner's additional AI instructions (docs/AI-SOP.md §13).
  // Appended to the built-in SOP in the AI's system prompt; may refine
  // tone / offers / local wording but can NEVER override the SOP's
  // grounding, verification, lead-capture or privacy core. Long text →
  // kind "text" (admin page renders a textarea). NOT public: owner
  // instructions must not leak into the shop's public settings response,
  // so they travel server-to-server (serverOnly) like the secrets — but
  // they are not a secret: the admin page shows and edits them in clear.
  { key: "chatbot_ai_instructions", secret: false, kind: "text", field: "aiInstructions", serverOnly: true },
  { key: "chatbot_support_email", secret: false, kind: "string", field: "supportEmail" },
  { key: "chatbot_support_phone", secret: false, kind: "string", field: "supportPhone" },
  { key: "chatbot_support_whatsapp", secret: false, kind: "string", field: "supportWhatsapp" },
  { key: "chatbot_support_messenger_url", secret: false, kind: "string", field: "supportMessengerUrl" },
  // Orbit/preset round: per-client preset lines (quick queries at chat
  // start) as a JSON array string — see Presets/preset-lines.ts. Public
  // (the widget renders them); settings-master rule applies like every
  // other chatbot_* key.
  { key: "chatbot_preset_lines", secret: false, kind: "text", field: "presetLines" },
];

/** Truly public keys (may appear in the shop's public settings response).
 *  V4.7: serverOnly keys are non-secret but NOT public — excluded here. */
export const PUBLIC_SETTING_KEYS = SETTING_KEYS.filter((k) => !k.secret && !k.serverOnly);
/** Keys fetched through the secret-guarded chatbot-config endpoint:
 *  the secrets, plus serverOnly non-secret values (V4.7). */
export const SECRET_SETTING_KEYS = SETTING_KEYS.filter((k) => k.secret || k.serverOnly);
export const SETTING_KEY_SET = new Set(SETTING_KEYS.map((k) => k.key));
