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
 * - open-link requires url: scheme allowlist https/http/tel/mailto,
 *   site-relative "/path", or a client-URL placeholder template
 *   "{websiteUrl}/shop" (also {siteBaseUrl} {backendBaseUrl}
 *   {publicApiBase}) resolved from the client's editable URLs at
 *   public-config / preview time (Phase 3). Canonical tokens are the
 *   four above; the frontend's earlier spellings {siteUrl} (=
 *   {websiteUrl}) and {apiBase} (= {publicApiBase}) are accepted on
 *   input everywhere and canonicalised on save, so a preset written
 *   by either side resolves identically (Phase 3 integration).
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
/** "webcraft" is the canonical key of the plan's "webcraft-agency" set
 *  (kept for stored businessType/Phase 2 compatibility; the alias is
 *  accepted everywhere a business type is read). */
export type PresetBusinessType = "ecommerce" | "informative" | "school" | "apartment" | "webcraft" | "real-estate" | "generic";
export const PRESET_BUSINESS_TYPES: PresetBusinessType[] =
  ["ecommerce", "informative", "school", "apartment", "webcraft", "real-estate", "generic"];
export const PRESET_BUSINESS_TYPE_ALIASES: Record<string, PresetBusinessType> = {
  "webcraft-agency": "webcraft", agency: "webcraft", "software-company": "webcraft",
  realestate: "real-estate", property: "real-estate", properties: "real-estate",
  realtor: "real-estate",
};
/** Phase 3 scheme allowlist for open-link preset URLs. */
export const PRESET_URL_SCHEMES = ["https", "http", "tel", "mailto"] as const;
/** Client-URL placeholders an open-link url may start with. */
export const PRESET_URL_PLACEHOLDERS = [
  { token: "{websiteUrl}", field: "websiteUrl", aliases: ["{siteUrl}"], label: "Website URL", labelBn: "ওয়েবসাইট URL",
    help: "The client's public website (connector websiteUrl; alias {siteUrl}). Example: {websiteUrl}/shop" },
  { token: "{siteBaseUrl}", field: "siteBaseUrl", aliases: [] as string[], label: "Site link base URL", labelBn: "সাইট লিংক বেস URL",
    help: "Mirror site link base (mirror_site_base_url). Example: {siteBaseUrl}/packages" },
  { token: "{backendBaseUrl}", field: "backendBaseUrl", aliases: [] as string[], label: "Backend base URL", labelBn: "ব্যাকএন্ড বেস URL",
    help: "The client's backend origin (connector backendBaseUrl). Example: {backendBaseUrl}/login" },
  { token: "{publicApiBase}", field: "publicApiBase", aliases: ["{apiBase}"], label: "Public API base URL", labelBn: "পাবলিক API বেস URL",
    help: "Mirror public API base (mirror_public_api_base; alias {apiBase}). Example: {publicApiBase}/docs" },
] as const;
export type PresetUrlPlaceholderField = (typeof PRESET_URL_PLACEHOLDERS)[number]["field"];
/** Every accepted placeholder spelling -> canonical field. {siteUrl}
 *  and {apiBase} are the frontend editor's original tokens; both sides
 *  accept both spellings, saves store the canonical token. */
export const PRESET_URL_PLACEHOLDER_ALIASES: Record<string, PresetUrlPlaceholderField> = {
  websiteUrl: "websiteUrl", siteUrl: "websiteUrl",
  siteBaseUrl: "siteBaseUrl", backendBaseUrl: "backendBaseUrl",
  publicApiBase: "publicApiBase", apiBase: "publicApiBase",
  publicApiBaseUrl: "publicApiBase",
};
export type ClientUrlValues = Partial<Record<PresetUrlPlaceholderField, string | null | undefined>>
  & { siteUrl?: string | null; apiBase?: string | null };

