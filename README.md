# WebCraft Chatbot Platform — V7

> 30 Dec 2026 transcript fix (widget 6.6.3, licence keys added: **none**): reply language follows each message (clear English after Bengali answers English; language questions don't lock); lead interest is the current message (generic package buy never echoes stale স্কুল ওএস, chatbot buy = চ্যাটবট); "১০০০ টাকায় কি কি ফিচার" answers only Starter features; Full Source License is truth-flagged confirm-with-team and never recommended; no duplicate card beside package/feature text; BN service cards show BN copy only. Checklist: `FEATURE-CHECKLIST-TRANSCRIPT-30DEC.md`.

**One platform, many clients.** A separate, resellable customer-chatbot

> 28 Dec 2026: School unified route is exactly `https://schoolapi.webcraft.com.bd/api/bot/public/all` (Backend base URL `https://schoolapi.webcraft.com.bd`, never `api.schoolapi…`); discovery preserves a backend host and self-heals a stored `api.<x>api` host. **One client secret everywhere:** the secret generated at client create / regenerate in the Owner Portal is auto-set (encrypted) as the Backend Routes connector secret — paste the shown-once value only into School Settings → Chatbot client secret. Existing clients: regenerate once in Owner Console → Client 360 → Key & security, then paste the shown value into School Settings. No server env var name is required for School.
service: each client (shop, school, apartment, any business) gets its own
portal, knowledge base, settings, channels and licence — on one deployment.
**WebCraft is OPTIONAL.** Each client has exactly one licence commander:
**embedded** (chatbot sold as a feature inside a product project — Elite
Store / SchoolOS / ApartmentOS; chatbot keys live in that project's licence,
no separate chatbot project), **webcraft-standalone** (chatbot sold as its
own product; one WebCraft project for billing/accountability, licence push +
portal invite), or **admin-only** (no WebCraft at all; client, licence, cap
and invite managed in the Owner Console). Never two commanders for one
client. The chatbot enforces each client's licence identically in all modes.

> **Property of WebCraft** (webcraft.com.bd). Private project — not for
> redistribution.
>
> **Repositories (from 17 Dec 2026):** backend
> [trrabby/chatbotBackend](https://github.com/trrabby/chatbotBackend) ·
> frontend [trrabby/chatbotFrontend](https://github.com/trrabby/chatbotFrontend).
> The old combined `trrabby/chatbot` repo is **frozen** — no further pushes;
> all work continues in the frontend + backend repos.
>
> **Always-update rule:** this README is part of the deliverable. Every
> version/round updates it in the same change — features, structure, env
> keys (`.env.example` and the ENV KEYS table below must always match),
> licence keys added (or explicitly "none"), and deploy notes. A change
> that makes this file untrue is not done.

**Licence keys added in the 17 Dec 2026 owner-managed model round: none.**
- **Owner-managed model (locked):** the Owner Portal wholly manages client
  create / features / monthly cap / rate limit / domain / channels / memory /
  settings + client secret (issue/rotate/revoke, hashed, shown once), in
  every mode. Create wizard `POST /api/dev/clients`
  `{name, businessType?, mode: insider|outsider, licenceKey, domain,
  features, monthlyCap, rateLimit, ownerEmail?}` — domain + licence key
  mandatory (outsider = new WebCraft issue, insider = parent project key;
  hashed, never shown); submission issues public clientID + install snippet
  + portal invite. WebCraft push applies ONLY status/billing/expiry/
  renewal/suspend/policy and **never overwrites** owner features/cap/domain/
  rate (reported as `ignoredFields`). Copied clientID on a wrong domain =
  403 `DOMAIN_NOT_ALLOWED`; per-client rate = 429 `RATE_LIMIT_EXCEEDED`;
  errors are classified `{success:false, code, message}` throughout.
- **Owner audit read:** `GET /api/dev/audit[?clientKey=…&limit=…]` (owner
  sign-in only, newest first, limit default 50 / max 200) returns the
  **unfiltered** audit trail — `client.*`, `licence.*`, `owner.*` (incl.
  `owner.login` rows with no clientKey), `portal.*`, `knowledge.*`,
  `memory.*`, …; `clientKey` narrows to one client. The memory-only view
  stays at `GET /api/dev/memory/audit` (knowledge/memory actions only) —
  the Owner Portal audit page reads `/api/dev/audit`, not the memory audit.
  Licence keys added in this fix: none.
- **Parent licence summary (26 Dec 2026, no licence keys):** portal
  `licenceSummary.parentLicence` and dev `ClientView.parentLicence` (incl.
  the env client) share one contract:
  `{applicable, isInsider, hasParentLicence, keyBound, chatbotFeature
  (boolean|null), status (raw), displayStatus
  (active|suspended|expired|cancelled|past-due|trial|not-connected|
  not-applicable), mode, reason, validUntil, expired, daysRemaining,
  source {type, projectId, projectName, businessType, domain}, lastPushAt,
  lastPushSource, syncError, renewalGuidance {action, text}}`. Insider
  (embedded) only: `hasParentLicence`/`keyBound` = parent licence key hash
  bound; outsider/admin-only/env are explicitly `not-applicable` (their own
  status/push data is never shown as a parent licence). A licence push for
  an insider captures the pushed flat features + parent identity
  (`parentProjectId`/`parentProjectName`/`projectId`/`projectName`/
  `productName`) in licence bookkeeping (`parentFeatures`/`parentSource`)
  purely for this summary — owner features/cap/domain/rate are still never
  overwritten; `chatbotFeature` is null until such a push is captured.
  Mode/key rebind clears the captured snapshot.
- **Widget theme (26 Dec 2026, widget 6.5.0, no licence keys):** the embed
  icon/header/footer adopt the project theme colour automatically.
  `GET /api/license/public-config` and `GET /api/config` carry
  `theme {primary, accent, primaryColor, accentColor, businessType, source,
  primarySource, accentSource}` plus `primaryColor`/`accentColor`.
  Resolution per colour: per-client/settings
  (`chatbot_primary_color`/`chatbot_accent_color`, site settings > client
  override > DB > `CHATBOT_PRIMARY_COLOR`/`CHATBOT_ACCENT_COLOR`) > host
  site branding (public site-settings `primary_color`/`brand_color`/…,
  site-master clients only) > business-type default (school green
  `#166534`/blue `#2563eb` — never red/pink; WebCraft plum `#5c092f`/pink
  `#dc0050`; ecommerce/apartment/real-estate/informative/generic pairs in
  `Settings/theme.ts`). Invalid colours are rejected (hex only). The embed
  additionally detects the host page theme (meta theme-color / CSS
  variables) and uses it only over a business-type default; explicit
  `primaryColor`/`accentColor` props or `data-primary-color`/
  `data-accent-color` win over everything. No fixed plum/pink remains in
  the widget; pre-config fallback is neutral slate.

**Licence keys added in V6: `whatsappChannel` (NEW — add it in the WebCraft
catalog as BOOLEAN).** `chatbotMessenger` already existed.
`chatbotMonthlyMessages` must be in the catalog as INT. Policy fields are
first-class licence fields, never catalog keys. See
[Licence keys](#licence-keys) and `WEBCRAFT-CONNECT.md`.

**Port: 5400 (project serial 5; database 5401, frontend 3400).** Node **≥ 22**. Build:
`prisma generate && prisma migrate deploy && tsc`.

## Phase 0 truth + Phase 5 truth (26 Dec 2026) — read before selling from this file

Licence keys added in Phase 5: **none.** This backend is broad and
mock-tested (suites run against mocked Prisma/shop/AI/SMTP/Graph/push)
and live-proven locally on a fresh database against mock Meta Graph /
push / SMTP / shop (Phase 5 finisher, 36/36), but real Meta
Page/WhatsApp-number round-trips, Meta App Review, and a real browser
push receipt are **not yet live-proven** — they remain **owner
live-proof steps**. Claims below describe built behaviour, not real
Meta proof.

- **Stock alerts:** real send — email contact via platform SMTP, phone
  contact via the client's WhatsApp (approved template when
  `STOCK_ALERT_WHATSAPP_TEMPLATE` is set, else 24h-window text),
  Messenger session via the Page token; staff web-push is a heads-up
  only. `notified` is set only after a provider accepts; failures stay
  `ready-pending-send` with `lastError` and retry on the next check.
  No SMS provider is bundled (`STOCK_ALERT_NOTIFY_CHANNEL=sms` stays
  pending-no-provider, honestly).
- **Web push:** real sender (node:crypto VAPID ES256 + RFC 8291
  aes128gcm, no web-push dependency). New lead + unanswered question
  push to owner dashboards and the bound client's portal dashboards;
  404/410 subscriptions are pruned. `POST /api/push/test` proves a
  browser end to end. Needs `VAPID_*` set (generate once).
- **Per-client Facebook + WhatsApp parity:** order state machine
  (product → name → phone → address → confirm, honest lead fallback,
  real guest order only with `MESSENGER_ORDER_ENABLED=true` + numeric
  shop ids) and photo search run on per-client Pages/numbers, not only
  the legacy env channel. Complaint comments get the human-priority
  reply on per-client Pages too.
- **FB comment moderation:** per-client rules (spam / abuse / external
  link / phone / competitor words) each `off|approval|hide|delete`
  (default off), approval queue + audit + restore/unhide endpoints.
  The dashboard (owner per-client + portal) uses reconciled alias
  endpoints — global `off|approval|auto` mode + five rules
  (`spam|abuse|external-link|phone-number|competitor-mention`, enabled +
  hide/delete + keywords), queue approve = execute / reject = keep,
  audit + restore, channel live status, push status/test and
  stock-alert status (`Channels/phase5-alias.ts` translates to the
  canonical per-rule model; canonical endpoints unchanged).
  Real Page use needs `pages_manage_engagement` + Meta App Review;
  Graph failures stay in the queue as `failed`, never faked. A deleted
  comment cannot be restored (Meta has no undelete).
- **Email delivery status:** every invite/lead/alert/test/stock-alert
  attempt is logged (masked recipient, code, messageId, latency);
  owner + portal delivery list endpoints + summary in email-status.
- **Facebook/WhatsApp gates:** master `chatbot` + channel feature +
  `chatbot_fb_enabled`/`chatbot_whatsapp_enabled` + `chatbot_show` +
  monthly cap (cap 0 blocks; blocked events never increment usage).
- **Preset passwords:** suggestions are crypto-random verbal passwords
  (e.g. `Elite@Tiger4829!`), different on every Regenerate — never
  derived from the name/domain/date or the licence key.
- **Home/marketing claims** live in the frontend repo; anything there
  promising Messenger/WhatsApp ordering, gift, photo search or SDK
  behaviour must be proven live or labelled future (frontend Phase 0).
- **Ports are final: frontend 3400 / backend 5400 / database 5401**
  everywhere (scripts, defaults, `.env.example`, docs).

---

## Description

Customers ask in Bangla or English — on the website widget, Facebook
Messenger / Page comments, or WhatsApp — and the bot answers from **live
client data first** (shop API products, price, stock, shipping, flash sales,
orders), the client's own **knowledge base** second, and cached web facts
only where allowed. The AI composes the answer from those facts alone; it
never invents prices, stock, dates or reviews. Templates are the no-AI
fallback and govern guided flows (cart, gift, returns, tracking).

Each client is isolated by `clientKey`: settings, knowledge, leads,
conversations, unanswered questions, channel tokens (encrypted at rest) and
usage caps are per-client, and tenant queries are clientKey-filtered so one
client can never read another's data. The public widget key is protected by
a domain allowlist and rate limiting.

## Features

- **Client portal** (`/portal`, Bengali-first, Galada headings + Nunito/Noto Sans Bengali body): owner/staff/viewer
  login + WebCraft SSO, dashboard with monthly usage vs cap, knowledge
  CRUD + file upload, settings within licence, leads, conversations,
  unanswered questions (one click → knowledge), channel connect status with
  Facebook connect, test-bot simulator showing the knowledge chunks used,
  and copy-paste install snippets. Licence is read-only in the portal.
- **Knowledge base / memory per client:** manual entries + TXT/MD/PDF/DOCX
  upload + **website memory** (below), chunked and embedded (provider
  embeddings or zero-cost local TF-IDF), publish/draft, expiry, language,
  public/private, honest conversion/index status
  (queued → processing → ready/failed), hash-based re-embed of changed
  chunks only, top-k retrieval with token budget + cache, grounded into
  chat answers. The developer console has an all-clients **Memory** page
  (filter by client/source/status/search, open one client's memory,
  memory audit log) — developer sign-in only.
- **Website widget:** served by the chatbot itself (`/embed/widget.js`) so
  every site always runs the deployed version — script embed, React/Next
  package, or CLI scaffold. Picture search, tap-to-shop menu, quoted
  replies, session resume, locked/maintenance/read-only/notice licence
  behaviour with the exact copy "Please contact website service provider
  WebCraft".
- **Shopping in chat** (licence-gated): cart + totals incl. shipping,
  coupons, checkout link; answers from real reviews; paid gift wrap charged
  by the shop server as an order line (never free); returns + size/variant
  exchange after order verification; stock-alert subscriptions (in-stock
  detection; real send not wired yet — stays pending, never false-notified);
  value-first optional
  lead capture that never blocks chat; exports per client.
- **Problem → solution matching:** a per-shop product knowledge index
  (enriched documents + embeddings in the chatbot's own PostgreSQL, no
  pgvector needed) matches a customer's story against the whole catalogue;
  price/stock are always re-fetched live before answering.
- **Facebook channel per client:** OAuth Page connect (manual token =
  operator-only fallback), Messenger chat (ordering/photo only on the
  legacy single-Page env channel — not per-client yet), Page comment auto-reply
  (private reply first, truthful public reply), webhook routed by Page id,
  tokens encrypted at rest, health/activity visibility.
- **WhatsApp channel per client** (NEW `whatsappChannel` licence key):
  webhook routed by phone_number_id, send with template support and the
  24-hour customer-service window guard, tokens encrypted at rest.
- **Generic REST connector + knowledge-only mode:** non-shop businesses
  connect any REST API by configuration, or run purely on their knowledge
  base. Nothing about a client is hardcoded — endpoints and connection
  details are config/env driven.
- **WebCraft control:** idempotent provisioning + owner invite, flat
  licence push applying ONLY status/billing/expiry/policy + provisional
  (owner features/cap/domain/rate never overwritten), drift endpoint,
  usage/health/leads/conversations/channels reporting, break-glass pause
  with audit.
- **Generic backend root:** `GET /` and `GET /api` answer plain text `Chatbot backend server is running at port 5400` — no HTML from the backend. The separate frontend (`chatbotFrontend`, port 3400) shows everything.
- **Public home** (frontend `/`): Bengali-first marketing site (EN toggle) expressing the
  chatbot, with live aggregate stats from `GET /api/public/stats` (real DB
  counts only, no client names/PII; genuine zeros shown as 0, only an unreadable count is null/unavailable) and every
  CTA linking to WebCraft contact (`WEBCRAFT_CONTACT_URL`). The hero carries
  an animated live-chat preview (gif-type CSS/JS loop, no image file):
  three rotating illustrative scenarios — story/problem to the right
  product, photo search, delivery/gift — with typing indicator, product
  card and quick-reply tap; pauses off-screen, static under
  prefers-reduced-motion, follows the BN/EN toggle, labelled illustrative
  with no real shop data or prices.
- **Fail-closed everywhere:** no server service key = service-key admin refused;
  missing channel secrets = channel inert with honest setup text; locked
  licence = chat refused with the WebCraft notice; secrets never returned
  to a browser (only set/not-set).

## Architecture

```
                        ┌─────────────────────────────────────────────┐
   WebCraft (commander) │  provisions · pushes licence · suspends     │
   webcraft.com.bd      │  reads reports        (one-way: WebCraft →) │
                        └──────────────┬──────────────────────────────┘
                                       │  HTTPS + licence key (Bearer)
                                       ▼
┌────────────────────────────────────────────────────────────────────────┐
│  Chatbot Platform V7  (Express 5 + Prisma 6.7 + PostgreSQL, port 5400) │
│                                                                        │
│   / and /api     plain text: "Chatbot backend server is running       │
│                  at port 5400" (generic backend, no HTML)              │
│   /admin /portal /setup   redirect to the separate frontend           │
│                  (chatbotFrontend 3400: home + /owner + /portal)       │
│   /embed/widget.js   widget bundle served to every site                │
│   /api/chat/*        website chat (domain allowlist + rate limit)      │
│   /api/portal/*      portal API (owner/staff/viewer, SSO)              │
│   /api/internal/*    WebCraft provision / licence-sync / drift / report│
│   /api/channels/*    Facebook + WhatsApp webhooks (HMAC, per-client)   │
│   /api/connector/*   generic REST connector config/test                │
│                                                                        │
│   Per client (clientKey): settings · knowledge+chunks · leads ·        │
│   conversations · unanswered · channel tokens (encrypted) · usage cap  │
└──────┬───────────────┬──────────────────┬──────────────────┬───────────┘
       │ shop APIs     │ AI provider      │ Meta Graph       │ storage
       ▼               ▼                  ▼                  ▼
  client shop /    chat + vision +    Facebook Page /    local temp /
  generic REST     embeddings         WhatsApp Business  Cloudinary / S3
  (live facts)     (or local TF-IDF)                     (images only)
```

Data flow for an answer: **live client/shop data → client knowledge base →
cached web facts → honest "not available" + value-first lead capture.**
Prices/stock/dates are always read live and quoted verbatim.

## File structure

```
.
├── prisma/                  schema + migrations (PostgreSQL)
├── public/
│   ├── *.html               legacy static pages — NOT served (frontend repo owns all UI)
│   └── embed/               built widget bundle (npm run build:widget)
├── src/
│   ├── app/modules/         Admin, Ai, Channels, Chat, Connector, Developer,
│   │                        Embeddings, Exports, Facebook, Gift, ImageSearch,
│   │                        Knowledge, KnowledgeBase, Leads, License, Menu,
│   │                        Platform, Portal, ProductIndex, Public, Recommend,
│   │                        Returns, Reviews, Settings, Setup, ShopConnector,
│   │                        Shopping, Solution, StockAlerts, Verification
│   ├── app/routes/          API route mounting
│   ├── config/              env-driven configuration
│   └── shared/              prisma client, AppError
├── widget/                  widget source (built into public/embed)
├── packages/
│   ├── chatbot-widget/      @webcraft/chatbot-widget (React/Next)
│   ├── chatbot-server/      @webcraft/chatbot-server (SDK + examples)
│   └── chatbot-cli/         @webcraft/chatbot-cli (init + ping)
├── store-integration/       drop-in embed component for shops
├── shop-patch/              optional shop-side settings patch
├── scripts/                 widget build, password hashing
├── tests/                   smoke + version regression suites
├── docs/                    AI SOP, licence-sync contract notes
├── .env.example             every env key, safe placeholders only
├── WEBCRAFT-CONNECT.md      WebCraft provisioning/licence/report guide
├── FB-SETUP.md              Facebook/Meta setup guide
├── SCHEMA.md / API-CONTRACT.md   V7 schema catalogue + frontend API contract
└── V7-CHANGES.md            what changed in V7 (V6/V5.5 changes kept)
```

## Technologies

TypeScript · Node.js ≥ 22 · Express 5 · Prisma 6.7 · PostgreSQL ·
React 19 (widget build) · esbuild (widget bundle) · Zod · Multer ·
Nodemailer (platform SMTP).
No pgvector, no Redis, no paid add-ons required: embeddings use the
already-configured AI key (Gemini free tier / OpenAI-compatible) or the
built-in local TF-IDF matcher.

## Run locally

```bash
cp .env.example .env        # fill DATABASE_URL + keys (see ENV KEYS)
npm install
npm run migrate             # create tables in your local PostgreSQL
npm run dev                 # http://localhost:5400  (plain-text root; UI is the separate frontend, port 3400)
```

Then check `GET http://localhost:5400/api/health` (database reachable) and
`GET /api/setup/status` (setup checklist JSON: database, client key,
licence, shop connection, AI keys). The backend serves **no HTML**: `/` and
`/api` answer plain text, `/admin` `/portal` `/setup` redirect to the
separate frontend when `FRONTEND_URL` is set. Public home, Owner
Console (`/owner`) and Client Portal (`/portal`) all live in
`chatbotFrontend` (port 3400) — the only two human doors.

For a first local chat test only, `LICENSE_MODE=open` disables licence
enforcement — **never in production** (production is `enforce`; note that
a *missing* `LICENSE_MODE` also behaves as open, so always set it).

## Scripts

Database scripts use generic names (no prefix). There is no seed
script — the platform's own chatbot client seeds itself idempotently at
backend startup (see Full installation, Step 13).

| Script | Command | Purpose |
|---|---|---|
| `npm run dev` | `PORT=5400 tsx watch src/server.ts` | Run backend locally with reload (port 5400). |
| `npm run build` | `prisma generate && prisma migrate deploy && tsc` | Production build; auto-migrates (`DATABASE_URL` needed at build time). |
| `npm run start` | `PORT=5400 node dist/server.js` | Run the production build (port 5400). |
| `npm run typecheck` | `tsc --noEmit` | TypeScript check without emitting. |
| `npm run smoke` | `node tests/smoke.mjs` | Smoke test suite. |
| `npm run test:cors` | `node tests/cors-auth-errors.mjs` | CORS preflight/credentials + auth error-envelope assertions (needs compiled `dist/`). |
| `npm run generate` | `prisma generate` | Generate the Prisma client. |
| `npm run migrate` | `prisma migrate dev` | Create/apply a migration in development. |
| `npm run deploy` | `prisma migrate deploy` | Apply pending migrations (production). |
| `npm run studio` | `prisma studio` | Open Prisma Studio. |
| `npm run reset` | `prisma migrate reset` | Reset the database and re-apply all migrations. |
| `npm run push` | `prisma db push` | Push schema changes without a migration (development only). |
| `npm run status` | `prisma migrate status` | Show migration status. |
| `npm run format` | `prisma format` | Format `prisma/schema.prisma`. |
| `npm run validate` | `prisma validate` | Validate `prisma/schema.prisma`. |
| `npm run hash-password` | `node scripts/hash-password.mjs` | Generate a `DEV_PASSWORD_HASH` value (colon form, Dokploy-safe). `npm run dev:hash-password` kept as alias. |
| `npm run build:widget` | `node scripts/build-widget.mjs` | Rebuild the widget bundle into `public/embed/`. |

## Owner Console login (DEV_USERNAME / password)

Simplest path: set `DEV_USERNAME` + plain `DEV_PASSWORD` in the backend
env, redeploy, sign in — then switch to a hash: run
`npm run hash-password`, paste the printed **colon form**
`DEV_PASSWORD_HASH=scrypt:<salt>:<hash>`, remove `DEV_PASSWORD`, redeploy.

**Dokploy/compose $ trap:** env values undergo `$variable`
interpolation, so a classic `scrypt$<salt>$<hash>` arrives mangled
(parts eaten) and every password fails with 401. Use the colon form
(no `$`), or escape every `$` as `$$` in Dokploy. The startup log shows
the configured username, credential type and hash format valid/invalid,
and login errors name the exact failure (`DEV_USERNAME_MISMATCH`,
`DEV_PASSWORD_MISMATCH`, `DEV_HASH_FORMAT_INVALID`). Env changes do
nothing until the backend is **redeployed**.

## Deploy

Deployment is push-to-deploy: the operator connects the private GitHub repo
to Hostinger/Dokploy; Muse/the developer only pushes tested code. Hostinger
credentials are never shared with AI.

- **Build command:** `npm run build`
  (= `prisma generate && prisma migrate deploy && tsc` — pushes auto-migrate;
  `DATABASE_URL` must be available at build time).
- **Start command:** `npm start` (`node dist/server.js`). **Port 5400.**
- Set every production env key from the ENV KEYS table in the Dokploy/
  Hostinger env panel — especially `NODE_ENV=production`,
  `LICENSE_MODE=enforce`, `DATABASE_URL`, `CHATBOT_ADMIN_KEY`,
  `PORTAL_SSO_SECRET`, `CHANNEL_ENCRYPTION_KEY` /
  `SETTINGS_ENCRYPTION_KEY` (back these up separately; losing them makes
  stored channel/settings secrets undecryptable).
- After deploy: check `GET /api/health` and `GET /api/setup/status`, then in WebCraft
  **Save & Push** each client's licence and confirm the drift endpoint
  agrees. Rebuild the widget bundle (`npm run build:widget`) whenever
  `widget/` changes and commit `public/embed/`.
- Frontend `NEXT_PUBLIC_*` values bake in at build time: after changing
  them, rebuild/redeploy that frontend or the widget will not appear.

## Full installation — step by step (easy words)

This is the complete process, in order. Two parts: **backend** (this repo,
`trrabby/chatbotBackend`, port **5400**) and **frontend**
(`trrabby/chatbotFrontend`, port **3400** — public home, Owner Console
`/owner`, Client Portal `/portal`). Database is PostgreSQL on port **5401**.
Project serial 5: backend 5400, database 5401, frontend 3400 — do not change
these ports.

### Step 1 — Create the database

1. In Dokploy (or your PostgreSQL server) create a PostgreSQL database,
   e.g. name `chatbot`, with a strong password. Expose/map it on port
   **5401** if your setup uses host ports.
2. Note the connection string:
   `postgresql://<user>:<password>@<host>:5401/chatbot?schema=public`
   Inside Dokploy the host is usually the database service name, not
   `localhost`.

### Step 2 — Deploy the backend (Dokploy)

1. Create an application from the private GitHub repo
   `trrabby/chatbotBackend`, branch `main`. (You connect GitHub yourself;
   never share Hostinger/Dokploy credentials with anyone.)
2. Build command: `npm run build`
   (= `prisma generate && prisma migrate deploy && tsc` — every deploy
   applies new database migrations automatically, so `DATABASE_URL` must be
   available **at build time**, not only at runtime).
3. Start command: `npm start`. Port: **5400**.
4. Set the mandatory env (Step 3), then deploy.
5. Check: open `https://chatbotapi.webcraft.com.bd/` — it must answer plain
   text `Chatbot backend server is running at port 5400` (no HTML — that is
   correct). Then `GET /api/health` must be OK (database reachable), and the
   startup log must end with the platform diagnostics / READY lines.

### Step 3 — Mandatory env (backend)

Only these are mandatory in production. Everything else is set later from
Settings / the portal, or is an optional fallback (full table: ENV KEYS).

| Key | Value | Why |
|---|---|---|
| `PORT` | `5400` | Backend port (serial 5). |
| `NODE_ENV` | `production` | Turns on production guards. |
| `DATABASE_URL` | `postgresql://…:5401/chatbot?schema=public` | The database from Step 1. Needed at build + runtime. |
| `LICENSE_MODE` | `enforce` | Licence enforcement on. Missing = open — never leave it unset live. |
| `DEV_USERNAME` | your owner username | Owner Console login name. |
| `DEV_PASSWORD_HASH` | output of `npm run hash-password` (colon form) | Owner password, hashed. See Step 5. |
| `DEV_TOKEN_SECRET` | long random string | Signs Owner Console sessions. |
| `SETTINGS_ENCRYPTION_KEY` | 64 hex chars or long random secret | Encrypts stored secrets (SMTP password, AI keys, channel tokens). Back it up separately; changing it later makes old secrets unreadable. |
| `BACKEND_PUBLIC_URL` | `https://chatbotapi.webcraft.com.bd` | This API's public address (install snippets, widget). |
| `FRONTEND_URL` | `https://chatbot.webcraft.com.bd` | The interface address (home/owner/portal). |

Do **not** set a global licence key — there is none. `WEBCRAFT_LICENSE_KEY`
is a deprecated legacy fallback: leave it unset. `CHATBOT_ADMIN_KEY` is an
optional server service key only; the Owner Console and portal work without
it. Env changes do nothing until you **redeploy**.

### Step 4 — Domains

1. `chatbotapi.webcraft.com.bd` → backend application (port 5400).
2. `chatbot.webcraft.com.bd` → frontend application (port 3400).
3. Both HTTPS. The pair must match `BACKEND_PUBLIC_URL` + `FRONTEND_URL`
   above — API domain in the frontend variable (or the reverse) is the most
   common setup mistake; the startup log warns about it.

### Step 5 — Owner first login

1. On your computer, in this repo: `npm run hash-password`, type the owner
   password, copy the printed **colon form**
   `DEV_PASSWORD_HASH=scrypt:<salt>:<hash>`.
   - Why colon form? Dokploy/compose treats `$` as variable interpolation,
     so a `scrypt$…$…` hash arrives mangled and no password ever matches.
     The colon form has no `$`. (Quick alternative for first login only:
     set plain `DEV_PASSWORD`, sign in, then replace it with the hash and
     remove `DEV_PASSWORD`.)
2. Set `DEV_USERNAME` + `DEV_PASSWORD_HASH` + `DEV_TOKEN_SECRET` in Dokploy,
   redeploy the backend.
3. Deploy the frontend with `NEXT_PUBLIC_CHATBOT_API_URL=https://chatbotapi.webcraft.com.bd/api`
   set **before** its build (`NEXT_PUBLIC_*` values bake in at build time —
   changing them later needs a frontend rebuild, or login says
   "failed to fetch").
4. Open `https://chatbot.webcraft.com.bd/owner` and sign in. Login errors
   name the exact problem (`DEV_USERNAME_MISMATCH`,
   `DEV_PASSWORD_MISMATCH`, `DEV_HASH_FORMAT_INVALID`) — fix that one thing
   and redeploy.

### Step 6 — Platform settings (once)

In Owner Console → Settings (platform scope), fill each section and press
**Test** where offered. No raw JSON anywhere; secrets are set-not-shown
(blank = keep the saved one):

- **AI engine** — provider, model, API key, base URL → **Test AI** (real
  prompt to the provider; errors say auth / model / quota / timeout).
- **Email / SMTP** — host, port (587 = secure OFF, 465 = secure ON),
  username, password (Gmail = app password), From name/email, Reply-To →
  **Test email** (real send) or verify-only. Errors say auth / host / port /
  TLS / timeout in plain words.
- **Appearance, support, gift, channels, limits & defaults** — platform
  defaults every new client inherits (default monthly cap, rate limit,
  default features).
- Every section has **Save**, reload, and **Reset** (back to defaults).

### Step 7 — Create a client (insider or outsider)

Owner Console → Clients → Create. The wizard asks: name, business type,
mode, licence key, domain, features, monthly cap, rate limit, owner
email/username + preset password.

- **Insider** (embedded): chatbot is a feature inside a product project
  (Elite Store / School / Apartment). Licence key = **that parent project's
  licence key**. No separate chatbot project in WebCraft.
- **Outsider** (standalone): chatbot sold as its own product. Licence key =
  the **new licence key issued in WebCraft** for the chatbot project.
- Licence key is **mandatory** for both, stored hashed, never shown again.
  (Only exception: this platform's own site client — Step 12.)
- **Domain is mandatory** — the chatbot only answers on that domain; a
  copied client ID on another site is refused (`DOMAIN_NOT_ALLOWED`).
- On submit you get: the public **clientID** (goes in the website, not a
  secret), a **client secret shown once** (server-to-server only — save it
  then; rotate/revoke anytime), the **install snippet**, and the portal
  invite / preset-password user.
- WebCraft pushes later apply only status/billing/expiry/suspend. Features,
  cap, rate and domain are yours in the Owner Console and are never
  overwritten by a push.

### Step 8 — Install on the client's website (pick one)

- **Script (any website, easiest):** paste the install snippet before
  `</body>`:
  `<script src="https://chatbotapi.webcraft.com.bd/embed/widget.js" data-chatbot-key="<clientID>" data-api-url="https://chatbotapi.webcraft.com.bd/api" async></script>`
  The widget is always served by the chatbot, so fixes reach every site on
  chatbot deploy — never copy widget code into a client site.
- **Next.js / React (no package needed):** copy the one file
  `store-integration/ChatbotEmbed.tsx` into the site (or run the CLI below —
  it scaffolds the same component), set
  `NEXT_PUBLIC_CHATBOT_API_URL=https://chatbotapi.webcraft.com.bd/api` and
  `NEXT_PUBLIC_CHATBOT_KEY=<clientID>` **before building**, render
  `<ChatbotEmbed />` once in the public layout. The `@webcraft/*` npm
  packages are **private** (not on the public registry) — WebCraft supplies
  them as a tarball/registry for a project when wanted; the copy-one-file
  path always works. See `packages/chatbot-widget/README.md`.
- **CLI:** `chatbot init ./my-shop --framework next --client-key <clientID> --api-url https://chatbotapi.webcraft.com.bd/api`
  scaffolds the install; `chatbot ping https://chatbotapi.webcraft.com.bd --client-key <clientID>`
  verifies health + licence. See `packages/chatbot-cli/README.md`.
- **Server SDK:** `@webcraft/chatbot-server` (private package, shipped
  `dist/` in this repo) for server-side chat, portal SSO and WebCraft
  provision/licence/report calls. Per-client secret
  (`CHATBOT_CLIENT_SECRET`), licence key and SSO secret stay server-only;
  portal SSO redirects go to the **frontend** origin
  (`CHATBOT_FRONTEND_URL`), never the backend. See
  `packages/chatbot-server/README.md`.
- **Generic REST:** non-shop businesses connect any REST API by
  configuration (Step 9) — nothing is hardcoded per client.
- **Knowledge-only:** no backend at all; the bot answers from knowledge /
  memory only (Step 10). Good for brochure sites, schools, services.

### Step 9 — Connector routes (preset or custom)

Owner Console (or portal) → client → Connector routes:

1. Pick a preset — preselected from the client's business type:
   **school** (admission/classes/notices/fees/routine/transport),
   **apartment** (buildings/flats/dues/maintenance), **webcraft**
   (services/packages/portfolio/testimonials/team), **real-estate**
   (properties/areas/visit booking; fields title/price/location/area/
   bedrooms/bathrooms/size/status), **elite-store** = Ecommerce / Elite
   Store (full verified catalog; `ecommerce` alias accepted),
   **generic-rest**, **knowledge-only**, or **custom**. A real-estate
   buyer selects **Real Estate**, then edits paths/fields to his API —
   Custom only when no preset fits.
2. Set backend base URL + website URL. For elite-store, paths already
   include `/api` — give the origin only.
3. Adjust individual routes if needed: path, method, enabled on/off, auth
   header name + secret (set-not-shown, encrypted), field mapping (which
   JSON field is title/price/stock…).
4. Uncommon route? **Add new route**: name + one example URL, e.g.
   `https://api.nexasoft.com.bd/packages/retail-pos?tab=YEARLY` — the
   generator makes base `https://api.nexasoft.com.bd`, path
   `/packages/{slug}`, template `.../packages/{slug}?tab={tab}`,
   variables slug/tab with examples, method and field mapping preview.
   Custom routes stay selectable (enable/test/delete) and survive presets.
5. **Test route** before saving trust: enabled GET routes really run
   (SSRF-guarded, timeout, sample shown); non-GET or disabled routes are
   dry-run only and never executed.

### Step 10 — Memory / knowledge

- **Manual:** add entries (title, body, category, language, publish) in the
  portal or Owner Console. File upload TXT/MD/PDF/DOCX also works.
- **Website memory:** point it at the client's own website (domain must be
  the approved domain). It reads pages + defined product/category routes
  into memory; price/stock in memory is only a dated snapshot — live values
  are always re-fetched before answering. Schedule automatic refresh, or
  run manually; delete by source/domain/run anytime.
- **Storage view** shows real totals (entries, chunks, approx size, by
  source/status) — check it after a fetch to confirm memory really landed.
- Unanswered questions appear in the portal; one click turns one into
  knowledge.

### Step 11 — Channels: Facebook + WhatsApp

- **Facebook:** set `FB_APP_ID` / `FB_APP_SECRET` / `FB_OAUTH_REDIRECT_URI`
  + `FB_WEBHOOK_VERIFY_TOKEN` on the backend, register the redirect URI and
  webhook (`https://chatbotapi.webcraft.com.bd/api/channels/facebook/webhook`)
  in the Meta app, then per client: portal → **Connect Facebook Page**
  (OAuth). Gated by the `chatbotMessenger` licence feature. Detail:
  `FB-SETUP.md`.
- **WhatsApp:** per client save phone_number_id + access token in the
  portal (encrypted); webhook
  `https://chatbotapi.webcraft.com.bd/api/channels/whatsapp/webhook`
  (verify token `WHATSAPP_VERIFY_TOKEN`, secret `WHATSAPP_APP_SECRET`).
  Gated by the `whatsappChannel` licence feature; template sends respect
  the 24-hour window.
- **Test channel** in Settings proves the stored token really works
  (identity probe) — `CHANNEL_NOT_CONNECTED` / `CHANNEL_TOKEN_INVALID`
  tell you exactly what to fix.
- Client notification emails (lead/alert/invite inboxes + on/off toggles +
  subject templates) live in client Settings → Email; platform SMTP from
  Step 6 sends them. **Test email** per client sends to that client's inbox.

### Step 12 — Client portal (preset password, no email needed)

1. Owner creates the portal user: email **and/or** username + name + a
   preset default password (a crypto-random verbal suggestion like `Elite@Tiger4829!` is offered, different on every Regenerate —
   edit it, then tell the client verbally). No email dependency.
2. First login (email or username) forces a password change; until changed,
   portal APIs answer `MUST_CHANGE_PASSWORD`.
3. Invite link by email remains optional (sent automatically when SMTP is
   configured and invite emails are on).
4. Roles: owner > staff > viewer. Licence is read-only in the portal;
   secrets are owner-managed and never shown in the portal.

### Step 13 — This platform's own chatbot (no licence key)

`chatbot.webcraft.com.bd` **and the WebCraft website itself**
(`webcraft.com.bd` + `www.webcraft.com.bd`) run the **same** chatbot —
same widget, memory, presets, settings and lead capture, one purpose:
answering visitors about WebCraft — as an **admin-only** client with
**no licence key** (WebCraft's own sites; nobody to bill). It seeds itself idempotently at backend startup
(`CHATBOT_OWN_CLIENT_SEED=false` disables; owner can re-run
`POST /api/dev/own-client/seed`):

- Stable public clientID: **`webcraft-chatbot`**
  (`CHATBOT_OWN_CLIENT_KEY` overrides only before first seed).
- Domains: `webcraft.com.bd`, `www.webcraft.com.bd`,
  `chatbot.webcraft.com.bd` + `localhost` / `127.0.0.1` for dev
  (extra via `CHATBOT_OWN_CLIENT_DOMAINS`); the domain guard refuses the
  public clientID on any other site.
- Seeded **WebCraft master data** (seed v2, 14 BN+EN entries: About,
  Expertise, Products — Elite Store, School, Apartment Owner OS, Chatbot,
  WebCraft platform — Elite Store pricing, implementation process, FAQ,
  Contact), mirrored verbatim in
  [`docs/WEBCRAFT-MASTER-DATA.md`](docs/WEBCRAFT-MASTER-DATA.md) with the
  unknowns the owner still has to fill (office address/phone/email,
  non-Elite pricing). Knowledge-only connector, lead capture on,
  Bengali-first greeting, informative preset lines — all editable in the
  Owner Console like any client. Re-seeding is version-aware: seeded
  entries update only on a newer seed version and never overwrite owner
  edits (`metadata.ownerEdited`); manual entries are untouched.
- Embed on the **WebCraft frontend** (same snippet as the chatbot site,
  add once in the layout):
  `<script src="https://chatbotapi.webcraft.com.bd/embed/widget.js" data-chatbot-key="webcraft-chatbot" data-api-url="https://chatbotapi.webcraft.com.bd/api" async></script>`
  (or `NEXT_PUBLIC_CHATBOT_KEY=webcraft-chatbot`).

- **Own-client leads also forward to WebCraft** (26 Dec 2026, no licence
  keys): a lead captured by `webcraft-chatbot` is saved in the portal
  inbox as usual AND forwarded to `POST https://api.webcraft.com.bd/api/contact`
  (`WEBCRAFT_LEAD_API_URL` overrides) as
  `{name,email,phone,projectType,message,utmSource:"chatbot",landingPage}` —
  `projectType` is the interest (product/package asked about) and
  `message` is a proper summary: interest, contact name/phone/email,
  language, source page/domain/channel, cautiously inferred intent +
  urgency, and the recent sanitised conversation turns (phone/email/
  secrets redacted inside turns). The same summary (short form) is stored
  on the portal lead's note in a `[chatbot-summary]` block; staff note
  text outside the block is preserved. The endpoint needs a valid email
  + name ≥ 2 chars, so a phone-only lead is **never sent with an invented
  email** — it waits in the durable `background_jobs` queue
  (type `webcraft.lead.forward`, one job per lead, status/error in the
  job payload) and sends when a later update brings email + name.
  Failures retry with backoff (1m/5m/15m/1h/6h, max 5 attempts) via the
  retry processor (`WEBCRAFT_LEAD_FORWARD_INTERVAL_SEC`, default 60);
  success marks the job done, and a lead update re-forwards only when
  the contact info changed — never a duplicate. **Other clients' leads
  never forward.** Forwarding is on in production by default
  (`WEBCRAFT_LEAD_FORWARD_ENABLED=true/false` forces it; setting
  `WEBCRAFT_LEAD_API_URL` also enables it) and off in dev/tests so real
  leads never post by accident.

Every **other** client still requires a licence key at create — the wizard
is unchanged; admin-only is not a wizard mode.

### Troubleshooting (meaningful errors)

Every error is `{success:false, code, message, messageBn}` — read the code:

| Code / symptom | Meaning → fix |
|---|---|
| Login "failed to fetch" | Frontend built without/with wrong `NEXT_PUBLIC_CHATBOT_API_URL`, or CORS. Set it to `https://chatbotapi.webcraft.com.bd/api` **before** frontend build, rebuild frontend. |
| `DEV_USERNAME_MISMATCH` / `DEV_PASSWORD_MISMATCH` / `DEV_HASH_FORMAT_INVALID` | Owner env wrong or `$`-mangled hash → use colon-form hash (Step 5), redeploy backend. |
| `LICENCE_KEY_REQUIRED` | Insider needs the parent project key; outsider needs the new WebCraft key. |
| `DOMAIN_REQUIRED` / `DOMAIN_INVALID` | Client domain missing/not a domain — the bot only answers on approved domains. |
| `DOMAIN_NOT_ALLOWED` (403) | Widget clientID used on a non-approved site → add the domain to the client, or remove the copied snippet. |
| `RATE_LIMIT_EXCEEDED` (429) | Per-client rate limit hit → raise it in Owner Console if real traffic. |
| `SETTINGS_SITE_MASTER` (403) | Site client's settings live on the site → log in to that site as ADMIN/SUPER_ADMIN, or edit in site Settings → Chatbot. |
| `SETTINGS_VALUE_INVALID` | A form value is wrong (port, email, colour…) — message names the field. |
| `SMTP_NOT_CONFIGURED` / `SMTP_DISABLED` | Fill Settings → Email / SMTP (host/port/From) and switch sending on. |
| `SMTP_AUTH_FAILED` | Wrong SMTP username/password (Gmail: use an app password). |
| `SMTP_HOST_NOT_FOUND` / `SMTP_PORT_CLOSED` / `SMTP_TIMEOUT` | Host spelling / port or firewall / server not answering. 587 = secure OFF, 465 = secure ON. |
| `SMTP_TLS_FAILED` | Secure toggle does not match the port (465 ON, 587 OFF). |
| `SMTP_RECIPIENT_REJECTED` | From address must usually match the SMTP account; check recipient too. |
| `AI_NOT_CONFIGURED` / `AI_AUTH_FAILED` / `AI_MODEL_NOT_FOUND` / `AI_RATE_LIMITED` | Set/fix AI key, model name for that provider, or provider quota. Use **Test AI**. |
| `CHANNEL_NOT_CONNECTED` / `CHANNEL_TOKEN_INVALID` | Connect the Page/WhatsApp first, or reconnect (token expired/revoked). |
| `WEBHOOK_URL_INVALID` / `WEBHOOK_SSRF_BLOCKED` / `WEBHOOK_HTTP_ERROR` / `WEBHOOK_TIMEOUT` | Webhook URL wrong, private/internal address refused, endpoint returned an error, or did not answer. |
| `MUST_CHANGE_PASSWORD` | Portal user must change the preset password first. |
| Widget not showing | Check licence features (`chatbot` on), cap not exhausted, domain approved, frontend rebuilt after `NEXT_PUBLIC_*` change. |
| Health 503 | Database unreachable → check `DATABASE_URL` (host/port 5401/credentials) in Dokploy. |

## Public home

Font rule (owner, 26 Dec 2026): script-aware headings — Nunito first
(Latin/English, never cursive), Galada second (Bengali headings/title
only), Nunito (Latin) + Noto Sans Bengali (Bengali) body/UI/widget,
loaded from Google Fonts
(preconnect + variable-weight stylesheet).

Small-device typography (owner, 16 Dec 2026): base sizes are for
small devices and are kept smaller — public home body 14px
(headings clamp from 27px/22px), portal body 13.5px, admin body
13px, widget bubbles 13.5px — with current larger sizes restored
at md and up (base + md pattern). Buttons keep >=40px tap targets;
form inputs stay 16px on small devices to prevent iOS focus zoom,
returning to normal size at md+.

Portal/admin shell (owner, 16 Dec 2026): both pages have a sidebar
close (✕) button and a header toggle — on small devices the sidebar
is an overlay drawer (closed by default, backdrop tap or ✕ closes,
nav tap closes); at md+ it collapses in place and the choice is
remembered. Headers are compact with smaller title fonts on small
devices (base + md), tables scroll horizontally with hidden
scrollbars, content never overflows at 360px, and the admin/portal
logo links back to the public home page (`/`).


The separate frontend's `/` serves the public marketing site (Bengali-first, EN toggle; backend `GET /` is plain text only):
what the chatbot does, how it works, channels, which businesses it
serves, trust/isolation, FAQ — and every "own this chatbot" CTA links
directly to WebCraft contact (`WEBCRAFT_CONTACT_URL`, default
`https://webcraft.com.bd/contact`; owner: verify the exact contact
path). Health stays at backend `/health` + `/api/health`; setup status is
backend `GET /api/setup/status`; portal login is frontend `/portal`, Owner
Console frontend `/owner`. Footer: Developed by webcraft.com.bd.

| Call | Purpose |
|---|---|
| frontend `GET /` | Public marketing home (backend `GET /` = plain server-running text). |
| `GET /api/public/stats` | Live aggregate counts only (clients/businesses, conversations, messages answered, active portal users). No client names/PII; soft-deleted rows excluded; genuine zero = `0` + `available:true` (shown, never decorated); an unreadable count = `null` + `available:false`, uncached + `no-store` — numbers are never invented. |

## Settings master + connection line

Chatbot settings (`chatbot_*` keys) have ONE master per client, shown as a
connection status line at the top of Settings in both the client portal
(`/portal`) and the technical console (`/admin`, global Settings and each
client's Settings tab), with a per-setting source badge
("From site settings" / "Chatbot override" / "Default"):

- **WebCraft site client** — the client took a WebCraft site, so settings
  live in that site's own database (its **Settings → Chatbot** /
  SiteSettings). The chatbot reads them from the site (public keys via the
  site's public settings, secrets server-to-server via the secret-guarded
  chatbot-config endpoint; resolution: site → chatbot override → .env,
  cached ~60s). While **not logged in to the site** as ADMIN/SUPER_ADMIN,
  settings fields and Save are **disabled** in portal/admin and the backend
  refuses override saves with 403 (audit-logged) — a chatbot-side edit would
  silently lose to the site value. To edit: open chatbot settings from the
  site dashboard while logged in to the site as ADMIN/SUPER_ADMIN (the site
  passes its login token as `x-shop-jwt`; saves then **write through** to
  the site's SiteSettings), or edit the site's Settings → Chatbot directly.
  A non-admin site login does not enable editing. The line also reports
  whether the site is reachable.
- **Standalone client** — no WebCraft site connected (including a standalone
  chatbot sale provisioned by WebCraft): portal/admin settings are the
  master and work normally, saving per-client chatbot overrides.

Classification rule (first match wins): operator override
`ClientConfig.config.settingsMaster` = `"site"` | `"standalone"` (settable
via the developer console client update, `""` = auto) → connector type
`webcraft-app` → `shopApiBaseUrl` set on the client → legacy env shop
(no client row, deployment client, `SHOP_API_BASE_URL` set) → otherwise
standalone. `webcraftProjectId` / WebCraft-managed licence alone does NOT
make a site client. API: `GET /api/admin/settings?clientKey=…` and
`GET /api/portal/settings` return `connection`
`{master, masterReason, siteBaseUrl, siteReachable, siteLogin{loggedIn,isAdmin,user}, editable, saveTarget, line, howToEnable}`;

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
Backend `/admin`, `/portal`, `/setup` only redirect to the frontend
(`FRONTEND_URL`, alias `CHATBOT_FRONTEND_URL`); the legacy `public/*.html` files are no longer
served by any route. See `API-CONTRACT.md` + `SCHEMA.md`.
saves: `POST /api/admin/settings`, `PUT/PATCH /api/portal/settings`,
`PUT /api/dev/clients/:id/settings` (403 + audit when site-master and no
verified site admin login).

## WebCraft connection (one-way)

Split of truth (locked): the **Owner Portal** owns client create, features,
monthly cap, rate limit, domain, channels, memory, settings and the client
secret — in every mode. **WebCraft** owns only status/billing/expiry/renewal/
suspend/policy, delivered by push. The
chatbot never initiates contact with WebCraft; every call below is
WebCraft → chatbot, authenticated with the per-project **licence key**
(`Authorization: Bearer <key>`), and the chatbot stores + enforces the
result per client. Full step-by-step: **`WEBCRAFT-CONNECT.md`**.

| Call | Purpose |
|---|---|
| `POST /api/internal/provision` | Create/ensure a client + owner invite (idempotent). |
| `POST /api/internal/license-sync` | Push status/billing/expiry/policy/provisional ONLY. Feature/cap/domain/rate keys in the payload are ignored + reported, never applied. Suspend/renew = push again. |
| `GET /api/internal/license-status?clientKey=…` | Drift check: what the chatbot currently enforces. |
| `GET /api/internal/report/:clientKey` | Usage, health, leads, conversations, channels for WebCraft dashboards. |
| `GET /api/health` | Service + database health (unauthenticated). |

Licence semantics follow the canonical WebCraft licence contract: flat
payload (no `features`/`tierKey` wrapper), tier is a filter only and never
auto-applies features, policy fields are first-class licence fields (never
catalog keys), PAST_DUE stays licensed (grace), SUSPENDED/EXPIRED/
CANCELLED/past-`validUntil` locks, provisional renewal keeps service on
with an "under review" notice. Locked copy always says **"Please contact
website service provider WebCraft"** → webcraft.com.bd.

## Client portal

`/portal` — Bengali-first (Galada headings, Nunito/Noto Sans Bengali body, English toggle). Roles: **owner**
(everything for their client), **staff** (day-to-day), **viewer**
(read-only). Login by email/password (hashed, session token) or one-click
**SSO** from the client's WebCraft-built site (short-lived HMAC-SHA256 token
signed with `PORTAL_SSO_SECRET`, expiry + single-use nonce replay guard). Pages: dashboard
(usage vs cap, licence read-only), knowledge, settings (within licence;
secrets set/not-set only), leads, conversations, unanswered → knowledge,
channels (connect status, Facebook connect button, manual fallback),
test-bot simulator (reply + chunks used), install snippets.

**Portal invite — two paths.** Normal: WebCraft provisions the client and
shows the invite link to send. Operator fallback: in the technical console
(`/admin`) open the client → **Portal invite** tab → enter the client's
email (role defaults to **owner**) → **Create / resend portal invite** →
copy the link and send it. The link shows its expiry; if that email is
already active in the portal, the console says so and creates no new link.
This is a technical rescue only — it never changes licence or features.

## Knowledge base / memory

Per client: manual entries and TXT/MD/PDF/DOCX uploads are extracted,
chunked and embedded; only changed chunks re-embed (content hash).
Entries have publish/draft, expiry, language and public/private controls —
private/expired/draft content never reaches customers. Every entry shows
its source, page/route type (website entries), chunk count, updated time
and honest conversion/index status (`queued → processing → ready`, or
`failed` with the error; older entries derive `ready` only when they
already have chunks). Chat retrieval is top-k with a token budget and
cache; the portal **Test retrieval** box and the test-bot simulator show
exactly which chunks grounded an answer. Unanswered customer questions
collect in the portal and convert to knowledge entries in one click.

**Make memory for AI from website** (portal Memory page, or developer
console → Memory → open client): crawls the client's **own** site only —
the URL host must match the client's `allowedDomains` or the
connector/shop site domain (`shopApiBaseUrl` / `connector.baseUrl`,
www/non-www equivalent); with neither configured the run is refused with
a message telling the owner to add the domain / connect the shop first.
SSRF-guarded (http/https only, no credentials, DNS answers checked
against private/loopback/link-local/metadata ranges, redirects
re-validated and refused cross-domain), `robots.txt` respected,
sitemap.xml + same-domain link discovery, env-bounded pages/bytes/
timeout/run-time (`MEMORY_WEBSITE_*`). Pages are classified
product / category / about / delivery / return-policy / FAQ / contact /
page; products (JSON-LD `Product`, OpenGraph product, `/product(s)/`
routes) become `website-product` entries with name, description,
category, brand, attributes, variants and usefulness. **Price/stock are
stored only as a stale, fetched-at-labelled snapshot in metadata —
never in the entry body and never answered as live; live price/stock
always come from the shop API.** Refresh dedupes by canonical URL /
product slug and updates only changed pages (hash compare; unchanged
counted as skipped). Each run records status
(queued/processing/ready/failed), pages fetched/skipped and
created/updated/unchanged counts plus per-page errors
(`memory_sources` / `memory_runs`). A source can carry a scheduled
refresh (`scheduleHours` + `nextRunAt`): a server timer
(`MEMORY_WEBSITE_SCHEDULER_INTERVAL_MIN`, 0 = off) runs due sources,
with manual refresh and a due listing always available. Deleting a
website source removes its entries and their chunks. API:
`POST /api/portal/knowledge/website/run`,
`GET …/website/sources|runs|due`,
`POST …/website/sources/:id/refresh`, `PATCH|DELETE …/website/sources/:id`,
`POST …/test-retrieval`; developer-only all-clients API under
`/api/dev/memory` (alias `/api/admin/memory`, still developer-only).

## Owner update 17 Dec 2026 (backend)

**Portal users without email dependency.** Owner (or portal owner) creates a
portal user with email and/or username + name + a preset `defaultPassword`
(editable crypto-random verbal suggestion, e.g. `Elite@Tiger4829!` — shop word as verbal anchor only, never derived from the date or the licence key; `GET/POST /api/dev/portal-password-suggestion`,
`GET /api/dev/clients/:id/portal-users/password-suggestion`). The preset is
scrypt-hashed, `mustChangePassword=true`; login (email or username) returns
`mustChangePassword`, and every portal API except `GET /me`,
`POST /change-password`, `POST /logout` answers 403 `MUST_CHANGE_PASSWORD`
until changed. Change validates the current password, clears the flag and
revokes other sessions. Owner reset:
`POST /api/admin/clients/:id/portal-users/:userId/reset-password`
(alias under `/api/dev/clients/…`) sets a new preset. Invite links remain an
optional alternative (`invite:true`). The client wizard accepts
`ownerEmail`/`ownerUsername` + `defaultPassword`. `POST /api/dev/logout`
revokes the owner session token. Errors are classified
`{success:false, code, message, messageBn}`.

**Connector routes per client.** Route definitions are stored per client
(`backendBaseUrl`, `websiteUrl`, routes `productList/productDetail/
productSearch/categoryList/categoryProducts/orderCreate/orderTrack/delivery/
policy/faq/about/contact/sitemap`, `pagePatterns`, method, auth header name
+ secret set-not-shown/encrypted or `authEnv`, field mapping JSON paths).
Presets `elite-store` / `generic-rest` / `knowledge-only` / `custom`
(frontend aliases `elite`/`generic`, route alias `categories`) apply via
`POST …/connector-routes/preset`; read/write at
`/api/dev/clients/:id/connector-routes`, `/api/portal/connector-routes`,
`/api/connector/routes`, and the legacy `/api/connector/config` preserves
`preset`+`routes` with the `endpoints` mirror. Test one route:
`POST /api/connector/test-route {clientKey, route, connector, query,
sampleId}` (SSRF-guarded, timeout, status/count/sampleKeys/sample,
classified Bangla/English errors). Memory website fetch uses the defined
routes (API product/category entries via the field mapping; price/stock
stale-snapshot metadata only) plus crawl seeded from page routes/patterns;
no routes and no URL = 422 `MEMORY_ROUTES_NOT_DEFINED`, knowledge-only =
422 `MEMORY_KNOWLEDGE_ONLY`; manual memory always works.

**Elite Store route catalog.** The `elite-store` preset is the full verified
Elite Store catalog (`src/app/modules/Connector/connector.catalog.ts`, checked
against the Elite backend route source): 82 entries — products, categories,
brands, vendors, flash sales, search/trending, coupons, cart, wishlist,
orders, guest checkout, payments, shipments, returns, reviews, notifications,
site-settings, homepage, banners, designs, plus website pages. Each entry
carries `key/module/method/path/auth (public|customer|admin|secret)/usage
(live|memory|both)/enabled/purpose/fieldMappingHints/verified`. Paths are
relative to the backend **origin** and already include `/api` (a trailing
`/api` on `backendBaseUrl` is stripped for this preset); price/stock map from
`variants.0.*`, id from `publicId`. Route methods are GET/POST/PATCH/DELETE
and each route's `enabled` flag is preserved across saves (admin/secret/
gateway-callback routes default disabled). Modules the chatbot must never
call (auth, users, vendors-admin, vendor-withdrawals, inventory, wallet,
facebook, internal-license, fraud, access-roles, tracking-admin,
activity-logs, design-admin, homepage-admin, banner-admin,
payment-callbacks) are returned as `disabledModules` with reasons, and the
connector-routes view includes the full `catalog`. Test-route executes only
enabled GET routes; destructive (non-GET) or disabled routes return a
dry-run (`dryRun:true, executed:false`, URL resolved with placeholder vars
for every `{var}`) and are never executed. **Licence keys added: none.**

**Memory storage + manual CRUD.** `GET /api/portal/memory/storage`,
`GET /api/portal/knowledge/storage`, `GET /api/dev/clients/:id/memory/storage`,
`GET /api/dev/memory/clients/:clientKey/storage` return real totals
(entries/documents/manual/website entries/website sources/chunks/approx
bytes), by source/status/category/language and the last fetch run. Manual
entries (title/body/category/language/`publish`) CRUD for portal
(`/api/portal/knowledge`) and owner
(`/api/dev/memory/clients/:clientKey/entries[/:id]`), plus test retrieval.

**Settings registry.** `GET|PUT /api/dev/settings-registry?scope=platform|client`
(platform owner-only), `GET|PUT /api/dev/clients/:id/settings-registry`,
`GET|PUT /api/portal/settings-registry` (non-secret only): AI
provider/model/key, greeting/title/colour/language, support, gift fees,
cap/rate defaults, channel toggles, connector routes, feature defaults.
Secrets are encrypted at rest and returned only as `isSet`; platform
cap/rate/feature defaults apply to new wizard clients. Settings-master rule
preserved (site client read-only unless verified site ADMIN writes through;
owner cap/rate/routes stay editable). Draft autosave
(`…/settings-registry/draft`) stores non-secret values only.
`GET /api/portal/settings` also returns `catalog`. Migration
`20261220000000_owner_update_portal_routes` is additive.
**Licence keys added: none.**

**Settings sections + email + tests (17 Dec 2026).** Settings are grouped
into form sections — `ai`, `appearance`, `support`, `gift`, `channels`,
`connection`, `limits`, `connector`, `email`, `advanced` — each with
load/save/**reset** per section (owner:
`GET|PUT /api/dev/settings-registry/sections/:section?scope=platform|client`,
`POST …/sections/:section/reset`, `POST /api/dev/settings-registry/reset`
by section or keys, per-client under `/api/dev/clients/:id/…`; portal:
same paths under `/api/portal/settings-registry/…`, non-secret only).
Registry entries carry `section` + `defaultValue`; values are validated
(port, email, colour, select, URL, fees) with classified
`SETTINGS_VALUE_INVALID` — no raw JSON needed. **Platform SMTP** lives in
the platform `email` section (`smtp_enabled/host/port/secure/user/password`
secret encrypted set-not-shown/`from_name/from_email/reply_to`; `SMTP_*`
env is fallback only). Per-client **notification emails**
(`client_notification_email`, `client_lead_notification_email`,
`client_alert_email`) + invite/lead/alert toggles and subject templates
(platform defaults, client override). Invite emails send on invite
creation, lead emails on a genuinely new lead; toggles off = honestly
skipped (`EMAIL_TOGGLE_OFF`), failures audited, never faked.
**Classified tests** (real attempts, `{ok, code, message, messageBn,
latencyMs}`): `POST …/settings-registry/test-email` (send or `verifyOnly`;
auth/host/port/TLS/timeout/recipient codes), `test-ai` (provider prompt;
auth/model/quota/timeout), `test-channel` (Graph identity probe),
`test-webhook` (SSRF-guarded POST). Unsaved form values may be passed as
`values` overrides; blank secret = use saved. Portal tests strip secret
overrides. `GET /api/dev/settings-registry/email-status` shows SMTP
configured/missing + routing, never the password.

**Platform's own chatbot client.** Admin-only, **no licence key**, stable
public clientID **`webcraft-chatbot`**, domains `webcraft.com.bd` +
`www.webcraft.com.bd` + `chatbot.webcraft.com.bd` + localhost dev (same
bot/memory/presets/settings/lead capture on all three), seeded WebCraft
master data v2 (`docs/WEBCRAFT-MASTER-DATA.md`; version-aware re-seed,
owner edits preserved), knowledge-only connector,
lead capture on; idempotent startup seed + `GET /api/dev/own-client`,
`POST /api/dev/own-client/seed` (owner). Managed in the Owner Console like
any client. Other clients unchanged: licence key mandatory, wizard
admin-only refused. **Licence keys added in this round: none.**

## Install (website widget) — under 5 minutes

Prerequisite (one time, done by WebCraft / in the client portal — not part
of the 5 minutes): the client exists, you have its public **clientID**, and
the website's domain is on the client's allowed-domains list. Without the
domain the widget is refused (`DOMAIN_NOT_ALLOWED`) by design.

**Script embed (any website, ~1 minute)** — paste the portal Install page's
one line before `</body>` (this exact canonical shape everywhere):

```html
<script src="https://chatbotapi.example.com/embed/widget.js" data-chatbot-key="<clientID>" data-api-url="https://chatbotapi.example.com/api" async></script>
```

Reload: the launcher appears. Optional attributes:
`data-language="bn"` (Bengali first; `en` also accepted) and
`data-show="false"` (load the API, show nothing — mount later with
`window.ChatbotWidget.mount({...})`). Including the script twice, or also
rendering a React component, still mounts exactly one widget. No service
worker is registered on the client site. The widget itself is always
served by the chatbot, so widget fixes reach every site on chatbot deploy
— never copy widget source into a shop.

**Next.js / React (~3 minutes, no package needed)** — copy the one file
`store-integration/ChatbotEmbed.tsx` into the site, set
`NEXT_PUBLIC_CHATBOT_API_URL=https://chatbotapi.example.com/api` +
`NEXT_PUBLIC_CHATBOT_KEY=<clientID>` in the frontend env, render
`<ChatbotEmbed />` once in the public layout (not checkout), then
**rebuild/redeploy** (`NEXT_PUBLIC_*` bakes in at build time — skipping
this is the usual reason a production widget does not appear).
`show={false}` loads nothing; toggling it back mounts. The
`@webcraft/chatbot-widget` npm package is private (not on the public
registry); when WebCraft supplies it for a project it behaves identically.
See `packages/chatbot-widget/README.md`.

**CLI scaffold + verify** — from this repo:
`node packages/chatbot-cli/bin/chatbot.js init ./my-shop --framework next --client-key <clientID> --api-url https://chatbotapi.example.com/api`
writes the component/env/notes (script framework writes the canonical
one-liner); `chatbot ping https://chatbotapi.example.com --client-key <clientID>`
checks health + the embed bundle + licence visibility live. The CLI package
is likewise private. See `packages/chatbot-cli/README.md`.

**Server SDK** — `@webcraft/chatbot-server` (private, `dist/` shipped in
this repo): config from env (backend `CHATBOT_BASE_URL`, frontend
`CHATBOT_FRONTEND_URL`, public clientID, per-client `CHATBOT_CLIENT_SECRET`
server-only), chat/health/history client, canonical `embedSnippet()`, AI
tool definitions, portal SSO token/URL helpers (frontend origin), WebCraft
provisioning/licence/report helpers, with Express + Next examples. See
`packages/chatbot-server/README.md`.

A returning visitor sees their earlier conversation again (history restore
from their stored session), and picture-search replies render the same
cards/sources/actions as text replies.

## Channels

- **Website** — widget above; domain allowlist + rate limit protect the
  public clientKey.
- **Facebook / Messenger** — per client: portal **Connect Facebook Page**
  (OAuth; needs `FB_APP_ID`/`FB_APP_SECRET`/`FB_OAUTH_REDIRECT_URI` on the
  service and the redirect URI registered in the Meta app), manual token
  fallback is operator-only. Webhook: `GET|POST /api/channels/facebook/webhook`
  (verify token `FB_WEBHOOK_VERIFY_TOKEN`, HMAC with the app secret, routed
  by Page id). Gated by `chatbotMessenger` + master `chatbot` +
  `chatbot_fb_enabled` + `chatbot_show` + monthly cap (cap 0 blocks,
  no usage increment).
  Setup detail: `FB-SETUP.md`.
- **WhatsApp** — per client: phone_number_id + access token saved in the
  portal (encrypted at rest), webhook `GET|POST /api/channels/whatsapp/webhook`
  (verify token `WHATSAPP_VERIFY_TOKEN`, HMAC with `WHATSAPP_APP_SECRET`,
  routed by phone_number_id), template sends + 24-hour window guard. Gated
  by the NEW **`whatsappChannel`** licence key + master `chatbot` +
  `chatbot_whatsapp_enabled` + `chatbot_show` + monthly cap (cap 0 blocks,
  no usage increment).

Channel tokens are never stored in plaintext and never returned to a
browser; without `CHANNEL_ENCRYPTION_KEY`/`SETTINGS_ENCRYPTION_KEY` the
service refuses to store them.

## Licence keys

Add these to the WebCraft product-type catalog (import JSON is available in
the admin console Connect panel, generated from the same catalog the code
gates on). Missing key = feature off; no migration needed for new keys.

| Key | Type | Gates |
|---|---|---|
| `chatbot` | BOOLEAN | Master switch — widget + all chat. |
| `chatbotImageSearch` | BOOLEAN | Search by picture. |
| `chatbotShopping` | BOOLEAN | Add to cart & buy in chat. |
| `chatbotReturns` | BOOLEAN | Returns & exchanges in chat. |
| `chatbotGift` | BOOLEAN | Gift orders (wrap is paid, shop-charged). |
| `chatbotStockAlerts` | BOOLEAN | Back-in-stock alerts with real email/WhatsApp/Messenger send (pending on failure, never false-notified). |
| `chatbotMessenger` | BOOLEAN | Facebook Messenger + Page comments. |
| `whatsappChannel` | BOOLEAN | **NEW in V6** — WhatsApp channel. |
| `chatbotMonthlyMessages` | INT | Monthly customer-message cap (null = unlimited). |

Policy fields (lock behaviour, notice text/language, maintenance, renewal
URL, branding, export-when-locked, provisional…) are first-class licence
fields pushed flat by WebCraft — **never** add them as catalog keys.

## Mandatory env + CORS / error contract

**Only these env keys are mandatory in production** — everything else is
managed from Settings / the portal, or is an optional fallback:
`PORT=5400` · `NODE_ENV=production` · `DATABASE_URL` (database port 5401) ·
`LICENSE_MODE=enforce` · `DEV_USERNAME` · `DEV_PASSWORD_HASH` ·
`DEV_TOKEN_SECRET` · `SETTINGS_ENCRYPTION_KEY` · the URL pair
`BACKEND_PUBLIC_URL=https://chatbotapi.webcraft.com.bd` (this API) +
`FRONTEND_URL=https://chatbot.webcraft.com.bd` (interface). Legacy
aliases `PUBLIC_BASE_URL` (= backend) and `CHATBOT_FRONTEND_URL`
(= frontend) still work — do not put the frontend domain in
`PUBLIC_BASE_URL`; the startup log detects and warns about that.
There is **no global licence key**. Embedded clients (chatbot as a feature
inside Elite/School/Apartment) authenticate pushes with the **parent product
project's licence key** — no separate chatbot key or project. Standalone
chatbot projects use **their own WebCraft project licence key** (billing /
accountability). Admin-only clients have **no licence key**. Per-client keys
are bound hashed at provision/console; `WEBCRAFT_LICENSE_KEY` env is a
**deprecated legacy shared fallback only — leave unset**. `CHATBOT_ADMIN_KEY` (server service key)
is **optional**; `FRONTEND_URL` only drives the
`/admin` `/portal` `/setup` redirects; it never restricts CORS by itself.

**CORS:** browser calls are cross-origin (frontend port 3400, widgets on
client sites) and use `credentials: "include"`, so the API **reflects the
request Origin** (never `*` with credentials) and sends
`Access-Control-Allow-Credentials: true`; `OPTIONS` preflight is answered
for every route. Optional `CORS_ORIGINS` restricts reflection to an
allowlist (frontend + widget sites must all be listed then).

**Errors:** every JSON error is `{ success: false, message, code }` with a
stable machine code (`UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404,
`INTERNAL_ERROR` 500, `SERVICE_UNAVAILABLE` 503, …) so the frontend
classifies without parsing prose. Unknown routes answer the same shape
(404), malformed JSON 400, oversized body 413; 5xx messages never leak
internals (original error is logged server-side). Licence-sync errors keep
`synced: false` and gain `success`/`code`. Health: `GET /health` and
`GET /api/health` (503 + `SERVICE_UNAVAILABLE` when the database is down).

## Orbit launcher + preset lines (17 Dec 2026, no licence keys)

The widget launcher is a classy **orbit disc** (plum `#180b14`/`#5c092f` +
pink `#dc0050`, orbit ring with scatter discs, hover/tap scale, typing and
unread pulse with badge, mobile safe-area insets, `prefers-reduced-motion`
respected) — source in `widget/ChatWidget.tsx`, served build
`public/embed/widget.js` (widget 6.6.3, `npm run build:widget`).

**Preset lines** are per-client quick-query chips at chat start. Each line:
BN/EN label + query, icon, action (`send-query` sends the query, `open-link`
opens a safe http(s)/site-relative URL, `lead` starts optional callback
capture), enabled flag and order — max 12. They live in the
`chatbot_preset_lines` setting (Appearance section of the settings registry,
structured list, never raw JSON in the UI; settings-master rules apply).
When nothing is saved, defaults are seeded by the client's `businessType`
(ecommerce / informative / school / apartment / webcraft-agency / generic —
Phase 3 below); saving an empty
list turns presets off. Edit via Owner Console
`/api/dev/clients/:id/preset-lines…` or Client Portal
`/api/portal/preset-lines…` (get/replace/add/edit/delete/reorder/reset);
the widget reads enabled presets from `GET /api/license/public-config`.
Full shapes: API-CONTRACT.md. Licence keys added: **none**.

## Phase 2 — WebCraft mirror own-bot (26 Dec 2026, backend, no licence keys)

The own WebCraft bot mirrors WebCraft's **public** data server-side, so
product/pricing answers carry live cards instead of static seed text.
Sync polls the configured LIST endpoints only (`…/public` — single-item
endpoints are never fetched) with hash diff: unchanged items are not
rewritten; changed prices update memory + cards. On 503/failure the
**last snapshot** keeps serving (status `degraded`, `snapshotServed`);
with no snapshot, the master seed answers as before. Site-settings
mirrors an allowlist only (contact/FAQ/process/why-us) — never
pixel/VAPID/analytics/legal keys.

Dashboard (Settings → **Public data mirror**, per client, no raw JSON):
`mirror_enabled`, `mirror_public_api_base` (own client seeded
`https://api.webcraft.com.bd/api`), endpoint paths
(`mirror_products_path`, `mirror_services_path`, `mirror_portfolio_path`,
`mirror_testimonials_path`, `mirror_team_path`,
`mirror_site_settings_path`; blank skips a source),
`mirror_sync_interval_minutes`, `mirror_display_name_map`
(`RAW_NAME=Display|বাংলা` per line), `mirror_site_base_url`,
`mirror_package_link_template` (`/packages/{slug}`), `mirror_max_cards`.
Dashboard URLs are SSRF-guarded: **https public only** (no credentials,
private/loopback/metadata, `.local`/`.internal`; DNS re-checked at sync,
redirects re-validated). Changing the base URL in the dashboard takes
effect on the next sync — no redeploy.

Status/sync-now: owner `GET /api/dev/clients/:id/mirror/status`,
`POST /api/dev/clients/:id/mirror/sync`; portal (own client, staff+ to
sync) `GET /api/portal/mirror/status`, `POST /api/portal/mirror/sync`.
Chat replies for mirror topics add `cards[]` + internal `mirror` meta —
card contract in API-CONTRACT.md. WebCraft business-type presets:
products, pricing, chatbot demo (URL), school, apartment, contact (URL).
Licence keys added: **none**.

**Correction round (26 Dec 2026):** agency/informative/mirror clients are
guarded as non-shops — list/offers/pricing/entity questions answer from the
mirror (products+services cards, current package offers, one-time/monthly
filtering, elite-only narrowing), never shop catalogue/flash/coupon/cart/
stock language. Language is per-message (English/Bengali script/Banglish;
Banglish replies in Roman Bangla, `replyScript` on the chat reply), typo/
Banglish core words expand before searching (cahtbot/sotre/waver/packege,
ponno/seba/dam/kinte), follow-ups use session entity/topic, "yes." after an
offer and take-it/kinte-chai continue optional lead capture, contact-number
questions verify against mirrored site-settings, domain-cost questions
answer only from mirrored data (else honest unknown + lead offer), and
sources/cards are deduped/capped with no duplicate card title/subtitle.
`npm run test:correction` covers the exact live prompts (mock mirror, no AI).


## Phase 3 — Per-type presets, client URLs, preview/tap-test (26 Dec 2026, backend, no licence keys)

Every business-type preset set now carries all three actions
(`send-query`, `open-link`, `lead`): ecommerce, informative, school,
apartment, **webcraft-agency** (canonical stored key `webcraft`, alias
accepted everywhere) and generic. The open-link default is a per-type
URL **placeholder** the dashboard edits or the client URL resolves —
ecommerce `{websiteUrl}/shop`, informative `{websiteUrl}/services`,
school `{websiteUrl}/admission`, apartment `{websiteUrl}/login`,
generic `{websiteUrl}/`, webcraft contact `{websiteUrl}/contact`
(chatbot demo stays the real demo URL; a callback `lead` preset joins
the WebCraft set, and an untouched Phase 2 own-client seed migrates to
it). Open-link URL **scheme allowlist**: `https://`, `http://`, `tel:`,
`mailto:`, site-relative `/path`, or a placeholder template
`{websiteUrl}|{siteBaseUrl}|{backendBaseUrl}|{publicApiBase}` + `/path`
— no `javascript:`/`data:`/`//host`, no embedded credentials. The
frontend spellings `{siteUrl}`/`{apiBase}` are accepted aliases and
canonicalise on save. Public config resolves placeholders against the
client's URLs and carries `clientUrls{websiteUrl,siteBaseUrl,
backendBaseUrl,publicApiBase,siteUrl,apiBase}`; an unresolved
placeholder degrades to the site-relative remainder so the chip still
works on the site. Widget 6.3.0 re-resolves the template against
`clientUrls` at tap time behind a scheme guard.

**Client URLs, one dashboard surface** (owner
`GET|PUT|PATCH /api/dev/clients/:id/client-urls`, portal
`GET|PUT|PATCH /api/portal/client-urls`, staff writes): `websiteUrl` +
`backendBaseUrl` (connector storage, routes/preset/auth preserved on a
partial save) and `publicApiBase` + `siteBaseUrl` (mirror settings
rows — the same storage the Public data mirror section edits, both
ways; dashboard website box writes websiteUrl+siteBaseUrl together
through this unified API, aliases `siteUrl`/`apiBase`/mirror keys
accepted). Validation before any write (a refused save changes nothing):
website/backend http(s) only, no credentials, no private/local hosts
(dev escape hatches `CONNECTOR_ALLOW_PRIVATE` /
`MIRROR_ALLOW_PRIVATE_URLS` only); public API / site base keep the
mirror rule, https public only. Clearing a field is explicit
(`null`/`""`) and never resurrects a default. The preset-lines view
also returns `businessTypes[]` (all sets + defaults), `urlSchemes`,
`urlPlaceholders` and `clientUrls` for the editor.

**Preview + tap-test** (owner `POST …/preset-lines/preview|tap-test`,
portal same, viewer allowed): preview a draft set (or the saved set)
exactly as visitors tap it — per-row classified BN/EN errors (never
throw-first), lang-resolved label/query, and the tap effect per line
(send-query message, open-link final URL + `_blank`, lead message +
`{type:"lead",presetId}`), with warnings for disabled lines,
unresolved placeholders and lead-capture-off. Unsaved `clientUrls`
overrides may ride along to preview before saving. It is a simulation
only: no chat message is sent, no lead is created, no URL is opened or
fetched (`sideEffects` all false in the response). Licence keys
added: **none**.

## Phase 4 — Portal completeness: inbox, channels, memory documents (26 Dec 2026, backend, no licence keys)

The client portal is self-serve end to end (all routes portal-session
auth, tenant-scoped to the session's client, classified BN/EN errors,
writes audited; staff+ for writes, viewer read-only):

- **Inbox** `GET /api/portal/inbox?tab=leads|conversations|unanswered&search=&status=&page=&pageSize=`
  → `{tab, items, total, page, pageSize, counts:{leads, conversations, unanswered}}`
  (counts are tenant tab totals, unanswered = still open; `total` is the
  filtered count). Lead detail `GET /api/portal/leads/:id`, handling
  `PATCH /api/portal/leads/:id {status NEW|CONTACTED|CONVERTED|CLOSED, assignedTo, note}`
  (additive `leads.note` migration `20261226000000_phase4_lead_note`),
  CSV `GET /api/portal/leads/export.csv` (tenant-scoped, formula-guarded,
  max 10,000 rows). Conversation thread
  `GET /api/portal/conversations/:sessionId` (chronological, max 1,000
  messages + `truncated` flag). Unanswered → FAQ approval flow
  `POST /api/portal/unanswered/:id/faq {answer?}` creates/reuses a
  **candidate** FAQ (approve in Answering → FAQ before the bot uses it;
  no answer = candidate flagged `needsAnswer`) and marks the question handled.
- **Channels** `GET /api/portal/channels` → `facebook` + `whatsapp`
  objects (connected/status, masked page id / phone-number id / display
  number, `webhookUrl` + `webhookStatus`, `lastTest`/`lastTestAt`,
  `lastEventAt`, `licensed`, `gate`, `cap`) plus the compat `channels[]`
  row list — **secrets are never returned**. Connect/disconnect/test:
  `POST /api/portal/channels/facebook/connect {pageId, pageName?, pageAccessToken?}` (blank token reconnects the same Page with its saved token),
  `.../facebook/disconnect`, `.../facebook/test`, and the WhatsApp twins
  `{phoneNumberId, displayPhoneNumber?, accessToken}`. Tokens are
  AES-256-GCM encrypted at rest (existing mechanism; encryption must be
  configured or connect refuses 503). Connect/test are gated by the
  licence feature (`chatbotMessenger` / `whatsappChannel`); the monthly
  cap + channel toggles keep gating message handling and are reported in
  `gate`/`cap`. Facebook connect best-effort subscribes the Page to the
  webhook and reports `webhookSubscribed`. **Test is a real Meta Graph
  identity call** (`/me` for a Page — token/Page mismatch refused;
  `/{phoneNumberId}` for WhatsApp): unreachable/invalid answers are
  classified errors (`CHANNEL_GRAPH_UNREACHABLE` / `CHANNEL_TOKEN_INVALID`
  / `CHANNEL_GRAPH_ERROR`), persisted as `lastTest`/`lastError`, never a
  fake success. Disconnect clears the stored token.
- **Memory documents** `POST /api/portal/memory/documents` (multipart
  `file`, txt/md/csv/json/pdf/docx, max 5 MB, classified
  type/size/no-text errors) → entry + chunks indexed, **published by
  default so it is searchable at once** (`status=draft` to hold it);
  `GET /api/portal/memory/documents?page=&pageSize=&search=` with backend
  `total` + `counts{documents,published,draft,chunks}`;
  `DELETE /api/portal/memory/documents/:id`;
  `POST /api/portal/memory/documents/:id/reindex`.
- **Website sources** `GET /api/portal/memory/sources` (progress:
  latest-run status/pages/skipped/created/updated/unchanged/errors +
  entry/chunk counts + `lastFetch`), `POST /api/portal/memory/sources {url}`
  starts the crawl (202 queued; `{wait:true}` awaits the run — approved-domain
  + SSRF rules unchanged), `POST .../sources/:id/refresh` (same async/wait),
  `DELETE .../sources/:id`.
- **Memory pagination** `GET /api/portal/memory?page=&pageSize=&search=&status=&sourceType=`
  and `GET /api/portal/knowledge?page=&pageSize=` return backend totals —
  counts stay correct above 500 entries (knowledge stats use exact
  `groupBy`/`count`).
- **Install snippet, one generator** (`src/shared/install-snippet.ts`):
  portal dashboard payload always carries `install{clientId, apiUrl,
  snippet, script, react, env}` + `installSnippet`, same canonical
  copyable snippet as `GET /api/portal/install-snippet`, Owner Console
  create/rotate/embed payloads and the own-client seed — always
  `data-chatbot-key="<clientID>" data-api-url="<backend>/api"`, matching
  the embed widget's auto-mount attributes.

Licence keys added: **none** (existing `chatbotMessenger` /
`whatsappChannel` gate the channels). Tests: `npm run test:phase4`
(76 assertions, mock Graph + local crawl site). Finisher 26 Dec 2026:
frontend↔backend reconciled (canonical lead statuses, 5 MB upload,
canonical snippet, masked channel ids, blank-token reconnect) and
FULL LIVE proven — fresh PostgreSQL :5401 (15 migrations), backend
prod :5400, frontend prod :3400, mock Graph + local crawl site,
71/71 live assertions. Real Meta Page/number round-trip = Phase 5.


## Answering process — how the bot answers (owner-locked, 17 Dec 2026)

No preset/hardcoded answer wording. Every informational, problem or
product question runs the same process:

```
Customer tells a human problem / asks a question (Bangla / English / Banglish)
        |
        v
1. Saved FAQ check — is this the SAME question as a stored FAQ question?
   (exact, or meaning-match above the confidence threshold, still fresh,
    live facts re-checked) ---- YES ---> stored answer is reused
        | NO / stale / expired
        v
2. AI reads the problem and makes CORE WORDS + entities + several
   core product/search queries (keyword fallback if AI is off/fails;
   Banglish synonyms applied, e.g. dam = price, ase = available)
        |
        v
3. Those queries search the SAVED QUICK INDEX together:
   memory chunks + product index + FAQ  (merged, deduped, ranked, capped)
   + live route/connector facts for changing data (price/stock/delivery)
        |
        v
4. ALL matched saved data goes back to the AI
        |
        v
5. AI writes ONE unified answer from that data only (no invented facts;
   product cards/actions stay; sources are stored internally)
        |
        +-- match confidence too low? -> AI asks ONE clarifying question
        |                                instead of guessing
        v
6. Learning: the Q/A is logged. When the same question repeats enough,
   is old enough, and accuracy (thumbs up/down + confidence) is high
   enough, it becomes a candidate FAQ. Approval is ON by default:
   owner/client approves before it goes live. Then most answers come
   from FAQ — and a NEW question always runs steps 2-5 again.
```

Rules that never break:

- A stored answer is reused **only** on a matched stored question.
- Price/stock/order/delivery facts are **never reused stale**: a stored
  answer containing them is re-fetched live (connector routes / shop)
  and verified, or the full process runs and refreshes the FAQ entry
  (answer + expiry + validation time).
- Expired FAQ is never reused; the pipeline re-runs and refreshes it.
- Deterministic wording remains only inside money/order/security steps
  (cart, order, gift, lead capture, tracking verification) — never as
  informational answers.
- Thumbs up/down (`POST /api/chat/feedback`, using `answerLogId` from
  the chat reply) feeds the accuracy score used for FAQ promotion.
- Banglish synonym memory is per client, seeded (dam=price, ase=available,
  nai=unavailable, kinbo=buy, ferot=return, …), editable in Owner Console
  and Client Portal; learned suggestions wait as candidates until approved.
- All thresholds/toggles are settings (`answering_*`, Settings →
  "Answering & learning" section, platform + per client). No licence keys.

Owner API: `GET/POST /api/dev/clients/:id/faq`, `PATCH/DELETE
/api/dev/clients/:id/faq/:faqId`, `POST .../faq/:faqId/approve|reject|
disable|enable`, `GET .../learning-logs`, `GET/POST .../synonyms`,
`PATCH/DELETE .../synonyms/:synId`, `POST .../synonyms/:synId/approve|
reject|disable`, `GET .../answering` (summary + effective settings).
Portal API mirrors it at `/api/portal/faq`, `/api/portal/learning-logs`,
`/api/portal/synonyms`, `/api/portal/answering` (staff writes, viewer reads).
Chat replies carry `answerLogId`/`feedbackId`, `faqEntryId` and
`answering: {kind: faq|answer|clarify, confidence}` for the frontend
thumbs buttons. Tests: `npm run test:answering`.

### Answering quality loop (Phase 6, backend, no licence keys)

Measures the locked process above; never changes it. Owner per-client
(`/api/dev/clients/:id/...`) and portal (`/api/portal/...`, viewer reads,
staff writes) mirrors:

- `GET .../answering/analytics?days=30` (alias `.../quality/analytics`):
  thumbs accuracy + feedback coverage, avg confidence + buckets,
  unanswered funnel (asked/answered/faq-hit/clarify/none + unanswered
  open/resolved/occurrences/top), clarify rate, FAQ
  candidate/approved/disabled/rejected + ready/stale/duplicate counts,
  synonym counts, usage vs monthly cap, daily trend, and own-key AI cost
  visibility: provider/model, `keySource` client-own/platform/none,
  estimated AI calls + tokens per client. It is an estimate for
  visibility, never a bill — the client's own key is billed by their
  provider; an estimated amount appears only when the caller passes
  `inputRatePer1M`/`outputRatePer1M` (+`currency`). Owner cross-client:
  `GET /api/dev/quality/analytics`. Clarify/none outcomes are now logged
  (log-only, never candidate FAQ) so the funnel is real.
- `POST .../faq/bulk {action: approve|reject|disable|enable, ids[]}` (or
  `where:{status, promotionReady?, search?}`), per-id results, max 100.
  FAQ create/update/list carry non-blocking `duplicateWarnings[]`;
  `GET .../faq/duplicates?threshold=0.82` lists duplicate pairs.
- `GET .../synonyms?search=&status=&language=&source=&canonical=` and
  `GET .../synonyms/summary` (counts by status/language/source).
- Golden set: 50 seeded questions per business type
  (ecommerce/informative/school/apartment/webcraft/generic, EN+BN, seeded
  kind+keyword expectations). `GET .../golden-set[?businessType=]`,
  `POST .../golden-set/run {businessType?, limit?, questions?}` runs the
  locked pipeline with learning skipped, stores the report
  (`golden_set_runs`, migration `20261228000000_phase6_quality`), returns
  accuracy + per-question results; wrong answers carry FAQ/synonym/
  knowledge fix suggestions. `GET .../golden-set/runs[/:runId]` reopens
  reports; `POST .../golden-set/fix-suggestions/apply {suggestions[]}`
  saves reviewed suggestions as **candidates only** (FAQ needs a written
  answer). Tests: `npm run test:phase6`.

## PWA offline queue sync (§18.10, backend)

The frontend PWA queues draft writes offline and replays them on
reconnect through `POST /api/portal/offline-sync` (portal staff+, own
client) or `POST /api/dev/offline-sync` (owner). Each operation carries
a client-generated `idempotencyKey`; the server stores the processed
key + request hash + result (`offline_sync_operations`, 30-day
retention, additive migration `20261222000000`) and returns the stored
result on replay — no duplicate settings/reply/memory drafts. Kinds:
`settings-draft` (registry draft, secrets stripped), `reply-draft`
(FAQ candidate only), `memory-draft` (knowledge draft only); publish
and approve stay online. Updates may send `baseVersion`; a stale
version is `409 VERSION_CONFLICT` with the server version/state and no
overwrite. Licence, billing/cap, channel, client/user, connector and
test endpoints explicitly reject the offline-queued flag
(`x-offline-queued: 1` / `offlineQueued:true`) with
`409 OFFLINE_QUEUED_NOT_ALLOWED`. Full contract: API-CONTRACT.md.
Licence keys added: none. No new env keys.


## Phase 8 — Scale/security hardening (26 Dec 2026, backend, no licence keys)

Licence keys added in Phase 8: **none.** Migration
`20261229000000_phase8_scale_security` is additive only (new
`revoked_tokens` table + client-list index); deploy backend-first as usual
(migrate deploy runs in the build). No WebCraft catalog change.

**Durable state (was process-memory, reset on restart / diverged per
instance):**

- **Webhook + channel dedupe** — envelope claims already used
  `webhook_events`; Phase 8 also persists per-event claims (FB comment /
  FB message / WhatsApp message, key includes clientKey so the same Meta
  id under two clients never collides) and the legacy env-Facebook claims
  there. A delivery that FAILED may be reclaimed by a Meta retry; a
  processed one dedupes forever (rows cleaned after 30 days). Stored
  payloads are secret-redacted and size-capped.
- **Owner token revocation** — logout writes the token's SHA-256 hash to
  `revoked_tokens` (never the token). Owner routes check the DB directly;
  other guards read a cache refreshed at startup and every
  `REVOCATION_CACHE_TTL_MS` (30 s), so revocation survives restart and
  propagates between instances within ~30 s.
- **Rate buckets** — public per-(client, IP) fixed-window buckets persist
  in `rate_limit_buckets` with atomic increment (window start is part of
  the unique key). Owner (`dev-login`) and portal (`portal-login`) login
  lockouts persist there too. DB unavailable = bounded in-memory fallback
  (fail-open, never lock everyone out on a DB blip).
- **XFF spoofing** — `trust proxy` is no longer `true`: default **1 hop**
  (`TRUST_PROXY`, Dokploy/Traefik). Rate limits, lockouts and audit read
  the trusted `req.ip` only, never the raw `x-forwarded-for` header, so a
  spoofed XFF prefix cannot mint a fresh identity. Set `TRUST_PROXY=false`
  if the backend is ever exposed directly.
- **Strict domain default** — `DOMAIN_ALLOWLIST_STRICT` unset now means
  strict in production, relaxed in development. No-Origin calls on a
  domain-allowlisted client are refused unless they present the verified
  client secret (server SDK). Explicit `false` opts out (warned).
  A client with an EMPTY allowlist still allows all origins (legacy
  back-compat) — owner-created clients always carry a domain; check the
  client list for `domain: null` rows and set one.
- **CORS production warning** — with `CORS_ORIGINS` unset in production,
  startup logs and Owner Console system status (`securityWarnings`) warn
  that any Origin is reflected with credentials (widget requirement;
  public surfaces stay domain-guarded). Set `CORS_ORIGINS` to frontend +
  widget origins to restrict. Warnings also cover `TRUST_PROXY=true`,
  strict opt-out, `LICENSE_MODE` not enforce, plain `DEV_PASSWORD`.
- **Audit pagination/filters** — `GET /api/dev/audit` accepts `page`,
  `pageSize`/`limit` (default 50, max 200), `clientKey`, `actorType`, `action`,
  `actionPrefix`, `entity`, `search`, `from`, `to`; `data` stays an array,
  `pagination` (+ top-level `total`/`counts`) rides alongside. Audit metadata is secret-redacted before
  storage and on read.
- **Client list pagination/search** — `GET /api/dev/clients` (and admin
  `GET /api/admin/clients`) accept canonical `page`, `pageSize`/`limit`
  (default 100, max 500), `q`/`search` (name/clientKey/businessType),
  plus owner-side `status`, `mode`, `businessType`; `data` stays an array
  with `pagination` (+ top-level `total`/`counts`) alongside. Session counts group only the page's clients. Verified at
  500 seeded clients (search/filter/page timings in `test:phase8`).
- **Secrets** — audit metadata, settings-registry drafts (deep, nested
  values included), stored webhook payloads and memory-audit reads are
  secret-redacted (secret-named keys + Bearer/`sk-`/JWT/query-token
  shapes). Sample docs (README/API contract/`.env.example`/connect guides)
  grep clean for real-looking secrets; the suite re-checks every run.

**Single-instance constraint — removed where it mattered, documented where
it remains.** Dedupe, revocation, rate buckets and lockouts are DB-backed,
so multiple API instances behind the proxy are safe for those. Still
per-instance (run ONE instance for these, or accept the noted effect):
background schedulers (mirror poll, website-memory refresh, product-index
sync — set their interval env to `0` on extra instances or they duplicate
sync work); in-flight conversational flow state (order/gift/returns
steps, listing/session context — a mid-flow customer landing on another
instance restarts that flow, no data loss); OAuth state nonces (15 min,
connect flow must return to the same instance); channel activity debug
log; and short caches (licence/settings/guard-info ≤30 s, revocation
≤30 s on non-owner guards).

## Media library (2 Jan 2027, licence keys: none)

Permanent per-client file library (School media pattern, multi-client):
portal staff / owner upload images and documents once, copy the stable
public URL anywhere, bulk-download, bulk-delete (max 200, partial failures
reported), and Change URL for **selected files only** (preview first;
exact copies in that client's settings are updated and counted separately;
unselected files are never touched and there is no global rewrite).
Files never expire and are never auto-deleted — only an explicit delete
removes them. Accepted (magic-byte checked, declared type never trusted,
10 MB/file): PNG/JPEG/WebP/GIF, PDF, `.txt`, `.md`, `.csv`, `.json`,
`.docx`. Files are public by their unguessable uuid URL
(`<base>/<clientKey>/<uuid>.<ext>`, served at `/media-files`, CORS `*`) —
never upload secrets or private documents.

- **API** — portal (own client; viewer reads, staff writes):
  `GET /api/portal/media?page&limit&search`,
  `GET /api/portal/media/storage-usage`,
  `POST /api/portal/media/upload` (multipart field `file`; `POST /api/portal/media` alias),
  `GET /api/portal/media/:mediaId/download`,
  `POST /api/portal/media/bulk-delete` `{ids}`,
  `POST /api/portal/media/change-urls` `{ids,newBase,preview}`.
  Owner mirror: `/api/dev/clients/:id/media…` (`:id` = client id or clientKey).
- **Storage cap** — client setting `client_storage_cap_mb`
  (Settings registry → Client limits; blank/0 = unlimited). Over-cap
  uploads are refused `413 STORAGE_CAP_EXCEEDED` before anything is
  written; existing files are never deleted to make room.
  `storage-usage` returns `{usedBytes, usedMb, capMb, capBytes, percent,
  fileCount, unlimited}` (`capMb/capBytes/percent` are `null` when unlimited).
- **Volume (important)** — bytes live in `MEDIA_STORAGE_DIR`
  (default `storage/media` under the app folder), metadata in the
  `media_files` table. In Dokploy, mount a **persistent volume** at that
  path (e.g. set `MEDIA_STORAGE_DIR=/app/storage/media` and mount the
  volume at `/app/storage/media`) **before** the first upload, or every
  redeploy wipes the files while their database rows/links survive
  (download then answers `MEDIA_FILE_MISSING`). Mounting a fresh volume
  later hides files already in the folder — copy them into the volume
  first. With the volume mounted, files survive redeploys.
- **Public base** — `MEDIA_PUBLIC_BASE_URL` is the full base
  (e.g. `https://chatbotapi.webcraft.com.bd/media-files`, or a CDN/storage
  domain serving the same path); blank = `BACKEND_PUBLIC_URL` +
  `/media-files`. Changing domain later: serve the same path from the new
  domain, then Change URL (selected files, preview → apply).
- Test: `npm run test:media` (after `npx tsc`; no DB needed).

## ENV KEYS (complete)

Every key in `.env.example` appears in the tables below and vice versa
(re-verified 17 Dec 2026 settings/email + own-client round; MEDIA_STORAGE_DIR/MEDIA_PUBLIC_BASE_URL added 2 Jan 2027, no licence keys). "Conditional" =
required only when that feature/mode is used. Placeholder examples only —
never commit real values. The three pairings that cause most setup
failures:

- Licence key per client: embedded **↔ parent product project licence key**;
  standalone **↔ own chatbot project licence key**; admin-only **↔ none**.
  Bound hashed per client; no global `WEBCRAFT_LICENSE_KEY` (legacy fallback).
- `SHOP_CONFIG_SECRET` (chatbot) **↔** `CHATBOT_CONFIG_SECRET` (shop server)
  — identical value.
- `CHATBOT_CLIENT_KEY` / portal client key **↔** widget
  `NEXT_PUBLIC_CHATBOT_KEY` — identical value (public embed value).
- `PORTAL_SSO_SECRET` (chatbot) **↔** `PORTAL_SSO_SECRET` (host app server)
  — identical value, server-only.

### Core / database

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `PORT` | Optional | Chatbot server .env | Operator | — | Public | `5400` | Defaults to 5400. Wrong port = Dokploy/proxy cannot reach the service; keep 5400. |
| `NODE_ENV` | Optional | Chatbot server .env | Operator | — | Public | `development` | Unset = development behaviour (looser guards). Production must be `production`. |
| `DATABASE_URL` | Required | Chatbot server .env | Operator | — | Secret | `"postgresql://user:password@localhost:5401/chatbot?schema=public"` | No database = service cannot start / health 503. Wrong credentials = same. |
| `BACKEND_PUBLIC_URL` | Optional | Chatbot server .env | Operator | Backend API origin | Public | `https://chatbotapi.example.com` | THIS backend API origin for embed/install snippets. Pair example: `BACKEND_PUBLIC_URL=https://chatbotapi.webcraft.com.bd` + `FRONTEND_URL=https://chatbot.webcraft.com.bd`. Wrong value = snippets point at the wrong host. |
| `FRONTEND_URL` | Optional | Chatbot server .env | Operator | Frontend origin (chatbotFrontend, port 3400) | Public | `https://chatbot.example.com` | Interface origin (home/owner/portal). Set = backend `/admin` `/portal` `/setup` redirect there; unset = plain pointer message. Backend `/` and `/api` always plain server-running text. |
| `PUBLIC_BASE_URL` | Optional | Chatbot server .env | Operator | Legacy alias of `BACKEND_PUBLIC_URL` | Public | `(blank)` | Legacy alias only — prefer `BACKEND_PUBLIC_URL`. A frontend-looking value (`chatbot.*`) is treated as the frontend and warned about in the startup log, never used for embed snippets. |
| `CHATBOT_FRONTEND_URL` | Optional | Chatbot server .env | Operator | Legacy alias of `FRONTEND_URL` | Public | `(blank)` | Legacy alias only — prefer `FRONTEND_URL`. |
| `CORS_ORIGINS` | Optional | Chatbot server .env | Operator | Frontend origin + every client site running the widget | Public | `(blank)` | Unset = reflect any browser Origin with credentials (never `*`), so frontend `credentials:"include"` and widgets on arbitrary client sites work. Set = only listed origins (+ `FRONTEND_URL` + loopback) reflected; a forgotten widget/frontend origin is blocked by the browser ("failed to fetch"). |
| `PUBLIC_RATE_LIMIT_PER_MIN` | Optional | Chatbot server .env | Operator | — | Public | `300` | Default 300/min per client/IP. Too low = real customers get 429; too high = weaker abuse guard. |
| `DOMAIN_ALLOWLIST_STRICT` | Optional | Chatbot server .env | Operator | — | Public | `(unset)` | Phase 8 strict-by-default: unset = strict in production, relaxed in development. Strict refuses no-Origin/Referer calls on domain-allowlisted clients unless the verified client secret is presented (SDK). Explicit `false` opts out (production startup warns); `true` forces strict anywhere. |
| `TRUST_PROXY` | Optional | Chatbot server .env | Operator | — | Public | `1` | Reverse-proxy hops trusted for client IP (rate limits, login lockouts, audit). `1` = Dokploy/Traefik: IP is the XFF entry that proxy appended; spoofed earlier entries ignored. `false` = directly exposed (XFF ignored). `true` = trust whole XFF chain (production warns). Number = hops; or IP/CIDR list. |
| `REVOCATION_CACHE_TTL_MS` | Optional | Chatbot server .env | Operator | — | Public | `30000` | How often each instance reloads durable owner-token revocations (`revoked_tokens`) into cache. Owner routes also check the DB directly (logout immediate there). |
| `CHATBOT_TIMEZONE` | Optional | Chatbot server .env | Operator | — | Public | `Asia/Dhaka` | Default Asia/Dhaka. Wrong zone = flash-sale/delivery dates quoted in the wrong timezone. |
| `SUPPORT_CONTACT_TEXT` | Optional | Chatbot server .env | Operator | — | Public | `Please contact our support team for help with this.` | Fallback human-handoff text is generic/empty. |
| `SUPPORT_CONTACT_URL` | Optional | Chatbot server .env | Operator | — | Public | `(blank)` | Handoff message has no contact link. |

### Admin / security

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `CHATBOT_ADMIN_KEY` | Conditional | Chatbot server .env | Operator | — | Secret | `change-me-long-random` | Server service key (server-to-server header auth; no human login UI since V7). Service-key admin fails closed (503) when blank — by design. Wrong key = admin API 401. |
| `CHATBOT_ALLOW_INSECURE_ADMIN` | Optional | Chatbot server .env | Operator | — | Public | `false` | Local-dev-only escape hatch. `true` in production is ignored/refused; never enable live. |
| `DEV_USERNAME` | Conditional | Chatbot server .env | Operator | — | Public | `developer` | Developer console login stays off until username + password hash + token secret are set. |
| `DEV_PASSWORD_HASH` | Conditional | Chatbot server .env | Operator | Generate: `npm run hash-password` | Secret | `scrypt:<salt>:<hash>` | Preferred developer credential (scrypt hash, colon form). In Dokploy/compose a $ form is mangled by variable interpolation — use colon form or escape $$. |
| `DEV_PASSWORD` | Optional | Chatbot server .env | Operator | — | Secret | `(blank)` | Plaintext fallback for developer login; flagged in System status. Prefer DEV_PASSWORD_HASH. |
| `DEV_TOKEN_SECRET` | Conditional | Chatbot server .env | Operator | — | Secret | `<long-random-secret>` | Developer session tokens cannot be signed/verified = developer login off. |
| `DEV_TOKEN_TTL_HOURS` | Optional | Chatbot server .env | Operator | — | Public | `8` | Default 8h developer session lifetime. |
| `SETTINGS_ENCRYPTION_KEY` | Conditional | Chatbot server .env | Operator | Pair: same value must stay for the life of stored secrets; back it up separately | Secret | `<64-hex-chars-or-long-random-secret>` | Production refuses to store channel/settings secrets without it (or CHANNEL_ENCRYPTION_KEY). Changing it later = previously stored secrets cannot be decrypted; re-enter them. |
| `VAPID_PUBLIC_KEY` | Conditional | Chatbot server .env | Operator | Pair: `VAPID_PRIVATE_KEY` (generate once: `npm run generate-vapid`) | Public | `` | Web-push sender + dashboard bell; unset = bell shows "not set up yet", no push delivered. |
| `PUSH_TIMEOUT_MS` | Optional | Chatbot server .env | Operator | — | Public | `10000` | Push-service request timeout (clamped 1000–30000). |
| `VAPID_PRIVATE_KEY` | Conditional | Chatbot server .env | Operator | Pair: `VAPID_PUBLIC_KEY`; keep stable | Secret | `` | Changing it invalidates existing push subscriptions. |
| `VAPID_SUBJECT` | Optional | Chatbot server .env | Operator | — | Public | `mailto:you@example.com` | Contact shown to push services. |
| `CHANNEL_ENCRYPTION_KEY` | Conditional | Chatbot server .env | Operator | Pair: keep stable; back up separately from DB | Secret | `<64-hex-chars-or-long-random-secret>` | Per-client Facebook/WhatsApp tokens cannot be stored (never plaintext). Falls back to SETTINGS_ENCRYPTION_KEY. Changing it = stored channel tokens undecryptable; reconnect channels. |

### WebCraft licence

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `WEBCRAFT_LICENSE_KEY` | Deprecated legacy fallback — leave unset | Chatbot server .env | Operator | Per-client bound key is primary: embedded = parent project key, standalone = own project key, admin-only = none | Secret | `(blank)` | Unset is correct: per-client hashed keys authenticate provision/push/report/drift. Set only as temporary fallback for unbound legacy clients; never overrides a bound key. |
| `WEBCRAFT_AUTO_PROVISION` | Optional | Chatbot server .env; issued in WebCraft | Operator (WebCraft issues) | WebCraft project licence | Public | `false` | Default false (locked owner model): create clients in the Owner Portal first; unknown-client push = 404 CLIENT_NOT_FOUND. True = legacy auto-create on first push, pushed features seed once. |
| `WEBCRAFT_CONTACT_URL` | Optional | Chatbot server .env | Operator | — | Public | `https://webcraft.com.bd/contact` | Blank/invalid (non-http) = default https://webcraft.com.bd/contact used for the public-home CTA. Owner: verify exact WebCraft contact path. |
| `CHATBOT_LOCK_UNTIL_FIRST_SYNC` | Optional | Chatbot server .env; issued in WebCraft | Operator (WebCraft issues) | WebCraft project licence | Public | `true` | Default true: WebCraft-managed client stays locked until first push. False = may serve before WebCraft grants anything. |
| `LICENSE_MODE` | Required | Chatbot server .env; issued in WebCraft | Operator (WebCraft issues) | WebCraft project licence | Public | `enforce` | **Missing = `open` in code (chatbot always on) — dangerous.** Production must be `enforce`. |
| `LICENSE_FEATURES` | Conditional | Chatbot server .env; issued in WebCraft | Operator (WebCraft issues) | WebCraft project licence | Public | `chatbot,chatbotImageSearch,chatbotReturns,chatbotStockAlerts,chatbotShopping,chatbotGift,chatbotMessenger,whatsappChannel` | Single-client .env licence: features not listed are off (incl. master `chatbot`). Managed clients get features from the Owner Portal instead. |
| `LICENSE_STATUS` | Conditional | Chatbot server .env; issued in WebCraft | Operator (WebCraft issues) | WebCraft project licence | Public | `ACTIVE` | Single-client .env licence status. Not ACTIVE/TRIAL/PAST_DUE = locked. |
| `LICENSE_VALID_UNTIL` | Optional | Chatbot server .env; issued in WebCraft | Operator (WebCraft issues) | WebCraft project licence | Public | `(blank)` | Single-client .env expiry. Past date = locked (PAST_DUE grace excepted). Blank = no expiry. |
| `LICENSE_CACHE_TTL_MS` | Optional | Chatbot server .env; issued in WebCraft | Operator (WebCraft issues) | WebCraft project licence | Public | `30000` | Default 30000. Licence rows cached this long; a WebCraft push clears the cache instantly. |
| `CHATBOT_CLIENT_KEY` | Deprecated legacy (single-shop default client) | Chatbot server .env; issued in WebCraft | Operator (WebCraft issues) | **Pair: widget `NEXT_PUBLIC_CHATBOT_KEY` must equal this clientKey** (per-client keys live in DB in multi-client mode) | Public | `demo-client-key-change-me` | Default/single client key the widget sends. Wrong value = widget refused for that client. |

### Shop connector

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `SHOP_API_BASE_URL` | Deprecated legacy (single-shop connector fallback; per-client connector in DB wins) | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `http://localhost:5100/api` | No shop API = no live products/prices/stock/shipping; knowledge-only clients may leave the connector unconfigured. |
| `SHOP_API_KEY` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Secret | `(blank)` | Only if the shop API requires a key; wrong key = shop calls 401 and answers degrade. |
| `SHOP_CONFIG_SECRET` | Conditional | Chatbot server .env; values from the shop API | Operator | **Pair: shop server `CHATBOT_CONFIG_SECRET` must be the identical value** | Secret | `(blank)` | Secret chatbot_* settings cannot be fetched from the shop; AI/search secrets fall back to DB/.env. |
| `SETTINGS_CACHE_TTL_MS` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `60000` | Default 60000. Longer = settings changes take longer to appear. |
| `SHOP_CHATBOT_CONFIG_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/site-settings/chatbot-config` | Wrong path = secret settings fetch 404s (falls back to DB/.env). |
| `SHOP_SETTINGS_ADMIN_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/site-settings/admin` | Wrong path = admin settings write-through to the shop fails (shown as error, not saved locally). |
| `SHOP_AUTH_ME_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/auth/me` | Wrong path = shop-JWT admin login cannot be verified. |
| `SHOP_PRODUCT_SEARCH_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/products?search={query}` | Wrong path/shape = product search finds nothing. |
| `SHOP_PRODUCT_DETAIL_SLUG_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/products/slug/{slug}` | Product detail by slug fails. |
| `SHOP_PRODUCT_DETAIL_ID_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/products/publicId/{id}` | Product detail by id fails (cards/reviews/tracking context degrade). |
| `SHOP_CATEGORIES_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/categories/tree` | Category browsing/menu answers degrade. |
| `SHOP_BRANDS_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/brands` | Brand answers degrade. |
| `SHOP_FLASH_SALES_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/flash-sales` | Flash-sale answers missing/wrong. |
| `SHOP_COUPONS_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/coupons` | Legacy coupon list path; per-code eligibility below is what V4.3+ uses. |
| `SHOP_COUPON_ELIGIBILITY_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/coupons/coupon-eligibility/{code}` | Logged-in coupon validation fails. |
| `SHOP_COUPON_GUEST_ELIGIBILITY_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/coupons/guest/coupon-eligibility/{code}` | Guest coupon validation fails. |
| `SHOP_TRACKING_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/shipments/track/{trackingNumber}` | Public shipment tracking fails. |
| `SHOP_SETTINGS_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/site-settings` | Public shop settings (shipping/contact/chatbot_*) cannot be read; .env fallbacks used. |
| `SHOP_ORDER_TRACKING_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/orders/my-orders/track/{orderNumber}` | Logged-in order tracking fails. |
| `SHOP_PHONE_VERIFICATION_ENABLED` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `false` | Default false. True only if the shop really implements phone+order verification; wrongly true = guests hit a dead verify path. |
| `SHOP_ORDER_VERIFY_PATH` | Conditional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/orders/verify-track/{orderNumber}?phone={phone}` | Used only when phone verification is enabled. |
| `CART_ACTIONS_ENABLED` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `true` | Default true for the verified reference cart contract. False = chat degrades to product-page links, never a fake add. |
| `FIELD_MAP_JSON` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `(blank)` | Only for shops with different field names. Wrong map = blank product fields. |
| `SHIPPING_FALLBACK_INSIDE` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `70` | Fallback inside-city delivery fee when shop settings have none. Wrong = wrong fee quoted. |
| `SHIPPING_FALLBACK_OUTSIDE` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `130` | Fallback outside-city delivery fee. |
| `SHIPPING_FALLBACK_FREE_THRESHOLD` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `4000` | Fallback free-delivery threshold. |
| `SHOP_CURRENCY` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `BDT` | Default BDT. Wrong currency label on quoted prices. |
| `SHOP_TIMEOUT_MS` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `8000` | Default 8000. Too low = slow shop looks down; too high = chat hangs. |
| `SHOP_PRODUCT_STATUS_FILTER` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `ACTIVE` | Default ACTIVE. Empty/wrong = draft/archived products may be offered to customers. |
| `SHOP_PRODUCT_OOS_STATUS` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `OUT_OF_STOCK` | Status queried for out-of-stock/notify-me matching. |
| `SHOP_PARAM_STATUS` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `status` | Query-param name for status filter; wrong = filter ignored by that shop. |
| `SHOP_PARAM_CATEGORY` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `categoryName` | Query-param name for category filter. |
| `SHOP_PARAM_BRAND` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `brandName` | Query-param name for brand filter. |
| `SHOP_PARAM_MIN_PRICE` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `minPrice` | Query-param name for minimum price. |
| `SHOP_PARAM_MAX_PRICE` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `maxPrice` | Query-param name for maximum price. |
| `SHOP_PARAM_SORT` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `sortBy` | Query-param name for sorting. |
| `SHOP_PARAM_LIMIT` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `limit` | Query-param name for page size. |
| `SHOP_PRODUCT_LIST_LIMIT` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `12` | Products fetched per list call. |
| `SHOP_PARAM_PAGE` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `page` | Query-param name for pagination. |
| `SHOP_SOLUTION_CATALOG_LIMIT` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `100` | Catalogue snapshot ceiling for problem→solution matching. |
| `SHOP_SOLUTION_PAGE_SIZE` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `50` | Snapshot page size. |
| `SHOP_SOLUTION_DETAIL_CONCURRENCY` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `5` | Parallel detail fetches during snapshot; too high can overload the shop. |
| `SHOP_SOLUTION_FACTS_LIMIT` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `60` | Facts sent to the AI judge per question. |
| `SHOP_CATALOG_CACHE_MS` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `300000` | Catalogue snapshot cache lifetime. |
| `SHOP_RETURN_CREATE_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/return-requests/create` | Return-request creation endpoint on the shop. |
| `RETURN_CREATE_ENABLED` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `false` | Default false: returns recorded locally for support. True only when the shop endpoint + licence feature are live. |
| `SHOP_MY_ORDERS_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/orders/my-orders` | Reorder/my-orders lookup fails. |
| `SHOP_STOREFRONT_URL` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `(blank)` | Product-page links in reorder summaries are missing/relative. |
| `STOCK_ALERT_NOTIFY_ENABLED` | Optional | Chatbot server .env | Operator | — | Public | `true` | Real stock-alert sending; set `false` to hold every alert at `ready-pending-send`. |
| `STOCK_ALERT_NOTIFY_CHANNEL` | Optional | Chatbot server .env | Operator | — | Public | `auto` | auto/email/whatsapp/messenger by contact type; legacy log=auto, sms=no provider (stays pending). |
| `STOCK_ALERT_WHATSAPP_TEMPLATE` | Optional | Chatbot server .env | Operator | Approved WA template, one body parameter (product name) | Public | `` | Phone-contact stock alerts use this template (works outside 24h window); unset = 24h text only. |
| `STOCK_ALERT_WHATSAPP_TEMPLATE_LANG` | Optional | Chatbot server .env | Operator | — | Public | `en` | Template language code. |
| `SHOP_CART_GET_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/cart` | Cart-in-chat cannot read the cart. |
| `SHOP_CART_ADD_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/cart/addItems` | Cart-in-chat cannot add items. |
| `SHOP_REVIEWS_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/reviews/product/{id}` | Review-based answers unavailable (bot says so, never invents). |
| `SHOP_GUEST_ORDER_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/guest-checkout/place` | Messenger/guest ordering cannot place orders (lead + phone confirmation instead). |
| `SHOP_CHECKOUT_PATH` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `/checkout` | Checkout link in chat is wrong/missing. |
| `REVIEWS_CACHE_TTL_HOURS` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `12` | Review summary cache lifetime. |
| `CHATBOT_MENU_ENABLED` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `true` | .env fallback for tap-to-shop menu toggle. |
| `CHATBOT_MENU_JSON` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `(blank)` | Optional full menu override JSON. Invalid JSON = built-in menu. |
| `CHATBOT_GIFT_WRAP_STANDARD_FEE` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `(blank)` | Fallback standard wrap fee quote; shop server charges the real fee as an order line. |
| `CHATBOT_GIFT_WRAP_PREMIUM_FEE` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `(blank)` | Fallback premium wrap fee quote. |
| `SHOP_GIFT_ORDER_ENABLED` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `false` | Deprecated fallback only; the shop setting `chatbot_gift_order_enabled` wins. Gift wrap is always paid, never free. |
| `CHATBOT_LEAD_CAPTURE_ENABLED` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `true` | .env fallback for value-first lead capture toggle. |
| `CHATBOT_PRESET_LINES` | Optional | Chatbot server .env | Operator | — | Public | _(empty)_ | Platform-default preset-lines JSON array; per-client `chatbot_preset_lines` setting wins, else businessType defaults. |
| `CONNECTOR_TIMEOUT_MS` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `8000` | Generic REST connector fetch timeout (default 8000). |
| `CONNECTOR_ALLOW_PRIVATE` | Optional | Chatbot server .env; values from the shop API | Operator | Shop backend API | Public | `false` | Default false: connector baseUrl to private/local addresses blocked in production (SSRF guard). True only for a trusted internal service. |

### AI / embeddings / vision

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `AI_PROVIDER` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `openai-compatible` | openai-compatible|gemini|anthropic. Wrong provider = AI calls fail, template fallback answers. |
| `AI_MODEL` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `gpt-4o-mini` | Chat model name. Wrong model = provider errors, template fallback. |
| `AI_API_KEY` | Conditional | Chatbot server .env; key from AI provider console | Operator | Pair: provider account key; also used for embeddings/vision derivation | Secret | `(blank)` | Blank = deterministic template answers from shop data (no AI composition, no provider embeddings). Wrong key = same fallback after errors. |
| `AI_BASE_URL` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `https://api.openai.com/v1` | OpenAI-compatible base URL. Wrong = AI calls 404/fail. |
| `AI_VISION_MODEL` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `(blank)` | Optional picture-search override; blank = derived from AI_PROVIDER/AI_MODEL. |
| `AI_TIMEOUT_MS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `25000` | Default 25000. Too low = slow AI answers cut off to fallback. |
| `AI_429_COOLDOWN_MS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `60000` | After a provider 429, template fallback for this long (quota guard). |
| `CHATBOT_EMBEDDING_MODEL` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `(blank)` | Optional embedding override; blank = derived (Gemini/OpenAI) or local TF-IDF. |
| `EMBEDDING_DIMENSIONS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `768` | Stored vector size; 0 = provider default. Changing it requires re-embedding. |
| `EMBEDDING_RETRY_MS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `3600000` | After an embeddings failure, provider left alone this long (local matcher meanwhile). |
| `EMBEDDING_TIMEOUT_MS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `30000` | Embedding request timeout. |
| `PRODUCT_INDEX_SYNC_INTERVAL_MS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `1800000` | Product-index background re-sync interval. |
| `PRODUCT_INDEX_SYNC_CEILING` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `5000` | Runaway guard for one sync, not a feature limit. |
| `PRODUCT_INDEX_CANDIDATES` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `30` | Top index candidates sent toward the AI judge. |
| `PRODUCT_INDEX_AI_ENRICH` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `false` | Optional AI 'helps with' enrichment during sync; off = deterministic extraction. |
| `PRODUCT_INDEX_JUDGE_LIMIT` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `10` | Candidates the AI judge reads per question. |
| `PRODUCT_INDEX_VERIFY_MS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `21600000` | Re-read product detail at most this often for description-only edits. |
| `PRODUCT_INDEX_VERIFY_BATCH` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `50` | Max products verified per sync. |
| `PRODUCT_INDEX_MIN_SYNC_GAP_MS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `60000` | Chat traffic never re-triggers a sync inside this gap. |
| `SOLUTION_CACHE_MS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `600000` | Need-brief/judge cache; prices/stock always re-read live. 0 = off. |
| `WEB_SEARCH_PROVIDER` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `none` | none|tavily|brave for product-usefulness web facts. none = graceful fallback. |
| `WEB_SEARCH_API_KEY` | Conditional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Secret | `(blank)` | Required only when a web-search provider is chosen. |
| `WEB_SEARCH_API_URL` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `(blank)` | Provider endpoint override. |
| `USEFULNESS_CACHE_TTL_DAYS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `30` | Cached usefulness text lifetime. |
| `CHATBOT_AI_INSTRUCTIONS` | Optional | Chatbot server .env; key from AI provider console | Operator | AI provider account | Public | `(blank)` | Owner instructions appended to the AI SOP; can never override grounding/privacy/verification. |

### Facebook

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `META_APP_ID` | Optional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Pair: identical value in FB_APP_ID | Public | `<meta-app-id>` | Meta-console naming. The service reads FB_APP_ID — set FB_APP_ID to this same value or Facebook connect stays unconfigured. |
| `META_APP_SECRET` | Optional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Pair: identical value in FB_APP_SECRET | Secret | `<meta-app-secret>` | Meta-console naming. The service reads FB_APP_SECRET — set FB_APP_SECRET to this same value or webhook HMAC/OAuth fail. |
| `FB_APP_ID` | Conditional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Pair: Meta app ID (= META_APP_ID) | Public | `<same-as-META_APP_ID>` | Facebook OAuth connect cannot start (503 with fix text). |
| `FB_APP_SECRET` | Conditional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Pair: Meta app secret (= META_APP_SECRET) | Secret | `(blank)` | Webhook signature verification + OAuth code exchange fail; channel inert/fail-closed. |
| `FB_OAUTH_REDIRECT_URI` | Conditional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Meta app / Facebook Page | Public | `https://chatbot.example.com/portal` | OAuth connect needs it; must exactly match the Meta app's Valid OAuth Redirect URIs or Meta refuses the dialog. |
| `FB_OAUTH_DIALOG_BASE_URL` | Optional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Meta app / Facebook Page | Public | `https://www.facebook.com/v21.0/dialog/oauth` | OAuth dialog base override (Graph version). |
| `FB_PAGE_ID` | Optional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Meta app / Facebook Page | Public | `(blank)` | Legacy single-Page fallback. V6 per-client Pages are connected in the portal and stored encrypted; wrong legacy value can misroute the fallback. |
| `FB_PAGE_ACCESS_TOKEN` | Optional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Meta app / Facebook Page | Secret | `(blank)` | Legacy single-Page token fallback. Prefer per-client portal connect (encrypted at rest). Never put in shop settings. |
| `FB_WEBHOOK_VERIFY_TOKEN` | Conditional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Pair: identical value typed into the Meta app webhook settings | Secret | `(blank)` | Meta webhook verification fails; no comment/Messenger events. |
| `FB_GRAPH_BASE_URL` | Optional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Meta app / Facebook Page | Public | `https://graph.facebook.com/v21.0` | Graph API base/version override. |
| `FB_AUTO_REPLY_ENABLED` | Optional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Meta app / Facebook Page | Public | `true` | Default true: comment replies on. False = no comment replies at all (Messenger still needs chatbot_fb_enabled). |
| `CHATBOT_FB_ENABLED` | Optional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Meta app / Facebook Page | Public | `false` | .env fallback for Messenger channel master toggle; default false until explicitly enabled. |
| `MESSENGER_ORDER_ENABLED` | Optional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Meta app / Facebook Page | Public | `false` | Default false: Messenger orders become lead + phone confirmation, never a fake order. |
| `CHANNEL_GRAPH_TIMEOUT_MS` | Optional | Chatbot server .env; values from Meta app console | Operator (client owns the Page) | Meta app / Facebook Page | Public | `10000` | Meta Graph request timeout for channel calls. |

### WhatsApp

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `WHATSAPP_APP_SECRET` | Conditional | Chatbot server .env or per-client in portal; values from Meta console | Operator / client | Pair: Meta app secret for the WhatsApp app | Secret | `<whatsapp-app-secret>` | WhatsApp webhook HMAC verification fails/inert. Falls back to FB_APP_SECRET when the same Meta app serves both. |
| `WHATSAPP_VERIFY_TOKEN` | Conditional | Chatbot server .env or per-client in portal; values from Meta console | Operator / client | Pair: identical value typed into Meta WhatsApp webhook settings | Secret | `<random-verify-token-you-invent>` | WhatsApp webhook verification fails. Falls back to FB_WEBHOOK_VERIFY_TOKEN. |
| `WHATSAPP_PHONE_NUMBER_ID` | Optional | Chatbot server .env or per-client in portal; values from Meta console | Operator / client | Meta WhatsApp Business account | Public | `<whatsapp-phone-number-id>` | Reference/single-number value. V6 routing is per-client: each client's phone_number_id is saved in the portal; webhook events route by it. |
| `WHATSAPP_ACCESS_TOKEN` | Optional | Chatbot server .env or per-client in portal; values from Meta console | Operator / client | Meta WhatsApp Business account | Secret | `<whatsapp-access-token>` | Reference only — per-client tokens are entered in the portal and stored encrypted (CHANNEL_ENCRYPTION_KEY). Do not rely on a shared env token for multi-client. |

### Portal / SSO

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `PORTAL_SESSION_TTL_HOURS` | Optional | Chatbot server .env + host app server env | Operator / WebCraft | Host app (WebCraft-built site) server | Public | `168` | Portal login session lifetime (default 24h). Shorter = owners log in more often; longer = stolen-token window grows. |
| `PORTAL_INVITE_TTL_HOURS` | Optional | Chatbot server .env + host app server env | Operator / WebCraft | Host app (WebCraft-built site) server | Public | `72` | Owner/staff invite link lifetime (default 168h = 7 days). Expired invite = re-provision/re-invite to get a fresh link. |
| `PORTAL_PASSWORD_MIN_LENGTH` | Optional | Chatbot server .env | Operator | — | Public | `8` | Minimum length for preset/default and changed portal passwords (clamped 6–64). |
| `PORTAL_SSO_SECRET` | Conditional | Chatbot server .env + host app server env | Operator / WebCraft | **Pair: host app server `PORTAL_SSO_SECRET` must be identical** (signs HS256 tokens; never in browser) | Secret | `<long-random-secret>` | Portal SSO from the host app cannot be verified = SSO login refused (email/password portal login still works). Wrong value = every SSO token rejected. |

### Storage / media

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `MEDIA_STORAGE_DIR` | Optional | Chatbot server .env + Dokploy volume | Operator | Dokploy volume mount at same path | Public | `/app/storage/media` | Permanent media-library folder (default `storage/media`). No volume = redeploys wipe files, rows/links survive. Mount before first upload; a fresh mount hides existing files. |
| `MEDIA_PUBLIC_BASE_URL` | Optional | Chatbot server .env | Operator | Domain/CDN serving the same path | Public | `https://chatbotapi.example.com/media-files` | Full public base for media URLs. Blank = `BACKEND_PUBLIC_URL` + `/media-files`. Wrong = copied URLs 404 (fix with Change URL). |
| `IMAGE_STORAGE_PROVIDER` | Optional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Public | `local` | local|cloudinary|s3 for picture-search uploads. Unknown/unconfigured cloud falls back to local temp. |
| `IMAGE_STORAGE_DIR` | Optional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Public | `storage/images` | Local temp folder for uploaded images (auto-deleted). |
| `IMAGE_RETENTION_HOURS` | Optional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Public | `24` | Default 24h temp-image retention. Image files never go into the database. |
| `IMAGE_MAX_BYTES` | Optional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Public | `5242880` | Upload size cap; larger pictures rejected (413). |
| `CLOUDINARY_CLOUD_NAME` | Conditional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Public | `(blank)` | Required only for IMAGE_STORAGE_PROVIDER=cloudinary. |
| `CLOUDINARY_API_KEY` | Conditional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Secret | `(blank)` | Required only for Cloudinary storage. |
| `CLOUDINARY_API_SECRET` | Conditional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Secret | `(blank)` | Required only for Cloudinary storage. |
| `CLOUDINARY_UPLOAD_FOLDER` | Optional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Public | `chatbot-image-search` | Cloudinary folder for chatbot uploads. |
| `S3_ENDPOINT` | Conditional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Public | `(blank)` | Required only for IMAGE_STORAGE_PROVIDER=s3 (S3-compatible endpoint). |
| `S3_BUCKET` | Conditional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Public | `(blank)` | Required only for S3 storage. |
| `S3_ACCESS_KEY_ID` | Conditional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Secret | `(blank)` | Required only for S3 storage. |
| `S3_SECRET_ACCESS_KEY` | Conditional | Chatbot server .env; credentials from storage provider | Operator | Storage provider account | Secret | `(blank)` | Required only for S3 storage. |
| `S3_REGION` | Optional | Chatbot server .env | Operator | Storage provider account | Public | `us-east-1` | SigV4 signing region for S3 upload/delete; set if your storage region differs. |
| `S3_PUBLIC_BASE_URL` | Optional | Chatbot server .env | Operator | Storage provider account | Public | `(blank)` | Public base for S3-stored picture-search images; blank = endpoint/bucket. |

Media/image delete behaviour (2 Jan 2027 audit): Media Library files live on the local volume (`MEDIA_STORAGE_DIR`) — bulk delete removes bytes then the DB row, reports per-file partial failures (`fileRemoved` + retry message), counts settings still referencing a deleted URL, and the portal keeps failed items selected with reasons shown. Picture-search images delete from their real origin (local unlink, Cloudinary signed destroy, S3 SigV4 DeleteObject); expiry cleanup is DB-driven and a failed origin delete keeps its metadata row for retry — never counted as removed. Deleting a client first removes its media + search images; any storage failure aborts the client delete with 409 `CLIENT_DELETE_STORAGE_FAILED` so it can be retried after fixing storage.

### Memory module (website memory)

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `MEMORY_WEBSITE_MAX_PAGES` | Optional | Chatbot server .env | Operator | — | Public | `50` | Max pages per website-memory run (default 50). Portal/admin can ask for fewer, never more. |
| `MEMORY_WEBSITE_MAX_BYTES` | Optional | Chatbot server .env | Operator | — | Public | `1000000` | Max bytes per fetched page (default 1 MB); larger pages skipped with a run-record error. |
| `MEMORY_WEBSITE_TIMEOUT_MS` | Optional | Chatbot server .env | Operator | — | Public | `10000` | Per-page fetch timeout (default 10 s). |
| `MEMORY_WEBSITE_MAX_RUN_MS` | Optional | Chatbot server .env | Operator | — | Public | `120000` | Whole-run time budget (default 120 s); remaining pages reported, not fetched. |
| `MEMORY_WEBSITE_USER_AGENT` | Optional | Chatbot server .env | Operator | Client website robots.txt | Public | `WebCraftChatbotMemory/1.0 (+https://webcraft.com.bd)` | Sent to the client's own site; robots.txt group matching uses its first token. |
| `MEMORY_WEBSITE_ALLOW_PRIVATE` | Optional | Chatbot server .env | Operator | — | Public | `false` | DANGER: `true` disables the private/loopback SSRF block. Local test/dev only — never production. |
| `MEMORY_WEBSITE_SCHEDULER_INTERVAL_MIN` | Optional | Chatbot server .env | Operator | — | Public | `60` | Minutes between scheduled-refresh checks (default 60); `0` disables the timer (manual refresh + due listing still work). |
| `MIRROR_SCHEDULER_INTERVAL_MIN` | Optional | Chatbot server .env | Operator | — | Public | `5` | Minutes between mirror poll checks (per-client interval decides due); `0` disables the timer (sync-now still works). |
| `MIRROR_FETCH_TIMEOUT_MS` | Optional | Chatbot server .env | Operator | — | Public | `10000` | Per-endpoint mirror fetch timeout in milliseconds. |
| `MIRROR_ALLOW_PRIVATE_URLS` | Optional | Chatbot server .env | Operator | — | Public | `false` | DANGER: `true` allows http/private mirror URLs for a local mock API. Local test/dev only — never production (dashboard URLs are https-public-only otherwise). |

### Widget / install

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `NEXT_PUBLIC_CHATBOT_API_URL` | Required | Shop frontend .env (or portal settings) | Operator / client developer | Pair: chatbot origin + `/api` | Public | `https://chatbot.example.com/api` | Shop frontend: widget cannot find the chatbot. Bakes in at build time — rebuild/redeploy after changing. |
| `NEXT_PUBLIC_CHATBOT_KEY` | Required | Shop frontend .env (or portal settings) | Operator / client developer | **Pair: equals the client's clientKey (CHATBOT_CLIENT_KEY / portal client key)** | Public | `<clientKey-from-webcraft-or-portal>` | Shop frontend: widget refused / wrong client. Bakes in at build time — rebuild/redeploy after changing. |
| `CHATBOT_BASE_URL` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `https://chatbot.example.com` | Server SDK/CLI base origin (no /api). Wrong = SDK calls the wrong host. |
| `CHATBOT_CLIENT_SECRET` | Conditional | Host app server .env (SDK only) | Operator / client developer | Per-client secret shown once at creation | Secret | `cs_replace-with-shown-once-secret` | Server-to-server only, sent as `x-chatbot-client-secret`; never `NEXT_PUBLIC_*`/browser. Wrong/revoked = 401 `CLIENT_SECRET_INVALID`/`CLIENT_SECRET_REVOKED`. A verified secret satisfies the domain allowlist for SDK calls. |
| `CHATBOT_SHOW` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `true` | .env fallback for widget visibility; false hides the widget. |
| `CHATBOT_BACKEND_URL` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `(blank)` | .env fallback for the chatbot backend URL the widget uses. |
| `CHATBOT_TITLE` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `(blank)` | .env fallback chat window title. |
| `CHATBOT_GREETING` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `(blank)` | .env fallback first message. |
| `CHATBOT_PRIMARY_COLOR` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `(blank)` | .env fallback widget theme primary colour (icon/header/footer). Blank = settings/host theme/business-type default. |
| `CHATBOT_ACCENT_COLOR` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `(blank)` | .env fallback widget theme accent colour paired with the primary. Blank = derived/business-type default. |
| `CHATBOT_DEFAULT_LANGUAGE` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `(blank)` | en|bn fallback; blank = auto-detect from the customer's message. |
| `CHATBOT_SUPPORT_EMAIL` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `(blank)` | Fallback human-contact email when the shop exposes none. |
| `CHATBOT_SUPPORT_PHONE` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `(blank)` | Fallback human-contact phone. |
| `CHATBOT_SUPPORT_WHATSAPP` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `(blank)` | Fallback human-contact WhatsApp number/link. |
| `CHATBOT_SUPPORT_MESSENGER_URL` | Optional | Shop frontend .env (or portal settings) | Operator / client developer | Chatbot service | Public | `(blank)` | Fallback Messenger link. |


### Email / SMTP + own client

| Key | Required? | Where to get / set | Who sets | Paired counterpart | Secret/Public | Placeholder example | If missing / wrong |
|---|---|---|---|---|---|---|---|
| `SMTP_ENABLED` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `true` | Fallback only — platform SMTP is set in Owner Console Settings → Email / SMTP; registry wins. false = sending off. |
| `SMTP_HOST` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `(blank)` | Fallback SMTP host (e.g. smtp.gmail.com). Missing everywhere = SMTP_NOT_CONFIGURED. |
| `SMTP_PORT` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `587` | Fallback port: 587 STARTTLS (secure off), 465 SSL (secure on). |
| `SMTP_SECURE` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `(blank)` | Fallback secure toggle; blank = derived from port. |
| `SMTP_USER` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `(blank)` | Fallback SMTP username (usually full email). |
| `SMTP_PASSWORD` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Secret | `(blank)` | Fallback SMTP password (Gmail app password). Prefer Settings: encrypted, set-not-shown. |
| `SMTP_FROM_NAME` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `WebCraft Chatbot` | Fallback From display name. |
| `SMTP_FROM_EMAIL` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `(blank)` | Fallback From email; must usually match the SMTP account. |
| `SMTP_REPLY_TO` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `(blank)` | Fallback Reply-To email. |
| `SMTP_TIMEOUT_MS` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `15000` | SMTP connect/greeting/socket timeout. |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `true` | false accepts invalid TLS certificates — never in production. |
| `WEBHOOK_TEST_TIMEOUT_MS` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `10000` | Webhook test timeout. |
| `WEBHOOK_TEST_ALLOW_PRIVATE` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `false` | true lets webhook tests call private/loopback — local dev only. |
| `CHATBOT_OWN_CLIENT_KEY` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `webcraft-chatbot` | Stable public clientID of the platform's own chatbot; change only before first seed. |
| `CHATBOT_OWN_CLIENT_DOMAINS` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `(blank)` | Extra own-client domains; chatbot.webcraft.com.bd + localhost always included. |
| `CHATBOT_OWN_CLIENT_SEED` | Optional | Chatbot server .env (fallback; Settings primary) | Operator | — | Public | `true` | false disables own-client startup seed (owner seed endpoint still works). |
| `WEBCRAFT_LEAD_API_URL` | Optional | Chatbot server .env | Operator | — | Public | `(blank)` | Own-client lead forward target; blank = https://api.webcraft.com.bd/api/contact. Setting it also enables forwarding outside production. |
| `WEBCRAFT_LEAD_FORWARD_ENABLED` | Optional | Chatbot server .env | Operator | — | Public | `(blank)` | true/false forces own-client lead forwarding; blank = on in production, off in dev/tests. |
| `WEBCRAFT_LEAD_FORWARD_INTERVAL_SEC` | Optional | Chatbot server .env | Operator | — | Public | `60` | Retry-processor interval for queued lead forwards; 0 = off. |
| `WEBCRAFT_LEAD_TIMEOUT_MS` | Optional | Chatbot server .env | Operator | — | Public | `10000` | Lead-forward request timeout. |

## Security rules

- No real secrets in the repo, zips or pushes — `.env.example` placeholders
  only; settings/channel secrets are never returned to a browser.
- Admin/portal/channel management fails closed; licence state changes only
  by WebCraft push (break-glass pause is audited).
- Order data needs verification (shop JWT, or phone + order number where
  the shop supports it) — never an order number alone.
- Lead capture is value-first, always optional, never blocks chat. Gift
  wrapping is paid and shop-server-calculated as an order line.
- A chatbot outage must never break a client's site: the widget load
  failure is silent on the storefront.

## Docs index

`WEBCRAFT-CONNECT.md` (provisioning/licence/report) · `FB-SETUP.md`
(Facebook/Meta) · `V7-CHANGES.md` (this version; V6/V5.5 kept) ·
`SCHEMA.md` (tables/migration/retention) · `API-CONTRACT.md` (routes/auth
for the separate frontend) · `FEATURE-CHECKLIST.md` (§17 checklist) ·
`docs/AI-SOP.md` (how the AI must answer) · `widget/INSTALL.md` ·
`packages/*/README.md`. V3.x–V5.4 change docs were removed in V7.

---

Developed by: webcraft.com.bd


Portal licence payload (26 Dec 2026): `GET /api/portal/licence` also carries explicit `clientMode` (insider/outsider/admin-only), the actual owner cap (`monthlyMessageCap`, `capUnlimited`, `messagesThisMonth`, `remainingMessages` — real cap even while locked/expired, null only when truly unlimited) and `features[]` with `included`/`active` owner-approved split. Dashboard/usage carry the same actual cap. No licence keys added.

## 27 Dec 2026 — School memory, website discovery, platform quick messages
Business-type fallback (school admission/fees/notices/classes/contact; no Elite/WebCraft leak), memory sync endpoints (`POST /api/portal/memory/sync`, owner sync/documents), JS-shell website extraction + sitemap + unified-route backend discovery with never-silent-zero summary, school verified HTML pages labelled HTML memory fetch with `botPublicAll` preferred, and per-business-type platform recommended quick messages. Licence keys added: none.
