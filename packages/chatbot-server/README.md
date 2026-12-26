# @webcraft/chatbot-server

Server SDK for the **WebCraft Chatbot Platform** (Node ≥ 18, zero
dependencies). Property of WebCraft (webcraft.com.bd) — private package (not on the
public npm registry; WebCraft supplies it per project, `dist/` is shipped
in the repo and rebuilt on `npm pack`).

## What it does

- **Config from env** — `chatbotConfigFromEnv()` reads `CHATBOT_BASE_URL`
  (backend origin; or `CHATBOT_API_URL` / `NEXT_PUBLIC_CHATBOT_API_URL`
  ending `/api`), `CHATBOT_FRONTEND_URL` / `FRONTEND_URL` (portal origin),
  `CHATBOT_CLIENT_KEY` (or `NEXT_PUBLIC_CHATBOT_KEY`, the public clientID),
  `CHATBOT_CLIENT_SECRET` (per-client secret, server only),
  `WEBCRAFT_LICENSE_KEY`, `PORTAL_SSO_SECRET`.
- **Client** — `createChatbotClient(config)`: `health()`, `publicConfig()`,
  `sendMessage()`, `history(sessionId)`, plus WebCraft-side
  `provisionClient()`, `pushLicence()`, `licenceStatus()` (drift) and
  `report()`. Public calls send `x-chatbot-client-key` and, when configured,
  `x-chatbot-client-secret` (a verified secret satisfies the domain
  allowlist for server-to-server calls; a wrong/revoked one is 401).
  Internal calls send `Authorization: Bearer <licence key>`; endpoint paths
  are overridable via `config.paths`.
- **Install snippet** — `embedSnippet(config, { language?, show? })` returns
  the canonical one-liner (same as the portal Install page).
- **AI tools** — `chatbotTools` (OpenAI-compatible function definitions) +
  `executeChatbotTool(client, name, args)` for agent/tool-calling setups.
- **Portal SSO** — `createPortalSsoToken(secret, { clientKey, email, role })`
  signs a short-lived HMAC-SHA256 token; `portalSsoUrl(config, claims)` builds the
  `<chatbot-frontend>/portal?sso=<token>` redirect for an already-logged-in
  owner. It requires `frontendUrl` and throws without it — the portal is
  not on the backend `baseUrl` (older SDK versions built the URL there).
  The secret must equal `PORTAL_SSO_SECRET` on the chatbot service and must
  never reach a browser bundle. `verifyPortalSsoToken()` is included for
  hosts that also accept tokens.

## Examples

- `examples/express.ts` — ask-proxy, portal SSO redirect, health route.
- `examples/next-route.ts` — Next.js App Router route handler (SSO + ask).

## Rules that keep you safe

- The client secret, licence key and SSO secret are **server-only
  secrets** — never `NEXT_PUBLIC_*`, never in a browser bundle. The client
  key (clientID) is a public embed value.
- WebCraft is the only commercial commander: licence state is pushed by
  WebCraft; this SDK never invents or edits licence state locally.
- A chatbot outage must never break the host site — catch errors and degrade.
