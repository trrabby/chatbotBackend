# V7 — cleanup + comprehensive schema (backend only)

Owner directive 17 Dec 2026: remove unnecessary old-plan things, redesign
the schema comprehensive/scalable, preserve API contracts for the separate
frontend, no feature loss. **Licence keys added: none.** Not pushed by
the build agent; owner reviews first.

## Removed (with grep evidence)
- **Admin-key human login UI** in `public/admin.html` (tab, form, stored
  key, `x-chatbot-admin-key` header from the page). Human console login is
  now developer/owner username+password only. The **server service key**
  guard is kept: `CHATBOT_ADMIN_KEY` env (compat name), headers
  `x-chatbot-admin-key`/`x-admin-key`, fail-closed when unset — for
  server-to-server calls, scripts and tests. Comments/messages renamed
  "admin key" → "server service key" where sensible (setup page label too).
- **`public/admin-classic.html` + `GET /admin/classic`** + classic link in
  the console. Grep: only `src/app.ts` route + one admin.html link.
- **Old docs**: `V3.1`–`V5.4-CHANGES.md` (17 files),
  `INTEGRATION-TEST-CHECKLIST.md`, `FEATURE-CHECKLIST-V5.5.md`. Grep:
  only a README history line and one dev-login message referenced them;
  both updated. `V5.5-CHANGES.md`/`V6-CHANGES.md` kept.
- **Dead duplicate** `isDeveloperRequest` check in `admin.auth.ts`
  (the first check already returned).
- Kept deliberately: `shop-patch/` + `store-integration/` (referenced by
  README + `widget/INSTALL.md` — still the shop-side install path);
  static `admin/portal/setup/home` pages as fallback until frontend
  parity (fallback note added); `/api/admin/memory` deprecated alias
  (contract compat, documented in `API-CONTRACT.md`).

## Schema (additive; `SCHEMA.md` is the catalogue)
Migration `20261218000000_v7_schema`: no drops, defaulted/nullable
columns, idempotent backfills. `ClientConfig` extended as tenant core
(status/businessType/timezone/locale/deletedAt) instead of a new Client
table. New: `OwnerUser/OwnerSession`, `ClientConnector`,
`LicenceSnapshot/LicenceHistory`, `ChannelIdentity`, `OrderIntent`,
`UsageDaily/UsageMonthly`, `WebhookEvent`, `BackgroundJob`, `ExportJob`,
`RateLimitBucket`, `ApiKey`. Extended: settings source/updatedBy,
knowledge sourceId/indexStatus/soft-delete, session linkage
(externalId/status/lastMessageAt), lead/stock/unanswered lifecycle,
audit actor `owner` + requestId, indexes/uniques/cascades throughout.

## Wired (minimal, best-effort — never breaks the live path)
- `Platform/platform.v7.ts`: `claimWebhookEvent`/`markWebhookEvent`
  (durable idempotency, wired into FB/WhatsApp channel webhooks;
  exact-retry dedupe, fail-open on DB down), `recordUsage` (dual-write
  rollups from `noteMessageUsed`), `bootstrapOwnerFromEnv` (OwnerUser
  upsert + `owner.login` audit on dev login; env login still master,
  plain password never stored), API-key hashing helpers.
- Dev-login response gains additive `user.id`/`user.role`.

## Docs
`SCHEMA.md` (mermaid diagram, catalogue, migration/backfill, retention),
`API-CONTRACT.md` (routes/auth/deprecated aliases), README updated
(admin login, docs index, file tree), `FEATURE-CHECKLIST.md` V7 section.
Env: **no new keys** — README table and `.env.example` re-verified in sync.

## Tests
`tests/v7-schema-cleanup.mjs` (static assertions) + tsc + existing suites
(v6-platform, v6-settings-connection, v55-contract, smoke,
v6-memory-website). Migration exercised on a seeded local PostgreSQL
(all migrations + seed + V7 + backfill checks) where available; see the
delivery report for exact results.
