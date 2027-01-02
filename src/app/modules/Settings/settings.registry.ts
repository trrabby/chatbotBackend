/**
 * Owner update 17 Dec 2026 — editable settings REGISTRY.
 *
 * Two scopes:
 *  - platform (Owner Console only): defaults every client inherits —
 *    AI provider/model/key, greeting/title/colour/language, support,
 *    gift fees, monthly-cap + rate-limit defaults, channel toggles,
 *    feature defaults for new clients.
 *  - client (owner, or portal staff for non-secret keys): the same
 *    chatbot_* keys per client (incl. per-client AI key, owner-only),
 *    plus client cap/rate and the connector route definitions.
 *
 * Storage: chatbot_settings rows (scope "platform" / the clientKey);
 * secret values AES-256-GCM encrypted at rest and only ever returned as
 * isSet. Settings-master rule preserved: a WebCraft-site client's
 * chatbot_* settings are read-only here unless a verified site
 * ADMIN/SUPER_ADMIN login writes through to the site. Owner-managed
 * extras (cap/rate/routes) are not site settings and stay editable.
 * Draft autosave stores NON-SECRET values only (secrets stripped+reported).
 */
import { redactSecrets } from "../../../shared/durable-state";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";
import { decryptSecret, encryptSecret, isEncrypted } from "../Platform/platform.crypto";
import {
  connectorRoutesView, deleteConnectorRoutes, loadConnectorRoutes, saveConnectorRoutes,
} from "../Connector/connector.routes-config";
import { SETTING_KEYS } from "./settings.keys";
import { SettingsService, invalidateSettingsCache } from "./settings.service";
import { getSettingsConnection } from "./settings.connection";
import { invalidateClientOverrides, sanitiseClientOverrides } from "./client.overrides";
import { FEATURE_CATALOG, SETTINGS_CATALOG } from "../Developer/dev.catalog";
import { MESSAGE_CAP_KEY } from "../License/license.effective";
import { invalidateLicenseCache } from "../License/license.service";
import {
  ANSWERING_DEFAULTS, ANSWERING_SETTING_DEFS, answeringValueError, invalidateAnsweringSettings,
} from "../Answering/answering.settings";
import {
  PRESET_BUSINESS_TYPES, PRESET_LINES_KEY, classifyPresetSet, defaultPresetLines,
  effectiveBusinessType, parseStoredPresetLines, platformPresetKey,
  presetBusinessTypeCatalog, presetTypeOfPlatformKey, resolvePresetLinesForType,
  validatePresetLines,
} from "../Presets/preset-lines";
import { clientOwnPresetStored, loadPresetRows } from "../Presets/platform-presets";
import {
  MIRROR_SETTING_DEFS, invalidateMirrorSettings, mirrorValueError,
} from "../Mirror/mirror.settings";

const db = prisma as any;
export type RegistryScope = "platform" | "client";
export interface RegistryEntryDef {
  key: string; label: string; labelBn?: string; group: string;
  type: "boolean" | "text" | "textarea" | "color" | "select" | "secret" | "number" | "json" | "email";
  scopes: RegistryScope[]; secret: boolean; help: string;
  /** Value shown/applied when nothing is saved (e.g. email toggles default ON). */
  defaultValue?: unknown;
  options?: { value: string; label: string }[];
}
const metaOf = new Map(SETTINGS_CATALOG.map((m) => [m.key, m]));
/** Bangla labels for settings search/UI (frontend tabs + search box). */
export const SETTING_LABELS_BN: Record<string, string> = {
  chatbot_show: "চ্যাটবট দেখান", chatbot_title: "উইন্ডোর শিরোনাম", chatbot_greeting: "শুভেচ্ছা বার্তা",
  chatbot_primary_color: "ব্র্যান্ড রঙ", chatbot_accent_color: "অ্যাকসেন্ট রঙ", chatbot_default_language: "ডিফল্ট ভাষা",
  chatbot_preset_lines: "প্রিসেট লাইন (দ্রুত প্রশ্ন)", chatbot_menu_enabled: "ট্যাপ-টু-শপ মেনু",
  chatbot_lead_capture_enabled: "লিড সংগ্রহ", chatbot_gift_order_enabled: "গিফট অর্ডার",
  chatbot_fb_enabled: "Messenger উত্তর", chatbot_whatsapp_enabled: "WhatsApp উত্তর",
  chatbot_ai_instructions: "অতিরিক্ত AI নির্দেশনা", chatbot_gift_wrap_standard_fee: "স্ট্যান্ডার্ড গিফট মোড়ক ফি",
  chatbot_gift_wrap_premium_fee: "প্রিমিয়াম গিফট মোড়ক ফি", chatbot_support_email: "সাপোর্ট ইমেইল",
  chatbot_support_phone: "সাপোর্ট ফোন", chatbot_support_whatsapp: "সাপোর্ট WhatsApp",
  chatbot_support_messenger_url: "Messenger লিংক", chatbot_backend_url: "চ্যাটবট ব্যাকএন্ড URL",
  chatbot_ai_provider: "AI প্রোভাইডার", chatbot_ai_model: "চ্যাট মডেল", chatbot_ai_api_key: "AI API কী",
  chatbot_ai_base_url: "AI বেস URL", chatbot_ai_vision_model: "ভিশন মডেল",
  chatbot_embedding_model: "এমবেডিং মডেল", chatbot_web_search_provider: "ওয়েব সার্চ প্রোভাইডার",
  chatbot_web_search_api_key: "ওয়েব সার্চ API কী", connector_routes: "কানেক্টর রুট",
  client_monthly_cap: "মাসিক মেসেজ সীমা", client_rate_limit_per_min: "রেট লিমিট (প্রতি মিনিট)", client_storage_cap_mb: "মিডিয়া স্টোরেজ সীমা (MB)",
  smtp_host: "SMTP হোস্ট", smtp_port: "SMTP পোর্ট", smtp_password: "SMTP পাসওয়ার্ড",
};
const CHATBOT_ENTRIES: RegistryEntryDef[] = SETTING_KEYS.map((d) => {
  const m = metaOf.get(d.key);
  const secretish = d.secret && /api_key$/.test(d.key);
  return {
    key: d.key, label: m?.label || d.key, labelBn: SETTING_LABELS_BN[d.key] || m?.label || d.key,
    group: m?.group || "Advanced",
    // Preset lines edit as a structured list (value = array), never raw JSON.
    type: d.key === PRESET_LINES_KEY ? "json"
      : secretish ? "secret" : (m?.type as RegistryEntryDef["type"]) || (d.kind === "boolean" ? "boolean" : d.kind === "text" ? "textarea" : "text"),
    scopes: ["platform", "client"], secret: d.secret,
    help: m?.help || "", options: m?.options,
  };
});
const MIRROR_ENTRIES: RegistryEntryDef[] = MIRROR_SETTING_DEFS.map((d) => ({
  key: d.key, label: d.label, labelBn: d.labelBn, group: "Public data mirror",
  type: d.type, scopes: ["client"] as RegistryScope[], secret: false,
  help: d.help, defaultValue: d.defaultValue,
}));
const ANSWERING_ENTRIES: RegistryEntryDef[] = ANSWERING_SETTING_DEFS.map((d) => ({
  key: d.key, label: d.label, labelBn: d.labelBn, group: "Answering & learning",
  type: d.type, scopes: ["platform", "client"] as RegistryScope[], secret: false,
  help: d.help,
  defaultValue: ANSWERING_DEFAULTS[d.field],
}));
/* Platform preset defaults PER BUSINESS TYPE (27 Dec 2026): one editor
 * per type at platform scope, so applying the School recommended set no
 * longer overwrites/leaks onto shop or agency clients. A client's own
 * saved set (client scope chatbot_preset_lines) always wins over these. */
