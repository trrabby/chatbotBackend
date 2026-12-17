import { ShopProduct } from "../ShopConnector/shopconnector.types";
/**
 * V3 back-in-stock matching — pure and testable, documented for a future
 * cron: a subscription is ready to notify when its product is back in stock
 * (stock > 0) and the customer has not already been notified / marked ready.
 */
export interface StockSubscriptionLike { notified?: boolean; readyToNotify?: boolean }
export function shouldNotify(sub: StockSubscriptionLike, product: Pick<ShopProduct, "stock"> | null | undefined): boolean {
  if (!product) return false;
  if (sub.notified || sub.readyToNotify) return false;
  return product.stock !== undefined && product.stock > 0;
}
export function isValidContact(contact: string): boolean {
  const c = (contact || "").trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) return true; // email
  return /^\+?\d[\d\s-]{8,16}\d$/.test(c); // phone
}
export function parseContact(text: string): string | undefined {
  const email = text.match(/[^\s@]+@[^\s@]+\.[^\s@]+/);
  if (email) return email[0];
  const phone = text.match(/\+?\d[\d\s-]{8,16}\d/);
  return phone ? phone[0].replace(/[^\d+]/g, "") : undefined;
}
