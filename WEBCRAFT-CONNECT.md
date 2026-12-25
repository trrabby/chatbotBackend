# How the chatbot connects with WebCraft (V6)

**WebCraft is optional.** This document covers only WebCraft-commanded clients: embedded (chatbot feature inside a product project licence) and standalone (chatbot as its own WebCraft project). Admin-only clients are managed in the Owner Console with no WebCraft connection.
WebCraft provisions clients, pushes licence state, suspends/renews, and
reads reports back. The chatbot never phones home, never invents licence
state. Split of truth (locked): Owner Portal owns create/features/cap/rate/
domain/channels/memory/settings/secret; WebCraft push owns only
status/billing/expiry/policy and never overwrites owner fields.
Every call below is WebCraft → chatbot over HTTPS.

Auth for internal calls: `Authorization: Bearer <licence key>` (raw key and
`x-webcraft-licence-key` header also accepted). Two key forms work:

- **Embedded:** the **parent product project's licence key** (Elite Store /
  SchoolOS / ApartmentOS project). Chatbot is a feature inside that project —
  **no separate chatbot licence key, no separate chatbot project.**
- **Standalone:** that **chatbot project's own licence key** in WebCraft —
  needed for billing/accountability of the separate product.
- **Admin-only:** **no licence key**; Owner Console manages, pushes refused.
- Per-client key is bound at provisioning (`licenceCommander` +
  `webcraftLicenceKey`/`parentLicenceKey`, stored only as SHA-256 hash) or
  pre-bound in Owner Console, and checked for that client only.
- `WEBCRAFT_LICENSE_KEY` env is a **deprecated legacy shared fallback only**
  for unbound legacy clients — leave unset; it never overrides a bound key.

Wrong key = clean **401**; admin-only push = **403**.

## One-time setup in WebCraft

1. Create a **Product Type** for the chatbot (e.g. "Chatbot").
2. Import the catalog: chatbot admin console → client → **Connect** → copy
   **"WebCraft catalog import JSON"** → WebCraft product type → bulk import.
   Keys: `chatbot`, `chatbotImageSearch`, `chatbotShopping`,
   `chatbotReturns`, `chatbotGift`, `chatbotStockAlerts`,
   `chatbotMessenger`, **`whatsappChannel` (NEW in V6)** (all BOOLEAN) and
   `chatbotMonthlyMessages` (**INT** cap, null = unlimited).
   Policy fields (notice, maintenance, lock behaviour…) are **not** catalog
   keys — WebCraft sends them automatically as first-class licence fields.
3. Set the product type sync settings:
   - Backend URL: the chatbot service origin, e.g. `https://chatbot.example.com`
     (port 5400 behind the proxy).
   - Sync endpoint path: `/api/internal/license-sync`
   - Auth strategy: **BEARER_HEADER** (raw key header also accepted).
4. Set the chatbot server env (see README → ENV KEYS): at minimum
   `LICENSE_MODE=enforce`, `DATABASE_URL`, `CHATBOT_ADMIN_KEY`,
   per-client licence key binding (parent/own project; no global key), `PORTAL_SSO_SECRET`,
   `CHANNEL_ENCRYPTION_KEY` / `SETTINGS_ENCRYPTION_KEY`.

## Provision a client (W-01, idempotent)

`POST /api/internal/provision` — safe to retry; identity resolves by
`webcraftProjectId` → `clientKey` → create. Re-calling never creates a
second client and never resets the licence (unless a `licence` payload is
included, which is applied as a normal push).

```bash
curl -X POST https://chatbot.example.com/api/internal/provision \
  -H "Authorization: Bearer <licence key>" -H "Content-Type: application/json" \
  -d '{
    "webcraftProjectId": "<webcraft project id>",
    "shopName": "Bella Boutique",
    "shopApiBaseUrl": "https://api.shop.example.com/api",
    "allowedDomains": ["shop.example.com"],
    "ownerEmail": "owner@shop.example.com",
    "ownerName": "Owner Name",
    "webcraftLicenceKey": "<per-project licence key from WebCraft>"
  }'
```

