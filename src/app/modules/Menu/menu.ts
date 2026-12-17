import { Lang } from "../Language/language";
/**
 * V4 tap-to-shop menu.
 *
 * One menu definition drives every channel: the website widget renders it
 * as tappable buttons, Messenger renders it as quick replies, and each
 * item simply sends its `message` — the exact text a customer could type —
 * so every channel reuses the same intents. The definition is
 * config/settings-driven: CHATBOT_MENU_JSON (.env, a JSON array of
 * {id, labelEn, labelBn, message}) replaces it wholesale per shop, and the
 * chatbot_menu_enabled setting turns it off.
 */
export interface MenuAction { id: string; label: string; message: string }
interface MenuDef { id: string; labelEn: string; labelBn: string; message: string }
export const DEFAULT_MENU: MenuDef[] = [
  { id: "shop_categories", labelEn: "Shop by category", labelBn: "ক্যাটাগরি অনুযায়ী কিনুন", message: "Show me products" },
  { id: "offers", labelEn: "Today's offers", labelBn: "আজকের অফার", message: "What offers are running?" },
  { id: "track_order", labelEn: "Track my order", labelBn: "আমার অর্ডার ট্র্যাক করুন", message: "Track my order" },
  { id: "track_parcel", labelEn: "Track my parcel", labelBn: "পার্সেল ট্র্যাক করুন", message: "Track my parcel" },
  { id: "shipping", labelEn: "Shipping cost", labelBn: "শিপিং খরচ", message: "Shipping cost?" },
  { id: "gift", labelEn: "Send a gift", labelBn: "উপহার পাঠান", message: "I want to send a gift" },
  { id: "support", labelEn: "Talk to support", labelBn: "সাপোর্টে কথা বলুন", message: "Talk to support" },
];
/** Parse a CHATBOT_MENU_JSON override; invalid input → default menu. Pure. */
export function parseMenuJson(raw?: string): MenuDef[] {
  if (!raw) return DEFAULT_MENU;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return DEFAULT_MENU;
    const defs = arr.filter(d => d && typeof d.id === "string" && typeof d.message === "string" && (d.labelEn || d.labelBn))
      .map(d => ({ id: String(d.id), labelEn: String(d.labelEn || d.labelBn), labelBn: String(d.labelBn || d.labelEn), message: String(d.message) }));
    return defs.length ? defs.slice(0, 10) : DEFAULT_MENU;
  } catch { return DEFAULT_MENU; }
}
export function menuFor(lang: Lang, rawJson?: string): MenuAction[] {
  return parseMenuJson(rawJson ?? process.env.CHATBOT_MENU_JSON).map(d => ({ id: d.id, label: lang === "bn" ? d.labelBn : d.labelEn, message: d.message }));
}
