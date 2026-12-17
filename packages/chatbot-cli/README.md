# @webcraft/chatbot-cli

Plain-JS CLI for the **WebCraft Chatbot Platform** (Node ≥ 18, zero
dependencies). Property of WebCraft (webcraft.com.bd) — private package.

```bash
npm install -g @webcraft/chatbot-cli   # or run from this folder: node bin/chatbot.js
```

## `chatbot init`

Scaffold a widget install for one client:

```bash
# Any website (script embed — no code changes):
chatbot init ./my-site --framework script \
  --client-key <clientKey> --api-url https://chatbot.example.com/api

# Next.js / React (uses @webcraft/chatbot-widget):
chatbot init ./my-shop --framework next \
  --client-key <clientKey> --api-url https://chatbot.example.com/api
```

Writes the embed/component, an `.env.chatbot.example` (React/Next) and
`CHATBOT-INSTALL.md`. Existing files are never overwritten unless `--force`.
The client key is a public embed value, not a secret.

## `chatbot ping`

```bash
chatbot ping https://chatbot.example.com --client-key <clientKey>
```

Checks `GET /api/health` (service + database + version) and, with a client
key, `GET /api/license/public-config` (whether the widget is enabled/locked
for that client). Exit code 0 = reachable and healthy, 1 = problem, 2 = bad
usage.
