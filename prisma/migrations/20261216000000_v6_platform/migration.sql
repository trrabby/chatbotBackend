-- V6 platform (T-01..T-03, P-01/P-02, K-01, W-01/W-04): per-client settings,
-- portal users/sessions, SSO nonces, knowledge base, channel configs, audit.
-- Written defensively (IF NOT EXISTS / DO blocks) so it is safe on a database
-- where part of it was already applied by hand; on a fresh database it creates
-- exactly the schema.prisma shape.

-- T-01: chatbot_settings gains clientKey; legacy rows backfill to 'default'
-- and the primary key becomes composite (clientKey, key).
ALTER TABLE "chatbot_settings" ADD COLUMN IF NOT EXISTS "clientKey" TEXT NOT NULL DEFAULT 'default';
UPDATE "chatbot_settings" SET "clientKey" = 'default' WHERE "clientKey" IS NULL OR "clientKey" = '';
DO $$
BEGIN
  -- Drop the old single-column PK only if it is still the (key)-only one.
  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'chatbot_settings' AND c.contype = 'p'
      AND (SELECT count(*) FROM unnest(c.conkey)) = 1
  ) THEN
    ALTER TABLE "chatbot_settings" DROP CONSTRAINT "chatbot_settings_pkey";
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'chatbot_settings' AND c.contype = 'p'
  ) THEN
    ALTER TABLE "chatbot_settings" ADD CONSTRAINT "chatbot_settings_pkey" PRIMARY KEY ("clientKey", "key");
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "chatbot_settings_clientKey_idx" ON "chatbot_settings"("clientKey");

-- ClientConfig V6 columns.
ALTER TABLE "client_configs" ADD COLUMN IF NOT EXISTS "webcraftProjectId" TEXT;
ALTER TABLE "client_configs" ADD COLUMN IF NOT EXISTS "allowedDomains" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "client_configs" ADD COLUMN IF NOT EXISTS "breakGlassUntil" TIMESTAMP(3);
ALTER TABLE "client_configs" ADD COLUMN IF NOT EXISTS "connector" JSONB;
CREATE UNIQUE INDEX IF NOT EXISTS "client_configs_webcraftProjectId_key" ON "client_configs"("webcraftProjectId");

-- P-01 portal users + sessions.
CREATE TABLE IF NOT EXISTS "portal_users" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "passwordHash" TEXT,
    "role" TEXT NOT NULL DEFAULT 'viewer',
    "status" TEXT NOT NULL DEFAULT 'invited',
    "inviteTokenHash" TEXT,
    "inviteExpiresAt" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "portal_users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "portal_users_clientKey_email_key" ON "portal_users"("clientKey", "email");
CREATE INDEX IF NOT EXISTS "portal_users_clientKey_status_idx" ON "portal_users"("clientKey", "status");
CREATE INDEX IF NOT EXISTS "portal_users_inviteTokenHash_idx" ON "portal_users"("inviteTokenHash");

CREATE TABLE IF NOT EXISTS "portal_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "portal_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "portal_sessions_tokenHash_key" ON "portal_sessions"("tokenHash");
CREATE INDEX IF NOT EXISTS "portal_sessions_clientKey_expiresAt_idx" ON "portal_sessions"("clientKey", "expiresAt");
CREATE INDEX IF NOT EXISTS "portal_sessions_userId_idx" ON "portal_sessions"("userId");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'portal_sessions_userId_fkey') THEN
    ALTER TABLE "portal_sessions" ADD CONSTRAINT "portal_sessions_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "portal_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- P-02 SSO replay guard.
CREATE TABLE IF NOT EXISTS "sso_nonces" (
    "id" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "email" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sso_nonces_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "sso_nonces_nonce_key" ON "sso_nonces"("nonce");
CREATE INDEX IF NOT EXISTS "sso_nonces_expiresAt_idx" ON "sso_nonces"("expiresAt");

-- K-01 knowledge entries + chunks.
CREATE TABLE IF NOT EXISTS "knowledge_entries" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "sourceType" TEXT NOT NULL DEFAULT 'manual',
    "sourceName" TEXT,
    "language" TEXT NOT NULL DEFAULT 'auto',
    "visibility" TEXT NOT NULL DEFAULT 'public',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "contentHash" TEXT NOT NULL DEFAULT '',
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdBy" TEXT,
    "publishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "knowledge_entries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "knowledge_entries_clientKey_status_visibility_idx" ON "knowledge_entries"("clientKey", "status", "visibility");
CREATE INDEX IF NOT EXISTS "knowledge_entries_clientKey_expiresAt_idx" ON "knowledge_entries"("clientKey", "expiresAt");

CREATE TABLE IF NOT EXISTS "knowledge_chunks" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "tokenCount" INTEGER NOT NULL DEFAULT 0,
    "embedding" JSONB,
    "embeddingId" TEXT,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "knowledge_chunks_entryId_chunkIndex_key" ON "knowledge_chunks"("entryId", "chunkIndex");
CREATE INDEX IF NOT EXISTS "knowledge_chunks_clientKey_idx" ON "knowledge_chunks"("clientKey");
CREATE INDEX IF NOT EXISTS "knowledge_chunks_contentHash_idx" ON "knowledge_chunks"("contentHash");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'knowledge_chunks_entryId_fkey') THEN
    ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_entryId_fkey"
      FOREIGN KEY ("entryId") REFERENCES "knowledge_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Channel configs (encrypted token at rest; externalId unique per channel).
CREATE TABLE IF NOT EXISTS "channel_configs" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "tokenEncrypted" TEXT,
    "config" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'disconnected',
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "channel_configs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "channel_configs_channel_externalId_key" ON "channel_configs"("channel", "externalId");
CREATE INDEX IF NOT EXISTS "channel_configs_clientKey_channel_idx" ON "channel_configs"("clientKey", "channel");

-- Audit trail.
CREATE TABLE IF NOT EXISTS "audit_logs" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT,
    "actorType" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT,
    "entityId" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "audit_logs_clientKey_createdAt_idx" ON "audit_logs"("clientKey", "createdAt");
CREATE INDEX IF NOT EXISTS "audit_logs_action_createdAt_idx" ON "audit_logs"("action", "createdAt");