/** Free-text businessType (wizard) -> preset family. Unknown = generic. */
export function normaliseBusinessType(raw: unknown): PresetBusinessType {
  const t = String(raw || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!t) return "generic";
  if ((PRESET_BUSINESS_TYPES as string[]).includes(t)) return t as PresetBusinessType;
  if (PRESET_BUSINESS_TYPE_ALIASES[t]) return PRESET_BUSINESS_TYPE_ALIASES[t];
  // School/education BEFORE shop words: "School Store"/"schoolos" is a
  // school client, never ecommerce (live bug 27 Dec: School Clerk showed
  // shop greeting + Shop by category / Track my order chips).
  if (/(school|schoolos|college|madrasa|education|academy|university|institute|স্কুল)/.test(t)) return "school";
  if (/(webcraft|agency|software-company|it-company)/.test(t)) return "webcraft";
  if (/(real-?estate|realtor|propert|housing-developer|land-sale|plot-sale|flat-sale|রিয়েল-?এস্টেট)/.test(t)) return "real-estate";
  if (/(apartment|housing|residential|flat|building|society)/.test(t)) return "apartment";
  if (/(e-?commerce|shop|store|retail|elite|fashion|grocery)/.test(t)) return "ecommerce";
  if (/(informative|info|website|platform|service|clinic|restaurant|consult)/.test(t)) return "informative";
  return "generic";
}

const line = (
  id: string, labelEn: string, labelBn: string, icon: PresetIcon,
  action: PresetAction = "send-query", queryEn?: string, queryBn?: string, url?: string,
): Omit<PresetLine, "enabled" | "order"> =>
  ({ id, labelEn, labelBn, icon, action, queryEn: queryEn || labelEn, queryBn: queryBn || labelBn, url: url ?? null });

/** Phase 3: EVERY type set carries send-query + open-link + lead. The
 *  open-link default is a per-type {websiteUrl} placeholder path the
 *  dashboard edits (or the client URL resolves) — never a guessed
 *  absolute domain for somebody else's business. */
