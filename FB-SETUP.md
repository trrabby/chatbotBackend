# Facebook Page + Messenger setup (V5.5)

This connects the chatbot to a shop's **Facebook Page** so it can:

- **auto-reply to comments** on Page posts (public reply + a private
  reply inviting the commenter into Messenger), and
- **chat and take orders in Messenger** (private messages to the Page).

WhatsApp is **not** part of this — it is deferred to a later version.

The Facebook channel is **inert until configured**: with the env vars
below unset, the webhook endpoint answers as inert, no Meta API calls
are made, and the rest of the chatbot (website chat) works exactly as
before. Nothing here is hardcoded per shop — every value comes from the
chatbot's `.env`, so the same build serves any Page.

## Prerequisites

- A **Facebook Page** for the shop (a personal profile cannot be used).
  You need admin access to the Page.
- A **Meta app** at <https://developers.facebook.com> (a Meta developer
  account; creating the app is free).
- The chatbot service reachable over public **HTTPS** (Meta webhooks
  require it) — e.g. `https://chat.example.com`.
- A licence that includes the **`chatbotMessenger`** feature (see
  "Licence" below) and the shop setting `chatbot_fb_enabled=true`
  (Settings → Chatbot, from the shop patch) — both are switches for this
  channel, on top of the credentials.

## Step 1 — create the Meta app

1. Go to <https://developers.facebook.com> → **My Apps → Create App**.
2. Choose type **Business** (or **Consumer** if Business is not offered
   for your account — either works for Messenger on your own Page).
3. Name it after the shop (e.g. "ShopName Chatbot"), create it.
4. On the app dashboard, add these products (Add Product → Set up):
   - **Messenger**
   - **Facebook Login**

## Step 2 — generate the Page Access Token

1. In the app → **Messenger → Settings** (Messenger product settings).
2. Under **Access Tokens**, link / select the shop's **Page** and
   generate a **Page Access Token** for it. Copy it — this is
   `FB_PAGE_ACCESS_TOKEN`.
3. Note the Page's numeric ID (Page → About, or the token tool) — this
   is `FB_PAGE_ID`.
4. In **App Settings → Basic**, copy the **App Secret** — this is
   `FB_APP_SECRET` (used to verify webhook signatures; never share it).

## Step 3 — set the chatbot `.env`

```bash
# ---- V4: Facebook Page + Messenger ----
FB_PAGE_ID=<numeric Page id>
FB_PAGE_ACCESS_TOKEN=<Page Access Token from Step 2>
FB_APP_SECRET=<App Secret from Step 2>
# Any long random string YOU invent — you paste the same value into the
# Meta webhook form in Step 4. Generate one with:
#   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
FB_WEBHOOK_VERIFY_TOKEN=<that random value>
# Behaviour switches (defaults shown):
FB_AUTO_REPLY_ENABLED=true        # true = comment replies; false = NO comment replies at all
MESSENGER_ORDER_ENABLED=false     # true = real guest orders; false = lead + phone-confirm fallback
```

Restart the chatbot service after changing `.env`.

## Step 4 — configure the webhook

