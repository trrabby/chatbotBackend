/**
 * Phase 2 — public-data MIRROR settings (per client, dashboard-editable).
 *
 * Keys live in the settings REGISTRY (group "Public data mirror", section
 * "mirror", CLIENT scope only) as chatbot_settings rows — plain form fields,
 * never raw JSON. The own WebCraft client is seeded enabled with the verified
 * public base; every other client defaults OFF until the owner/portal turns
 * it on and points it at that client's own public API.
 *
 * SSRF rule (dashboard URLs): https + public host only. No credentials, no
 * private/loopback/link-local/metadata IPs, no localhost/*.local/*.internal.
 * DNS-resolved addresses are re-checked at sync time (mirror.service).
 * MIRROR_ALLOW_PRIVATE_URLS=true is a dev/test escape hatch for a local mock
 * API — never set it in production.
 */
import { isIP } from "node:net";
import { prisma } from "../../../shared/prisma";
import { isPrivateIp } from "../KnowledgeBase/website.crawl";

const db = prisma as any;

export const mirrorAllowPrivate = (): boolean =>
  process.env.MIRROR_ALLOW_PRIVATE_URLS === "true";

export interface MirrorSettings {
  enabled: boolean;
  publicApiBase: string;
  siteBaseUrl: string;
  /** e.g. "/packages/{slug}" — {slug} replaced with the product slug. */
  packageLinkTemplate: string;
  syncIntervalMinutes: number;
  maxCards: number;
  productsPath: string;
  servicesPath: string;
  portfolioPath: string;
  testimonialsPath: string;
  teamPath: string;
  siteSettingsPath: string;
  /** Raw line-format mapping, as typed in the dashboard. */
  displayNameMapText: string;
  /** Parsed: RAW_NAME -> { en, bn }. */
  displayNames: Record<string, { en: string; bn: string }>;
}

export const MIRROR_DEFAULTS: Omit<MirrorSettings, "displayNames"> = {
  enabled: false,
  publicApiBase: "https://api.webcraft.com.bd/api",
  siteBaseUrl: "https://webcraft.com.bd",
  packageLinkTemplate: "/packages/{slug}",
  syncIntervalMinutes: 60,
  maxCards: 6,
  productsPath: "/cms/products/public",
  servicesPath: "/cms/services/public",
  portfolioPath: "/cms/portfolio/public",
  testimonialsPath: "/cms/testimonials/public",
  teamPath: "/team/public",
  siteSettingsPath: "/site-settings/public",
  // Raw package names in the CMS (CHATBOT_STARTER…) read badly in chat;
  // the dashboard can extend/override these lines.
  displayNameMapText: [
    "CHATBOT_STARTER=Chatbot Starter|চ্যাটবট স্টার্টার",
    "CHATBOT_STANDARD=Chatbot Standard|চ্যাটবট স্ট্যান্ডার্ড",
    "CHATBOT_PREMIUM=Chatbot Premium|চ্যাটবট প্রিমিয়াম",
    "CHATBOT_ENTERPRISE=Chatbot Enterprise|চ্যাটবট এন্টারপ্রাইজ",
  ].join("\n"),
};