const DEFAULTS: Record<PresetBusinessType, Omit<PresetLine, "enabled" | "order">[]> = {
  ecommerce: [
    line("products", "Show me products", "পণ্য দেখান", "box"),
    line("offers", "Today's offers", "আজকের অফার", "tag", "send-query", "What offers are running?", "কোন অফার চলছে?"),
    line("delivery", "Delivery charges", "ডেলিভারি চার্জ", "truck", "send-query", "Delivery charges", "ডেলিভারি চার্জ কত?"),
    line("track-order", "Track my order", "অর্ডার ট্র্যাক করুন", "search"),
    line("visit-shop", "Visit the shop", "শপ দেখুন", "link", "open-link",
      "Open the shop website", "শপের ওয়েবসাইট খুলুন", "{websiteUrl}/shop"),
    line("support", "Talk to support", "সাপোর্টে কথা বলুন", "chat"),
    line("callback", "Request a callback", "কলব্যাক চাই", "phone", "lead",
      "Please call me back about an order", "অর্ডার সম্পর্কে আমাকে কল করুন"),
  ],
  informative: [
    line("services", "What services do you offer?", "কী কী সেবা দেন?", "star"),
    line("pricing", "Pricing", "মূল্য জানতে চাই", "wallet", "send-query", "What is the pricing?", "মূল্য কত?"),
    line("how-it-works", "How does it work?", "কীভাবে কাজ করে?", "help"),
    line("visit-website", "Visit our website", "ওয়েবসাইট দেখুন", "link", "open-link",
      "Open our website", "আমাদের ওয়েবসাইট খুলুন", "{websiteUrl}/services"),
    line("contact", "How can I contact you?", "যোগাযোগের উপায়", "pin"),
    line("consultation", "Book a consultation", "পরামর্শের জন্য বুক করুন", "calendar", "lead",
      "I want to book a consultation", "আমি পরামর্শের জন্য বুক করতে চাই"),
  ],
  school: [
    line("admission", "Admission information", "ভর্তির তথ্য", "book", "send-query",
      "Tell me about admission", "ভর্তি সম্পর্কে জানতে চাই"),
    line("fees", "Fees", "বেতন ও ফি", "wallet", "send-query", "What are the fees?", "বেতন ও ফি কত?"),
    line("notices", "Latest notices", "সর্বশেষ নোটিশ", "bell", "send-query",
      "What are the latest notices?", "সর্বশেষ নোটিশ কী?"),
    line("classes", "Classes", "ক্লাসসমূহ", "calendar", "send-query",
      "Which classes are available?", "কোন কোন ক্লাস আছে?"),
    line("contact", "Contact the school", "স্কুলে যোগাযোগ", "pin", "send-query",
      "How can I contact the school?", "স্কুলে যোগাযোগের উপায় কী?"),
    line("visit-website", "School website", "স্কুলের ওয়েবসাইট", "link", "open-link",
      "Open the school website", "স্কুলের ওয়েবসাইট খুলুন", "{websiteUrl}/admission"),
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
    line("resident-login", "Resident login", "বাসিন্দা লগইন", "link", "open-link",
      "Open the resident login page", "বাসিন্দা লগইন পেজ খুলুন", "{websiteUrl}/login"),
    line("manager", "Contact the manager", "ম্যানেজারের সাথে যোগাযোগ", "phone", "lead",
      "Please ask the manager to contact me", "ম্যানেজারকে আমার সাথে যোগাযোগ করতে বলুন"),
  ],
  webcraft: [
    line("products", "What products do you offer?", "কী কী পণ্য আছে?", "star", "send-query",
      "What products and services does WebCraft offer?", "WebCraft-এর কী কী পণ্য ও সেবা আছে?"),
    line("pricing", "Pricing & packages", "মূল্য ও প্যাকেজ", "wallet", "send-query",
      "What is the pricing of your packages?", "আপনাদের প্যাকেজের মূল্য কত?"),
    line("chatbot-demo", "Chatbot demo", "চ্যাটবট ডেমো", "chat", "open-link",
      "Open the chatbot demo", "চ্যাটবট ডেমো খুলুন", "https://chatbot.webcraft.com.bd"),
    line("school", "School software", "স্কুল সফটওয়্যার", "book", "send-query",
      "Tell me about the school management software and its pricing", "স্কুল ম্যানেজমেন্ট সফটওয়্যার ও এর মূল্য সম্পর্কে বলুন"),
    line("apartment", "Apartment software", "অ্যাপার্টমেন্ট সফটওয়্যার", "home", "send-query",
      "Tell me about Apartment Owner OS and its pricing", "Apartment Owner OS ও এর মূল্য সম্পর্কে বলুন"),
    line("contact", "Contact WebCraft", "যোগাযোগ করুন", "pin", "open-link",
      "Open the WebCraft contact page", "WebCraft-এর যোগাযোগ পেজ খুলুন", "{websiteUrl}/contact"),
    line("callback", "Request a callback", "কলব্যাক চাই", "phone", "lead",
      "Please call me back about WebCraft products", "WebCraft পণ্য সম্পর্কে আমাকে কল করুন"),
  ],
  "real-estate": [
    line("properties", "Show me properties", "প্রপার্টি দেখান", "home", "send-query",
      "Show me available properties", "কোন কোন প্রপার্টি available আছে দেখান"),
    line("areas", "Which areas?", "কোন কোন এলাকায়?", "pin", "send-query",
      "Which areas do you have properties in?", "কোন কোন এলাকায় প্রপার্টি আছে?"),
    line("price", "Property prices", "প্রপার্টির মূল্য", "wallet", "send-query",
      "What are the property prices?", "প্রপার্টির মূল্য কত?"),
    line("book-visit", "Book a visit", "ভিজিট বুক করুন", "calendar", "lead",
      "I want to book a property visit", "আমি প্রপার্টি ভিজিট বুক করতে চাই"),
    line("support", "Talk to support", "সাপোর্টে কথা বলুন", "chat"),
    line("visit-website", "Visit our website", "ওয়েবসাইট দেখুন", "link", "open-link",
      "Open our website", "আমাদের ওয়েবসাইট খুলুন", "{websiteUrl}/properties"),
  ],
  generic: [
    line("help", "How can you help?", "কীভাবে সাহায্য করতে পারেন?", "help"),
    line("services", "Services & pricing", "সেবা ও মূল্য", "star", "send-query",
      "Tell me about your services and pricing", "আপনাদের সেবা ও মূল্য সম্পর্কে বলুন"),
    line("visit-website", "Visit our website", "ওয়েবসাইট দেখুন", "link", "open-link",
      "Open our website", "আমাদের ওয়েবসাইট খুলুন", "{websiteUrl}/"),
    line("contact", "Contact information", "যোগাযোগের তথ্য", "pin", "send-query",
      "How can I contact you?", "যোগাযোগের উপায় কী?"),
    line("callback", "Request a callback", "কলব্যাক চাই", "phone", "lead",
      "Please call me back", "আমাকে কল করুন"),
  ],
};

/** Seeded defaults for a business type (fresh copies, order 10/20/…). */
export function defaultPresetLines(businessType?: unknown): PresetLine[] {
  const type = normaliseBusinessType(businessType);
  return DEFAULTS[type].map((d, i) => ({ ...d, enabled: true, order: (i + 1) * 10 }));
}

