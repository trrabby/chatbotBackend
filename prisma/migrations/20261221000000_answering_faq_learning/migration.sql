-- Answering process (owner-locked): FAQ quick index + learning log.
-- Additive only; no existing table is altered. Licence keys: none.
CREATE TABLE IF NOT EXISTS "faq_entries" (
  "id" TEXT NOT NULL,
  "clientKey" TEXT NOT NULL,
  "question" TEXT NOT NULL,
  "normalizedQuestion" TEXT NOT NULL,
  "answer" TEXT NOT NULL,
  "language" TEXT NOT NULL DEFAULT 'auto',
  "status" TEXT NOT NULL DEFAULT 'candidate',
  "source" TEXT NOT NULL DEFAULT 'manual',
  "confidence" DOUBLE PRECISION,
  "accuracy" DOUBLE PRECISION,
  "repeatCount" INTEGER NOT NULL DEFAULT 0,
  "positiveFeedback" INTEGER NOT NULL DEFAULT 0,
  "negativeFeedback" INTEGER NOT NULL DEFAULT 0,
  "sources" JSONB NOT NULL DEFAULT '[]',
  "liveFacts" JSONB,
  "expiresAt" TIMESTAMP(3),
  "revalidateAt" TIMESTAMP(3),
  "lastValidatedAt" TIMESTAMP(3),
  "lastUsedAt" TIMESTAMP(3),
  "useCount" INTEGER NOT NULL DEFAULT 0,
  "approvedBy" TEXT,
  "approvedAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "faq_entries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "faq_entries_clientKey_status_normalizedQuestion_idx" ON "faq_entries"("clientKey", "status", "normalizedQuestion");
CREATE INDEX IF NOT EXISTS "faq_entries_clientKey_status_expiresAt_idx" ON "faq_entries"("clientKey", "status", "expiresAt");
CREATE INDEX IF NOT EXISTS "faq_entries_clientKey_revalidateAt_idx" ON "faq_entries"("clientKey", "revalidateAt");

CREATE TABLE IF NOT EXISTS "answer_learning_logs" (
  "id" TEXT NOT NULL,
  "clientKey" TEXT NOT NULL,
  "sessionId" TEXT,
  "question" TEXT NOT NULL,
  "normalizedQuestion" TEXT NOT NULL,
  "answer" TEXT NOT NULL,
  "intent" TEXT,
  "language" TEXT,
  "confidence" DOUBLE PRECISION,
  "sources" JSONB NOT NULL DEFAULT '[]',
  "queries" JSONB NOT NULL DEFAULT '[]',
  "feedback" TEXT,
  "feedbackScore" DOUBLE PRECISION,
  "faqEntryId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'logged',
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "answer_learning_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "answer_learning_logs_clientKey_normalizedQuestion_createdAt_idx" ON "answer_learning_logs"("clientKey", "normalizedQuestion", "createdAt");
CREATE INDEX IF NOT EXISTS "answer_learning_logs_clientKey_status_createdAt_idx" ON "answer_learning_logs"("clientKey", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "answer_learning_logs_faqEntryId_idx" ON "answer_learning_logs"("faqEntryId");

CREATE TABLE IF NOT EXISTS "synonym_entries" (
  "id" TEXT NOT NULL,
  "clientKey" TEXT NOT NULL,
  "term" TEXT NOT NULL,
  "canonical" TEXT NOT NULL,
  "language" TEXT NOT NULL DEFAULT 'auto',
  "status" TEXT NOT NULL DEFAULT 'approved',
  "source" TEXT NOT NULL DEFAULT 'manual',
  "hits" INTEGER NOT NULL DEFAULT 0,
  "createdBy" TEXT,
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "synonym_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "synonym_entries_clientKey_term_canonical_key" ON "synonym_entries"("clientKey", "term", "canonical");
CREATE INDEX IF NOT EXISTS "synonym_entries_clientKey_status_idx" ON "synonym_entries"("clientKey", "status");
