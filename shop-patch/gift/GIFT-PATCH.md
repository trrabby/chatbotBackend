# Shop patch — PAID gift mode (backend only)

This patch adds **gift mode** to the shop backend: a customer ordering
through the chatbot (or any client) can ask for the order to be gift
wrapped, with a personal message, a named recipient, and the price hidden
on the package.

## The one rule that matters

**Gift wrap is a real, managed charge. It is never free, and it is never
"notes-only".**

- The fee is **not** taken from the request. Any fee-like field a client
  sends is ignored — there is deliberately no `giftWrapFee` field in the
  request schemas below.
- The **server** reads the fee from its own SiteSettings keys
  `chatbot_gift_wrap_standard_fee` / `chatbot_gift_wrap_premium_fee`
  (registry definitions are in
  `../setting.registry.chatbot.snippet.ts`, STEP B — defaults
  100 / 250 BDT).
- The resolved fee is stored on the order, included in the order total,
  and shown on the invoice as its own line:
  **`Gift wrapping (Premium)`** (or `(Standard)`).
- Putting the request in the order `notes` field instead is **not** an
  acceptable substitute: notes are not priced, not totalled, and not
  shown as an invoice line. If this patch is not applied, the chatbot
  does not pretend otherwise — see "Chatbot side" at the bottom.

**No shop frontend changes are needed.** Both order endpoints already
accept multipart/form-data with a `data` JSON field, and everything below
is validation + service + schema on the backend. The storefront checkout
simply never sends the gift fields, so its behaviour is unchanged.

Files in this folder:

| File | Goes to |
|---|---|
| `GIFT-PATCH.md` | instructions only (this file) |
| `order.gift.snippet.ts` | snippets to paste into the shop backend files named below |

## Where the fields are accepted

Both order-creation endpoints accept the same four **optional** fields,
inside the existing multipart `data` JSON:

| Endpoint | Who | Validation file |
|---|---|---|
| `POST /orders/createOrder` | logged-in customer | `src/app/modules/Order/order.validation.ts` → `orderValidation.createOrder` |
| `POST /guest-checkout/place` | guest | `src/app/modules/GuestCheckOut/checkout.validation.ts` → `guestCheckoutSchema` |

| Field | Type | Meaning |
|---|---|---|
| `giftWrap` | `"standard"` \| `"premium"` | Wrap tier. Absent = no gift wrap, no fee. |
| `giftMessage` | string, ≤ 300 chars | Personal message printed on the gift card. |
| `giftRecipientName` | string, ≤ 120 chars | Who the gift is for (package / card). |
| `giftHidePrice` | boolean | Hide prices on the package / packing slip. |

Example `data` JSON (logged-in order):

```json
{
  "shippingAddressId": 12,
  "giftWrap": "premium",
  "giftMessage": "Happy birthday, Apu!",
  "giftRecipientName": "Fatima",
  "giftHidePrice": true
}
```

## Step 1 — settings keys (fees live in SiteSettings)

Apply the gift defs from `../setting.registry.chatbot.snippet.ts`
(STEP B, V4 block) to the shop's
`src/app/modules/SiteSettings/setting.registry.ts`:

```ts
d("chatbot", "chatbot_gift_wrap_standard_fee", "number", 100, "Gift wrap fee — standard (BDT)", { ...P }),
d("chatbot", "chatbot_gift_wrap_premium_fee", "number", 250, "Gift wrap fee — premium (BDT)", { ...P }),
```

They are type `number` and **public on purpose**: a fee is a price, not a
secret — the chatbot quotes it to the customer before ordering, exactly
like a shipping fee. The shop owner edits the fees in the dashboard
(Settings → Chatbot); no code change, no migration. If a fee is somehow
unset/invalid, the resolver falls back to the registry default
(100 / 250) — it never falls back to 0, because gift wrap is never free.

## Step 2 — Prisma schema (dedicated Order columns)

Add five columns to the `Order` model in `prisma/schema.prisma`
(snippet in `order.gift.snippet.ts` §1):

```prisma
model Order {
  // … existing fields …
  subtotal          Decimal     @db.Decimal(12, 2)
  shippingFee       Decimal     @default(0) @db.Decimal(12, 2)
  // ── V4 gift mode (paid, server-priced) ──
  giftWrapTier      String?                    // "standard" | "premium" | null
  giftWrapFee       Decimal     @default(0) @db.Decimal(12, 2)
  giftMessage       String?     @db.VarChar(300)
  giftRecipientName String?     @db.VarChar(120)
  giftHidePrice     Boolean     @default(false)
}
```

Dedicated columns (not a JSON blob, not `notes`) so the fee can be
totalled, reported, refunded and printed reliably. Then:

```bash
npx prisma migrate dev --name order_gift_wrap
```

Notes for multi-vendor shops: an order group is split into one `Order`
per vendor, but gift wrap is a property of the **whole parcel/order**, so
charge it **once** — put the full fee on the first sub-order only (see
Step 4) and leave `giftWrapFee = 0` on the others, otherwise the group
total would count it once per vendor.

## Step 3 — zod validation (both order schemas)

Add the same four optional fields to **both** schemas (snippet in
`order.gift.snippet.ts` §2):

In `src/app/modules/Order/order.validation.ts`, inside
`createOrder`'s `body` object (next to `notes`):

