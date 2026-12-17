/**
 * V5.3 — a NAMED lookup ("tell me about X", "what is X good for") must only act on a product that is genuinely X.
 * The shop's fuzzy search happily returns *something* for any word (in a live chat "tell me about you" matched a juice
 * supplement), and the old code took results[0] unchecked — a card for the wrong product was attached and became
 * "this product" for the rest of the conversation. A hit now has to share a significant word with the query in its name,
 * brand, category, tags or short description. Non-Latin (e.g. Bangla) queries are accepted as before: a Bangla word is
 * not expected to appear in an English product name.
 */
import { ShopProduct } from "../ShopConnector/shopconnector.types";
const STOP = new Set(["the", "and", "for", "with", "from", "this", "that", "about", "product", "products", "item", "items", "tell", "show", "details", "detail", "information", "info", "price", "prices", "please", "you", "your", "what", "which", "good", "uses", "use", "any", "some", "have", "has", "does"]);
const tokens = (s: string): string[] => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(t => t.length >= 3 && !STOP.has(t));
export function relatesTo(query: string, p: ShopProduct): boolean {
  if (!/[A-Za-z]/.test(query)) return true;
  const q = tokens(query); if (!q.length) return false;
  const hay = tokens([p.name, p.brand, p.category, (p.tags || []).join(" "), p.shortDescription].filter(Boolean).join(" "));
  const hit = (t: string) => hay.some(h => h.startsWith(t) || (t.startsWith(h) && h.length >= 4));
  const matched = q.filter(hit).length;
  return q.length <= 2 ? matched >= 1 : matched / q.length >= 0.5;
}
export const pickRelevant = (query: string, list: ShopProduct[]): ShopProduct | undefined => list.find(p => relatesTo(query, p));
