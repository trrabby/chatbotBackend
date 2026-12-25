/**
 * Orbit/preset round (17 Dec 2026) — per-client PRESET LINES (quick
 * queries shown at chat start, next to the orbit launcher).
 *
 * Storage: the `chatbot_preset_lines` chatbot_* setting (JSON string in
 * chatbot_settings, scope = clientKey; platform row = platform default).
 * No migration. Because it is a chatbot_* setting, the settings-master
 * rule applies unchanged: a WebCraft-site client's presets are read-only
 * here unless a verified site ADMIN/SUPER_ADMIN writes through.
 *
 * Canonical preset line (API output — input aliases are accepted and
 * normalised to exactly this shape):
 *   { id, labelEn, labelBn, queryEn, queryBn, icon,
 *     action: "send-query" | "open-link" | "lead",
 *     url: string | null, enabled, order }
 * - label* = chip text; query* = message sent on tap (defaults to label).
 * - open-link requires url (http(s) or site-relative "/path" only).
 * - lead sends query with structured chat action {type:"lead"}.
 * Defaults are seeded (virtually) by businessType when nothing is saved;
 * an explicitly saved empty list means "no presets" and is respected.
 */
import { ClassifiedError } from "../../../shared/errors";
import type { Lang } from "../Language/language";

export const PRESET_LINES_KEY = "chatbot_preset_lines";
export const PRESET_LINES_MAX = 12;
export const PRESET_LABEL_MAX = 60;
export const PRESET_QUERY_MAX = 300;
export const PRESET_ICONS = [
  "chat", "box", "truck", "tag", "phone", "calendar", "home", "book",
  "wallet", "bell", "link", "user", "star", "clock", "pin", "shield",
  "gift", "search", "help", "check",
] as const;
export type PresetIcon = (typeof PRESET_ICONS)[number];
export type PresetAction = "send-query" | "open-link" | "lead";
export const PRESET_ACTIONS: PresetAction[] = ["send-query", "open-link", "lead"];

export interface PresetLine {
  id: string;
  labelEn: string; labelBn: string;
  queryEn: string; queryBn: string;
  icon: PresetIcon;
  action: PresetAction;
  url: string | null;
  enabled: boolean;
  order: number;
}
export type PresetBusinessType = "ecommerce" | "informative" | "school" | "apartment" | "webcraft" | "generic";
export const PRESET_BUSINESS_TYPES: PresetBusinessType[] =
  ["ecommerce", "informative", "school", "apartment", "webcraft", "generic"];

/** Free-text businessType (wizard) -> preset family. Unknown = generic. */
export function normaliseBusinessType(raw: unknown): PresetBusinessType {
  const t = String(raw || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!t) return "generic";
  if (/(webcraft|agency|software-company|it-company)/.test(t)) return "webcraft";
  if (/(e-?commerce|shop|store|retail|elite|fashion|grocery)/.test(t)) return "ecommerce";
  if (/(school|college|madrasa|education|academy|university|institute)/.test(t)) return "school";
  if (/(apartment|housing|residential|owner|flat|building|society)/.test(t)) return "apartment";
  if (/(informative|info|website|platform|service|agency|clinic|restaurant|consult)/.test(t)) return "informative";
  if ((PRESET_BUSINESS_TYPES as string[]).includes(t)) return t as PresetBusinessType;
  return "generic";
}

const line = (
  id: string, labelEn: string, labelBn: string, icon: PresetIcon,
  action: PresetAction = "send-query", queryEn?: string, queryBn?: string,
): Omit<PresetLine, "url" | "enabled" | "order"> =>
  ({ id, labelEn, labelBn, icon, action, queryEn: queryEn || labelEn, queryBn: queryBn || labelBn });

