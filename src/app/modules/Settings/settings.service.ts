import { envSettingFallbacks, settingsServiceConfig } from "../../../config/settings.config";
import { getClientOverrides, overlayResolved } from "./client.overrides";
import { shopConfig } from "../../../config/shop.config";
import { prisma } from "../../../shared/prisma";
import { shopContext } from "../ShopConnector/shopcontext";
import { PUBLIC_SETTING_KEYS, SECRET_SETTING_KEYS, SETTING_KEYS, SETTING_KEY_SET } from "./settings.keys";
import { config } from "../../../config";
import { decryptSecret, encryptSecret, isEncrypted } from "../Platform/platform.crypto";
import { parseStoredPresetLines, publicPresetLines } from "../Presets/preset-lines";

/** V6 T-01: the settings scope for a request. An explicit clientKey wins;
 *  otherwise this deployment's own client (CHATBOT_CLIENT_KEY); otherwise
 *  the shared "default" rows (legacy/global overrides). */
export const DEFAULT_SETTINGS_CLIENT = "default";
export const settingsClientKey = (clientKey?: string): string =>
  String(clientKey || config.clientKey || DEFAULT_SETTINGS_CLIENT);

/**
 * V3.2 — two-way shop settings resolver.
 *
 * Resolution order for every chatbot_* key (first non-empty wins):
 *   (a) the shop's SiteSettings — public keys from the public
 *       GET /site-settings, secret keys ONLY from the shop patch's
 *       server-to-server GET /site-settings/chatbot-config, called with the
 *       x-chatbot-config-secret header (skipped when no secret configured);
 *   (b) this service's own DB overrides (standalone admin edits);
 *   (c) .env fallbacks.
 *
 * Everything is cached for SETTINGS_CACHE_TTL_MS (default 60s) and every
 * fetch is best-effort: if the shop is unreachable the resolver falls back
 * silently — a settings outage must never crash chat.
 */

export type SettingSource = "shop" | "db" | "env" | "default";
export interface SettingSources { shopPublic?: Record<string, unknown>; shopSecrets?: Record<string, unknown>; db?: Record<string, unknown>;
  /** V4.7: the shop's FULL public settings payload (all keys, not just
   *  chatbot_*), from the same cached fetch. The Contact module reads the
   *  shop's generic branding keys (contact_email, contact_phone, …) from
   *  here, so contact resolution rides the ONE cached settings fetch
   *  instead of a second, uncached live call (see contact.service.ts). */
  shopPublicRaw?: Record<string, unknown> }
export interface ResolvedSettings {
  show: boolean; backendUrl: string; title: string; greeting: string; primaryColor: string; accentColor: string; defaultLanguage: string;
  aiProvider: string; aiModel: string; aiApiKey: string; aiBaseUrl: string;
  // V4.4: optional explicit vision model (blank = derive from provider/model)
  aiVisionModel: string;
  // V5.0: optional embedding model override for the product index
  // (blank = derive from provider — see Embeddings module)
  embeddingModel: string;
  webSearchProvider: string; webSearchApiKey: string;
  // V4 (public keys; fees are price strings, parsed by consumers)
  giftWrapStandardFee: string; giftWrapPremiumFee: string;
  // V4.3: Settings → Chatbot gift-ordering switch (defaults FALSE — see
  // the special case in resolveSettings below).
  giftOrderEnabled: boolean;
  menuEnabled: boolean; fbEnabled: boolean; whatsappEnabled: boolean; leadCaptureEnabled: boolean;
  // V4.6: human-contact channel overrides (blank = fall back to the shop's
  // generic public contact keys, then .env — see Contact module).
  supportEmail: string; supportPhone: string; supportWhatsapp: string; supportMessengerUrl: string;
  // V4.7: owner's additional AI instructions (docs/AI-SOP.md §13) —
  // appended to the built-in SOP; blank = built-in SOP only.
  aiInstructions: string;
  /** Orbit/preset round: preset-lines JSON string ("" = businessType defaults). */
  presetLines: string;
  sources: Record<string, SettingSource>;
}

const isSet = (v: unknown): boolean => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");
const coerce = (kind: "boolean" | "string" | "text", v: unknown): unknown => {
  if (kind === "boolean") {
    if (typeof v === "boolean") return v;
    if (typeof v === "string") return v.toLowerCase() === "true";
    return Boolean(v);
  }
  return String(v);
};

