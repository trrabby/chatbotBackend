# Schema — WebCraft Chatbot Platform (V7)

PostgreSQL via Prisma (`prisma/schema.prisma`). The chatbot writes only to
its own database, never to a shop's. V7 is an **additive** redesign:
migration `20261218000000_v7_schema` adds columns/tables/indexes and
backfills; it drops nothing. Existing services keep their read paths;
new tables are foundations with first writers in
`src/app/modules/Platform/platform.v7.ts`.

## Conventions

- **Tenant key = `clientKey`** (string) on every client-scoped row.
  `ClientConfig` IS the tenant/client row — there is deliberately no
  separate `Client` table, so every existing reference stays valid.
  Tenant columns are loose (no FK to `client_configs`) because the
  env/default client and pre-provision traffic have no config row yet;
  services enforce clientKey scoping (cross-client reads blocked).
- **Status strings, not DB enums** — adding a state never needs a
  migration; allowed values are documented per field in the schema.
- **Soft delete** (`deletedAt`) on user-visible rows; hard delete only
  via cascade where a parent owns the row (sessions, chunks).
- **Secrets** are never stored plain: passwords scrypt, tokens/API keys
  SHA-256 hashed, channel/connector secrets AES-256-GCM encrypted.
- **Money** in integer minor units (poisha); shop server is price authority.
- Json for provider payloads/config/field-maps; no pgvector required.

## Diagram

```mermaid
erDiagram
  ClientConfig ||--o{ ChatbotSetting : "clientKey"
  ClientConfig ||--o{ ClientConnector : "clientKey"
  ClientConfig ||--o| LicenceSnapshot : "clientKey"
  LicenceSnapshot ||--o{ LicenceHistory : snapshotId
  ClientConfig ||--o{ PortalUser : "clientKey"
  PortalUser ||--o{ PortalSession : userId
  OwnerUser ||--o{ OwnerSession : ownerId
  ClientConfig ||--o{ ChannelConfig : "clientKey"
  ClientConfig ||--o{ ChannelIdentity : "clientKey"
  ChannelIdentity ||--o{ ChatSession : channelIdentityId
  ChatSession ||--o{ ChatMessage : sessionId
  ChatSession ||--o{ OrderIntent : sessionId
  ClientConfig ||--o{ Lead : "clientKey"
  ClientConfig ||--o{ StockAlertSubscription : "clientKey"
  ClientConfig ||--o{ UnansweredQuestion : "clientKey"
  MemorySource ||--o{ KnowledgeEntry : sourceId
  MemorySource ||--o{ MemoryRun : sourceId
  KnowledgeEntry ||--o{ KnowledgeChunk : entryId
  ClientConfig ||--o{ ProductIndexEntry : "clientKey"
  ClientConfig ||--o{ UsageDaily : "clientKey"
  ClientConfig ||--o{ UsageMonthly : "clientKey"
  ClientConfig ||--o{ ApiKey : "clientKey"
  ClientConfig ||--o{ ExportJob : "clientKey"
```

Ops tables without tenant FK: `WebhookEvent` (unique provider+eventId),
`BackgroundJob` (outbox/queue, unique dedupeKey), `RateLimitBucket`
(unique bucketKey), `AuditLog`, `SsoNonce`, `ImageSearchLog`,
`ProductUsefulnessCache`, `PendingReturnRequest`.

## Table catalogue

### Tenant / licence / settings
| Table | Purpose | Key indexes/uniques |
|---|---|---|
| `client_configs` | Tenant core: licence fields, domains, connector Json, V7 status/businessType/timezone/locale/deletedAt | unique clientKey, webcraftProjectId; (status,licenseStatus) |
| `chatbot_settings` | Per-client setting overrides; V7 source/updatedBy | PK (clientKey,key) |
| `client_connectors` | Normalised connector per type (backfilled from ClientConfig.connector; live read path unchanged) | unique (clientKey,type) |
| `licence_snapshots` | Current licence mirror per client (backfilled) | unique clientKey; (status,validUntil) |
| `licence_history` | Append-only licence pushes | (clientKey,createdAt) |

