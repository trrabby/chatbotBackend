/**
 * Widget theme (owner, 26 Dec 2026): the embed icon/header/footer adopt the
 * PROJECT's theme colour automatically — never a fixed plum/pink on every
 * client (a school must not get a red/pink launcher). Resolution, per colour:
 *   1. settings — chatbot_primary_color / chatbot_accent_color resolved for
 *      this client (site SiteSettings > per-client override > DB > .env);
 *   2. host — the host site's own public site-settings branding keys
 *      (theme_primary_color / primary_color / brand_color / …), read from the
 *      same cached public-settings fetch as every other setting;
 *   3. business-type default — school green/blue, WebCraft plum/pink, etc.
 * The widget additionally detects the host PAGE theme (meta theme-color /
 * CSS variables) and uses it only when the server fell back to the
 * business-type default, so an explicit setting always wins.
 * Colours are validated hex only — a settings value can never inject CSS.
 */
import { normaliseBusinessType, PresetBusinessType } from "../Presets/preset-lines";

export interface WidgetTheme {
  primary: string;
  accent: string;
  /** Aliases matching the existing public-config field names. */
  primaryColor: string;
  accentColor: string;
  businessType: PresetBusinessType;
  /** Where the pair mainly came from (primary's source). */
  source: "settings" | "host" | "business-default";
  primarySource: "settings" | "host" | "business-default";
  accentSource: "settings" | "host" | "business-default" | "derived";
}

export const BUSINESS_THEME_DEFAULTS: Record<PresetBusinessType, { primary: string; accent: string }> = {
  // School: deep green + blue — explicitly NOT red/pink.
  school: { primary: "#166534", accent: "#2563eb" },
  // WebCraft: plum + pink (the house colours).
  webcraft: { primary: "#5c092f", accent: "#dc0050" },
  ecommerce: { primary: "#111827", accent: "#dc0050" },
  apartment: { primary: "#0f766e", accent: "#14b8a6" },
  "real-estate": { primary: "#7c2d12", accent: "#d97706" },
  informative: { primary: "#1d4ed8", accent: "#0891b2" },
  generic: { primary: "#111827", accent: "#475569" },
};

/** "#abc" / "#aabbcc" / "aabbcc" -> "#aabbcc"; anything else -> null. */
export function normaliseThemeColor(raw: unknown): string | null {
  const s = String(raw ?? "").trim().toLowerCase();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (!m) return null;
  const h = m[1];
  return "#" + (h.length === 3 ? h.split("").map((c) => c + c).join("") : h);
}

const rgbOf = (hex: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const hexOf = (rgb: number[]): string =>
  "#" + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
/** Accent derived from a lone primary: lightened toward white (gradient/disc
 *  partner that stays in the same family). */
export function deriveAccent(primary: string): string {
  const p = normaliseThemeColor(primary) || "#111827";
  return hexOf(rgbOf(p).map((v) => v + (255 - v) * 0.32));
}
/** Darkened partner (orbit-core depth) for a primary. */
export function shadeColor(hex: string, factor = 0.55): string {
  const p = normaliseThemeColor(hex) || "#111827";
  return hexOf(rgbOf(p).map((v) => v * factor));
}

const HOST_PRIMARY_KEYS = [
  "theme_primary_color", "primary_color", "brand_color", "site_primary_color",
  "theme_color", "primaryColor", "brandColor", "themePrimaryColor",
];
const HOST_ACCENT_KEYS = [
  "theme_accent_color", "accent_color", "secondary_color", "site_accent_color",
  "accentColor", "secondaryColor", "themeAccentColor",
];
/** Host site branding colours from its public site-settings payload. The
 *  chatbot_* keys are NOT read here — those are the settings layer above. */
export function hostThemeFromSiteSettings(raw: Record<string, unknown> | null | undefined):
  { primary: string | null; accent: string | null } {
  const pick = (keys: string[]): string | null => {
    if (!raw || typeof raw !== "object") return null;
    for (const k of keys) {
      const c = normaliseThemeColor(raw[k]);
      if (c) return c;
    }
    return null;
  };
  return { primary: pick(HOST_PRIMARY_KEYS), accent: pick(HOST_ACCENT_KEYS) };
}

export function resolveWidgetTheme(input: {
  businessType?: unknown;
  primaryColor?: unknown;
  accentColor?: unknown;
  hostPrimaryColor?: unknown;
  hostAccentColor?: unknown;
}): WidgetTheme {
  const businessType = normaliseBusinessType(input.businessType);
  const def = BUSINESS_THEME_DEFAULTS[businessType];
  const setPrimary = normaliseThemeColor(input.primaryColor);
  const hostPrimary = normaliseThemeColor(input.hostPrimaryColor);
  const primary = setPrimary || hostPrimary || def.primary;
  const primarySource = setPrimary ? "settings" as const
    : hostPrimary ? "host" as const : "business-default" as const;
  const setAccent = normaliseThemeColor(input.accentColor);
  const hostAccent = normaliseThemeColor(input.hostAccentColor);
  let accent: string;
  let accentSource: WidgetTheme["accentSource"];
  if (setAccent) { accent = setAccent; accentSource = "settings"; }
  else if (hostAccent) { accent = hostAccent; accentSource = "host"; }
  else if (primarySource === "business-default") { accent = def.accent; accentSource = "business-default"; }
  else { accent = deriveAccent(primary); accentSource = "derived"; }
  return {
    primary, accent, primaryColor: primary, accentColor: accent,
    businessType, source: primarySource, primarySource, accentSource,
  };
}
