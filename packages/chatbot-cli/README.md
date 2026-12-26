# @webcraft/chatbot-cli

Plain-JS CLI for the **WebCraft Chatbot Platform** (Node ≥ 18, zero
dependencies). Property of WebCraft (webcraft.com.bd) — private package.

Private package (not on the public npm registry). Run it from the chatbot
repo — no install needed:

```bash
node packages/chatbot-cli/bin/chatbot.js --help
# (examples below write `chatbot` for that command)
```

## `chatbot init`

Scaffold a widget install for one client:

```bash
# Any website (script embed — no code changes):
chatbot init ./my-site --framework script \
  --client-key <clientKey> --api-url https://chatbot.example.com/api

# Next.js / React (scaffolds a self-contained component — no npm package needed):
chatbot init ./my-shop --framework next \
  --client-key <clientKey> --api-url https://chatbot.example.com/api
```

Script framework writes the canonical one-line snippet
(`data-chatbot-key` + `data-api-url`, async — identical to the portal
Install page). Next/React writes a self-contained `Chatbot.tsx`,
an `.env.chatbot.example` and `CHATBOT-INSTALL.md`. Existing files are
never overwritten unless `--force`. The client key is a public embed
value, not a secret. Prerequisite: the website domain must be on the
client's allowed-domains list (portal/Owner Console).

## `chatbot ping`

```bash
chatbot ping https://chatbot.example.com --client-key <clientKey>
```

Checks live: `GET /api/health` (service + database + version),
`GET /embed/widget.js` (the widget bundle is really served), and with a
client key `GET /api/license/public-config` (whether the widget is
enabled/locked for that client, with the classified code/message on
refusal). Exit code 0 = reachable and healthy, 1 = problem, 2 = bad usage.