### Identity
| Table | Purpose | Notes |
|---|---|---|
| `owner_users` / `owner_sessions` | Operator identity; env dev login bootstraps a row best-effort, plain DEV_PASSWORD never stored | unique username/email; tokenHash unique, cascade |
| `portal_users` / `portal_sessions` | Client portal (owner/staff/viewer) | unique (clientKey,email); hashed invite/session tokens |
| `channel_identities` | Customer on a channel (PSID/wa_id/visitor), backfilled from non-web sessions | unique (clientKey,channel,externalId) |
| `api_keys` | Per-client service keys, SHA-256 hashed, scopes Json | unique keyHash; (clientKey,status) |
| `sso_nonces` | Portal SSO replay guard | unique nonce, expiry index |

### Conversation / commerce
| Table | Purpose |
|---|---|
| `chat_sessions` / `chat_messages` | Conversations; V7 externalId/status/lastMessageAt/deletedAt + identity link |
| `order_intents` | In-chat cart/checkout draft → shop order ref; minor-unit totals |
| `leads` | Value-first leads; V7 assignedTo/lastContactedAt/deletedAt |
| `stock_alert_subscriptions` | Back-in-stock; V7 explicit status backfilled from booleans |
| `unanswered_questions` | Knowledge gaps; V7 status/occurrenceCount/resolvedAt/By |
| `pending_return_requests` | Return/exchange follow-ups |
| `image_search_logs` | Metadata only, retention expiry |

### Knowledge
| Table | Purpose |
|---|---|
| `memory_sources` / `memory_runs` | Website sources + crawl runs; V7 lastError/deletedAt |
| `knowledge_entries` / `knowledge_chunks` | Entries (V7 sourceId/indexStatus/indexedAt/deletedAt) + retrieval chunks |
| `product_index_entries` | Product semantic index (price/stock stripped) |
| `product_usefulness_cache` | Cached web usefulness answers |

### Channels / ops / usage
| Table | Purpose |
|---|---|
| `channel_configs` | Per-client FB/WhatsApp connection, encrypted token |
| `webhook_events` | Idempotency claim per (provider,eventId); payload for replay |
| `background_jobs` | Queue/outbox: type, payload, dedupeKey, attempts, runAt, lock |
| `export_jobs` | Async export builds (sync exports remain live path) |
| `rate_limit_buckets` | Durable rate limits (in-memory guard remains live path) |
| `usage_daily` / `usage_monthly` | Rollups per client/day-or-month/channel (`all` + channel rows) |
| `audit_logs` | Actor/action trail; V7 actor `owner`, requestId |

## Migration + backfill (`20261218000000_v7_schema`)

Additive only, `IF NOT EXISTS` throughout, no `DROP`. Backfills
(idempotent): session `lastMessageAt`/`externalId`; channel identities +
session links; knowledge `indexStatus`/`sourceId` from metadata/chunks;
stock/unanswered status from booleans; licence snapshot + initial
history from `client_configs`; connector rows from
`ClientConfig.connector`; usage daily/monthly (`all`) from chat history.
Owner rows are NOT backfilled in SQL (env is not visible to the DB) —
`bootstrapOwnerFromEnv()` upserts on dev login.

Deploy order is the existing one: `npm run build`
(`prisma generate && prisma migrate deploy && tsc`). Code tolerates the
pre-migration schema (helpers are best-effort), so a code-first deploy
does not break; run the migration before relying on new tables.

## Retention (recommended jobs, via `background_jobs`)

| Data | Keep |
|---|---|
| `webhook_events` payloads | 30 days, then null payload / delete row after 90 days |
| `rate_limit_buckets` | delete when `expiresAt` passes |
| `owner_sessions`/`portal_sessions`/`sso_nonces` | delete after expiry/revocation + 7 days |
| `export_jobs` files | expire per `expiresAt` (default 7 days when wired) |
| `usage_daily` | 13 months; `usage_monthly` indefinitely |
| `audit_logs`, `licence_history` | indefinitely (compliance/commercial record) |
| soft-deleted rows | purge after 90 days except licence/audit-linked rows |
| `image_search_logs` | existing `IMAGE_RETENTION_HOURS` rule |

No retention job is scheduled by V7 itself; enqueue `BackgroundJob`
rows when the worker round lands. Nothing here changes licence keys:
**V7 adds no licence keys.**