Response `data`: `{ clientKey, created, webcraftProjectId, shopName,
allowedDomains, licenceApplied, licence, owner, portalPath }`.
`owner.invitePath` (`/portal?invite=<token>`) is returned while the owner is
still invited — send it to the client so they set their portal password;
an already-active owner is left untouched and no token is returned.
`clientKey` is the public embed value the shop puts in
`NEXT_PUBLIC_CHATBOT_KEY`. Add the shop's domain to `allowedDomains` before
going live or the widget is refused on unlisted domains.

Clients are created in the Owner Portal first (domain + licence key
required); a push for an unknown clientID is 404 `CLIENT_NOT_FOUND` unless
legacy `WEBCRAFT_AUTO_PROVISION=true` auto-creates. Explicit provisioning is the
supported path — it sets domains, connector and the owner invite.

## Push the licence (W-02)

`POST /api/internal/license-sync` with the **flat** payload (no
`features`/`tierKey` wrapper; tier selection in WebCraft is a filter only
and never auto-applies features). The body names the client: `clientKey`
in the body (simplest), header `x-chatbot-client-key`, or path
`/api/internal/license-sync/:clientKey`.

```bash
curl -X POST https://chatbot.example.com/api/internal/license-sync \
  -H "Authorization: Bearer <licence key>" -H "Content-Type: application/json" \
  -d '{
    "clientKey": "<clientKey>", "status": "ACTIVE", "planType": "MONTHLY",
    "tier": "PRO", "validUntil": "2027-01-16T23:59:59.000Z",
    "billingStatus": "PAID" 
  }'
```

Success: `{ "synced": true, "syncedAt": "…", "appliedFields": [...],
"ignoredFields": [...] }`. **Suspend / renew = push again.** A push applies
ONLY status/billing/expiry/renewal/suspend/policy — feature flags, cap,
domain and rate in the payload are ignored + reported, never applied;
those are owner-managed in the Owner Portal.

What a push controls:

- Status lifecycle: TRIAL/ACTIVE licensed, **PAST_DUE stays licensed**
  (grace), SUSPENDED/CANCELLED/EXPIRED/past `validUntil` locked (the
  chatbot enforces expiry itself between pushes).
- Feature flags + `chatbotMonthlyMessages` cap (website + Messenger +
  WhatsApp share it).
- Policy: locked/maintenance widget notice (FULL_LOCK centred modal,
  READ_ONLY, NOTICE_ONLY), custom notice title/message, notice language,
  renewal URL, support contact, branding, hidden unlicensed features,
  export-when-locked. Locked copy always says
  **"Please contact website service provider WebCraft"** → webcraft.com.bd.
- Provisional renewal: pushed ACTIVE + provisional flag → widget shows
  "Renewal under review", service stays on; lapse without approval locks.
- A WebCraft-managed client stays locked until its first push arrives
  (`CHATBOT_LOCK_UNTIL_FIRST_SYNC=true`, default).

## Read reports back (W-03)

`GET /api/internal/report/:clientKey` — read-only, no secrets, no message
bodies. Returns: client identity + allowed domains, `health` (database,
break-glass state, last licence sync + sync error), `licence` summary,
`usage` (messages this month vs cap, sessions, messages), `leads`
(total + by status), `conversations` (sessions, messages, unanswered
open), `knowledge` (entries/published/chunks), `channels` +
`channelsLicensed`, active portal users.

Drift check: `GET /api/internal/license-status` with the licence key and
client resolution (header `x-chatbot-client-key`, `?clientKey=`, or
`/license-status/:clientKey`) — what the chatbot currently enforces, to
compare against WebCraft's record. Health: `GET /api/health`
(unauthenticated, includes database check, 503 when the DB is down).

## Portal SSO from a WebCraft-built site

