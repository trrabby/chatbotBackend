# Widget installation (V5.5 — embed, do NOT copy ChatWidget.tsx)

The chatbot serves the widget itself. Copying `ChatWidget.tsx` into the shop
is the old way and causes stale-widget drift — do not do it.

1. Copy `store-integration/ChatbotEmbed.tsx` (about 30 lines) into the shop
   frontend, e.g. `src/components/chatbot/ChatbotEmbed.tsx`.
2. Frontend env (public embed values, not secrets):
   ```
   NEXT_PUBLIC_CHATBOT_API_URL=https://<chatbot-host>/api
   NEXT_PUBLIC_CHATBOT_KEY=<clientKey from the chatbot developer console>
   ```
   Note: `NEXT_PUBLIC_*` values bake in at build time — rebuild/redeploy the
   frontend after changing them, or the widget will not appear in production.
3. Render `<ChatbotEmbed ... />` only in the public storefront layout (not
   checkout), passing `clientKey`, `apiUrl`, `shopJwt` (from the server
   layout's `getAccessToken()`), and public settings props when available.
4. Licence behaviour: the widget asks `GET /api/license/public-config`.
   Locked (FULL_LOCK) or maintenance shows a centred notice modal with
   "Please contact website service provider WebCraft" (webcraft.com.bd);
   READ_ONLY shows the panel with sending disabled; NOTICE_ONLY keeps chat
   working with a persistent notice. `chatbot_show=false` renders nothing.

The widget never calls shop APIs and never touches the shop database.
