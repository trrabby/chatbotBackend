# Chatbot Platform V6 — changes (16 Dec 2026)

Model (owner-approved): **WebCraft only commercial commander; chatbot
executor; reports back only; admin technical-only with licence read-only;
one platform, many clients.**

Licence keys added: **`whatsappChannel` (NEW, BOOLEAN — add in WebCraft
catalog).** `chatbotMessenger` existed. `chatbotMonthlyMessages` stays INT.
Port **5200 kept**. Node **≥ 22**. Build:
`prisma generate && prisma migrate deploy && tsc`.

## Platform / tenancy
- Per-client settings isolation with migration/backfill; tenant queries
  clientKey-filtered, cross-client access blocked.
- Domain allowlist + rate limit on the public clientKey.
- Generic REST connector (config-driven) + knowledge-only mode for
  non-shop businesses; WebCraft-app connector contract (WEBCRAFT-CONNECT.md).

## Client portal (new `/portal`, Bengali-first Galada)
- Owner/staff/viewer users (hashed passwords, sessions), owner invite
  accept, WebCraft SSO (HMAC token, expiry + single-use nonce replay guard).
- Dashboard usage vs monthly cap, licence read-only, leads, conversations,
  unanswered questions with suggest-knowledge.
- Knowledge CRUD + TXT/MD/PDF/DOCX upload; settings within licence
  (secrets never shown); channels connect status + Facebook connect button
  (OAuth, manual fallback), WhatsApp connect; test-bot simulator showing
  retrieved chunks; install snippets (script/React/env).

## Knowledge base
- KnowledgeEntry + chunks: manual + upload, chunk/embed (provider or local
  TF-IDF), content-hash re-embed of changed chunks only.
- Publish/draft, expiry, language, public/private; top-k retrieval with
  token budget + cache grounding chat answers; unanswered → suggested
  knowledge.

## WebCraft control
- Idempotent provisioning (`POST /api/internal/provision`) + owner invite;
  licence push/suspend via the flat licence contract; reporting
  (`GET /api/internal/report/:clientKey`: usage/health/leads/conversations/
  channels/knowledge); drift endpoint kept.
- Admin console licence **read-only** (banner + disabled save/features);
  break-glass pause (≤24h, audited, auto-expires) is the only local stop.

## Channels
- Facebook per client: encrypted tokens, webhook routed by Page id, OAuth
  connect + operator-only manual fallback, health/activity.
- WhatsApp per client: encrypted tokens, webhook routed by
  phone_number_id, send + template + 24-hour window guard, gated by the
  NEW `whatsappChannel` licence key.

## Install packages (new `packages/`)
- `@webcraft/chatbot-widget` — React/Next component loading the served
  widget bundle (no copied widget source, no drift).
- `@webcraft/chatbot-server` — SDK: env config, chat/health client, AI tool
  definitions, portal SSO helpers (exact HMAC wire format), WebCraft
  provisioning/licence/report helpers; Express + Next examples.
- `@webcraft/chatbot-cli` — plain-JS `chatbot init` scaffold
  (script/react/next, no-overwrite) + `chatbot ping` health/public-config.
- Script embed snippet remains a first-class install path (portal Install
  page + CLI).

## Docs / env
- README fully rewritten (description, features, architecture illustration,
  structure, tech, local run, deploy, one-way WebCraft connection, portal,
  knowledge, install, channels, licence keys, property of WebCraft,
  always-update rule) with a **complete ENV KEYS table**: every key with
  required/optional, where to get/set, who sets it, paired counterpart,
  secret/public, placeholder example, and what breaks if missing/wrong.
- `.env.example` regenerated to match: **163 keys in `.env.example` =
  163 keys in the README table, verified by script** (no key in one and
  missing from the other). New keys include `PORTAL_SSO_SECRET`,
  `CHANNEL_ENCRYPTION_KEY`, `SETTINGS_ENCRYPTION_KEY`, `META_APP_ID` /
  `META_APP_SECRET` (Meta-console naming; service reads `FB_APP_ID` /
  `FB_APP_SECRET` — set both to the same values), `WHATSAPP_APP_SECRET`,
  `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`,
  `WHATSAPP_ACCESS_TOKEN`, plus connector/rate-limit/widget keys.
  `PORT=5200`, `LICENSE_MODE=enforce` safe defaults. Legacy unread keys
  `LICENSE_MAX_MESSAGES_PER_MONTH` and `LICENSE_SYNC_URL` removed.
- `WEBCRAFT-CONNECT.md` updated: provisioning, licence push/suspend,
  report/drift calls, portal SSO wire format, break-glass, rotation.
