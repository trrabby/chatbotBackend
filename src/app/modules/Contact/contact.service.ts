import { Lang, txt } from "../Language/language";
import { ResolvedSettings, SettingsService } from "../Settings/settings.service";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";

/**
 * V4.6 — the shop's REAL human-contact channels.
 *
 * Before V4.6 the "talk to a person" answer was one bare template line
 * ("Please contact our support team for help with this.") — and worse,
 * phrases like "i want to talk to person" never even reached it (they were
 * product-searched). Now the channels are resolved from data the shop
 * already publishes:
 *
 *   1. chatbot-side resolved settings (shop Settings → Chatbot key >
 *      chatbot DB override > .env): chatbot_support_email /
 *      chatbot_support_phone / chatbot_support_whatsapp /
 *      chatbot_support_messenger_url — OPTIONAL overrides, added to the
 *      shop registry snippet in shop-patch/ for shops that want them;
 *   2. the shop's generic PUBLIC branding keys, read live from
 *      GET /site-settings (the reference shop's registry marks all of
 *      these isPublic): contact_email ("Support email"), contact_phone,
 *      contact_phone_2, contact_whatsapp, social_facebook,
 *      support_hours, contact_address.
 *
 * So a standard shop needs NO new configuration for the bot to quote its
 * real email / phone / WhatsApp. Channels with no value anywhere are
 * simply omitted from the reply — never invented.
 *
 * V4.7 ROOT CAUSE + FIX (the "i want to talk to person" incident): in the
 * user's V4.6 live test, "i want to talk to person" was answered with
 * "I don't have a direct phone, email or WhatsApp number saved" — yet
 * minutes later "give me your support email" returned the shop's email
 * and hours. Both messages take the SAME human-intent path; what differed
 * was the fetch underneath. The generic contact keys were read ONLY via
 * ShopConnectorService.settings() — a separate, UNCACHED, no-retry live
 * fetch whose error handling swallows every failure to {} — while the
 * SettingsService resolver (60s cache) only ever kept chatbot_* keys, so
 * it never carried contact_email & friends. A single transient empty
 * response (shop cold start / slow settings endpoint) therefore produced
 * the "no channels" fallback, and a later identical call succeeded.
 * Fix: contact resolution now rides the ONE cached SettingsService fetch
 * (its full public payload, getShopPublicRaw), falls back to ONE live
 * connector fetch only when the cached payload carries no contact keys
 * at all, and caches a resolved NON-EMPTY result for 60s — an empty
 * result is never cached, so a transient failure cannot stick. Every
 * consumer (human intent, AI facts, anywhere) goes through
 * ContactService.getContacts(), so the answer is the same on every path.
 */
export interface SupportContacts {
  email?: string; phone?: string; whatsapp?: string;
  messengerUrl?: string; facebookUrl?: string;
  supportHours?: string; address?: string;
}

const clean = (v: unknown): string | undefined => {
  const s = v === undefined || v === null ? "" : String(v).trim();
  return s ? s : undefined;
};

/** Pure merge: chatbot support overrides win over the shop's generic
 *  public contact keys. Unit-tested in tests/smoke.mjs. */
export const pickContacts = (resolved: Partial<ResolvedSettings> | null | undefined, shopSettings: Record<string, unknown> | null | undefined): SupportContacts => {
  const r = resolved || {};
  const s = shopSettings || {};
  return {
    email: clean(r.supportEmail) || clean(s["contact_email"]),
    phone: clean(r.supportPhone) || clean(s["contact_phone"]) || clean(s["contact_phone_2"]),
    whatsapp: clean(r.supportWhatsapp) || clean(s["contact_whatsapp"]),
    messengerUrl: clean(r.supportMessengerUrl),
    facebookUrl: clean(s["social_facebook"]),
    supportHours: clean(s["support_hours"]),
    address: clean(s["contact_address"]),
  };
};

export const hasAnyContact = (c: SupportContacts): boolean =>
  !!(c.email || c.phone || c.whatsapp || c.messengerUrl || c.facebookUrl);

/** wa.me links need international format: local BD numbers (01…) get the
 *  880 country code; numbers already carrying a country code pass through. */
export const whatsappLink = (number: string): string => {
  const digits = String(number).replace(/\D/g, "");
  if (!digits) return "";
  const intl = digits.startsWith("01") && digits.length === 11 ? `880${digits.slice(1)}` : digits;
  return `https://wa.me/${intl}`;
};

