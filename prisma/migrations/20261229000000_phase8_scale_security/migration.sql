-- Phase 8 (scale/security hardening): additive only, no licence keys.
-- Durable owner-token revocation (hash only) + client-list ordering index.
-- Webhook dedupe / rate buckets / login lockouts reuse the V7
-- webhook_events + rate_limit_buckets tables (no change needed there).
CREATE TABLE IF NOT EXISTS "revoked_tokens" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "subject" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "revoked_tokens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "revoked_tokens_tokenHash_key"
  ON "revoked_tokens" ("tokenHash");
CREATE INDEX IF NOT EXISTS "revoked_tokens_expiresAt_idx"
  ON "revoked_tokens" ("expiresAt");
-- Owner client list: newest-first pagination at 500+ clients.
CREATE INDEX IF NOT EXISTS "client_configs_createdAt_idx"
  ON "client_configs" ("createdAt" DESC);
