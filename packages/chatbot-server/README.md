# @webcraft/chatbot-server

Server SDK for the **WebCraft Chatbot Platform** (Node ≥ 18, zero
dependencies). Property of WebCraft (webcraft.com.bd) — private package.

## What it does

- **Config from env** — `chatbotConfigFromEnv()` reads `CHATBOT_BASE_URL`
  (or `NEXT_PUBLIC_CHATBOT_API_URL`), `CHATBOT_CLIENT_KEY` (or
  `NEXT_PUBLIC_CHATBOT_KEY`), `WEBCRAFT_LICENSE_KEY`, `PORTAL_SSO_SECRET`.
- **Client** — `createChatbotClient(config)`: `health()`, `publicConfig()`,
  `sendMessage()`, plus WebCraft-side `provisionClient()`, `pushLicence()`,
  `licenceStatus()` (drift) and `report()`. Internal calls send
  `Authorization: Bearer <licence key>`; endpoint paths are overridable via
  `config.paths`.
- **AI tools** — `chatbotTools` (OpenAI-compatible function definitions) +
  `executeChatbotTool(client, name, args)` for agent/tool-calling setups.
- **Portal SSO** — `createPortalSsoToken(secret, { clientKey, email, role })`
  signs a short-lived HMAC-SHA256 token; `portalSsoUrl(config, claims)` builds the
  `<chatbot>/portal?sso=<token>` redirect for an already-logged-in owner.
  The secret must equal `PORTAL_SSO_SECRET` on the chatbot service and must
  never reach a browser bundle. `verifyPortalSsoToken()` is included for
  hosts that also accept tokens.

## Examples

- `examples/express.ts` — ask-proxy, portal SSO redirect, health route.
- `examples/next-route.ts` — Next.js App Router route handler (SSO + ask).

## Rules that keep you safe

- The licence key and SSO secret are **server-only secrets**. The client key
  is a public embed value.
- WebCraft is the only commercial commander: licence state is pushed by
  WebCraft; this SDK never invents or edits licence state locally.
- A chatbot outage must never break the host site — catch errors and degrade.