export interface PresetBusinessTypeCatalogEntry {
  type: PresetBusinessType; label: string; labelBn: string;
  aliases: string[]; defaults: PresetLine[];
}
/** All per-type sets for the dashboard type picker (Phase 3). */
export function presetBusinessTypeCatalog(): PresetBusinessTypeCatalogEntry[] {
  const meta: Record<PresetBusinessType, { label: string; labelBn: string; aliases: string[] }> = {
    ecommerce: { label: "E-commerce / shop", labelBn: "ই-কমার্স / শপ", aliases: ["shop", "store", "retail"] },
    informative: { label: "Informative / services", labelBn: "তথ্যমূলক / সেবা", aliases: ["platform", "service", "clinic", "restaurant"] },
    school: { label: "School / education", labelBn: "স্কুল / শিক্ষা", aliases: ["college", "madrasa", "academy"] },
    apartment: { label: "Apartment / housing", labelBn: "অ্যাপার্টমেন্ট / আবাসন", aliases: ["housing", "residential", "society"] },
    webcraft: { label: "WebCraft / agency", labelBn: "WebCraft / এজেন্সি", aliases: ["webcraft-agency", "agency", "software-company"] },
    "real-estate": { label: "Real estate / property", labelBn: "রিয়েল এস্টেট / প্রপার্টি", aliases: ["realestate", "property", "properties", "realtor"] },
    generic: { label: "Generic", labelBn: "সাধারণ", aliases: [] },
  };
  return PRESET_BUSINESS_TYPES.map((type) => ({ type, ...meta[type], defaults: defaultPresetLines(type) }));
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

/** URL safety (Phase 3 scheme allowlist): https/http absolute (no
 *  embedded credentials), tel:/mailto:, site-relative "/path", or a
 *  client-URL placeholder template "{websiteUrl}/path". Nothing else —
 *  no javascript:/data:/vbscript:, no protocol-relative "//host",
 *  no backslashes, no spaces, no unknown {placeholder}. */
const PLACEHOLDER_RE = /^\{(websiteUrl|siteUrl|siteBaseUrl|backendBaseUrl|publicApiBase|apiBase|publicApiBaseUrl)\}(\/[^\s\\]*)?$/;
/** Canonicalise an accepted placeholder spelling ({siteUrl} ->
 *  {websiteUrl}, {apiBase} -> {publicApiBase}); other urls unchanged. */
export function canonicalPresetUrl(url: string): string {
  const m = String(url ?? "").trim().match(PLACEHOLDER_RE);
  if (!m) return String(url ?? "").trim();
  return `{${PRESET_URL_PLACEHOLDER_ALIASES[m[1]]}}${m[2] || ""}`;
}
export function validatePresetUrl(raw: unknown, at: string): string {
  const url = String(raw ?? "").trim();
  const bad = (why: string) => invalid(`${at}: ${why}`, "PRESET_LINE_URL_INVALID");
  if (!url) bad("open-link presets need a url.");
  if (/\s|\\/.test(url) || url.length > 500)
    bad("url must be a single address up to 500 characters, with no spaces or backslashes.");
  if (url.startsWith("{")) {
    if (PLACEHOLDER_RE.test(url) && !url.includes("..") && !url.includes("//"))
      return canonicalPresetUrl(url);
    bad("url placeholder must start with {websiteUrl} (alias {siteUrl}), {siteBaseUrl}, {backendBaseUrl} or {publicApiBase} (alias {apiBase}), optionally followed by a /path.");
  }
  if (url.includes("{") || url.includes("}"))
    bad("url placeholders are only allowed at the start, e.g. {websiteUrl}/shop.");
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  if (/^tel:/i.test(url)) {
    if (/^tel:\+?[0-9][0-9-]{5,19}$/i.test(url)) return url;
    bad("tel: url must look like tel:+8801XXXXXXXXX (digits, optional leading +).");
  }
  if (/^mailto:/i.test(url)) {
    if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]{2,}(\?subject=[^\s]*)?$/i.test(url)) return url;
    bad("mailto: url must look like mailto:name@example.com.");
  }
  try {
    const u = new URL(url);
    if (u.protocol === "http:" || u.protocol === "https:") {
      if (u.username || u.password) bad("url must not contain embedded credentials.");
      if (!u.hostname) bad("url must contain a host name.");
      return url;
    }
  } catch (e) { if (e instanceof ClassifiedError) throw e; /* fall through */ }
  return bad("url scheme must be one of https://, http://, tel:, mailto:, a site-relative /path, or a {websiteUrl}-style placeholder. Other schemes are not allowed.");
}

