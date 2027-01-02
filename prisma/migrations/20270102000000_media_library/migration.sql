-- Media library (2 Jan 2027): additive only, no licence keys.
-- Permanent per-client uploads; bytes live on the MEDIA_STORAGE_DIR
-- volume, this table holds metadata only. No expiry/auto-delete.
CREATE TABLE IF NOT EXISTS "media_files" (
  "id" TEXT NOT NULL,
  "clientKey" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "storedName" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "uploadedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_files_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "media_files_storedName_key"
  ON "media_files" ("storedName");
CREATE INDEX IF NOT EXISTS "media_files_clientKey_createdAt_idx"
  ON "media_files" ("clientKey", "createdAt");