1. In the app → **Messenger → Settings → Webhooks** (or the app's
   Webhooks product page), add / edit the callback:
   - **Callback URL:** `https://<chatbot-host>/api/facebook/webhook`
     (replace `<chatbot-host>` with the chatbot's public host).
   - **Verify token:** the exact `FB_WEBHOOK_VERIFY_TOKEN` value.
2. Click **Verify and save** — Meta calls the URL with the verify token;
   the chatbot answers the handshake when the token matches.
3. **Subscribe the app to the Page** (same Webhooks section — subscribe
   to the Page) with these fields:
   - `messages` — Messenger private messages
   - `messaging_postbacks` — button / menu taps in Messenger
   - `feed` — Page post events, including **comments**

## Step 5 — permissions + App Review

The app needs these permissions:

| Permission | Used for |
|---|---|
| `pages_manage_engagement` | Replying to comments (public + private replies) |
| `pages_messaging` | Sending / receiving Messenger messages for the Page |
| `pages_read_engagement` | Reading the comments and posts the bot replies to |

While the app is in **Development mode**, everything works only for
people with a role in the app (admins/developers/testers) — enough to
test on your own Page. To serve **real customers**, submit the app for
**App Review** for the three permissions above (Meta asks for a short
screencast showing the bot replying to a comment and chatting in
Messenger, plus how a user starts the conversation). Until review is
approved, non-role users' comments/messages will not reach the bot —
that is Meta's rule, not a chatbot bug.

## Licence requirement

Facebook is a licensable sub-feature, like picture search and returns:

- `chatbotMessenger` must be present in `LICENSE_FEATURES` (or the
  client's features map in `client_configs`) — see
  `shop-patch/LICENSE-GATING.md`.
- The shop setting `chatbot_fb_enabled` must be `true` (operational
  switch; defaults to `false`).
- The master `chatbot` feature / `chatbot_show` rules still apply.

If the licence key is missing, the channel stays off even with perfect
Meta credentials — licence is the commercial switch, credentials are
just plumbing.

## Behaviour

### When unconfigured (inert)

If `FB_PAGE_ID` / `FB_PAGE_ACCESS_TOKEN` / `FB_APP_SECRET` are unset
(or the licence / `chatbot_fb_enabled` switches are off):

- `GET /api/facebook/webhook` still answers Meta's verify handshake
  **only** when a verify token is configured; otherwise it reports the
  channel as inert.
- Incoming events are accepted and ignored — **no Meta API calls are
  made**, no replies are sent, and nothing is stored from them.
- Website chat, admin and every other feature are unaffected.

### Comment auto-reply (`FB_AUTO_REPLY_ENABLED=true`)

When someone comments on a Page post (e.g. "price?", "is this
available?"):

1. The bot posts a short **public reply** under the comment, answered
   from the shop's real data (product price/stock, shipping) — the same
   grounded answers as website chat, never invented.
2. It also sends a **private reply** invitation (the comment's private
   reply opens a Messenger conversation) so the customer can continue
   privately — ask questions, share a phone number, or order — without
   posting personal details in public comments.

With `FB_AUTO_REPLY_ENABLED=false`, comments are not replied to
(Messenger private chat still works if enabled).

### Messenger chat + ordering

- A private message to the Page gets the full chatbot: product search,
  shipping, usefulness, order tracking (with the same verification rules
  — never order data from an order number alone), gift flow, leads.
- **Ordering** (`MESSENGER_ORDER_ENABLED=true`): the customer can build
  an order in the conversation and confirm it; the order is placed
  through the shop's normal APIs like a website-chat order.
- **Honest fallback:** if `MESSENGER_ORDER_ENABLED=false`, **or** the
  shop product/variant cannot be resolved to real shop IDs, the bot
  does **not** fake an order. It saves the customer's details and
  interest as a **lead** and asks for a **phone number** so the shop can
  confirm the order by phone. The customer is told plainly that this is
  what happened.

## Testing

Do these in order, with the app still in Development mode and your own
Facebook account given a role in the app:

- [ ] Webhook: saving the webhook in Step 4 succeeds (verify handshake
      passes). A wrong verify token in Meta's form must fail.
- [ ] Comment: comment "price?" on any post on the Page → a public reply
      appears under your comment, and a private reply arrives in
      Messenger.
- [ ] Messenger chat: message the Page ("Do you deliver outside
      Dhaka?") → the bot answers from shop data.
- [ ] Messenger order: order a real product end-to-end → the order
      appears in the shop. Repeat with `MESSENGER_ORDER_ENABLED=false`
      → no order is placed; a lead is saved and the bot asks for phone
      confirmation instead.
- [ ] Inert check: blank the `FB_*` credentials, restart, message the
      Page → no reply, no errors in the chatbot log, website chat still
      works.

## Privacy note

The bot processes only what this channel needs: the **comment text**
and the sender's **Page-scoped ID (PSID)** for Messenger conversations,
plus anything the customer volunteers in the conversation (e.g. a phone
number for an order or a lead, with the same value-first, optional lead
rules as website chat). It does not read the customer's personal
profile, friend list or timeline. No WhatsApp data is involved —
WhatsApp is deferred to a later version.

## V5.5 truth notes
- Channel is FAIL CLOSED: `FB_PAGE_ID`, `FB_PAGE_ACCESS_TOKEN`, `FB_APP_SECRET`
  and `FB_WEBHOOK_VERIFY_TOKEN` are ALL required; missing any = channel off.
- Comment flow: private Messenger reply is sent FIRST; the public reply only
  claims details were sent when that private reply actually succeeded.
- `chatbot_fb_enabled` (shop Settings → Chatbot, default false) is a real
  master switch for comments + Messenger, on top of the `chatbotMessenger`
  licence feature, master `chatbot` licence, `chatbot_show`, and the
  `chatbotMonthlyMessages` cap (shared with website chat).
- Duplicate Meta webhook deliveries are de-duplicated (comment/message id,
  bounded 24h in-memory store; a restart clears it).
- Failures are visible: server console log + admin `GET /api/facebook/activity`.
- Complaint/refund comments are flagged for human attention, not cheerfully
  auto-replied. Messenger photos go to picture search when licensed.
