-- V7 schema redesign (additive, migration-safe; see SCHEMA.md).
-- NO drops of live tables/columns. New columns are nullable or defaulted,
-- new tables are foundations wired by Platform/platform.v7.ts helpers.
-- Defensive IF NOT EXISTS style, like the V6 migrations, so a partially
-- applied deploy can be re-run. Backfills are idempotent (ON CONFLICT /
-- WHERE ... IS NULL guards).

-- ── Tenant core: ClientConfig extensions ────────────────────────────────
ALTER TABLE "client_configs" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'active';
ALTER TABLE "client_configs" ADD COLUMN IF NOT EXISTS "businessType" TEXT;
ALTER TABLE "client_configs" ADD COLUMN IF NOT EXISTS "timezone" TEXT NOT NULL DEFAULT 'Asia/Dhaka';
ALTER TABLE "client_configs" ADD COLUMN IF NOT EXISTS "locale" TEXT NOT NULL DEFAULT 'bn';
ALTER TABLE "client_configs" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "client_configs_status_licenseStatus_idx" ON "client_configs"("status", "licenseStatus");
CREATE INDEX IF NOT EXISTS "client_configs_deletedAt_idx" ON "client_configs"("deletedAt");

-- ── Settings source tracking ────────────────────────────────────────────
ALTER TABLE "chatbot_settings" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'chatbot';
ALTER TABLE "chatbot_settings" ADD COLUMN IF NOT EXISTS "updatedBy" TEXT;