const PLATFORM_PRESET_ENTRIES: RegistryEntryDef[] = presetBusinessTypeCatalog().map((c) => ({
  key: platformPresetKey(c.type),
  label: `Preset lines — ${c.label}`, labelBn: `প্রিসেট লাইন — ${c.labelBn}`,
  group: "Appearance", type: "json" as const, scopes: ["platform"] as RegistryScope[],
  secret: false,
  help: `Platform quick-message defaults for ${c.label} clients who have not saved their own set. Apply the recommended set or edit lines, then save — only ${c.label} clients change. [] = no quick messages for this type.`,
}));
export const REGISTRY_ENTRIES: RegistryEntryDef[] = [
  ...CHATBOT_ENTRIES,
  ...PLATFORM_PRESET_ENTRIES,
  ...ANSWERING_ENTRIES,
  ...MIRROR_ENTRIES,
  // ── Phase 5 FB comment moderation (per client; platform = defaults) ──
  ...(["spam", "abuse", "link", "phone", "competitor"] as const).map((rule) => ({
    key: `fb_moderation_${rule}_mode`,
    label: `FB comment moderation — ${rule}`,
    group: "Channels", type: "select" as const, scopes: ["platform", "client"] as RegistryScope[],
    secret: false, defaultValue: "off",
    help: `What happens to a Facebook comment matching the ${rule} rule: off, queue for human approval, auto-hide, or auto-delete. Needs pages_manage_engagement + Meta App Review on the real Page.`,
    options: [
      { value: "off", label: "Off" }, { value: "approval", label: "Queue for approval" },
      { value: "hide", label: "Auto-hide" }, { value: "delete", label: "Auto-delete" },
    ],
  })),
  { key: "fb_moderation_competitor_words", label: "FB moderation — competitor words", group: "Channels", type: "textarea", scopes: ["platform", "client"], secret: false, help: "Competitor names/words, one per line or comma-separated. Comments containing them follow the competitor rule. Nothing is guessed — only your list." },
  { key: "fb_moderation_spam_words", label: "FB moderation — extra spam phrases", group: "Channels", type: "textarea", scopes: ["platform", "client"], secret: false, help: "Extra spam phrases (one per line), added to the built-in spam signals." },
  { key: "fb_moderation_abuse_words", label: "FB moderation — extra abuse words", group: "Channels", type: "textarea", scopes: ["platform", "client"], secret: false, help: "Extra abuse words (one per line), added to the built-in list. Complaints (refund/fraud) are never treated as abuse." },
  { key: "chatbot_whatsapp_enabled", label: "WhatsApp replies", group: "Channels", type: "boolean", scopes: ["platform", "client"], secret: false, help: "Answer WhatsApp messages (also needs the whatsappChannel licence feature)." },
  { key: "platform_default_monthly_cap", label: "Default monthly message cap", group: "Defaults", type: "number", scopes: ["platform"], secret: false, help: "Applied to new clients when the wizard cap is left blank. Blank = unlimited." },
  { key: "platform_default_rate_limit", label: "Default rate limit (per minute)", group: "Defaults", type: "number", scopes: ["platform"], secret: false, help: "Applied to new clients when the wizard rate is left blank." },
  { key: "platform_default_features", label: "Default features for new clients", group: "Defaults", type: "json", scopes: ["platform"], secret: false, help: `JSON map of feature keys to true/false. Known: ${FEATURE_CATALOG.map((f) => f.key).join(", ")}.` },
  { key: "platform_channel_facebook_enabled", label: "Facebook channel (platform)", group: "Channels", type: "boolean", scopes: ["platform"], secret: false, help: "Platform-wide Facebook channel toggle default." },
  { key: "platform_channel_whatsapp_enabled", label: "WhatsApp channel (platform)", group: "Channels", type: "boolean", scopes: ["platform"], secret: false, help: "Platform-wide WhatsApp channel toggle default." },
  { key: "client_monthly_cap", label: "Monthly message cap", group: "Client limits", type: "number", scopes: ["client"], secret: false, help: "This client's monthly cap. Blank = unlimited. Owner-managed; WebCraft push never overwrites it." },
  { key: "client_rate_limit_per_min", label: "Rate limit (per minute)", group: "Client limits", type: "number", scopes: ["client"], secret: false, help: "This client's public-widget rate limit. Blank = server default." },
  { key: "client_storage_cap_mb", label: "Media storage cap (MB)", group: "Client limits", type: "number", scopes: ["client"], secret: false, help: "This client's media library storage cap in MB. Blank or 0 = unlimited. Over-cap uploads are refused; existing files are never deleted." },
  { key: "connector_routes", label: "Connector route definitions", group: "Connector", type: "json", scopes: ["client"], secret: false, help: "Per-client backend/website routes, presets, field mapping (auth secret set-not-shown). See connector-routes API." },
  // ── Email / SMTP (platform) + notifications (platform defaults, client override) ──
  { key: "smtp_enabled", label: "Send email (SMTP)", group: "Email / SMTP", type: "boolean", scopes: ["platform"], secret: false, defaultValue: true, help: "Master switch for invite / lead / alert / test emails." },
  { key: "smtp_host", label: "SMTP host", group: "Email / SMTP", type: "text", scopes: ["platform"], secret: false, help: "e.g. smtp.gmail.com, mail.yourdomain.com." },
  { key: "smtp_port", label: "SMTP port", group: "Email / SMTP", type: "number", scopes: ["platform"], secret: false, defaultValue: 587, help: "587 = STARTTLS (secure OFF), 465 = SSL (secure ON)." },
  { key: "smtp_secure", label: "Secure (SSL)", group: "Email / SMTP", type: "boolean", scopes: ["platform"], secret: false, help: "ON for port 465, OFF for port 587 (STARTTLS). Blank = derived from the port." },
  { key: "smtp_user", label: "SMTP username", group: "Email / SMTP", type: "text", scopes: ["platform"], secret: false, help: "Usually the full email address." },
  { key: "smtp_password", label: "SMTP password", group: "Email / SMTP", type: "secret", scopes: ["platform"], secret: true, help: "Encrypted at rest, never shown. Leave blank to keep the saved password; Gmail needs an app password." },
  { key: "smtp_from_name", label: "From name", group: "Email / SMTP", type: "text", scopes: ["platform"], secret: false, help: "Sender display name, e.g. WebCraft Chatbot." },
  { key: "smtp_from_email", label: "From email", group: "Email / SMTP", type: "email", scopes: ["platform"], secret: false, help: "Sender address; most providers require it to match the SMTP account." },
  { key: "smtp_reply_to", label: "Reply-To email", group: "Email / SMTP", type: "email", scopes: ["platform"], secret: false, help: "Optional. Replies go here instead of the From address." },
  { key: "client_notification_email", label: "Notification email", group: "Notifications", type: "email", scopes: ["client"], secret: false, help: "This client's main inbox for chatbot notifications." },
  { key: "client_lead_notification_email", label: "Lead notification email", group: "Notifications", type: "email", scopes: ["client"], secret: false, help: "New-lead emails go here. Blank = notification email, then support email." },
  { key: "client_alert_email", label: "Alert email", group: "Notifications", type: "email", scopes: ["client"], secret: false, help: "Alert emails go here. Blank = notification email, then support email." },
  { key: "email_invite_enabled", label: "Invite emails", group: "Notifications", type: "boolean", scopes: ["platform", "client"], secret: false, defaultValue: true, help: "Email portal invites when an invite link is created." },
  { key: "email_lead_enabled", label: "Lead emails", group: "Notifications", type: "boolean", scopes: ["platform", "client"], secret: false, defaultValue: true, help: "Email the client when a new lead arrives in chat." },
  { key: "email_alert_enabled", label: "Alert emails", group: "Notifications", type: "boolean", scopes: ["platform", "client"], secret: false, defaultValue: true, help: "Email operational alerts for this client/platform." },
  { key: "email_invite_subject", label: "Invite email subject", group: "Notifications", type: "text", scopes: ["platform", "client"], secret: false, help: "Optional template. Placeholders: {{clientName}} {{name}}." },
  { key: "email_lead_subject", label: "Lead email subject", group: "Notifications", type: "text", scopes: ["platform", "client"], secret: false, help: "Optional template. Placeholders: {{clientName}} {{name}} {{phone}}." },
  { key: "email_alert_subject", label: "Alert email subject", group: "Notifications", type: "text", scopes: ["platform", "client"], secret: false, help: "Optional template. Placeholders: {{clientName}} {{headline}}." },
] as RegistryEntryDef[];
const REGISTRY_DEDUPED = REGISTRY_ENTRIES.filter((e, i, arr) => arr.findIndex((x) => x.key === e.key) === i);
REGISTRY_ENTRIES.length = 0; REGISTRY_ENTRIES.push(...REGISTRY_DEDUPED);
const byKey = new Map(REGISTRY_ENTRIES.map((e) => [e.key, e]));
const CHATBOT_KEY_SET = new Set(SETTING_KEYS.map((d) => d.key));
const DRAFT_KEY = "__registry_draft";
/** Form sections (no raw JSON): each section = registry groups, save/load/
 *  reset/test per section. Entry.section is derived from its group. */
