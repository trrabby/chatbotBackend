-- §18.10 PWA offline queue sync: processed idempotency keys + stored
-- results for replay dedupe. Additive only; no existing table is altered.
-- Licence keys: none.
CREATE TABLE IF NOT EXISTS "offline_sync_operations" (
  "id" TEXT NOT NULL,
  "actorScope" TEXT NOT NULL,
  "actorType" TEXT NOT NULL,
  "actorId" TEXT,
  "clientKey" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "entityId" TEXT,
  "requestHash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'processing',
  "httpStatus" INTEGER,
  "result" JSONB NOT NULL DEFAULT '{}',
  "baseVersion" TEXT,
  "resultVersion" TEXT,
  "queuedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "offline_sync_operations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "offline_sync_operations_actorScope_idempotencyKey_key" ON "offline_sync_operations"("actorScope", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "offline_sync_operations_clientKey_createdAt_idx" ON "offline_sync_operations"("clientKey", "createdAt");
CREATE INDEX IF NOT EXISTS "offline_sync_operations_expiresAt_idx" ON "offline_sync_operations"("expiresAt");