-- ── Conversation linkage ────────────────────────────────────────────────
ALTER TABLE "chat_sessions" ADD COLUMN IF NOT EXISTS "externalId" TEXT;
ALTER TABLE "chat_sessions" ADD COLUMN IF NOT EXISTS "channelIdentityId" TEXT;
ALTER TABLE "chat_sessions" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'active';
ALTER TABLE "chat_sessions" ADD COLUMN IF NOT EXISTS "lastMessageAt" TIMESTAMP(3);
ALTER TABLE "chat_sessions" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "chat_sessions_clientKey_status_lastMessageAt_idx" ON "chat_sessions"("clientKey", "status", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "chat_sessions_channel_externalId_idx" ON "chat_sessions"("channel", "externalId");
CREATE INDEX IF NOT EXISTS "chat_sessions_channelIdentityId_idx" ON "chat_sessions"("channelIdentityId");
ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

-- ── Knowledge / memory ──────────────────────────────────────────────────
ALTER TABLE "knowledge_entries" ADD COLUMN IF NOT EXISTS "sourceId" TEXT;
ALTER TABLE "knowledge_entries" ADD COLUMN IF NOT EXISTS "indexStatus" TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE "knowledge_entries" ADD COLUMN IF NOT EXISTS "indexedAt" TIMESTAMP(3);
ALTER TABLE "knowledge_entries" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "knowledge_entries_clientKey_indexStatus_idx" ON "knowledge_entries"("clientKey", "indexStatus");
CREATE INDEX IF NOT EXISTS "knowledge_entries_sourceId_idx" ON "knowledge_entries"("sourceId");
ALTER TABLE "memory_sources" ADD COLUMN IF NOT EXISTS "lastError" TEXT;
ALTER TABLE "memory_sources" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

-- ── Leads / stock alerts / unanswered / portal / channels / audit ──────
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "assignedTo" TEXT;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "lastContactedAt" TIMESTAMP(3);
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "leads_clientKey_email_idx" ON "leads"("clientKey", "email");
CREATE INDEX IF NOT EXISTS "leads_clientKey_deletedAt_idx" ON "leads"("clientKey", "deletedAt");

ALTER TABLE "stock_alert_subscriptions" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'WAITING';
ALTER TABLE "stock_alert_subscriptions" ADD COLUMN IF NOT EXISTS "notifiedAt" TIMESTAMP(3);
ALTER TABLE "stock_alert_subscriptions" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "stock_alert_subscriptions_clientKey_status_createdAt_idx" ON "stock_alert_subscriptions"("clientKey", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "stock_alert_subscriptions_clientKey_productRef_idx" ON "stock_alert_subscriptions"("clientKey", "productRef");

ALTER TABLE "unanswered_questions" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'open';
ALTER TABLE "unanswered_questions" ADD COLUMN IF NOT EXISTS "occurrenceCount" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "unanswered_questions" ADD COLUMN IF NOT EXISTS "lastSeenAt" TIMESTAMP(3);
ALTER TABLE "unanswered_questions" ADD COLUMN IF NOT EXISTS "resolvedAt" TIMESTAMP(3);
ALTER TABLE "unanswered_questions" ADD COLUMN IF NOT EXISTS "resolvedBy" TEXT;
ALTER TABLE "unanswered_questions" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "unanswered_questions" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX IF NOT EXISTS "unanswered_questions_clientKey_status_lastSeenAt_idx" ON "unanswered_questions"("clientKey", "status", "lastSeenAt");

ALTER TABLE "portal_users" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "portal_users_email_idx" ON "portal_users"("email");
ALTER TABLE "channel_configs" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "requestId" TEXT;
CREATE INDEX IF NOT EXISTS "audit_logs_actorType_createdAt_idx" ON "audit_logs"("actorType", "createdAt");
CREATE INDEX IF NOT EXISTS "audit_logs_entity_entityId_idx" ON "audit_logs"("entity", "entityId");

-- ── Owner identity ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "owner_users" (
    "id" TEXT NOT NULL, "username" TEXT NOT NULL, "email" TEXT, "name" TEXT,
    "passwordHash" TEXT, "role" TEXT NOT NULL DEFAULT 'owner',
    "status" TEXT NOT NULL DEFAULT 'active', "lastLoginAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "owner_users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "owner_users_username_key" ON "owner_users"("username");
CREATE UNIQUE INDEX IF NOT EXISTS "owner_users_email_key" ON "owner_users"("email");
CREATE INDEX IF NOT EXISTS "owner_users_status_idx" ON "owner_users"("status");

CREATE TABLE IF NOT EXISTS "owner_sessions" (
    "id" TEXT NOT NULL, "ownerId" TEXT NOT NULL, "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL, "lastSeenAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3), "ip" TEXT, "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "owner_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "owner_sessions_tokenHash_key" ON "owner_sessions"("tokenHash");
CREATE INDEX IF NOT EXISTS "owner_sessions_ownerId_expiresAt_idx" ON "owner_sessions"("ownerId", "expiresAt");

-- ── Connectors / licence ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "client_connectors" (
    "id" TEXT NOT NULL, "clientKey" TEXT NOT NULL, "type" TEXT NOT NULL,
    "baseUrl" TEXT, "config" JSONB NOT NULL DEFAULT '{}', "secretEncrypted" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active', "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT, "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "client_connectors_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "client_connectors_clientKey_type_key" ON "client_connectors"("clientKey", "type");
CREATE INDEX IF NOT EXISTS "client_connectors_clientKey_status_idx" ON "client_connectors"("clientKey", "status");

CREATE TABLE IF NOT EXISTS "licence_snapshots" (
    "id" TEXT NOT NULL, "clientKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'TRIAL', "features" JSONB NOT NULL DEFAULT '{}',
    "policy" JSONB NOT NULL DEFAULT '{}', "validUntil" TIMESTAMP(3),
    "provisionalUntil" TIMESTAMP(3), "source" TEXT NOT NULL DEFAULT 'webcraft',
    "rawPayload" JSONB, "pushedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "licence_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "licence_snapshots_clientKey_key" ON "licence_snapshots"("clientKey");
CREATE INDEX IF NOT EXISTS "licence_snapshots_status_validUntil_idx" ON "licence_snapshots"("status", "validUntil");

CREATE TABLE IF NOT EXISTS "licence_history" (
    "id" TEXT NOT NULL, "clientKey" TEXT NOT NULL, "snapshotId" TEXT,
    "status" TEXT NOT NULL, "features" JSONB NOT NULL DEFAULT '{}',
    "policy" JSONB NOT NULL DEFAULT '{}', "validUntil" TIMESTAMP(3),
    "provisionalUntil" TIMESTAMP(3), "source" TEXT NOT NULL DEFAULT 'webcraft',
    "actorType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "licence_history_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "licence_history_clientKey_createdAt_idx" ON "licence_history"("clientKey", "createdAt");
CREATE INDEX IF NOT EXISTS "licence_history_snapshotId_idx" ON "licence_history"("snapshotId");

-- ── Channel identity / order intent ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS "channel_identities" (
    "id" TEXT NOT NULL, "clientKey" TEXT NOT NULL, "channel" TEXT NOT NULL,
    "externalId" TEXT NOT NULL, "displayName" TEXT, "phone" TEXT, "email" TEXT,
    "leadId" TEXT, "metadata" JSONB NOT NULL DEFAULT '{}',
    "lastSeenAt" TIMESTAMP(3), "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "channel_identities_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "channel_identities_clientKey_channel_externalId_key" ON "channel_identities"("clientKey", "channel", "externalId");
CREATE INDEX IF NOT EXISTS "channel_identities_clientKey_channel_lastSeenAt_idx" ON "channel_identities"("clientKey", "channel", "lastSeenAt");
CREATE INDEX IF NOT EXISTS "channel_identities_leadId_idx" ON "channel_identities"("leadId");

CREATE TABLE IF NOT EXISTS "order_intents" (
    "id" TEXT NOT NULL, "clientKey" TEXT NOT NULL, "sessionId" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'web', "status" TEXT NOT NULL DEFAULT 'draft',
    "items" JSONB NOT NULL DEFAULT '[]', "currency" TEXT NOT NULL DEFAULT 'BDT',
    "subtotalMinor" INTEGER, "totalMinor" INTEGER, "customer" JSONB,
    "shopOrderRef" TEXT, "expiresAt" TIMESTAMP(3), "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_intents_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "order_intents_clientKey_status_createdAt_idx" ON "order_intents"("clientKey", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "order_intents_sessionId_idx" ON "order_intents"("sessionId");

-- ── Usage rollups ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "usage_daily" (
    "id" TEXT NOT NULL, "clientKey" TEXT NOT NULL, "day" DATE NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'all',
    "messages" INTEGER NOT NULL DEFAULT 0, "userMessages" INTEGER NOT NULL DEFAULT 0,
    "aiCalls" INTEGER NOT NULL DEFAULT 0, "tokensIn" INTEGER NOT NULL DEFAULT 0,
    "tokensOut" INTEGER NOT NULL DEFAULT 0, "imageSearches" INTEGER NOT NULL DEFAULT 0,
    "leads" INTEGER NOT NULL DEFAULT 0, "orders" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "usage_daily_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "usage_daily_clientKey_day_channel_key" ON "usage_daily"("clientKey", "day", "channel");
CREATE INDEX IF NOT EXISTS "usage_daily_day_idx" ON "usage_daily"("day");

CREATE TABLE IF NOT EXISTS "usage_monthly" (
    "id" TEXT NOT NULL, "clientKey" TEXT NOT NULL, "month" DATE NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'all',
    "messages" INTEGER NOT NULL DEFAULT 0, "userMessages" INTEGER NOT NULL DEFAULT 0,
    "aiCalls" INTEGER NOT NULL DEFAULT 0, "tokensIn" INTEGER NOT NULL DEFAULT 0,
    "tokensOut" INTEGER NOT NULL DEFAULT 0, "imageSearches" INTEGER NOT NULL DEFAULT 0,
    "leads" INTEGER NOT NULL DEFAULT 0, "orders" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "usage_monthly_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "usage_monthly_clientKey_month_channel_key" ON "usage_monthly"("clientKey", "month", "channel");
CREATE INDEX IF NOT EXISTS "usage_monthly_month_idx" ON "usage_monthly"("month");

-- ── Ops: webhooks, jobs, exports, rate limits, API keys ─────────────────
CREATE TABLE IF NOT EXISTS "webhook_events" (
    "id" TEXT NOT NULL, "provider" TEXT NOT NULL, "eventId" TEXT NOT NULL,
    "clientKey" TEXT, "channel" TEXT, "eventType" TEXT,
    "status" TEXT NOT NULL DEFAULT 'received', "payload" JSONB,
    "payloadHash" TEXT, "error" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "webhook_events_provider_eventId_key" ON "webhook_events"("provider", "eventId");
CREATE INDEX IF NOT EXISTS "webhook_events_status_receivedAt_idx" ON "webhook_events"("status", "receivedAt");
CREATE INDEX IF NOT EXISTS "webhook_events_clientKey_receivedAt_idx" ON "webhook_events"("clientKey", "receivedAt");

CREATE TABLE IF NOT EXISTS "background_jobs" (
    "id" TEXT NOT NULL, "type" TEXT NOT NULL, "clientKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'queued', "payload" JSONB NOT NULL DEFAULT '{}',
    "dedupeKey" TEXT, "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3), "lockedBy" TEXT, "lastError" TEXT,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "background_jobs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "background_jobs_dedupeKey_key" ON "background_jobs"("dedupeKey");
CREATE INDEX IF NOT EXISTS "background_jobs_status_runAt_idx" ON "background_jobs"("status", "runAt");
CREATE INDEX IF NOT EXISTS "background_jobs_clientKey_status_idx" ON "background_jobs"("clientKey", "status");

CREATE TABLE IF NOT EXISTS "export_jobs" (
    "id" TEXT NOT NULL, "clientKey" TEXT NOT NULL, "requestedBy" TEXT,
    "dataset" TEXT NOT NULL, "format" TEXT NOT NULL DEFAULT 'json',
    "status" TEXT NOT NULL DEFAULT 'queued', "storageKey" TEXT,
    "fileSize" INTEGER, "error" TEXT, "expiresAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "export_jobs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "export_jobs_clientKey_status_createdAt_idx" ON "export_jobs"("clientKey", "status", "createdAt");

CREATE TABLE IF NOT EXISTS "rate_limit_buckets" (
    "id" TEXT NOT NULL, "bucketKey" TEXT NOT NULL, "clientKey" TEXT,
    "scope" TEXT NOT NULL, "windowStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0, "limit" INTEGER,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "rate_limit_buckets_bucketKey_key" ON "rate_limit_buckets"("bucketKey");
CREATE INDEX IF NOT EXISTS "rate_limit_buckets_expiresAt_idx" ON "rate_limit_buckets"("expiresAt");
CREATE INDEX IF NOT EXISTS "rate_limit_buckets_clientKey_scope_idx" ON "rate_limit_buckets"("clientKey", "scope");

CREATE TABLE IF NOT EXISTS "api_keys" (
    "id" TEXT NOT NULL, "clientKey" TEXT NOT NULL, "name" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL, "keyPrefix" TEXT NOT NULL,
    "scopes" JSONB NOT NULL DEFAULT '[]', "status" TEXT NOT NULL DEFAULT 'active',
    "lastUsedAt" TIMESTAMP(3), "expiresAt" TIMESTAMP(3), "revokedAt" TIMESTAMP(3),
    "createdBy" TEXT, "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "api_keys_keyHash_key" ON "api_keys"("keyHash");
CREATE INDEX IF NOT EXISTS "api_keys_clientKey_status_idx" ON "api_keys"("clientKey", "status");

-- ── Foreign keys (guarded; cascades only where the parent owns the row) ──
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'owner_sessions_ownerId_fkey') THEN
    ALTER TABLE "owner_sessions" ADD CONSTRAINT "owner_sessions_ownerId_fkey"
      FOREIGN KEY ("ownerId") REFERENCES "owner_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'licence_history_snapshotId_fkey') THEN
    ALTER TABLE "licence_history" ADD CONSTRAINT "licence_history_snapshotId_fkey"
      FOREIGN KEY ("snapshotId") REFERENCES "licence_snapshots"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chat_sessions_channelIdentityId_fkey') THEN
    ALTER TABLE "chat_sessions" ADD CONSTRAINT "chat_sessions_channelIdentityId_fkey"
      FOREIGN KEY ("channelIdentityId") REFERENCES "channel_identities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_intents_sessionId_fkey') THEN
    ALTER TABLE "order_intents" ADD CONSTRAINT "order_intents_sessionId_fkey"
      FOREIGN KEY ("sessionId") REFERENCES "chat_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'knowledge_entries_sourceId_fkey') THEN
    ALTER TABLE "knowledge_entries" ADD CONSTRAINT "knowledge_entries_sourceId_fkey"
      FOREIGN KEY ("sourceId") REFERENCES "memory_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- ── Backfills (idempotent) ──────────────────────────────────────────────
-- Conversation linkage from existing sessions/messages.
UPDATE "chat_sessions" s SET "lastMessageAt" = m.max_at
FROM (SELECT "sessionId", MAX("createdAt") AS max_at FROM "chat_messages" GROUP BY "sessionId") m
WHERE m."sessionId" = s."id" AND s."lastMessageAt" IS NULL;
UPDATE "chat_sessions" SET "externalId" = "visitorId"
WHERE "externalId" IS NULL AND "visitorId" IS NOT NULL AND "channel" <> 'web';

-- Channel identities from non-web sessions, then link sessions to them.
INSERT INTO "channel_identities" ("id", "clientKey", "channel", "externalId", "lastSeenAt", "createdAt", "updatedAt")
SELECT 'ci_' || md5(s."clientKey" || '|' || s."channel" || '|' || s."visitorId"),
       s."clientKey", s."channel", s."visitorId", MAX(s."lastMessageAt"), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "chat_sessions" s
WHERE s."visitorId" IS NOT NULL AND s."channel" <> 'web'
GROUP BY s."clientKey", s."channel", s."visitorId"
ON CONFLICT ("clientKey", "channel", "externalId") DO NOTHING;
UPDATE "chat_sessions" s SET "channelIdentityId" = ci."id"
FROM "channel_identities" ci
WHERE ci."clientKey" = s."clientKey" AND ci."channel" = s."channel" AND ci."externalId" = s."visitorId"
  AND s."channelIdentityId" IS NULL AND s."channel" <> 'web';

-- Knowledge index status + source link from metadata/chunks.
UPDATE "knowledge_entries" e SET
  "indexStatus" = CASE
    WHEN e."metadata"->>'conversionStatus' IN ('queued','processing','ready','failed')
      THEN e."metadata"->>'conversionStatus'
    WHEN EXISTS (SELECT 1 FROM "knowledge_chunks" c WHERE c."entryId" = e."id") THEN 'ready'
    ELSE 'pending' END,
  "indexedAt" = CASE WHEN EXISTS (SELECT 1 FROM "knowledge_chunks" c WHERE c."entryId" = e."id")
      THEN e."updatedAt" ELSE e."indexedAt" END
WHERE e."indexStatus" = 'pending';
UPDATE "knowledge_entries" e SET "sourceId" = e."metadata"->>'sourceId'
WHERE e."sourceId" IS NULL AND e."metadata"->>'sourceId' IS NOT NULL
  AND EXISTS (SELECT 1 FROM "memory_sources" ms WHERE ms."id" = e."metadata"->>'sourceId');

-- Stock alert + unanswered explicit status from legacy booleans.
UPDATE "stock_alert_subscriptions" SET "status" = CASE
  WHEN "notified" THEN 'NOTIFIED' WHEN "readyToNotify" THEN 'READY' ELSE 'WAITING' END
WHERE "status" = 'WAITING' AND ("notified" OR "readyToNotify");
UPDATE "unanswered_questions" SET "status" = 'resolved', "lastSeenAt" = COALESCE("lastSeenAt", "createdAt")
WHERE "resolved" AND "status" = 'open';
UPDATE "unanswered_questions" SET "lastSeenAt" = "createdAt" WHERE "lastSeenAt" IS NULL;

-- Licence snapshot + initial history from the live ClientConfig rows.
INSERT INTO "licence_snapshots" ("id", "clientKey", "status", "features", "policy", "validUntil", "source", "createdAt", "updatedAt")
SELECT 'ls_' || md5(c."clientKey"), c."clientKey", c."licenseStatus", c."features", '{}'::jsonb,
       c."validUntil", 'backfill-v7', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "client_configs" c
ON CONFLICT ("clientKey") DO NOTHING;
INSERT INTO "licence_history" ("id", "clientKey", "snapshotId", "status", "features", "policy", "validUntil", "source", "actorType", "createdAt")
SELECT 'lh_' || md5(c."clientKey" || '|backfill-v7'), c."clientKey", ls."id", c."licenseStatus",
       c."features", '{}'::jsonb, c."validUntil", 'backfill-v7', 'system', CURRENT_TIMESTAMP
FROM "client_configs" c
LEFT JOIN "licence_snapshots" ls ON ls."clientKey" = c."clientKey"
WHERE NOT EXISTS (SELECT 1 FROM "licence_history" h WHERE h."clientKey" = c."clientKey" AND h."source" = 'backfill-v7');

-- Normalised connector rows from ClientConfig.connector (when set).
INSERT INTO "client_connectors" ("id", "clientKey", "type", "baseUrl", "config", "status", "createdAt", "updatedAt")
SELECT 'cc_' || md5(c."clientKey" || '|' || COALESCE(NULLIF(c."connector"->>'type', ''), 'generic-rest')),
       c."clientKey", COALESCE(NULLIF(c."connector"->>'type', ''), 'generic-rest'),
       c."shopApiBaseUrl", c."connector", 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "client_configs" c
WHERE c."connector" IS NOT NULL AND c."connector" <> '{}'::jsonb
ON CONFLICT ("clientKey", "type") DO NOTHING;

-- Usage rollups from chat history (channel 'all'; per-channel rows start
-- with live metering). ON CONFLICT DO NOTHING keeps re-runs safe.
INSERT INTO "usage_daily" ("id", "clientKey", "day", "channel", "messages", "userMessages", "createdAt", "updatedAt")
SELECT 'ud_' || md5(s."clientKey" || '|' || date_trunc('day', m."createdAt")::date::text),
       s."clientKey", date_trunc('day', m."createdAt")::date, 'all',
       COUNT(*), COUNT(*) FILTER (WHERE m."role" = 'user'),
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "chat_messages" m JOIN "chat_sessions" s ON s."id" = m."sessionId"
GROUP BY s."clientKey", date_trunc('day', m."createdAt")::date
ON CONFLICT ("clientKey", "day", "channel") DO NOTHING;
INSERT INTO "usage_monthly" ("id", "clientKey", "month", "channel", "messages", "userMessages", "createdAt", "updatedAt")
SELECT 'um_' || md5(s."clientKey" || '|' || date_trunc('month', m."createdAt")::date::text),
       s."clientKey", date_trunc('month', m."createdAt")::date, 'all',
       COUNT(*), COUNT(*) FILTER (WHERE m."role" = 'user'),
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "chat_messages" m JOIN "chat_sessions" s ON s."id" = m."sessionId"
GROUP BY s."clientKey", date_trunc('month', m."createdAt")::date
ON CONFLICT ("clientKey", "month", "channel") DO NOTHING;