const DEFAULTS: Record<PresetBusinessType, Omit<PresetLine, "url" | "enabled" | "order">[]> = {
  ecommerce: [
    line("products", "Show me products", "পণ্য দেখান", "box"),
    line("offers", "Today's offers", "আজকের অফার", "tag", "send-query", "What offers are running?", "কোন অফার চলছে?"),
    line("delivery", "Delivery charges", "ডেলিভারি চার্জ", "truck", "send-query", "Delivery charges", "ডেলিভারি চার্জ কত?"),
    line("track-order", "Track my order", "অর্ডার ট্র্যাক করুন", "search"),
    line("support", "Talk to support", "সাপোর্টে কথা বলুন", "chat"),
    line("callback", "Request a callback", "কলব্যাক চাই", "phone", "lead",
      "Please call me back about an order", "অর্ডার সম্পর্কে আমাকে কল করুন"),
  ],
  informative: [
    line("services", "What services do you offer?", "কী কী সেবা দেন?", "star"),
    line("pricing", "Pricing", "মূল্য জানতে চাই", "wallet", "send-query", "What is the pricing?", "মূল্য কত?"),
    line("how-it-works", "How does it work?", "কীভাবে কাজ করে?", "help"),
    line("contact", "How can I contact you?", "যোগাযোগের উপায়", "pin"),
    line("consultation", "Book a consultation", "পরামর্শের জন্য বুক করুন", "calendar", "lead",
      "I want to book a consultation", "আমি পরামর্শের জন্য বুক করতে চাই"),
  ],
  school: [
    line("admission", "Admission information", "ভর্তির তথ্য", "book", "send-query",
      "Tell me about admission", "ভর্তি সম্পর্কে জানতে চাই"),
    line("fees", "Fees", "বেতন ও ফি", "wallet", "send-query", "What are the fees?", "বেতন ও ফি কত?"),
    line("routine", "Class routine", "ক্লাস রুটিন", "clock", "send-query", "What is the class routine?", "ক্লাস রুটিন কী?"),
    line("transport", "Transport", "পরিবহন", "truck", "send-query", "Is transport available?", "পরিবহন সুবিধা আছে কি?"),
    line("office-callback", "Talk to the office", "অফিসে কথা বলুন", "phone", "lead",
      "Please call me back from the school office", "স্কুল অফিস থেকে আমাকে কল করুন"),
  ],
  apartment: [
    line("dues", "Rent & service charge", "ভাড়া ও সার্ভিস চার্জ", "wallet", "send-query",
      "What is my rent and service charge due?", "আমার ভাড়া ও সার্ভিস চার্জ কত বাকি?"),
    line("maintenance", "Maintenance request", "মেরামতের অনুরোধ", "shield", "lead",
      "I need maintenance help in my flat", "আমার ফ্ল্যাটে মেরামতের সাহায্য দরকার"),
    line("notice", "Latest notice", "সর্বশেষ নোটিশ", "bell", "send-query",
      "What is the latest notice?", "সর্বশেষ নোটিশ কী?"),
    line("visitor", "Visitor & gate rules", "অতিথি ও গেটের নিয়ম", "user", "send-query",
      "What are the visitor and gate rules?", "অতিথি ও গেটের নিয়ম কী?"),
    line("manager", "Contact the manager", "ম্যানেজারের সাথে যোগাযোগ", "phone", "lead",
      "Please ask the manager to contact me", "ম্যানেজারকে আমার সাথে যোগাযোগ করতে বলুন"),
  ],
  webcraft: [
    line("products", "What products do you offer?", "কী কী পণ্য আছে?", "star", "send-query",
      "What products and services does WebCraft offer?", "WebCraft-এর কী কী পণ্য ও সেবা আছে?"),
    line("pricing", "Pricing & packages", "মূল্য ও প্যাকেজ", "wallet", "send-query",
      "What is the pricing of your packages?", "আপনাদের প্যাকেজের মূল্য কত?"),
    line("chatbot-demo", "Chatbot demo", "চ্যাটবট ডেমো", "chat", "open-link"),
    line("school", "School software", "স্কুল সফটওয়্যার", "book", "send-query",
      "Tell me about the school management software and its pricing", "স্কুল ম্যানেজমেন্ট সফটওয়্যার ও এর মূল্য সম্পর্কে বলুন"),
    line("apartment", "Apartment software", "অ্যাপার্টমেন্ট সফটওয়্যার", "home", "send-query",
      "Tell me about Apartment Owner OS and its pricing", "Apartment Owner OS ও এর মূল্য সম্পর্কে বলুন"),
    line("contact", "Contact WebCraft", "যোগাযোগ করুন", "pin", "open-link"),
  ],
  generic: [
    line("help", "How can you help?", "কীভাবে সাহায্য করতে পারেন?", "help"),
    line("services", "Services & pricing", "সেবা ও মূল্য", "star", "send-query",
      "Tell me about your services and pricing", "আপনাদের সেবা ও মূল্য সম্পর্কে বলুন"),
    line("contact", "Contact information", "যোগাযোগের তথ্য", "pin", "send-query",
      "How can I contact you?", "যোগাযোগের উপায় কী?"),
    line("callback", "Request a callback", "কলব্যাক চাই", "phone", "lead",
      "Please call me back", "আমাকে কল করুন"),
  ],
};