export interface MirrorSettingDef {
  key: string; field: keyof Omit<MirrorSettings, "displayNames">;
  label: string; labelBn: string;
  type: "boolean" | "text" | "textarea" | "number";
  help: string; defaultValue?: unknown;
}
export const MIRROR_SETTING_DEFS: MirrorSettingDef[] = [
  { key: "mirror_enabled", field: "enabled", type: "boolean", label: "Public data mirror", labelBn: "পাবলিক ডেটা মিরর", defaultValue: false,
    help: "ON: this client's bot syncs the public API below (server-side) into its memory and answers product/pricing/package questions with live cards. OFF: master/seeded knowledge only." },
  { key: "mirror_public_api_base", field: "publicApiBase", type: "text", label: "Public API base URL", labelBn: "পাবলিক API বেস URL", defaultValue: MIRROR_DEFAULTS.publicApiBase,
    help: "https public base the list endpoints hang off, e.g. https://api.webcraft.com.bd/api. Change it here — no redeploy. Private/local addresses are refused." },
  { key: "mirror_site_base_url", field: "siteBaseUrl", type: "text", label: "Site link base URL", labelBn: "সাইট লিংক বেস URL", defaultValue: MIRROR_DEFAULTS.siteBaseUrl,
    help: "Public website base for card links, e.g. https://webcraft.com.bd." },
  { key: "mirror_package_link_template", field: "packageLinkTemplate", type: "text", label: "Package link path", labelBn: "প্যাকেজ লিংকের পথ", defaultValue: MIRROR_DEFAULTS.packageLinkTemplate,
    help: "Path template appended to the site base for package cards. {slug} = product slug, e.g. /packages/{slug}." },
  { key: "mirror_sync_interval_minutes", field: "syncIntervalMinutes", type: "number", label: "Sync interval (minutes)", labelBn: "সিঙ্ক বিরতি (মিনিট)", defaultValue: 60,
    help: "How often the server polls the public API (5–10080). Sync-now in the dashboard runs immediately." },
  { key: "mirror_max_cards", field: "maxCards", type: "number", label: "Max cards per answer", labelBn: "উত্তরে সর্বোচ্চ কার্ড", defaultValue: 6,
    help: "Cards attached to one chat answer (1–12)." },
  { key: "mirror_products_path", field: "productsPath", type: "text", label: "Products endpoint path", labelBn: "প্রোডাক্ট এন্ডপয়েন্ট পথ", defaultValue: MIRROR_DEFAULTS.productsPath,
    help: "List endpoint only, must end /public. Blank = skip this source." },
  { key: "mirror_services_path", field: "servicesPath", type: "text", label: "Services endpoint path", labelBn: "সার্ভিস এন্ডপয়েন্ট পথ", defaultValue: MIRROR_DEFAULTS.servicesPath,
    help: "List endpoint only, must end /public. Blank = skip this source." },
  { key: "mirror_portfolio_path", field: "portfolioPath", type: "text", label: "Portfolio endpoint path", labelBn: "পোর্টফোলিও এন্ডপয়েন্ট পথ", defaultValue: MIRROR_DEFAULTS.portfolioPath,
    help: "List endpoint only, must end /public. Blank = skip this source." },
  { key: "mirror_testimonials_path", field: "testimonialsPath", type: "text", label: "Testimonials endpoint path", labelBn: "মতামত এন্ডপয়েন্ট পথ", defaultValue: MIRROR_DEFAULTS.testimonialsPath,
    help: "List endpoint only, must end /public. Blank = skip this source." },
  { key: "mirror_team_path", field: "teamPath", type: "text", label: "Team endpoint path", labelBn: "টিম এন্ডপয়েন্ট পথ", defaultValue: MIRROR_DEFAULTS.teamPath,
    help: "List endpoint only, must end /public. Blank = skip this source." },
  { key: "mirror_site_settings_path", field: "siteSettingsPath", type: "text", label: "Site-settings endpoint path", labelBn: "সাইট-সেটিংস এন্ডপয়েন্ট পথ", defaultValue: MIRROR_DEFAULTS.siteSettingsPath,
    help: "Public site-settings list endpoint (FAQ/process/contact source), must end /public. Only allowlisted keys are mirrored. Blank = skip." },
  { key: "mirror_display_name_map", field: "displayNameMapText", type: "textarea", label: "Display-name mapping", labelBn: "প্রদর্শন নামের ম্যাপিং", defaultValue: MIRROR_DEFAULTS.displayNameMapText,
    help: "One per line: RAW_NAME=Display name|বাংলা নাম. Used when a package/product name is a raw code like CHATBOT_STARTER. No JSON needed." },
];
export const MIRROR_KEYS = MIRROR_SETTING_DEFS.map((d) => d.key);
const defByKey = new Map(MIRROR_SETTING_DEFS.map((d) => [d.key, d]));

/* ── validation (dashboard input; classified by the registry) ─────────── */

/** https + public host only (dev/test escape hatch allows a local mock). */
export function mirrorUrlError(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return "enter an https URL.";
  let u: URL;
  try { u = new URL(s); } catch { return "enter a valid https URL, e.g. https://api.webcraft.com.bd/api."; }
  if (u.username || u.password) return "URLs with embedded credentials are not allowed.";
  if (mirrorAllowPrivate()) {
    return (u.protocol === "https:" || u.protocol === "http:") ? null : "enter an http(s) URL.";
  }
  if (u.protocol !== "https:") return "only https:// public URLs are allowed for the mirror.";
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
    return "local/internal hosts are not allowed — use the public https address.";
  if (isIP(host) && isPrivateIp(host))
    return "private/internal IP addresses are not allowed — use the public https address.";
  if (!host.includes(".")) return "use a full public hostname, e.g. api.webcraft.com.bd.";
  return null;
}