export interface ResolvedPresetUrl {
  /** Final url for the tap (placeholder substituted, or the raw url). */
  url: string | null;
  /** Original template when the stored url carried a placeholder. */
  urlTemplate: string | null;
  placeholder: PresetUrlPlaceholderField | null;
  /** false = placeholder base is not set yet; url degrades to the
   *  site-relative remainder so the chip still works on the site. */
  resolved: boolean;
}
/** Substitute a {clientUrl} placeholder from the client's editable
 *  URLs. Pure — no network. Relative/absolute/tel/mailto pass through. */
export function resolvePresetUrl(url: string | null | undefined, clientUrls?: ClientUrlValues): ResolvedPresetUrl {
  const raw = String(url ?? "").trim();
  if (!raw) return { url: null, urlTemplate: null, placeholder: null, resolved: false };
  const m = raw.match(PLACEHOLDER_RE);
  if (!m) return { url: raw, urlTemplate: null, placeholder: null, resolved: true };
  const field = PRESET_URL_PLACEHOLDER_ALIASES[m[1]];
  const rest = m[2] || "/";
  const aliasValue = field === "websiteUrl" ? clientUrls?.siteUrl
    : field === "publicApiBase" ? clientUrls?.apiBase : undefined;
  const base = String(clientUrls?.[field] || aliasValue || "").trim().replace(/\/+$/, "");
  const urlTemplate = canonicalPresetUrl(raw);
  if (!base) return { url: rest, urlTemplate, placeholder: field, resolved: false };
  return { url: `${base}${rest}`, urlTemplate, placeholder: field, resolved: true };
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
/** Effective type: an explicit connector preset (school/apartment/…)
 *  is the owner's project selection and wins over a stale/wrong stored
 *  businessType; then stored businessType; then the client name/domain
 *  the owner set (e.g. "School Clerk", schoolos.…). */
export function effectiveBusinessType(opts: {
  businessType?: unknown; connectorPreset?: unknown; name?: unknown; domain?: unknown;
}): PresetBusinessType {
  const preset = String(opts.connectorPreset || "").trim().toLowerCase();
  const presetMap: Record<string, PresetBusinessType> = {
    school: "school", apartment: "apartment", webcraft: "webcraft",
    "real-estate": "real-estate", ecommerce: "ecommerce", elite: "ecommerce", "elite-store": "ecommerce",
  };
  if (presetMap[preset]) return presetMap[preset];
  const bt = normaliseBusinessType(opts.businessType);
  if (bt !== "generic") return bt;
  const hint = normaliseBusinessType(`${opts.name || ""} ${opts.domain || ""}`);
  return hint;
}
const sameLines = (a: PresetLine[], b: PresetLine[]) =>
  a.length === b.length && a.every((l, i) => l.id === b[i].id
    && l.labelEn === b[i].labelEn && l.action === b[i].action && l.enabled === b[i].enabled);
/** Stored value wins; unset/invalid falls back to businessType defaults.
 *  Self-heal: a stored set IDENTICAL to another type's seeded defaults
 *  (seeded at create before the type was fixed) is replaced by the
 *  effective type's defaults — customised sets are never touched. */
export function resolvePresetLines(opts: {
  stored?: unknown; storedSource?: string; businessType?: unknown;
}): ResolvedPresetLines {
  const businessType = normaliseBusinessType(opts.businessType);
  const parsed = parseStoredPresetLines(opts.stored);
  if (parsed && parsed.length && !sameLines(parsed, defaultPresetLines(businessType))
    && PRESET_BUSINESS_TYPES.some((t) => t !== businessType && sameLines(parsed, defaultPresetLines(t))))
    return { presetLines: defaultPresetLines(businessType), source: "default", businessType };
  if (parsed) return {
    presetLines: parsed,
    source: opts.storedSource === "platform" ? "platform" : "client",
    businessType,
  };
  return { presetLines: defaultPresetLines(businessType), source: "default", businessType };
}

/* ── Platform defaults PER BUSINESS TYPE (27 Dec 2026 fix) ─────────────
 * Before this, Platform settings held ONE chatbot_preset_lines row that
 * every client without its own row inherited: applying the School
 * recommended set at platform gave school chips to shop/agency widgets,
 * and applying the next type overwrote the first — per-type recommended
 * sets could never coexist. Platform defaults now live per type under
 * chatbot_preset_lines__<type> (chatbot_settings, scope "platform", no
 * migration). Precedence for a client:
 *   1. the client's own saved set (client row / config overlay /
 *      site-master shop value) — explicit [] respected;
 *   2. the platform set saved for the client's effective business type
 *      — explicit [] respected;
 *   3. a legacy global platform row: a recognisable recommended set
 *      (frontend ids school-1…, or a type's seeded defaults) applies
 *      ONLY to that type; an unrecognisable custom set stays a global
 *      fallback for types with no per-type platform set;
 *   4. the seeded businessType defaults. */
export const platformPresetKey = (type: PresetBusinessType): string =>
  `${PRESET_LINES_KEY}__${type}`;
export const PLATFORM_PRESET_KEYS: string[] =
  PRESET_BUSINESS_TYPES.map((t) => platformPresetKey(t));
export function presetTypeOfPlatformKey(key: string): PresetBusinessType | null {
  const m = String(key || "").match(/^chatbot_preset_lines__(.+)$/);
  return m && (PRESET_BUSINESS_TYPES as string[]).includes(m[1])
    ? (m[1] as PresetBusinessType) : null;
}
/** Which business type a saved set recognisably belongs to, or null for
 *  a custom set. Frontend recommended sets carry ids <type>-1, <type>-2…;
 *  backend seeded defaults match exactly. */
export function classifyPresetSet(lines: PresetLine[]): PresetBusinessType | null {
  if (!lines.length) return null;
  const prefix = lines[0].id.match(/^(ecommerce|informative|school|apartment|webcraft|real-estate|generic)-\d+$/)?.[1];
  if (prefix && lines.every((l) => new RegExp(`^${prefix}-\\d+$`).test(l.id)))
    return prefix as PresetBusinessType;
  return PRESET_BUSINESS_TYPES.find((t) => sameLines(lines, defaultPresetLines(t))) ?? null;
}
export function resolvePresetLinesForType(opts: {
  /** Client's own saved value only (never a platform row). */
  clientStored?: unknown;
  /** True when clientStored was explicitly saved for this client (client
   *  row / config overlay / reset): it wins verbatim, even if it equals
   *  another type's seeded defaults. Shop/.env seeds keep the self-heal. */
  clientStoredExplicit?: boolean;
  /** Platform row saved for this client's effective business type. */
  platformTypeStored?: unknown;
  /** Legacy single global platform row (pre per-type). */
  legacyPlatformStored?: unknown;
  businessType?: unknown;
}): ResolvedPresetLines {
  const businessType = normaliseBusinessType(opts.businessType);
  const explicit = parseStoredPresetLines(opts.clientStored);
  if (opts.clientStoredExplicit && explicit !== null)
    return { presetLines: explicit, source: "client", businessType };
  const own = resolvePresetLines({ stored: opts.clientStored, businessType });
  // Own saved set wins — except the self-heal case (a seed identical to
  // another type's defaults, source "default"), which falls through so
  // the platform set for the real type can apply instead.
  if (parseStoredPresetLines(opts.clientStored) !== null && own.source !== "default")
    return own;
  const platformType = parseStoredPresetLines(opts.platformTypeStored);
  if (platformType !== null)
    return { presetLines: platformType, source: "platform", businessType };
  const legacy = parseStoredPresetLines(opts.legacyPlatformStored);
  if (legacy !== null) {
    const legacyType = classifyPresetSet(legacy);
    if (!legacyType || legacyType === businessType)
      return { presetLines: legacy, source: "platform", businessType };
  }
  return { presetLines: defaultPresetLines(businessType), source: "default", businessType };
}

export interface PublicPresetLine extends PresetLine {
  label: string; query: string;
  /** Original {placeholder} template when url was substituted/degraded. */
  urlTemplate?: string | null;
  urlResolved?: boolean;
}
/** Enabled presets for the widget, lang-resolved label/query + both
 *  languages. Placeholder urls resolve against the client's editable
 *  URLs; unresolved ones degrade to the site-relative remainder. */
export function publicPresetLines(lines: PresetLine[], lang: Lang, clientUrls?: ClientUrlValues): PublicPresetLine[] {
  return lines.filter((l) => l.enabled).map((l) => {
    const r = l.action === "open-link" ? resolvePresetUrl(l.url, clientUrls) : null;
    return {
      ...l,
      ...(r ? { url: r.url, urlTemplate: r.urlTemplate, urlResolved: r.resolved } : {}),
      label: lang === "bn" ? l.labelBn : l.labelEn,
      query: lang === "bn" ? l.queryBn : l.queryEn,
    };
  });
}

/* ── Phase 3 preview + tap-test (pure simulation, no side effects) ───── */

export interface PresetTapEffect {
  type: PresetAction;
  /** send-query / lead: the exact message the tap sends. */
  message?: string;
  /** lead: structured chat action sent with the message. */
  chatAction?: { type: "lead"; presetId: string };
  /** open-link: final url the tap opens (placeholder resolved). */
  url?: string | null;
  urlTemplate?: string | null;
  urlResolved?: boolean;
  target?: "_blank";
  effectEn: string; effectBn: string;
}
export interface PresetPreviewLine {
  index: number; id: string | null; valid: boolean;
  line: PresetLine | null;
  label: string | null; query: string | null;
  action: PresetAction | null; enabled: boolean;
  tap: PresetTapEffect | null;
  errors: { code: string; message: string; messageBn: string }[];
  warnings: { code: string; message: string; messageBn: string }[];
}
export interface PresetPreview {
  valid: boolean; lang: Lang; count: number; enabledCount: number;
  lines: PresetPreviewLine[];
  errors: { index: number; code: string; message: string; messageBn: string }[];
  /** Honest simulation boundary: preview/tap-test never sends a chat
   *  message, creates a lead, opens a URL or fetches it (no SSRF). */
  simulated: true;
  sideEffects: { messageSent: false; leadCreated: false; urlOpened: false; networkChecked: false };
}

const tapEffect = (line: PresetLine, lang: Lang, clientUrls?: ClientUrlValues,
  leadCaptureEnabled?: boolean): { tap: PresetTapEffect; warnings: PresetPreviewLine["warnings"] } => {
  const warnings: PresetPreviewLine["warnings"] = [];
  const label = lang === "bn" ? line.labelBn : line.labelEn;
  const query = lang === "bn" ? line.queryBn : line.queryEn;
  if (!line.enabled) warnings.push({ code: "PRESET_DISABLED",
    message: "This preset is disabled — visitors will not see it.",
    messageBn: "এই প্রিসেট বন্ধ আছে — ভিজিটররা এটি দেখতে পাবেন না।" });
  if (line.action === "open-link") {
    const r = resolvePresetUrl(line.url, clientUrls);
    if (r.placeholder && !r.resolved) warnings.push({ code: "PRESET_URL_PLACEHOLDER_UNRESOLVED",
      message: `{${r.placeholder}} is not set for this client yet — the tap falls back to the site-relative path ${r.url}. Set the client URL in the dashboard to open the full address.`,
      messageBn: `এই ক্লায়েন্টের {${r.placeholder}} এখনো সেট করা নেই — ট্যাপে সাইট-আপেক্ষিক পথ ${r.url} খুলবে। পুরো ঠিকানা খুলতে ড্যাশবোর্ডে ক্লায়েন্ট URL সেট করুন।` });
    return { warnings, tap: { type: "open-link", url: r.url, urlTemplate: r.urlTemplate,
      urlResolved: r.resolved, target: "_blank",
      effectEn: `Tap opens ${r.url} in a new tab.`,
      effectBn: `ট্যাপ করলে নতুন ট্যাবে ${r.url} খুলবে।` } };
  }
  if (line.action === "lead") {
    if (leadCaptureEnabled === false) warnings.push({ code: "LEAD_CAPTURE_DISABLED",
      message: "Lead capture is OFF for this client — the tap gets an honest reply and no lead is asked for. Turn lead capture on to use this preset.",
      messageBn: "এই ক্লায়েন্টের লিড সংগ্রহ বন্ধ আছে — ট্যাপে সৎ উত্তর আসবে, লিড চাওয়া হবে না। এই প্রিসেট ব্যবহার করতে লিড সংগ্রহ চালু করুন।" });
    return { warnings, tap: { type: "lead", message: query,
      chatAction: { type: "lead", presetId: line.id },
      effectEn: `Tap sends "${query}" and the bot asks for name + phone/email (optional, never blocks chat; lead source preset:${line.id}).`,
      effectBn: `ট্যাপ করলে "${query}" পাঠানো হবে এবং বট নাম + ফোন/ইমেইল চাইবে (ঐচ্ছিক, চ্যাট আটকায় না; লিডের উৎস preset:${line.id})।` } };
  }
  return { warnings, tap: { type: "send-query", message: query,
    effectEn: `Tap sends "${query}" as the visitor's message (chip: "${label}").`,
    effectBn: `ট্যাপ করলে ভিজিটরের বার্তা হিসেবে "${query}" পাঠানো হবে (চিপ: "${label}")।` } };
};

/**
 * Preview a DRAFT preset set exactly as visitors would tap it, without
 * saving anything. Unlike validatePresetLines (throw-first, for saves),
 * every row is reported: valid rows carry their tap effect, invalid
 * rows carry classified BN/EN errors naming the row.
 */
export function previewPresetLines(input: unknown, opts: {
  lang?: Lang; clientUrls?: ClientUrlValues; leadCaptureEnabled?: boolean;
} = {}): PresetPreview {
  const lang: Lang = opts.lang === "bn" ? "bn" : "en";
  let raw: unknown = input;
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { raw = null; } }
  if (raw && typeof raw === "object" && !Array.isArray(raw) && Array.isArray((raw as any).presetLines))
    raw = (raw as any).presetLines;
  const arr: any[] = Array.isArray(raw) ? raw : [];
  const errors: PresetPreview["errors"] = [];
  if (!Array.isArray(raw)) errors.push({ index: -1, code: "PRESET_LINES_INVALID",
    message: "Preset lines must be an array (use [] for no presets).",
    messageBn: "প্রিসেট লাইন অ্যারে হতে হবে (প্রিসেট না চাইলে [] দিন)।" });
  if (arr.length > PRESET_LINES_MAX) errors.push({ index: -1, code: "PRESET_LINES_TOO_MANY",
    message: `At most ${PRESET_LINES_MAX} preset lines per client (got ${arr.length}).`,
    messageBn: `প্রতি ক্লায়েন্টে সর্বোচ্চ ${PRESET_LINES_MAX}টি প্রিসেট লাইন রাখা যাবে।` });
  const seen = new Map<string, number>();
  const lines: PresetPreviewLine[] = arr.map((item, index) => {
    const rowErrors: PresetPreviewLine["errors"] = [];
    let line: PresetLine | null = null;
    try { [line] = validatePresetLines([item]); }
    catch (e: any) {
      rowErrors.push({ code: e?.code || "PRESET_LINES_INVALID",
        message: String(e?.message || e).replace(/^Preset line 1/, `Preset line ${index + 1}`),
        messageBn: e?.messageBn || "প্রিসেট লাইনটি ঠিক নেই।" });
    }
    if (line) {
      const first = seen.get(line.id);
      if (first !== undefined) rowErrors.push({ code: "PRESET_LINE_DUPLICATE_ID",
        message: `Preset line ${index + 1}: duplicate preset id "${line.id}" (already used by line ${first + 1}).`,
        messageBn: `দুটি প্রিসেট লাইনের আইডি একই ("${line.id}") — প্রতিটির আইডি আলাদা হতে হবে।` });
      else seen.set(line.id, index);
    }
    for (const e of rowErrors) errors.push({ index, ...e });
    if (!line || rowErrors.length) return { index, id: line?.id ?? (typeof item?.id === "string" ? item.id : null),
      valid: false, line, label: null, query: null, action: line?.action ?? null,
      enabled: line?.enabled ?? item?.enabled !== false, tap: null, errors: rowErrors, warnings: [] };
    const { tap, warnings } = tapEffect(line, lang, opts.clientUrls, opts.leadCaptureEnabled);
    return { index, id: line.id, valid: true, line,
      label: lang === "bn" ? line.labelBn : line.labelEn,
      query: lang === "bn" ? line.queryBn : line.queryEn,
      action: line.action, enabled: line.enabled, tap, errors: [], warnings };
  });
  return { valid: errors.length === 0, lang, count: lines.length,
    enabledCount: lines.filter((l) => l.valid && l.enabled).length,
    lines, errors, simulated: true,
    sideEffects: { messageSent: false, leadCreated: false, urlOpened: false, networkChecked: false } };
}