export interface SettingsSectionDef { id: string; label: string; labelBn: string; description: string; descriptionBn: string; groups: string[]; scopes: RegistryScope[]; test?: string }
export const SETTINGS_SECTIONS: SettingsSectionDef[] = [
  { id: "ai", label: "AI engine", labelBn: "AI ইঞ্জিন", descriptionBn: "প্রোভাইডার, মডেল ও API কী (গোপন, শুধু সেট আছে কি না দেখা যায়)।", description: "Provider, model and API key (secret, set-not-shown).", groups: ["AI engine"], scopes: ["platform", "client"], test: "ai" },
  { id: "appearance", label: "Quick messages & greeting", labelBn: "দ্রুত বার্তা ও শুভেচ্ছা", descriptionBn: "শিরোনাম, শুভেচ্ছা, রঙ, ভাষা, প্রিসেট লাইন, মেনু ও লিড সংগ্রহের সুইচ।", description: "Title, greeting, colour, language, preset lines, menu and lead-capture switches.", groups: ["Appearance", "Behaviour"], scopes: ["platform", "client"] },
  { id: "support", label: "Support contacts", labelBn: "সাপোর্ট যোগাযোগ", descriptionBn: "ক্রেতাদের দেখানো ইমেইল, ফোন, WhatsApp ও Messenger।", description: "Human-contact email, phone, WhatsApp and Messenger shown to customers.", groups: ["Support contacts"], scopes: ["platform", "client"] },
  { id: "gift", label: "Gift pricing", labelBn: "গিফটের মূল্য", descriptionBn: "গিফট অর্ডারের সুইচ ও চ্যাটে বলা মোড়ক ফি।", description: "Gift ordering switch and wrap fees quoted in chat.", groups: ["Gift pricing"], scopes: ["platform", "client"] },
  { id: "channels", label: "Channels", labelBn: "চ্যানেল", descriptionBn: "Facebook Messenger / WhatsApp উত্তরের সুইচ।", description: "Facebook Messenger / WhatsApp reply toggles.", groups: ["Channels"], scopes: ["platform", "client"], test: "channel" },
  { id: "connection", label: "Connection", labelBn: "সংযোগ", descriptionBn: "উইজেট যে ব্যাকএন্ড URL-এর সাথে কথা বলে।", description: "Chatbot backend URL the widget talks to.", groups: ["Connection"], scopes: ["platform", "client"] },
  { id: "limits", label: "Limits & defaults", labelBn: "সীমা ও ডিফল্ট", descriptionBn: "মাসিক সীমা, রেট লিমিট ও নতুন ক্লায়েন্টের ডিফল্ট।", description: "Monthly cap, rate limit and new-client defaults.", groups: ["Client limits", "Defaults"], scopes: ["platform", "client"] },
  { id: "connector", label: "Connector routes", labelBn: "কানেক্টর রুট", descriptionBn: "প্রতি ক্লায়েন্টের ব্যাকএন্ড/ওয়েবসাইট রুট ও ফিল্ড ম্যাপিং।", description: "Per-client backend/website route definitions and field mapping.", groups: ["Connector"], scopes: ["client"], test: "webhook" },
  { id: "email", label: "Email / SMTP & notifications", labelBn: "ইমেইল / SMTP ও নোটিফিকেশন", descriptionBn: "প্ল্যাটফর্ম SMTP সার্ভার ও আমন্ত্রণ/লিড/অ্যালার্ট ইমেইল।", description: "Platform SMTP server plus invite/lead/alert notification emails and toggles.", groups: ["Email / SMTP", "Notifications"], scopes: ["platform", "client"], test: "email" },
  { id: "answering", label: "Answering & learning", labelBn: "উত্তর ও শেখা", descriptionBn: "সমস্যা → মূল শব্দ/কোয়েরি → সেভ করা ইনডেক্স → একীভূত উত্তর; FAQ, শেখার সীমা, স্পষ্টীকরণ ও লাইভ যাচাই।", description: "Problem → core words/queries → saved index → unified answer; FAQ reuse, learning thresholds, clarifying gate and live revalidation.", groups: ["Answering & learning"], scopes: ["platform", "client"] },
  { id: "mirror", label: "Public data mirror", labelBn: "পাবলিক ডেটা মিরর", descriptionBn: "পাবলিক API থেকে পণ্য/প্যাকেজ/সেবা/FAQ সিঙ্ক — বেস URL, এন্ডপয়েন্ট, বিরতি ও নামের ম্যাপিং ড্যাশবোর্ড থেকেই বদলানো যায়, রিডিপ্লয় ছাড়া।", description: "Sync products/packages/services/FAQ from a public API — base URL, endpoint paths, interval and display-name mapping editable here, no redeploy.", groups: ["Public data mirror"], scopes: ["client"] },
  { id: "advanced", label: "Advanced", labelBn: "অ্যাডভান্সড", descriptionBn: "উপরের বিভাগগুলোতে যা নেই।", description: "Anything not covered by the sections above.", groups: ["Advanced"], scopes: ["platform", "client"] },
];
export const sectionOfEntry = (def: RegistryEntryDef): string =>
  SETTINGS_SECTIONS.find((sec) => sec.groups.includes(def.group))?.id || "advanced";
