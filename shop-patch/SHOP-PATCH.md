# Shop patch — chatbot settings in YOUR shop (optional)

This patch connects the chatbot to your shop's **SiteSettings**, so chatbot
configuration can be managed from the shop admin dashboard *and* from the
chatbot admin page (two editors, one source of truth).

**The chatbot works fully without this patch** — every value then falls
back to the chatbot's own DB overrides and finally its `.env`. Apply the
patch only for the shop(s) where you want dashboard-managed settings.

Files in this folder:

| File | Goes to |
|---|---|
| `setting.registry.chatbot.snippet.ts` | paste into the shop's `src/app/modules/SiteSettings/setting.registry.ts` |
| `setting.chatbot-config.ts` | copy to the shop's `src/app/modules/SiteSettings/setting.chatbot-config.ts` |
| `LICENSE-GATING.md` | instructions only — licence feature keys + frontend gating for the widget (no file to copy) |
| `gift/GIFT-PATCH.md` + `gift/order.gift.snippet.ts` | V4 — backend-only shop patch for PAID gift mode: order create + guest checkout accept gift fields, the shop server adds the wrap fee from its SiteSettings as a proper order/invoice line. Apply it, then set `SHOP_GIFT_ORDER_ENABLED=true` in the chatbot .env |

## Step 1 — registry snippet (dashboard settings)

Open `src/app/modules/SiteSettings/setting.registry.ts`:

1. Add the **STEP A** group object from the snippet to the `SETTING_GROUPS`
   array: `{ key: "chatbot", label: "Chatbot", icon: "MessageSquare" }`.
2. Add the **STEP B** defs from the snippet to the `SETTING_DEFS` array.

That's it — the shop admin dashboard Settings page renders a new
**Chatbot** section automatically (the form is registry-driven; no
migration, no frontend change). Public keys (`chatbot_show`,
`chatbot_backend_url`, `chatbot_title`, `chatbot_greeting`,
`chatbot_primary_color`, `chatbot_default_language`) are then served by
the shop's existing public `GET /site-settings`. The AI / web-search keys
are **not** public; the two API keys use registry type `secret`
(encrypted at rest, masked in the admin form — and the registry itself
refuses to boot if a secret is ever marked public).

> Prefer the AI provider/model visible (not masked) in the dashboard?
> Change `chatbot_ai_provider` / `chatbot_ai_model` in the snippet from
> type `"secret"` to `"string"` / `"select"` — just never add `...P`
> (public) to any of the six server-only keys. The chatbot fetches all six
> through the endpoint in Step 2 either way.

## Step 2 — server-to-server config endpoint

1. Copy `setting.chatbot-config.ts` into
   `src/app/modules/SiteSettings/` (next to `setting.route.ts`).
2. In `src/app/modules/SiteSettings/setting.route.ts`, add the import and
   the route **before** the `router.delete("/admin/:key", ...)` line (and
   before any other route that could swallow the path):

   ```diff
    import { SiteSettingsController } from "./setting.controller";
   +import { getChatbotConfig } from "./setting.chatbot-config";
    ...
    // mount at /site-settings
    router.get("/", SiteSettingsController.getPublic);
   +// V3.2 chatbot: server-to-server config (shared-secret header, NOT user JWT)
   +router.get("/chatbot-config", getChatbotConfig);
    router.get("/admin", admin, SiteSettingsController.getAdminForm);
   ```

   The full route is `GET /site-settings/chatbot-config` (the router is
   mounted at `/site-settings` in `src/app/routes/index.ts`).

## Step 3 — shared secret (both .env files)

Generate one long random value, e.g.:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put the **same** value in both places:

```bash
# shop backend .env
CHATBOT_CONFIG_SECRET=<the value>

# chatbot-api .env
SHOP_CONFIG_SECRET=<the same value>
```

If `CHATBOT_CONFIG_SECRET` is unset in the shop, the endpoint answers 404
(disabled). If `SHOP_CONFIG_SECRET` is unset in the chatbot, the chatbot
simply never calls it and uses DB/.env values for the secret keys.

## Step 4 — restart and verify

Restart the shop backend, then:

```bash
# without the header -> 403 (or 404 while the secret is unset)
curl -i http://localhost:5100/api/site-settings/chatbot-config

# with the header -> 200 with all chatbot_* keys (values decrypted)
curl -H "x-chatbot-config-secret: <the value>" \
  http://localhost:5100/api/site-settings/chatbot-config
```

Then set a title in the shop dashboard (Settings → Chatbot) and watch it
appear in the widget / `GET <chatbot>/api/config` within ~60 seconds
(the chatbot caches resolved settings; see `SETTINGS_CACHE_TTL_MS`).

## How the chatbot admin page writes back

When a shop ADMIN / SUPER_ADMIN opens the chatbot admin page and pastes
their shop access token (the `shopJwt` the storefront layout already
passes to the widget), the chatbot verifies it against the shop's
`GET /auth/me` and saves edits with the shop's own settings API —
`PATCH /site-settings/admin`, multipart/form-data with a `data` field
containing `{"values": { ... }}` — exactly the format the shop's
controller and frontend service use. No extra shop change is needed for
write-through beyond the shop's existing admin settings API.
