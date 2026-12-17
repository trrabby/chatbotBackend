# Shop patch — licence gating for the chatbot (V3.3 addition)

The integration plan requires the chatbot to be a **licensable feature** of
the shop, exactly like cart, coupons, flash sales, returns, wallet, etc.
The chatbot service already enforces this on its side (it checks the
client's licence for the `chatbot` feature key, plus the sub-features
`chatbotImageSearch`, `chatbotReturns`, `chatbotStockAlerts`, before
serving chat). This file covers the **shop side**, which the settings
patch (SHOP-PATCH.md) does not:

## 1. Feature keys — no migration needed

`SiteLicense.features` is a JSON map, and new features need no schema
change — just new keys. Make sure the licence that WebCraft syncs to this
shop (via `POST /internal/license-sync`) can carry these keys:

| Key | Meaning |
|---|---|
| `chatbot` | Master switch — widget renders and chat is served only when true |
| `chatbotImageSearch` | Picture search inside the chat |
| `chatbotReturns` | Return-request creation from chat |
| `chatbotStockAlerts` | Back-in-stock alerts from chat |

Grant/revoke them per shop from WebCraft the same way as any other
feature. If a key is absent, treat it as **off** (fail closed, the same
behaviour as Socket.io / cron gating in the shop's `server.ts`).

## 2. Frontend gating — hide the widget when not licensed

In the shop frontend, the widget is rendered in
`src/app/(public)/layout.tsx` (see the widget's INSTALL.md). Gate that
render with the shop's existing licence system — do not invent a new one:

- Where the licence context is available, use the existing hook from
  `src/components/providers/LicenseProvider.tsx`:

  ```tsx
  const { enabled } = useFeature("chatbot", "Chatbot");
  if (!enabled) return null; // widget simply does not render
  ```

- Or wrap it with the existing component:

  ```tsx
  <FeatureLock feature="chatbot" label="Chatbot" hideContent>
    <ChatWidget clientKey={process.env.NEXT_PUBLIC_CHATBOT_KEY} shopJwt={shopJwt ?? undefined} />
  </FeatureLock>
  ```

  (`hideContent`, not the lock overlay — customers should just not see
  the widget, never a "locked" notice.)

- If the layout renders the widget from a server component without the
  licence context, read the licence the same way the layout already
  obtains it for `LicenseProvider` and skip rendering when
  `features.chatbot` is not true.

## 3. Two switches, both must be on

Licence (`chatbot` feature) is the *commercial* switch — it says this
shop bought the chatbot. The SiteSettings key `chatbot_show` (from
SHOP-PATCH.md) is the *operational* switch — it lets the shop owner hide
the widget temporarily without touching the licence. The widget shows
only when **both** are on. The chatbot API already returns 403 when
`chatbot_show` is false or the licence does not include `chatbot`.

## 4. Checklist

- [ ] WebCraft licence for this shop includes `chatbot: true` (and any
      sub-features sold with it)
- [ ] Widget renders for a licensed shop, disappears when the key is
      removed/expired — no error shown to customers
- [ ] `chatbot_show=false` in shop Settings also hides it
- [ ] Checkout layout (`src/app/(shop)/layout.tsx`) still has NO widget