/** Seeded defaults for a business type (fresh copies, order 10/20/…). */
export function defaultPresetLines(businessType?: unknown): PresetLine[] {
  const type = normaliseBusinessType(businessType);
  const urls: Record<string, string> = type === "webcraft"
    ? { "chatbot-demo": "https://chatbot.webcraft.com.bd", contact: "https://webcraft.com.bd/contact" }
    : {};
  return DEFAULTS[type].map((d, i) => ({
    ...d, url: urls[d.id] ?? null, enabled: true, order: (i + 1) * 10,
  }));
}

const invalid = (message: string, code = "PRESET_LINES_INVALID"): never => {
  throw new ClassifiedError(400, message, code);
};
const slugify = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const cleanText = (v: unknown): string => String(v ?? "").replace(/\s+/g, " ").trim();

function normaliseAction(raw: unknown, at: string): PresetAction {
  const a = String(raw || "send-query").trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (["send-query", "query", "send", "message"].includes(a)) return "send-query";
  if (["open-link", "link", "url", "open-url"].includes(a)) return "open-link";
  if (["lead", "lead-capture", "callback"].includes(a)) return "lead";
  return invalid(`${at}: action must be "send-query", "open-link" or "lead" (got "${String(raw)}").`);
}

/** URL safety: http(s) absolute, or site-relative "/path". Nothing else —
 *  no javascript:/data:/vbscript:, no protocol-relative "//host", no spaces. */
export function validatePresetUrl(raw: unknown, at: string): string {
  const url = String(raw ?? "").trim();
  if (!url) invalid(`${at}: open-link presets need a url.`, "PRESET_LINE_URL_INVALID");
  if (/\s/.test(url) || url.length > 500)
    invalid(`${at}: url must be a single address up to 500 characters, with no spaces.`, "PRESET_LINE_URL_INVALID");
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  try {
    const u = new URL(url);
    if (u.protocol === "http:" || u.protocol === "https:") return url;
  } catch { /* fall through */ }
  return invalid(`${at}: url must start with https://, http:// or / (site-relative). Other schemes are not allowed.`, "PRESET_LINE_URL_INVALID");
}

/**
 * Validate + normalise a preset-lines payload (array, or JSON string of
 * one). Throws ClassifiedError with a BN/EN message naming the row.
 * Accepts input aliases: label/textEn, labelBn/textBn, query/message,
 * queryBn/messageBn, href for url. Output is canonical, sorted by order.
 */
