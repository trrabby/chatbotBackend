// V4 feature flags. Everything is config-driven, like the rest of the service.
// V4.3: `shopGiftOrderEnabled` was REMOVED from here — gift ordering is now
// gated by the resolved `chatbot_gift_order_enabled` setting (shop
// Settings → Chatbot > DB override > deprecated SHOP_GIFT_ORDER_ENABLED
// .env fallback > false). See Gift/gift.service.ts currentGiftOrderEnabled()
// and Settings/settings.service.ts. The reviews cache / export limits stay
// tunable via .env.
const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && v !== undefined && v !== "" ? n : d; };
export const v4Config = {
  reviewsCacheTtlHours: num(process.env.REVIEWS_CACHE_TTL_HOURS, 12),
  exportMaxRows: 5000,
};
