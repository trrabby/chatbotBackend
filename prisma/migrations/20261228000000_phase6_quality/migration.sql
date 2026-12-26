-- Phase 6 (answering quality loop): golden-set run reports. Additive only.
CREATE TABLE IF NOT EXISTS "golden_set_runs" (
  "id" TEXT NOT NULL,
  "clientKey" TEXT NOT NULL,
  "businessType" TEXT NOT NULL,
  "total" INTEGER NOT NULL DEFAULT 0,
  "passed" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "accuracy" DOUBLE PRECISION,
  "report" JSONB NOT NULL DEFAULT '{}',
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "golden_set_runs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "golden_set_runs_clientKey_createdAt_idx"
  ON "golden_set_runs" ("clientKey", "createdAt");