/** Pure precedence logic (unit-testable, no I/O): shop > DB > env, empty falls through. */
export const resolveSettings = (sources: SettingSources, envFallbacks: Record<string, unknown> = envSettingFallbacks): ResolvedSettings => {
  const out: Record<string, unknown> = {};
  const src: Record<string, SettingSource> = {};
  for (const def of SETTING_KEYS) {
    const shopVal = (def.secret || def.serverOnly) ? sources.shopSecrets?.[def.key] : sources.shopPublic?.[def.key];
    if (isSet(shopVal)) { out[def.field] = coerce(def.kind, shopVal); src[def.key] = "shop"; continue; }
    const dbVal = sources.db?.[def.key];
    if (isSet(dbVal)) { out[def.field] = coerce(def.kind, dbVal); src[def.key] = "db"; continue; }
    const envVal = envFallbacks[def.key];
    if (isSet(envVal)) { out[def.field] = coerce(def.kind, envVal); src[def.key] = "env"; continue; }
    out[def.field] = def.kind === "boolean" ? true : "";
    src[def.key] = "default";
  }
  // V4.3 TRAP GUARD: the generic boolean default above is `true`, which is
  // right for display toggles but WRONG for chatbot_gift_order_enabled —
  // gift ordering is a paid, shop-charged feature and must stay OFF until
  // the shop (Settings → Chatbot), a DB override, or the deprecated .env
  // fallback explicitly turns it on. If no level set it, force false.
  if (src["chatbot_gift_order_enabled"] === "default") out["giftOrderEnabled"] = false;
  if (src["chatbot_fb_enabled"] === "default") out["fbEnabled"] = false; // V5.5: Facebook channel off until explicitly enabled
  if (src["chatbot_whatsapp_enabled"] === "default") out["whatsappEnabled"] = false; // owner update: WhatsApp channel toggle, off until enabled
  return { ...(out as unknown as ResolvedSettings), sources: src };
};

/** Public view of a resolved config — public keys only, NEVER any secret value. */
export const publicConfigFrom = (r: ResolvedSettings) => ({
  // Enabled preset lines (both languages) or null = use businessType
  // defaults via /api/license/public-config (which knows the client).
  presetLines: (() => { const p = parseStoredPresetLines(r.presetLines); return p ? publicPresetLines(p, "en") : null; })(),
  show: r.show,
  backendUrl: r.backendUrl,
  title: r.title,
  greeting: r.greeting,
  primaryColor: r.primaryColor,
  accentColor: r.accentColor,
  defaultLanguage: r.defaultLanguage,
});

/**
 * Parse the shop's GET /auth/me response. Verified against the real shop:
 * sendResponse wrapper { success, message, data } where data is the User row
 * (password removed) — { id, publicId, email, phone, role, accountInfo:
 * { firstName, lastName, displayName, ... } }. Role is the Prisma Role enum:
 * CUSTOMER | ADMIN | SUPER_ADMIN | VENDOR.
 */
export interface ShopUser { id?: number | string; email: string; role: string; name: string }
export const parseShopMe = (j: any): ShopUser | null => {
  const u = j?.data ?? j;
  if (!u || typeof u !== "object" || !u.role) return null;
  const ai = u.accountInfo || {};
  const name = ai.displayName || [ai.firstName, ai.lastName].filter(Boolean).join(" ") || u.email || "";
  return { id: u.id, email: String(u.email || ""), role: String(u.role), name: String(name) };
};
export const isShopAdmin = (u: ShopUser | null): boolean => !!u && (u.role === "ADMIN" || u.role === "SUPER_ADMIN");

/** Admin-page view: values for public keys, set/not-set ONLY for secrets.
 *  V4.7: `kind` rides along so the admin page can render a textarea for
 *  long-text keys (chatbot_ai_instructions); serverOnly non-secrets show
 *  their value in clear (the owner edits them). */
export const sourceLabel = (source: string): string =>
  source === "shop" ? "From site settings" : source === "db" ? "Chatbot override" : "Default";
export const adminViewFrom = (r: ResolvedSettings) => SETTING_KEYS.map((def) => {
  const value = (r as unknown as Record<string, unknown>)[def.field];
  const source = r.sources[def.key];
  return def.secret
    ? { key: def.key, secret: true, kind: def.kind, isSet: isSet(value), source, sourceLabel: sourceLabel(source) }
    : { key: def.key, secret: false, kind: def.kind, value, source, sourceLabel: sourceLabel(source) };
});

/* ── runtime fetching (cached, best-effort) ───────────────────────────── */

const shopBase = (): string => (shopContext.getStore()?.baseUrl || shopConfig.baseUrl).replace(/\/$/, "");
const fetchJson = async (url: string, headers: Record<string, string> = {}): Promise<any | null> => {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 2500);
    const r = await fetch(url, { headers, signal: ctl.signal });
    clearTimeout(t);
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
};
const unwrap = (j: any): Record<string, unknown> => {
  const u = j?.data ?? j;
  return u && typeof u === "object" && !Array.isArray(u) ? u : {};
};
const pickKeys = (obj: Record<string, unknown>, keys: string[]): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
};