- Root `package.json`: version 6.0.0, engines node ≥22, build =
  `prisma generate && prisma migrate deploy && tsc` (dev/start unchanged).

## Honest limits
- Facebook/WhatsApp live behaviour needs a real Meta app, Page/number and
  webhook registration by the operator — code paths are mock/unit tested,
  not proven against live Meta in this build.
- Portal UI is a static page talking to `/api/portal/*`; it degrades with
  visible errors (never fake data) if an endpoint is unavailable.

## Public home (16 Dec 2026)

- `GET /` is now the public Bengali-first marketing site (EN toggle, Galada,
  glass/scroll-line design), not the setup/health page. Health stays
  `/health` + `/api/health`, setup stays `/setup`.
- Live aggregate stats via `GET /api/public/stats` (real DB counts only,
  no PII, cached 60s, hidden when zero/unavailable).
- Every CTA links to WebCraft contact via `WEBCRAFT_CONTACT_URL`
  (default `https://webcraft.com.bd/contact` — owner verify exact path).
- Licence keys added: none.

## Memory module enhancement (17 Dec 2026, no new licence keys)

- **Portal memory page** (`/portal` → Knowledge/Memory): entries,
  uploaded documents and website sources in one list — published/draft,
  source + domain/URL, route type, chunk count, updated, index status,
  source/status/search filters, website sources + recent runs, and a
  **Test retrieval** section showing exactly which chunks a customer
  question would ground on.
- **Honest conversion status** `queued → processing → ready | failed`
  stored in entry metadata and exposed as `conversionStatus`/
  `indexStatus` in every entry view (set to processing before indexing,
  ready/failed after, error kept). Pre-existing entries derive `ready`
  only when they already have chunks, otherwise `queued`.
- **Developer all-clients memory**: admin console **Memory (all
  clients)** page + API (`/api/dev/memory`, alias `/api/admin/memory`) —
  list/filter by client/source/status/search, per-client summary, open
  one client's memory (entries/sources/runs), run website memory,
  test retrieval, and a memory audit-log view. **Developer auth only**;
  admin key and portal sessions are refused.
- **Make memory for AI from website** (portal + developer run): the URL
  host must match the client's `allowedDomains` or connector/shop site
  domain (www/non-www equivalent); with neither configured the run is
  refused telling the owner to add the domain / connect the shop.
  SSRF-guarded (http/https only, no credentials, DNS answers checked
  against private/loopback/link-local/CGNAT/metadata ranges, redirects
  re-validated and refused cross-domain, streamed size cap, timeout),
  `robots.txt` respected, sitemap.xml + same-domain link discovery,
  env limits `MEMORY_WEBSITE_MAX_PAGES/MAX_BYTES/TIMEOUT_MS/MAX_RUN_MS/
  USER_AGENT` (+ `MEMORY_WEBSITE_ALLOW_PRIVATE` local-test-only danger
  switch). Routes classified product/category/about/delivery/
  return-policy/FAQ/contact/page; products via JSON-LD `Product`,
  OpenGraph product or `/product(s)/` routes become `website-product`
  entries (name/description/category/brand/attributes/variants/
  usefulness). **Price/stock live only as a stale fetched-at snapshot
  in metadata — never in the body, never presented as live; live
  values come from the shop API.**
- **Dedupe/refresh**: canonical URL + product slug per client, content
  hash compare — refresh updates changed pages only and counts
  unchanged as skipped. Run records (`memory_runs`) keep status
  queued/processing/ready/failed, pages fetched/skipped,
  created/updated/unchanged and per-page errors. Deleting a website
  source (or entries by domain/run) removes its entries and chunks.
- **Scheduled refresh**: `scheduleHours` + `nextRunAt` on the source
  (`memory_sources`), due listing + run-due endpoint, manual refresh,
  and a server timer (`MEMORY_WEBSITE_SCHEDULER_INTERVAL_MIN`, default
  60, 0 = off; single-instance). Migration
  `20261217000000_v6_memory_website` adds `memory_sources`/`memory_runs`;
  if the tables are not migrated yet the records fall back to process
  memory instead of crashing (entries always persist).
- Env keys 163 → **170** (7 `MEMORY_WEBSITE_*`, `.env.example` = README
  table, verified by script). Tests: `tests/v6-memory-website.mjs`
  (74 assertions — SSRF, robots, limits, JSON-LD product, dedupe/
  refresh-unchanged, schedule/due, delete-source, admin-vs-portal
  isolation) with injectable fetcher/resolver; no network needed.
  Honest limits: DNS check-then-fetch TOCTOU (needs control of the
  client's own DNS; global fetch cannot pin), extraction is
  dependency-free HTML parsing (JS-rendered pages yield only their
  server HTML), scheduler is single-instance.