```ts
giftWrap: z.enum(["standard", "premium"]).optional(),
giftMessage: z.string().max(300, "Gift message cannot exceed 300 characters").optional(),
giftRecipientName: z.string().max(120).optional(),
giftHidePrice: z.boolean().optional(),
// NOTE: no giftWrapFee field — a client-sent fee is never accepted.
```

In `src/app/modules/GuestCheckOut/checkout.validation.ts`, inside
`guestCheckoutSchema`'s `body` object (next to `notes`): the identical
four lines.

Because both endpoints validate with `validateRequestFormdata(...)`,
undeclared fields are stripped by zod anyway — but declaring *no* fee
field is the point: even a hand-crafted request cannot name its price.

## Step 4 — service: resolve the fee server-side, add it to the total

In both order services — `src/app/modules/Order/order.service.ts`
(`createOrder`) and `src/app/modules/GuestCheckOut/checkout.services.ts`
(guest place-order) — resolve the fee from settings and include it in
the total (snippet in `order.gift.snippet.ts` §3–§4):

```ts
import { resolveGiftWrapFee } from "./order.gift"; // or a shared util

// After items/shipping/discount are known, BEFORE creating the order:
const { tier: giftWrapTier, fee: giftWrapFee } =
  await resolveGiftWrapFee(payload.giftWrap);

// Existing total was: subtotal - discount + shippingFee
const grandTotal = Math.max(0, subtotal - discount + shippingFee + giftWrapFee);
```

`resolveGiftWrapFee` reads the shop's own settings the same way shipping
fees already do — `SiteSettingsService.getMany([...], { bypassCache: true })`
(the pattern used by `src/app/utils/ResolveShippingFee.ts`) — so a fee
change in the dashboard applies to the very next order:

- `giftWrap` absent → `{ tier: null, fee: 0 }` (ordinary order, unchanged).
- `"standard"` → fee = `chatbot_gift_wrap_standard_fee`.
- `"premium"` → fee = `chatbot_gift_wrap_premium_fee`.
- Unset / non-numeric / negative setting → registry default (100 / 250),
  never 0 while a tier was requested.

Then persist on the `Order` create (and mirror the fee into the
`OrderGroup` total so the group total stays the sum of its sub-orders —
the payment-allocation invariant the existing code maintains):

```ts
data: {
  // … existing fields …
  subtotal,
  discount,
  shippingFee,
  giftWrapTier,                                  // null for ordinary orders
  giftWrapFee,                                   // 0 for ordinary orders
  giftMessage: payload.giftMessage ?? null,
  giftRecipientName: payload.giftRecipientName ?? null,
  giftHidePrice: payload.giftHidePrice ?? false,
  total: grandTotal,                             // includes giftWrapFee
}
```

Multi-vendor split: apply the block above only to the **first**
sub-order created for the group; the remaining sub-orders keep
`giftWrapFee: 0` and their existing total formula. The group total then
includes the fee exactly once.

## Step 5 — invoice / totals

- Wherever an order total is broken down (invoice, order detail API,
  admin order view, packing slip), show the fee as its own line when
  `giftWrapFee > 0`:

  ```
  Subtotal                    1,850
  Shipping                      130
  Gift wrapping (Premium)       250
  Discount                        0
  ─────────────────────────────────
  Total                       2,230
  ```

  Label: `Gift wrapping (Standard)` or `Gift wrapping (Premium)`,
  from `giftWrapTier`.
- Print `giftMessage` and `giftRecipientName` on the gift card / packing
  slip for gift orders.
- When `giftHidePrice` is true, the packing slip / package documents
  must **omit item prices and totals** (the recipient sees the gift, not
  the bill). The invoice sent to the *buyer* still shows everything,
  including the gift-wrap line.
- Refunds: the gift-wrap fee follows the same refund handling as the
  shipping fee for that order — it is a stored column, so no special
  casing beyond including it where shipping fees are included.

## Chatbot side — when the chatbot may use this

The chatbot only sends the four gift fields when
**`SHOP_GIFT_ORDER_ENABLED=true`** in the **chatbot's** `.env`.

- Set it to `true` **only after this patch is live** on that shop
  (registry keys + migration + validation + service).
- While it is `false` (the default), the chatbot still runs the gift
  conversation — recipient, occasion, budget, product suggestions, and
  the fee **quoted from the shop's public settings** — but it does
  **not** place a gift order and does not claim the wrap was arranged;
  it explains that gift ordering is not enabled for this shop yet and
  offers to save the customer's details as a lead instead.
- The chatbot never sends a fee. If the shop returns an order whose
  total does not include the quoted fee, treat that as "patch not
  applied" and report it — do not silently accept a notes-only order.

## Verify

- [ ] Dashboard Settings → Chatbot shows both fee fields; change the
      premium fee, place a gift order, confirm the **new** fee is charged.
- [ ] Logged-in gift order: `POST /orders/createOrder` with
      `"giftWrap": "premium"` → order row has `giftWrapTier="premium"`,
      `giftWrapFee` = the settings value, and `total` = previous formula
      **+ fee**.
- [ ] Guest gift order: same check via `POST /guest-checkout/place`.
- [ ] Hand-crafted request adding `"giftWrapFee": 1` → ignored; the
      settings fee is charged.
- [ ] Order without `giftWrap` → `giftWrapTier=null`, `giftWrapFee=0`,
      total unchanged from before the patch.
- [ ] Invoice / order detail shows the `Gift wrapping (…)` line;
      `giftHidePrice=true` packing slip shows no prices.
- [ ] Multi-vendor cart gift order → fee appears exactly **once** in the
      group total.