/* V6 T-01: sources are cached PER CLIENT — one client's DB overrides must
 * never leak into another client's resolved settings. */
const cache = new Map<string, { at: number; sources: SettingSources }>();
export const invalidateSettingsCache = (clientKey?: string) => {
  if (clientKey) {
    const scope = settingsClientKey(clientKey);
    for (const k of [...cache.keys()]) if (k === scope || k.startsWith(scope + "|")) cache.delete(k);
  } else cache.clear();
};

const loadSources = async (clientKey?: string): Promise<SettingSources> => {
  const scope = settingsClientKey(clientKey);
  // Cache per scope AND shop base: a theme/host fetch inside one client's
  // shop context must not reuse another base's public-settings payload.
  const cacheKey = scope + "|" + shopBase();
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < settingsServiceConfig.cacheTtlMs) return hit.sources;
  const base = shopBase();
  const [pubJson, secJson, db] = await Promise.all([
    fetchJson(`${base}${settingsServiceConfig.paths.publicSettings}`),
    settingsServiceConfig.shopConfigSecret
      ? fetchJson(`${base}${settingsServiceConfig.paths.chatbotConfig}`, { "x-chatbot-config-secret": settingsServiceConfig.shopConfigSecret })
      : Promise.resolve(null),
    (async (): Promise<Record<string, unknown>> => {
      try {
        // T-01: this client's rows over the shared "default" rows. A legacy
        // row without clientKey (pre-migration mock/DB) counts as default.
        const rows: any[] = await (prisma as any).chatbotSetting.findMany({
          where: { clientKey: { in: [...new Set([DEFAULT_SETTINGS_CLIENT, "platform", scope])] } },
        });
        const out: Record<string, unknown> = {};
        const put = (r: any) => {
          // Owner update: secret values are encrypted at rest; decrypt here
          // (server-side only — APIs only ever show set/not-set).
          let v = r.value;
          if (isEncrypted(v)) { try { v = decryptSecret(v); } catch { v = ""; } }
          out[r.key] = v;
        };
        for (const r of rows) if ((r.clientKey || DEFAULT_SETTINGS_CLIENT) === DEFAULT_SETTINGS_CLIENT) put(r);
        // Platform registry defaults — EXCEPT preset lines: platform
        // presets are per business type (chatbot_preset_lines__<type>,
        // Presets/platform-presets.ts). Merging the legacy single
        // platform row here gave one type's recommended set to every
        // client; preset resolution now reads platform rows itself.
        for (const r of rows) if (r.clientKey === "platform" && r.key !== "chatbot_preset_lines") put(r);
        for (const r of rows) if (r.clientKey === scope && scope !== DEFAULT_SETTINGS_CLIENT && scope !== "platform") put(r);
        return out;
      } catch {
        try { // pre-V6 schema (no clientKey column yet): old global behaviour
          const rows = await prisma.chatbotSetting.findMany();
          return Object.fromEntries(rows.map((r) => [r.key, r.value]));
        } catch { return {}; /* DB unavailable -> no overrides */ }
      }
    })(),
  ]);
  const sources: SettingSources = {
    shopPublic: pickKeys(unwrap(pubJson), PUBLIC_SETTING_KEYS.map((k) => k.key)),
    shopSecrets: pickKeys(unwrap(secJson), SECRET_SETTING_KEYS.map((k) => k.key)),
    db,
    // V4.7: keep the full public payload too (cached with everything
    // else) — the Contact module's generic branding keys live here.
    shopPublicRaw: unwrap(pubJson),
  };
  cache.set(cacheKey, { at: Date.now(), sources });
  return sources;
};

/* ── shop admin auth + write-through ──────────────────────────────────── */

/** Call the shop's GET /auth/me with the user's shop JWT. The shop's auth
 *  middleware reads the raw token from the Authorization header (no Bearer
 *  prefix — exactly how its own frontend sends it). */
export const verifyShopUser = async (shopJwt: string, baseUrl?: string): Promise<ShopUser | null> => {
  if (!shopJwt) return null;
  const base = (baseUrl || shopBase()).replace(/\/+$/, "");
  const j = await fetchJson(`${base}${settingsServiceConfig.paths.authMe}`, { authorization: shopJwt });
  return parseShopMe(j);
};

/**
 * Write settings edits through to the shop — the EXACT format the shop
 * expects, verified from its controller + frontend service:
 * PATCH /site-settings/admin, multipart/form-data (multer .none()), with a
 * single field `data` whose value is the JSON string {"values": {key: value}}.
 * Throws with the shop's error message on failure — callers must surface it,
 * never fall back to a silent local save.
 */