export const sectionDef = (id: string): SettingsSectionDef | undefined =>
  SETTINGS_SECTIONS.find((sec) => sec.id === String(id || "").toLowerCase());
export const entriesForSection = (scope: RegistryScope, sectionId: string): RegistryEntryDef[] =>
  REGISTRY_ENTRIES.filter((e) => e.scopes.includes(scope) && sectionOfEntry(e) === sectionId);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Per-key value validation so forms never need raw JSON and bad values are
 *  refused with a classified, key-named error instead of silently stored. */
export function validateRegistryValues(values: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(values)) {
    const def = byKey.get(k); if (!def) continue;
    if (v === null || v === undefined || v === "") continue; // blank = clear/keep-secret
    const bad = (why: string) => { throw new ClassifiedError(400, `${def.label} (${k}): ${why}`, "SETTINGS_VALUE_INVALID"); };
    if (k === PRESET_LINES_KEY || presetTypeOfPlatformKey(k)) { validatePresetLines(v); continue; }
    if (k.startsWith("answering_")) { const err = answeringValueError(k, v); if (err) bad(err); continue; }
    if (k.startsWith("mirror_")) { const err = mirrorValueError(k, v); if (err) bad(err); continue; }
    if (def.type === "email" || /(^|_)email$/.test(k)) { if (!EMAIL_RE.test(String(v).trim())) bad("enter a valid email address."); }
    else if (k === "smtp_port") { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 65535) bad("port must be a whole number 1–65535 (587 or 465)."); }
    else if (def.type === "number") { const n = Number(v); if (!Number.isFinite(n) || n < 0) bad("enter a number from 0 up (blank = unlimited/default)."); }
    else if (def.type === "boolean") { if (!(v === true || v === false || v === "true" || v === "false")) bad("must be on or off."); }
    else if (def.type === "color") { if (!/^#[0-9a-fA-F]{3,8}$/.test(String(v).trim())) bad("enter a hex colour like #dc0050."); }
    else if (def.type === "select" && def.options?.length) { if (!def.options.some((o) => o.value === String(v))) bad(`choose one of: ${def.options.map((o) => o.label).join(", ")}.`); }
    else if (k === "chatbot_backend_url" || k === "chatbot_ai_base_url" || k === "chatbot_support_messenger_url") {
      // Phase 3 scheme allowlist: http(s) only, no embedded credentials
      // or spaces. (Private hosts stay allowed here — a local AI base
      // URL is a legitimate operator choice; server-fetched client URLs
      // go through the stricter client-urls validation.)
      if (/\s|\\/.test(String(v))) bad("enter a single http(s) URL with no spaces.");
      try { const u = new URL(String(v));
        if (u.protocol !== "http:" && u.protocol !== "https:") bad("enter an http(s) URL — other schemes are not allowed.");
        if (u.username || u.password) bad("URLs with embedded credentials are not allowed.");
      } catch (e: any) { if (e instanceof ClassifiedError) throw e; bad("enter a valid http(s) URL."); }
    }
    else if (/gift_wrap_.*_fee$/.test(k)) { const n = Number(String(v).replace(/[^0-9.]/g, "")); if (!Number.isFinite(n) || n < 0) bad("enter a fee amount (number)."); }
    else if (k === "smtp_host") { if (/\s|:\/\//.test(String(v))) bad("host only, no scheme or spaces — e.g. smtp.gmail.com."); }
  }
}


async function rowsFor(scopeKey: string): Promise<Record<string, string>> {
  const rows: any[] = await db.chatbotSetting.findMany({ where: { clientKey: scopeKey } }).catch(() => []);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
async function putRow(scopeKey: string, key: string, value: string | null, secret: boolean, updatedBy: string): Promise<void> {
  if (value === null || value === "") {
    // Phase 0: a failed delete must surface — swallowing it let reset/
    // clear claim success while the saved row silently survived.
    await db.chatbotSetting.deleteMany({ where: { clientKey: scopeKey, key } });
    return;
  }
  const stored = secret && !isEncrypted(value) ? encryptSecret(value) : value;
  await db.chatbotSetting.upsert({
    where: { clientKey_key: { clientKey: scopeKey, key } },
    create: { clientKey: scopeKey, key, value: stored, source: "registry", updatedBy },
    update: { value: stored, source: "registry", updatedBy },
  });
}
const plainValue = (stored: string | undefined): string => {
  if (!stored) return "";
  if (isEncrypted(stored)) { try { return decryptSecret(stored); } catch { return ""; } }
  return stored;
};

export interface RegistryActor { actorType: "owner" | "portal" | "developer"; actorId?: string; shopJwt?: string; ip?: string | null }

export async function getSettingsRegistry(scope: RegistryScope, clientKey?: string, actor?: RegistryActor) {
  const scopeKey = scope === "platform" ? "platform" : String(clientKey || "");
  if (scope === "client" && !scopeKey) throw new ClassifiedError(400, "clientKey is required for client-scope settings.", "VALIDATION_ERROR");
  const [rows, platformRows, resolved, connection, clientRow, routes] = await Promise.all([
    rowsFor(scopeKey), scope === "client" ? rowsFor("platform") : Promise.resolve({} as Record<string, string>),
    SettingsService.getResolved(scope === "client" ? scopeKey : undefined).catch(() => null),
    scope === "client" ? getSettingsConnection(scopeKey, { shopJwt: actor?.shopJwt || undefined, probe: false }).catch(() => null) : Promise.resolve(null),
    scope === "client" ? db.clientConfig.findUnique({ where: { clientKey: scopeKey } }).catch(() => null) : Promise.resolve(null),
    scope === "client" ? loadConnectorRoutes(scopeKey).catch(() => null) : Promise.resolve(null),
  ]);
  const cfg = (clientRow?.config && typeof clientRow.config === "object") ? clientRow.config : {};
  /* Preset lines resolve per business type: client own > platform set
   * for the effective type > classified legacy global > seeded defaults.
   * The editor must show exactly what the widget will show. */
  const presetEffType = scope === "client" ? effectiveBusinessType({
    businessType: clientRow?.businessType || cfg.businessType,
    connectorPreset: routes?.preset, name: clientRow?.shopName,
    domain: (clientRow?.allowedDomains || [])[0] || cfg.domain,
  }) : null;
  const presetRows = await loadPresetRows(
    scope === "client" ? scopeKey : undefined, presetEffType ?? undefined)
    .catch(() => ({ platformByType: {} } as Awaited<ReturnType<typeof loadPresetRows>>));
  const ownPresets = clientOwnPresetStored({
    configSettings: cfg.settings,
    resolvedPresetLines: resolved?.presetLines,
    resolvedSource: resolved?.sources?.[PRESET_LINES_KEY],
    clientRow: rows[PRESET_LINES_KEY],
  });
  const clientPresets = scope === "client" && presetEffType
    ? resolvePresetLinesForType({
        clientStored: ownPresets.value,
        clientStoredExplicit: ownPresets.explicit,
        platformTypeStored: presetRows.platformTypeRow,
        legacyPlatformStored: presetRows.legacyRow,
        businessType: presetEffType,
      }) : null;
  const entries = REGISTRY_ENTRIES.filter((e) => e.scopes.includes(scope)).map((def) => {
    let value: unknown; let isSet = false; let source = "default";
    if (def.key === "connector_routes") {
      value = connectorRoutesView(routes); isSet = !!routes; source = routes ? "client" : "default";
    } else if (def.key === "client_monthly_cap") {
      const cap = clientRow?.features?.[MESSAGE_CAP_KEY];
      value = cap === undefined || cap === null ? null : Number(cap); isSet = value !== null; source = "client";
    } else if (def.key === "client_rate_limit_per_min") {
      value = Number(cfg.rateLimitPerMin) > 0 ? Number(cfg.rateLimitPerMin) : null; isSet = value !== null; source = "client";
    } else if (presetTypeOfPlatformKey(def.key)) {
      // Platform per-type defaults: saved set, else that type's seeded
      // recommended defaults (isSet=false, source="default").
      const type = presetTypeOfPlatformKey(def.key)!;
      const parsed = parseStoredPresetLines(presetRows.platformByType[type]);
      value = parsed ?? defaultPresetLines(type);
      isSet = parsed !== null;
      source = parsed !== null ? "platform" : "default";
    } else if (def.key === PRESET_LINES_KEY && scope === "platform") {
      // Legacy single global row, kept readable for API compatibility.
      // The dashboard edits the per-type entries above instead; a save
      // here with a recognisable type set is redirected to that type.
      const parsed = parseStoredPresetLines(presetRows.legacyRow);
      value = parsed ?? [];
      isSet = parsed !== null;
      source = parsed !== null ? "platform" : "default";
    } else if (CHATBOT_KEY_SET.has(def.key) && resolved) {
      const field = SETTING_KEYS.find((d) => d.key === def.key)!.field;
      const v = (resolved as any)[field];
      isSet = v !== undefined && v !== null && String(v).trim() !== "";
      value = def.secret ? undefined : v;
      source = rows[def.key] !== undefined ? scope : platformRows[def.key] !== undefined && scope === "client" ? "platform" : resolved.sources[def.key] || "default";
      if (def.key === PRESET_LINES_KEY && clientPresets) {
        // Structured list for the editor: exactly the effective lines
        // the widget shows (own > platform-per-type > legacy > seeded
        // defaults), with the layer they came from.
        value = clientPresets.presetLines;
        isSet = clientPresets.source !== "default";
        source = clientPresets.source;
      }
    } else {
      const inherited = scope === "client" && rows[def.key] === undefined ? platformRows[def.key] : undefined;
      const stored = rows[def.key] !== undefined ? rows[def.key] : inherited;
      isSet = stored !== undefined && plainValue(stored) !== "";
      const raw = plainValue(stored);
      value = def.secret ? undefined
        : stored === undefined && def.defaultValue !== undefined ? def.defaultValue
        : def.type === "boolean" ? raw === "true"
        : def.type === "number" ? (raw === "" ? null : Number(raw))
        : def.type === "json" ? (() => { try { return raw ? JSON.parse(raw) : null; } catch { return raw; } })()
        : raw;
      source = rows[def.key] !== undefined ? scope : inherited !== undefined ? "platform" : "default";
    }
    const siteLocked = scope === "client" && CHATBOT_KEY_SET.has(def.key) && connection && !connection.editable;
    const portalSecret = actor?.actorType === "portal" && def.secret;
    const labelBn = def.labelBn || SETTING_LABELS_BN[def.key] || def.label;
    return {
      key: def.key, label: def.label, labelBn, group: def.group, section: sectionOfEntry(def), type: def.type, scope,
      searchText: `${def.key} ${def.label} ${labelBn} ${def.group} ${sectionOfEntry(def)} ${def.help}`.toLowerCase(),
      ...(def.defaultValue !== undefined ? { defaultValue: def.defaultValue } : {}),
      secret: def.secret, isSet, ...(def.secret ? {} : { value }),
      source, help: def.help, options: def.options,
      ...(presetTypeOfPlatformKey(def.key)
        ? { businessType: presetTypeOfPlatformKey(def.key) }
        : def.key === PRESET_LINES_KEY && presetEffType
          ? { businessType: presetEffType } : {}),
      editable: !siteLocked && !portalSecret,
      ...(siteLocked ? { lockedReason: connection!.line } : {}),
      ...(portalSecret ? { lockedReason: "Secret settings are owner-managed." } : {}),
    };
  });
  return {
    scope, clientKey: scope === "client" ? scopeKey : null,
    sections: SETTINGS_SECTIONS.filter((sec) => sec.scopes.includes(scope)).map((sec) => ({
      id: sec.id, label: sec.label, labelBn: sec.labelBn, description: sec.description,
      descriptionBn: sec.descriptionBn, test: sec.test || null,
      searchText: `${sec.id} ${sec.label} ${sec.labelBn} ${sec.description} ${sec.descriptionBn}`.toLowerCase(),
      keys: entries.filter((e: any) => e.section === sec.id).map((e: any) => e.key),
    })).filter((sec) => sec.keys.length),
    connection: connection ? { master: connection.master, editable: connection.editable, saveTarget: connection.saveTarget, line: connection.line, howToEnable: connection.howToEnable } : null,
    entries,
  };
}

export async function updateSettingsRegistry(
  scope: RegistryScope, clientKey: string | undefined, values: Record<string, unknown>, actor: RegistryActor,
) {
  if (!values || typeof values !== "object" || Array.isArray(values))
    throw new ClassifiedError(400, "values object is required.", "VALIDATION_ERROR");
  if (scope === "platform" && actor.actorType === "portal")
    throw new ClassifiedError(403, "Platform settings are owner-only.", "SETTINGS_PLATFORM_OWNER_ONLY");
  const scopeKey = scope === "platform" ? "platform" : String(clientKey || "");
  if (scope === "client" && !scopeKey) throw new ClassifiedError(400, "clientKey is required for client-scope settings.", "VALIDATION_ERROR");
  const unknown = Object.keys(values).filter((k) => !byKey.has(k) || !byKey.get(k)!.scopes.includes(scope));
  if (unknown.length)
    throw new ClassifiedError(400, `Unknown ${scope}-scope setting key(s): ${unknown.join(", ")}.`, "SETTINGS_KEY_UNKNOWN");
  if (actor.actorType === "portal") {
    const secretKeys = Object.keys(values).filter((k) => byKey.get(k)!.secret);
    if (secretKeys.length)
      throw new ClassifiedError(403, `Secret settings cannot be changed from the portal: ${secretKeys.join(", ")}.`, "SETTINGS_SECRET_PORTAL_FORBIDDEN");
  }
  validateRegistryValues(values);
  // Preset lines arrive as a structured array; storage is the JSON string.
  for (const k of [PRESET_LINES_KEY, ...PRESET_BUSINESS_TYPES.map(platformPresetKey)])
    if (k in values && values[k] !== null && values[k] !== undefined && values[k] !== "")
      values = { ...values, [k]: JSON.stringify(validatePresetLines(values[k])) };
  /* Legacy platform save (older dashboard): one global key. A
   * recognisable recommended set (e.g. school-1… ids) is stored as that
   * type's platform defaults ONLY — never leaked to other types. An
   * unrecognisable custom set keeps the old global-fallback meaning. */
  if (scope === "platform" && typeof values[PRESET_LINES_KEY] === "string"
    && values[PRESET_LINES_KEY]) {
    const lines = parseStoredPresetLines(values[PRESET_LINES_KEY]);
    const type = lines ? classifyPresetSet(lines) : null;
    if (type && !(platformPresetKey(type) in values)) {
      const { [PRESET_LINES_KEY]: _legacy, ...rest } = values;
      values = { ...rest, [platformPresetKey(type)]: values[PRESET_LINES_KEY] };
    }
  }
  const chatbotValues: Record<string, unknown> = {};
  const extraValues: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) (CHATBOT_KEY_SET.has(k) ? chatbotValues : extraValues)[k] = v;

  // Settings-master: site client's chatbot_* keys need a verified site admin.
  let connection: Awaited<ReturnType<typeof getSettingsConnection>> | null = null;
  if (scope === "client" && Object.keys(chatbotValues).length) {
    connection = await getSettingsConnection(scopeKey, { shopJwt: actor.shopJwt || undefined, probe: false });
    if (!connection.editable) {
      void audit({ clientKey: scopeKey, actorType: actor.actorType as any, actorId: actor.actorId || null,
        action: "settings.save.refused.site-master", metadata: { keys: Object.keys(chatbotValues), via: "registry" }, ip: actor.ip || null });
      throw new ClassifiedError(403, `${connection.line} ${connection.howToEnable || ""}`.trim(), "SETTINGS_SITE_MASTER");
    }
  }
  if (connection?.saveTarget === "site" && actor.shopJwt && Object.keys(chatbotValues).length) {
    await SettingsService.writeThroughToShop(actor.shopJwt,
      SettingsService.sanitiseIncomingValues(chatbotValues), connection.siteBaseUrl || undefined);
  } else {
    for (const [k, v] of Object.entries(chatbotValues)) {
      const def = byKey.get(k)!;
      if (def.secret && (v === "" || v === null || v === undefined)) continue; // blank secret = keep
      await putRow(scopeKey, k, v === null || v === undefined ? null : String(v), def.secret, actor.actorId || actor.actorType);
    }
    // Keep legacy per-client overlay in sync (non-secret only).
    if (scope === "client") {
      try {
        const row: any = await db.clientConfig.findUnique({ where: { clientKey: scopeKey } });
        if (row) {
          const cfg = (row.config && typeof row.config === "object") ? row.config : {};
          const settings = { ...sanitiseClientOverrides(cfg.settings) };
          for (const [k, v] of Object.entries(chatbotValues)) {
            if (byKey.get(k)!.secret) continue;
            if (v === "" || v === null || v === undefined) delete settings[k];
            else Object.assign(settings, sanitiseClientOverrides({ [k]: v }));
          }
          await db.clientConfig.update({ where: { clientKey: scopeKey }, data: { config: { ...cfg, settings } } });
        }
      } catch { /* rows above are the source of truth */ }
    }
  }
  for (const [k, v] of Object.entries(extraValues)) {
    const def = byKey.get(k)!;
    if (def.secret && (v === "" || v === null || v === undefined)) continue; // blank secret = keep (clear via reset)
    if (k === "connector_routes") {
      if (v && typeof v === "object") await saveConnectorRoutes(scopeKey, v);
      continue;
    }
    if (k === "client_monthly_cap" || k === "client_rate_limit_per_min") {
      const row: any = await db.clientConfig.findUnique({ where: { clientKey: scopeKey } }).catch(() => null);
      if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
      const n = v === null || v === "" || v === undefined ? null : Number(v);
      if (n !== null && (!Number.isFinite(n) || n < 0)) throw new ClassifiedError(400, `${k} must be a number from 0 up (blank = unlimited/default).`, "VALIDATION_ERROR");
      if (k === "client_monthly_cap") {
        const features = { ...((row.features && typeof row.features === "object") ? row.features : {}) };
        if (n === null) delete features[MESSAGE_CAP_KEY]; else features[MESSAGE_CAP_KEY] = Math.floor(n);
        await db.clientConfig.update({ where: { clientKey: scopeKey }, data: { features } });
        invalidateLicenseCache(scopeKey);
      } else {
        const cfg = (row.config && typeof row.config === "object") ? row.config : {};
        await db.clientConfig.update({ where: { clientKey: scopeKey }, data: { config: { ...cfg, rateLimitPerMin: n === null ? null : Math.max(1, Math.floor(n)) } } });
      }
      continue;
    }
    if (k.startsWith("mirror_") && (v === null || v === undefined || v === "")) {
      // Blank mirror path = "skip this source" must persist as an explicit
      // empty row; deleting it would resurrect the built-in default path.
      await db.chatbotSetting.upsert({
        where: { clientKey_key: { clientKey: scopeKey, key: k } },
        create: { clientKey: scopeKey, key: k, value: "", source: "registry", updatedBy: actor.actorId || actor.actorType },
        update: { value: "", source: "registry", updatedBy: actor.actorId || actor.actorType },
      });
      continue;
    }
    if (def.type === "json" && v !== null && v !== "" && typeof v === "object") {
      if (k === "platform_default_features") {
        const bad = Object.keys(v as object).filter((f) => !FEATURE_CATALOG.some((c) => c.key === f));
        if (bad.length) throw new ClassifiedError(400, `Unknown feature key(s) in platform_default_features: ${bad.join(", ")}.`, "SETTINGS_KEY_UNKNOWN");
      }
      await putRow(scopeKey, k, JSON.stringify(v), false, actor.actorId || actor.actorType);
    } else {
      await putRow(scopeKey, k, v === null || v === undefined ? null : String(v), def.secret, actor.actorId || actor.actorType);
    }
  }
  invalidateSettingsCache(scope === "client" ? scopeKey : undefined);
  invalidateAnsweringSettings(scope === "client" ? scopeKey : undefined);
  invalidateMirrorSettings(scope === "client" ? scopeKey : undefined);
  if (scope === "client") invalidateClientOverrides(scopeKey);
  void audit({ clientKey: scope === "client" ? scopeKey : null, actorType: actor.actorType as any,
    actorId: actor.actorId || null, action: "settings.registry.update",
    metadata: { scope, keys: Object.keys(values) }, ip: actor.ip || null });
  return getSettingsRegistry(scope, clientKey, actor);
}

/** Platform defaults for the create wizard (cap/rate/features). */
export async function platformDefaults(): Promise<{ monthlyCap: number | null; rateLimit: number | null; features: Record<string, boolean> | null }> {
  const rows = await rowsFor("platform").catch(() => ({} as Record<string, string>));
  const num = (k: string) => { const n = Number(plainValue(rows[k])); return plainValue(rows[k]) !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null; };
  let features: Record<string, boolean> | null = null;
  try {
    const parsed = JSON.parse(plainValue(rows.platform_default_features) || "null");
    if (parsed && typeof parsed === "object")
      features = Object.fromEntries(Object.entries(parsed).filter(([k]) => FEATURE_CATALOG.some((c) => c.key === k)).map(([k, v]) => [k, v === true]));
  } catch { /* ignore */ }
  return { monthlyCap: num("platform_default_monthly_cap"), rateLimit: num("platform_default_rate_limit"), features };
}

/* ── draft autosave (secrets NEVER stored server-side) ─────────────────── */
// Phase 8: top-level secret keys are stripped whole AND kept values are
// deep-redacted, so a secret nested inside an object/array value or pasted
// into a text field (Bearer …, sk-…, JWT) never lands in a stored draft.
const stripSecrets = (values: Record<string, unknown>) => {
  const kept: Record<string, unknown> = {}; const strippedKeys: string[] = [];
  for (const [k, v] of Object.entries(values || {})) {
    if (byKey.get(k)?.secret || /api[_-]?key|secret|password|token/i.test(k)) { strippedKeys.push(k); continue; }
    kept[k] = redactSecrets(v);
  }
  return { kept, strippedKeys };
};
export async function saveRegistryDraft(scope: RegistryScope, clientKey: string | undefined, values: Record<string, unknown>, actor: RegistryActor) {
  const { kept, strippedKeys } = stripSecrets(values);
  // §18.10 offline sync: monotonic draft version for conflict detection.
  // Legacy drafts without a version count as version 0 (or 1 once saved).
  const existing: any = await getRegistryDraft(scope, clientKey).catch(() => null);
  const version = (Number(existing?.version) || 0) + 1;
  const payload = JSON.stringify({ values: kept, savedAt: new Date().toISOString(), savedBy: actor.actorId || actor.actorType, version });
  if (scope === "platform") await putRow("platform", DRAFT_KEY, payload, false, actor.actorId || actor.actorType);
  else {
    const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
    if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
    const cfg = (row.config && typeof row.config === "object") ? row.config : {};
    await db.clientConfig.update({ where: { clientKey }, data: { config: { ...cfg, settingsDraft: JSON.parse(payload) } } });
  }
  return { scope, clientKey: clientKey || null, savedKeys: Object.keys(kept), strippedSecretKeys: strippedKeys, savedAt: JSON.parse(payload).savedAt, version };
}
export async function getRegistryDraft(scope: RegistryScope, clientKey?: string) {
  if (scope === "platform") {
    const rows = await rowsFor("platform");
    try { return rows[DRAFT_KEY] ? JSON.parse(rows[DRAFT_KEY]) : null; } catch { return null; }
  }
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  return row?.config?.settingsDraft || null;
}
export async function clearRegistryDraft(scope: RegistryScope, clientKey?: string) {
  if (scope === "platform") await putRow("platform", DRAFT_KEY, null, false, "owner");
  else {
    const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
    if (row) {
      const cfg = { ...((row.config && typeof row.config === "object") ? row.config : {}) };
      delete cfg.settingsDraft;
      await db.clientConfig.update({ where: { clientKey }, data: { config: cfg } });
    }
  }
  return { cleared: true };
}

/* ── per-section load / save / reset (form-friendly, no raw JSON) ─────── */
export async function getSettingsSection(scope: RegistryScope, clientKey: string | undefined, sectionId: string, actor?: RegistryActor) {
  const sec = sectionDef(sectionId);
  if (!sec || !sec.scopes.includes(scope))
    throw new ClassifiedError(404, `Unknown ${scope}-scope settings section "${sectionId}". Sections: ${SETTINGS_SECTIONS.filter((x) => x.scopes.includes(scope)).map((x) => x.id).join(", ")}.`, "SETTINGS_SECTION_UNKNOWN");
  const reg = await getSettingsRegistry(scope, clientKey, actor);
  return { scope, clientKey: reg.clientKey, connection: reg.connection,
    section: { id: sec.id, label: sec.label, labelBn: sec.labelBn, description: sec.description, descriptionBn: sec.descriptionBn, test: sec.test || null },
    entries: reg.entries.filter((e: any) => e.section === sec.id) };
}

export async function updateSettingsSection(scope: RegistryScope, clientKey: string | undefined,
  sectionId: string, values: Record<string, unknown>, actor: RegistryActor) {
  const sec = sectionDef(sectionId);
  if (!sec || !sec.scopes.includes(scope))
    throw new ClassifiedError(404, `Unknown ${scope}-scope settings section "${sectionId}".`, "SETTINGS_SECTION_UNKNOWN");
  const allowed = new Set(entriesForSection(scope, sec.id).map((e) => e.key));
  const outside = Object.keys(values || {}).filter((k) => !allowed.has(k));
  if (outside.length)
    throw new ClassifiedError(400, `Key(s) not in the "${sec.id}" section: ${outside.join(", ")}.`, "SETTINGS_KEY_UNKNOWN");
  await updateSettingsRegistry(scope, clientKey, values, actor);
  return getSettingsSection(scope, clientKey, sec.id, actor);
}

/** Reset one section (or explicit keys) to defaults: deletes the saved rows
 *  at THIS scope only (platform defaults / env / site values then apply).
 *  Portal actors cannot clear secrets (skipped + reported). Site-master
 *  chatbot_* keys refuse like a save does. */
export async function resetSettingsSection(scope: RegistryScope, clientKey: string | undefined,
  input: { section?: string; keys?: string[] }, actor: RegistryActor) {
  if (scope === "platform" && actor.actorType === "portal")
    throw new ClassifiedError(403, "Platform settings are owner-only.", "SETTINGS_PLATFORM_OWNER_ONLY");
  const scopeKey = scope === "platform" ? "platform" : String(clientKey || "");
  if (scope === "client" && !scopeKey) throw new ClassifiedError(400, "clientKey is required for client-scope settings.", "VALIDATION_ERROR");
  let defs: RegistryEntryDef[];
  if (input.keys?.length) {
    defs = input.keys.map((k) => {
      const def = byKey.get(k);
      if (!def || !def.scopes.includes(scope))
        throw new ClassifiedError(400, `Unknown ${scope}-scope setting key: ${k}.`, "SETTINGS_KEY_UNKNOWN");
      return def;
    });
  } else {
    const sec = sectionDef(String(input.section || ""));
    if (!sec || !sec.scopes.includes(scope))
      throw new ClassifiedError(404, `Unknown ${scope}-scope settings section "${input.section}". Sections: ${SETTINGS_SECTIONS.filter((x) => x.scopes.includes(scope)).map((x) => x.id).join(", ")}.`, "SETTINGS_SECTION_UNKNOWN");
    defs = entriesForSection(scope, sec.id);
  }
  const chatbotDefs = defs.filter((d) => CHATBOT_KEY_SET.has(d.key));
  if (scope === "client" && chatbotDefs.length) {
    const connection = await getSettingsConnection(scopeKey, { shopJwt: actor.shopJwt || undefined, probe: false });
    if (!connection.editable) {
      void audit({ clientKey: scopeKey, actorType: actor.actorType as any, actorId: actor.actorId || null,
        action: "settings.reset.refused.site-master", metadata: { keys: chatbotDefs.map((d) => d.key) }, ip: actor.ip || null });
      throw new ClassifiedError(403, `${connection.line} ${connection.howToEnable || ""}`.trim(), "SETTINGS_SITE_MASTER");
    }
    if (connection.saveTarget === "site")
      throw new ClassifiedError(403, "These settings live on the site (settings-master) — reset them in the site's Settings → Chatbot.", "SETTINGS_SITE_MASTER");
  }
  const resetKeys: string[] = []; const skippedSecretKeys: string[] = [];
  for (const def of defs) {
    if (actor.actorType === "portal" && def.secret) { skippedSecretKeys.push(def.key); continue; }
    if (def.key === "connector_routes") { await deleteConnectorRoutes(scopeKey); resetKeys.push(def.key); continue; }
    if (def.key === "client_monthly_cap" || def.key === "client_rate_limit_per_min") {
      await updateSettingsRegistry(scope, clientKey, { [def.key]: null }, actor);
      resetKeys.push(def.key); continue;
    }
    await putRow(scopeKey, def.key, null, def.secret, actor.actorId || actor.actorType);
    resetKeys.push(def.key);
  }
  // Clear the legacy per-client overlay for reset chatbot_* keys.
  if (scope === "client" && chatbotDefs.length) {
    try {
      const row: any = await db.clientConfig.findUnique({ where: { clientKey: scopeKey } });
      if (row) {
        const cfg = (row.config && typeof row.config === "object") ? row.config : {};
        const settings = { ...sanitiseClientOverrides(cfg.settings) };
        for (const d of chatbotDefs) delete settings[d.key];
        await db.clientConfig.update({ where: { clientKey: scopeKey }, data: { config: { ...cfg, settings } } });
      }
    } catch { /* rows above are the source of truth */ }
  }
  invalidateSettingsCache(scope === "client" ? scopeKey : undefined);
  invalidateAnsweringSettings(scope === "client" ? scopeKey : undefined);
  invalidateMirrorSettings(scope === "client" ? scopeKey : undefined);
  if (scope === "client") invalidateClientOverrides(scopeKey);
  void audit({ clientKey: scope === "client" ? scopeKey : null, actorType: actor.actorType as any,
    actorId: actor.actorId || null, action: "settings.registry.reset",
    metadata: { scope, section: input.section || null, keys: resetKeys, skippedSecretKeys }, ip: actor.ip || null });
  const registry = await getSettingsRegistry(scope, clientKey, actor);
  return { scope, clientKey: registry.clientKey, section: input.section || null,
    resetKeys, skippedSecretKeys, entries: registry.entries.filter((e: any) => resetKeys.includes(e.key) || skippedSecretKeys.includes(e.key)),
    sections: registry.sections };
}