/** The channel lines of the contact reply (no intro — callers/AI add it). Pure. */
export const contactLines = (c: SupportContacts, lang: Lang): string[] => {
  const lines: string[] = [];
  if (c.email) lines.push(`📧 ${txt(lang, "Email", "ইমেইল")}: ${c.email}`);
  if (c.phone) lines.push(`📱 ${txt(lang, "Phone", "ফোন")}: ${c.phone}`);
  if (c.whatsapp) lines.push(`💬 WhatsApp: ${c.whatsapp} (${whatsappLink(c.whatsapp)})`);
  const msg = c.messengerUrl || c.facebookUrl;
  if (msg) lines.push(`💬 ${c.messengerUrl ? "Messenger" : "Facebook"}: ${msg}`);
  if (c.supportHours) lines.push(`🕐 ${txt(lang, "Support hours", "সাপোর্টের সময়")}: ${c.supportHours}`);
  if (c.address) lines.push(`📍 ${txt(lang, "Address", "ঠিকানা")}: ${c.address}`);
  return lines;
};

/** One-line facts string for AI prompts (fix 1: the AI composes the
 *  wording, the channels themselves come verbatim from here). */
export const contactFacts = (c: SupportContacts): string => {
  const bits: string[] = [];
  if (c.email) bits.push(`email ${c.email}`);
  if (c.phone) bits.push(`phone ${c.phone}`);
  if (c.whatsapp) bits.push(`WhatsApp ${c.whatsapp} (link ${whatsappLink(c.whatsapp)})`);
  const msg = c.messengerUrl || c.facebookUrl;
  if (msg) bits.push(`${c.messengerUrl ? "Messenger" : "Facebook page"} ${msg}`);
  if (c.supportHours) bits.push(`support hours ${c.supportHours}`);
  if (c.address) bits.push(`address ${c.address}`);
  return bits.length ? `Customers can reach a person at the shop via: ${bits.join("; ")}.` : "";
};

/** Fallback (no-AI) contact reply: friendly intro + the channels that exist. */
export const formatContactReply = (c: SupportContacts, lang: Lang): string => {
  const lines = contactLines(c, lang);
  const intro = txt(lang,
    "Of course — here's how you can reach a person at the shop directly:",
    "অবশ্যই — শপের কারো সাথে সরাসরি যোগাযোগের মাধ্যমগুলো:");
  return lines.length ? `${intro}\n${lines.join("\n")}` : intro;
};

/** V4.7: one resolution attempt — cached settings payload first, ONE live
 *  connector fetch only when that payload has no contact keys at all. */
export const resolveContactsOnce = async (): Promise<SupportContacts> => {
  const [resolved, rawPublic] = await Promise.all([
    SettingsService.getResolved().catch(() => null),
    SettingsService.getShopPublicRaw().catch(() => ({} as Record<string, unknown>)),
  ]);
  let contacts = pickContacts(resolved, rawPublic);
  if (!hasAnyContact(contacts)) {
    const live = await ShopConnectorService.settings().catch(() => ({} as Record<string, unknown>));
    if (live && Object.keys(live).length) contacts = pickContacts(resolved, { ...(live as Record<string, unknown>), ...rawPublic });
  }
  return contacts;
};

const CONTACTS_CACHE_TTL_MS = 60_000;
let contactsCache: { at: number; value: SupportContacts } | null = null;
export const __clearContactsCache = () => { contactsCache = null; };

export const ContactService = {
  /**
   * THE contact resolution for every consumer (V4.7: unified — see the
   * root-cause note at the top of this file). A resolved non-empty result
   * is cached for 60s (aligned with the settings cache); an empty result
   * is NEVER cached, so the next ask retries instead of repeating a
   * transient failure. Best-effort: failures mean fewer channels, never
   * a crash.
   */
  async getContacts(): Promise<SupportContacts> {
    if (contactsCache && Date.now() - contactsCache.at < CONTACTS_CACHE_TTL_MS) return contactsCache.value;
    const contacts = await resolveContactsOnce().catch(() => ({} as SupportContacts));
    if (hasAnyContact(contacts)) contactsCache = { at: Date.now(), value: contacts };
    return contacts;
  },
};