export const writeThroughToShop = async (shopJwt: string, values: Record<string, unknown>, baseUrl?: string): Promise<any> => {
  const form = new FormData();
  form.append("data", JSON.stringify({ values }));
  let r: Response;
  try {
    r = await fetch(`${(baseUrl || shopBase()).replace(/\/+$/, "")}${settingsServiceConfig.paths.settingsAdmin}`, {
      method: "PATCH", headers: { authorization: shopJwt }, body: form,
    });
  } catch (e) { throw new Error(`Could not reach the shop settings API: ${(e as Error).message}`); }
  const j: any = await r.json().catch(() => null);
  if (!r.ok || j?.success === false) throw new Error(j?.message || `Shop settings update failed (HTTP ${r.status})`);
  invalidateSettingsCache();
  return j?.data ?? j;
};

/** Standalone mode: persist edits as this service's own DB overrides.
 *  V6 T-01: scoped to `clientKey` (default: this deployment's client, else
 *  the shared "default" rows) — saving one client's settings can never
 *  overwrite another's. An empty string clears that client's override
 *  (falls back to default rows / shop / .env again); blank secrets are
 *  skipped by the caller (keep existing). */
export const saveDbOverrides = async (values: Record<string, unknown>, clientKey?: string): Promise<void> => {
  const scope = settingsClientKey(clientKey);
  for (const [key, value] of Object.entries(values)) {
    if (!SETTING_KEY_SET.has(key)) continue;
    const rawV = value === null || value === undefined ? "" : String(value);
    if (rawV === "") { await (prisma as any).chatbotSetting.deleteMany({ where: { clientKey: scope, key } }); continue; }
    const def = SETTING_KEYS.find((d) => d.key === key);
    const v = def?.secret && !isEncrypted(rawV) ? encryptSecret(rawV) : rawV;
    await (prisma as any).chatbotSetting.upsert({
      where: { clientKey_key: { clientKey: scope, key } },
      create: { clientKey: scope, key, value: v }, update: { value: v },
    });
  }
  invalidateSettingsCache(scope);
};

/** Keep only known keys; in write-through/DB saves, a blank SECRET means
 *  "keep existing" and is dropped (mirrors the shop admin form's masking). */
export const sanitiseIncomingValues = (raw: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const def of SETTING_KEYS) {
    if (!(def.key in raw)) continue;
    const v = raw[def.key];
    if (def.secret && (v === "" || v === null || v === undefined)) continue;
    out[def.key] = def.kind === "boolean" ? Boolean(v)
      : v === null || v === undefined ? ""
      : typeof v === "object" ? JSON.stringify(v) : String(v);
  }
  return out;
};

export const SettingsService = {
  /** V5.4: per-client overrides (client_configs.config.settings) laid over.
   *  V6 T-01: the DB layer itself is now clientKey-scoped too (client rows
   *  over "default" rows), so resolution is isolated per client end-to-end. */
  async getResolved(clientKey?: string): Promise<ResolvedSettings> {
    const scope = settingsClientKey(clientKey);
    const base = resolveSettings(await loadSources(scope));
    if (scope === DEFAULT_SETTINGS_CLIENT) return base;
    const ov = await getClientOverrides(scope).catch(() => ({} as Record<string, unknown>));
    return Object.keys(ov).length ? overlayResolved(base, ov) : base;
  },
  /** V4.7: the shop's full public settings payload from the SAME cached
   *  fetch getResolved() uses — one fetch path for every consumer. */
  async getShopPublicRaw(clientKey?: string): Promise<Record<string, unknown>> {
    try { return (await loadSources(clientKey)).shopPublicRaw || {}; } catch { return {}; }
  },
  async getPublicConfig(clientKey?: string) { return publicConfigFrom(await this.getResolved(clientKey)); },
  async isShown(clientKey?: string): Promise<boolean> { try { return (await this.getResolved(clientKey)).show; } catch { return true; } },
  /** Resolved AI config for the Ai client. V4.4: the vision model is
   *  resolved like everything else (shop settings > DB overrides > .env
   *  AI_VISION_MODEL); blank means "derive from provider/model" downstream. */
  async getAiConfig(clientKey?: string) {
    const r = await this.getResolved(clientKey);
    return { provider: (r.aiProvider || "openai-compatible").toLowerCase(), model: r.aiModel || "gpt-4o-mini", apiKey: r.aiApiKey || "", baseUrl: (r.aiBaseUrl || "https://api.openai.com/v1").replace(/\/$/, ""), visionModel: r.aiVisionModel || "", embeddingModel: r.embeddingModel || "" };
  },
  async getWebSearchConfig(clientKey?: string) {
    const r = await this.getResolved(clientKey);
    return { provider: (r.webSearchProvider || "none").toLowerCase(), apiKey: r.webSearchApiKey || "" };
  },
  verifyShopUser, isShopAdmin, writeThroughToShop, saveDbOverrides, sanitiseIncomingValues,
  adminViewFrom,
  invalidateSettingsCache,
};