export function validatePresetLines(input: unknown): PresetLine[] {
  let raw: unknown = input;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s) return [];
    try { raw = JSON.parse(s); } catch { invalid("Preset lines must be a JSON array of preset objects."); }
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw) && Array.isArray((raw as any).presetLines))
    raw = (raw as any).presetLines;
  if (!Array.isArray(raw)) invalid("Preset lines must be an array (use [] for no presets).");
  const arr = raw as any[];
  if (arr.length > PRESET_LINES_MAX)
    invalid(`At most ${PRESET_LINES_MAX} preset lines per client (got ${arr.length}). Disable or remove some first.`, "PRESET_LINES_TOO_MANY");
  const seen = new Set<string>();
  const out: PresetLine[] = arr.map((item, i) => {
    const at = `Preset line ${i + 1}`;
    if (!item || typeof item !== "object" || Array.isArray(item))
      invalid(`${at}: each preset must be an object like {labelEn, labelBn, icon, action}.`);
    const labelEn = cleanText(item.labelEn ?? item.label ?? item.textEn ?? item.text);
    const labelBn = cleanText(item.labelBn ?? item.textBn) || labelEn;
    const labelEnFinal = labelEn || labelBn;
    if (!labelEnFinal) invalid(`${at}: labelEn (or labelBn) is required — it is the chip text visitors tap.`);
    if (labelEnFinal.length > PRESET_LABEL_MAX || labelBn.length > PRESET_LABEL_MAX)
      invalid(`${at}: labels must be at most ${PRESET_LABEL_MAX} characters so the chip fits on a phone.`);
    const queryEn = cleanText(item.queryEn ?? item.query ?? item.message ?? item.messageEn) || labelEnFinal;
    const queryBn = cleanText(item.queryBn ?? item.messageBn) || (labelBn !== labelEnFinal ? labelBn : queryEn);
    if (queryEn.length > PRESET_QUERY_MAX || queryBn.length > PRESET_QUERY_MAX)
      invalid(`${at}: query text must be at most ${PRESET_QUERY_MAX} characters.`);
    const idRaw = cleanText(item.id);
    const slug = slugify(idRaw || labelEnFinal);
    const id = slug.length >= 2 ? slug : `preset-${i + 1}`;
    if (idRaw && slug.length < 2) invalid(`${at}: id must be 2–40 characters of lowercase letters, digits and hyphens.`);
    if (seen.has(id)) invalid(`${at}: duplicate preset id "${id}" — ids must be unique per client.`, "PRESET_LINE_DUPLICATE_ID");
    seen.add(id);
    const iconRaw = String(item.icon || "chat").trim().toLowerCase();
    if (!(PRESET_ICONS as readonly string[]).includes(iconRaw))
      invalid(`${at}: icon must be one of ${PRESET_ICONS.join(", ")} (got "${iconRaw}").`);
    const action = normaliseAction(item.action, at);
    const url = action === "open-link" ? validatePresetUrl(item.url ?? item.href, at) : null;
    const orderRaw = item.order === undefined || item.order === null || item.order === "" ? (i + 1) * 10 : Number(item.order);
    if (!Number.isFinite(orderRaw) || orderRaw < 0 || orderRaw > 100000)
      invalid(`${at}: order must be a number from 0 up (smaller shows first).`);
    return {
      id, labelEn: labelEnFinal, labelBn, queryEn, queryBn,
      icon: iconRaw as PresetIcon, action, url,
      enabled: item.enabled !== false && item.enabled !== "false",
      order: Math.floor(orderRaw),
    };
  });
  return out.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/** Tolerant parse of a stored value: null = unset/invalid (use defaults),
 *  [] = explicitly no presets. Never throws (public config path). */
export function parseStoredPresetLines(raw: unknown): PresetLine[] | null {
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return null;
  try { return validatePresetLines(raw); } catch { return null; }
}

export interface ResolvedPresetLines {
  presetLines: PresetLine[];
  source: "client" | "platform" | "default";
  businessType: PresetBusinessType;
}
/** Stored value wins; unset/invalid falls back to businessType defaults. */
export function resolvePresetLines(opts: {
  stored?: unknown; storedSource?: string; businessType?: unknown;
}): ResolvedPresetLines {
  const businessType = normaliseBusinessType(opts.businessType);
  const parsed = parseStoredPresetLines(opts.stored);
  if (parsed) return {
    presetLines: parsed,
    source: opts.storedSource === "platform" ? "platform" : "client",
    businessType,
  };
  return { presetLines: defaultPresetLines(businessType), source: "default", businessType };
}

export interface PublicPresetLine extends PresetLine {
  label: string; query: string;
}
/** Enabled presets for the widget, lang-resolved label/query + both languages. */
export function publicPresetLines(lines: PresetLine[], lang: Lang): PublicPresetLine[] {
  return lines.filter((l) => l.enabled).map((l) => ({
    ...l,
    label: lang === "bn" ? l.labelBn : l.labelEn,
    query: lang === "bn" ? l.queryBn : l.queryEn,
  }));
}