/** List-endpoint-only path: /…/public, no scheme/placeholder/traversal. */
export function mirrorPathError(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null; // blank = source skipped
  if (s.length > 200) return "path is too long (max 200 characters).";
  if (/[\s\\]/.test(s) || s.includes("://") || s.startsWith("//"))
    return "enter a path only, e.g. /cms/products/public (no domain).";
  if (!s.startsWith("/")) return "path must start with /, e.g. /cms/products/public.";
  if (s.includes("..") || s.includes("{") || s.includes("}") || s.includes("?") || s.includes("#"))
    return "list endpoints only — no placeholders, query strings or single-item paths.";
  if (!/\/public$/.test(s.replace(/\/+$/, "")))
    return "list endpoints only — the path must end with /public (single-item endpoints are never synced).";
  return null;
}

export function parseDisplayNameMap(text: unknown): Record<string, { en: string; bn: string }> {
  const out: Record<string, { en: string; bn: string }> = {};
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq < 1) continue;
    const raw = t.slice(0, eq).trim();
    const [en, bn] = t.slice(eq + 1).split("|").map((x) => (x || "").trim());
    if (raw && (en || bn)) out[raw] = { en: en || bn, bn: bn || en };
  }
  return out;
}
export function displayNameMapError(raw: unknown): string | null {
  const s = String(raw ?? "");
  if (s.length > 4000) return "mapping is too long (max 4000 characters).";
  for (const line of s.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    if (!/^[^=\s]{1,80}=[^|]{1,120}(\|.{0,120})?$/.test(t))
      return `each line must look like RAW_NAME=Display name|বাংলা নাম (bad line: "${t.slice(0, 60)}").`;
  }
  return null;
}

/** Validate one registry value for a mirror_* key. */
export function mirrorValueError(key: string, value: unknown): string | null {
  const def = defByKey.get(key);
  if (!def || value === null || value === undefined || value === "") return null;
  if (def.type === "boolean")
    return value === true || value === false || value === "true" || value === "false" ? null : "must be on or off.";
  if (key === "mirror_sync_interval_minutes") {
    const n = Number(value);
    return Number.isInteger(n) && n >= 5 && n <= 10080 ? null : "enter whole minutes from 5 to 10080.";
  }
  if (key === "mirror_max_cards") {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 12 ? null : "enter a whole number from 1 to 12.";
  }
  if (key === "mirror_public_api_base" || key === "mirror_site_base_url") return mirrorUrlError(value);
  if (key === "mirror_package_link_template") {
    const s = String(value).trim();
    if (!s.startsWith("/") || s.startsWith("//") || /[\s\\]/.test(s) || s.includes("..") || s.length > 200)
      return "enter a site-relative path template like /packages/{slug}.";
    return null;
  }
  if (key === "mirror_display_name_map") return displayNameMapError(value);
  if (/_path$/.test(key)) return mirrorPathError(value);
  return null;
}

/* ── resolution (client rows over built-in defaults; no platform scope) ── */

export function resolveMirrorSettings(rows: Record<string, string> = {}): MirrorSettings {
  const out: Record<string, unknown> = { ...MIRROR_DEFAULTS };
  for (const def of MIRROR_SETTING_DEFS) {
    const raw = rows[def.key];
    if (raw === undefined) continue;
    if (def.type === "boolean") out[def.field] = raw === "true" || raw === "1";
    else if (def.type === "number") {
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) out[def.field] = Math.floor(n);
    } else out[def.field] = String(raw);
  }
  const s = out as unknown as Omit<MirrorSettings, "displayNames">;
  s.publicApiBase = String(s.publicApiBase || "").trim().replace(/\/+$/, "");
  s.siteBaseUrl = String(s.siteBaseUrl || "").trim().replace(/\/+$/, "");
  s.syncIntervalMinutes = Math.min(10080, Math.max(5, s.syncIntervalMinutes || 60));
  s.maxCards = Math.min(12, Math.max(1, s.maxCards || 6));
  return { ...s, displayNames: parseDisplayNameMap(s.displayNameMapText) };
}

const cache = new Map<string, { at: number; v: MirrorSettings }>();
export const invalidateMirrorSettings = (clientKey?: string): void => {
  if (!clientKey) { cache.clear(); return; }
  cache.delete(clientKey);
};

export async function getMirrorSettings(clientKey: string): Promise<MirrorSettings> {
  const key = String(clientKey || "");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  let rows: Record<string, string> = {};
  try {
    const found: any[] = await db.chatbotSetting.findMany({ where: { clientKey: key } });
    rows = Object.fromEntries((found || [])
      .filter((r) => MIRROR_KEYS.includes(r.key))
      .map((r) => [r.key, String(r.value)]));
  } catch { rows = {}; }
  const v = resolveMirrorSettings(rows);
  cache.set(key, { at: Date.now(), v });
  return v;
}
