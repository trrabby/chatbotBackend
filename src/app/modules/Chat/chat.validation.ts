import { z } from "zod";
export const sendMessageSchema = z.object({
  sessionId: z.string().optional(), visitorId: z.string().optional(),
  message: z.string().min(1).max(2000),
  area: z.enum(["inside", "outside"]).optional(),
  subtotal: z.number().nonnegative().optional(),
  // V2 verified order tracking: a shop user JWT forwarded by the widget,
  // OR a phone number to verify against the order. Never order-number-only.
  shopJwt: z.string().max(4000).optional(),
  phone: z.string().max(32).optional(),
  orderNumber: z.string().max(64).optional(),
  language: z.enum(["bn", "en"]).optional(),
  // V4: channel the message arrived on (website widget vs Messenger).
  channel: z.enum(["web", "messenger"]).optional(),
  // Page the widget is embedded on (lead-summary source page; the
  // server strips query/hash before storing/forwarding it).
  pageUrl: z.string().max(500).optional(),
  // V4: structured actions from widget buttons (product-card "Add to cart",
  // coupon apply) — the message text still carries a human-readable label.
  // V4.5: built-in suggestion chips / menu items also send a ROUTE action
  // (track_shipment, track_order, offers, shipping, gift, support, browse,
  // menu, about) so the server routes by identifier, not by display label —
  // the label text alone misrouted before ("Track my shipment" was treated
  // as a product name). Free-typed text sends no action; the server still
  // routes it by phrase matching, so old widgets keep working.
  action: z.object({
    // V4.6: "product_details" — sent when a product card is tapped in the
    // widget; carries the tapped product's id so the server answers its
    // details and remembers it as the session's last-viewed product.
    // V5.2: "see_more" — the widget's "See more" button under a product
    // listing; the server answers with the NEXT page of the same list.
    type: z.enum(["add_to_cart", "apply_coupon", "product_details", "see_more", "track_shipment", "track_order", "offers", "shipping", "gift", "support", "browse", "menu", "about", "lead"]),
    productId: z.string().max(128).optional(),
    variantId: z.number().int().positive().optional(),
    quantity: z.number().int().min(1).max(99).optional(),
    code: z.string().max(64).optional(),
    // Orbit/preset round: preset-line id when action.type === "lead".
    presetId: z.string().max(64).optional(),
  }).optional(),
  // V5.2: WhatsApp-style quoted reply — the customer is replying TO one
  // specific earlier message (theirs or the bot's). The server injects
  // the quote into the AI's context for this turn, resolves the product
  // context from it when it names a shown product, and stores it in the
  // user message's metadata. Content is re-truncated + sanitised in the
  // service; the schema cap is just the outer bound.
  replyTo: z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().min(1).max(600),
    /* Swiped product/package card: entity context so the bot knows
       exactly which line/card the follow-up is about. */
    entity: z.object({
      type: z.string().max(40).optional(),
      id: z.union([z.string().max(120), z.number()]).optional(),
      slug: z.string().max(160).optional(),
      productSlug: z.string().max(160).optional(),
      name: z.string().max(200).optional(),
      nameBn: z.string().max(200).optional(),
      price: z.number().nonnegative().max(1e9).nullable().optional(),
      planType: z.string().max(60).nullable().optional(),
      url: z.string().max(500).optional(),
    }).optional(),
  }).optional(),
});
