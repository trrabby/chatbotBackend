# Widget installation (embed — do NOT copy ChatWidget.tsx)

The chatbot serves the widget itself (`/embed/widget.js`, widget 6.6.0).
Copying `ChatWidget.tsx` into a shop is the old way and causes stale-widget
drift — do not do it.

Prerequisite (one time, WebCraft/client portal): the client exists, you
have its public clientID, and the website domain is on the client's
allowed-domains list — otherwise the widget is refused
(`DOMAIN_NOT_ALLOWED`) by design.

## Any website (~1 minute)

Paste the canonical one line before `</body>` (same snippet the portal
Install page and Owner Console generate):

```html
<script src="https://<chatbot-backend>/embed/widget.js" data-chatbot-key="<clientID>" data-api-url="https://<chatbot-backend>/api" async></script>
```

Optional attributes: `data-language="bn|en"`, `data-show="false"` (load the
API, mount nothing yet), `data-title`, `data-greeting`,
`data-primary-color`, `data-accent-color`. Colours are optional: without
them the icon/header/footer adopt the per-client/settings theme from
public-config (`theme {primary, accent}`), then the host page theme
(meta theme-color / CSS variables), then the business-type default
(school green/blue, WebCraft plum/pink). Duplicate includes and duplicate mounts still render
exactly one widget. No service worker is registered on the client origin.

## Next.js / React (~3 minutes, no npm package needed)

1. Copy `store-integration/ChatbotEmbed.tsx` (one file) into the site,
   e.g. `src/components/chatbot/ChatbotEmbed.tsx`. (The
   `@webcraft/chatbot-widget` package is private; WebCraft supplies it per
   project when wanted — identical behaviour.)
2. Frontend env (public embed values, not secrets):
   ```
   NEXT_PUBLIC_CHATBOT_API_URL=https://<chatbot-backend>/api
   NEXT_PUBLIC_CHATBOT_KEY=<clientID>
   ```
   `NEXT_PUBLIC_*` bakes in at build time — rebuild/redeploy the frontend
   after changing them, or the widget will not appear in production.
3. Render `<ChatbotEmbed />` once in the public layout (not checkout).
   Optional props: `shopJwt` (logged-in user's JWT from the server layout),
   `show={false}` (loads nothing; toggling back mounts),
   `defaultLanguage="bn"`, `title`, `greeting`, `primaryColor`, `accentColor`.

## Behaviour

- The widget asks `GET /api/license/public-config`. Locked (FULL_LOCK) or
  maintenance shows a centred notice modal with "Please contact website
  service provider WebCraft" (webcraft.com.bd); READ_ONLY shows the panel
  with sending disabled; NOTICE_ONLY keeps chat working with a persistent
  notice. `chatbot_show=false` / `show={false}` renders nothing.
- Composer: Enter sends, Shift+Enter breaks the line. The box grows
  to 5 lines with no scrollbar; past 5 lines it scrolls inside and a
  very thin scrollbar appears. Reply to a message by swiping it right
  (or long-press) — there is no reply button on answers. While the
  panel is open the host page does not scroll (wheel/touch scroll the
  chat only); clicking outside the panel closes it and host scrolling
  is restored exactly as it was.
- Cards, picture search and history restore behave the same on every
  install path: a returning visitor sees their earlier conversation, and
  picture replies render cards/sources/actions like text replies.
- Verify any install live:
  `node packages/chatbot-cli/bin/chatbot.js ping https://<chatbot-backend> --client-key <clientID>`

The widget never calls shop APIs and never touches the shop database.
