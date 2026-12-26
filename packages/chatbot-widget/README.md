# @webcraft/chatbot-widget

React / Next.js component for the **WebCraft Chatbot Platform**. It loads the
widget from the chatbot service itself (`/embed/widget.js`), so your site
always runs the widget version deployed with the chatbot — never copy
`ChatWidget.tsx` into a shop again.

> Property of WebCraft (webcraft.com.bd). Private package — install from the
> WebCraft-provided source/registry for your project.

## Install

This is a **private** package (not on the public npm registry): install
the tarball/registry copy WebCraft supplies for your project
(`npm install <webcraft-supplied-tarball-or-registry-spec>`), with `dist/`
shipped in the repo. No package at all also works: copy the single file
`store-integration/ChatbotEmbed.tsx` from the chatbot repo — identical
behaviour, nothing to install.

## Use (Next.js App Router)

Set the public embed values (not secrets). `NEXT_PUBLIC_*` values bake in at
build time — **rebuild/redeploy the frontend after changing them**, or the
widget will not appear in production.

```bash
# .env.local
NEXT_PUBLIC_CHATBOT_API_URL=https://chatbot.example.com/api
NEXT_PUBLIC_CHATBOT_KEY=<clientKey from WebCraft / the client portal>
```

Render once in the **public storefront layout** (not checkout):

```tsx
import { ChatbotWidget } from "@webcraft/chatbot-widget";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <ChatbotWidget
        clientKey={process.env.NEXT_PUBLIC_CHATBOT_KEY}
        apiUrl={process.env.NEXT_PUBLIC_CHATBOT_API_URL}
        // shopJwt={accessToken}  // optional: logged-in user's JWT from your server layout
      />
    </>
  );
}
```

Plain React (Vite etc.) works the same — pass `clientKey` and `apiUrl` as
props instead of env vars.

## Props

| Prop | Type | Notes |
|---|---|---|
| `clientKey` | string | Per-client key. Falls back to `NEXT_PUBLIC_CHATBOT_KEY`. |
| `apiUrl` | string | Chatbot API base ending in `/api`. Falls back to `NEXT_PUBLIC_CHATBOT_API_URL`. |
| `shopJwt` | string | Optional logged-in shop JWT (order tracking / cart in chat). |
| `show` | boolean | `false` loads/mounts nothing; toggling back to `true` mounts. |
| `title`, `greeting`, `primaryColor`, `accentColor`, `defaultLanguage` | string | Optional appearance overrides; normally set in the client portal. |
| `onLoad`, `onError` | function | Optional callbacks. A load failure never breaks the site. |

## Licence behaviour

The widget asks the chatbot service for `GET /api/license/public-config`.
Locked/maintenance shows a centred notice modal ("Please contact website
service provider WebCraft"), read-only disables sending, notice-only keeps
chat working with a banner. Nothing to implement in the shop.

## No-React sites

Use the script embed from the client portal **Install** page (or
`@webcraft/chatbot-cli init`) instead of this package.
