import { shopConfig } from "../../../config/shop.config";
import { ShippingQuote } from "./shopconnector.types";
export interface ShopSettingsLike { [k: string]: unknown; }
const pick = (s: ShopSettingsLike, ...keys: string[]) => { for (const k of keys) { if (s[k] !== undefined && s[k] !== null && s[k] !== "") return s[k]; } return undefined; };
/** Pure, testable port of the shop's ResolveShippingFee logic. */
export function resolveShippingFee(settings: ShopSettingsLike, area: "inside" | "outside", subtotal = 0): ShippingQuote {
  const fb = shopConfig.shippingFallback;
  const insideFee = Number(pick(settings, "shipping_inside_business_city") ?? fb.inside);
  const outsideFee = Number(pick(settings, "shipping_outside_business_city") ?? fb.outside);
  const freeEnabled = String(pick(settings, "shipping_free_enabled") ?? "true") === "true";
  const freeThreshold = Number(pick(settings, "shipping_free_threshold") ?? fb.freeThreshold);
  const free = freeEnabled && subtotal > 0 && subtotal >= freeThreshold;
  return {
    area, fee: free ? 0 : area === "inside" ? insideFee : outsideFee, freeShipping: free,
    eta: String(pick(settings, area === "inside" ? "shipping_eta_inside_business_city" : "shipping_eta_outside_business_city") ?? (area === "inside" ? "1-2 days" : "3-5 days")),
    codExtra: Number(pick(settings, "shipping_cod_extra_charge") ?? 0),
  };
}