The host site signs a short-lived token for its already-logged-in owner and
redirects to `<chatbot>/portal?sso=<token>`. Wire format:
`base64url(JSON payload) + "." + base64url(HMAC-SHA256(PORTAL_SSO_SECRET,
payloadPart))`, payload `{ clientKey, email, role, name?, nonce, exp }`
(exp in seconds, max 15 minutes ahead, nonce single-use — replay guard).
`PORTAL_SSO_SECRET` must be identical on the chatbot and the host app
server, and never reach a browser. `@webcraft/chatbot-server` provides
`createPortalSsoToken()` / `portalSsoUrl()` so hosts don't hand-roll this.

## Break-glass pause (W-04)

Status has one emergency exception: an operator can pause a
client's chat for at most 24 hours from the technical console (Danger
zone). It is audit-logged, auto-expires, and does **not** change the
licence — WebCraft's next push does not clear it; resume or expiry does.
Commercial suspension belongs to the commander: parent/own WebCraft project push, or Owner Console for admin-only.

## Key rotation

Generate the new key in WebCraft (parent project for embedded, own project
for standalone), re-bind it per client via provisioning/console during the overlap
window, then push. Until updated, pushes still land via WebCraft's
previous-key fallback on 401.

### Does the site need an upgrade?

**Usually no.** An existing WebCraft site that already has Settings →
Chatbot (`chatbot_*` keys in its SiteSettings), the secret-guarded
`GET /site-settings/chatbot-config` endpoint, and the paired secret
(site `CHATBOT_CONFIG_SECRET` = chatbot `SHOP_CONFIG_SECRET`) needs **no
site upgrade** for the chatbot, portal, settings master rule, or licence.
The read-only connection line in portal/admin is expected behaviour for
such a client until a site ADMIN/SUPER_ADMIN login is present — it is not
a sign the site is outdated.

Upgrade the site only if a check below fails:

- [ ] Settings → Chatbot exists and saving there changes the bot within
      ~1 minute (keys present in the site settings registry).
- [ ] `GET /site-settings/chatbot-config` exists and returns the secret
      keys server-to-server with the paired secret (404 = secret unset on
      site, 403 = secret mismatch).
- [ ] The site's `CHATBOT_SETTING_KEYS` list includes every key the
      chatbot reads — especially `chatbot_ai_vision_model`,
      `chatbot_embedding_model`, `chatbot_ai_instructions` (older sites
      listed only the original 12 keys, so those three never reached the
      chatbot).
- [ ] Widget is the served embed (`<ChatbotEmbed />` / script tag), not an
      old copied `ChatWidget.tsx` frozen in the site frontend.
- [ ] Optional: portal SSO button in the site dashboard
      (`PORTAL_SSO_SECRET` paired) and the gift-wrap fee order line, if
      those features are sold to this client.

Portal login is **email + password only** — no clientKey. If the same
email+password exists under more than one client, the portal asks which
business to open after the password is verified. Registered/invited
portal users are listed in admin → client → Portal invite and in the
portal owner's Portal users page (resend / disable / enable).

Admin console login (V7): **Developer/owner (operator)** = username +
password from chatbot server `.env` (`DEV_USERNAME` / `DEV_PASSWORD_HASH`),
full access to every client, licences and system — WebCraft/operator
only; this is the only human console login. `CHATBOT_ADMIN_KEY` is now
documented as the **server service key**: server-to-server header auth
(`x-chatbot-admin-key`) for scripts/integrations, never typed into a
login page (the old admin-key login tab and `/admin/classic` are removed).
Clients never use either — they use the Client Portal (`/portal`).
Static `/admin`, `/portal`, `/setup`, `/` pages are fallbacks until the
separate frontend reaches parity; see `API-CONTRACT.md` + `SCHEMA.md`.

## Licence keys added in V6

**`whatsappChannel` (BOOLEAN) — add it in the WebCraft catalog.**
`chatbotMessenger` already existed; `chatbotMonthlyMessages` must be INT.
Policy fields are never catalog keys.
