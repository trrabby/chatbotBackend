-- Memory module: website memory sources + crawl runs. Defensive
-- (IF NOT EXISTS) like the V6 platform migration. Knowledge entries
-- themselves reuse knowledge_entries (sourceType website /
-- website-product, conversion status in metadata) — no change there.
CREATE TABLE IF NOT EXISTS "memory_sources" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'website',
    "domain" TEXT NOT NULL,
    "startUrl" TEXT NOT NULL,
    "config" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'active',
    "lastRunAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "memory_sources_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "memory_sources_clientKey_domain_startUrl_key" ON "memory_sources"("clientKey", "domain", "startUrl");
CREATE INDEX IF NOT EXISTS "memory_sources_clientKey_status_idx" ON "memory_sources"("clientKey", "status");
CREATE INDEX IF NOT EXISTS "memory_sources_nextRunAt_idx" ON "memory_sources"("nextRunAt");

CREATE TABLE IF NOT EXISTS "memory_runs" (
    "id" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "sourceId" TEXT,
    "domain" TEXT NOT NULL,
    "startUrl" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "pagesFetched" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "createdCount" INTEGER NOT NULL DEFAULT 0,
    "updatedCount" INTEGER NOT NULL DEFAULT 0,
    "unchangedCount" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "memory_runs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "memory_runs_clientKey_createdAt_idx" ON "memory_runs"("clientKey", "createdAt");
CREATE INDEX IF NOT EXISTS "memory_runs_sourceId_idx" ON "memory_runs"("sourceId");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'memory_runs_sourceId_fkey') THEN
    ALTER TABLE "memory_runs" ADD CONSTRAINT "memory_runs_sourceId_fkey"
      FOREIGN KEY ("sourceId") REFERENCES "memory_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
