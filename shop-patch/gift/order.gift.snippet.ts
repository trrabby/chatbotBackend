/**
 * SHOP PATCH — PAID gift mode for the WebCraft shop backend.
 * Companion code for GIFT-PATCH.md (same folder). Backend only — no shop
 * frontend change is needed.
 *
 * Gift wrap is a real, managed charge: never free, never notes-only.
 * The fee is resolved by the SERVER from SiteSettings
 * (chatbot_gift_wrap_standard_fee / chatbot_gift_wrap_premium_fee —
 * registry defs in ../setting.registry.chatbot.snippet.ts, STEP B).
 * A client-sent fee is never accepted: there is deliberately NO
 * giftWrapFee field in the request schemas below.
 *
 * Placement:
 *  1. Prisma columns  → prisma/schema.prisma, model Order (§1), then
 *     `npx prisma migrate dev --name order_gift_wrap`.
 *  2. Zod fields      → BOTH order schemas (§2).
 *  3. Fee resolver    → new file src/app/modules/Order/order.gift.ts (§3)
 *     (or src/app/utils/ if you prefer shared utils — adjust the import).
 *  4. Integration     → both order services (§4, pseudocode — plug-in
 *     points are marked with ★).
 */

// ── §1: PRISMA SCHEMA — add to model Order in prisma/schema.prisma ─────
//
// model Order {
//   // … existing fields (subtotal / shippingFee / discount / tax /
//   // total / notes …) stay exactly as they are …
//
//   // ── V4 gift mode (paid, server-priced) ──
//   giftWrapTier      String?                    // "standard" | "premium" | null
//   giftWrapFee       Decimal     @default(0) @db.Decimal(12, 2)
//   giftMessage       String?     @db.VarChar(300)
//   giftRecipientName String?     @db.VarChar(120)
//   giftHidePrice     Boolean     @default(false)
// }
//
// Dedicated columns (not a JSON blob, not `notes`) so the fee can be
// totalled, reported, refunded and printed as its own invoice line.

// ── §2: ZOD ADDITIONS — the SAME four fields in BOTH schemas ───────────
//
// (a) src/app/modules/Order/order.validation.ts
//     → orderValidation.createOrder, inside body, next to `notes`:
//
//     giftWrap: z.enum(["standard", "premium"]).optional(),
//     giftMessage: z
//       .string()
//       .max(300, "Gift message cannot exceed 300 characters")
//       .optional(),
//     giftRecipientName: z.string().max(120).optional(),
//     giftHidePrice: z.boolean().optional(),
//     // NOTE: no giftWrapFee — a client-sent fee is never accepted.
//
// (b) src/app/modules/GuestCheckOut/checkout.validation.ts
//     → guestCheckoutSchema, inside body, next to `notes`:
//     the identical four fields.
//
// Both endpoints validate the multipart `data` JSON with
// validateRequestFormdata(...), so the fields arrive on req.body exactly
// like the existing fields.

// ── §3: FEE RESOLUTION — src/app/modules/Order/order.gift.ts ───────────

import { SiteSettingsService } from "../SiteSettings/setting.service";

export type GiftWrapTier = "standard" | "premium";

/** Registry defaults from the snippet — used only if a stored fee is
 *  missing/invalid. Never 0: a requested tier always costs something. */
const GIFT_FEE_FALLBACK: Record<GiftWrapTier, number> = {
  standard: 100,
  premium: 250,
};

const toFee = (raw: unknown, fallback: number): number => {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/**
 * Resolve the gift-wrap fee for an order, server-side, from the shop's
 * own SiteSettings — the same getMany(..., { bypassCache: true })
 * pattern src/app/utils/ResolveShippingFee.ts uses, so a dashboard fee
 * change applies to the very next order.
 *
 * @param tier  the validated `giftWrap` field from the request
 *              (undefined/null = ordinary order, no wrap)
 * @returns     tier (null for ordinary orders) + fee in BDT (0 only
 *              when no tier was requested)
 */
export const resolveGiftWrapFee = async (
  tier: GiftWrapTier | null | undefined,
): Promise<{ tier: GiftWrapTier | null; fee: number }> => {
  if (tier !== "standard" && tier !== "premium") {
    return { tier: null, fee: 0 };
  }

  let fee = GIFT_FEE_FALLBACK[tier];
  try {
    const s = await SiteSettingsService.getMany(
      ["chatbot_gift_wrap_standard_fee", "chatbot_gift_wrap_premium_fee"],
      { bypassCache: true },
    );
    fee = toFee(
      tier === "standard"
        ? s.chatbot_gift_wrap_standard_fee
        : s.chatbot_gift_wrap_premium_fee,
      GIFT_FEE_FALLBACK[tier],
    );
  } catch {
    // Settings unavailable → registry default, never free, never a crash.
    fee = GIFT_FEE_FALLBACK[tier];
  }

  return { tier, fee };
};

// ── §4: ORDER-SERVICE INTEGRATION (pseudocode — plug-in points ★) ──────
//
// Apply in BOTH services:
//   - src/app/modules/Order/order.service.ts        → createOrder
//     (per-vendor split: fee goes on the FIRST sub-order only)
//   - src/app/modules/GuestCheckOut/checkout.services.ts → place-order
//     (same split rule)
//
// import { resolveGiftWrapFee } from "./order.gift";
//
// // ★ 1. After items, coupon discount and shippingFee are computed,
// //       BEFORE the OrderGroup / Order creates:
// const { tier: giftWrapTier, fee: giftWrapFee } =
//   await resolveGiftWrapFee(payload.giftWrap);
//
// // ★ 2. Include the fee in every total it belongs to. Existing formula
// //       was:  subtotal - discount + shippingFee
// const grandTotal = Math.max(
//   0,
//   subtotal - discount + shippingFee + giftWrapFee,
// );
// // For the per-vendor split: add giftWrapFee ONLY to the first
// // sub-order's total, and add it once to the OrderGroup total, so the
// // group total stays the exact sum of its sub-order totals.
//
// // ★ 3. Persist on the tx.order.create data (first sub-order; the
// //       other sub-orders keep the defaults giftWrapFee 0 / tier null):
// // data: {
// //   …existing fields…,
// //   subtotal,
// //   discount,
// //   shippingFee,
// //   giftWrapTier,                                   // null normally
// //   giftWrapFee,                                    // 0 normally
// //   giftMessage: payload.giftMessage ?? null,
// //   giftRecipientName: payload.giftRecipientName ?? null,
// //   giftHidePrice: payload.giftHidePrice ?? false,
// //   total: grandTotal,                              // includes the fee
// // }
//
// // ★ 4. Invoice / order detail: when giftWrapFee > 0, render its own
// //       line — `Gift wrapping (Standard|Premium)` — between Shipping
// //       and Discount/Total. When giftHidePrice is true, omit item
// //       prices and totals from the packing slip / package documents
// //       (the buyer's own invoice still shows everything).
